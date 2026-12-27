/**
 * The newest events about each of many files, asked in a few wide filters
 * rather than one filter per file.
 *
 * The relay runs one database statement per filter, four at a time (buzz
 * `FILTER_QUERY_CONCURRENCY`), so 64 files asked as 128 filters took 1.1 s,
 * and the same files as 2 filters 0.2 s (21 Dec, at Miky's size). Six such
 * reads at once queued for 4.4–5.7 s.
 *
 * A filter per file was there so one busy file could not starve another: each
 * got its own `limit`. That stays, here on the device: every value keeps the
 * newest `perValue` events its own filter would have returned, and a value is
 * dropped from the next page once it has them, so no file is read past its
 * share and none is cut short by a busier one. A page that comes back short
 * ends its filter; one that fills is asked again from its oldest second down
 * (`until`), as `readAll` does. A second holding a page's worth on its own is
 * asked again value by value, so a burst on one file, or a flood naming many,
 * never ends the walk for the others.
 */
import { MAX_FILTERS_PER_QUERY, RELAY_PAGE_CEILING, type SignedEvent } from '@estiva-app/protocol'
import type { QueryFn } from './projection.js'
import { answeredByEach } from './topics.js'

/** One value's own filter, as it would have been sent alone. */
export interface ValueAsk {
  /** The tag, `#a` or `#A`. */
  tag: `#${string}`
  /** The tag's value: the file's address. */
  value: string
  kinds: readonly number[]
  /** The second its events are read from; undefined reads them all. */
  since?: number
}

/** How many values one filter carries, as `listedConversationsOf` asks them. */
export const VALUES_PER_FILTER = 100

const keyOf = (ask: ValueAsk) => `${ask.tag}\u0000${[...ask.kinds].sort((a, b) => a - b).join(',')}\u0000${ask.value}`
const groupOf = (ask: ValueAsk) => `${ask.tag}\u0000${[...ask.kinds].sort((a, b) => a - b).join(',')}`

function newestFirst(a: SignedEvent, b: SignedEvent): number {
  return b.created_at - a.created_at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
}

const carries = (event: SignedEvent, tag: string, values: ReadonlySet<string>) =>
  event.tags.some((t) => t[0] === tag && t[1] !== undefined && values.has(t[1]))

interface Open {
  ask: ValueAsk
  until?: number
}

interface Sent {
  filter: { kinds: number[]; limit: number; since?: number; until?: number } & Record<string, unknown>
  open: Open[]
}

/**
 * Every event each ask's own filter (`{kinds, [tag]: [value], limit: perValue, since}`)
 * would have returned, in as few filters as {@link VALUES_PER_FILTER} allows.
 * Each event once, in no particular order.
 */
export async function newestPerValue(query: QueryFn, asks: readonly ValueAsk[], perValue: number): Promise<SignedEvent[]> {
  const kept = new Map<string, Map<string, SignedEvent>>()
  const unique = new Map<string, ValueAsk>()
  for (const ask of asks) if (!unique.has(keyOf(ask))) unique.set(keyOf(ask), ask)
  for (const key of unique.keys()) kept.set(key, new Map())
  let open: Open[] = [...unique.values()].map((ask) => ({ ask }))

  while (open.length > 0) {
    // Values that share a tag, kinds and page boundary share a filter.
    const groups = new Map<string, Open[]>()
    for (const o of open) {
      const g = `${groupOf(o.ask)}\u0000${o.until ?? ''}`
      groups.set(g, [...(groups.get(g) ?? []), o])
    }
    const sent: Sent[] = []
    for (const members of groups.values()) {
      for (let start = 0; start < members.length; start += VALUES_PER_FILTER) {
        const chunk = members.slice(start, start + VALUES_PER_FILTER)
        const { tag, kinds } = chunk[0].ask
        const sinces = chunk.map((o) => o.ask.since)
        // The oldest second any of them reads from; a value with none reads all.
        const since = sinces.some((s) => s === undefined) ? undefined : Math.min(...(sinces as number[]))
        const until = chunk[0].until
        sent.push({
          filter: {
            kinds: [...kinds],
            [tag]: chunk.map((o) => o.ask.value),
            // One value alone shares its page with nobody: its own share, not a page to throw most of away.
            limit: chunk.length === 1 ? Math.min(perValue, RELAY_PAGE_CEILING) : RELAY_PAGE_CEILING,
            ...(since === undefined ? {} : { since }),
            ...(until === undefined ? {} : { until }),
          },
          open: chunk,
        })
      }
    }

    const events: SignedEvent[] = []
    for (let start = 0; start < sent.length; start += MAX_FILTERS_PER_QUERY) {
      events.push(...(await query(sent.slice(start, start + MAX_FILTERS_PER_QUERY).map((s) => s.filter))))
    }

    const next: Open[] = []
    /** Values whose filter filled a whole page inside one second: that second is asked value by value. */
    const stalled: { o: Open; second: number }[] = []
    const keep = (o: Open, tag: string, events: readonly SignedEvent[]) => {
      const mine = kept.get(keyOf(o.ask)) as Map<string, SignedEvent>
      for (const e of events) {
        if (o.ask.since !== undefined && e.created_at < o.ask.since) continue
        if (!o.ask.kinds.includes(e.kind)) continue
        if (e.tags.some((t) => t[0] === tag.slice(1) && t[1] === o.ask.value)) mine.set(e.id, e)
      }
    }
    for (const { filter, open: members } of sent) {
      const tag = Object.keys(filter).find((k) => k.startsWith('#')) as string
      const values = new Set(filter[tag] as string[])
      // What this filter alone was answered: another filter's events never land on its page.
      const page = events
        .filter(
          (e) =>
            filter.kinds.includes(e.kind) &&
            carries(e, tag.slice(1), values) &&
            (filter.since === undefined || e.created_at >= filter.since) &&
            (filter.until === undefined || e.created_at <= filter.until),
        )
        .sort(newestFirst)
        .slice(0, filter.limit)
      for (const o of members) keep(o, tag, page)
      if (page.length < filter.limit) continue
      const until = page[page.length - 1].created_at
      if (until === filter.until) {
        /*
          A whole page in one second: moving `until` cannot get past it. One
          file's burst (or a flood naming many files) must not end the walk
          for the others, so each value still short of its share asks that
          second alone, and the walk goes on below it.
        */
        for (const o of members) if ((kept.get(keyOf(o.ask)) as Map<string, SignedEvent>).size < perValue) stalled.push({ o, second: until })
        continue
      }
      for (const o of members) {
        if ((kept.get(keyOf(o.ask)) as Map<string, SignedEvent>).size >= perValue) continue
        if (o.ask.since !== undefined && until < o.ask.since) continue
        next.push({ ask: o.ask, until })
      }
    }
    if (stalled.length > 0) {
      const alone = stalled.map(({ o, second }) => ({
        kinds: [...o.ask.kinds],
        [o.ask.tag]: [o.ask.value],
        since: second,
        until: second,
        limit: RELAY_PAGE_CEILING,
      }))
      const answered: SignedEvent[] = []
      for (let start = 0; start < alone.length; start += MAX_FILTERS_PER_QUERY) {
        answered.push(...(await query(alone.slice(start, start + MAX_FILTERS_PER_QUERY))))
      }
      for (const { o, second } of stalled) {
        keep(o, o.ask.tag, answered.filter((e) => e.created_at === second))
        if ((kept.get(keyOf(o.ask)) as Map<string, SignedEvent>).size >= perValue) continue
        if (o.ask.since !== undefined && second - 1 < o.ask.since) continue
        next.push({ ask: o.ask, until: second - 1 })
      }
    }
    open = next
  }

  const out = new Map<string, SignedEvent>()
  for (const mine of kept.values()) {
    for (const e of [...mine.values()].sort(newestFirst).slice(0, perValue)) out.set(e.id, e)
  }
  return [...out.values()]
}

/**
 * Many filters, sent so the relay runs few statements (2335526f, SAPOCW-9). The
 * relay runs one statement per filter, four at a time: a topic list naming 460
 * files asked about 925 one-value filters, 6–11 s for Miky on 21 Dec 2026, and
 * the files behind his Screener about 1,400, 11 requests at once, 7–9 s. A
 * filter that names one value of one tag and asks its newest few (`kinds`, the
 * tag, `limit`, nothing else) goes with the others of its limit as wide filters
 * ({@link newestPerValue}), and each still gets its own newest `limit`, so a
 * busy file hides no quiet one. Any other filter (a page further back, a file
 * by its author and `d`) is sent as it is, beside them. Each event once.
 */
export async function askTogether(query: QueryFn, filters: readonly Record<string, unknown>[]): Promise<SignedEvent[]> {
  const byLimit = new Map<number, ValueAsk[]>()
  const alone: Record<string, unknown>[] = []
  for (const filter of filters) {
    const ask = oneValueAsk(filter)
    if (!ask) {
      alone.push(filter)
      continue
    }
    // The relay cuts any limit to its page, and an app's manifest may name a larger one: never paged past it here.
    const limit = Math.min(filter.limit as number, RELAY_PAGE_CEILING)
    const asks = byLimit.get(limit)
    if (asks) asks.push(ask)
    else byLimit.set(limit, [ask])
  }
  // Each its own answer, cut at its own limit: {@link inOneRequest} hands back what every other question found too.
  const own = async (part: Record<string, unknown>[]) => {
    const answered = answeredByEach(await query(part))
    return part.flatMap(answered)
  }
  const plain: Promise<SignedEvent[]>[] = []
  for (let start = 0; start < alone.length; start += MAX_FILTERS_PER_QUERY) plain.push(own(alone.slice(start, start + MAX_FILTERS_PER_QUERY)))
  const pages = await Promise.all([...plain, ...[...byLimit].map(([limit, asks]) => newestPerValue(query, asks, limit))])
  const byId = new Map<string, SignedEvent>()
  for (const page of pages) for (const event of page) byId.set(event.id, event)
  return [...byId.values()]
}

/** The {@link ValueAsk} a filter is, when it names one value of one tag and asks its newest few, and nothing else. */
function oneValueAsk(filter: Record<string, unknown>): ValueAsk | null {
  const keys = Object.keys(filter)
  const tags = keys.filter((key) => key.startsWith('#'))
  if (keys.length !== 3 || tags.length !== 1 || !Array.isArray(filter.kinds) || typeof filter.limit !== 'number' || !(filter.limit > 0)) return null
  const values = filter[tags[0]!]
  if (!Array.isArray(values) || values.length !== 1 || typeof values[0] !== 'string') return null
  return { tag: tags[0] as `#${string}`, value: values[0], kinds: filter.kinds as number[] }
}

/**
 * `query`, with the questions asked at the same moment sent as one request: the
 * relay meters requests, so a set of a few files costs one, however many limits
 * {@link askTogether} splits it by. Every asker is handed the whole answer, so
 * it is only for readers that pick their own events out of it, as
 * {@link newestPerValue} does.
 */
export function inOneRequest(query: QueryFn): QueryFn {
  let waiting: { filters: Record<string, unknown>[]; answer: Promise<SignedEvent[]> } | undefined
  return (filters) => {
    if (!waiting) {
      const mine: Record<string, unknown>[] = []
      const answer = Promise.resolve().then(async () => {
        waiting = undefined
        const parts: Promise<SignedEvent[]>[] = []
        for (let start = 0; start < mine.length; start += MAX_FILTERS_PER_QUERY) parts.push(query(mine.slice(start, start + MAX_FILTERS_PER_QUERY)))
        return (await Promise.all(parts)).flat()
      })
      waiting = { filters: mine, answer }
    }
    waiting.filters.push(...filters)
    return waiting.answer
  }
}
