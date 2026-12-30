/**
 * A read the copy on the device already holds, brought up to date with NIP-77 (THE-6), in the order a reopen asks it
 * (THE-22).
 *
 * On a reopen an app asks the relay the questions the copy has answered before. Each one the copy holds enough of is
 * caught up instead: the copy tells the relay what it holds, the relay answers with what it lacks and what is gone
 * (a deleted message, a team the person left), and only the lacking events are fetched. The rest are asked as before.
 * The answer is the one asking would have given, and the copy holds it afterwards.
 *
 * Moved from Peek's `src/nostr/catchUpFromCopy.ts` (4fdfb448). What it keeps for a page load (which teams' rosters
 * were compared, what each read did) lives in {@link createCopyCatchUp}'s answer, one per app.
 *
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-copy-on-the-device-catches-up-with-nip-77.md
 */
import type { SignedEvent } from '@estiva-app/protocol'
import { CATCH_UP_SMALLEST_HELD, catchUp, type CatchUpResult, type TimedOutcome } from './catch-up.js'
import { askClock, matchesSnapshotFilter, type EventSnapshot, type SnapshotFilter } from './event-snapshot.js'

/** A read's answer, as an app's plain read gives it: `ok: false` with the relay's reason when refused. */
/** `askedAt` ({@link askClock}): when this was asked, for a reader that joins a read already on its way. */
export type CopyCatchUpAnswer = { ok: boolean; events: SignedEvent[]; reason?: string; askedAt?: number }
type Answer = CopyCatchUpAnswer

/** Keys only the relay can answer: the open read (SPEC §6.13), and NIP-50's search. */
export const QUERY_ONLY = ['text', 'search']

/**
 * A list read (SPEC §6.13, `fields`): the copy holds it as its last answer, `null` when it never answered it or a
 * `limit` could cut it, and the relay compares it against each file's current changes (THE-9, platform 0.14).
 */
export const isList = (filter: Record<string, unknown>) => 'fields' in filter

/**
 * A list the copy holds any of is caught up: the relay compares it against each file's current changes, so a file
 * that did not change costs nothing, where asking it sends the file and every change it carries again. A team's
 * listing asks dozens of lists of a few files each, 150 KB in full as Miky on 28 Nov (THE-19).
 */
export const LIST_SMALLEST_HELD = 1

export interface CatchUpFromCopyOptions {
  relayUrl: string
  reconcile(filter: SnapshotFilter, held: readonly { id: string; created_at: number }[]): Promise<TimedOutcome>
  /** The plain read: over the socket or HTTP, as `queryRelay` asks. Not kept in the copy. */
  ask(filters: Record<string, unknown>[]): Promise<Answer>
  /** Keep a plain read's answer in the copy, as `queryRelay` does; `askedAt` is when it was asked ({@link askClock}). */
  keep(filters: Record<string, unknown>[], events: SignedEvent[], askedAt: number): void
  /** Whether the relay speaks NIP-77; {@link CopyCatchUpSetup.speaksNip77} by default. */
  speaksNip77?(): boolean | Promise<boolean>
  smallestHeld?: number
  /**
   * When a question last had a whole answer, in seconds, if this is the first time this page load asks it: it is then
   * asked only for what is newer, and compared in full afterwards through `later` (THE-22).
   */
  quickSince?(filter: Record<string, unknown>): number | undefined
  /** The questions answered quickly, to compare in full in the background. */
  later?(filters: Record<string, unknown>[]): void
  /** Whose reads these are: a question holding a team's events is asked quickly only while its roster names them. */
  member?: string
}

/*
  A reopen asks first what is new, and compares in full after (THE-22): about 40 comparisons of different shapes, one
  frame each, kept the relay busy for two rounds of the allowance. The relay refuses any event more than 900 s from its
  clock, and one in a team more than 960 s in the past, so "newer than the last whole answer, less this" misses no new
  event; the margin also covers this device's clock being off by minutes. What it cannot see is what went away: a
  deleted event, which the comparison after drops, and a team the person left, whose rosters are always compared first.
  why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-reopen-asks-what-is-new-first-and-compares-in-full-after.md
*/
export const QUICK_MARGIN_SECS = 1_800
/** Who is in which team: always compared in full, so a person removed from a team stops seeing it at once. */
export const MEMBERSHIP_KINDS = new Set([9000, 9001, 9007, 9021, 9022, 13534, 30890, 39000, 39001, 39002])
/** The most events the relay answers a filter with no `limit`: an answer this long may be cut. */
const RELAY_HISTORY_CAP = 500

/*
  A relay leaves out what a person may no longer read: a quick ask for a team they were removed from answers nothing
  new, and the copy would go on showing what it holds. So before a question holding a team's events is answered quickly,
  that team's roster is compared in full, once a page load, and the question is asked quickly only while the roster
  still names the person. Every other question waits for its comparison, as before.
*/
const KIND_ROSTER = 39002
const KIND_TEAM = 39000
/** What a team lists: names its team by `d`, never by `h`. */
const KIND_LISTING = 30890

/**
 * What the relay refused is not asked again sooner than this: it counts a person's allowance over 5 s, and a reopen's
 * thirty reads would each ask the rosters again, spending more of what just ran out.
 */
export const ROSTERS_AGAIN_MS = 5_000

/** What one app's catch-ups keep for its page load. */
interface Session {
  /** Each team's roster compared this page load, by relay, person and team: whether it still names them, `undefined` when it could not be read. */
  rosterChecks: Map<string, Promise<boolean | undefined>>
  /** When a roster that could not be read is asked again. */
  rosterAgainAt: Map<string, number>
  /** The ids held of each team when a person's lost teams were first looked for. */
  heldAtFirst: Map<string, Map<string, string[]>>
  records: CatchUpRecord[]
  speaks(relayUrl: string): boolean | Promise<boolean>
}

/** The teams whose roster names the person: one that could not be read counts as not naming them. */
async function stillMember(
  session: Session,
  copy: EventSnapshot,
  teams: string[],
  member: string,
  options: CatchUpFromCopyOptions,
): Promise<Set<string>> {
  const named = await rostersNaming(session, copy, teams, member, options)
  return new Set(teams.filter((team) => named.get(team)))
}

/** Whether each team's roster names the person, compared once a page load; `undefined` for one that could not be read. */
async function rostersNaming(
  session: Session,
  copy: EventSnapshot,
  teams: string[],
  member: string,
  options: CatchUpFromCopyOptions,
): Promise<Map<string, boolean | undefined>> {
  const { rosterChecks } = session
  const keyOf = (team: string) => `${options.relayUrl} ${member} ${team}`
  const unchecked = teams.filter((team) => !rosterChecks.has(keyOf(team)) || (session.rosterAgainAt.get(keyOf(team)) ?? Infinity) <= Date.now())
  if (unchecked.length) {
    const rosters = [{ kinds: [KIND_ROSTER], '#d': unchecked }]
    const compared = (async () => {
      let answer = await catchUpInFull(session, copy, rosters, options)
      if (!answer) {
        answer = await askAndKeep(options, rosters)
      }
      return answer
    })()
    for (const team of unchecked) {
      const key = keyOf(team)
      const check = compared.then(
        (answer) => (answer.ok ? !!newestOf(answer.events, KIND_ROSTER, team)?.tags.some((tag) => tag[0] === 'p' && tag[1] === member) : undefined),
        () => undefined,
      )
      rosterChecks.set(key, check)
      session.rosterAgainAt.delete(key)
      // Refused, or not reached: a question after the relay's window asks again.
      void check.then((named) => {
        if (named === undefined) session.rosterAgainAt.set(key, Date.now() + ROSTERS_AGAIN_MS)
      })
    }
  }
  return new Map(await Promise.all(teams.map(async (team) => [team, await rosterChecks.get(keyOf(team))!] as const)))
}

/** The newest event of `kind` that is `team`'s own (`d`). */
const newestOf = (events: SignedEvent[], kind: number, team: string): SignedEvent | undefined =>
  events.filter((event) => event.kind === kind && event.tags.some((tag) => tag[0] === 'd' && tag[1] === team)).sort(byRelayOrder)[0]

/** Events named in one comparison: as many ids as one filter fetches. */
const IDS_COMPARED = 500

/**
 * What the copy holds of a team the person is out of, compared with the relay by its events' ids, whatever question
 * brought each (LEAFO-7). A comparison of a question drops only what that question covers, and nobody asks a lost
 * team's page again: its text stayed on the device, and its old link drew it before the relay had answered.
 *
 * The relay decides what goes: it returns what the person may still read, such as a page they were named on. A team
 * open to the whole company is not compared, since leaving one takes nothing away.
 */
async function dropLostTeams(session: Session, copy: EventSnapshot, options: CatchUpFromCopyOptions, out: (teams: string[]) => void): Promise<LostTeams> {
  await copy.ready
  const byTeam = heldByTeam(copy.held({}) ?? [])
  if (!options.member) return { lost: [], again: false }
  // What the first try found: a question of the reopen may drop a team's events before a refused try is made again.
  const person = `${options.relayUrl} ${options.member}`
  const first = session.heldAtFirst.get(person) ?? new Map([...byTeam].map(([team, events]) => [team, events.map(({ id }) => id)]))
  session.heldAtFirst.set(person, first)
  const all = [...new Set([...first.keys(), ...byTeam.keys()])]
  if (!all.length) return { lost: [], again: false }
  const full: CatchUpFromCopyOptions = { ...options, quickSince: undefined, later: undefined }
  const named = await rostersNaming(session, copy, all, options.member, full)
  let again = [...named.values()].includes(undefined)
  const unnamed = all.filter((team) => named.get(team) === false)
  if (!unnamed.length) return { lost: [], again }
  const about = [{ kinds: [KIND_TEAM], '#d': unnamed }]
  const teams = (await catchUpInFull(session, copy, about, full)) ?? (await askAndKeep(full, about))
  if (!teams.ok) return { lost: [], again: true }
  const closed = unnamed.filter((team) => !newestOf(teams.events, KIND_TEAM, team)?.tags.some((tag) => tag[0] === 'public'))
  if (closed.length) out(closed)
  const held = [...new Map(closed.flatMap((team) => byTeam.get(team) ?? []).map((event) => [event.id, event])).values()]
  for (let i = 0; i < held.length; i += IDS_COMPARED) {
    const compared = held.slice(i, i + IDS_COMPARED).map(({ id, created_at }) => ({ id, created_at }))
    const compare = () => options.reconcile({ ids: compared.map(({ id }) => id) }, compared)
    let outcome = await compare()
    if (!outcome.ok && /quota exceeded/.test(outcome.message)) outcome = await compare()
    if (outcome.ok) copy.forget(outcome.have)
    else again = true
  }
  const left = new Set((copy.held({}) ?? []).map(({ id }) => id))
  const lost = closed.filter((team) => first.get(team)?.some((id) => !left.has(id)))
  // Each is named once.
  for (const team of lost) first.delete(team)
  return { lost, again }
}

/**
 * The events held of each team: those that name it (`h`), and with them what names no team of its own: the team's
 * listing (`d`), and an event about one of them (a reaction, by `e` or `a`).
 */
function heldByTeam(events: SignedEvent[]): Map<string, SignedEvent[]> {
  const byTeam = new Map<string, SignedEvent[]>()
  const teamsAt = new Map<string, string[]>()
  const teamless: SignedEvent[] = []
  for (const event of events) {
    const teams = teamsOf({}, [event])
    if (!teams.length) teamless.push(event)
    for (const team of teams) {
      if (!byTeam.has(team)) byTeam.set(team, [])
      byTeam.get(team)!.push(event)
    }
    teamsAt.set(event.id, teams)
    teamsAt.set(`${event.kind}:${event.pubkey}:${event.tags.find((tag) => tag[0] === 'd')?.[1] ?? ''}`, teams)
  }
  for (const event of teamless) {
    const about = event.tags.flatMap(([name, value]) => {
      if (name === 'e' || name === 'a') return teamsAt.get(value) ?? []
      return name === 'd' && event.kind === KIND_LISTING ? [value] : []
    })
    for (const team of new Set(about)) byTeam.get(team)?.push(event)
  }
  return byTeam
}

/** The teams a question's answer belongs to: those it names, and those of the events the copy holds for it. */
function teamsOf(filter: Record<string, unknown>, held: SignedEvent[]): string[] {
  const teams = new Set<string>(Array.isArray(filter['#h']) ? (filter['#h'] as string[]) : [])
  for (const event of held) for (const tag of event.tags) if (tag[0] === 'h' && tag[1]) teams.add(tag[1])
  return [...teams]
}

export function quickable(filter: Record<string, unknown>): boolean {
  if (QUERY_ONLY.some((key) => key in filter) || isList(filter) || 'ids' in filter) return false
  const kinds = filter.kinds
  if (!Array.isArray(kinds) || kinds.length === 0 || kinds.some((kind) => MEMBERSHIP_KINDS.has(kind as number))) return false
  // The relay's floor covers events in a team; another event counts only as its author's newest version (record).
  return Array.isArray(filter['#h']) || kinds.every((kind) => replaceableByAuthor(kind as number))
}

/** A kind only its author can replace, where the newest version is what counts (NIP-01: 0, 3, 10000–19999, 30000–39999). */
const replaceableByAuthor = (kind: number) => kind === 0 || kind === 3 || (kind >= 10_000 && kind < 20_000) || (kind >= 30_000 && kind < 40_000)

/** One read through {@link catchUpFromCopy}, for `window.__catchUps()`: what it caught up, and what it asked plainly. */
export interface CatchUpRecord {
  at: number
  /** Filters caught up, or asked plainly inside the catch-up (too small a window, a relay without NIP-77). */
  reconciled: number
  asked: number
  fetched: number
  dropped: number
  /** Filters asked plainly beside it, each with how many events the copy held for it (`-1`: one the copy cannot judge). */
  plain: { kinds: unknown; keys: string; held: number }[]
}

/** Every read caught up from the copy on this page, totalled, and the last 40. */
export interface CatchUpTally {
  reads: number
  reconciled: number
  asked: number
  fetched: number
  dropped: number
  plain: number
  recent: CatchUpRecord[]
}

export interface CopyCatchUpSetup {
  /**
   * Whether the relay at `relayUrl` speaks NIP-77, when a read does not say: the app's own relay's NIP-11
   * (`relaySpeaksNip77` of it, from this package), and false for any other relay, which is asked plainly.
   */
  speaksNip77(relayUrl: string): boolean | Promise<boolean>
}

/** What {@link CopyCatchUp.dropLostTeams} did. */
export interface LostTeams {
  /** The teams something left the copy for, whatever else the relay refused. */
  lost: string[]
  /** The relay could not say for every team: ask again later. */
  again: boolean
}

/** One app's catch-ups from its copy: one per page load, holding the rosters it compared and what each read did. */
export interface CopyCatchUp {
  /**
   * `null` when the copy holds none of these questions well enough to catch up, and the caller asks as before.
   * Otherwise the answer to all of `filters`: caught up where the copy holds enough, asked where it does not.
   */
  catchUpFromCopy(copy: EventSnapshot, filters: Record<string, unknown>[], options: CatchUpFromCopyOptions): Promise<Answer | null>
  /**
   * Drops what the copy holds of a team the person is out of, when the relay no longer returns it. `out` is told those
   * teams first, before the relay has said what of theirs the person may still read.
   */
  dropLostTeams(copy: EventSnapshot, options: CatchUpFromCopyOptions, out?: (teams: string[]) => void): Promise<LostTeams>
  /** Every read caught up on this page, for a probe (Peek's `window.__catchUps()`). */
  catchUps(): CatchUpTally
}

export function createCopyCatchUp(setup: CopyCatchUpSetup): CopyCatchUp {
  const session: Session = { rosterChecks: new Map(), rosterAgainAt: new Map(), heldAtFirst: new Map(), records: [], speaks: setup.speaksNip77 }
  return {
    catchUpFromCopy: (copy, filters, options) => catchUpFromCopy(session, copy, filters, options),
    dropLostTeams: (copy, options, out = () => {}) => dropLostTeams(session, copy, options, out),
    catchUps() {
      const { records } = session
      const total = { reads: records.length, reconciled: 0, asked: 0, fetched: 0, dropped: 0, plain: 0 }
      for (const r of records) {
        total.reconciled += r.reconciled
        total.asked += r.asked
        total.fetched += r.fetched
        total.dropped += r.dropped
        total.plain += r.plain.length
      }
      return { ...total, recent: records.slice(-40) }
    },
  }
}

/** A plain read inside a catch-up that the relay refused: its answer is the catch-up's. */
class AskFailed extends Error {
  readonly answer: Answer
  constructor(answer: Answer) {
    super(answer.reason ?? 'read failed')
    this.answer = answer
  }
}

const JUDGED = new Set(['ids', 'kinds', 'authors', 'since', 'until'])

function withoutLimit(filter: Record<string, unknown>): SnapshotFilter {
  const { limit: _limit, ...rest } = filter
  return rest as SnapshotFilter
}

/**
 * What the copy holds for `filter`, the same as `copy.held(withoutLimit(filter))`, looked up by its one-letter tag
 * alone when it has one. The copy builds a set of every held event of each list a filter names before it picks the
 * smallest, and a reopen judges about 500 filters, each naming a kind with thousands held: half a second of the
 * main thread, which delayed the Desk's later reads (THE-6 /land).
 */
function heldFor(copy: EventSnapshot, filter: Record<string, unknown>): SignedEvent[] | null {
  const whole = withoutLimit(filter)
  const keys = Object.keys(whole)
  const tag = keys.find((key) => key.startsWith('#') && key.length === 2)
  // Only what the copy can judge: one-letter tags and these (`answerable` in platform's event snapshot).
  const judgeable = keys.every((key) => JUDGED.has(key) || (key.startsWith('#') && key.length === 2))
  if (!tag || !judgeable) return copy.held(whole)
  const byTag = copy.held({ [tag]: (whole as Record<string, unknown>)[tag] } as SnapshotFilter)
  return byTag && byTag.filter((event) => matchesSnapshotFilter(whole, event))
}

/** A list and what the copy held for it when it was judged. */
type Member = { filter: Record<string, unknown>; held: SignedEvent[] }

const FILES_LIST_KEYS = new Set(['fields', 'kinds', 'authors', '#d', 'limit'])

/**
 * A list of named files (`kinds`, maybe `authors`, `#d`) whose `limit` cannot cut it, as the copy judged it: its answer
 * is each named file's first record and the current change of each of its fields (SPEC §6.13), so lists of other
 * files, kinds or authors answer apart even when asked as one.
 */
function listOfFiles(filter: Record<string, unknown>): boolean {
  return (
    filter.fields === 'newest' &&
    Array.isArray(filter.kinds) &&
    Array.isArray(filter['#d']) &&
    Object.keys(filter).every((key) => FILES_LIST_KEYS.has(key))
  )
}

/**
 * Events by the file they belong to (`kind:d`, with the file's author): a file by its own kind, author and `d`, and a
 * change by the one `a` it carries, the file it changes (SPEC §6.2; `A` on a move only indexes the new parent). Indexed
 * once, so each list looks up its few files instead of scanning every event (code review).
 */
function byFile(events: SignedEvent[]): Map<string, { pubkey: string; event: SignedEvent }[]> {
  const index = new Map<string, { pubkey: string; event: SignedEvent }[]>()
  for (const event of events) {
    let kind = event.kind
    let pubkey = event.pubkey
    let d: string | undefined
    if (event.kind >= 30_000 && event.kind < 40_000) d = event.tags.find((tag) => tag[0] === 'd')?.[1]
    else {
      const target = event.tags.find((tag) => tag[0] === 'a')?.[1]
      if (!target) continue
      const [k, p, ...rest] = target.split(':')
      kind = Number(k)
      pubkey = p
      d = rest.join(':')
    }
    if (d === undefined) continue
    const key = `${kind}:${d}`
    const list = index.get(key) ?? []
    list.push({ pubkey, event })
    index.set(key, list)
  }
  return index
}

/** A list's own events, from {@link byFile}: those of each file it names, by its kinds and authors. */
function ownedBy(filter: Record<string, unknown>, index: ReturnType<typeof byFile>): SignedEvent[] {
  const authors = Array.isArray(filter.authors) ? new Set(filter.authors as string[]) : null
  const out: SignedEvent[] = []
  for (const kind of filter.kinds as number[])
    for (const d of filter['#d'] as string[])
      for (const { pubkey, event } of index.get(`${kind}:${d}`) ?? []) if (!authors || authors.has(pubkey)) out.push(event)
  return out
}

/** A plain read, its answer kept in the copy. */
async function askAndKeep(options: CatchUpFromCopyOptions, filters: Record<string, unknown>[]): Promise<Answer> {
  const askedAt = askClock()
  const answer = await options.ask(filters)
  if (answer.ok) options.keep(filters, answer.events, answer.askedAt ?? askedAt)
  return answer
}

/** Fetches by id as the platform's catch-up does: 500 ids a filter, 10 filters a read. */
async function fetchByIds(ask: CatchUpFromCopyOptions['ask'], ids: string[]): Promise<SignedEvent[]> {
  const filters: Record<string, unknown>[] = []
  for (let i = 0; i < ids.length; i += 500) filters.push({ ids: ids.slice(i, i + 500) })
  const reads: Promise<SignedEvent[]>[] = []
  for (let i = 0; i < filters.length; i += 10)
    reads.push(
      ask(filters.slice(i, i + 10)).then((answer) => {
        if (!answer.ok) throw new AskFailed(answer)
        return answer.events
      }),
    )
  const wanted = new Set(ids)
  return (await Promise.all(reads)).flat().filter((event) => wanted.has(event.id))
}

/**
 * Lists of named files caught up as one question: their kinds, authors and files together, against everything the
 * copy held for any of them. The relay answers with what the union lacks and what left it; each list then takes what
 * is its own and is settled in the copy as its own catch-up would have left it. A file named by two lists, or a change
 * one list held and another did not, is each list's from the union. One the relay would not compare is asked as put.
 */
async function catchUpTogether(
  copy: EventSnapshot,
  group: Member[],
  options: CatchUpFromCopyOptions,
  tally: (result: CatchUpResult) => void,
): Promise<Answer> {
  await copy.ready
  const members = group.map(({ filter }) => filter)
  const all = (key: string) => [...new Set(members.flatMap((member) => member[key] as (string | number)[]))].sort()
  const union = {
    fields: 'newest',
    kinds: all('kinds'),
    ...('authors' in members[0] ? { authors: all('authors') } : {}),
    '#d': all('#d'),
  } as SnapshotFilter
  const held = new Map<string, SignedEvent>()
  for (const member of group) for (const event of member.held) held.set(event.id, event)
  const askedAt = askClock()
  const compare = () =>
    options.reconcile(
      union,
      [...held.values()].map(({ id, created_at }) => ({ id, created_at })),
    )
  let outcome = await compare()
  // Refused for the person's quota: compared once more, after the pause the socket reader waits out before sending, as
  // the platform's catch-up does (THE-15). Asking every list in full is the read the relay just said to hold back.
  if (!outcome.ok && /quota exceeded/.test(outcome.message)) outcome = await compare()
  if (!outcome.ok) {
    const answer = await askAndKeep(options, members)
    tally({ events: [], reconciled: 0, asked: members.length, fetched: 0, dropped: 0 })
    return answer
  }
  const fetched = outcome.need.length ? await fetchByIds(options.ask, outcome.need) : []
  const gone = new Set(outcome.have)
  const current = [...[...held.values()].filter((event) => !gone.has(event.id)), ...fetched]
  const events = new Map<string, SignedEvent>()
  const index = byFile(current)
  for (const { filter, held: before } of group) {
    const had = new Set(before.map((event) => event.id))
    const ours = ownedBy(filter, index)
    for (const event of ours) events.set(event.id, event)
    copy.caughtUp(
      filter as SnapshotFilter,
      withoutLimit(filter),
      ours.filter((event) => !had.has(event.id)),
      before.filter((event) => gone.has(event.id)).map((event) => event.id),
      before,
      outcome.askedAt ?? askedAt,
    )
  }
  tally({ events: [], reconciled: members.length, asked: 0, fetched: fetched.length, dropped: gone.size })
  return { ok: true, events: [...events.values()] }
}

async function catchUpFromCopy(
  session: Session,
  copy: EventSnapshot,
  filters: Record<string, unknown>[],
  options: CatchUpFromCopyOptions,
): Promise<Answer | null> {
  if (!options.quickSince) return catchUpInFull(session, copy, filters, options)
  const full: CatchUpFromCopyOptions = { ...options, quickSince: undefined, later: undefined }
  const quick: { filter: Record<string, unknown>; asking: Record<string, unknown> }[] = []
  const rest: Record<string, unknown>[] = []
  const candidates: { filter: Record<string, unknown>; at: number; teams: string[] }[] = []
  for (const filter of filters) {
    // Only a question this copy answered before: a copy emptied or rebuilt since holds none of what came before.
    const held = quickable(filter) && copy.answer([filter as SnapshotFilter]) !== null ? heldFor(copy, filter) : null
    /*
      And only one it answered with something. An empty answer names no team, so no roster is compared for it, and what
      it lacked may be old: an issue in a team the person joined while away, older than the margin (SPD-6 kickoff). Asked
      whole, such a question costs what it answers.
    */
    const at = held?.length && options.member ? options.quickSince(filter) : undefined
    if (at === undefined) rest.push(filter)
    else candidates.push({ filter, at, teams: teamsOf(filter, held!) })
  }
  const teams = [...new Set(candidates.flatMap((item) => item.teams))]
  const members = teams.length ? await stillMember(session, copy, teams, options.member!, full) : new Set<string>()
  for (const { filter, at, teams: its } of candidates) {
    if (!its.every((team) => members.has(team))) rest.push(filter)
    else quick.push({ filter, asking: { ...filter, since: Math.max(typeof filter.since === 'number' ? filter.since : 0, at - QUICK_MARGIN_SECS) } })
  }
  if (quick.length === 0) return catchUpInFull(session, copy, filters, full)
  const answer = await options.ask(quick.map((item) => item.asking))
  if (!answer.ok) return catchUpInFull(session, copy, filters, full)
  const out: SignedEvent[] = []
  const answered: Record<string, unknown>[] = []
  for (const { filter, asking } of quick) {
    const fetched = answer.events.filter((event) => matchesSnapshotFilter(asking as SnapshotFilter, event))
    // As long as the answer may be (its `limit`, or the relay's whole history window): more may have arrived than it
    // sent, and what it left out would be a hole between the copy and the newest, so it is compared now.
    if (fetched.length >= (typeof filter.limit === 'number' ? filter.limit : RELAY_HISTORY_CAP)) {
      rest.push(filter)
      continue
    }
    // Taken in as a catch-up of the whole question would be, but for what went away, which the comparison after finds.
    copy.caughtUp(filter as SnapshotFilter, withoutLimit(filter), fetched, [], [], askClock())
    const held = (heldFor(copy, filter) ?? []).sort(byRelayOrder)
    out.push(...(typeof filter.limit === 'number' ? held.slice(0, filter.limit) : held))
    answered.push(filter)
  }
  if (answered.length) options.later?.(answered)
  if (rest.length) {
    let others = await catchUpInFull(session, copy, rest, full)
    if (!others) {
      others = await askAndKeep(options, rest)
    }
    if (!others.ok) return others
    out.push(...others.events)
  }
  const seen = new Set<string>()
  return { ok: true, events: out.filter((event) => !seen.has(event.id) && (seen.add(event.id), true)).sort(byRelayOrder) }
}

async function catchUpInFull(session: Session, copy: EventSnapshot, filters: Record<string, unknown>[], options: CatchUpFromCopyOptions): Promise<Answer | null> {
  const smallest = options.smallestHeld ?? CATCH_UP_SMALLEST_HELD
  const singles: SnapshotFilter[] = []
  const plain: Record<string, unknown>[] = []
  const plainHeld: number[] = []
  /*
    A read loaded ahead asks one file's comments, or one team's messages, per filter: a few events each, far below
    what a catch-up is worth alone, and hundreds together. Filters alike but for one tag's values, each holding less
    than its window, are caught up as one: their union, with no window, is what each asks for.
  */
  const packs = new Map<string, { base: Record<string, unknown>; tag: string; members: Record<string, unknown>[]; held: number }>()
  const loose: { filter: Record<string, unknown>; held: number }[] = []
  /*
    Lists of files named by `#d`, whatever their kinds and authors: caught up as one question (THE-22). Opening the
    Desk from the copy asked 69 lists of one file each in one read, which went out as 27 catch-ups, one per kind and
    author, paced in waves the relay's allowance spreads 6 s apart.
  */
  const together = new Map<string, Member[]>()
  for (const filter of filters) {
    // The open read and a search answer what no set of events says. A list read is held as its last answer.
    const judged = QUERY_ONLY.some((key) => key in filter)
      ? null
      : isList(filter)
        ? copy.held(filter as SnapshotFilter)
        : heldFor(copy, filter)
    if (!judged) {
      plain.push(filter)
      plainHeld.push(-1)
      continue
    }
    if (listOfFiles(filter) && judged.length >= LIST_SMALLEST_HELD) {
      const key = 'authors' in filter ? 'by authors' : 'by anyone'
      const group = together.get(key) ?? []
      group.push({ filter, held: judged })
      together.set(key, group)
      continue
    }
    const tags = Object.keys(filter).filter((key) => key.startsWith('#'))
    const limit = typeof filter.limit === 'number' ? filter.limit : Infinity
    // A list is packed only with lists of its shape, one per few files (`#d`): the copy holds their union from the
    // lists it answered (platform 0.15.1), and a team's listing asks one list per file it shows (THE-19).
    if (tags.length === 1 && (isList(filter) ? tags[0] === '#d' : judged.length < limit)) {
      const [tag] = tags
      const { [tag]: _values, limit: _limit, ...base } = filter
      const entries = Object.entries(base).map(([name, value]): [string, unknown] => [name, Array.isArray(value) ? [...value].sort() : value])
      const key = `${tag} ${JSON.stringify(entries.sort(([a], [b]) => (a < b ? -1 : 1)))}`
      const pack = packs.get(key) ?? { base, tag, members: [], held: 0 }
      pack.members.push(filter)
      pack.held += judged.length
      packs.set(key, pack)
    } else loose.push({ filter, held: judged.length })
  }
  const packed: { filter: SnapshotFilter; members: Record<string, unknown>[] }[] = []
  const packedLists: { filter: SnapshotFilter; members: Record<string, unknown>[] }[] = []
  for (const pack of packs.values()) {
    const list = isList(pack.base)
    if (pack.members.length === 1) {
      loose.push({ filter: pack.members[0], held: pack.held })
      continue
    }
    const values = [...new Set(pack.members.flatMap((member) => member[pack.tag] as unknown[]))]
    // At most what the members ask together: one file that grew by thousands while away is asked by its window,
    // not fetched whole through the union. A list's members each ask at least their files, so the union is whole.
    const limits = pack.members.map((member) => member.limit)
    const limit = limits.every((each) => typeof each === 'number') ? (limits as number[]).reduce((a, b) => a + b, 0) : undefined
    const filter = { ...pack.base, [pack.tag]: values, ...(limit !== undefined ? { limit } : {}) } as SnapshotFilter
    // A list's union is judged as the copy holds it: what the lists it answered hold for these files.
    const held = list ? (copy.held(filter)?.length ?? 0) : pack.held
    /*
      Worth one comparison when the copy holds enough of it, or when it stands for many questions however little they
      hold: asked plainly they are as many filters, which the relay answers one by one. The Desk's topic activity asks
      each listed file for its newest comment, 407 filters on Miky's Desk, 372 of them empty, and the relay took 1.5 s
      over them on every reopen (THE-22).
    */
    const worth = list ? held >= LIST_SMALLEST_HELD : held >= smallest || pack.members.length >= smallest
    // Not enough to catch up together: each as it was put, a list by what the copy holds for it alone.
    if (!worth) for (const member of pack.members) loose.push({ filter: member, held: list ? (copy.held(member as SnapshotFilter)?.length ?? 0) : 0 })
    else (list ? packedLists : packed).push({ filter, members: pack.members })
  }
  const togetherGroups: Member[][] = []
  for (const group of together.values()) {
    if (group.length === 1) loose.push({ filter: group[0].filter, held: group[0].held.length })
    else togetherGroups.push(group)
  }
  for (const { filter, held } of loose) {
    if (held >= (isList(filter) ? LIST_SMALLEST_HELD : smallest)) singles.push(filter as SnapshotFilter)
    else {
      plain.push(filter)
      plainHeld.push(held)
    }
  }
  if (singles.length === 0 && packed.length === 0 && packedLists.length === 0 && togetherGroups.length === 0) return null
  // A relay without NIP-77 is asked as before, each question as it was put.
  const speaks = await Promise.resolve()
    .then(() => (options.speaksNip77 ? options.speaksNip77() : session.speaks(options.relayUrl)))
    .catch(() => false)
  if (!speaks) return null
  const record: CatchUpRecord = {
    at: Date.now(),
    reconciled: 0,
    asked: 0,
    fetched: 0,
    dropped: 0,
    plain: plain.map((filter, i) => ({
      kinds: filter.kinds,
      keys: Object.keys(filter).filter((key) => key !== 'kinds').join(','),
      held: plainHeld[i],
    })),
  }
  const { records } = session
  records.push(record)
  // About one reopen's reads: enough to read what a reopen did, little to keep for a tab left open all day.
  if (records.length > 200) records.splice(0, records.length - 200)

  const asked = plain.length
    ? askAndKeep(options, plain)
    : Promise.resolve<Answer>({ ok: true, events: [] })
  const relay = {
    speaksNip77: () => true,
    reconcile: options.reconcile,
    query: async (asking: SnapshotFilter[], joined?: (askedAt: number) => void) => {
      const answer = await options.ask(asking)
      if (!answer.ok) throw new AskFailed(answer)
      if (answer.askedAt !== undefined) joined?.(answer.askedAt)
      return answer.events
    },
  }
  const tally = (result: CatchUpResult) => {
    record.reconciled += result.reconciled
    record.asked += result.asked
    record.fetched += result.fetched
    record.dropped += result.dropped
  }
  const failedAs = (error: unknown): Answer => {
    if (error instanceof AskFailed) return error.answer
    throw error
  }
  const caught: Promise<Answer> = singles.length
    ? // Each was judged above, a list by its own floor: the package's own floor would ask small lists plainly again.
      catchUp(copy, singles, relay, { smallestHeld: LIST_SMALLEST_HELD }).then(
        (result) => (tally(result), { ok: true, events: result.events }),
        failedAs,
      )
    : Promise.resolve({ ok: true, events: [] })
  const members = packed.flatMap((pack) => pack.members)
  const caughtPacks: Promise<Answer> = packed.length
    ? // Each pack was judged worth it above, a pack of many empty questions too: the package's floor would ask it plainly.
      catchUp(
        copy,
        packed.map((pack) => pack.filter),
        relay,
        { smallestHeld: 0 },
      ).then(async (result): Promise<Answer> => {
        tally(result)
        // A pack the relay would not compare was asked whole, and a whole answer may be cut where its members were
        // not: they are asked as they were put instead.
        if (result.asked > 0) {
          const answer = await askAndKeep(options, members)
          return answer
        }
        // Each member's answer is its window of what the copy now holds for the pack.
        const out: SignedEvent[] = []
        for (const member of members) {
          const held = (heldFor(copy, member) ?? []).sort(byRelayOrder)
          out.push(...(typeof member.limit === 'number' ? held.slice(0, member.limit) : held))
        }
        return { ok: true, events: out }
      }, failedAs)
    : Promise.resolve({ ok: true, events: [] })
  // A packed list's answer is the union's, which is each member's answer together: a list's `limit` cannot cut it.
  // One the relay would not compare was asked whole by the union, so the copy holds it whole either way.
  const caughtLists: Promise<Answer> = packedLists.length
    ? catchUp(
        copy,
        packedLists.map((pack) => pack.filter),
        relay,
        { smallestHeld: LIST_SMALLEST_HELD },
      ).then((result) => (tally(result), { ok: true, events: result.events }), failedAs)
    : Promise.resolve({ ok: true, events: [] })
  const caughtTogether = togetherGroups.map((group) => catchUpTogether(copy, group, options, tally).catch(failedAs))
  const answers = await Promise.all([asked, caught, caughtPacks, caughtLists, ...caughtTogether])
  const failed = answers.find((answer) => !answer.ok)
  if (failed) return failed
  const seen = new Set<string>()
  const events: SignedEvent[] = []
  for (const event of answers.flatMap((answer) => answer.events)) {
    if (seen.has(event.id)) continue
    seen.add(event.id)
    events.push(event)
  }
  return { ok: true, events: events.sort(byRelayOrder) }
}

/** Newest first, then by id: the order a relay answers in. */
export function byRelayOrder(a: SignedEvent, b: SignedEvent): number {
  return b.created_at - a.created_at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
}

/**
 * What the copy says for these filters, or `null` when it cannot say for one of them. Moved from Peek's
 * `src/nostr/deviceCopy.ts` (SPD-3).
 *
 * A list read (SPEC §6.13, `fields`) is answered by its last answer, as a catch-up that finds nothing changed answers
 * it ({@link catchUp}): which files it lists is the relay's call, and the copy draws the relay's last call until the
 * relay is asked again. The snapshot's own `answer` refuses list reads, so without this a reopen's Folder listing,
 * whose files are list reads, waited for the relay, and every team with it (THE-13: Open work's icons at 5 s, not 2).
 *
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-file-list-catches-up-with-nip-77-too.md
 */
export function answerFromCopy(
  snapshot: Pick<EventSnapshot, 'answer' | 'held'>,
  filters: readonly Record<string, unknown>[],
): SignedEvent[] | null {
  const lists = filters.filter(isList)
  if (lists.length === 0) return snapshot.answer(filters as SnapshotFilter[])
  const rest = filters.filter((filter) => !isList(filter))
  const answered = rest.length ? snapshot.answer(rest as SnapshotFilter[]) : []
  if (!answered) return null
  const events = new Map(answered.map((event) => [event.id, event]))
  for (const list of lists) {
    // An open read or a search says what no held event does.
    if (QUERY_ONLY.some((key) => key in list)) return null
    const held = snapshot.held(list as SnapshotFilter)
    if (!held) return null
    for (const event of held) events.set(event.id, event)
  }
  return [...events.values()].sort(byRelayOrder)
}
