/**
 * A relay that answers only from the copy on the device: a second store reads through it to draw a screen before the
 * relay has answered (Ship's SPD-5, moved here for Leaf and Peek, e52a0229).
 *
 * It never reaches the network. A read the copy cannot answer (it never saw the relay answer it, or nobody is signed
 * in) throws {@link NotInCopy}, and the whole pass is dropped: the screen then waits for the relay, rather than drawing
 * half of what it shows.
 */
import { RELAY_PAGE_CEILING, type FileTimes, type Relay, type SignedEvent } from '@estiva-app/protocol'

export class NotInCopy extends Error {
  constructor(readonly filters: Record<string, unknown>[]) {
    super('not in the copy')
  }
}

/**
 * `queryAll` asks the relay a page of `RELAY_PAGE_CEILING` at a time, and the copy keeps each answer under the filter
 * as asked: asked again the same way, a whole first page is the whole answer. A page the relay filled was followed by
 * an older one, which the copy cannot answer, so the pass waits for the relay. A list read (`fields`) is kept whole by
 * the reader that paged it to its end (`keepWholeList`), and asked of the copy as it was asked, with no page's
 * `limit`: a page that came back short may still have more after it, so no single page answers it.
 */
const asPaged = (filters: Record<string, unknown>[]) =>
  filters.map((filter) => ('limit' in filter || filter.fields !== undefined ? filter : { ...filter, limit: RELAY_PAGE_CEILING }))

/**
 * The copy as a `Relay`: reads only, no writes. `read` is the copy's answer ({@link DeviceCopy.read}); each read it
 * cannot answer is pushed onto `missed`, for a speed kit and a test. `times` is the app's kept times rows
 * ({@link TimesCopy.held}), for an app that keeps them.
 */
export function createCopyRelay(
  read: (filters: Record<string, unknown>[]) => Promise<SignedEvent[] | null>,
  missed?: Record<string, unknown>[][],
  times?: (filters: Record<string, unknown>[]) => FileTimes[] | null,
): Relay {
  const answer = async (filters: Record<string, unknown>[]): Promise<SignedEvent[]> => {
    const held = await read(filters)
    if (held) return held
    missed?.push(filters)
    throw new NotInCopy(filters)
  }
  const reader = {
    query: answer,
    queryAll: (filters: Record<string, unknown>[]) => answer(asPaged(filters)),
    queryWithMatches: async (filters: Record<string, unknown>[]) => ({ events: await answer(filters) }),
    /*
      The copy keeps no times answer (§6.13): it holds events, and a times row is none. An app that keeps those rows
      beside it (`createTimesCopy`) hands them over in `times`, and a question they cannot answer drops the pass as any
      other does: a list ordered without them would be drawn in the wrong order. An app that keeps none hears nothing,
      and that row comes with the relay's read a few seconds later.
    */
    queryTimes: async (filters: Record<string, unknown>[]) => {
      if (!times) return []
      const held = times(filters)
      if (held) return held
      missed?.push(filters)
      throw new NotInCopy(filters)
    },
    publish: async () => {
      throw new Error('The copy on the device is read-only.')
    },
  }
  return reader as unknown as Relay
}
