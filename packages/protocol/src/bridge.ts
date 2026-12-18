/**
 * Buzz's HTTP bridge — `POST /events`, `POST /query` — with NIP-98 auth.
 *
 * Behaviours here were established against a running relay, not inferred. Three
 * that bite, and the first is the one that makes a green deploy lie:
 *
 *  - **HTTP 200 does not mean accepted.** A duplicate channel create returns
 *    `200 {"accepted":false,"message":"duplicate: channel already exists"}`.
 *    The `accepted` field is authoritative and the status code alone would read
 *    rejections as successes. This is SPEC §5's C3 conformance check.
 *  - **`/query` takes a bare ARRAY of filters**, not a single filter object.
 *    Sending one object gets `invalid type: map, expected a sequence`.
 *  - **A non-member read is answered `403 relay_membership_required`.** There is
 *    no backend identity that can see anything, which is why reads are
 *    viewer-driven.
 *
 * ## The parsers are exported separately, and that is the point
 *
 * {@link parsePublishResponse} and {@link parseQueryResponse} existed twice
 * before SHA-3 — once in Peek's browser bridge, once in Ship's `Relay` — with
 * the same `accepted` handling written out both times. They are exported on
 * their own so an app with its own transport (Peek signs its auth event through
 * Estiva ID, which is `@estiva-app/identity`'s job, not this package's) still
 * shares the *interpretation of the answer*. Getting the bytes right and then
 * reading `200` as success is a way to fail that no test notices.
 */
import { authorizationHeader } from './nip98.js'
import type { SignedEvent } from './events.js'
import type { Signer } from './sign.js'

export interface PublishResult {
  ok: boolean
  eventId?: string
  reason?: string
  /** The relay already had this state — not a failure. */
  duplicate?: boolean
  /** The HTTP status, for a caller that wants to distinguish 403 from 500. */
  httpStatus?: number
  /**
   * The relay's own `message`, on the branch where the publish succeeded.
   *
   * For an ordinary event this is absent or uninteresting. For a **command
   * kind** it is the answer: `handle_dm_open` (`41010`) replies
   * `response:{"channel_id":…,"created":…}`, and that uuid is the only place
   * the created channel is named — the client cannot derive it, and no query
   * returns it. Until DMS-3 this branch dropped `message`, so a caller opening
   * a DM through {@link Relay.publish} could not learn what it had opened.
   *
   * Kept raw. {@link commandPayload} parses the `response:` form; a message
   * that is not one (`"duplicate: already processed"`) is still readable here.
   */
  message?: string
}

/**
 * The JSON a command kind answered with, or `undefined` if it did not answer.
 *
 * Buzz command kinds put their result in `IngestResult.message` as the string
 * `response:<json>`. Two ways there is nothing to parse, and a caller must
 * handle both because neither is an error:
 *
 *  - **A replay.** `persist_command_event` keys on the *event id*, not on what
 *    the command means, so re-publishing byte-identical bytes short-circuits to
 *    `accepted:true`, `"duplicate: already processed"`, **no payload**. Measured
 *    on production 2026-09-17; the relay does not re-run the handler, so it has
 *    nothing to say. Two clients opening the same DM in the same wall-clock
 *    second sign identical events, so this is a race, not a corner case — and
 *    the way through is a *distinct* event (bump `created_at`), which re-runs
 *    the handler and answers with the payload again.
 *  - **A plain-language message**, which some kinds answer with instead.
 */
export function commandPayload(result: Pick<PublishResult, 'message'>): Record<string, unknown> | undefined {
  const message = result.message
  if (!message?.startsWith('response:')) return undefined
  try {
    const parsed: unknown = JSON.parse(message.slice('response:'.length))
    return typeof parsed === 'object' && parsed !== null ? (parsed as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}

/**
 * The relay's answer to `POST /events`, interpreted.
 *
 * `duplicate` is reported as `ok`: "already exists" is the desired end state, so
 * a caller creating a channel that is already there has succeeded. Every other
 * `accepted: false` is a failure the caller must surface — SPEC §9's C9, which
 * is not decoration: once no app can sign locally, an identity-service outage
 * looks exactly like nothing happening.
 */
/**
 * The most events one `/query` will return, however large a `limit` the filter
 * names.
 *
 * Buzz clamps a REQ to the NIP-11 `limitation.max_limit` it advertises. That
 * value **halved from 10000 to 1000** when the fork caught up with upstream
 * (upstream #3635 aligned the advertised limit with the REQ ceiling), and
 * **NIP-01 has no truncation signal** — a caller asking for more receives a
 * short list and no indication why. Peek loses old history, Ship loses issues,
 * and every local signal stays green.
 *
 * It lives here because the number is a property of the *relay*, and had been
 * copied as a literal into four call sites across two apps and the agent, none
 * of which could know when the relay changed it.
 *
 * A page size, not a promise: {@link Relay.queryAll} never assumes this value
 * is the relay's real ceiling — see its note on why.
 */
export const RELAY_PAGE_CEILING = 1000

/**
 * The most filters one `POST /query` will carry.
 *
 * Measured against production 2026-09-07 by binary search: **128 accepted, 129
 * refused** with `too many explicit channels`. The relay counts filter
 * *occurrences*, not distinct Folders — 300 filters over 36 Folders is refused
 * just the same — so the bound is on the array's length and nothing else.
 *
 * Like {@link RELAY_PAGE_CEILING} this is a property of the relay rather than
 * of this client, and it is a *page size, not a promise*: a batch that is
 * refused falls back rather than assuming this number is still right.
 */
export const MAX_FILTERS_PER_QUERY = 128

/**
 * How many of a {@link Relay.queryAll} call's filters may be in flight at once.
 *
 * Filters are independent — only paging *within* one is a cursor walk — and
 * running them one after another made a read as slow as the sum of its parts.
 * Measured on Ship's `loadAll` against production: **33 filters, 66 sequential
 * round trips, median 206 ms, 100% of wall clock spent inside `query` one
 * request at a time.** At a concurrency of 8 the same read returned a
 * byte-identical answer in 1.9 s instead of 9.0 s.
 *
 * Bounded rather than unbounded on purpose. A workspace's filter count grows
 * with its Folders, so `Promise.all` over all of them would open a fan-out
 * whose width is set by the *data* — fine at 33, an accidental flood at 500,
 * and the relay is shared. Eight is enough to hide the latency without any
 * caller having to think about it.
 *
 * Pass `concurrency: 1` to restore the strictly serial read.
 *
 * ## This does not buy a caller more relay budget
 *
 * Concurrency changes how fast a read spends its requests, never how many it
 * makes. Buzz meters `POST /query` against `human_api_calls_per_min` — a fixed
 * 60-second window, **default 300, applied to every bridge call whatever tier
 * the caller is** (`enforce_http_admission` in `api/bridge.rs` reads the human
 * limit unconditionally). At 66 requests, one Ship workspace read is 22% of a
 * minute's entire allowance, so no client gets more than ~4.5 of them a minute
 * however it schedules them.
 *
 * A poller therefore has to slow down as its reads get faster, or it simply
 * spends the same budget sooner and starts collecting
 * `rate-limited: quota exceeded`. Making a read cheap is the fix for that;
 * making it parallel is not.
 */
export const DEFAULT_QUERY_CONCURRENCY = 8

export interface QueryAllOptions {
  /** Events per request. Defaults to {@link RELAY_PAGE_CEILING}. */
  pageSize?: number
  /** Give up after this many pages *per filter*, rather than looping forever. */
  maxPages?: number
  /** Filters in flight at once. Defaults to {@link DEFAULT_QUERY_CONCURRENCY}; 1 is serial. */
  concurrency?: number
  /**
   * Ask for every filter's first page in one request. On by default.
   *
   * `false` restores the pre-PER-1 shape — one request per filter — which is
   * what the paging tests drive, and what a caller wants if it has reason to
   * distrust the relay's per-filter clamp.
   */
  batch?: boolean
}

export function parsePublishResponse(status: number, text: string): PublishResult {
  let parsed: { accepted?: boolean; event_id?: string; message?: string; error?: string }
  try {
    parsed = JSON.parse(text)
  } catch {
    return { ok: false, reason: `unparseable response: ${text.slice(0, 200)}`, httpStatus: status }
  }
  if (status < 200 || status >= 300) {
    return { ok: false, reason: parsed.error ?? text.slice(0, 200), httpStatus: status }
  }
  if (parsed.accepted === false) {
    const duplicate = (parsed.message ?? '').startsWith('duplicate:')
    return { ok: duplicate, duplicate, eventId: parsed.event_id, reason: parsed.message, httpStatus: status }
  }
  /*
    `duplicate:` arrives on *both* branches and means the same thing on each —
    the relay already had this state. A channel create that loses the race says
    it with `accepted:false`; a command event replayed byte-for-byte says it
    with `accepted:true` (measured). A caller that reads `duplicate` to decide
    whether to expect a payload must see it either way, or the accepted replay
    looks like a command that simply answered nothing.
  */
  const result: PublishResult = { ok: true, eventId: parsed.event_id, httpStatus: status }
  if (parsed.message !== undefined) {
    result.message = parsed.message
    if (parsed.message.startsWith('duplicate:')) result.duplicate = true
  }
  return result
}

export interface QueryResult {
  ok: boolean
  events: SignedEvent[]
  /** With `search` (SPEC §6.13): the files found, best first. The relay's statement, never signed. */
  matches?: SearchMatch[]
  /** With `"fields": "times"` (SPEC §6.13): when each picked file's fields last changed. The relay's statement, never signed. */
  times?: FileTimes[]
  reason?: string
  httpStatus?: number
}

/**
 * One file as the times read answers it — SPEC §6.13, `"fields": "times"`:
 * its address, its first record's team and time, the file it sits under (its
 * first record's first `a`), and each current change with the names of the
 * fields it sets, never their values (the text named only to a reader of the
 * file's home). Answered only where the events would be.
 */
export interface FileTimes {
  a: string
  created_at: number
  h: string | null
  under?: string
  changes: { id: string; created_at: number; fields: string[] }[]
}

function isFileTimes(value: unknown): value is FileTimes {
  const t = value as FileTimes
  return (
    !!t && typeof t.a === 'string' && typeof t.created_at === 'number' && (t.h === null || typeof t.h === 'string') &&
    (t.under === undefined || typeof t.under === 'string') && Array.isArray(t.changes) &&
    t.changes.every((c) => !!c && typeof c.id === 'string' && typeof c.created_at === 'number' && Array.isArray(c.fields) && c.fields.every((f) => typeof f === 'string'))
  )
}

/** One file a `search` found, and which of its words held the typing — SPEC §6.13. */
export interface SearchMatch {
  /** The file's address. */
  a: string
  match: {
    /** Of `title`, `summary`, `key` and `text`, each that holds a typed word, best first. */
    fields: string[]
    /** The words around a typed word in the text, as plain text: an author's words, never markup. */
    around?: string
  }
}

/**
 * A times read's answer (`POST /query` with `"fields": "times"`), for an app
 * that posts with its own fetch: busy throws {@link RelayBusyError}, any other
 * failure or an answer that is not a times answer throws.
 */
export function timesOf({ status, text }: { status: number; text: string }): FileTimes[] {
  if (isRelayBusyResponse(status, text)) throw new RelayBusyError(status)
  const result = parseQueryResponse(status, text)
  if (!result.ok) throw new Error(`query failed: ${result.reason}`)
  if (!result.times) throw new Error('query failed: not a times answer')
  return result.times
}

/** The relay's answer to `POST /query`, interpreted. */
export function parseQueryResponse(status: number, text: string): QueryResult {
  if (status < 200 || status >= 300) {
    let reason = text.slice(0, 200)
    try {
      reason = JSON.parse(text).error ?? reason
    } catch {
      // keep the raw text
    }
    return { ok: false, events: [], reason, httpStatus: status }
  }
  try {
    const parsed = JSON.parse(text)
    // A search and the times read answer an object (§6.13); every other read a bare array.
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && Array.isArray(parsed.times)) {
      return { ok: true, events: [], times: parsed.times.filter(isFileTimes), httpStatus: status }
    }
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed) && Array.isArray(parsed.events)) {
      const matches = Array.isArray(parsed.matches) ? parsed.matches.filter(isSearchMatch) : []
      return { ok: true, events: parsed.events, matches, httpStatus: status }
    }
    return { ok: true, events: Array.isArray(parsed) ? parsed : [], httpStatus: status }
  } catch {
    return { ok: false, events: [], reason: `unparseable response: ${text.slice(0, 200)}`, httpStatus: status }
  }
}

function isSearchMatch(value: unknown): value is SearchMatch {
  const m = value as SearchMatch | null
  return !!m && typeof m.a === 'string' && !!m.match && Array.isArray(m.match.fields) &&
    m.match.fields.every((f) => typeof f === 'string') && (m.match.around === undefined || typeof m.match.around === 'string')
}

/**
 * What a relay says, in its NIP-11 document, about finding files — SPEC §6.13:
 * `search`, the types it finds by their words (`file_search.types`).
 *
 * Nothing else is read from it. Every relay keeps every file type in order
 * and answers the list, text and times reads (§6.13, from the close,
 * 2026-11-24): an app reads a list by `"fields": "newest"`, opens a file with
 * `"text": true` and learns when files changed by `"fields": "times"`, and
 * names a file of the four base types by its id ({@link IN_ORDER_TYPES}).
 *
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/the-old-way-goes-once-miky-has-looked.md
 */
export interface RelayFileReads {
  search: string[]
}

export function relayFileReadsOf(info: unknown): RelayFileReads {
  const doc = (info && typeof info === 'object' ? info : {}) as Record<string, unknown>
  const obj = (v: unknown) => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : undefined)
  const strings = (v: unknown) => (Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string') : [])
  return { search: strings(obj(doc.file_search)?.types) }
}

/** A project's type, as NIP-11 names it (TYPES.md). */
export const PROJECT_TYPE = 'osnova.project'

/** An issue's type, as NIP-11 names it (TYPES.md). */
export const ISSUE_TYPE = 'osnova.issue'

/** A document's type, as NIP-11 names it (TYPES.md): a Leaf page. */
export const DOCUMENT_TYPE = 'osnova.document'

/** A topic's type, as NIP-11 names it (TYPES.md). */
export const TOPIC_TYPE = 'osnova.topic'

/** The four base types, each kept in order by every relay (SPEC §6.13): a writer names a file of one by its id (§6.4). */
export const IN_ORDER_TYPES: readonly string[] = [PROJECT_TYPE, ISSUE_TYPE, DOCUMENT_TYPE, TOPIC_TYPE]

/** What a person reads when the relay stays busy through the quiet retries. */
export const RELAY_BUSY_MESSAGE = 'the relay is busy, try again in a moment'

/**
 * A refused publish as a short code, for an error report (PROD-5): never the
 * relay's sentence, which may name a team or quote what was sent.
 *
 * - `busy`, when the relay stayed busy through the quiet retries;
 * - the reason code a refusal carries (SPEC §3.3, `invalid: archived: …`);
 * - else its NIP-01 prefix (`blocked`, `rate-limited`, `auth-required`, …);
 * - else the bridge's own one-word error, dashed (`relay_membership_required`);
 * - else `http-<status>` for a refusal by status, and `uncoded` for the rest.
 *
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-refusal-starts-with-a-reason-code-every-app-reads.md
 */
export function refusalCodeOf(result: Pick<PublishResult, 'reason' | 'httpStatus'>): string {
  const reason = (result.reason ?? '').trim()
  if (reason === RELAY_BUSY_MESSAGE) return 'busy'
  const coded = /^(?:restricted|invalid): ([a-z][a-z0-9-]*): /.exec(reason)?.[1]
  if (coded) return coded.slice(0, 40)
  const prefix = /^([a-z][a-z-]*):/.exec(reason)?.[1]
  if (prefix) return prefix.slice(0, 40)
  if (/^[a-z][a-z0-9_]*$/.test(reason)) return reason.replace(/_/g, '-').slice(0, 40)
  const status = result.httpStatus
  if (status !== undefined && (status < 200 || status >= 300)) return `http-${status}`
  return 'uncoded'
}

/**
 * NIP-01's machine-readable prefixes for a refusal the relay means: asking
 * again shortly gets the same answer. Not `error:`, which is how a busy relay
 * answers (`error: relay busy`).
 */
const REFUSAL_PREFIX = /^(rate-limited|restricted|auth-required|blocked|invalid|pow|duplicate|mute):/

/**
 * The relay, or the proxy in front of it, cannot answer right now and asking
 * again shortly will help: a `503` that is not a cut-off query, or a `502`
 * from the proxy while the relay restarts. Not a proxy's `504`: that is a
 * request that ran too long, which asking again repeats.
 *
 * Decided on the status, on a machine-readable prefix and on upstream's stable
 * `query timed out` body, never on prose. A cut-off query is not busy: the same
 * query would be cut off again, and repeating it adds to the load that cut it
 * off. Nor is a `503` whose error opens with a NIP-01 refusal prefix
 * ({@link REFUSAL_PREFIX}): the relay labelled it, and the label decides. The
 * one the relay sends today, `rate-limited: shared admission unavailable`, is
 * its rate limiter's own store failing; it reaches the app as a rate limit,
 * whose pause is longer than these retries, rather than a quick re-ask piling
 * onto a limiter that is down. `error:` is not a refusal prefix: it is what a
 * busy relay says.
 *
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-busy-relay-says-it-is-busy.md
 */
export function isRelayBusyResponse(status: number, text: string): boolean {
  if (status === 502) return true
  if (status !== 503) return false
  let error: unknown
  try {
    error = JSON.parse(text)?.error
  } catch {
    error = text
  }
  if (typeof error === 'string') error = error.trim()
  if (typeof error === 'string' && REFUSAL_PREFIX.test(error)) return false
  return error !== 'query timed out'
}

/**
 * Whether a publish was refused for the relay's rate limit: its NIP-01
 * `rate-limited:` prefix, whether the relay said it before taking the event
 * (`429`, the per-minute quota) or in its `OK` (SHI-69). Decided on the prefix,
 * never on prose.
 */
export function isRateLimitedRefusal(result: PublishResult): boolean {
  return !result.ok && (result.reason ?? '').trim().startsWith('rate-limited:')
}

/**
 * Whether the relay refused a request because it had already seen its signed
 * authorization: `401 {"error":"NIP-98: replay detected"}` (buzz bridge.rs).
 * Every request is signed afresh with its own nonce (nip98.ts), so a refused
 * replay is a copy resent below the app, typically by the browser after a
 * dropped connection, never the sign-in ending. Signed again, it goes through
 * (Ship, 23 Nov: three reads refused this way made a topic page say "Could not
 * load").
 */
export function isReplayRefusal(status: number, text: string): boolean {
  return status === 401 && /nip-98: replay detected/i.test(text)
}

/**
 * Whether the relay refused a request because its signed authorization was
 * stamped more than a minute from the relay's clock: `401 {"error":"NIP-98:
 * NIP-98 HTTP Auth verification failed: event timestamp outside ±60s window
 * (delta: 370s)"}` (buzz nip98.rs). The stamp is taken before Estiva ID's
 * `/sign` round trip, which can wait out a timeout, a retry and a token
 * renewal; a laptop asleep anywhere between the stamp and the relay sends a
 * stamp minutes old. Signed again, it carries the time now and goes through
 * (Leaf, 26 Nov: a document's read after a laptop woke said "Could not load",
 * LFB-18). A device clock that is itself a minute out is refused again: the
 * relay's time is not readable from a browser.
 */
export function isStaleSignatureRefusal(status: number, text: string): boolean {
  if (status !== 401) return false
  // Two plain finds, not one pattern with `.*`: the relay's body is not ours, and `.*` is slow on a long one (CodeQL).
  const said = text.toLowerCase()
  return said.includes('nip-98:') && said.includes('timestamp outside')
}

/**
 * A `Retry-After` header in milliseconds, when it is a number of seconds (the
 * form the relay sends with a busy `503`); `undefined` for none or a date.
 */
export function retryAfterMsOf(header: string | null | undefined): number | undefined {
  if (!header || !/^\d+$/.test(header.trim())) return undefined
  return Number(header.trim()) * 1_000
}

/** A read the relay kept answering "busy" to, after the quiet retries. */
export class RelayBusyError extends Error {
  readonly httpStatus: number
  constructor(httpStatus: number) {
    super(RELAY_BUSY_MESSAGE)
    this.name = 'RelayBusyError'
    this.httpStatus = httpStatus
  }
}

/**
 * Waits before each quiet retry of a busy answer, in milliseconds: three
 * retries, about seven seconds in all, each jittered so several apps refused
 * together do not come back together.
 */
const BUSY_RETRY_DELAYS_MS: readonly number[] = [1_000, 2_000, 4_000]

declare const setTimeout: (fn: () => void, ms: number) => unknown
declare const clearTimeout: (handle: unknown) => void

/** One answer from the relay, as {@link retryWhileBusy} reads it. */
export interface RelayAnswer {
  status: number
  text: string
  /** The answer's `Retry-After`, in milliseconds ({@link retryAfterMsOf}). */
  retryAfterMs?: number
}

/**
 * `send`, asked again after a jittered wait while the relay says it is busy
 * ({@link isRelayBusyResponse}), at most once per entry of `delaysMs`. The last
 * answer is returned as it came, busy or not; the caller turns a busy one into
 * {@link RELAY_BUSY_MESSAGE}.
 *
 * A wait is the answer's `Retry-After` plus a jitter, so clients told the same
 * five seconds do not all come back at the same instant, and the waits never
 * add up to more than `delaysMs` does. A relay asking for five seconds is asked
 * again once, after them, not three times inside them; one asking for longer
 * than the whole budget is still asked once more at the budget's end, rather
 * than given up on at once.
 *
 * A request the relay refuses as a replay ({@link isReplayRefusal}) or as
 * signed too long ago ({@link isStaleSignatureRefusal}) is sent again at once,
 * and only once in all: a copy resent below the app, or a stamp the device's
 * sleep made old, not a refusal of the request itself.
 *
 * Takes the request as a function rather than a URL, so an app with its own
 * transport (Peek signs through Estiva ID, not a {@link Signer}) gets the same
 * quiet retries as {@link Relay}. `send` is called afresh each time, so a
 * request that signs NIP-98 auth signs a new one per ask.
 */
export async function retryWhileBusy<A extends RelayAnswer>(
  send: () => Promise<A>,
  delaysMs: readonly number[] = BUSY_RETRY_DELAYS_MS,
): Promise<A> {
  const budget = delaysMs.reduce((sum, delay) => sum + delay, 0)
  let waited = 0
  // A refused replay or stale stamp is asked again at once, and only once: the new ask signs a new authorization, stamped now.
  let resent = false
  const ask = async (): Promise<A> => {
    const answer = await send()
    if (resent || !(isReplayRefusal(answer.status, answer.text) || isStaleSignatureRefusal(answer.status, answer.text))) return answer
    resent = true
    return send()
  }
  for (const delay of delaysMs) {
    const answer = await ask()
    if (!isRelayBusyResponse(answer.status, answer.text)) return answer
    const floor = answer.retryAfterMs ?? delay / 2
    const room = budget - waited - delay / 2
    if (waited > 0 && floor > room) return answer
    const wait = Math.min(floor, room) + (delay * Math.random()) / 2
    waited += wait
    await new Promise<void>((resolve) => setTimeout(resolve, wait))
  }
  return ask()
}

/**
 * Just enough of `fetch` to post a body and read the answer.
 *
 * A parameter rather than an ambient global, per ADR 0002 §4a — `fetch` is in
 * neither `lib.es2022` nor a package that may assume `lib.dom`. The default
 * below reads the runtime's own, so no consumer has to pass one.
 */
export type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string },
) => Promise<{ status: number; text(): Promise<string>; headers?: { get(name: string): string | null } }>

/** See {@link FetchLike}. Read inside a method, so importing touches no global. */
declare const fetch: FetchLike

/** Extra headers to send with every relay request, resolved per request. */
export type RelayHeaders = () => Record<string, string> | Promise<Record<string, string>>

export interface RelayOptions {
  /**
   * ## Why `headers` is a callback
   *
   * Buzz reads more than NIP-98 off a request. A NIP-OA owner attestation travels
   * in `x-auth-tag`, and on a closed relay it is what admits an agent whose
   * *owner* is a member — so it is required on **every** call, `/query` included,
   * not just on writes.
   *
   * A callback rather than a fixed object because what it carries can expire: an
   * agent's attestation is minted with its token and replaced when that token is
   * renewed. A snapshot taken at construction would work for one TTL and then
   * fail as a `403 relay_membership_required` that looks nothing like an expiry.
   *
   * Empty by default, so an app with no such credential is unaffected.
   */
  headers?: RelayHeaders
  /** Override the transport. Defaults to the runtime's `fetch`. */
  fetch?: FetchLike
  /**
   * Waits before each quiet retry of a busy answer ({@link isRelayBusyResponse}).
   * Its length is the number of retries. A test seam; the default is about
   * seven seconds over three retries.
   */
  busyRetryDelaysMs?: readonly number[]
  /**
   * Told of every publish the relay refuses (a duplicate is not a refusal), by
   * {@link refusalCodeOf}'s code, never the relay's sentence: an app passes it
   * to its error reporter. A throw here never reaches the publish.
   */
  onRefused?: (code: string) => void
  /**
   * How long a plain read waits for others to go out with it in one request
   * ({@link Relay.query}, SHI-61). Off (`0`) unless an app asks: the window is
   * a timer, and a caller that fakes timers (a test of busy retries) would
   * wait on it for ever. An app passes {@link MERGE_READS_MS}.
   */
  mergeReadsMs?: number
  /**
   * How long, in all, a publish the relay refuses as `rate-limited:` waits for
   * the relay's minute to turn and is sent again (SHI-69). Off (`0`) unless an
   * app asks: an app that already tells the person "try again" would otherwise
   * keep them waiting with no sign of it. An app passes
   * {@link RATE_LIMITED_WRITE_WAIT_MS}, and says something while it waits
   * ({@link RelayOptions.onWriteWaiting}).
   *
   * The same app waits for a relay that is away, too: a publish that gets no
   * answer, or a busy one after the quiet retries, is sent again for up to
   * {@link RELAY_AWAY_WRITE_WAIT_MS} (LFB-17). A person whose device is offline
   * hears so after that half minute, not at once. Only the publish waits: an
   * action that reads first can still fail at its read.
   *
   * Sending the same signed event again is the same write, not a second one: a
   * refusal for the rate limit is given before the relay takes the event, and a
   * copy that did land, its answer lost, comes back `duplicate:`, which is saved.
   */
  writeWaitMs?: number
  /**
   * Told when a publish starts waiting out the rate limit, or for a relay that
   * is away ({@link RelayOptions.writeWaitMs}), with the event and a promise
   * that settles when the wait is over, sent or given up. An app uses it to keep a
   * person from leaving while their change is still on its way. A throw here
   * never reaches the publish.
   */
  onWriteWaiting?: (event: SignedEvent, done: Promise<unknown>) => void
}

/**
 * The longest a publish an app makes for a person waits out the relay's rate
 * limit: the relay counts requests in a fixed minute, so a little over one
 * minute always reaches the next one (SHI-69).
 */
export const RATE_LIMITED_WRITE_WAIT_MS = 70_000

/** The wait a `rate-limited:` refusal names ("retry in 12s"), in milliseconds; `undefined` when it names none. */
export function rateLimitHintMs(reason: string): number | undefined {
  const named = /retry in (\d+)\s*s/i.exec(reason)
  return named ? Number(named[1]) * 1_000 : undefined
}

/** How long a publish refused for the rate limit with no wait named waits before it is sent again. */
const RATE_LIMITED_WRITE_STEP_MS = 5_000

/**
 * The longest a publish an app makes for a person waits for a relay that is
 * away: no answer at all, or busy after the quiet retries (LFB-17). A relay
 * deploy restarts it, 18–19 seconds from stopping to healthy (15 deploys on the
 * box, 9–17 Dec 2026); half a minute rides one out, and a device that is
 * offline hears so within it.
 */
export const RELAY_AWAY_WRITE_WAIT_MS = 30_000

/** The first wait before a publish to a relay that is away is sent again; each after waits twice as long, up to {@link RELAY_AWAY_STEP_MAX_MS}. */
const RELAY_AWAY_STEP_MS = 2_000
const RELAY_AWAY_STEP_MAX_MS = 8_000

/**
 * A request that got no answer at all: the network dropped, or the relay was
 * restarting and the proxy's error page, which carries no CORS headers, reached
 * the page as the browser's own "Failed to fetch" (Chrome), "NetworkError …"
 * (Firefox) or "Load failed" (Safari), not as its `502`. Decided as platform's
 * `failureReasonOf` decides `not-reached`.
 */
export function gotNoAnswer(error: unknown): boolean {
  return error instanceof Error && error.name === 'TypeError' && /fetch|network|load failed/i.test(error.message)
}

/**
 * A command the relay applies to a team as it arrives, whatever time it carries: members and the team itself (NIP-29's
 * 9000–9022) and what the team lists (`kind:1852`). Two of them swapped leave the team in the wrong state.
 */
function isTeamCommand(kind: number): boolean {
  return kind === 1852 || (kind >= 9000 && kind <= 9022)
}

/** A publish the relay, or its proxy, answered as busy through the quiet retries ({@link isRelayBusyResponse}). */
function isBusyResult(result: PublishResult): boolean {
  return !result.ok && result.reason === RELAY_BUSY_MESSAGE
}

/**
 * How long a plain read waits for others asked beside it, in milliseconds:
 * what an app passes as {@link RelayOptions.mergeReadsMs}. Long enough to
 * catch the reads a screen fires as it draws, short against a relay round
 * trip (130–220 ms measured on production, 20 Nov).
 */
export const MERGE_READS_MS = 25

/** How far past its time a merge window is taken as lost, and sent with the next read ({@link Relay.merged}). */
const MERGE_WINDOW_LOST_MS = 1_000

/** A plain read waiting to go out with others ({@link Relay.merged}). */
interface WaitingRead {
  key: string
  filters: Record<string, unknown>[]
  resolve: (events: SignedEvent[]) => void
  reject: (error: unknown) => void
  answer: Promise<SignedEvent[]>
}

/**
 * Whether a filter can share a request with others: plain NIP-01, so its
 * matches can be told apart ({@link matcherOf}), and no Folder (`#h`), which
 * the relay answers beyond NIP-01 (see {@link runsByPosition}).
 */
const mergeable = (filter: Record<string, unknown>): boolean => !('#h' in filter) && matcherOf(filter) !== null

/**
 * A relay client that signs its own NIP-98 auth.
 *
 * Takes a {@link Signer} rather than a key or a token, which is what lets the
 * same class serve a script holding a secret key and a browser signing through a
 * remote service.
 */
/**
 * A function saying which filter of a batch an event came from, or `null` when
 * that cannot be decided with certainty.
 *
 * Three discriminators, all exact, and between them they cover every batched
 * read the suite performs:
 *
 * - **`#h`**, when every filter names exactly one Folder and no two name the
 *   same. A filter asking for Folder A cannot match an event that is not in A,
 *   so the event's own `h` tag is the answer. This is the workspace read.
 * - **`kinds`**, when every filter names a non-empty kind list and no kind
 *   appears in two of them. Then the event's `kind` is the answer, whatever
 *   else the filters constrain — extra constraints only ever narrow a filter,
 *   they cannot make it match a kind it did not ask for. This is the discovery
 *   pair, `{kinds:[30850]}` and `{kinds:[30851]}`.
 * - **By match**, when every filter is a plain NIP-01 filter: see {@link byMatch}.
 *
 * Anything else returns `null` and the chunk is paged the old way. The bar is
 * "certain", not "usually right": a wrong attribution under-counts a run,
 * declares a clamped filter complete, and silently drops the rest of a Folder —
 * the exact bug this read path exists to prevent.
 */
type Discriminator = (event: SignedEvent) => number | null

function byFolder(filters: Record<string, unknown>[]): Discriminator | null {
  const slot = new Map<string, number>()
  for (const [index, filter] of filters.entries()) {
    const h = filter['#h']
    if (!Array.isArray(h) || h.length !== 1 || typeof h[0] !== 'string') return null
    if (slot.has(h[0])) return null
    slot.set(h[0], index)
  }
  return (event) => {
    let found: number | null = null
    for (const tag of event.tags) {
      if (tag[0] !== 'h' || typeof tag[1] !== 'string') continue
      const candidate = slot.get(tag[1])
      if (candidate === undefined) continue
      // Two `h` tags naming two different filters: no answer exists.
      if (found !== null && found !== candidate) return null
      found = candidate
    }
    return found
  }
}

function byKind(filters: Record<string, unknown>[]): Discriminator | null {
  const slot = new Map<number, number>()
  for (const [index, filter] of filters.entries()) {
    const kinds = filter.kinds
    if (!Array.isArray(kinds) || kinds.length === 0) return null
    for (const kind of kinds) {
      if (typeof kind !== 'number' || slot.has(kind)) return null
      slot.set(kind, index)
    }
  }
  return (event) => slot.get(event.kind) ?? null
}

const NIP01_LISTS = new Set(['ids', 'authors', 'kinds'])

/**
 * NIP-01's match of one plain filter, or `null` for a filter with anything
 * else in it (`search`, an extension), whose matches only the relay knows.
 */
function matcherOf(filter: Record<string, unknown>): ((event: SignedEvent) => boolean) | null {
  const sets = new Map<string, Set<unknown>>()
  for (const [key, value] of Object.entries(filter)) {
    if (key === 'limit') continue
    if (key === 'since' || key === 'until') {
      if (typeof value !== 'number') return null
      continue
    }
    if (!NIP01_LISTS.has(key) && !/^#[A-Za-z]$/.test(key)) return null
    if (!Array.isArray(value)) return null
    sets.set(key, new Set(value))
  }
  const { since, until } = filter as { since?: number; until?: number }
  return (event) => {
    if (since !== undefined && event.created_at < since) return false
    if (until !== undefined && event.created_at > until) return false
    for (const [key, want] of sets) {
      if (key === 'ids' && !want.has(event.id)) return false
      if (key === 'authors' && !want.has(event.pubkey)) return false
      if (key === 'kinds' && !want.has(event.kind)) return false
      if (key.startsWith('#') && !event.tags.some((tag) => tag[0] === key[1] && want.has(tag[1]))) return false
    }
    return true
  }
}

/**
 * **By match**, for any batch of plain filters: an event the relay sent
 * matching exactly one filter of the batch can only be in that filter's run.
 * One matching two is refused, not guessed. This is the listing's read, a
 * Folder's files and their changes in groups of ten addresses (APP-6), where
 * no filter names a Folder and several ask the same kind: its 21 change
 * filters' first page, 23.8 MB on production 27 Oct, was thrown away and every
 * filter asked again.
 *
 * Offered only when every two filters ask disjoint values of some one field,
 * so the answer is likely to split: two that could select the same events
 * (`{kinds:[8,9]}` and `{kinds:[9]}`) would spend the request for nothing.
 */
function byMatch(filters: Record<string, unknown>[]): Discriminator | null {
  const matchers = filters.map(matcherOf)
  if (matchers.some((matcher) => matcher === null)) return null
  const lists = filters.map(
    (filter) => new Map(Object.entries(filter).flatMap(([key, values]) => (Array.isArray(values) ? [[key, new Set(values)] as const] : []))),
  )
  const apart = (a: Map<string, Set<unknown>>, b: Map<string, Set<unknown>>) =>
    [...a].some(([key, values]) => {
      const other = b.get(key)
      if (!other) return false
      for (const value of values) if (other.has(value)) return false
      return true
    })
  for (let i = 0; i < lists.length; i++) {
    for (let j = i + 1; j < lists.length; j++) if (!apart(lists[i], lists[j])) return null
  }
  return (event) => {
    let found: number | null = null
    for (const [index, matches] of matchers.entries()) {
      if (!matches!(event)) continue
      if (found !== null) return null
      found = index
    }
    return found
  }
}

function discriminate(filters: Record<string, unknown>[]): Discriminator | null {
  return byFolder(filters) ?? byKind(filters) ?? byMatch(filters)
}

/** Whether `a` comes before `b` in one filter's run: the relay's `created_at DESC, id ASC`. */
const runsBefore = (a: SignedEvent, b: SignedEvent): boolean =>
  a.created_at > b.created_at || (a.created_at === b.created_at && a.id < b.id)

/**
 * Past this many events times filters, or steps, a batch is not split by
 * position: the split runs on the app's main thread. Topics' read on Miky's
 * open is 5 × 729.
 */
const MAX_POSITION_SPLIT = 250_000

/**
 * A batched answer of plain NIP-01 filters cut into each filter's run by
 * position, or `null` unless exactly one cut fits.
 *
 * The answer is the runs end to end in filter order, and each run is its
 * filter's newest matches in the relay's order (`created_at DESC, id ASC`,
 * buzz-db's event query). So a run is a stretch every event of which its
 * filter matches, strictly in that order, holding every distinct event of the
 * answer that the filter matches up to its last (a copy in another run is the
 * same event, not a newer one it skipped); a run is empty only when nothing
 * in the answer matches its filter. Every cut keeping
 * to that is counted, and the answer is used only when there is one: two
 * would be a guess. An event no filter matches leaves no cut, which is also
 * what a relay matching differently from {@link matcherOf} looks like.
 *
 * This is Topics' read of a person's part in the topics: five filters with no
 * Folder, overlapping, where a comment on a topic answers two of them and
 * comes back twice. On Miky's Leaf open, 4 Nov, no discriminator split its
 * 727-event answer and the total was over the largest page seen, so the
 * 0.94 MB was thrown away and each filter asked again.
 */
function runsByPosition(filters: Record<string, unknown>[], events: SignedEvent[], pageSize: number): SignedEvent[][] | null {
  /*
    No `#h`: buzz answers it beyond NIP-01 (a reaction or deletion with no `h`
    of its own, by its target's) and narrows it per filter (a named-only
    channel only to a filter naming it). Together, in one batch, one wrong cut
    can be the only one that fits (review of PR #203). A Folder's filters are
    split by `h` instead.
  */
  if (filters.some((filter) => '#h' in filter)) return null
  /*
    Nor a team's state (39000–39003): buzz widens one filter's answer to
    named-only or system teams when it names them (`#d`, `#t:["system"]`,
    `#P`), so one event can be in one run and not in another that matches it,
    and a moved cut can be the only one that fits (review of PR #256).
  */
  if (filters.some((filter) => Array.isArray(filter.kinds) && filter.kinds.some((kind) => typeof kind === 'number' && kind >= 39000 && kind <= 39003))) return null
  const matchers = filters.map(matcherOf)
  if (matchers.some((matcher) => matcher === null)) return null
  const n = events.length
  if (n * filters.length > MAX_POSITION_SPLIT) return null
  const matches = matchers.map((matcher) => events.map((event) => matcher!(event)))
  // The end of the longest stretch from each position that the filter matches, in run order.
  const reach = matches.map((matched) => {
    const out = new Array<number>(n + 1).fill(n)
    for (let p = n - 1; p >= 0; p--) {
      if (!matched[p]) out[p] = p
      else out[p] = p + 1 < n && matched[p + 1] && runsBefore(events[p], events[p + 1]) ? out[p + 1] : p + 1
    }
    return out
  })
  // Each event's place, in run order, among the filter's distinct matches in the answer.
  const ranks = matches.map((matched) => {
    const distinct = new Map<string, SignedEvent>()
    for (const [k, event] of events.entries()) if (matched[k]) distinct.set(event.id, event)
    const ordered = [...distinct.values()].sort((a, b) => (runsBefore(a, b) ? -1 : 1))
    return new Map(ordered.map((event, rank) => [event.id, rank]))
  })

  // Ways to cut the answer up to each position, counted to two; and where each filter's run began.
  let ways = new Map<number, number>([[0, 1]])
  const starts: Map<number, number>[] = []
  let steps = 0
  for (let i = 0; i < filters.length; i++) {
    const next = new Map<number, number>()
    const start = new Map<number, number>()
    const reached = (q: number, p: number, count: number) => {
      if (!start.has(q)) start.set(q, p)
      next.set(q, Math.min(2, (next.get(q) ?? 0) + count))
    }
    for (const [p, count] of ways) {
      if (ranks[i].size === 0) reached(p, p, count)
      for (let q = p + 1; q <= reach[i][p]; q++) {
        if (++steps > MAX_POSITION_SPLIT) return null
        // Its newest matches: as many as the stretch holds come no later than its last.
        if (ranks[i].get(events[q - 1].id) === q - p - 1) reached(q, p, count)
      }
    }
    starts.push(start)
    ways = next
  }
  if (ways.get(n) !== 1) return null
  const runs: SignedEvent[][] = new Array(filters.length)
  for (let i = filters.length - 1, q = n; i >= 0; i--) {
    const p = starts[i].get(q)!
    runs[i] = events.slice(p, q)
    q = p
  }
  // A run longer than was asked for is no run the relay sent.
  return runs.every((run) => run.length <= pageSize) ? runs : null
}

/** The runs, or `null` when any is longer than its filter's `limit`: no run the relay sent. */
function withinLimits(filters: Record<string, unknown>[], runs: SignedEvent[][] | null): SignedEvent[][] | null {
  if (!runs) return null
  return runs.every((run, i) => typeof filters[i].limit !== 'number' || run.length <= (filters[i].limit as number)) ? runs : null
}

/** The batched response split into one run per filter, or `null` if any event is unclaimed. */
function splitRuns(
  count: number,
  events: SignedEvent[],
  which: Discriminator,
): SignedEvent[][] | null {
  const runs: SignedEvent[][] = Array.from({ length: count }, () => [])
  for (const event of events) {
    const index = which(event)
    if (index === null) return null
    runs[index].push(event)
  }
  return runs
}

export class Relay {
  private readonly url: string
  private readonly signer: Signer
  private readonly headers: RelayHeaders
  private readonly transport: FetchLike | undefined
  /**
   * The largest page this relay has ever handed back, across every call.
   *
   * A *lower bound* on the relay's real clamp, and the only one obtainable
   * without trusting anybody: the relay returned this many events in one
   * response, so its ceiling is at least this large. {@link Relay.pageFilter}
   * uses it to tell a short page apart from a clamped one — see there.
   *
   * Per instance and never reset, so the second read through a long-lived
   * `Relay` is cheaper than the first.
   */
  private observedPageCeiling = 0

  constructor(url: string, signer: Signer, options: RelayOptions | RelayHeaders = {}) {
    this.url = url.replace(/\/+$/, '')
    this.signer = signer
    // A bare callback was the old second argument in Ship's client; accepting
    // both keeps that call site working rather than making a behavioural change
    // ride along with an extraction.
    const opts: RelayOptions = typeof options === 'function' ? { headers: options } : options
    this.headers = opts.headers ?? (() => ({}))
    this.transport = opts.fetch
    this.busyRetryDelaysMs = opts.busyRetryDelaysMs ?? BUSY_RETRY_DELAYS_MS
    this.onRefused = opts.onRefused
    this.mergeReadsMs = opts.mergeReadsMs ?? 0
    this.writeWaitMs = opts.writeWaitMs ?? 0
    this.onWriteWaiting = opts.onWriteWaiting
  }

  private readonly writeWaitMs: number
  private readonly onWriteWaiting: RelayOptions['onWriteWaiting']

  /** One publish, busy retries included, as the relay last answered it. */
  private async publishOnce(event: SignedEvent): Promise<PublishResult> {
    const { status, text } = await this.post('/events', event)
    return isRelayBusyResponse(status, text) ? { ok: false, reason: RELAY_BUSY_MESSAGE, httpStatus: status } : parsePublishResponse(status, text)
  }

  /**
   * A publish refused for the rate limit, sent again after the wait the relay
   * names (else {@link RATE_LIMITED_WRITE_STEP_MS}), jittered, until it is
   * taken, refused for another reason, or {@link RelayOptions.writeWaitMs} has
   * passed (SHI-69). The last answer is returned as it came.
   */
  private waitedOut(event: SignedEvent, refused: PublishResult): Promise<PublishResult> {
    const done = (async () => {
      let result = refused
      let waited = 0
      while (isRateLimitedRefusal(result)) {
        const room = this.writeWaitMs - waited
        if (room <= 0) break
        const named = rateLimitHintMs(result.reason ?? '') ?? RATE_LIMITED_WRITE_STEP_MS
        // A resend before the time the relay named would be refused again, and spend a request of the person's.
        if (waited > 0 && named > room) break
        const wait = Math.min(named + Math.random() * 1_000, room)
        waited += wait
        await new Promise<void>((resolve) => setTimeout(resolve, wait))
        result = await this.publishOnce(event)
      }
      return result
    })()
    this.holdLane(done)
    try {
      this.onWriteWaiting?.(event, done)
    } catch {
      // Being told of a wait never changes the publish.
    }
    return done
  }

  /**
   * A publish to a relay that is away — no answer at all ({@link gotNoAnswer}), or busy through the quiet retries —
   * sent again after 2, 4, then 8 s, jittered, until the relay answers otherwise or {@link RELAY_AWAY_WRITE_WAIT_MS}
   * (at most the app's {@link RelayOptions.writeWaitMs}) has passed since `madeAt` (LFB-17). On 10 Dec 2026 a
   * document made in Leaf seven seconds into a relay restart failed at once, and the relay was healthy twelve seconds
   * later. The same signed event goes again: a copy that did land comes back `duplicate:`, which is saved. Still away
   * at the end, the caller gets what the last ask got: the network's error thrown, or the busy answer. Like the
   * rate-limit wait, it holds the lane and tells {@link RelayOptions.onWriteWaiting}, so a person's change is not lost
   * by leaving.
   *
   * Counted from when the write was made, not from its turn in the lane: several writes made on a device that is
   * offline are each given up on about half a minute after they were made, not one half minute after another.
   * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-busy-relay-says-it-is-busy.md
   */
  private waitedOutAway(event: SignedEvent, madeAt: number, first: { result: PublishResult } | { error: unknown }): Promise<PublishResult> {
    const done = (async () => {
      let last = first
      const giveUpAt = madeAt + Math.min(this.writeWaitMs, RELAY_AWAY_WRITE_WAIT_MS)
      for (let step = 0; ; step++) {
        const room = giveUpAt - Date.now()
        if (room <= 0) break
        const wait = Math.min(Math.min(RELAY_AWAY_STEP_MS * 2 ** step, RELAY_AWAY_STEP_MAX_MS) + Math.random() * 1_000, room)
        await new Promise<void>((resolve) => setTimeout(resolve, wait))
        try {
          last = { result: await this.publishOnce(event) }
        } catch (error) {
          if (!gotNoAnswer(error)) throw error
          last = { error }
          continue
        }
        if (!isBusyResult(last.result)) return last.result
      }
      if ('error' in last) throw last.error
      return last.result
    })()
    this.holdLane(done)
    try {
      this.onWriteWaiting?.(event, done)
    } catch {
      // Being told of a wait never changes the publish.
    }
    return done
  }

  private readonly busyRetryDelaysMs: readonly number[]
  private readonly onRefused: ((code: string) => void) | undefined
  private readonly mergeReadsMs: number
  /** Plain reads asked and not yet sent ({@link Relay.merged}). */
  private waiting: WaitingRead[] = []
  private flushTimer: unknown
  /** When the open window's timer should fire ({@link Relay.merged}). */
  private flushAt = 0

  /** {@link Relay.send} through {@link retryWhileBusy}. */
  private post(path: string, payload: unknown): Promise<RelayAnswer> {
    return retryWhileBusy(() => this.send(path, payload), this.busyRetryDelaysMs)
  }

  private async send(path: string, payload: unknown): Promise<RelayAnswer> {
    const url = `${this.url}${path}`
    const body = JSON.stringify(payload)
    const auth = await authorizationHeader(this.signer, { url, method: 'POST', body })
    const send = this.transport ?? fetch
    const res = await send(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(await this.headers()),
        // Rebuilt per request AND unique per request — identical requests in the
        // same second would otherwise collide on the auth event id and the relay
        // rejects the second as a replay. See nip98.ts on the nonce.
        //
        // Listed after the spread so a caller's headers cannot displace it:
        // authorization is this client's own contract with the relay, not
        // something an ambient credential gets to override.
        authorization: auth,
      },
      body,
    })
    return { status: res.status, text: await res.text(), retryAfterMs: retryAfterMsOf(res.headers?.get('retry-after')) }
  }

  /**
   * Set while a write waits out the rate limit ({@link RelayOptions.writeWaitMs}): a publish made then goes after it,
   * and after every write queued before it, so the writes reach the relay in the order they were made (SHI-69). A
   * member added and then removed must not land as added, and the relay applies a roster in the order it receives it.
   */
  private lane: Promise<unknown> | undefined

  publish(event: SignedEvent): Promise<PublishResult> {
    const lane = this.lane
    // A team command holds the lane from its first ask, not from its first failure (LFB-17): one whose request hangs and
    // is sent again later must not land after a command made meanwhile.
    if (!lane && !(this.writeWaitMs > 0 && isTeamCommand(event.kind))) return this.publishNow(event)
    const madeAt = Date.now()
    const run = lane ? lane.then(() => this.publishNow(event, madeAt)) : this.publishNow(event, madeAt)
    this.holdLane(run)
    return run
  }

  /** Later publishes wait for `run` too, until it settles. */
  private holdLane(run: Promise<unknown>): void {
    const held = Promise.allSettled([this.lane, run]).then(() => {})
    this.lane = held
    void held.then(() => {
      if (this.lane === held) this.lane = undefined
    })
  }

  private async publishNow(event: SignedEvent, madeAt = Date.now()): Promise<PublishResult> {
    let first: PublishResult
    try {
      first = await this.publishOnce(event)
    } catch (error) {
      if (this.writeWaitMs <= 0 || !gotNoAnswer(error)) throw error
      first = await this.waitedOutAway(event, madeAt, { error })
    }
    if (this.writeWaitMs > 0 && isBusyResult(first)) first = await this.waitedOutAway(event, madeAt, { result: first })
    const result = isRateLimitedRefusal(first) && this.writeWaitMs > 0 ? await this.waitedOut(event, first) : first
    if (!result.ok && this.onRefused) {
      try {
        this.onRefused(refusalCodeOf(result))
      } catch {
        // Reporting a refusal never changes what the caller is told.
      }
    }
    return result
  }

  /**
   * `filters` is an array — the bridge expects `Vec<Value>`.
   *
   * Throws on a transport-level failure rather than returning an empty array,
   * because "no events" and "the relay refused you" are not the same answer and
   * a caller that cannot tell them apart renders an empty screen either way.
   * A relay that stays busy through the quiet retries throws a
   * {@link RelayBusyError}.
   */
  async query(filters: Record<string, unknown>[]): Promise<SignedEvent[]> {
    if (this.mergeReadsMs > 0 && filters.length > 0 && filters.every(mergeable)) return this.merged(filters)
    return (await this.queryWithMatches(filters)).events
  }

  /**
   * Plain reads asked within {@link RelayOptions.mergeReadsMs} of each other,
   * sent as one request (SHI-61).
   *
   * The relay meters requests, not filters: 300 a minute per person across
   * every app, and one Ship or Leaf open sent 74–110, most of them small reads
   * fired side by side, so opening a few tabs in a minute was refused. A batch
   * answers each filter exactly as it would alone, in filter order
   * (`queryAll`'s batching rests on the same fact), so a batch whose answer
   * can be cut back per filter *for certain* ({@link discriminate}) gives every
   * caller what it would have got alone. One that cannot be is never guessed:
   * its reads go out one by one, as before. An identical read still waiting
   * shares its request; one already sent does not.
   *
   * No new wire shape: only what the relay accepts today, several filters in
   * one `POST /query` (Miky, 20 Nov: until copies on the device catch up with
   * NIP-77, an app reads less this way, not through a request of our own).
   */
  private merged(filters: Record<string, unknown>[]): Promise<SignedEvent[]> {
    const key = JSON.stringify(filters)
    // Each caller gets its own array, so one caller sorting or trimming its answer never changes another's.
    const own = (events: SignedEvent[]) => [...events]
    /*
      A window long past its time had its timer lost (a test's fake clock put
      back) or slowed (a tab hidden for minutes, where a browser runs a chained
      timer about once a minute): its reads go out now, rather than wait for a
      timer that may never come.
    */
    if (this.flushTimer !== undefined && Math.abs(Date.now() - this.flushAt) > MERGE_WINDOW_LOST_MS) {
      clearTimeout(this.flushTimer)
      this.flushMerged()
    }
    /*
      Only a read not yet sent is shared. One already on its way may have left
      before a save, or for the person signed in before this one, and a read
      asked now must see what is true now.
    */
    const shared = this.waiting.find((read) => read.key === key)
    if (shared) return shared.answer.then(own)
    let resolve!: (events: SignedEvent[]) => void
    let reject!: (error: unknown) => void
    const answer = new Promise<SignedEvent[]>((res, rej) => {
      resolve = res
      reject = rej
    })
    // A copy: the request goes out later, and a caller may reuse its filter objects meanwhile.
    this.waiting.push({ key, filters: JSON.parse(key) as Record<string, unknown>[], resolve, reject, answer })
    if (this.flushTimer === undefined) {
      this.flushAt = Date.now() + this.mergeReadsMs
      this.flushTimer = setTimeout(() => this.flushMerged(), this.mergeReadsMs)
    }
    return answer.then(own)
  }

  private flushMerged(): void {
    this.flushTimer = undefined
    const reads = this.waiting
    this.waiting = []
    // Greedily, in the order asked: a read joins the batch only if the batch can still be cut back for certain.
    const batches: WaitingRead[][] = []
    for (const read of reads) {
      const batch = batches.find(
        (open) =>
          open.reduce((n, other) => n + other.filters.length, 0) + read.filters.length <= MAX_FILTERS_PER_QUERY &&
          discriminate([...open.flatMap((other) => other.filters), ...read.filters]) !== null,
      )
      if (batch) batch.push(read)
      else batches.push([read])
    }
    for (const batch of batches) void this.sendMerged(batch)
  }

  private async sendMerged(batch: WaitingRead[]): Promise<void> {
    // Each read asked on its own, the old way: what a batch that cannot answer for each of them falls back to.
    const alone = () =>
      Promise.all(batch.map(async (read) => this.queryWithMatches(read.filters).then((answer) => read.resolve(answer.events), read.reject)))
    const filters = batch.flatMap((read) => read.filters)
    let events: SignedEvent[]
    try {
      events = (await this.queryWithMatches(filters)).events
    } catch (error) {
      /*
        A wait (the person's minute spent, or the relay busy) or a request that
        never reached the relay fails each read with that answer: asking again
        one by one would turn "slow down" into more requests (as
        `batchFirstPages`). Any other refusal may be one read's alone, so with
        more than one read each is asked on its own and gets what it would have.
      */
      const refusedAsRead = error instanceof Error && error.message.startsWith('query failed:') && !error.message.includes('rate-limited')
      if (batch.length > 1 && refusedAsRead) await alone()
      else for (const read of batch) read.reject(error)
      return
    }
    /*
      An event two of the batch's filters match (a handler carrying both `k`
      tags two reads ask for) comes back once in each run, and no
      discriminator can place it. The runs can still be cut by position, taken
      only when exactly one cut fits and no run is longer than its filter
      asked for. Without this, every such batch was asked again read by read:
      one request more than not merging at all (Ship's issue open on
      production, 20 Nov, two batches of five, 69 requests against 57 measured
      before the deploy).
    */
    const runs =
      batch.length > 1
        ? (splitRuns(filters.length, events, discriminate(filters)!) ?? withinLimits(filters, runsByPosition(filters, events, Infinity)))
        : [events]
    if (!runs) {
      // An answer the batch's filters cannot be cut back into for certain: never guessed.
      await alone()
      return
    }
    let at = 0
    for (const read of batch) {
      read.resolve(batch.length > 1 ? runs.slice(at, at + read.filters.length).flat() : events)
      at += read.filters.length
    }
  }

  /**
   * {@link Relay.query}, keeping what a `search` found besides its events
   * (SPEC §6.13): `matches` lists the files in rank order, which the events
   * alone do not say.
   */
  async queryWithMatches(filters: Record<string, unknown>[]): Promise<{ events: SignedEvent[]; matches: SearchMatch[] }> {
    const { status, text } = await this.post('/query', filters)
    if (isRelayBusyResponse(status, text)) throw new RelayBusyError(status)
    const result = parseQueryResponse(status, text)
    if (!result.ok) throw new Error(`query failed: ${result.reason}`)
    return { events: result.events, matches: result.matches ?? [] }
  }

  /**
   * The times read (SPEC §6.13, `"fields": "times"`; NIP-11 `file_list.times`,
   * {@link relayFileReadsOf}): each filter must say `"fields": "times"`. Never
   * sent to a relay that does not advertise it.
   */
  async queryTimes(filters: Record<string, unknown>[]): Promise<FileTimes[]> {
    return timesOf(await this.post('/query', filters))
  }

  /**
   * The relay's NIP-11 document, read from its own address. Unauthenticated:
   * it says what the relay offers, to anyone. Throws when it cannot be read,
   * so a caller can tell "says nothing" from "did not answer".
   */
  async info(): Promise<unknown> {
    const send = this.transport ?? fetch
    // A GET carries no body; `FetchLike` names one for the POSTs.
    const init = { method: 'GET', headers: { accept: 'application/nostr+json' } } as unknown as Parameters<FetchLike>[1]
    const res = await send(this.url, init)
    if (res.status < 200 || res.status >= 300) throw new Error(`relay information failed: ${res.status}`)
    return JSON.parse(await res.text())
  }

  /**
   * Every event matching `filters`, paged, rather than the first page.
   *
   * `query` returns whatever one request yielded, which is a trap the moment a
   * kind grows past the relay's ceiling: the caller cannot distinguish "that is
   * all of them" from "that is as many as I will give you".
   *
   * **Why this does not stop at a short page.** The obvious loop — page until a
   * page comes back smaller than the page size — is wrong, because it trusts
   * {@link RELAY_PAGE_CEILING} to equal the relay's real limit. If the relay's
   * were ever *lower*, every page would look short and the first one would be
   * mistaken for the whole set: the original bug, reintroduced. So the rule is
   * **whether the `until` cursor still advances**, which holds whatever the true
   * ceiling is, at the cost of one extra round trip at the end.
   *
   * `until` is inclusive in NIP-01, so the boundary event repeats on the next
   * page; dedup by id absorbs that. Dedup is deliberately *not* the termination
   * signal — under two filters matching the same events, a page of already-seen
   * ids means "this filter overlaps the last one", not "stop".
   *
   * **Throws rather than truncating** when the cursor cannot advance and the
   * page is full: more than `pageSize` events then share one `created_at`, no
   * value of `until` reaches past them without skipping some, and no correct
   * answer exists from this API — so it says so instead of returning a
   * plausible subset.
   *
   * **Filters run concurrently, up to {@link DEFAULT_QUERY_CONCURRENCY}.** They
   * are independent of one another; only the pages inside one are a cursor
   * walk. Doing them in sequence made a read cost the sum of every filter's
   * latency, which is what put Ship's workspace read at nine seconds against a
   * five-second poll — long enough that a write's re-read had usually not
   * finished before the next one began.
   *
   * The concurrency is deliberately **not observable in the answer**: results
   * are collected per filter and concatenated in filter order, so the returned
   * array is identical to the serial one, and a failure reports the
   * lowest-indexed filter's error rather than whichever lost the race.
   */
  async queryAll(
    filters: Record<string, unknown>[],
    options: QueryAllOptions = {},
  ): Promise<SignedEvent[]> {
    const pageSize = options.pageSize ?? RELAY_PAGE_CEILING
    const maxPages = options.maxPages ?? 100
    const concurrency = Math.max(1, options.concurrency ?? DEFAULT_QUERY_CONCURRENCY)

    /*
      Per filter, in filter order — not one shared accumulator.

      Concurrency must not be observable in the answer. Collecting each
      filter's pages into its own slot and concatenating in order at the end
      makes the output byte-identical to the serial version, whatever order the
      responses actually arrive in. Dedup then runs over that ordered
      concatenation, so an id first seen under filter 0 still belongs to filter
      0's run of events, exactly as before.
    */
    const perFilter: SignedEvent[][] = new Array(filters.length)
    const failures: unknown[] = new Array(filters.length)

    /*
      One request for every filter's first page, before any of them is paged.

      The old shape spent one HTTP request per filter, and that is the unit the
      relay meters: `enforce_http_admission` runs on the *call*, before the
      filters are even parsed, at 300 a minute shared across every app one
      person has open. Measured on Ship's `loadAll` against production
      2026-09-07: **39 requests and 1015 ms warm, 2.83 MiB down**, of which
      every single request was a first page — nothing was paging at all.

      What makes this safe rather than merely cheaper is that `POST /query`
      **concatenates per filter, in filter order, and clamps `limit` per
      filter** — all three measured, not assumed:

      - 10 filters at `limit: 5` returned 48 events, not 5.
      - The same filter twice in one POST returned 236 events, not 118: the
        relay does not dedupe across filters, so a run's length is its own.
      - Three Folder filters batched came back element-for-element identical to
        the same three read one at a time.

      That last one is the whole argument. `queryAll`'s contract is that the
      answer is the serial concatenation; a batched response *is* that
      concatenation, so this is a transport change and not a semantic one.
    */
    const unresolved = new Set<number>(filters.map((_, index) => index))
    /*
      A filter the batch could not settle keeps its first page anyway: it is
      handed back as a seed so `pageFilter` resumes from that page's cursor
      instead of asking for it a second time. Without this the widest filter —
      which ties its own bound on every read and so is never settled — would pay
      for its first page twice, and the widest filter is the one every workspace
      read has.
    */
    const seeds: (SignedEvent[] | undefined)[] = new Array(filters.length)
    if (options.batch !== false && filters.length > 1) {
      await this.batchFirstPages(filters, pageSize, perFilter, unresolved, seeds)
    }

    const remaining = [...unresolved]
    let next = 0
    let failed = false

    const worker = async (): Promise<void> => {
      for (;;) {
        // Stop *starting* filters once one has failed. The serial version never
        // reached them at all; this is as close as a fan-out gets, and it keeps
        // a broken read from firing the whole remaining queue at the relay.
        if (failed) return
        const slot = next++
        if (slot >= remaining.length) return
        const index = remaining[slot]
        try {
          perFilter[index] = await this.pageFilter(filters[index], pageSize, maxPages, seeds[index])
        } catch (error) {
          failures[index] = error
          failed = true
          return
        }
      }
    }

    await Promise.all(
      Array.from({ length: Math.min(concurrency, remaining.length) }, () => worker()),
    )

    /*
      The lowest-indexed failure, not the first to reject in wall-clock time.

      Under `Promise.all` the error a caller sees would otherwise depend on
      which request happened to lose the race, so two runs of the same broken
      read could report different filters. Serial order is the one order that
      is reproducible, and it is what the serial version reported.
    */
    const firstFailure = failures.findIndex((error) => error !== undefined)
    if (firstFailure !== -1) throw failures[firstFailure]

    const seen = new Set<string>()
    const out: SignedEvent[] = []
    for (const events of perFilter) {
      for (const e of events) {
        if (seen.has(e.id)) continue
        seen.add(e.id)
        out.push(e)
      }
    }
    return out
  }

  /**
   * Every filter's first page, in as few requests as the relay will allow.
   *
   * Fills `perFilter` for each filter it can prove complete and removes it from
   * `unresolved`; everything else is left for {@link Relay.pageFilter}, which is
   * unchanged and remains the only thing that pages.
   *
   * **Proving a filter complete needs its own run's length**, and a flat
   * response only yields that if the events can be attributed. Two ways, and
   * the code takes whichever applies:
   *
   * 1. **By `h` tag**, when every filter in the chunk names exactly one Folder
   *    and no two name the same one. Exact — an event carries the Folder it is
   *    in — and it is the shape every workspace read in the suite actually
   *    sends.
   * 2. **By the total**, otherwise. If the whole chunk came back under the
   *    largest page this relay has ever produced, no single run reached that
   *    bound either, so none was clamped. Weaker, and it cannot fire on a cold
   *    `Relay` that has no evidence yet — deliberately, per SHA-15.
   *
   * 3. **By position**, when no discriminator applies but the filters are
   *    plain NIP-01: the answer is cut into its runs where exactly one cut
   *    fits ({@link runsByPosition}), and those runs are settled or seeded as
   *    the first way's are. Tried before the total, since a run's own length
   *    is better evidence than the sum.
   *
   * When none applies the chunk is simply left unresolved: one request is
   * spent and the old path runs, which is a cost in requests and never in
   * correctness.
   */
  private async batchFirstPages(
    filters: Record<string, unknown>[],
    pageSize: number,
    perFilter: SignedEvent[][],
    unresolved: Set<number>,
    seeds: (SignedEvent[] | undefined)[],
  ): Promise<void> {
    for (let start = 0; start < filters.length; start += MAX_FILTERS_PER_QUERY) {
      const indices = filters
        .slice(start, start + MAX_FILTERS_PER_QUERY)
        .map((_, offset) => start + offset)
      if (indices.length < 2) continue

      /*
        Do not spend a request on a batch whose answer could not be used.

        Both proofs can be checked before asking: attribution is a property of
        the filters alone, and the total rule needs a ceiling this `Relay` has
        actually observed. With neither available the batch would cost one
        request and resolve nothing — a real regression for a cold read of
        filters that carry no `#h`, which is Ship's own discovery pair.
      */
      const which = discriminate(indices.map((i) => filters[i]))
      if (!which && this.observedPageCeiling === 0) continue

      /*
        A refused batch fails the whole read. It is **not** caught and retried
        one filter at a time.

        Falling back would be the friendlier-looking choice and it is the wrong
        one: the most likely reason a batch is refused is the quota, and the
        single worst response to being told to slow down is to turn one request
        into another thirty-six. `queryAll` already refuses to fire the rest of
        a queue once a filter has failed; this is that same rule for the batch.

        The cost is error *identity* — a caller sees the batch's error rather
        than the lowest-indexed filter's. For a transport refusal, which is
        what this path actually meets, those are the same error.
      */
      const events = await this.query(indices.map((i) => ({ ...filters[i], limit: pageSize })))

      const runs = which ? splitRuns(indices.length, events, which) : runsByPosition(indices.map((i) => filters[i]), events, pageSize)
      if (runs) {
        /*
          Update the observed ceiling from each run *before* testing it, exactly
          as `pageFilter` does — so the widest filter ties its own bound and is
          left to confirm itself rather than being declared complete.

          Never from the chunk total. That number is the sum of several runs,
          and a bound raised above what the relay actually produced would make a
          genuinely clamped page look short — SHA-8, reintroduced through the
          back door.
        */
        for (const run of runs) {
          if (run.length > this.observedPageCeiling) this.observedPageCeiling = run.length
        }
        for (const [offset, run] of runs.entries()) {
          if (run.length < pageSize && run.length < this.observedPageCeiling) {
            perFilter[indices[offset]] = run
            unresolved.delete(indices[offset])
          } else {
            seeds[indices[offset]] = run
          }
        }
        continue
      }

      if (events.length < pageSize && events.length < this.observedPageCeiling) {
        // No run can exceed the total, so no run reached the ceiling. The
        // response is already the serial concatenation, so it can be adopted
        // whole: the first slot carries it and the rest are empty, which
        // concatenates to exactly the same array.
        perFilter[indices[0]] = events
        for (const index of indices.slice(1)) perFilter[index] = []
        for (const index of indices) unresolved.delete(index)
      }
    }
  }

  /**
   * One filter, paged to exhaustion. The sequential half, and it has to be:
   * `until` is a cursor, so page N+1's request is not known until page N has
   * answered. Only the filters are independent, which is why they are the
   * axis {@link Relay.queryAll} parallelises.
   */
  private async pageFilter(
    filter: Record<string, unknown>,
    pageSize: number,
    maxPages: number,
    seed?: SignedEvent[],
  ): Promise<SignedEvent[]> {
    const out: SignedEvent[] = []
    let until: number | undefined
    /*
      `seed` is this filter's first page, already fetched in the batch and
      already judged inconclusive there — so the completeness test is not
      repeated here, only the cursor is taken from it. The request that produced
      it is the one this loop would otherwise make first: same filter, same
      `limit`, no `until`.
    */
    if (seed && seed.length > 0) {
      out.push(...seed)
      until = Math.min(...seed.map((e) => e.created_at))
    }
    for (let page = 0; ; page++) {
      if (page >= maxPages) {
        throw new Error(
          `queryAll: gave up after ${maxPages} pages — refusing to return a partial set`,
        )
      }
      const events = await this.query([
        { ...filter, limit: pageSize, ...(until === undefined ? {} : { until }) },
      ])
      if (events.length === 0) break
      out.push(...events)

      /*
        A page smaller than one this relay has already delivered is the end of
        the filter, and no confirming round trip is needed to know it.

        The reason the confirmation existed is real: a page shorter than the
        `limit` we asked for is ambiguous, because the relay clamps to
        `min(requested, ceiling)` and might have clamped at exactly this many.
        But that requires the ceiling to *equal* this page's size — and the
        ceiling is one constant for the relay, already known to be at least
        `observedPageCeiling`. So `n < observedPageCeiling` rules the clamp out
        arithmetically rather than by trusting anything.

        Deliberately not NIP-11's `limitation.max_limit`. That number is a
        claim: a relay advertising more than it clamps to would make every page
        look short and the first one get mistaken for the whole set, which is
        exactly the SHA-8 bug this loop exists to prevent. An observed page is
        evidence — the relay demonstrably produced it.

        Conservative before it has evidence: the first filter through a fresh
        `Relay` still pays the confirmation, and so does any page that ties the
        largest seen so far — which means **the widest filter always confirms**,
        since it ties its own bound on every read. So the floor is one request
        per filter plus one, not one per filter.

        Measured on Ship's `loadAll` against production: **66 requests to 35
        cold and 34 warm**, the same fold event for event, and 8.8 s to 0.9 s
        alongside the concurrency of 0.4.0.
      */
      if (events.length > this.observedPageCeiling) this.observedPageCeiling = events.length
      if (events.length < pageSize && events.length < this.observedPageCeiling) break

      const oldest = Math.min(...events.map((e) => e.created_at))
      if (until !== undefined && oldest >= until) {
        if (events.length >= pageSize) {
          throw new Error(
            `queryAll: more than ${pageSize} events share created_at=${until} — cannot page without skipping`,
          )
        }
        break
      }
      until = oldest
    }
    return out
  }
}
