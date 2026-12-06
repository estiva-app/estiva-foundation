/**
 * Relay reads over the tab's open connection (OPT-2).
 *
 * Every `POST /query` costs an Estiva ID `/sign` first, for its NIP-98 auth,
 * and buzz's replay guard refuses a reused auth event, so the signature cannot
 * be cached: two round trips per read, against a bucket of 300 a minute per
 * pubkey that Ship draws on too. On 7 Oct Katerina clicked through topics
 * quickly and the relay refused 57 of her reads in a minute; the switch probe's
 * `--hammer 60` reproduced it on production (379 reads, 96 refused).
 *
 * The socket is authenticated once (NIP-42), so a read there is one REQ, closed
 * at EOSE. Same NIP-01 filters, same answer: buzz resolves channel access per
 * REQ with the same membership check as `/query`, and plain filters take the
 * same query (the bridge's window and feed clamps need extension flags Peek
 * never sends). A `search` was the exception until 2026-10-19 — whole words on
 * a REQ, `search_mode` honoured only over HTTP — and SPEC §5.2 now makes it
 * one rule on both. What changes is the meter — a REQ is one frame of 50 per 5 s
 * per pubkey (`connection.rs` `enforce_ws_admission`); CLOSE is free.
 *
 * HTTP stays the path for anything the socket cannot answer properly: no
 * socket within {@link LIVE_WAIT_MS}, a different pubkey, the socket's own
 * quota paused, or a REQ that never finishes. Returning `null` says so.
 *
 * Moved from Peek's `src/nostr/socketRead.ts` (4fdfb448). What is the app's own is passed in: its share of the
 * person's allowance ({@link SocketReaderPacing}), the frame shaper that counts its other frames
 * ({@link SocketFrameHooks}), the token it signs in with, and where it records what it asked.
 */
import type { ReconcileOutcome, SignedEvent } from '@estiva-app/protocol'
import type { LiveClient } from './live-client.js'
import { matchesSnapshotFilter, type SnapshotFilter } from './event-snapshot.js'
import { createInFlight, createPacer, type ReadLane } from './read-pacer.js'
import { retryHintMs, type RelayBudget } from './refresh.js'

/** How a read is paced: `first` is a page's first read, which the app's frame shaper keeps room for (PEE-7). */
export type QueryLane = ReadLane | 'first'

/**
 * A read over the tab's socket, or `null` when it should go over HTTP instead. The app installs one and its plain
 * read asks it first.
 */
export type SocketReader = ((
  relayUrl: string,
  filters: Record<string, unknown>[],
  pubkey?: string,
  options?: { lane?: QueryLane },
) => Promise<{ ok: boolean; events: SignedEvent[]; reason?: string } | null>) & {
  /** Move the `ahead` reads still waiting into the click lane (PEE-5): the person just acted. */
  promoteAhead?(): void
  /**
   * NIP-77 over the tab's connection (THE-6): what the relay has for `filter` that the copy lacks, and what the copy
   * holds that the relay no longer returns. Paced as one REQ. Never rejects: `ok: false` means ask plainly.
   */
  reconcile?(
    relayUrl: string,
    filter: Record<string, unknown>,
    held: readonly { id: string; created_at: number }[],
    pubkey: string,
    options?: { lane?: QueryLane },
  ): Promise<ReconcileOutcome>
  /** Whether {@link reconcile} could compare now: not paused, this person's socket, this relay. */
  canReconcile?(relayUrl: string, pubkey: string): boolean
}

/**
 * How long a catch-up's NEG-OPEN waits for the relay's first round (THE-6). Buzz answers in well under a second; a
 * silent one is asked plainly after this, so the silence still shows within about 30 s (5cd7579f): this, then a REQ's
 * {@link EOSE_TIMEOUT_MS}, then HTTP's 15 s. A relay that keeps answering other questions on the socket meanwhile is
 * building a big set, and is waited for up to `RECONCILE_SLOW_MS` (20 s) more before that plain ask.
 */
export const RECONCILE_WAIT_MS = 5_000
/**
 * The longest a catch-up waits out the socket's quota pause before it is asked whole over HTTP instead (THE-15). The
 * quota is the person's, spent by all their apps, and buzz counts it over 5 s, so its pause is never longer: Miky's
 * reopens met 0–3 s on 26 Nov. Asking whole cost such a reopen 7–11 MB; waiting costs the seconds of the pause.
 */
export const RECONCILE_QUOTA_WAIT_MS = 5_000
/** How far a relay's "retry in Ns" may be under the real wait: buzz states whole seconds. */
const RELAY_WAIT_ROUNDING_MS = 1_000
/** Buzz parses a REQ with more and answers a bare NOTICE — no CLOSED, so the read would only time out. */
export const MAX_FILTERS_PER_REQ = 10
/**
 * The app's share of the person's allowance on the relay, which all their apps spend: buzz meters 50 frames per 5 s
 * per pubkey on the socket and 300 requests a minute over HTTP. Each app leaves room for the others, so the numbers
 * are the app's own; Peek's, with why each is what it is, are in its `src/nostr/socketRead.ts`.
 */
export interface SocketReaderPacing {
  /** Metered frames this tab sends per `windowMs`, the reads and the app's other frames together. */
  perWindow: number
  /** The pacer's window: the relay's 5 s, with the margin the app's frame shaper keeps. */
  windowMs: number
  /** Slots of each window a read loaded ahead leaves for clicks (PEE-5): the `ahead` lane takes `perWindow` less this. */
  aheadReserve: number
  /** Reads this tab may send over HTTP a minute after waiting {@link SPILL_AFTER_MS} for the socket. */
  spillPerMinute: number
  /** Of `spillPerMinute`, how many a read loaded ahead may take. */
  aheadSpillPerMinute: number
}

/**
 * A read that has waited this long for a socket slot goes over HTTP instead, a separate meter, while this tab has
 * spilled fewer than its `spillPerMinute` there. Clicking around fast asks ~50 reads per 5 s, more than either meter
 * allows alone. Boot (~60 REQs) and the first topic open (~50) also ask more than a window: kept on the socket, that
 * open took 7.5 s, not 3.0 s; spilling costs it ~1 /sign (Miky, OPT-2, 2026-10-08).
 */
export const SPILL_AFTER_MS = 1_000
/** How long a read waits for a socket that is still connecting before it goes over HTTP. */
export const LIVE_WAIT_MS = 3_000
/**
 * A REQ with no EOSE by then is closed and asked again over HTTP. Buzz ends a
 * REQ with no EOSE at all when its send buffer to this tab is full (`req.rs`,
 * `if !conn.send(msg) { return }`); the slowest answered read under the
 * `--hammer` took 6.5 s.
 */
export const EOSE_TIMEOUT_MS = 10_000
/**
 * REQs answering at once. Buzz queues at most 1,000 frames to a connection —
 * one per event — and drops the connection after 15 sends in a row find the
 * queue full, which a busy tab (not reading its socket while it renders) and a
 * few wide reads arriving together reached in the v5 switch probe.
 */
export const MAX_REQS_IN_FLIGHT = 4
/**
 * NIP-77 comparisons open at once, in a lane of their own beside the REQs'. A comparison's frames are fingerprints and
 * ids, never events, so the send-queue limit above is not theirs. Sharing it, one slow comparison (a whole issue list
 * the relay took 1.4–4.3 s to compare, 6 Dec) held a slot through it, and the small ones a screen waits for queued four
 * at a time behind it: a reopened topic was whole at 4.1 s. Buzz keeps at most 8 open per connection
 * (`MAX_OPEN_PER_CONNECTION`, `neg.rs`); 6 leaves room for one closing while the next opens.
 */
export const MAX_COMPARISONS_IN_FLIGHT = 6

type Answer = { ok: boolean; events: SignedEvent[]; reason?: string }

/** A CLOSED that says nothing about the filters — the socket's state, or the relay's — so it is retried over HTTP. */
const TRANSIENT = /^(rate-limited|auth-required|error):/

/** NIP-01's fields that `matchesSnapshotFilter` judges exactly: a read asking only these can share a REQ (PEE-5). */
const PACKABLE = new Set(['ids', 'kinds', 'authors', 'since', 'until', 'limit'])

/** The keys only the relay's `/query` reads (SPEC §6.13): a filter carrying one never goes over the socket. */
const QUERY_ONLY = ['fields', 'text']

function packable(filters: Record<string, unknown>[]): boolean {
  return filters.every((filter) => Object.keys(filter).every((key) => PACKABLE.has(key) || /^#.$/.test(key)))
}

/** What the relay would have answered `filters` alone, out of a shared REQ's events: per filter, its matches, newest first, at most its `limit`. */
export function answerOf(filters: Record<string, unknown>[], events: SignedEvent[]): SignedEvent[] {
  const seen = new Set<string>()
  const answer: SignedEvent[] = []
  for (const filter of filters) {
    const matching = events
      .filter((event) => matchesSnapshotFilter(filter as SnapshotFilter, event))
      .sort((a, b) => b.created_at - a.created_at)
    const limit = typeof filter.limit === 'number' ? filter.limit : matching.length
    for (const event of matching.slice(0, limit)) {
      if (seen.has(event.id)) continue
      seen.add(event.id)
      answer.push(event)
    }
  }
  return answer
}
type Outcome =
  | { kind: 'events'; events: SignedEvent[] }
  | { kind: 'closed'; reason: string }
  | { kind: 'lost'; why: string }

/**
 * The app's frame shaper, which sends the socket's frames no faster than the relay meters them and counts the ones
 * the reader does not (the live watches). Without one, the reader sends as the pacer lets it and keeps no room for a
 * first page.
 */
export interface SocketFrameHooks {
  /** Send a read's frame: counted by the pacer already, so the shaper does not count it again. */
  asRead<T>(send: () => T): T
  /** Send a first page's frame (PEE-7), ahead of the frames waiting for room. */
  first<T>(send: () => T): T
  /** How long a first page's frame would wait for room now. */
  firstWaitMs(now: () => number): number
  /** A first page is being read: the shaper keeps it room until the returned function says it was answered. */
  readingFirst(now: () => number): () => void
}

const noFrameHooks: SocketFrameHooks = {
  asRead: (send) => send(),
  first: (send) => send(),
  firstWaitMs: () => 0,
  readingFirst: () => () => {},
}

/** One read the reader was asked for: where it waited, and how it was answered. */
export interface SocketReadRecord {
  at: number
  reqs: number
  liveWaitMs: number
  pacerWaitMs: number
  answerMs: number
  /** `socket`, `http: <why>`, or `refused ahead: <why>`. */
  via: string
  /** `ahead` for a read loaded before it was asked for (PEE-5). */
  lane?: QueryLane
}

export interface SocketReaderOptions {
  /** The tab's live client for `relayUrl`, or null when the tab's socket is another relay's. */
  getClient(relayUrl: string): LiveClient | null
  /** The pubkey the socket authenticates as, or null when the tab has no credential. */
  currentPubkey(): string | null
  budget: Pick<RelayBudget, 'noteRateLimited' | 'pausedForMs'>
  /** HTTP's own pause: a read does not spill there while it is set. */
  httpBudget: Pick<RelayBudget, 'pausedForMs'>
  /** The app's share of the person's allowance. */
  pacing: SocketReaderPacing
  /** The app's frame shaper. */
  frames?: SocketFrameHooks
  /** Metered frames the socket sent outside this reader since `floor`, oldest first. */
  otherFrames?: (floor: number) => number[]
  /** The relay refused a read for the person's quota, its window freeing in `retryMs`. */
  relayFull?: (retryMs: number) => void
  /** How long the relay's window stays full of frames none of this app's loads sent, after such a refusal. */
  relayFullForMs?: () => number
  /** Each REQ and NEG-OPEN sent, with the relay's CLOSED or NEG-ERR reason when it refused it. */
  onRequest?: (verb: 'REQ' | 'NEG-OPEN', filters: Record<string, unknown>[], refused: string | null) => void
  /** The relay answered a comparison, whether or not anything was missing (5cd7579f: that ends a silent relay). */
  onAnswered?: (ok: boolean) => void
  /** Each read asked of the reader: where it waited, and how it was answered. */
  onRead?: (record: SocketReadRecord) => void
  now?: () => number
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
  log?: (message: string, detail?: Record<string, unknown>) => void
}

const host = globalThis as unknown as { setTimeout(fn: () => void, ms: number): unknown; clearTimeout(handle: unknown): void }

/** A {@link SocketReader} that can also move the reads loaded ahead into the click lane, and say what waits. */
export type LanedSocketReader = SocketReader & {
  promoteAhead(): void
  waiting(): {
    pacer: { click: number; ahead: number }
    inFlight: { click: number; ahead: number }
    waiting: { click: number; ahead: number }
    /** The NIP-77 comparisons, in their own lane ({@link MAX_COMPARISONS_IN_FLIGHT}). */
    comparing: { inFlight: { click: number; ahead: number }; waiting: { click: number; ahead: number } }
  }
}

export function createSocketReader(options: SocketReaderOptions): LanedSocketReader {
  const now = options.now ?? Date.now
  const setTimer = options.setTimer ?? ((fn, ms) => host.setTimeout(fn, ms))
  const clearTimer = options.clearTimer ?? ((handle) => host.clearTimeout(handle))
  const log = options.log ?? (() => {})
  const { pacing } = options
  const frames = options.frames ?? noFrameHooks
  const onRequest = options.onRequest ?? (() => {})
  const pacer = createPacer({
    perWindow: pacing.perWindow,
    windowMs: pacing.windowMs,
    reserve: pacing.aheadReserve,
    now,
    timers: { setTimeout: setTimer, clearTimeout: clearTimer },
    others: options.otherFrames,
  })
  const inFlight = createInFlight(MAX_REQS_IN_FLIGHT)
  const comparing = createInFlight(MAX_COMPARISONS_IN_FLIGHT)
  // The relay's quota refused a read: pause, and count its window as full (THE-15), since the person's other apps
  // filled it unseen. The relay's stated wait, or the pause the budget took when it named none.
  const quotaRefused = (reason: string) => {
    options.budget.noteRateLimited(reason)
    const resetMs = retryHintMs(reason) ?? options.budget.pausedForMs()
    options.relayFull?.(resetMs)
    // The relay's window starts again then: what this tab sent before it stops counting (SPD-7). Its wait is in whole
    // seconds and may be rounded down, so a second more: a burst into the old window's last moments is refused again.
    pacer.relayRollsOver(now() + resetMs + RELAY_WAIT_ROUNDING_MS)
  }
  const spilled: number[] = []
  const spill = {
    afterMs: SPILL_AFTER_MS,
    allowed() {
      const floor = now() - 60_000
      while (spilled.length > 0 && spilled[0] <= floor) spilled.shift()
      if (spilled.length >= pacing.spillPerMinute || options.httpBudget.pausedForMs() > 0) return false
      spilled.push(now())
      return true
    },
  }
  const aheadSpilled: number[] = []
  /** `extra` more reads going over HTTP with the one asked about: a pack's others. */
  const aheadSpill = {
    afterMs: SPILL_AFTER_MS,
    allowed(extra = 0) {
      const floor = now() - 60_000
      while (aheadSpilled.length > 0 && aheadSpilled[0] <= floor) aheadSpilled.shift()
      while (spilled.length > 0 && spilled[0] <= floor) spilled.shift()
      if (aheadSpilled.length + 1 + extra > pacing.aheadSpillPerMinute || spilled.length + 1 + extra > pacing.spillPerMinute) return false
      if (options.httpBudget.pausedForMs() > 0) return false
      for (let i = 0; i <= extra; i++) {
        aheadSpilled.push(now())
        spilled.push(now())
      }
      return true
    },
  }

  function waitForLive(client: LiveClient): Promise<boolean> {
    const state = client.state()
    if (state === 'live') return Promise.resolve(true)
    if (state === 'failed') return Promise.resolve(false)
    return new Promise((resolve) => {
      const timer = setTimer(() => finish(false), LIVE_WAIT_MS)
      const stop = client.onState((next) => {
        if (next === 'live') finish(true)
        else if (next === 'failed') finish(false)
      })
      function finish(live: boolean) {
        clearTimer(timer)
        stop()
        resolve(live)
      }
    })
  }

  /** One REQ, closed at EOSE. A subscription left open would be re-sent on every reconnect. */
  function reqOnce(client: LiveClient, filters: Record<string, unknown>[], first = false): Promise<Outcome> {
    return new Promise((resolve) => {
      const events: SignedEvent[] = []
      let done = false
      let sub: { close(): void } | null = null
      const finish = (outcome: Outcome) => {
        if (done) return
        done = true
        clearTimer(timer)
        stopState()
        sub?.close()
        resolve(outcome)
      }
      const timer = setTimer(() => finish({ kind: 'lost', why: 'no EOSE' }), EOSE_TIMEOUT_MS)
      // Leaving `live` means the REQ may never be answered, and the relay would
      // be sent it again on reconnect; HTTP answers it now instead.
      const stopState = client.onState((state) => {
        if (state !== 'live') finish({ kind: 'lost', why: state })
      })
      const subscribe = () =>
        frames.asRead(() =>
          client.relay.subscribe(filters, (event) => events.push(event), {
            onEose: () => finish({ kind: 'events', events }),
            onClosed: (reason) => finish({ kind: 'closed', reason }),
            // A refused read goes to HTTP now (TRANSIENT), not over the socket after the live client's wait.
            retryRateLimited: false,
          }),
        )
      sub = first ? frames.first(subscribe) : subscribe()
      if (done) sub.close()
    })
  }

  async function readChunk(client: LiveClient, filters: Record<string, unknown>[], lane: QueryLane): Promise<Outcome> {
    // A first page takes no slot (PEE-7): it is two or three REQs, and the slots are held by reads the frame shaper
    // keeps waiting for it.
    if (lane === 'first') return reqInSlot(client, filters, () => {}, true)
    return reqInSlot(client, filters, await inFlight.acquire(lane))
  }

  /*
    Reads loaded ahead share REQs (PEE-5). The relay meters frames, not
    filters, and what Desk's loader asks is mostly one-filter reads — a
    profile, an app's manifest — that a REQ of their own would spend a whole
    slot on. Each waits here; when the pacer grants the `ahead` lane a slot,
    everything waiting then goes out as one REQ of at most ten distinct
    filters, and each read is handed what its own filters match, at most each
    filter's `limit`, newest first — what the relay would have answered it.
  */
  type Pack = { client: LiveClient; filters: Record<string, unknown>[]; promoted: boolean; resolve: (outcome: Outcome | 'alone' | 'http') => void }
  type Queue = { packs: Pack[]; packing: boolean; click: boolean }
  const ahead: Queue = { packs: [], packing: false, click: false }
  /*
    A click's read shares too (THE-22): a reopen asks about twenty one-filter reads in its first seconds, a profile, a
    manifest, an app's settings, each a whole REQ of the 40 the window allows, which pushed the Desk's own catch-ups
    into the next window 6 s later. Only with other clicks, in a queue of their own: never behind a read loaded ahead
    that waits for what the window leaves over, nor in a REQ that answers only once that read has.
  */
  const clicks: Queue = { packs: [], packing: false, click: true }

  function readPacked(client: LiveClient, filters: Record<string, unknown>[], click = false): Promise<Outcome | 'alone' | 'http'> {
    return new Promise((resolve) => {
      const queue = click ? clicks : ahead
      queue.packs.push({ client, filters, promoted: click, resolve })
      void pumpPacks(queue)
    })
  }

  /** The reads at the front that go out as one REQ, and their filters. */
  function frontPack(packs: Pack[]): { pack: Pack[]; merged: Map<string, Record<string, unknown>> } {
    const client = packs[0].client
    const merged = new Map<string, Record<string, unknown>>()
    let count = 0
    for (; count < packs.length && packs[count].client === client; count++) {
      const keys = packs[count].filters.map((filter) => JSON.stringify(filter))
      const fresh = new Set(keys.filter((key) => !merged.has(key))).size
      if (count > 0 && merged.size + fresh > MAX_FILTERS_PER_REQ) break
      packs[count].filters.forEach((filter, i) => merged.set(keys[i], filter))
    }
    return { pack: packs.slice(0, count), merged }
  }

  async function pumpPacks(queue: Queue) {
    if (queue.packing) return
    queue.packing = true
    const { packs } = queue
    try {
      while (packs.length > 0) {
        // Asked for as the person's own once they have acted: a click may be waiting on one of these.
        const lane: ReadLane = queue.click || packs[0].promoted ? 'click' : 'ahead'
        // Over HTTP, each read of the pack goes as its own POST, so each counts against the allowance.
        let spilling = 0
        const packSpill = {
          afterMs: SPILL_AFTER_MS,
          allowed: () => {
            const size = frontPack(packs).pack.length
            const ok = lane === 'click' ? spill.allowed() : aheadSpill.allowed(size - 1)
            if (ok) spilling = lane === 'click' ? 1 : size
            return ok
          },
        }
        if ((await pacer.take(1, { lane, spill: packSpill })) === 'http') {
          for (const read of packs.splice(0, spilling)) read.resolve('http')
          continue
        }
        const release = await inFlight.acquire(lane)
        const { pack, merged } = frontPack(packs)
        packs.splice(0, pack.length)
        void reqInSlot(pack[0].client, [...merged.values()], release, false, pack.length > 1).then((outcome) => {
          for (const read of pack) {
            if (outcome.kind === 'events') read.resolve({ kind: 'events', events: answerOf(read.filters, outcome.events) })
            // The relay's verdict on one filter is not the others': each is asked again alone.
            else if (pack.length > 1 && outcome.kind === 'closed' && !TRANSIENT.test(outcome.reason)) read.resolve('alone')
            else read.resolve(outcome)
          }
        })
      }
    } finally {
      queue.packing = false
    }
  }

  async function reqInSlot(client: LiveClient, filters: Record<string, unknown>[], release: () => void, first = false, shared = false): Promise<Outcome> {
    let outcome: Outcome
    try {
      if (client.state() !== 'live') return { kind: 'lost', why: client.state() }
      outcome = await reqOnce(client, filters, first)
    } finally {
      release()
    }
    // A REQ naming only Folders the reader is not in is CLOSED; `/query` answers
    // the same filters `200 []` (`repair_requested_channel_access` just leaves
    // them out). The callers were written against the second. A REQ several reads shared says it of one of them, not
    // which: each is asked again alone, and the one naming that Folder is answered `[]` then.
    if (!shared && outcome.kind === 'closed' && outcome.reason.startsWith('restricted: not a channel member')) {
      outcome = { kind: 'events', events: [] }
    }
    onRequest('REQ', filters, outcome.kind === 'closed' ? outcome.reason : null)
    // Only a quota refusal pauses the socket's reads; "too many concurrent
    // requests" is the relay's own load, and the next read may well get in.
    if (outcome.kind === 'closed' && /quota exceeded/.test(outcome.reason)) quotaRefused(outcome.reason)
    return outcome
  }

  const read: SocketReader = async (relayUrl, filters, pubkey, { lane = 'click' } = {}) => {
    const asked = now()
    const note = (via: string, at: Partial<SocketReadRecord> = {}) =>
      options.onRead?.({ at: asked, reqs: 0, liveWaitMs: 0, pacerWaitMs: 0, answerMs: 0, via, lane, ...at })
    // A read loaded ahead goes over HTTP, whose meter Ship and every write
    // share, only when it waited and its own smaller allowance let it
    // (`aheadSpillPerMinute`): whatever else would send it there fails it,
    // and the loader stops.
    const overHttp = (why: string, at: Partial<SocketReadRecord> = {}): Answer | null => {
      if (lane === 'ahead' && why !== 'spilled') {
        note(`refused ahead: ${why}`, at)
        return { ok: false, events: [], reason: `ahead: ${why}` }
      }
      note(`http: ${why}`, at)
      return null
    }
    if (filters.length === 0) return lane === 'ahead' ? { ok: true, events: [] } : null
    // The list read and the open read (`fields`, `text`; SPEC §6.13) are `/query`'s alone: a REQ ignores them and
    // answers every first record, so a deleted project reads as listed and a list as its first records (ALO-6).
    // Loaded ahead, it takes the ahead allowance at once, since no wait would put it on the socket; past it, refused.
    if (filters.some((filter) => QUERY_ONLY.some((key) => key in filter)))
      return overHttp(lane === 'ahead' && aheadSpill.allowed() ? 'spilled' : 'query-only read')
    if (options.budget.pausedForMs() > 0) return overHttp('socket paused')
    // The relay's window is still full of the person's other apps' frames (THE-15): a click's plain question costs the
    // same bytes over HTTP, and the Desk's rows should not wait behind the catch-ups that must wait for the socket.
    if (lane !== 'ahead' && (options.relayFullForMs?.() ?? 0) > 0) return overHttp('socket full')
    const socketPubkey = options.currentPubkey()
    if (!socketPubkey || (pubkey && pubkey !== socketPubkey)) return overHttp('other pubkey')
    const client = options.getClient(relayUrl)
    if (!client) return overHttp('other relay')
    const live = await waitForLive(client)
    const liveWaitMs = now() - asked
    if (!live) return overHttp('not live', { liveWaitMs })

    const chunks: Record<string, unknown>[][] = []
    for (let i = 0; i < filters.length; i += MAX_FILTERS_PER_REQ) chunks.push(filters.slice(i, i + MAX_FILTERS_PER_REQ))
    const reqs = chunks.length
    // One POST beats a whole window of REQs for a read this wide.
    if (reqs > (lane === 'ahead' ? pacing.perWindow - pacing.aheadReserve : pacing.perWindow)) return overHttp('too wide', { reqs, liveWaitMs })
    let outcomes: Outcome[] | null = null
    let pacerWaitMs = 0
    if ((lane === 'ahead' || lane === 'click') && reqs === 1 && packable(filters)) {
      const packed = await readPacked(client, filters, lane === 'click')
      if (packed === 'http') return overHttp('spilled', { reqs, liveWaitMs, pacerWaitMs: now() - asked - liveWaitMs })
      if (packed !== 'alone') outcomes = [packed]
    }
    if (!outcomes) {
      if (lane === 'first') {
        // Past the pacer, which counts its frames as others' (PEE-7): the shaper keeps it room, and the cap is the shaper's.
        // A window already full would hold it there longer than a click's read waits before it goes over HTTP.
        if (frames.firstWaitMs(now) > SPILL_AFTER_MS && spill.allowed()) {
          log('socket read spilled to HTTP', { reqs })
          return overHttp('spilled', { reqs, liveWaitMs })
        }
        const answered = frames.readingFirst(now)
        try {
          outcomes = await Promise.all(chunks.map((chunk) => readChunk(client, chunk, lane)))
        } finally {
          answered()
        }
      } else {
        const via = await pacer.take(reqs, { lane, spill: lane === 'ahead' ? aheadSpill : spill })
        pacerWaitMs = now() - asked - liveWaitMs
        if (via === 'http') {
          log('socket read spilled to HTTP', { reqs })
          return overHttp('spilled', { reqs, liveWaitMs, pacerWaitMs })
        }
        outcomes = await Promise.all(chunks.map((chunk) => readChunk(client, chunk, lane)))
      }
    }
    const timing = { reqs, liveWaitMs, pacerWaitMs, answerMs: now() - asked - liveWaitMs - pacerWaitMs }

    const unanswered = outcomes.find((o) => o.kind === 'lost' || (o.kind === 'closed' && TRANSIENT.test(o.reason)))
    if (unanswered) {
      const why = 'why' in unanswered ? unanswered.why : 'reason' in unanswered ? unanswered.reason : ''
      log('socket read went over HTTP', { why })
      return overHttp(why.split(';')[0], timing)
    }
    note('socket', timing)
    // Anything else CLOSED is the relay's answer to these filters (`restricted:`,
    // `blocked:`), the same verdict `/query` gives with a 4xx.
    const closed = outcomes.find((o): o is Extract<Outcome, { kind: 'closed' }> => o.kind === 'closed')
    if (closed) return { ok: false, events: [], reason: closed.reason } satisfies Answer

    const seen = new Set<string>()
    const events: SignedEvent[] = []
    for (const outcome of outcomes) {
      if (outcome.kind !== 'events') continue
      for (const event of outcome.events) {
        if (seen.has(event.id)) continue
        seen.add(event.id)
        events.push(event)
      }
    }
    return { ok: true, events } satisfies Answer
  }
  /*
    NIP-77 (THE-6): one NEG-OPEN, which the relay meters as one REQ, and its NEG-MSG rounds, which it does not. So it
    waits for a pacer slot like a REQ, and for a slot among the comparisons (MAX_COMPARISONS_IN_FLIGHT), not the REQs';
    and never spills: asking plainly is the fallback, and the caller does that itself on `ok: false`.
  */
  const reconcile: NonNullable<SocketReader['reconcile']> = async (relayUrl, filter, held, pubkey, { lane = 'click' } = {}) => {
    const unsupported = (message: string): ReconcileOutcome => ({ ok: false, reason: 'unsupported', message })
    // A short quota pause is waited out: the catch-up's fallback would ask the whole question over HTTP (THE-15).
    // Looped, since another refusal, here or in another tab, can extend it.
    let waited = 0
    for (let pause = options.budget.pausedForMs(); pause > 0; pause = options.budget.pausedForMs()) {
      if (waited + pause > RECONCILE_QUOTA_WAIT_MS) return unsupported('socket paused')
      await new Promise<void>((done) => void setTimer(done, pause))
      waited += pause
    }
    const socketPubkey = options.currentPubkey()
    if (!socketPubkey || pubkey !== socketPubkey) return unsupported('other pubkey')
    const client = options.getClient(relayUrl)
    if (!client) return unsupported('other relay')
    if (!(await waitForLive(client))) return unsupported('not live')
    const readLane = lane === 'ahead' ? 'ahead' : 'click'
    await pacer.take(1, { lane: readLane })
    const release = await comparing.acquire(readLane)
    let outcome: ReconcileOutcome
    try {
      if (client.state() !== 'live') return unsupported('not live')
      outcome = await frames.asRead(() => client.relay.reconcile(filter, held, { timeoutMs: RECONCILE_WAIT_MS, retryRateLimited: false }))
    } finally {
      release()
    }
    // The relay answered, whether or not anything was missing: that ends a silent relay as a REQ's answer does (5cd7579f).
    if (outcome.ok || outcome.reason === 'refused' || outcome.reason === 'blocked') options.onAnswered?.(outcome.ok)
    onRequest('NEG-OPEN', [filter], outcome.ok ? null : outcome.message)
    if (!outcome.ok && /quota exceeded/.test(outcome.message)) quotaRefused(outcome.message)
    return outcome
  }

  const canReconcile = (relayUrl: string, pubkey: string) =>
    options.budget.pausedForMs() <= RECONCILE_QUOTA_WAIT_MS && options.currentPubkey() === pubkey && !!options.getClient(relayUrl)

  return Object.assign(read, {
    reconcile,
    canReconcile,
    promoteAhead: () => {
      for (const waiting of ahead.packs) waiting.promoted = true
      pacer.promote()
    },
    waiting: () => ({ pacer: pacer.waiting(), ...inFlight.state(), comparing: comparing.state() }),
  })
}
