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
    return sink ? sink.waiting(kind) : noop
  } catch {
    return noop
  }
}
