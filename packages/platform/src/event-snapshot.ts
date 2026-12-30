/**
 * A copy of what the relay told one person, kept on the device (PEE-2).
 *
 * The copy holds **signed events**, the stores' raw input, never a folded view:
 * a fold can change shape in any release, an event cannot. So an app draws
 * from the copy by running the reads it would have sent, against the copy, and
 * folding the answer exactly as it folds the relay's — and then sends the same
 * reads to the relay and folds again. Nothing here knows which app or store it
 * feeds.
 *
 * ## What the copy may answer
 *
 * A read whose every filter has been answered by the relay before, on this
 * device, for this person. Its key leaves out `since` and `until`, which are
 * usually a clock: "the last 30 days" asked yesterday is the same question.
 * A filter never asked, or a `search`, is not answered — an empty answer from
 * a copy that simply never saw the question would draw "nothing here", which
 * is a claim, where no answer draws today's placeholder.
 *
 * A filter asked about a different set is answered too, when the relay has
 * answered every value in it whole. Apps pool a set of files into lists —
 * `'#a': [25 addresses]`, `authors: [everyone named]` — and the list changes
 * whenever the set does, so a reload asked lists the relay never saw, though
 * it had answered each file in them (Miky's Screener, 13 Oct). A filter is
 * covered when, for one of its list fields, filters the same in every other
 * field (`limit` aside) were answered whole and their lists hold every value
 * it asks. Whole means not cut by a `limit`: below it, or past the most events
 * the filter can match — one version of each replaceable event per author, of
 * each addressable one per author and `d`, one event per id.
 *
 * ## Keeping it honest without a sequence number
 *
 * The relay has no change feed to replay, so every answer it gives is also a
 * correction: an event the copy holds that matches a filter the relay just
 * answered, and is not in that answer, is gone (deleted, or in a Folder this
 * person has lost — Buzz answers lost access with an empty list). When the
 * answer was cut by its `limit`, only the window it covers is judged: below
 * its oldest event the relay said nothing. A `kind:5` drops the events it
 * names that its own author signed. A replaceable event keeps only its newest.
 *
 * ## Plaintexts
 *
 * An app's own blob is ciphertext on the wire; decrypting it is a round trip
 * the relay's signer meters. The plaintext is the person's own data, so it is
 * kept beside the event that carried it and handed back for the same
 * ciphertext — which always decrypts to the same text, so it is never stale.
 *
 * ## File lists
 *
 * A list read (SPEC §6.13, `"fields": "newest"`) is answered by the relay's own
 * rules — each file's current changes, deleted files left out — which no set of
 * held events can judge. So the copy remembers the ids of each list's last
 * answer instead: its first records, and the changes whose `a` names one of
 * them. That is what a catch-up tells the relay it holds; after it, the list's
 * ids are what it held, less those the relay no longer lists, plus those it
 * fetched. An id that leaves a list leaves only that list: a replaced change or
 * a deleted file is still a signed event that may be read by id.
 *
 * A list that names its files by `#d` is remembered **file by file**: each file's share of the last answer that
 * named it, whichever set it was asked in. Apps pool a set of files into such lists and cut them in arrival order, so
 * the sets change as the files do; remembered set by set, a day in Leaf left hundreds of old sets behind, and past
 * {@link SNAPSHOT_MAX_LISTS} the copy let go of lists an earlier page still needed (LEAFO-11). A set asked again, in
 * whatever cut, is answered by its files.
 *
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-file-list-catches-up-with-nip-77-too.md
 */
import type { SignedEvent } from '@estiva-app/protocol'

/** A Nostr filter as an app sends it: `ids`, `kinds`, `authors`, `#x`, `since`, `until`, `limit`. */
export type SnapshotFilter = Record<string, unknown>

/** One event in storage, with the plaintext of its content when the app kept one. */
export interface StoredSnapshotEvent {
  event: SignedEvent
  plaintext?: string
  /** Epoch ms of the last answer that carried it: the oldest go first past the cap. */
  seenAt: number
}

/** What a scope holds in storage. */
export interface SnapshotRecord {
  version: number
  events: StoredSnapshotEvent[]
  /** The keys of every filter the relay has answered (see {@link snapshotFilterKey}). */
  filters: string[]
  /** Those of them whose last answer was whole, not cut by its `limit`; absent in a copy written before 0.6. */
  whole?: string[]
  /**
   * Each list read's last answer, by {@link snapshotListKey}; one naming files by `#d`, as one list per file (since
   * 0.32, a copy written before is split as it is read). Absent in a copy written before 0.14.
   */
  lists?: Record<string, string[]>
  /** Whether it has let data go to make room since it was started empty; absent in a copy written before 0.33. */
  letGo?: boolean
  /**
   * The ids of events it let go so, the newest {@link MAX_LOST}, in an app that says what it had (`noteHeldAtOpen`).
   * Past those, an answer that lost only some of its events is taken for whole; one that lost them all never is.
   */
  lost?: string[]
}

/** What changed since the last save. */
export interface SnapshotChange {
  version: number
  /** The storage's sign-out count when the copy was read: a save from before a sign-out is refused. */
  epoch: number
  put: StoredSnapshotEvent[]
  remove: string[]
  filters: string[]
  whole: string[]
  /** Every list's ids, when one changed since the last save; absent, the stored lists stay. */
  lists?: Record<string, string[]>
  letGo?: boolean
  /** Those let go since the last save, added to {@link SnapshotRecord.lost}. */
  lost?: string[]
}

const MAX_LOST = 5_000
/** Both tabs' lost ids, not one's over the other's. */
const lostSoFar = (stored: string[] | undefined, since: string[] | undefined) => {
  if (!since?.length) return stored
  // Lost again is lost now, not when it first was.
  const again = new Set(since)
  return [...(stored ?? []).filter((id) => !again.has(id)), ...again].slice(-MAX_LOST)
}

/** How much of what a page asked for its copy had when the page was opened. */
export type CopyHad = 'all' | 'some' | 'none'

/** Where a copy lives between page loads. {@link indexedDbSnapshotStorage} is the browser's. */
export interface SnapshotStorage {
  /** A scope's record, or null; and the storage's sign-out count, which every save names. */
  load(scope: string): Promise<{ epoch: number; record: SnapshotRecord | null }>
  /** Writes nothing when `change.epoch` is not the current count: somebody signed out since. */
  save(scope: string, change: SnapshotChange): Promise<void>
  /**
   * Remove every scope and count a sign-out, so a copy still open — in this
   * tab or another — can never write the person's data back afterwards.
   */
  clear(): Promise<void>
}

export interface SnapshotTimers {
  setTimeout(run: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
}

const host = globalThis as unknown as SnapshotTimers

export interface EventSnapshotOptions {
  storage: SnapshotStorage
  /** Whose blobs' plaintexts are kept; defaults to the pubkey in `scope`. */
  owner?: string
  /** One person on one relay: {@link snapshotScope}. */
  scope: string
  /** The app's schema version. A copy written under another one is dropped unread. */
  version: number
  /** Past this many events the least recently seen are dropped. */
  maxEvents?: number
  /** Past this many list reads remembered, those naming files by `#d` aside, the least recently answered is forgotten. */
  maxLists?: number
  /** Past this many files remembered from the lists that named them by `#d`, the least recently answered are forgotten. */
  maxListedFiles?: number
  /** The most events the relay returns to a filter, with no `limit` or a bigger one (NIP-11 `max_limit`). */
  relayMaxLimit?: number
  /** How long after a change the copy is written. */
  saveAfterMs?: number
  /** How old an event's last-seen time may grow before seeing it again is written (it orders what is dropped). */
  seenRefreshMs?: number
  now?: () => number
  timers?: SnapshotTimers
  /** Note what the page asks for, for {@link EventSnapshot.heldAtOpen}. Off by default. */
  noteHeldAtOpen?: boolean
}

/**
 * The time answers are ordered by: when each was asked and arrived, within one page load. Not `Date.now()`, which moves
 * back when the device's clock is set, and every newer answer would then look older.
 */
export function askClock(): number {
  return (globalThis as unknown as { performance: { now(): number } }).performance.now()
}

/** When an answer was asked and when it arrived, by {@link askClock}: the relay gave it somewhere between the two. */
export interface HeardAt {
  asked: number
  arrived: number
}

export interface EventSnapshot {
  /** Settles once the stored copy has been read, or found unusable. Never rejects. */
  ready: Promise<void>
  /** The events the copy holds for these filters, as the relay would order them; `null` when it cannot answer. */
  answer(filters: SnapshotFilter[]): SignedEvent[] | null
  /**
   * Take in the relay's answer to these filters: add what it sent, drop what it no longer has. `heard` keeps an answer
   * taken in late from undoing what a newer one said of a list; left out, the answer counts as asked and given now.
   */
  absorb(filters: SnapshotFilter[], events: SignedEvent[], heard?: HeardAt): void
  /**
   * Take in a list read (`fields`) its reader paged to the end with `until`: `events` are every page's answer
   * together, and the copy then answers the list without `limit` or `until` with them, however long it is. Its
   * pages are still taken in by `absorb` as they come; this only says they were the whole list.
   */
  keepWholeList(filter: SnapshotFilter, events: SignedEvent[], heard?: HeardAt): void
  /**
   * The held events a filter matches, `limit` aside: what a catch-up tells the
   * relay the copy holds. For a list read, its last answer's events, and `limit`
   * counts: `null` for one whose `limit` could cut it ({@link snapshotListKey}),
   * or never answered. `null` for a filter a copy cannot judge (`search`).
   */
  held(filter: SnapshotFilter): SignedEvent[] | null
  /**
   * Take in a catch-up (NIP-77) of `reconciled`, asked as `asked`: `fetched` are
   * the events the copy lacked, `gone` the held ids the relay no longer returns.
   * The copy then holds, for `reconciled`, what asking it again would return.
   * `compared` are the held events the relay was shown: a list is settled from
   * them, since what the copy holds may have changed while the relay compared.
   * `askedAt` is when the comparison was asked ({@link askClock}).
   */
  caughtUp(
    asked: SnapshotFilter,
    reconciled: SnapshotFilter,
    fetched: SignedEvent[],
    gone: string[],
    compared: readonly SignedEvent[],
    askedAt: number,
  ): void
  /** Let go of these events: the relay no longer returns them to this person, whatever question brought them. */
  forget(ids: readonly string[]): void
  /** The kept plaintext of a ciphertext this copy holds, if any. */
  plaintextOf(content: string): string | undefined
  keepPlaintext(content: string, plaintext: string): void
  size(): number
  /** These questions are the page's, for {@link heldAtOpen}. Nothing without `noteHeldAtOpen`. */
  noteAsked(filters: SnapshotFilter[]): void
  /**
   * How much of the questions noted so far the copy had when each was first asked, leaving out what this page load
   * itself had learnt by then; a list naming files by `#d` counts file by file. `had` is left out when none was noted.
   * And whether the copy has let data go to make room since it was started empty. `undefined` until the copy is read.
   * Asked once, when the page is ready: the answer stands from then on, and nothing more is noted.
   * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-page-load-timing-also-says-how-much-of-the-page-the-saved-copy-had-and-whether-the-copy-ever-let-data-go.md
   */
  heldAtOpen(): { had?: CopyHad; letGo: boolean } | undefined
  /** Write what changed now, rather than after `saveAfterMs`. */
  flush(): Promise<void>
  /** Stop, writing what changed first; nothing more is written after. */
  close(): void
  /** Stop and write nothing: the copy is about to be cleared (sign-out). */
  discard(): void
}

/**
 * One open of Peek's Desk reads 9,000–12,000 events (THE-1, 24 Nov). A copy that
 * holds fewer drops part of what every reopen reads, and a catch-up then fetches
 * that part again each time; this leaves room for the Desk and what is read ahead.
 */
export const SNAPSHOT_MAX_EVENTS = 20_000
/** List reads that name no file: a team's or a kind's whole listing. A few per screen, and the same ones each time. */
export const SNAPSHOT_MAX_LISTS = 500
/**
 * Files remembered from the lists that named them by `#d`, each once per question it was asked in (its fields, or
 * its text too). A file is at least one event, so half the events the copy keeps leaves them room for their changes.
 */
export const SNAPSHOT_MAX_LISTED_FILES = 10_000
/** What our relay returns to a filter at most (NIP-11 `max_limit`), whatever its `limit`. */
export const SNAPSHOT_RELAY_MAX_LIMIT = 1_000
export const SNAPSHOT_SAVE_AFTER_MS = 1_000
/**
 * An event the copy already holds, unchanged, is written again only this long
 * after it last was: re-writing every event of every answer kept thousands of
 * writes in flight, and a reload's read of the copy waited seconds behind them
 * (PEE-4). Dropping the least recently seen is out by at most this much.
 */
export const SNAPSHOT_SEEN_REFRESH_MS = 60 * 60 * 1000

/** The scope of one person's copy on one relay. */
export function snapshotScope(relayUrl: string, pubkey: string): string {
  // Counted from the end, not matched: `/\/+$/` is slow on a long run of slashes (CodeQL).
  let end = relayUrl.length
  while (relayUrl[end - 1] === '/') end--
  return `${relayUrl.slice(0, end)}|${pubkey}`
}

function sortedValue(value: unknown): unknown {
  return Array.isArray(value) ? [...value].map(String).sort() : value
}

/** A filter's identity as a question, without its clock (`since`, `until`). */
export function snapshotFilterKey(filter: SnapshotFilter): string {
  const keys = Object.keys(filter)
    .filter((k) => k !== 'since' && k !== 'until')
    .sort()
  return JSON.stringify(keys.map((k) => [k, sortedValue(filter[k])]))
}

/** Whether an event matches a filter, `limit` aside — NIP-01's rule. */
export function matchesSnapshotFilter(filter: SnapshotFilter, event: SignedEvent): boolean {
  for (const [key, value] of Object.entries(filter)) {
    if (key === 'limit') continue
    if (key === 'ids') {
      if (!(value as string[]).includes(event.id)) return false
    } else if (key === 'kinds') {
      if (!(value as number[]).includes(event.kind)) return false
    } else if (key === 'authors') {
      if (!(value as string[]).includes(event.pubkey)) return false
    } else if (key === 'since') {
      if (event.created_at < (value as number)) return false
    } else if (key === 'until') {
      if (event.created_at > (value as number)) return false
    } else if (key.startsWith('#') && key.length === 2) {
      const name = key.slice(1)
      const wanted = value as string[]
      if (!event.tags.some((tag) => tag[0] === name && tag[1] !== undefined && wanted.includes(tag[1]))) return false
    } else {
      // `search`, or anything this rule does not know: not something a copy can judge.
      return false
    }
  }
  return true
}

/**
 * {@link matchesSnapshotFilter} for one filter and many events, the same rule:
 * its lists are made sets once, since a pooled `'#a'` or `'#e'` holds hundreds
 * of values and every candidate is judged against it.
 */
function snapshotMatcher(filter: SnapshotFilter): (event: SignedEvent) => boolean {
  const checks: ((event: SignedEvent) => boolean)[] = []
  for (const [key, value] of Object.entries(filter)) {
    if (key === 'limit') continue
    if (key === 'ids' || key === 'kinds' || key === 'authors') {
      const wanted = new Set(value as unknown[])
      const field = key === 'ids' ? 'id' : key === 'kinds' ? 'kind' : 'pubkey'
      checks.push((event) => wanted.has(event[field]))
    } else if (key === 'since') {
      checks.push((event) => event.created_at >= (value as number))
    } else if (key === 'until') {
      checks.push((event) => event.created_at <= (value as number))
    } else if (key.startsWith('#') && key.length === 2) {
      const name = key.slice(1)
      const wanted = new Set(value as string[])
      checks.push((event) => event.tags.some((tag) => tag[0] === name && tag[1] !== undefined && wanted.has(tag[1])))
    } else {
      // `search`, or anything this rule does not know: not something a copy can judge.
      return () => false
    }
  }
  return (event) => checks.every((check) => check(event))
}

function answerable(filter: SnapshotFilter): boolean {
  return Object.keys(filter).every(
    (key) => ['ids', 'kinds', 'authors', 'since', 'until', 'limit'].includes(key) || (key.startsWith('#') && key.length === 2),
  )
}

/**
 * A list read's question about first records: the filter without `fields`, `limit` and `text`. An open read
 * (`text`, §6.13) picks the same first records and brings their current text too; it is remembered under its own key,
 * and `answerFromCopy` still never answers it: an app that draws it from the copy asks `held` (SPD-5, Ship).
 */
function listRoots(filter: SnapshotFilter): SnapshotFilter {
  const { fields: _fields, limit: _limit, text: _text, ...rest } = filter
  return rest
}

/**
 * The key a list read's last answer is remembered by, `since` and `until`
 * included (they pick its first records), `limit` left out; `null` for a
 * filter that is not a list read the copy can remember — one with a field the
 * copy does not know, or a `limit` that could cut it: only one at least the
 * most first records it can match (`authors`, one kind and `#d`, as interop
 * asks a set of files) leaves the answer whole.
 */
export function snapshotListKey(filter: SnapshotFilter): string | null {
  if (filter.fields !== 'newest') return null
  const roots = listRoots(filter)
  if (!answerable(roots)) return null
  if (filter.limit !== undefined && !(typeof filter.limit === 'number' && filter.limit >= mostListRoots(roots))) return null
  const keys = Object.keys(filter)
    .filter((k) => k !== 'limit')
    .sort()
  return JSON.stringify(keys.map((k) => [k, sortedValue(filter[k])]))
}

/**
 * The key of a list asking one file, for each file of a list that names its files by `#d` ({@link snapshotListKey}):
 * the same key the list has when it names that file alone. `null` for a list that names none.
 */
function listedFileKey(key: string): ((d: string) => string) | null {
  // Every quote inside a value is escaped, so this can only be the field itself.
  const at = key.indexOf('["#d",[')
  if (at < 0) return null
  const from = at + '["#d",'.length
  const values = JSON.stringify((JSON.parse(key) as [string, unknown][]).find(([name]) => name === '#d')![1])
  const [before, after] = [key.slice(0, from), key.slice(from + values.length)]
  return (d) => `${before}[${JSON.stringify(d)}]${after}`
}

/** The `d`s a list key names; `null` for one of a list that names no file. */
function filesOfListKey(key: string): string[] | null {
  if (!key.includes('["#d",[')) return null
  return (JSON.parse(key) as [string, string[]][]).find(([name]) => name === '#d')![1]
}

/** Every `d` an event carries: the relay's `#d` matches each. */
const namesOf = (event: SignedEvent) => event.tags.flatMap((tag) => (tag[0] === 'd' && tag[1] !== undefined ? [tag[1]] : []))

/** The addresses a change names. */
const addressesIn = (event: SignedEvent) => event.tags.flatMap((tag) => (tag[0] === 'a' && tag[1] !== undefined ? [tag[1]] : []))

/** An answer's events by the `d`s they carry and by the addresses they name, to split it file by file in one pass. */
interface AnswerIndex {
  byName: Map<string, SignedEvent[]>
  byAddress: Map<string, SignedEvent[]>
}
function indexAnswer(answer: readonly SignedEvent[]): AnswerIndex {
  const byName = new Map<string, SignedEvent[]>()
  const byAddress = new Map<string, SignedEvent[]>()
  const add = (into: Map<string, SignedEvent[]>, key: string, event: SignedEvent) => {
    const at = into.get(key)
    if (at) at.push(event)
    else into.set(key, [event])
  }
  for (const event of answer) {
    for (const d of new Set(namesOf(event))) add(byName, d, event)
    for (const address of new Set(addressesIn(event))) add(byAddress, address, event)
  }
  return { byName, byAddress }
}

const isReplaceableKind = (kind: number) => kind === 0 || kind === 3 || (kind >= 10_000 && kind < 20_000)
const isAddressableKind = (kind: number) => kind >= 30_000 && kind < 40_000

/**
 * The most events a filter can match on a relay that keeps one version of each
 * replaceable event, or `Infinity`: a `limit` at least this big cannot cut.
 * Interop asks a set's roots and profiles with `limit` = the list's length.
 */
function mostMatches(filter: SnapshotFilter): number {
  const length = (key: string) => (Array.isArray(filter[key]) ? (filter[key] as unknown[]).length : undefined)
  const kinds = filter.kinds as number[] | undefined
  const authors = length('authors')
  const d = length('#d')
  let most = length('ids') ?? Infinity
  if (kinds && authors !== undefined) {
    if (kinds.every(isReplaceableKind)) most = Math.min(most, kinds.length * authors)
    if (d !== undefined && kinds.every(isAddressableKind)) most = Math.min(most, kinds.length * authors * d)
  }
  return most
}

/**
 * The most first records a list read can match: {@link mostMatches}, or for files read by `#d` alone, one first record
 * of each kind for each file. That is how interop reads a set of files whose type may have changed (§6.15): every form
 * by its one id, with no `authors`, as a file that changed type may have a first record by someone else, and its
 * `limit` is ids × forms, this same bound. Without it no such list was remembered, and on every reopen Peek's Open
 * work and Screener files waited for the relay, about 7 s once the socket's first window was spent (4 Dec).
 */
function mostListRoots(roots: SnapshotFilter): number {
  const kinds = roots.kinds as number[] | undefined
  const d = Array.isArray(roots['#d']) ? (roots['#d'] as unknown[]).length : undefined
  if (roots.authors === undefined && kinds?.length && d !== undefined && kinds.every(isAddressableKind)) {
    return Math.min(mostMatches(roots), kinds.length * d)
  }
  return mostMatches(roots)
}

/** A list read whose `limit` only {@link mostListRoots} bounds, and these first records fill it: it may be cut. */
function filledLimit(filter: SnapshotFilter, roots: number): boolean {
  return typeof filter.limit === 'number' && filter.limit < mostMatches(listRoots(filter)) && roots >= filter.limit
}

/** Where a filter's `field` list sits among answered lists: the filter without that field or its `limit`. */
function coverShape(filter: SnapshotFilter, field: string): string {
  const rest: SnapshotFilter = {}
  for (const [key, value] of Object.entries(filter)) if (key !== field && key !== 'limit') rest[key] = value
  return `${field}|${snapshotFilterKey(rest)}`
}

/** Newest first, then by id: the order a relay answers in. */
function byRelayOrder(a: SignedEvent, b: SignedEvent): number {
  return b.created_at - a.created_at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
}

/** The coordinate a replaceable event replaces, or null for a regular one. */
function replaceableKey(event: SignedEvent): string | null {
  const { kind } = event
  if (kind === 0 || kind === 3 || (kind >= 10_000 && kind < 20_000)) return `${kind}:${event.pubkey}`
  if (kind >= 30_000 && kind < 40_000) {
    const d = event.tags.find((tag) => tag[0] === 'd')?.[1] ?? ''
    return `${kind}:${event.pubkey}:${d}`
  }
  return null
}

const heardNow = (): HeardAt => {
  const at = askClock()
  return { asked: at, arrived: at }
}

export function createEventSnapshot(options: EventSnapshotOptions): EventSnapshot {
  const { storage, scope, version } = options
  const owner = options.owner ?? scope.slice(scope.lastIndexOf('|') + 1)
  /** The storage's sign-out count when this copy was read; no read, no write. */
  let epoch: number | undefined
  const maxEvents = options.maxEvents ?? SNAPSHOT_MAX_EVENTS
  const maxLists = options.maxLists ?? SNAPSHOT_MAX_LISTS
  const maxListedFiles = options.maxListedFiles ?? SNAPSHOT_MAX_LISTED_FILES
  const relayMaxLimit = options.relayMaxLimit ?? SNAPSHOT_RELAY_MAX_LIMIT
  const saveAfterMs = options.saveAfterMs ?? SNAPSHOT_SAVE_AFTER_MS
  const seenRefreshMs = options.seenRefreshMs ?? SNAPSHOT_SEEN_REFRESH_MS
  const now = options.now ?? (() => Date.now())
  const timers = () => options.timers ?? host

  const events = new Map<string, StoredSnapshotEvent>()
  /** The ids held of each kind: a filter is matched against its own kinds, not the whole copy. */
  const byKind = new Map<number, Set<string>>()
  /** The ids held carrying each single-letter tag value, by `<letter>:<value>`: what a `#x` filter can match. */
  const byTag = new Map<string, Set<string>>()
  const tagKeys = (event: SignedEvent) =>
    event.tags.filter((tag) => tag[0]?.length === 1 && tag[1] !== undefined).map((tag) => `${tag[0]}:${tag[1]}`)
  const byCoordinate = new Map<string, string>()
  const byContent = new Map<string, string>()
  /** Plaintexts for a ciphertext no held event carries: this page load only. */
  const looseText = new Map<string, string>()
  /** The last-seen time each event was last read or written with: what decides when seeing it again is written. */
  const writtenSeenAt = new Map<string, number>()
  const filters = new Set<string>()
  /** The keys of filters whose last answer was whole — the ones a pooled list may be covered by. */
  const whole = new Set<string>()
  /** Every value answered whole, by {@link coverShape}; built when first asked, dropped when `whole` changes. */
  let covers: Map<string, Set<string>> | undefined
  /** Each list read's last answer, by {@link snapshotListKey}; one that names files by `#d` is in `files` instead. */
  const lists = new Map<string, Set<string>>()
  /**
   * Each file's share of the last answer to a list that named it, by the key of that list asking the file alone
   * ({@link listedFileKey}): its first record and the changes that name it. Empty: the relay listed no such file.
   */
  const files = new Map<string, Set<string>>()
  /** The keys of `files` whose file no answer listed, by its `d`: what an event of that file arriving puts in doubt. */
  const unlisted = new Map<string, Set<string>>()
  /**
   * When the answer each file or list is remembered by was asked and arrived, for this page load's answers, by the
   * same keys. Answers reach the copy when the tab is idle and in any order, and lists share their files ({@link settled}).
   */
  const said = new Map<string, HeardAt & { unsure?: boolean }>()
  let listsDirty = false
  const dirty = new Set<string>()
  const removed = new Set<string>()
  let filtersDirty = false
  let timer: unknown
  let closed = false

  /** An event of this file came by itself since a list said there is none: made since, so the lists are asked again. */
  function forgetUnlisted(d: string) {
    for (const key of unlisted.get(d) ?? []) if (files.get(key)?.size === 0 && files.delete(key)) listsDirty = true
    unlisted.delete(d)
  }

  /** Every write to `files`: the file is now the most recently answered. */
  function putFile(key: string, d: string, ids: Set<string>) {
    files.delete(key)
    files.set(key, ids)
    if (ids.size) return
    const keys = unlisted.get(d)
    if (keys) keys.add(key)
    else unlisted.set(d, new Set([key]))
  }

  function drop(id: string) {
    const held = events.get(id)
    if (!held) return
    events.delete(id)
    byKind.get(held.event.kind)?.delete(id)
    for (const key of tagKeys(held.event)) byTag.get(key)?.delete(id)
    const coordinate = replaceableKey(held.event)
    if (coordinate) {
      if (byCoordinate.get(coordinate) === id) byCoordinate.delete(coordinate)
      if (byContent.get(held.event.content) === id) byContent.delete(held.event.content)
    }
    dirty.delete(id)
    writtenSeenAt.delete(id)
    removed.add(id)
  }

  function hold(stored: StoredSnapshotEvent, mark: boolean): void {
    const { event } = stored
    const coordinate = replaceableKey(event)
    if (coordinate) {
      const current = byCoordinate.get(coordinate)
      const currentEvent = current ? events.get(current)?.event : undefined
      if (currentEvent && currentEvent.id !== event.id) {
        if (byRelayOrder(currentEvent, event) <= 0) return
        drop(currentEvent.id)
      }
      byCoordinate.set(coordinate, event.id)
    }
    const previous = events.get(event.id)
    // The same id again is the same event; if what arrived differs, the indexes follow what is held now.
    if (previous) {
      byKind.get(previous.event.kind)?.delete(event.id)
      for (const key of tagKeys(previous.event)) byTag.get(key)?.delete(event.id)
    }
    // A plaintext belongs to the person's own blob — a replaceable event they signed — and
    // never to somebody else's event that happens to carry the same ciphertext.
    const own = coordinate !== null && event.pubkey === owner
    const plaintext = own ? (stored.plaintext ?? previous?.plaintext ?? looseText.get(event.content)) : undefined
    // Held already, unchanged and seen lately: nothing to write, and the last-seen time stays the one written.
    const unchanged =
      mark &&
      previous !== undefined &&
      previous.plaintext === plaintext &&
      previous.event.sig === event.sig &&
      previous.event.content === event.content &&
      stored.seenAt - (writtenSeenAt.get(event.id) ?? previous.seenAt) < seenRefreshMs
    // In memory the last-seen time is always the newest, so what was just seen is the last trimmed.
    events.set(event.id, { event, seenAt: stored.seenAt, ...(plaintext !== undefined ? { plaintext } : {}) })
    if (!mark) writtenSeenAt.set(event.id, stored.seenAt)
    let ofKind = byKind.get(event.kind)
    if (!ofKind) byKind.set(event.kind, (ofKind = new Set()))
    ofKind.add(event.id)
    for (const key of tagKeys(event)) {
      let carrying = byTag.get(key)
      if (!carrying) byTag.set(key, (carrying = new Set()))
      carrying.add(event.id)
    }
    if (own && event.content) byContent.set(event.content, event.id)
    if (mark && !previous) for (const d of namesOf(event)) forgetUnlisted(d)
    if (mark && !unchanged) {
      dirty.add(event.id)
      removed.delete(event.id)
    }
  }

  function schedule() {
    if (closed || timer !== undefined) return
    timer = timers().setTimeout(() => {
      timer = undefined
      void flush()
    }, saveAfterMs)
  }

  async function flush(): Promise<void> {
    if (timer !== undefined) {
      timers().clearTimeout(timer)
      timer = undefined
    }
    if (closed || epoch === undefined || (!dirty.size && !removed.size && !filtersDirty && !listsDirty)) return
    const change: SnapshotChange = {
      version,
      epoch,
      put: [...dirty].flatMap((id) => {
        const held = events.get(id)
        return held ? [held] : []
      }),
      remove: [...removed],
      filters: [...filters],
      whole: [...whole],
      letGo,
      ...(listsDirty ? { lists: Object.fromEntries([...lists, ...files].map(([key, ids]) => [key, [...ids]])) } : {}),
      ...(lostSince.length ? { lost: lostSince } : {}),
    }
    for (const stored of change.put) writtenSeenAt.set(stored.event.id, stored.seenAt)
    dirty.clear()
    removed.clear()
    lostSince = []
    filtersDirty = false
    listsDirty = false
    try {
      await storage.save(scope, change)
    } catch {
      // A copy that could not be written is a slower next load, not a failure —
      // but what it carried is asked again next time, removals above all: a
      // deletion that never reached storage would be drawn on every reload.
      for (const stored of change.put) if (events.has(stored.event.id) && !removed.has(stored.event.id)) dirty.add(stored.event.id)
      for (const id of change.remove) if (!events.has(id)) removed.add(id)
      lostSince.unshift(...(change.lost ?? []))
      filtersDirty = true
      if (change.lists) listsDirty = true
      schedule()
    }
  }


  /** Answers taken in before the stored copy was read: applied over it, never under it. */
  const early: [SnapshotFilter[], SignedEvent[], HeardAt][] = []
  /** Whole lists taken in before the stored copy was read, as `early`. */
  const earlyWhole: [SnapshotFilter, SignedEvent[], HeardAt][] = []
  let loaded = false
  let letGo = false
  /** Events let go to make room, and those of them not saved yet: only kept with `noteHeldAtOpen`. */
  const lost = new Set<string>()
  let lostSince: string[] = []
  /** What the copy had answered when it was read, and whether each question noted since was among it. */
  let noting = options.noteHeldAtOpen === true
  let atOpen: { filters: Set<string>; whole: string[]; covers?: Map<string, Set<string>>; keys: Set<string> } = { filters: new Set(), whole: [], keys: new Set() }
  const hadAtOpen = new Map<string, boolean>()
  const askedEarly: SnapshotFilter[] = []
  let saidAtOpen: { had?: CopyHad; letGo: boolean } | undefined

  const ready = (async () => {
    try {
      const read = await storage.load(scope)
      epoch = read.epoch
      const record = read.record
      if (record && record.version === version) {
        for (const stored of record.events) hold(stored, false)
        for (const key of record.filters) filters.add(key)
        for (const key of record.whole ?? []) if (filters.has(key)) whole.add(key)
        const stored = Object.entries(record.lists ?? {})
        // A copy written before 0.33 does not say: it let go down to its limit and no further, so a full one has.
        letGo = record.letGo ?? (record.events.length >= maxEvents || stored.length === maxLists)
        for (const [key, ids] of stored) loadList(key, ids)
        // A copy written by 0.32 keeps files among its lists, each with a limit of its own.
        if (record.letGo === undefined && (lists.size >= maxLists || files.size >= maxListedFiles)) letGo = true
        for (const id of record.lost ?? []) lost.add(id)
        if (noting) atOpen = { filters: new Set(filters), whole: [...whole], keys: new Set([...lists.keys(), ...files.keys()]) }
        // An answer asked before the stored copy was read built what is covered without it.
        covers = undefined
      }
    } catch {
      // Unreadable (a private window, storage refused, a corrupt record): no copy.
    }
    loaded = true
    for (const filter of askedEarly.splice(0)) noteOne(filter)
    for (const answer of early.splice(0)) take(...answer)
    for (const answer of earlyWhole.splice(0)) takeWholeList(...answer)
  })()

  /**
   * A list read its reader paged to the end, every page's answer together: held as the one answer to the list with
   * no `limit` or `until`, however many first records it has. One page of the relay's whole limit may be cut, so
   * `rememberList` keeps none that long; a reader that stepped `until` back until the list ended knows it is not.
   */
  function takeWholeList(filter: SnapshotFilter, answer: SignedEvent[], heard: HeardAt) {
    if (closed) return
    const { limit: _limit, until: _until, ...asked } = filter
    const key = snapshotListKey(asked)
    if (key === null) return
    const seenAt = now()
    for (const event of answer) hold({ event, seenAt }, true)
    if (listedFileKey(key)) setFiles(asked, key, indexAnswer(answer), heard)
    else setList(key, shareOf(answer.filter(snapshotMatcher(listRoots(asked))), answer), heard)
    trim()
    schedule()
  }

  /** The ids of these first records and of the changes in `answer` that name one of them. */
  function shareOf(roots: readonly SignedEvent[], answer: readonly SignedEvent[]): Set<string> {
    const ids = new Set(roots.map((event) => event.id))
    const addresses = new Set(roots.map(replaceableKey).filter((a): a is string => a !== null))
    for (const event of answer) if (addressesIn(event).some((address) => addresses.has(address))) ids.add(event.id)
    return ids
  }

  /** A stored list, as it was written: one of several files by a copy before 0.32 becomes one per file. */
  function loadList(key: string, ids: string[]) {
    const names = filesOfListKey(key)
    if (!names) return void lists.set(key, new Set(ids))
    if (names.length === 1) return putFile(key, names[0]!, new Set(ids))
    const fileKey = listedFileKey(key)!
    const kept = ids.flatMap((id) => events.get(id)?.event ?? [])
    const filter = Object.fromEntries(JSON.parse(key) as [string, unknown][]) as SnapshotFilter
    // The key keeps every value as text; a kind is matched as a number.
    if (Array.isArray(filter.kinds)) filter.kinds = (filter.kinds as unknown[]).map(Number)
    const index = indexAnswer(kept)
    const isRoot = snapshotMatcher(listRoots(filter))
    for (const d of names) {
      const roots = (index.byName.get(d) ?? []).filter(isRoot)
      // This list was answered after the ones before it, so what they said of the file goes either way.
      files.delete(fileKey(d))
      // With an id trimmed since, a file with no first record may be one the relay listed: not known, so asked again.
      if (!roots.length && kept.length < ids.length) continue
      putFile(fileKey(d), d, fileShare(roots, index))
    }
    listsDirty = true
  }

  /** One file's share of an answer: its first records, and the changes that name them. */
  function fileShare(roots: readonly SignedEvent[], index: AnswerIndex): Set<string> {
    const ids = new Set<string>()
    for (const root of roots) {
      ids.add(root.id)
      const address = replaceableKey(root)
      if (address !== null) for (const change of index.byAddress.get(address) ?? []) ids.add(change.id)
    }
    return ids
  }

  /** Remember a whole answer to a list that names its files by `#d`, file by file: one it did not list is known not listed. */
  function setFiles(filter: SnapshotFilter, key: string, index: AnswerIndex, heard: HeardAt) {
    const fileKey = listedFileKey(key)!
    const isRoot = snapshotMatcher(listRoots(filter))
    for (const d of new Set((filter['#d'] as unknown[]).map(String))) {
      setFile(fileKey(d), d, fileShare((index.byName.get(d) ?? []).filter(isRoot), index), heard)
    }
    forgetOldestFiles()
  }

  /**
   * What is remembered of a file or a list once this answer is heard, `before` being what is now: `undefined` for not
   * known, so it is asked again. A newer answer replaces it. One given before that was even asked changes nothing. When
   * the two overlapped, nobody knows which the relay gave last. If both list the same files, both answers' changes are
   * kept: a reader takes each field's newest, and the next answer that overlaps nothing drops a change no longer there.
   * If they do not, it is not known: taking either could draw a file deleted, or out of this person's reach, between
   * the two. Nor when the copy has dropped a record of either: which files it listed cannot be told (review-security).
   */
  function settled(key: string, before: Set<string> | undefined, ids: Set<string>, heard: HeardAt): Set<string> | undefined {
    const last = said.get(key)
    if (!last || heard.asked >= last.arrived) {
      said.set(key, { asked: heard.asked, arrived: heard.arrived })
      return ids
    }
    if (heard.arrived <= last.asked) return before
    const agree = !last.unsure && before !== undefined && [...before, ...ids].every((id) => events.has(id)) && sameIds(filesIn(before), filesIn(ids))
    said.set(key, { asked: Math.max(last.asked, heard.asked), arrived: Math.max(last.arrived, heard.arrived), unsure: !agree })
    return agree ? new Set([...before, ...ids]) : undefined
  }

  const sameIds = (a: Set<string>, b: Set<string>) => a.size === b.size && [...b].every((id) => a.has(id))

  /** The addresses of the first records held among these ids. */
  const filesIn = (ids: Set<string>) =>
    new Set(
      [...ids].flatMap((id) => {
        const event = events.get(id)?.event
        return event && namesOf(event).length ? (replaceableKey(event) ?? []) : []
      }),
    )

  /** A file's share, now the most recently answered; written only when it changed. */
  function setFile(key: string, d: string, ids: Set<string>, heard: HeardAt) {
    const before = files.get(key)
    const now = settled(key, before, ids, heard)
    if (now === undefined) {
      if (files.delete(key)) listsDirty = true
    } else if (now !== before) {
      if (!before || !sameIds(before, now)) listsDirty = true
      putFile(key, d, now)
    }
  }

  function forgetOldestFiles() {
    for (const oldest of files.keys()) {
      if (files.size <= maxListedFiles) break
      files.delete(oldest)
      listsDirty = letGo = true
    }
  }

  function take(asked: SnapshotFilter[], answer: SignedEvent[], heard: HeardAt) {
    if (closed) return
    const seenAt = now()
    for (const event of answer) hold({ event, seenAt }, true)
    const returned = new Set(answer.map((event) => event.id))
    for (const filter of asked) {
      if (!answerable(filter)) continue
      const matches = snapshotMatcher(filter)
      const sent = answer.filter(matches)
      // Cut by its limit — counted on the whole answer too when it is the only filter, so an
      // event the relay matched and this rule does not cannot make a cut answer look whole.
      // Not when the limit is past the most the filter can match, unless the relay sent two
      // versions of one replaceable event, which that bound assumes it never keeps.
      // No `limit`, or one past the relay's own, is still cut at the relay's: an answer that long
      // says nothing about what is older, so the copy keeps what it holds there.
      const limit = Math.min(typeof filter.limit === 'number' ? filter.limit : Infinity, relayMaxLimit)
      // An event with two `d` tags matches two coordinates' worth of `#d`, so the bound holds only for one each.
      const bounded =
        limit >= mostMatches(filter) &&
        new Set(sent.map((event) => replaceableKey(event) ?? event.id)).size === sent.length &&
        sent.every((event) => event.tags.filter((tag) => tag[0] === 'd').length <= 1)
      const cut = !bounded && (sent.length >= limit || (asked.length === 1 && answer.length >= limit))
      // Whole only for all time: an answer from `since` on says nothing about what came before it. Its key leaves `since`
      // and `until` out, so it is the all-time question's key too: one the copy already holds whole stays whole when this
      // answer was not cut. It only adds events to that whole answer (as of when it was asked), and `queryAll`'s last
      // page (`until` the oldest second it read) is such an answer. A cut one may have left events out between the two,
      // and makes it no longer whole (Ship's Teams, fe9323ae).
      const timeBounded = filter.since !== undefined || filter.until !== undefined
      markAnswered(filter, !cut && (!timeBounded || whole.has(snapshotFilterKey(filter))))
      const floor = cut && sent.length ? Math.min(...sent.map((event) => event.created_at)) : cut ? Infinity : -Infinity
      for (const event of candidates(filter)) {
        // At the cut's own second the relay may have held back events it still has: not judged.
        if (returned.has(event.id) || (cut && event.created_at <= floor)) continue
        if (matches(event)) drop(event.id)
      }
    }
    // Split file by file at most once an answer, however many of its questions are lists.
    let index: AnswerIndex | undefined
    for (const filter of asked) rememberList(filter, answer, () => (index ??= indexAnswer(answer)), heard)
    applyDeletions(answer)
    trim()
    schedule()
  }

  /**
   * Remember a list read's share of a plain answer, which may answer several
   * filters at once: a first record belongs to each list it matches, a change
   * to the lists of the first record its `a` names. An answer of the relay's
   * whole page of first records may be cut, so it is not remembered; nor one
   * that filled a limit set by one first record per kind and file, which only
   * two people's files sharing an id can fill.
   */
  function rememberList(filter: SnapshotFilter, answer: SignedEvent[], index: () => AnswerIndex, heard: HeardAt) {
    const key = snapshotListKey(filter)
    if (key === null) return
    const fileKey = listedFileKey(key)
    const isRoot = snapshotMatcher(listRoots(filter))
    const roots = answer.filter(isRoot)
    if (roots.length >= relayMaxLimit || filledLimit(filter, roots.length)) {
      // It says nothing sure of any file, so what whole answers said of them stands: other lists are made of them too.
      if (!fileKey && lists.delete(key)) listsDirty = true
      return
    }
    if (fileKey) setFiles(filter, key, index(), heard)
    else setList(key, shareOf(roots, answer), heard)
  }

  /** A list's ids, now the most recently answered; written only when they changed. */
  function setList(key: string, ids: Set<string>, heard: HeardAt) {
    const before = lists.get(key)
    const now = settled(key, before, ids, heard)
    if (now === before) return
    lists.delete(key)
    if (!before || !now || !sameIds(before, now)) listsDirty = true
    if (!now) return
    lists.set(key, now)
    for (const oldest of lists.keys()) {
      if (lists.size <= maxLists) break
      lists.delete(oldest)
      listsDirty = letGo = true
    }
  }

  /** The held events of a list's last answer, `null` when the copy has none. */
  function heldList(filter: SnapshotFilter, key: string): SignedEvent[] | null {
    if (listedFileKey(key)) return heldFiles(filter, key)
    const ids = lists.get(key)
    return ids ? heldIds(ids) : null
  }

  /**
   * A list that names its files by `#d`, held as each file's share of the last answer that named it, in whatever set.
   * So a list whose set changed since (a file new or moved) is caught up from the files the copy knows, and the relay
   * sends only the new ones and the changes the copy lacks: read again whole it was 628 KB of issues on Miky's reopen
   * after an hour away, 27 Nov. `null` when the copy knows none of the files that it was not told are gone, unless it
   * knows them all.
   */
  function heldFiles(filter: SnapshotFilter, key: string): SignedEvent[] | null {
    const asked = filter['#d']
    const fileKey = listedFileKey(key)
    if (!fileKey || !Array.isArray(asked)) return null
    const names = new Set(asked.map(String))
    const isRoot = snapshotMatcher(listRoots(filter))
    const listed: string[] = []
    let known = 0
    for (const d of names) {
      const ids = files.get(fileKey(d))
      if (!ids || !vouchedFor(d, ids, isRoot)) continue
      known += 1
      for (const id of ids) listed.push(id)
    }
    const out = heldIds(listed)
    return !out.length && known < names.size ? null : out
  }

  /**
   * Whether a file's share can still be drawn: the relay listed no such file, or its first record is here, not trimmed
   * or replaced since. Otherwise the file is asked for rather than called missing.
   */
  function vouchedFor(d: string, ids: Set<string>, isRoot: (event: SignedEvent) => boolean): boolean {
    if (!ids.size) return true
    for (const id of ids) {
      const event = events.get(id)?.event
      if (event && isRoot(event) && namesOf(event).includes(d)) return true
    }
    return false
  }

  /** The held events of these ids, once each: one trimmed since is left out, and a catch-up fetches it again. */
  function heldIds(ids: Iterable<string>): SignedEvent[] {
    const out: SignedEvent[] = []
    for (const id of new Set(ids)) {
      const held = events.get(id)
      if (held) out.push(held.event)
    }
    return out
  }

  /** A list caught up: its ids are what the relay compared, less what it no longer lists, plus what was fetched. */
  function settleList(
    asked: SnapshotFilter,
    key: string,
    fetched: SignedEvent[],
    gone: string[],
    compared: readonly SignedEvent[],
    askedAt: number,
  ) {
    const seenAt = now()
    for (const event of fetched) hold({ event, seenAt }, true)
    const heard: HeardAt = { asked: askedAt, arrived: askClock() }
    const left = new Set(gone)
    // Never from what is remembered now: an answer taken in while the relay compared may have replaced it.
    const listed = [...compared.filter((event) => !left.has(event.id)), ...fetched]
    const seen = new Set<string>()
    const fileKey = listedFileKey(key)
    if (fileKey) {
      const isRoot = snapshotMatcher(listRoots(asked))
      const index = indexAnswer(listed)
      for (const d of new Set((asked['#d'] as unknown[]).map(String))) {
        const ids = fileShare((index.byName.get(d) ?? []).filter(isRoot), index)
        setFile(fileKey(d), d, ids, heard)
        for (const id of ids) seen.add(id)
      }
      forgetOldestFiles()
    } else {
      const ids = new Set(listed.map((event) => event.id))
      setList(key, ids, heard)
      for (const id of ids) seen.add(id)
    }
    // Seen now, fetched or not, so a list a catch-up never re-sends is not the first trimmed.
    for (const id of seen) {
      const stored = events.get(id)
      if (stored) hold({ ...stored, seenAt }, true)
    }
    trim()
    schedule()
  }

  /**
   * Record that `filter` was answered, and whether whole. Newly whole: its values
   * join what is covered; no longer whole: what is covered is worked out again.
   */
  function markAnswered(filter: SnapshotFilter, isWhole: boolean) {
    const key = snapshotFilterKey(filter)
    if (!filters.has(key)) {
      filters.add(key)
      filtersDirty = true
    }
    const wasWhole = whole.has(key)
    if (isWhole) whole.add(key)
    else whole.delete(key)
    if (wasWhole !== isWhole) {
      if (!isWhole) covers = undefined
      else if (covers) addCovers(covers, key)
      filtersDirty = true
    }
  }

  function settle(asked: SnapshotFilter, reconciled: SnapshotFilter, fetched: SignedEvent[], gone: string[]) {
    if (closed) return
    const seenAt = now()
    for (const id of gone) drop(id)
    for (const event of fetched) hold({ event, seenAt }, true)
    applyDeletions(fetched)
    // Everything the relay still returns was seen now, whether fetched or already held:
    // otherwise what a catch-up never re-sends would be the first trimmed.
    const matches = snapshotMatcher(reconciled)
    let count = 0
    for (const event of candidates(reconciled)) {
      if (!matches(event)) continue
      count += 1
      const stored = events.get(event.id)!
      hold({ event, seenAt, ...(stored.plaintext !== undefined ? { plaintext: stored.plaintext } : {}) }, true)
    }
    if (answerable(asked)) {
      const limit = typeof asked.limit === 'number' ? asked.limit : Infinity
      // Whole when it covers all time and, asked with a `limit`, holds fewer than it.
      const allTime = reconciled.since === undefined && reconciled.until === undefined
      const unbounded = asked.since === undefined && asked.until === undefined
      markAnswered(asked, allTime && unbounded && count < limit)
    }
    trim()
    schedule()
  }

  /** A `kind:5` drops the events it names that its own author signed. */
  function applyDeletions(answer: SignedEvent[]) {
    for (const event of answer) {
      if (event.kind !== 5) continue
      for (const tag of event.tags) {
        if (!tag[1]) continue
        if (tag[0] === 'e' && events.get(tag[1])?.event.pubkey === event.pubkey) drop(tag[1])
        // An addressable file deleted by its coordinate: what its author wrote up to the deletion.
        if (tag[0] === 'a' && tag[1].split(':')[1] === event.pubkey) {
          const id = byCoordinate.get(tag[1])
          const target = id ? events.get(id)?.event : undefined
          if (target && target.created_at <= event.created_at) drop(target.id)
        }
      }
    }
  }

  function trim() {
    if (events.size <= maxEvents) return
    letGo = true
    const oldest = [...events.values()].sort((a, b) => a.seenAt - b.seenAt)
    const gone = oldest.slice(0, events.size - maxEvents).map((stored) => stored.event)
    forgetAnswersHolding(gone)
    for (const event of gone) {
      drop(event.id)
      if (!options.noteHeldAtOpen) continue
      lost.add(event.id)
      lostSince.push(event.id)
    }
  }

  /**
   * A question the copy answered no longer has its whole answer once an event it matched is trimmed: answered from
   * the copy, it would come back without that event and say nothing was missing. So it is forgotten, and the next
   * open asks the relay instead. Lists need nothing: `heldList` leaves a trimmed id out and a catch-up fetches it.
   */
  function forgetAnswersHolding(gone: SignedEvent[]) {
    if (!gone.length || !filters.size) return
    const goneIds = new Map(gone.map((event) => [event.id, event]))
    const goneByKind = new Map<number, SignedEvent[]>()
    const goneByTag = new Map<string, SignedEvent[]>()
    for (const event of gone) {
      const ofKind = goneByKind.get(event.kind) ?? []
      ofKind.push(event)
      goneByKind.set(event.kind, ofKind)
      for (const key of tagKeys(event)) {
        const ofTag = goneByTag.get(key) ?? []
        ofTag.push(event)
        goneByTag.set(key, ofTag)
      }
    }
    for (const key of [...filters]) {
      const filter = Object.fromEntries(JSON.parse(key) as [string, unknown][]) as SnapshotFilter
      // The key keeps every list's values as text, sorted; a kind is matched as a number.
      if (Array.isArray(filter.kinds)) filter.kinds = (filter.kinds as unknown[]).map(Number)
      // The trimmed events this question could have held, found the way `candidates` finds held ones.
      let maybe: SignedEvent[]
      if (Array.isArray(filter.ids)) maybe = (filter.ids as string[]).flatMap((id) => goneIds.get(id) ?? [])
      else {
        const tagged = Object.entries(filter).filter(([field, value]) => field.startsWith('#') && Array.isArray(value))
        if (tagged.length) {
          const [field, values] = tagged[0]
          maybe = (values as unknown[]).flatMap((v) => goneByTag.get(`${field.slice(1)}:${String(v)}`) ?? [])
        } else if (Array.isArray(filter.kinds)) maybe = (filter.kinds as number[]).flatMap((kind) => goneByKind.get(kind) ?? [])
        else maybe = gone
      }
      if (!maybe.length || !maybe.some(snapshotMatcher(filter))) continue
      filters.delete(key)
      if (whole.delete(key)) covers = undefined
      filtersDirty = true
    }
  }

  /**
   * The held events a filter could match — by its `ids`, else by the
   * smallest of its `#x` lists and its `kinds`, else all of them — for its
   * matcher to judge. A copy of the list, so a caller may drop events while it
   * walks it.
   */
  function candidates(filter: SnapshotFilter): SignedEvent[] {
    if (Array.isArray(filter.ids)) {
      const out: SignedEvent[] = []
      for (const id of filter.ids as string[]) {
        const held = events.get(id)
        if (held) out.push(held.event)
      }
      return out
    }
    // Sized by the indexes before anything is gathered: gathering every list to compare them walked all the changes
    // held for a question about one file, a fifth of the second Peek's Desk held the page for on a reopen (EVE-10).
    let smallest: Set<string>[] | undefined
    let fewest = Infinity
    for (const [key, value] of Object.entries(filter)) {
      if (!Array.isArray(value)) continue
      let indexed: (Set<string> | undefined)[]
      if (key === 'kinds') indexed = (value as number[]).map((kind) => byKind.get(kind))
      else if (key.startsWith('#') && key.length === 2) indexed = value.map((v) => byTag.get(`${key[1]}:${String(v)}`))
      else continue
      const held = indexed.filter((ids): ids is Set<string> => ids !== undefined)
      const size = held.reduce((sum, ids) => sum + ids.size, 0)
      if (size < fewest) {
        smallest = held
        fewest = size
      }
    }
    if (!smallest) return [...events.values()].map((stored) => stored.event)
    // One event may sit under several of a list's values: once each.
    const ids = new Set<string>()
    for (const set of smallest) for (const id of set) ids.add(id)
    return [...ids].map((id) => events.get(id)!.event)
  }

  /** Add one whole answer's list values to what is covered. */
  function addCovers(into: Map<string, Set<string>>, key: string): void {
    const answered = Object.fromEntries(JSON.parse(key) as [string, unknown][]) as SnapshotFilter
    for (const [field, value] of Object.entries(answered)) {
      if (!Array.isArray(value)) continue
      const shape = coverShape(answered, field)
      const values = into.get(shape) ?? new Set<string>()
      for (const v of value) values.add(String(v))
      into.set(shape, values)
    }
  }

  function coversOf(keys: Iterable<string>): Map<string, Set<string>> {
    const into = new Map<string, Set<string>>()
    for (const key of keys) addCovers(into, key)
    return into
  }

  /** Whether an answer still has every event it had: one trimmed since is missing, one replaced or deleted is not. */
  const complete = (ids: Set<string>) => {
    let held = 0
    for (const id of ids) {
      if (events.has(id)) held += 1
      else if (lost.has(id)) return false
    }
    return held > 0 || ids.size === 0
  }

  /** Whether the copy had this question, or each file it names, noted the first time it is asked. */
  function noteOne(filter: SnapshotFilter) {
    const note = (key: string, had: () => boolean) => void (hadAtOpen.has(key) || hadAtOpen.set(key, had()))
    if (filter.fields === undefined) {
      if (!answerable(filter)) return
      const key = snapshotFilterKey(filter)
      return note(key, () => (filters.has(key) || covered(filter)) && (atOpen.filters.has(key) || covered(filter, (atOpen.covers ??= coversOf(atOpen.whole)))))
    }
    // A list from some time on is another question every time: never one the copy could have had.
    const key = filter.since !== undefined || filter.until !== undefined ? null : snapshotListKey(filter)
    if (key === null) return
    const fileKey = listedFileKey(key)
    if (!fileKey) return note(key, () => atOpen.keys.has(key) && lists.has(key) && complete(lists.get(key)!))
    const isRoot = snapshotMatcher(listRoots(filter))
    for (const d of new Set((filter['#d'] as unknown[]).map(String))) {
      const file = fileKey(d)
      note(file, () => {
        const share = atOpen.keys.has(file) ? files.get(file) : undefined
        return share !== undefined && vouchedFor(d, share, isRoot) && complete(share)
      })
    }
  }

  function covered(filter: SnapshotFilter, by = (covers ??= coversOf(whole))): boolean {
    return Object.entries(filter).some(([field, value]) => {
      if (!Array.isArray(value) || field === 'since' || field === 'until') return false
      const values = by.get(coverShape(filter, field))
      return !!values && value.every((v) => values.has(String(v)))
    })
  }

  return {
    ready,
    answer(asked) {
      if (!asked.length) return null
      if (!asked.every((f) => answerable(f) && (filters.has(snapshotFilterKey(f)) || covered(f)))) return null
      const out = new Map<string, SignedEvent>()
      for (const filter of asked) {
        const matched = candidates(filter)
          .filter(snapshotMatcher(filter))
          .sort(byRelayOrder)
        const limit = typeof filter.limit === 'number' ? filter.limit : matched.length
        for (const event of matched.slice(0, limit)) out.set(event.id, event)
      }
      return [...out.values()].sort(byRelayOrder)
    },
    absorb(asked, answer, heard = heardNow()) {
      if (closed) return
      if (!loaded) early.push([asked, answer, heard])
      else take(asked, answer, heard)
    },
    keepWholeList(filter, answer, heard = heardNow()) {
      if (closed) return
      if (!loaded) earlyWhole.push([filter, answer, heard])
      else takeWholeList(filter, answer, heard)
    },
    held(filter) {
      if (filter.fields !== undefined) {
        const key = snapshotListKey(filter)
        const list = key === null ? null : heldList(filter, key)
        // A list a catch-up grew to its limit (two people's files under one id) the relay would cut: not answered.
        return list && filledLimit(filter, list.filter(snapshotMatcher(listRoots(filter))).length) ? null : list
      }
      if (!answerable(filter)) return null
      return candidates(filter).filter(snapshotMatcher(filter))
    },
    caughtUp(asked, reconciled, fetched, gone, compared, askedAt) {
      // A catch-up builds its held set from the copy, so it runs after `ready`; one before is ignored.
      if (!loaded || closed) return
      if (asked.fields === undefined) settle(asked, reconciled, fetched, gone)
      else {
        const key = snapshotListKey(asked)
        if (key !== null) settleList(asked, key, fetched, gone, compared, askedAt)
      }
    },
    forget(ids) {
      if (!loaded || closed) return
      // Their questions are no longer answered whole: added back to the team, the person is asked them from the start.
      forgetAnswersHolding(ids.flatMap((id) => events.get(id)?.event ?? []))
      for (const id of ids) drop(id)
      schedule()
    },
    plaintextOf(content) {
      const id = byContent.get(content)
      return (id ? events.get(id)?.plaintext : undefined) ?? looseText.get(content)
    },
    keepPlaintext(content, plaintext) {
      if (closed) return
      const id = byContent.get(content)
      const held = id ? events.get(id) : undefined
      if (!held) {
        looseText.set(content, plaintext)
        return
      }
      if (held.plaintext === plaintext) return
      events.set(held.event.id, { ...held, plaintext })
      dirty.add(held.event.id)
      schedule()
    },
    size: () => events.size,
    noteAsked(asked) {
      if (closed || !noting) return
      if (!loaded) askedEarly.push(...asked)
      else for (const filter of asked) noteOne(filter)
    },
    heldAtOpen() {
      if (!loaded || closed || !(noting || saidAtOpen)) return undefined
      if (saidAtOpen) return saidAtOpen
      const had = [...hadAtOpen.values()]
      const some = had.some(Boolean)
      noting = false
      hadAtOpen.clear()
      atOpen = { filters: new Set(), whole: [], keys: new Set() }
      return (saidAtOpen = { letGo, ...(had.length ? { had: !some ? 'none' : had.every(Boolean) ? 'all' : 'some' } : {}) })
    },
    flush,
    close() {
      // What changed is written first: a deletion taken in a moment ago must not come back next load.
      void flush()
      closed = true
    },
    discard() {
      if (timer !== undefined) timers().clearTimeout(timer)
      timer = undefined
      closed = true
    },
  }
}

/**
 * Keeps nothing between page loads: for a test, and for a browser without
 * IndexedDB, where the copy still answers within one load.
 */
export function memorySnapshotStorage(): SnapshotStorage & { records: Map<string, SnapshotRecord> } {
  const records = new Map<string, SnapshotRecord>()
  let epoch = 0
  return {
    records,
    async load(scope) {
      const record = records.get(scope)
      return {
        epoch,
        record: record
          ? {
              ...record,
              events: [...record.events],
              filters: [...record.filters],
              whole: [...(record.whole ?? [])],
              lists: { ...record.lists },
              letGo: record.letGo,
              lost: record.lost,
            }
          : null,
      }
    },
    async save(scope, change) {
      if (change.epoch !== epoch) return
      const record = records.get(scope)
      const same = record && record.version === change.version
      const held = new Map(same ? record.events.map((s) => [s.event.id, s]) : [])
      for (const id of change.remove) held.delete(id)
      for (const stored of change.put) held.set(stored.event.id, stored)
      records.set(scope, {
        version: change.version,
        events: [...held.values()],
        filters: [...change.filters],
        whole: [...change.whole],
        lists: { ...(change.lists ?? (same ? record.lists : undefined)) },
        letGo: change.letGo || (same && record.letGo === true),
        lost: lostSoFar(same ? record.lost : undefined, change.lost),
      })
    },
    async clear() {
      records.clear()
      epoch += 1
    },
  }
}

/*
  IndexedDB, typed by what this file touches. The package compiles without
  `lib: dom` (tsconfig.base.json), so the factory is a parameter shaped like the
  part of `window.indexedDB` used here, never the global.
*/
interface IdbRequest<T = unknown> {
  result: T
  error: unknown
  onsuccess: ((this: unknown, ev: unknown) => unknown) | null
  onerror: ((this: unknown, ev: unknown) => unknown) | null
}
interface IdbOpenRequest extends IdbRequest<IdbDatabase> {
  onupgradeneeded: ((this: unknown, ev: unknown) => unknown) | null
}
interface IdbIndex {
  getAll(query: unknown): IdbRequest<unknown[]>
  getAllKeys(query: unknown): IdbRequest<unknown[]>
}
interface IdbObjectStore {
  put(value: unknown): IdbRequest
  get(key: unknown): IdbRequest<unknown>
  delete(key: unknown): IdbRequest
  clear(): IdbRequest
  index(name: string): IdbIndex
  createIndex(name: string, keyPath: string): unknown
}
interface IdbTransaction {
  objectStore(name: string): IdbObjectStore
  oncomplete: ((this: unknown, ev: unknown) => unknown) | null
  onerror: ((this: unknown, ev: unknown) => unknown) | null
  onabort: ((this: unknown, ev: unknown) => unknown) | null
  error: unknown
}
interface IdbDatabase {
  objectStoreNames: { contains(name: string): boolean }
  createObjectStore(name: string, options: { keyPath: string | string[] }): IdbObjectStore
  transaction(stores: string[], mode: 'readonly' | 'readwrite'): IdbTransaction
  close(): void
}
/** The part of `window.indexedDB` a snapshot uses. */
export interface IdbFactoryLike {
  open(name: string, version: number): IdbOpenRequest
  /** Removes the database of the layout before 0.19 once its copy is moved; without it, that database stays unread. */
  deleteDatabase?(name: string): unknown
}

/** The layout before 0.19: one row per event. Read once, to move a copy into blocks, then deleted. */
const EVENTS = 'events'
const META = 'meta'
/** The layout since 0.19: a scope's events in {@link SNAPSHOT_BLOCKS} rows of text, by the first digit of their id. */
const BLOCKS = 'blocks'
/** The `meta` row counting sign-outs: no scope can be named this (`snapshotScope` has a `|`). */
const SIGN_OUTS = '\u0000sign-outs'

/**
 * How many rows a scope's events are kept in. Reading thousands of rows of objects out of IndexedDB costs far more
 * than their bytes: Miky's Ship copy, 6,900 events in 9.4 MB, took 0.2–0.3 s as one row per event and 0.04–0.08 s as
 * a few rows of text (2 Dec). An event's block is the first hex digit of its id, so every tab puts, replaces and
 * removes it in the same one, and no event is ever held twice.
 */
export const SNAPSHOT_BLOCKS = 16

/** How long a load waits to read a copy in the layout before 0.19 before going on without it. */
const OLD_LAYOUT_WAIT_MS = 1_000
/** The page's own timers: this package is typed without a DOM or Node. */
const { setTimeout, clearTimeout } = globalThis as unknown as {
  setTimeout(run: () => void, ms: number): unknown
  clearTimeout(id: unknown): void
}

/** The database a copy is kept in since 0.19, beside the one named `name` that held the layout before it. */
export function snapshotDatabaseName(name: string): string {
  return `${name}.2`
}

/** A scope's row in the `meta` store of {@link snapshotDatabaseName}. */
export interface StoredSnapshotMeta {
  scope: string
  version: number
  filters: string[]
  whole?: string[]
  /** {@link SnapshotRecord.lists} as JSON text: one string reads back far faster than thousands of small arrays. */
  listsText?: string
  letGo?: boolean
  lost?: string[]
}

/** A row in the `blocks` store: some of a scope's events, as the JSON text of a `StoredSnapshotEvent[]`. */
export interface StoredSnapshotBlock {
  scope: string
  n: number
  text: string
}

/**
 * A scope's record from its rows as {@link snapshotDatabaseName} keeps them: for an app that reads them itself before
 * its code has loaded (Ship's `index.html`), so the layout is known in one place. `meta` absent: no copy.
 */
export function snapshotRecordFromRows(meta: StoredSnapshotMeta | undefined, blocks: StoredSnapshotBlock[]): SnapshotRecord | null {
  if (!meta) return null
  const events: StoredSnapshotEvent[] = []
  for (const block of blocks) for (const stored of JSON.parse(block.text) as StoredSnapshotEvent[]) events.push(stored)
  return {
    version: meta.version,
    filters: meta.filters,
    whole: meta.whole ?? [],
    lists: meta.listsText ? (JSON.parse(meta.listsText) as Record<string, string[]>) : {},
    letGo: meta.letGo,
    lost: meta.lost,
    events,
  }
}

function blockOf(id: string): number {
  const digit = parseInt(id.charAt(0), 16)
  return Number.isNaN(digit) ? 0 : digit % SNAPSHOT_BLOCKS
}

function request<T>(req: IdbRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => reject(req.error)
  })
}

function done(tx: IdbTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error)
  })
}

/**
 * The browser's storage for a copy: the database {@link snapshotDatabaseName}, a scope's events in
 * {@link SNAPSHOT_BLOCKS} rows of `blocks`, and a `meta` row per scope with its version, answered filters and lists.
 *
 * A copy kept in the layout before 0.19 (`name` itself, one row per event) is moved into blocks the first time its
 * scope is loaded, unless somebody signed out since the load began, and that database is then deleted: nobody's copy
 * is dropped by the change, and nothing is downloaded again. A sign-out deletes it too, should a tab still on an
 * older build have written to it since.
 */
export function indexedDbSnapshotStorage(indexedDB: IdbFactoryLike, name = 'estiva-snapshot'): SnapshotStorage {
  let opened: Promise<IdbDatabase> | undefined
  const db = () => {
    opened ??= new Promise<IdbDatabase>((resolve, reject) => {
      const req = indexedDB.open(snapshotDatabaseName(name), 1)
      req.onupgradeneeded = () => {
        const database = req.result
        if (!database.objectStoreNames.contains(BLOCKS)) {
          database.createObjectStore(BLOCKS, { keyPath: ['scope', 'n'] }).createIndex('scope', 'scope')
        }
        if (!database.objectStoreNames.contains(META)) database.createObjectStore(META, { keyPath: 'scope' })
      }
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    // A failed open is asked again next time rather than held for the page.
    opened.catch(() => (opened = undefined))
    return opened
  }

  const epochOf = async (meta: IdbObjectStore) =>
    ((await request(meta.get(SIGN_OUTS))) as { epoch: number } | undefined)?.epoch ?? 0

  const forgetOldLayout = () => {
    try {
      indexedDB.deleteDatabase?.(name)
    } catch {
      // Left for the next sign-out or move to delete.
    }
  }

  /** A scope's events and meta in the layout before 0.19, or null when that database holds none. */
  const readOldLayout = async (scope: string): Promise<SnapshotRecord | null> => {
    const old = await new Promise<IdbDatabase>((resolve, reject) => {
      // No upgrade handler: a device that never had the old layout gets an empty database, deleted below.
      const req = indexedDB.open(name, 1) as IdbOpenRequest & { onblocked?: (() => void) | null }
      /*
        A tab still on an older build holds the old database open, so a delete asked since waits for it to close, and
        so does this open behind it. Never wait on that: given up, it is no old copy, and the load goes on without it.
      */
      let late = false
      const giveUp = () => {
        late = true
        reject(new Error('old layout not reachable'))
      }
      const timer = setTimeout(giveUp, OLD_LAYOUT_WAIT_MS)
      req.onblocked = giveUp
      req.onsuccess = () => {
        clearTimeout(timer)
        if (late) req.result.close()
        else resolve(req.result)
      }
      req.onerror = () => {
        clearTimeout(timer)
        reject(req.error)
      }
    })
    try {
      if (!old.objectStoreNames.contains(EVENTS) || !old.objectStoreNames.contains(META)) return null
      const tx = old.transaction([EVENTS, META], 'readonly')
      const [meta, rows] = await Promise.all([
        request(tx.objectStore(META).get(scope)) as Promise<
          { version: number; filters: string[]; whole?: string[]; lists?: Record<string, string[]> } | undefined
        >,
        request(tx.objectStore(EVENTS).index('scope').getAll(scope)) as Promise<(StoredSnapshotEvent & { scope: string; id: string })[]>,
      ])
      if (!meta) return null
      return {
        version: meta.version,
        filters: meta.filters,
        whole: meta.whole ?? [],
        lists: meta.lists ?? {},
        events: rows.map(({ event, plaintext, seenAt }) => ({ event, seenAt, ...(plaintext !== undefined ? { plaintext } : {}) })),
      }
    } finally {
      old.close()
    }
  }

  const blockRows = (scope: string, events: StoredSnapshotEvent[]): StoredSnapshotBlock[] => {
    const byBlock = new Map<number, StoredSnapshotEvent[]>()
    for (const stored of events) {
      const n = blockOf(stored.event.id)
      const held = byBlock.get(n)
      if (held) held.push(stored)
      else byBlock.set(n, [stored])
    }
    return [...byBlock].map(([n, held]) => ({ scope, n, text: JSON.stringify(held) }))
  }

  /** Moves a scope's copy out of the layout before 0.19 into blocks; nothing when somebody signed out since `epoch`. */
  const moveOldLayout = async (scope: string, epoch: number): Promise<SnapshotRecord | null> => {
    let record: SnapshotRecord | null
    try {
      record = await readOldLayout(scope)
    } catch {
      return null
    }
    const database = await db()
    if (!record) {
      forgetOldLayout()
      // Nothing there, or another tab moved it and deleted it meanwhile: then its blocks are this load's copy.
      const tx = database.transaction([BLOCKS, META], 'readonly')
      const [now, meta, blocks] = await Promise.all([
        epochOf(tx.objectStore(META)),
        request(tx.objectStore(META).get(scope)) as Promise<StoredSnapshotMeta | undefined>,
        request(tx.objectStore(BLOCKS).index('scope').getAll(scope)) as Promise<StoredSnapshotBlock[]>,
      ])
      return now === epoch && meta ? snapshotRecordFromRows(meta, blocks) : null
    }
    const tx = database.transaction([BLOCKS, META], 'readwrite')
    const metaStore = tx.objectStore(META)
    const [now, meta] = await Promise.all([
      epochOf(metaStore),
      request(metaStore.get(scope)) as Promise<StoredSnapshotMeta | undefined>,
    ])
    // A sign-out since this load began, in any tab, wins: the old copy is never written back after it.
    if (now !== epoch) {
      await done(tx)
      return null
    }
    // Another tab moved it first (a browser restoring several tabs): what it wrote is this load's copy.
    if (meta) {
      const blocks = (await request(tx.objectStore(BLOCKS).index('scope').getAll(scope))) as StoredSnapshotBlock[]
      await done(tx)
      return snapshotRecordFromRows(meta, blocks)
    }
    for (const row of blockRows(scope, record.events)) tx.objectStore(BLOCKS).put(row)
    const row: StoredSnapshotMeta = {
      scope,
      version: record.version,
      filters: record.filters,
      whole: record.whole ?? [],
      listsText: JSON.stringify(record.lists ?? {}),
    }
    metaStore.put(row)
    await done(tx)
    forgetOldLayout()
    return record
  }

  return {
    async load(scope) {
      const database = await db()
      const tx = database.transaction([BLOCKS, META], 'readonly')
      const [epoch, meta, blocks] = await Promise.all([
        epochOf(tx.objectStore(META)),
        request(tx.objectStore(META).get(scope)) as Promise<StoredSnapshotMeta | undefined>,
        request(tx.objectStore(BLOCKS).index('scope').getAll(scope)) as Promise<StoredSnapshotBlock[]>,
      ])
      if (meta) return { epoch, record: snapshotRecordFromRows(meta, blocks) }
      return { epoch, record: await moveOldLayout(scope, epoch) }
    },
    async save(scope, change) {
      const database = await db()
      // One transaction from the check to the last write: a sign-out in this tab or another
      // is either wholly before it (and refuses it) or wholly after it (and clears it).
      const tx = database.transaction([BLOCKS, META], 'readwrite')
      const metaStore = tx.objectStore(META)
      const blocks = tx.objectStore(BLOCKS)
      const [epoch, meta] = await Promise.all([
        epochOf(metaStore),
        request(metaStore.get(scope)) as Promise<StoredSnapshotMeta | undefined>,
      ])
      if (epoch === change.epoch) {
        const sameVersion = !!meta && meta.version === change.version
        if (meta && !sameVersion) {
          const keys = await request(blocks.index('scope').getAllKeys(scope))
          for (const key of keys) blocks.delete(key)
        }
        // Only the blocks an event was put in or removed from are read and written again.
        const touched = new Map<number, { put: StoredSnapshotEvent[]; remove: string[] }>()
        const at = (id: string) => {
          const n = blockOf(id)
          let entry = touched.get(n)
          if (!entry) touched.set(n, (entry = { put: [], remove: [] }))
          return entry
        }
        for (const id of change.remove) at(id).remove.push(id)
        for (const stored of change.put) at(stored.event.id).put.push(stored)
        const stored = await Promise.all(
          [...touched.keys()].map((n) =>
            sameVersion ? (request(blocks.get([scope, n])) as Promise<StoredSnapshotBlock | undefined>) : Promise.resolve(undefined),
          ),
        )
        ;[...touched].forEach(([n, { put, remove }], i) => {
          const held = new Map<string, StoredSnapshotEvent>()
          for (const event of stored[i] ? (JSON.parse(stored[i]!.text) as StoredSnapshotEvent[]) : []) held.set(event.event.id, event)
          for (const id of remove) held.delete(id)
          for (const event of put) held.set(event.event.id, event)
          if (held.size) blocks.put({ scope, n, text: JSON.stringify([...held.values()]) } satisfies StoredSnapshotBlock)
          else blocks.delete([scope, n])
        })
        // The lists are written only when one changed: a save of events alone keeps those stored.
        const listsText = change.lists ? JSON.stringify(change.lists) : ((sameVersion ? meta?.listsText : undefined) ?? '{}')
        // Another tab may have let data go since this one read the copy: that stays said.
        const letGo = change.letGo || (sameVersion && meta?.letGo === true)
        const lost = lostSoFar(sameVersion ? meta?.lost : undefined, change.lost)
        metaStore.put({ scope, version: change.version, filters: change.filters, whole: change.whole, listsText, letGo, lost } satisfies StoredSnapshotMeta)
      }
      await done(tx)
    },
    async clear() {
      const database = await db()
      const tx = database.transaction([BLOCKS, META], 'readwrite')
      const epoch = await epochOf(tx.objectStore(META))
      tx.objectStore(BLOCKS).clear()
      tx.objectStore(META).clear()
      // Counted, so every copy opened before now — in any tab — writes nothing again.
      tx.objectStore(META).put({ scope: SIGN_OUTS, epoch: epoch + 1 })
      await done(tx)
      // A tab still on a build before 0.19 may have kept something there since the move.
      forgetOldLayout()
    },
  }
}
