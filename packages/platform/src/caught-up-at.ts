/**
 * When each question last had a whole answer from the relay, kept on the device (THE-22), so the first time a page
 * load asks it again it can ask only what is newer, and compare in full afterwards.
 *
 * Moved from Peek's `src/nostr/caughtUpAt.ts` (4fdfb448). The app names where it is kept: Peek keeps it under
 * `peek.caughtUpAt`, and an app that keeps a copy of its own keeps these times beside it, under its own key.
 *
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-reopen-asks-what-is-new-first-and-compares-in-full-after.md
 */

/** Questions remembered: about a dozen reopens of Miky's Desk. The least recently answered is forgotten first. */
export const CAUGHT_UP_MOST = 3_000
/** A copy with nothing to save writes no save: past this, a time noted while nothing waited to be kept is written. */
export const CAUGHT_UP_WRITE_AFTER_MS = 10_000

/** The part of the Web Storage API these times need; `localStorage` is the browser's. */
export interface CaughtUpStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export interface CaughtUpTimers {
  setTimeout(run: () => void, ms: number): unknown
  clearTimeout(handle: unknown): void
}

export interface CaughtUpAtOptions {
  /** The device storage key, the app's own (Peek: `peek.caughtUpAt`). */
  storageKey: string
  /** Where the times are kept; null keeps them only for this page load. Read on each use, so storage the browser refuses is met then. */
  storage: () => CaughtUpStorage | null
  /** Past this many questions the least recently answered is forgotten. */
  most?: number
  writeAfterMs?: number
  timers?: CaughtUpTimers
}

export interface CaughtUpAt {
  /** When this question last had a whole answer, in seconds; none when this page load already asked it, or never was. */
  lastCaughtUp(relayUrl: string, pubkey: string, filter: Record<string, unknown>): number | undefined
  /**
   * These questions had a whole answer as of `at` (seconds, when they were asked). The time is kept once the copy is
   * saved with that answer in it ({@link CaughtUpAt.caughtUpSaved}); `idle` says whether nothing waits to be kept into
   * the copy now, {@link CaughtUpAt.copyIdleIs}'s check by default.
   */
  noteCaughtUp(relayUrl: string, pubkey: string, filters: Record<string, unknown>[], at: number, idle?: () => boolean): void
  /** The order of the last time noted: a copy save that starts now holds every answer noted up to it, once kept. */
  caughtUpNoted(): number
  /** The copy was saved holding every answer noted up to `upTo`: their times are kept on the device. */
  caughtUpSaved(upTo: number): void
  /** Whether nothing waits to be taken into the copy now; the device copy says, once it loads. */
  copyIdleIs(check: () => boolean): void
  /** Sign-out, or another person's copy: the questions asked say which teams and people this person follows. */
  clear(options?: { signOut?: boolean }): void
  /** A new page load, for tests: it forgets this page load and keeps what the device holds; `device` forgets that too. */
  reload(options?: { device?: boolean }): void
}

/** Every key's spelling: when the question was last whole, and the `since` it was asked with (0 for none), in seconds. */
type Times = Record<string, [at: number, since: number]>

const host = globalThis as unknown as CaughtUpTimers

/** One spelling per question: keys and string lists sorted, so `#h: [a, b]` and `#h: [b, a]` are the same question. */
function stable(value: unknown): string {
  if (Array.isArray(value)) {
    const items = value.map(stable)
    return `[${(value.every((item) => typeof item === 'string') ? items.sort() : items).join(',')}]`
  }
  if (value && typeof value === 'object')
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stable((value as Record<string, unknown>)[key])}`)
      .join(',')}}`
  return JSON.stringify(value)
}

/*
  A question is known by everything but its `since`: a window of the last days moves on every load (`since` = now
  less a span), and would never be found again. A later window is covered by an earlier one's answer, so the time
  counts only for a `since` no earlier than the one it was asked with.
*/
const keyOf = (relayUrl: string, pubkey: string, { since: _since, ...filter }: Record<string, unknown>) => `${relayUrl} ${pubkey} ${stable(filter)}`
const sinceOf = (filter: Record<string, unknown>) => (typeof filter.since === 'number' ? filter.since : 0)

export function createCaughtUpAt(options: CaughtUpAtOptions): CaughtUpAt {
  const { storageKey } = options
  const most = options.most ?? CAUGHT_UP_MOST
  const writeAfterMs = options.writeAfterMs ?? CAUGHT_UP_WRITE_AFTER_MS
  const timers = options.timers ?? { setTimeout: (run, ms) => host.setTimeout(run, ms), clearTimeout: (handle) => host.clearTimeout(handle) }
  const storage = () => {
    try {
      return options.storage()
    } catch {
      return null
    }
  }

  let memory: Times | null = null
  /** Questions answered in this page load: asked again, they catch up in full, as before THE-22. */
  const thisLoad = new Set<string>()
  /*
    A time is written to the device only once the copy holding that answer is saved: a tab closed between the answer
    and the copy's save (about 1–3 s) would otherwise reopen asking only what is newer than events the copy never kept.
    Each time waits by the order it was noted in; the copy says up to which one it has saved.
  */
  const waiting: { seq: number; key: string; time: [number, number] }[] = []
  let noted = 0
  let fallback: unknown
  let copyIdle = () => true
  /** After a sign-out nothing is noted: a read still on its way, or the comparison after, would write it back. */
  let signedOut = false

  function load(): Times {
    if (memory) return memory
    try {
      const parsed: unknown = JSON.parse(storage()?.getItem(storageKey) ?? '{}')
      memory = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Times) : {}
    } catch {
      memory = {}
    }
    return memory
  }

  function stopFallback() {
    if (fallback !== undefined) timers.clearTimeout(fallback)
    fallback = undefined
  }

  function caughtUpSaved(upTo: number): void {
    if (signedOut || !waiting.length || waiting[0].seq > upTo) return
    const times = load()
    while (waiting.length && waiting[0].seq <= upTo) {
      const { key, time } = waiting.shift()!
      times[key] = time
    }
    const keys = Object.keys(times)
    if (keys.length > most) for (const key of keys.sort((a, b) => times[a][0] - times[b][0]).slice(0, keys.length - most)) delete times[key]
    try {
      storage()?.setItem(storageKey, JSON.stringify(times))
    } catch {
      // Full or refused: the next reopen compares in full, as before.
    }
  }

  function clear({ signOut = false } = {}): void {
    if (signOut) signedOut = true
    stopFallback()
    memory = {}
    waiting.length = 0
    thisLoad.clear()
    try {
      storage()?.removeItem(storageKey)
    } catch {
      // Nothing kept without storage.
    }
  }

  return {
    lastCaughtUp(relayUrl, pubkey, filter) {
      const key = keyOf(relayUrl, pubkey, filter)
      const known = thisLoad.has(key) ? undefined : load()[key]
      return Array.isArray(known) && sinceOf(filter) >= known[1] ? known[0] : undefined
    },
    noteCaughtUp(relayUrl, pubkey, filters, at, idle = copyIdle) {
      if (signedOut || !filters.length) return
      noted += 1
      for (const filter of filters) {
        const key = keyOf(relayUrl, pubkey, filter)
        thisLoad.add(key)
        // The latest answer's window: a later window is covered by it, an earlier (wider) one compares in full.
        waiting.push({ seq: noted, key, time: [at, sinceOf(filter)] })
      }
      stopFallback()
      fallback = timers.setTimeout(() => {
        fallback = undefined
        if (idle()) caughtUpSaved(noted)
      }, writeAfterMs)
    },
    caughtUpNoted: () => noted,
    caughtUpSaved,
    copyIdleIs(check) {
      copyIdle = check
    },
    clear,
    reload({ device = false } = {}) {
      if (device) clear()
      signedOut = false
      stopFallback()
      waiting.length = 0
      thisLoad.clear()
      memory = device ? {} : null
    },
  }
}
