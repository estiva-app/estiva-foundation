/**
 * Tell the page's open tally (in `@estiva-app/platform`, `open-tally.ts`) that
 * a request is waiting, without depending on that package: the tally listens
 * on a `Symbol.for` key of the global object. Inert when no app keeps a tally.
 * Only that a request waits, and for how long, is told; a relay request also
 * says what kind it is and the kinds of event it names, never what else it asks.
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-page-open-timing-also-carries-where-its-wait-went-and-a-move-inside-the-app-sends-it-too.md
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-page-open-timing-also-carries-its-slowest-relay-request.md
 */
const KEY = Symbol.for('estiva.open-tally')
const noop = () => {}

/** A relay request as the tally may hear of it; the tally keeps only what its own list allows. */
export interface RelayAsk {
  lane: 'web' | 'live' | 'catch-up' | 'info'
  beforeLive?: boolean
  kinds?: readonly number[]
}

type Sink = { waiting(kind: 'id' | 'relay', ask?: RelayAsk): () => void }

export function waitingOn(kind: 'id' | 'relay', ask?: RelayAsk): () => void {
  try {
    const sink = (globalThis as Record<symbol, Sink | undefined>)[KEY]
    const done = sink?.waiting(kind, ask)
    // Whatever another copy of the tally hands back, ending the wait never breaks a sign or a read.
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

/** The kinds a request's filters name, for {@link RelayAsk}: the tally checks and trims them itself. */
export function filterKinds(filters: readonly unknown[]): number[] {
  const kinds: number[] = []
  try {
    for (const filter of filters) {
      const named = filter && typeof filter === 'object' ? (filter as { kinds?: unknown }).kinds : undefined
      if (Array.isArray(named)) for (const k of named) if (typeof k === 'number') kinds.push(k)
    }
  } catch {
    // Called where the request is made, outside the tally's own guard: a filter it cannot read names no kinds.
    return []
  }
  return kinds
}
