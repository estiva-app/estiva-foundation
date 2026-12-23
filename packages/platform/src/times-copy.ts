/**
 * The times read (SPEC §6.13, `"fields": "times"`) kept on the device and caught up by what is new (THE-21).
 *
 * A times answer only grows: no first record and no field's current change is ever removed (§9.2 R5–R7), a file's team
 * never changes, and every change carries its file's team, so the relay's floor covers it. So a times question asked
 * before is answered from the rows kept for it, brought up to date by plain reads of what is newer than its last whole
 * answer: new first records the filter picks, and the changes of every file it holds. It is never asked in full again,
 * except where the rows cannot say: a filter this does not judge, an answer its `limit` may have cut, or a team of a
 * held row whose roster no longer names the person.
 *
 * Moved from Peek's `src/nostr/timesFromCopy.ts` (SPD-3). The app names where it is kept: Peek keeps it under
 * `peek.timesCopy`, and an app that keeps a copy of its own keeps these rows beside it, under its own key.
 *
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-times-answer-only-grows-so-a-copy-asks-only-what-is-new.md
 */
import type { FileTimes, SignedEvent } from '@estiva-app/protocol'
import { QUICK_MARGIN_SECS } from './copy-catch-up.js'

/** Questions remembered: a reopen of Miky's Desk asks six, a team opened from it a few more. Least recently asked go first. */
export const TIMES_HELD_MOST = 200
/** Past this many characters on the device, the least recently asked questions are forgotten (Miky's six: about 200 KB). */
export const TIMES_HELD_CHARS = 2_000_000
/** A file's change (SPEC §6.2). */
const KIND_CHANGE = 1851
const KIND_ROSTER = 39002
/** The relay's whole history window for a filter with no `limit`: an answer this long may have been cut. */
const RELAY_HISTORY_CAP = 500
/** Addresses per filter, as interop asks them. */
const VALUES_PER_FILTER = 100
/** The keys a times filter picks first records by, which {@link picks} judges. Any other key: asked in full every time. */
const JUDGED = new Set(['fields', 'kinds', 'authors', '#d', '#a', '#h', 'limit'])

type Held = { at: number; rows: FileTimes[]; used: number }
type Store = Record<string, Held>
type Answer = { ok: boolean; events: SignedEvent[]; reason?: string }

/** The reads a times copy asks the relay, the app's own. */
export interface TimesReads {
  /** The times read itself, as before: throws as the app's times read does. */
  whole(filters: Record<string, unknown>[]): Promise<FileTimes[]>
  /** A plain read, not kept in the event copy: what is newer, which only these rows hold. */
  plain(filters: Record<string, unknown>[]): Promise<Answer>
  /** The newest rosters of these teams, compared in full as a reopen compares them (THE-22). */
  rosters(teams: string[]): Promise<Answer>
  now?: () => number
}

/** Where the rows are kept between page loads: the browser's `localStorage`, or anything shaped like it. */
export interface TimesStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export interface TimesCopyOptions {
  /** The device storage key, the app's own (Peek: `peek.timesCopy`). */
  storageKey: string
  /** Where the rows are kept; null keeps them only for this page load. Read on each use, so storage the browser refuses is met then. */
  storage: () => TimesStorage | null
}

export interface TimesCopy {
  /**
   * The times read for `filters`, answered from the rows kept for each one it asked before and caught up by what is
   * new, the rest asked in full and kept. Throws only where the whole read throws.
   */
  read(relayUrl: string, pubkey: string, filters: Record<string, unknown>[], reads: TimesReads): Promise<FileTimes[]>
  /**
   * The rows kept for `filters` as they are, asking the relay nothing: for a screen drawn from the copy before the relay
   * has answered (LEAFO-5). A list of named files is answered name by name, each from the newest question kept that asked
   * about it, since the list changes with every file made or moved. `null` when a question, or a name in one, was never
   * asked; with `partly`, only when nothing was: a file nobody asked about is left out, for a screen that can draw it
   * without its time. It may be as old as the last visit.
   */
  held(relayUrl: string, pubkey: string, filters: Record<string, unknown>[], options?: { partly?: boolean }): FileTimes[] | null
  /** Sign-out, or another person's copy: the rows name the files and teams this person reads. A sign-out keeps nothing after. */
  clear(options?: { signOut?: boolean }): void
  /**
   * A new page load, as an app's tests make one (as `CaughtUpAt.reload`): what this load read and checked is
   * forgotten and the stored rows are read again; with `device`, a fresh device whose storage holds nothing.
   */
  reload(options?: { device?: boolean }): void
}

export function createTimesCopy(options: TimesCopyOptions): TimesCopy {
  const { storageKey } = options
  let memory: Store | null = null
  let signedOut = false
  /** Moved by every clear: a read asked before one keeps nothing, since its rows were the previous person's. */
  let cleared = 0
  /** Each team's roster checked once a page load, as the reopen's catch-up checks a quick question's teams. */
  const rosterChecks = new Map<string, Promise<boolean>>()

  const storage = (): TimesStorage | null => {
    try {
      return options.storage()
    } catch {
      return null
    }
  }

  const load = (): Store => {
    if (memory) return memory
    try {
      const parsed: unknown = JSON.parse(storage()?.getItem(storageKey) ?? '{}')
      memory = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Store) : {}
    } catch {
      memory = {}
    }
    return memory
  }

  const save = (): void => {
    if (signedOut || !memory) return
    const entries = Object.entries(memory).sort(([, a], [, b]) => b.used - a.used)
    const kept: [string, Held][] = []
    let chars = 2
    for (const entry of entries.slice(0, TIMES_HELD_MOST)) {
      const size = JSON.stringify(entry[0]).length + JSON.stringify(entry[1]).length + 2
      if (chars + size > TIMES_HELD_CHARS) break
      kept.push(entry)
      chars += size
    }
    const text = JSON.stringify(Object.fromEntries(kept))
    // Forgotten in place: a read still on its way holds this object and writes its rows into it when it answers.
    const keep = new Set(kept.map(([key]) => key))
    for (const key of Object.keys(memory)) if (!keep.has(key)) delete memory[key]
    try {
      storage()?.setItem(storageKey, text)
    } catch {
      // A full storage keeps this page's rows only: the next page load asks in full, as before.
    }
  }

  const stillMember = async (teams: string[], member: string, reads: TimesReads): Promise<Set<string>> => {
    const unchecked = teams.filter((team) => !rosterChecks.has(`${member} ${team}`))
    if (unchecked.length) {
      const asked = reads.rosters(unchecked).catch((): Answer => ({ ok: false, events: [] }))
      for (const team of unchecked)
        rosterChecks.set(
          `${member} ${team}`,
          asked.then((answer) => {
            if (!answer.ok) return false
            const newest = answer.events
              .filter((event) => event.kind === KIND_ROSTER && tagOf(event, 'd') === team)
              .sort((a, b) => b.created_at - a.created_at)[0]
            return !!newest?.tags.some((tag) => tag[0] === 'p' && tag[1] === member)
          }),
        )
    }
    const named = await Promise.all(teams.map(async (team) => [team, await rosterChecks.get(`${member} ${team}`)!] as const))
    return new Set(named.filter(([, yes]) => yes).map(([team]) => team))
  }

  return {
    async read(relayUrl, pubkey, filters, reads) {
      const now = reads.now ?? (() => Math.floor(Date.now() / 1000))
      const askedAt = now()
      const since = cleared
      const keep = (key: string, held: Held) => {
        // Into the store as it is now: another read may have saved, and replaced what this one started from, meanwhile.
        if (since === cleared) load()[key] = held
      }
      const store = load()
      const candidates: { filter: Record<string, unknown>; key: string; held: Held }[] = []
      const rest: Record<string, unknown>[] = []
      for (const filter of filters) {
        const key = keyOf(relayUrl, pubkey, filter)
        const held = judged(filter) ? store[key] : undefined
        if (held) candidates.push({ filter, key, held })
        else rest.push(filter)
      }

      const out: FileTimes[] = []
      if (candidates.length) {
        // A row of a team the person was removed from is not theirs to keep: such a question is asked in full instead.
        const teams = [...new Set(candidates.flatMap(({ held }) => held.rows.map((row) => row.h).filter((h): h is string => !!h)))]
        const members = teams.length ? await stillMember(teams, pubkey, reads) : new Set<string>()
        const quick = candidates.filter(({ held }) => held.rows.every((row) => !row.h || members.has(row.h)))
        rest.push(...candidates.filter((item) => !quick.includes(item)).map(({ filter }) => filter))
        const caught = quick.length ? await catchUp(quick, reads) : null
        if (caught) {
          for (const { filter, key, held } of quick) {
            const rows = caught.filter((row) => picks(filter, row))
            if (mayBeCut(filter, rows.length)) {
              rest.push(filter)
              continue
            }
            keep(key, { ...held, at: askedAt, rows, used: askedAt })
            out.push(...rows)
          }
        } else rest.push(...quick.map(({ filter }) => filter))
      }

      if (rest.length) {
        const rows = await reads.whole(rest)
        for (const filter of rest) {
          if (!judged(filter)) continue
          const mine = rows.filter((row) => picks(filter, row))
          if (mayBeCut(filter, mine.length)) continue
          keep(keyOf(relayUrl, pubkey, filter), { at: askedAt, rows: mine, used: askedAt })
        }
        out.push(...rows)
      }
      save()
      const seen = new Set<string>()
      return out.filter((row) => !seen.has(row.a) && (seen.add(row.a), true))
    },

    held(relayUrl, pubkey, filters, { partly = false } = {}) {
      const store = load()
      const rows = new Map<string, FileTimes>()
      let kept: Kept[] | undefined
      let answered = filters.length === 0
      for (const filter of filters) {
        const found = judged(filter)
          ? (store[keyOf(relayUrl, pubkey, filter)]?.rows ?? rowsByName(filter, (kept ??= keptFor(store, relayUrl, pubkey)), partly))
          : null
        if (!found) {
          if (!partly) return null
          continue
        }
        answered = true
        for (const row of found) if (!rows.has(row.a)) rows.set(row.a, row)
      }
      return answered ? [...rows.values()] : null
    },

    clear({ signOut = false } = {}) {
      if (signOut) signedOut = true
      cleared += 1
      memory = {}
      rosterChecks.clear()
      try {
        storage()?.removeItem(storageKey)
      } catch {
        // Nothing kept to clear.
      }
    },

    reload({ device = false } = {}) {
      if (device) {
        try {
          storage()?.removeItem(storageKey)
        } catch {
          // Nothing kept to clear.
        }
      }
      // A read still on its way belongs to the page load before: it keeps nothing in this one.
      cleared += 1
      memory = null
      signedOut = false
      rosterChecks.clear()
    },
  }
}

/** One spelling per question: keys and string lists sorted. */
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

const keyOf = (relayUrl: string, pubkey: string, filter: Record<string, unknown>) => `${relayUrl} ${pubkey} ${stable(filter)}`

const strings = (value: unknown): string[] | undefined =>
  Array.isArray(value) && value.every((item) => typeof item === 'string') ? (value as string[]) : undefined

type Kept = { filter: Record<string, unknown>; held: Held }

/** The questions kept for this person on this relay, newest answer first: a key ends with its question, as JSON ({@link stable}). */
function keptFor(store: Store, relayUrl: string, pubkey: string): Kept[] {
  const whose = `${relayUrl} ${pubkey} `
  return Object.entries(store)
    .filter(([key]) => key.startsWith(whose))
    .map(([key, held]) => ({ filter: JSON.parse(key.slice(whose.length)) as Record<string, unknown>, held }))
    .sort((a, b) => b.held.at - a.held.at)
}

/**
 * The rows of the files a filter names (`#d`), or of those under the files it names (`#a`), each name from the newest
 * kept question that asked about it the same way. `null` when no question asked about one of them, or none is named;
 * with `partly`, when no question asked about any.
 */
function rowsByName(filter: Record<string, unknown>, kept: readonly Kept[], partly: boolean): FileTimes[] | null {
  const by = filter['#d'] ? '#d' : '#a'
  const left = new Set(strings(filter[by]))
  const named = left.size
  if (named === 0) return null
  const asksTheRest = ({ [by]: _names, kinds: _kinds, limit: _limit, ...rest }: Record<string, unknown>) => stable(rest)
  const rest = asksTheRest(filter)
  const rows: FileTimes[] = []
  for (const { filter: asked, held } of kept) {
    if (asksTheRest(asked) !== rest || !(filter.kinds as number[]).every((kind) => (asked.kinds as number[]).includes(kind))) continue
    const names = (strings(asked[by]) ?? []).filter((name) => left.delete(name))
    if (names.length) rows.push(...held.rows.filter((row) => picks({ ...filter, [by]: names }, row)))
    if (left.size === 0) return rows
  }
  return partly && left.size < named ? rows : null
}

/** Whether this filter's rows can be told apart and caught up: only the keys {@link picks} judges, and kinds named. */
export function judged(filter: Record<string, unknown>): boolean {
  if (filter.fields !== 'times') return false
  if (!Object.keys(filter).every((key) => JUDGED.has(key))) return false
  const kinds = filter.kinds
  return Array.isArray(kinds) && kinds.length > 0 && kinds.every((kind) => typeof kind === 'number' && kind !== KIND_CHANGE)
}

const ADDRESS = /^(\d+):([0-9a-f]{64}):(.*)$/

/** Whether the filter picks this row's first record (§6.13: `#d`, `#a` for the files under a file, `#h`, `authors`). */
export function picks(filter: Record<string, unknown>, row: FileTimes): boolean {
  const m = ADDRESS.exec(row.a)
  if (!m) return false
  const [, kind, pubkey, d] = m
  if (!(filter.kinds as number[]).includes(Number(kind))) return false
  const authors = strings(filter.authors)
  if (authors && !authors.includes(pubkey!)) return false
  const ds = strings(filter['#d'])
  if (ds && !ds.includes(d!)) return false
  const parents = strings(filter['#a'])
  if (parents && !(row.under !== undefined && parents.includes(row.under))) return false
  const teams = strings(filter['#h'])
  if (teams && !(row.h && teams.includes(row.h))) return false
  return true
}

/**
 * Whether the relay's `limit` may have left rows out of an answer this long: never for files named by `#d` when the
 * limit is at least one per kind and name, since each address has one first record (§6.13).
 */
function mayBeCut(filter: Record<string, unknown>, rows: number): boolean {
  const limit = typeof filter.limit === 'number' ? filter.limit : undefined
  if (limit === undefined) return false
  const ds = strings(filter['#d'])
  if (ds && limit >= ds.length * (filter.kinds as number[]).length) return false
  return rows >= limit
}

const tagOf = (event: SignedEvent, name: string) => event.tags.find((tag) => tag[0] === name && tag[1])?.[1]
const addressOf = (event: SignedEvent) => `${event.kind}:${event.pubkey}:${tagOf(event, 'd') ?? ''}`

/** The fields a change sets (§6.2: `set` tags, or the older single `field`), `member:<P>` left out as the times read leaves it. */
function fieldsOf(event: SignedEvent): string[] {
  const sets = event.tags.filter((tag) => tag[0] === 'set' && typeof tag[1] === 'string').map((tag) => tag[1]!)
  const named = sets.length ? sets : [tagOf(event, 'field')].filter((field): field is string => field !== undefined)
  return [...new Set(named)].filter((field) => !field.startsWith('member:'))
}

/** A new first record's row, as the relay answers it: its team (`h`, else `buzz-channel`) and the file it sits under. */
function rowOf(root: SignedEvent): FileTimes {
  const h = tagOf(root, 'h') ?? tagOf(root, 'buzz-channel')
  const under = tagOf(root, 'a')
  return { a: addressOf(root), created_at: root.created_at, h: h ?? null, ...(under ? { under } : {}), changes: [] }
}

/** Each change newer than the row's, in the relay's order, replaces the current change of every field it sets. */
export function fold(rows: Map<string, FileTimes>, changes: readonly SignedEvent[]): void {
  const later = (a: { id: string; created_at: number }, b: { id: string; created_at: number }) =>
    a.created_at > b.created_at || (a.created_at === b.created_at && a.id > b.id)
  const byFile = new Map<string, SignedEvent[]>()
  for (const change of changes) {
    const file = tagOf(change, 'a') ?? ''
    if (rows.has(file)) byFile.set(file, [...(byFile.get(file) ?? []), change])
  }
  for (const [file, incoming] of byFile) {
    const row = rows.get(file)!
    // Each field's current change. The quick read's margin brings back changes already held, older ones among them:
    // a field moves only to a change newer than the one it names.
    const current = new Map<string, { id: string; created_at: number }>()
    for (const held of row.changes) for (const field of held.fields) current.set(field, { id: held.id, created_at: held.created_at })
    for (const change of incoming)
      for (const field of fieldsOf(change)) {
        const held = current.get(field)
        if (!held || later(change, held)) current.set(field, { id: change.id, created_at: change.created_at })
      }
    const grouped = new Map<string, { id: string; created_at: number; fields: string[] }>()
    for (const [field, { id, created_at }] of current) {
      const entry = grouped.get(id) ?? { id, created_at, fields: [] }
      entry.fields.push(field)
      grouped.set(id, entry)
    }
    rows.set(file, { ...row, changes: [...grouped.values()] })
  }
}

function chunked<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

const changesOf = (addresses: string[], since: number) =>
  chunked(addresses, VALUES_PER_FILTER).map((values) => ({ kinds: [KIND_CHANGE], '#a': values, since }))

/**
 * Every quick question's rows brought up to date: the new first records each filter picks, then the changes of every
 * file held or found. `null` when a read fails or an answer may have been cut, for the caller to ask in full.
 */
async function catchUp(
  quick: { filter: Record<string, unknown>; held: Held }[],
  options: TimesReads,
): Promise<FileTimes[] | null> {
  const rows = new Map<string, FileTimes>()
  for (const { held } of quick) for (const row of held.rows) if (!rows.has(row.a)) rows.set(row.a, row)
  const sinceOf = (held: Held) => Math.max(0, held.at - QUICK_MARGIN_SECS)
  const since = Math.min(...quick.map(({ held }) => sinceOf(held)))
  const roots = quick.map(({ filter, held }) => {
    const { fields: _fields, limit: _limit, ...picking } = filter
    return { ...picking, since: sinceOf(held) }
  })
  const first = await options.plain([...roots, ...changesOf([...rows.keys()], since)])
  if (!first.ok || first.events.length >= RELAY_HISTORY_CAP) return null
  const found: string[] = []
  for (const event of first.events) {
    if (event.kind === KIND_CHANGE) continue
    const row = rowOf(event)
    // A plain `#a` also matches a later `a`; the times read picks a file by the one it sits under (§6.7).
    if (!rows.has(row.a) && quick.some(({ filter }) => picks(filter, row))) {
      rows.set(row.a, row)
      found.push(row.a)
    }
  }
  const changes = first.events.filter((event) => event.kind === KIND_CHANGE)
  if (found.length) {
    // A file new since then: every change it has is newer than its first record.
    const more = await options.plain(changesOf(found, since))
    if (!more.ok || more.events.length >= RELAY_HISTORY_CAP) return null
    changes.push(...more.events)
  }
  fold(rows, changes)
  return [...rows.values()]
}
