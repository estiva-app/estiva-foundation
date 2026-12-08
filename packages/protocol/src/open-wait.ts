/**
 * Tell the page's open tally (in `@estiva-app/platform`, `open-tally.ts`) that
 * a request is waiting, without depending on that package: the tally listens
 * on a `Symbol.for` key of the global object. Inert when no app keeps a tally.
 * Only that a request waits, and for how long, is told: never what it asks.
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-page-open-timing-also-carries-where-its-wait-went-and-a-move-inside-the-app-sends-it-too.md
 */
const KEY = Symbol.for('estiva.open-tally')
const noop = () => {}

export function waitingOn(kind: 'id' | 'relay'): () => void {
  try {
    const sink = (globalThis as Record<symbol, { waiting(kind: 'id' | 'relay'): () => void } | undefined>)[KEY]
    const done = sink?.waiting(kind)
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
