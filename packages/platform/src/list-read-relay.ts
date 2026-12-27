/**
 * An app's relay around the copy on the device: a list read is asked in one request, never paged (Ship's ISS-9), every
 * answer is heard by the copy (`onAnswer`, `onWhole`), and a reopen's reads are caught up from it (`catchUp`). Moved from
 * Ship's `src/nostr/listReadRelay.ts` (e52a0229), so Leaf and Peek read through the same one.
 *
 * A list read (SPEC §6.13, `fields: 'newest'`) naming its files by `#d`, with
 * a `limit` of at least as many files, is whole in one answer: the relay's
 * `limit` counts first records there, and each comes with its fields' current
 * changes beside it. `Relay.queryAll` pages it as any other filter instead.
 * Its batched first page cannot settle a list read, because the changes make
 * the answer longer than any page this relay has delivered yet, so each filter
 * was then asked again in a request of its own. Interop asks one such filter
 * per author and kind (`listReadFilters`), so a cold Ship open with issues read
 * by their fields made 55 relay reads where it had made 39 (18 Nov,
 * production): 17 of them were the Folder listing's list reads, asked twice.
 *
 * The rest of a `queryAll` is paged as before, in its own request: the relay
 * refuses one mixing list reads with plain filters.
 */
import { MAX_FILTERS_PER_QUERY, RELAY_PAGE_CEILING, Relay, type FetchLike, type QueryAllOptions, type RelayOptions, type SignedEvent } from '@estiva-app/protocol'
import { askClock } from './event-snapshot.js'
import { waitingOn } from './open-tally.js'

/**
 * Whether one answer holds all of this filter: a list read of one author's files by `#d`, its `limit` covering
 * every file it names. One author, as interop's `listReadOf` asks: two authors may each hold a file under one `d`.
 */
export function isWholeListRead(filter: Record<string, unknown>): boolean {
  if (filter.fields !== 'newest') return false
  if (!Array.isArray(filter.authors) || filter.authors.length !== 1) return false
  const ds = filter['#d']
  if (!Array.isArray(ds) || ds.length === 0 || ds.length > RELAY_PAGE_CEILING) return false
  if (filter.until !== undefined || filter.since !== undefined) return false
  return typeof filter.limit === 'number' && filter.limit >= new Set(ds).size
}

/**
 * A list read of files by `#d` by anyone, asked for all it holds: interop's read of every topic asks each topic so.
 * `Relay.queryAll` cannot settle one from a batched page and asks each again alone, which was a hundred requests on
 * every open of Ship's Topics as Miky (SPD-6, 4 Dec), a third of the relay's minute. A name is held by a few authors,
 * so one answer at the page ceiling holds it all: `queryAll` asks them together and pages only one that fills it.
 */
function anyoneListRead(filter: Record<string, unknown>): boolean {
  const ds = filter['#d']
  if (filter.fields !== 'newest' || filter.authors !== undefined || !Array.isArray(ds) || ds.length === 0) return false
  return ds.length <= ANYONE_FILES && filter.limit === undefined && filter.until === undefined && filter.since === undefined && !('search' in filter)
}
/** At most this many names in one such list, so the files it holds stay far below the page ceiling. */
const ANYONE_FILES = 10
/**
 * A list holding this many first records is paged to its end all the same: the relay leaves deleted files out after
 * counting `limit`, and may clamp below the ceiling, so a cut page can come back short of it. Ten names hold far fewer.
 */
const ANYONE_FULL = 100

/** The first records of `filter`'s files in an answer: what the relay's `limit` counts in a list read. */
function firstRecords(filter: Record<string, unknown>, events: SignedEvent[]): number {
  const kinds = filter.kinds as number[] | undefined
  const ds = new Set(filter['#d'] as string[])
  // Any `d` tag: the relay's `#d` matches each, and its `limit` counts every event it matched.
  return events.filter((event) => (!kinds || kinds.includes(event.kind)) && event.tags.some((tag) => tag[0] === 'd' && ds.has(tag[1] ?? ''))).length
}

/**
 * A list of files named by `#d`: one document's or one issue's fields, a few hundred bytes. Asked plainly it goes out
 * merged with the screen's other reads; caught up, each was a comparison of its own on the socket, and a topic's 83
 * documents waited 20 s for Ship's share of the allowance (SPD-6, production, 3 Dec).
 */
function filesByD(filter: Record<string, unknown>): boolean {
  return filter.fields !== undefined && Array.isArray(filter['#d'])
}

/**
 * The files the `#d` lists of one call name, together. A call naming several is a listing (interop asks a team's or a
 * topic's files in one call, a list per kind and author), and the catch-up packs its lists into one comparison: a
 * topic's listing was 706 KB asked plainly on every reopen, as Miky on 3 Dec. A call naming one file is one row's own
 * read, and the screen makes dozens of those.
 */
function filesNamed(filters: Record<string, unknown>[]): number {
  return new Set(filters.filter(filesByD).flatMap((filter) => filter['#d'] as unknown[])).size
}

/** Thrown inside a catch-up that would ask a list plainly: `caughtUpWhole` answers `null` and the caller pages it. */
const LIST_NOT_PAGED = new Error('a list is paged by its caller, not asked whole')

/** A read `queryAll` pages to its end that a catch-up can answer whole instead. */
function wholeable(filter: Record<string, unknown>): boolean {
  return filter.until === undefined && filter.since === undefined && !('search' in filter) && !filesByD(filter)
}

/** A question as `queryAll` pages it: each page asks the same filter at the page size, from a new `until` on. */
function pageOf(filter: Record<string, unknown>, size: number): string {
  const { limit: _limit, until: _until, ...question } = filter
  return `${size} ${JSON.stringify(question)}`
}

export class ListReadRelay extends Relay {
  /**
   * Hears every question as it is asked, before its answer: `DeviceCopy.noteAsked`, so a page still waiting for the
   * relay, or refused, counts in what its copy had. A list paged to its end is heard once, whole.
   */
  onAsked?: (filters: Record<string, unknown>[]) => void

  /**
   * Hears every answer to a `POST /query`, with the filters sent in it: the copy on the device keeps them (SPD-4).
   * Every read reaches the relay through here: one alone, a merged batch, and each page of a `queryAll`. `askedAt` is
   * when it was asked ({@link askClock}), for `DeviceCopy.keep`.
   */
  onAnswer?: (filters: Record<string, unknown>[], events: SignedEvent[], askedAt: number) => void

  /**
   * A reopen's catch-up from the copy on the device (SPD-6): the answer asking would have given, downloading only what
   * changed, or `null` to ask as before. `plain` is the read over HTTP, not kept: what the catch-up asks for what is
   * new and fetches by id. A search, which ranks its files besides its events, is never caught up.
   *
   * It answers a caller's own read (`query`, `queryAll`), never inside `queryWithMatches`: a merged batch and a
   * `queryAll`'s first pages are cut back per caller by the relay's runs, one per filter, which a catch-up's answer
   * (one union, in relay order) is not.
   */
  catchUp?: (filters: Record<string, unknown>[], plain: (filters: Record<string, unknown>[]) => Promise<SignedEvent[]>) => Promise<SignedEvent[] | null>

  /**
   * Every request to the relay over HTTP (a read, a merged batch, a page, a write, its NIP-11 document) is a wait on
   * the relay in the page-open timing, one per request sent, a busy answer's retry included.
   * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-page-open-timing-also-carries-where-its-wait-went-and-a-move-inside-the-app-sends-it-too.md
   */
  constructor(url: string, signer: ConstructorParameters<typeof Relay>[1], options: RelayOptions = {}) {
    const send: FetchLike = options.fetch ?? ((to, init) => (globalThis as unknown as { fetch: FetchLike }).fetch(to, init))
    super(url, signer, {
      ...options,
      fetch: (to, init) => {
        const waited = waitingOn('relay')
        return send(to, init).finally(waited)
      },
    })
  }

  override async queryWithMatches(filters: Record<string, unknown>[]): ReturnType<Relay['queryWithMatches']> {
    const askedAt = askClock()
    this.onAsked?.(filters)
    const answer = await super.queryWithMatches(filters)
    this.onAnswer?.(filters, answer.events, askedAt)
    return answer
  }

  /** One `POST /query`, neither merged nor kept: what a catch-up asks for what is new and fetches by id. */
  private async plainly(filters: Record<string, unknown>[]): Promise<SignedEvent[]> {
    return (await super.queryWithMatches(filters)).events
  }

  /**
   * The questions the `queryAll`s are paging now ({@link pageOf}), each with how many. Their pages go through `query`,
   * and their first pages are cut back by the relay's runs, so such a call is never caught up. Only those: a screen's
   * own read in the same moments is (SPD-6: while anything paged, which on a reopen is nearly always, every read went
   * plain, a team's 840 KB among them, 3 Dec). Known by their question, not by their limit alone: a screen may ask at
   * the page size too, and the sidebar's topic activity then went plain, 1 MB on every reopened project (e52a0229).
   */
  private readonly paging = new Map<string, number>()

  private isPage(filters: Record<string, unknown>[]): boolean {
    return this.paging.size > 0 && filters.every((filter) => typeof filter.limit === 'number' && this.paging.has(pageOf(filter, filter.limit)))
  }

  /** `super.queryAll`, its pages known as pages while it runs. */
  private async pagedAt(filters: Record<string, unknown>[], options?: QueryAllOptions): Promise<SignedEvent[]> {
    const size = options?.pageSize ?? RELAY_PAGE_CEILING
    const questions = filters.map((filter) => pageOf(filter, size))
    for (const question of questions) this.paging.set(question, (this.paging.get(question) ?? 0) + 1)
    try {
      return await super.queryAll(filters, options)
    } finally {
      for (const question of questions) {
        const left = (this.paging.get(question) ?? 1) - 1
        if (left) this.paging.set(question, left)
        else this.paging.delete(question)
      }
    }
  }

  override async query(filters: Record<string, unknown>[]): Promise<SignedEvent[]> {
    // One file named by `#d` is asked plainly, beside the rest caught up; several are caught up with it.
    const named = filesNamed(filters) > 1 ? [] : filters.filter(filesByD)
    const compared = filters.filter((filter) => !named.includes(filter))
    if (this.catchUp && !this.isPage(filters) && compared.length && !filters.some((filter) => 'search' in filter)) {
      const caughtUp = await this.catchUp(compared, (asking) => this.plainly(asking))
      if (caughtUp && !named.length) return caughtUp
      if (caughtUp) {
        const seen = new Set<string>()
        return [...caughtUp, ...(await super.query(named))].filter((event) => !seen.has(event.id) && !!seen.add(event.id))
      }
    }
    return super.query(filters)
  }

  /**
   * A read this tab pages to its end, caught up whole from the copy instead of asked again page by page: a list read
   * the copy holds whole (SPD-5) with one comparison, where Miky's issues are two pages, 5.8 MB (2 Dec). `null` to page
   * it, as for a read the copy cannot judge.
   */
  async caughtUpWhole(filters: Record<string, unknown>[]): Promise<SignedEvent[] | null> {
    if (!this.catchUp || !filters.length || !filters.every(wholeable)) return null
    const whole = filters.map(({ limit: _limit, ...rest }) => rest)
    // Together, in one call: the catch-up packs alike questions (one team's activity each, 31 on Miky's issues) into one
    // comparison, where one call each was a comparison each, paced on the socket (SPD-6, production, 3 Dec).
    // What it asks is paged to its end too: one request with no limit could come back cut short and be kept as whole.
    try {
      return await this.catchUp(whole, (asking) => this.pagedPlainly(asking))
    } catch (error) {
      if (error === LIST_NOT_PAGED) return null
      throw error
    }
  }

  /** `super.queryAll`, no `query` in it caught up: a whole question's plain read, page by page. */
  private async pagedPlainly(filters: Record<string, unknown>[]): Promise<SignedEvent[]> {
    // A fetch by id names every event it wants, and the catch-up asks at most a page of them at a time.
    if (filters.every((filter) => 'ids' in filter)) return this.plainly(filters)
    // A list asked again in full, its comparison refused: its caller pages it on its first records' times, since a page
    // of a list comes back short wherever it held a deleted file, and `queryAll` would end it there (SPD-6 review).
    if (filters.some((filter) => filter.fields !== undefined && !('ids' in filter))) throw LIST_NOT_PAGED
    return this.pagedAt(filters)
  }

  /**
   * A list read (`fields`) this tab read to its end through `queryAll`, every page's answer together (SPD-5). Only a
   * reader that paged to the end knows the list is whole: the relay leaves deleted files out of a page, so a page
   * short of its limit may still have more after it. `queryAll` pages until a page comes back empty, and throws
   * rather than return part of a list.
   */
  onWhole?: (filter: Record<string, unknown>, events: SignedEvent[], askedAt: number) => void

  private askedWhole(lists: Record<string, unknown>[]) {
    if (lists.length) this.onAsked?.(lists.map(({ limit: _limit, ...whole }) => whole))
  }

  /** `super.queryAll`, and each list read in it said to be whole once every page has come. */
  private async pagedToTheEnd(filters: Record<string, unknown>[], options?: QueryAllOptions): Promise<SignedEvent[]> {
    const askedAt = askClock()
    const lists = filters.filter((filter) => filter.fields === 'newest' && filter.until === undefined)
    this.askedWhole(lists)
    const events = await this.pagedAt(filters, options)
    for (const list of lists) this.onWhole?.(list, events, askedAt)
    return events
  }

  /**
   * Lists of files by anyone (`anyoneListRead`), together: caught up from the copy, which holds each whole from the
   * last time, or asked in one request at the page ceiling. One name alone is asked, never a comparison of its own.
   * A list whose first records come near the page is paged to its end on its own.
   */
  private async anyoneWhole(filters: Record<string, unknown>[], options?: QueryAllOptions): Promise<SignedEvent[]> {
    const atCeiling = (asking: Record<string, unknown>[]) => asking.map((filter) => (anyoneListRead(filter) ? { ...filter, limit: RELAY_PAGE_CEILING } : filter))
    const askedAt = askClock()
    this.askedWhole(filters)
    const caughtUp = this.catchUp && filesNamed(filters) > 1 ? await this.catchUp(filters, (asking) => this.plainly(atCeiling(asking))) : null
    const events = caughtUp ?? (await super.query(atCeiling(filters)))
    const full = filters.filter((filter) => firstRecords(filter, events) >= ANYONE_FULL)
    // The rest are whole: kept so, as `pagedToTheEnd` keeps a list it paged to its end.
    for (const filter of filters) if (!full.includes(filter)) this.onWhole?.(filter, events, askedAt)
    return full.length ? [...events, ...(await this.pagedToTheEnd(full, options))] : events
  }

  override async queryAll(filters: Record<string, unknown>[], options?: QueryAllOptions): Promise<SignedEvent[]> {
    const lists = filters.filter(isWholeListRead)
    const anyone = filters.filter(anyoneListRead)
    const paged = filters.filter((filter) => !isWholeListRead(filter) && !anyoneListRead(filter))
    const reads: Promise<SignedEvent[]>[] = []
    for (let at = 0; at < lists.length; at += MAX_FILTERS_PER_QUERY) reads.push(this.query(lists.slice(at, at + MAX_FILTERS_PER_QUERY)))
    for (let at = 0; at < anyone.length; at += MAX_FILTERS_PER_QUERY) reads.push(this.anyoneWhole(anyone.slice(at, at + MAX_FILTERS_PER_QUERY), options))
    const together = paged.filter(wholeable)
    const caughtUp = await this.caughtUpWhole(together)
    if (caughtUp) reads.push(Promise.resolve(caughtUp))
    const rest = caughtUp ? paged.filter((filter) => !wholeable(filter)) : paged
    if (rest.length) reads.push(this.pagedToTheEnd(rest, options))
    const seen = new Set<string>()
    return (await Promise.all(reads)).flat().filter((event) => !seen.has(event.id) && !!seen.add(event.id))
  }
}
