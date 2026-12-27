/**
 * The tally of an open in progress: how long the page waited on Estiva ID and
 * on the relay, and how many requests it started to each, so a page-open
 * timing says where its wait went.
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-page-open-timing-also-carries-where-its-wait-went-and-a-move-inside-the-app-sends-it-too.md
 *
 * Requests are told about at the one place each kind already passes: the
 * shared signer and the live relay call {@link waitingOn} (through the same
 * global hook, so neither package depends on this one), and an app calls it
 * where its own requests go (Ship's decrypt and its relay reads over the web).
 * Only the time and the count are kept, and of a relay request what kind it is
 * and the event kinds it names (for the open's slowest one): never what else was asked.
 *
 * The hook is a `Symbol.for` key on the global object, so two copies of the
 * shared packages in one page (an app between versions) report to the same
 * tally. Nothing is installed until an app's timer asks for the tally; until
 * then {@link waitingOn} costs one property read.
 */

/** What a request waits on. */
export type Waiting = 'id' | 'relay'

/** Ends one request's wait; a second call is ignored. */
export type WaitDone = () => void

/**
 * What kind of relay request waits: a read over the web, a read on the live connection, a catch-up on it
 * (NIP-77), or the relay's information page.
 */
export type RelayLane = 'web' | 'live' | 'catch-up' | 'info'

/**
 * A relay request as the open's slowest may report it: its kind, whether the live connection was not open yet when
 * it was asked, and the kinds of event its filters name (see {@link kindsAsked}). Never what else it asked.
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-page-open-timing-also-carries-its-slowest-relay-request.md
 */
export interface RelayAsk {
  lane: RelayLane
  beforeLive?: boolean
  kinds?: readonly number[]
}

/** The open's slowest relay request: how long it waited inside the open, and what {@link RelayAsk} said of it. */
export interface SlowestRelay {
  ms: number
  lane?: RelayLane
  beforeLive?: boolean
  kinds?: number[]
}

/** At most this many kinds are reported for one request; a request naming more reports none. */
export const MAX_KINDS_ASKED = 12

/**
 * The kinds of event some filters name: whole numbers in a Nostr kind's range, each once, sorted. Nothing else of a
 * filter is read. `undefined` when they name none, or more than {@link MAX_KINDS_ASKED}.
 */
export function kindsAsked(filters: readonly unknown[]): number[] | undefined {
  const kinds = new Set<number>()
  for (const filter of filters) {
    const named = filter && typeof filter === 'object' ? (filter as { kinds?: unknown }).kinds : undefined
    if (!Array.isArray(named)) continue
    for (const k of named) if (Number.isInteger(k) && k >= 0 && k <= 65_535) kinds.add(k)
  }
  if (kinds.size === 0 || kinds.size > MAX_KINDS_ASKED) return undefined
  return [...kinds].sort((a, b) => a - b)
}

const LANES: ReadonlySet<unknown> = new Set<RelayLane>(['web', 'live', 'catch-up', 'info'])

/** Only what the list allows, whatever another copy of the shared packages handed over. */
function askOf(ask: unknown): RelayAsk | undefined {
  if (!ask || typeof ask !== 'object') return undefined
  const { lane, beforeLive, kinds } = ask as Record<string, unknown>
  if (!LANES.has(lane)) return undefined
  const out: RelayAsk = { lane: lane as RelayLane }
  if (typeof beforeLive === 'boolean') out.beforeLive = beforeLive
  const named = Array.isArray(kinds) ? kindsAsked([{ kinds }]) : undefined
  if (named) out.kinds = named
  return out
}

interface TallySink {
  waiting(kind: Waiting, ask?: RelayAsk): WaitDone
}

const KEY = Symbol.for('estiva.open-tally')
const noop: WaitDone = () => {}

/**
 * A request to Estiva ID (`'id'`) or to the relay (`'relay'`) has started:
 * call the returned function when its answer is in, or it failed. Inert when
 * no timer keeps a tally. A relay request may say what kind it is (`ask`), so
 * the open can report its slowest one.
 */
export function waitingOn(kind: Waiting, ask?: RelayAsk): WaitDone {
  try {
    const sink = (globalThis as Record<symbol, TallySink | undefined>)[KEY]
    const done = sink?.waiting(kind, ask)
    // Whatever another copy of the tally hands back, ending the wait never breaks the app's request.
    return typeof done === 'function'
      ? () => {
          try {
            done()
          } catch {
            // The tally loses one wait; the request goes on.
          }
        }
      : noop
  } catch {
    return noop
  }
}

interface Wait {
  kind: Waiting
  from: number
  to: number | undefined
  ask?: RelayAsk
}

/** The steps of one open, each in milliseconds of the page's own clock, and the counts. */
export interface TallySteps {
  signIn: number
  code: number
  copy: number
  id: number
  relay: number
  work: number
  idAsks: number
  relayAsks: number
  /** The relay request that waited longest inside the open; none when no relay request waited in it. */
  slowestRelay?: SlowestRelay
}

/** The spans the earlier steps hold, on the page's own clock; each is optional. */
export interface TallyMarks {
  /** The pass through Estiva ID's sign-in pages: from the open's start until this page's own start. */
  signIn?: [number, number]
  /** Until the app's code was loaded and running. */
  code?: [number, number]
  /** Reading the copy on the device. */
  copy?: [number, number]
}

export interface OpenTally {
  /** A new open starts at `start`: waits already in flight count from there, but not in the counts. */
  begin(start: number): void
  /** The open ended at `end`: its steps, which add up to `end - start`. The tally stops keeping waits. */
  finish(end: number, marks?: TallyMarks): TallySteps | undefined
  /** Drop the open without steps. */
  drop(): void
  /** Remove the global hook. */
  uninstall(): void
}

/** At most this many requests are kept for one open; past it the open sends no steps. */
const MAX_WAITS = 20_000
/** A wait still open this long before an open begins is taken as one whose end was missed. */
const STALE_MS = 60_000

/**
 * Install the tally for this page and return it. `now` is the page's own
 * clock, the same one the timer reads.
 */
export function installOpenTally(now: () => number): OpenTally {
  const inFlight = new Set<Wait>()
  let open: { start: number; waits: Wait[]; overflow: boolean } | undefined

  const sink: TallySink = {
    waiting(kind, ask) {
      const wait: Wait = { kind, from: now(), to: undefined }
      const described = kind === 'relay' ? askOf(ask) : undefined
      if (described) wait.ask = described
      inFlight.add(wait)
      if (open) {
        if (open.waits.length < MAX_WAITS) open.waits.push(wait)
        else open.overflow = true
      }
      return () => {
        if (wait.to !== undefined) return
        wait.to = now()
        inFlight.delete(wait)
      }
    },
  }
  ;(globalThis as Record<symbol, TallySink | undefined>)[KEY] = sink

  return {
    begin(start) {
      // A wait never ended (a request whose end was missed) would count as waiting in every later open: one
      // that began a minute before this open is let go.
      for (const wait of inFlight) if (wait.from < start - STALE_MS) inFlight.delete(wait)
      open = { start, waits: [...inFlight], overflow: false }
    },
    finish(end, marks) {
      const done = open
      open = undefined
      if (!done || done.overflow || !(end >= done.start)) return undefined
      return stepsOf(done.start, end, done.waits, marks ?? {})
    },
    drop() {
      open = undefined
    },
    uninstall() {
      open = undefined
      const host = globalThis as Record<symbol, TallySink | undefined>
      if (host[KEY] === sink) delete host[KEY]
    },
  }
}

type Span = [number, number]

/** The spans clipped to [start, end], sorted and merged. */
function union(spans: Span[], start: number, end: number): Span[] {
  const clipped = spans
    .map(([a, b]): Span => [Math.max(a, start), Math.min(b, end)])
    .filter(([a, b]) => b > a)
    .sort((x, y) => x[0] - y[0])
  const out: Span[] = []
  for (const s of clipped) {
    const last = out[out.length - 1]
    if (last && s[0] <= last[1]) last[1] = Math.max(last[1], s[1])
    else out.push([s[0], s[1]])
  }
  return out
}

/** `spans` minus `taken` (both merged): what is left. */
function minus(spans: Span[], taken: Span[]): Span[] {
  const out: Span[] = []
  for (const [a0, b] of spans) {
    let a = a0
    for (const [ta, tb] of taken) {
      if (tb <= a || ta >= b) continue
      if (ta > a) out.push([a, ta])
      a = Math.max(a, tb)
      if (a >= b) break
    }
    if (a < b) out.push([a, b])
  }
  return out
}

const length = (spans: Span[]) => spans.reduce((sum, [a, b]) => sum + (b - a), 0)

/**
 * Each moment of [start, end] in exactly one step: when two overlap, the one
 * first in the list wins (sign-in, code, copy, Estiva ID, relay); the rest is
 * the app's own work. Rounded so the steps add up to the rounded wait.
 */
export function stepsOf(start: number, end: number, waits: readonly Wait[], marks: TallyMarks): TallySteps {
  const order: Span[][] = [
    marks.signIn ? [marks.signIn] : [],
    marks.code ? [marks.code] : [],
    marks.copy ? [marks.copy] : [],
    waits.filter((w) => w.kind === 'id').map((w): Span => [w.from, w.to ?? end]),
    waits.filter((w) => w.kind === 'relay').map((w): Span => [w.from, w.to ?? end]),
  ]
  let taken: Span[] = []
  const spent: number[] = []
  for (const spans of order) {
    const own = minus(union(spans, start, end), taken)
    spent.push(Math.round(length(own)))
    taken = union([...taken, ...own], start, end)
  }
  const wait = Math.round(end - start)
  const work = wait - spent.reduce((sum, n) => sum + n, 0)
  // Rounding can push the named steps a millisecond or two past the wait: take it from the largest.
  if (work < 0) {
    const largest = spent.indexOf(Math.max(...spent))
    spent[largest] = (spent[largest] as number) + work
  }
  const [signIn, code, copy, id, relay] = spent as [number, number, number, number, number]
  const asked = (kind: Waiting) => waits.filter((w) => w.kind === kind && w.from >= start && w.from <= end).length
  const slowest = slowestRelayOf(start, end, waits)
  return {
    signIn,
    code,
    copy,
    id,
    relay,
    work: Math.max(0, work),
    idAsks: asked('id'),
    relayAsks: asked('relay'),
    ...(slowest ? { slowestRelay: slowest } : {}),
  }
}

/**
 * The relay request whose wait inside [start, end] was longest, the first of equals: its wait clipped to the open,
 * so never longer than it, and a request already waiting when the open began counts from the open's start, as in
 * the relay step. The steps above count each moment once; this one request may overlap other steps.
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-page-open-timing-also-carries-its-slowest-relay-request.md
 */
function slowestRelayOf(start: number, end: number, waits: readonly Wait[]): SlowestRelay | undefined {
  let best: { ms: number; wait: Wait } | undefined
  for (const wait of waits) {
    if (wait.kind !== 'relay') continue
    const ms = Math.min(wait.to ?? end, end) - Math.max(wait.from, start)
    if (ms > 0 && (!best || ms > best.ms)) best = { ms, wait }
  }
  if (!best) return undefined
  const out: SlowestRelay = { ms: Math.min(Math.round(best.ms), Math.round(end - start)) }
  const ask = best.wait.ask
  if (ask) {
    out.lane = ask.lane
    if (ask.beforeLive !== undefined) out.beforeLive = ask.beforeLive
    if (ask.kinds) out.kinds = [...ask.kinds]
  }
  return out
}
