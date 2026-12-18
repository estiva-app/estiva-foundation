/**
 * One answer, asked about many times (EVE-10).
 *
 * A list, a set of cards or a topic's conversations is read in one pooled
 * answer of thousands of events, and then built one file at a time. Walking
 * the whole answer for each file is files × events: on a reopen of Peek's Desk
 * that held the page for seconds. So a question asked **per file** goes through
 * an index here, built once per answer, never through `events.filter` or
 * `events.find`.
 *
 * The index is kept by the array itself. Build the pooled array once, before
 * the loop: a fresh `[...a, ...b]` or `.filter(…)` per file is indexed again
 * per file, which is the walk this is here to avoid. And an answer is never
 * changed once it has been asked about.
 */
import { byOrder } from '@estiva-app/conversation'
import type { SignedEvent } from '@estiva-app/protocol'

type Answer = readonly SignedEvent[]

/** An index of each answer by the keys `keysOf` gives an event, built when first asked and held as long as the answer. */
function indexedBy(keysOf: (event: SignedEvent) => Iterable<string>): (events: Answer, key: string) => Answer {
  const indexes = new WeakMap<Answer, Map<string, SignedEvent[]>>()
  return (events, key) => {
    let byKey = indexes.get(events)
    if (!byKey) {
      indexes.set(events, (byKey = new Map()))
      for (const event of events) {
        for (const value of new Set(keysOf(event))) {
          const held = byKey.get(value)
          if (held) held.push(event)
          else byKey.set(value, [event])
        }
      }
    }
    return byKey.get(key) ?? []
  }
}

const firstTag = (event: SignedEvent, name: string) => event.tags.find((t) => t[0] === name)?.[1]

const byTag = new Map<string, (events: Answer, value: string) => Answer>()

/** The events carrying a `name` tag with this value, any of them, in the answer's order: what a relay's `#name` matches. */
export function carrying(events: Answer, name: string, value: string): Answer {
  let index = byTag.get(name)
  if (!index) {
    index = indexedBy((event) => event.tags.flatMap((t) => (t[0] === name && typeof t[1] === 'string' ? [t[1]] : [])))
    byTag.set(name, index)
  }
  return index(events, value)
}

/** The versions of one addressable event in the answer, in its order. */
export function versionsOf(events: Answer, at: { kind: number; pubkey: string; identifier: string }): SignedEvent[] {
  return carrying(events, 'd', at.identifier).filter(
    (e) => e.kind === at.kind && e.pubkey === at.pubkey && firstTag(e, 'd') === at.identifier,
  )
}

/** The newest version of one addressable event in the answer. */
export function newestOf(events: Answer, at: { kind: number; pubkey: string; identifier: string }): SignedEvent | undefined {
  return versionsOf(events, at).sort(byOrder).at(-1)
}

const byOwnOrTarget = indexedBy((event) => {
  const d = firstTag(event, 'd')
  const target = firstTag(event, 'a')
  return [...(d === undefined ? [] : [`${event.kind}:${event.pubkey}:${d}`]), ...(target === undefined ? [] : [target])]
})

/** The events that are the file at `address`, or whose first `a` names it, in the answer's order. */
export function ofFile(events: Answer, address: string): Answer {
  return byOwnOrTarget(events, address)
}

/** Each event of a pooled answer once: one asked for by two filters may come back twice. */
export function eachOnce(events: Answer): SignedEvent[] {
  const seen = new Set<string>()
  return events.filter((e) => !seen.has(e.id) && !!seen.add(e.id))
}
