/**
 * A reopen catches up with the relay from the copy on the device instead of reading everything again: the reads an
 * app's relay ({@link ListReadRelay.catchUp}) hands over, brought up to date by {@link createCopyCatchUp}. Moved from
 * Ship's `src/api/catchUp.ts` (SPD-6) for Leaf and Peek (e52a0229); what is the app's own (its socket reader and
 * pacing, how long after a quick answer the full comparison runs, what a screen does when that comparison changed
 * something) is passed in.
 *
 * Who is in which team is compared in full first, so a team the person left drops at once; every other question is
 * asked only for what is newer than its last whole answer; and the full comparison runs after, in the background,
 * which drops what was deleted while the app was closed. A first open, an open after a sign-out, and a relay that does
 * not speak NIP-77 or refuses read as before.
 *
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-copy-on-the-device-catches-up-with-nip-77.md
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-reopen-asks-what-is-new-first-and-compares-in-full-after.md
 */
import type { SignedEvent } from '@estiva-app/protocol'
import type { TimedOutcome } from './catch-up.js'
import type { CaughtUpAt } from './caught-up-at.js'
import { isList, MEMBERSHIP_KINDS, quickable, ROSTERS_AGAIN_MS, type CatchUpFromCopyOptions, type CopyCatchUp, type CopyCatchUpAnswer } from './copy-catch-up.js'
import { askClock, type EventSnapshot, type SnapshotFilter } from './event-snapshot.js'
import type { ReadLane } from './read-pacer.js'
import type { LanedSocketReader } from './socket-reader.js'

/** A question answered quickly on a reopen is compared in full this long after, in the background, by default. */
export const COMPARE_AFTER_MS = 20_000

/** How long a refused comparison is made again before its question is asked whole: six of the relay's 5 s windows. */
export const REFUSED_WAIT_MS = 30_000
const REFUSED_AGAIN_MS = 1_000

/** The read over HTTP, not kept in the copy: what a catch-up asks for what is new and fetches by id. */
export type PlainRead = (filters: Record<string, unknown>[]) => Promise<SignedEvent[]>

/**
 * {@link PlainRead} for an app whose reads say a refusal instead of throwing it, and have a lane: `ahead` for the
 * comparison in the background. What it throws (nobody to sign, the relay not reached) ends the catch-up as it is.
 */
export type CopyAsk = (filters: Record<string, unknown>[], lane: ReadLane) => Promise<CopyCatchUpAnswer>

export interface CopyReadOptions {
  /** Whose read this is: {@link CopyReadsSetup.me} by default. */
  me?: string
  /** The read's lane now, asked for each comparison: a read loaded ahead becomes a click once the person asks for it. */
  lane?(): ReadLane
  /** Catch up on the open that first fills the copy too (`DeviceCopy.toCatchUp`): a screen gone back to within a visit. */
  firstOpen?: boolean
}

export interface CopyReadsSetup {
  /** The copy to catch up from, and where an answer asked plainly is kept: the app's {@link DeviceCopy}. */
  copy: {
    toCatchUp(relayUrl: string, pubkey: string, options?: { firstOpen?: boolean }): Promise<EventSnapshot | null>
    /** Asked before anything is kept or noted: an answer that lands after a change of person is never the next one's. */
    isOpen(held: EventSnapshot): boolean
    keep(filters: Record<string, unknown>[], events: SignedEvent[], askedAt?: number): void
  }
  catchUp: CopyCatchUp
  caughtUpAt: CaughtUpAt
  /** The tab's socket reader, which compares (NIP-77) on the app's share of the person's allowance. None, or one that cannot compare, and every read is asked as before. */
  reader(): Pick<LanedSocketReader, 'reconcile' | 'canReconcile'> | null | undefined
  /** Who is signed in: nobody, and every read is asked as before. */
  me(): string | null | undefined
  /**
   * Whether this relay compares: one that cannot is asked as before, since asked only what is new nothing would ever
   * find what went away. Left out, the catch-up itself asks before its first comparison ({@link CopyCatchUp}).
   */
  speaksNip77?(relayUrl: string): boolean | Promise<boolean>
  /** What the copy held of these teams is gone, the person being out of them: the app forgets what else it kept of them. */
  lostTeams?(teams: string[]): void
  /**
   * The private teams whose roster no longer names the person, the whole list each time: the app draws nothing of theirs
   * from the copy, a page they may still read included, which comes with the relay's own answer. Told before the relay
   * has compared their pages, which it can refuse to do for some seconds.
   */
  outOfTeams?(teams: string[]): void
  /** A full comparison after a quick answer changed what the screen drew: it reads again. */
  changedLater?(): void
  /** {@link COMPARE_AFTER_MS} by default. */
  compareAfterMs?: number
  /**
   * How long one comparison of a file list stands for the same list, held at the same versions, asked again: two
   * screens that each name a project's list among others caught it up twice, 4 s apart (THE-19). 0 by default: each asks.
   */
  listStandsMs?: number
  /** Moves with every write from this tab: a comparison from before a write never stands for a read after it. */
  writes?(): number
  timers?: { setTimeout(run: () => void, ms: number): unknown }
}

export interface CopyReads {
  /**
   * `filters` brought up to date from the copy, or `null` to ask the relay as before: an open that found the copy
   * empty, no sign-in, a socket that cannot compare now, or questions the copy holds too little of.
   */
  catchUpFromCopy(relayUrl: string, filters: Record<string, unknown>[], plain: PlainRead): Promise<SignedEvent[] | null>
  /** {@link catchUpFromCopy} for an app whose reads have lanes and answer a refusal ({@link CopyAsk}): so does this. */
  catchUp(relayUrl: string, filters: Record<string, unknown>[], ask: CopyAsk, options?: CopyReadOptions): Promise<CopyCatchUpAnswer | null>
  /** A whole answer, from the relay or a catch-up: the next reopen asks these questions only what is newer. */
  noteAnswered(relayUrl: string, pubkey: string, filters: Record<string, unknown>[], at?: number): void
}

export function createCopyReads(setup: CopyReadsSetup): CopyReads {
  const { copy, catchUp, caughtUpAt } = setup
  const compareAfterMs = setup.compareAfterMs ?? COMPARE_AFTER_MS
  const listStandsMs = setup.listStandsMs ?? 0
  const host = globalThis as unknown as { setTimeout(run: () => void, ms: number): unknown }
  const timers = setup.timers ?? { setTimeout: (run, ms) => host.setTimeout(run, ms) }

  function noteAnswered(relayUrl: string, pubkey: string, filters: Record<string, unknown>[], at = Math.floor(Date.now() / 1000)): void {
    // Only what can be asked quickly (a team's lists, a person's profile): a search or a read by id is never noted.
    const quick = filters.filter(quickable)
    if (quick.length) caughtUpAt.noteCaughtUp(relayUrl, pubkey, quick, at)
  }

  /** List comparisons on the way or still standing, by the question and the versions the copy held for it. */
  const lists = new Map<string, { outcome: Promise<TimedOutcome>; until: number; waits: boolean }>()

  function compare(
    relayUrl: string,
    me: string,
    lane: ReadLane,
    filter: SnapshotFilter,
    held: readonly { id: string; created_at: number }[],
    mayWait: () => boolean,
  ): Promise<TimedOutcome> {
    const reader = setup.reader()
    const ask = (): Promise<TimedOutcome> =>
      reader?.reconcile ? reader.reconcile(relayUrl, filter, held, me, { lane }) : Promise.resolve({ ok: false, reason: 'unsupported', message: 'no socket reader' })
    const waits = mayWait() && !saysWhoMayRead(filter)
    const once = () => (waits ? waitedOut(ask, mayWait) : ask())
    if (!listStandsMs || !isList(filter)) return once()
    const now = Date.now()
    for (const [old, entry] of lists) if (entry.until <= now) lists.delete(old)
    const key = JSON.stringify([setup.writes?.() ?? 0, relayUrl, me, lane, questionOf(filter), held.map((event) => `${event.id}@${event.created_at}`).sort()])
    const joined = lists.get(key)
    // Not one still waiting out refusals, for a read that may not.
    if (joined && (waits || !joined.waits || joined.until < Infinity)) return joined.outcome
    // Reused, it still says what the relay said when it was asked.
    const askedAt = askClock()
    const entry = { outcome: once().then((outcome): TimedOutcome => ({ ...outcome, askedAt })), until: Infinity, waits }
    lists.set(key, entry)
    const forget = () => {
      if (lists.get(key) === entry) lists.delete(key)
    }
    entry.outcome.then((outcome) => {
      if (outcome.ok) entry.until = Date.now() + listStandsMs
      else forget()
    }, forget)
    return entry.outcome
  }

  /**
   * A comparison refused for the person's allowance is made again in the relay's next window, and the one after, instead
   * of the question being asked whole: that is megabytes, and what the relay just said to hold back (LEAFO-7). Only for
   * a read whose answer is on screen from the copy meanwhile ({@link drawnMeanwhile}), or one in the background. The
   * reader waits out the pause itself before it sends.
   */
  async function waitedOut(ask: () => Promise<TimedOutcome>, mayWait: () => boolean): Promise<TimedOutcome> {
    const from = Date.now()
    for (;;) {
      const outcome = await ask()
      if (outcome.ok || !/quota exceeded|socket paused/.test(outcome.message)) return outcome
      // In other words than the relay's: the catch-up waits and compares once more on a refusal for the allowance.
      if (!mayWait() || Date.now() - from >= REFUSED_WAIT_MS) return { ok: false, reason: 'unsupported', message: 'refused for too long' }
      await new Promise<void>((done) => void timers.setTimeout(done, REFUSED_AGAIN_MS))
    }
  }

  /** The questions the relay has answered on this page load, for the open copy: asked again, something changed just now. */
  const answeredHere = new Set<string>()
  let answeredOf: EventSnapshot | undefined

  /**
   * Whether the screen already shows this read from the copy: its first answer on this page load, which the copy has
   * for every question. A view opened for the first time shows nothing yet, and a live change is waited for.
   */
  function drawnMeanwhile(held: EventSnapshot, filters: Record<string, unknown>[]): boolean {
    if (answeredOf !== held) answeredHere.clear()
    answeredOf = held
    return !filters.some((filter) => answeredHere.has(JSON.stringify(questionOf(filter)))) && held.answer(filters as SnapshotFilter[]) !== null
  }

  const canCompare = (relayUrl: string, me: string): boolean => {
    const reader = setup.reader()
    return !!reader?.reconcile && (reader.canReconcile?.(relayUrl, me) ?? true)
  }

  /**
   * The full comparison after a quick answer, in the background: what it finds deleted, or no longer readable, leaves
   * the copy and the next read. One that cannot compare now asks the question whole, as before, and keeps that.
   */
  async function compareAfter(relayUrl: string, held: EventSnapshot, filters: Record<string, unknown>[], ask: CopyAsk, me: string): Promise<void> {
    // Signed out since, or another person's copy open: nothing more is read for the one who left.
    if (!copy.isOpen(held)) return
    // Refused while the screen was reading: nobody may read again before the tab closes.
    if (canCompare(relayUrl, me)) void dropLostTeams(relayUrl, held, ask, me)
    const drawn = () => new Set((held.answer(filters as SnapshotFilter[]) ?? []).map((event) => event.id))
    const before = setup.changedLater ? drawn() : undefined
    // A socket paused for longer than a catch-up waits would send its packs' whole unions over HTTP (THE-15).
    let after = canCompare(relayUrl, me) ? await caughtUp(relayUrl, held, filters, ask, me, () => 'ahead', true) : null
    if (!after) {
      const askedAt = askClock()
      const at = Math.floor(Date.now() / 1000)
      after = await ask(filters, 'ahead')
      if (after.ok && copy.isOpen(held)) {
        copy.keep(filters, after.events, after.askedAt ?? askedAt)
        noteAnswered(relayUrl, me, filters, at)
      }
    }
    // The screen drew the quick answer: it reads again only when the comparison changed it.
    if (before && after.ok && (after.events.length !== before.size || after.events.some((event) => !before.has(event.id)))) setup.changedLater?.()
  }

  /** The copy whose lost teams were dropped, or are being: once a page load. */
  let checked: EventSnapshot | undefined
  /** When a read asks for them again, the relay having refused to say for every team. */
  let checkAgainAt = Infinity
  /** The teams already dropped from it: a try made again finds only the rest. */
  let gone: string[] = []
  /** Whether the app was told of teams the relay had not yet said everything about. */
  let hiding = false

  /** Who is in which team is asked first, and what the copy holds of a team the person is out of goes (LEAFO-7). */
  async function dropLostTeams(relayUrl: string, held: EventSnapshot, ask: CopyAsk, me: string): Promise<void> {
    if (checked === held && Date.now() < checkAgainAt) return
    if (checked !== held) {
      if (hiding || gone.length) setup.outOfTeams?.([])
      gone = []
      hiding = false
    }
    checked = held
    checkAgainAt = Infinity
    const options: CatchUpFromCopyOptions = {
      relayUrl,
      reconcile: (filter, ids) => compare(relayUrl, me, 'click', filter, ids, () => copy.isOpen(held)),
      ask: (asking) => ask(asking, 'click'),
      keep: (asked, events, at) => {
        if (copy.isOpen(held)) copy.keep(asked, events, at)
      },
      member: me,
    }
    const { lost, again } = await catchUp
      .dropLostTeams(held, options, (teams) => {
        if (checked === held) hiding = true
        if (copy.isOpen(held)) setup.outOfTeams?.([...gone, ...teams])
      })
      .catch(() => ({ lost: [], again: true }))
    if (again && checked === held) checkAgainAt = Date.now() + ROSTERS_AGAIN_MS
    if (checked === held) gone = [...gone, ...lost]
    if (lost.length && copy.isOpen(held)) setup.lostTeams?.(lost)
    // The others are drawn again: the relay returned everything the copy holds of them, or names the person again.
    if (hiding && !again && checked === held) {
      hiding = false
      if (copy.isOpen(held)) setup.outOfTeams?.(gone)
    }
  }

  async function caughtUp(
    relayUrl: string,
    held: EventSnapshot,
    filters: Record<string, unknown>[],
    ask: CopyAsk,
    me: string,
    lane: () => ReadLane,
    inFull = false,
  ): Promise<CopyCatchUpAnswer | null> {
    const askedAt = Math.floor(Date.now() / 1000)
    const drawn = inFull || drawnMeanwhile(held, filters)
    const answer = await catchUp.catchUpFromCopy(held, filters, {
      relayUrl,
      reconcile: (filter, ids) => compare(relayUrl, me, lane(), filter, ids, () => drawn && copy.isOpen(held)),
      ask: (asking) => ask(asking, lane()),
      keep: (asked, events, at) => {
        if (copy.isOpen(held)) copy.keep(asked, events, at)
      },
      member: me,
      // The first time this page load asks a question the copy holds: only what is newer (`undefined` after).
      quickSince: inFull ? undefined : (filter) => caughtUpAt.lastCaughtUp(relayUrl, me, filter),
      later: (answered) =>
        void timers.setTimeout(() => void compareAfter(relayUrl, held, answered, ask, me).catch(() => {}), compareAfterMs),
    })
    if (answer?.ok && answeredOf === held) for (const filter of filters) answeredHere.add(JSON.stringify(questionOf(filter)))
    if (answer?.ok && copy.isOpen(held)) noteAnswered(relayUrl, me, filters, askedAt)
    return answer
  }

  async function catchUpAnswer(
    relayUrl: string,
    filters: Record<string, unknown>[],
    ask: CopyAsk,
    options: CopyReadOptions = {},
  ): Promise<CopyCatchUpAnswer | null> {
    const me = options.me ?? setup.me()
    // With no reader at all, nothing waits for the copy to load.
    if (!me || !setup.reader()?.reconcile) return null
    const held = await copy.toCatchUp(relayUrl, me, { firstOpen: options.firstOpen })
    if (!held || (setup.speaksNip77 && !(await setup.speaksNip77(relayUrl))) || !canCompare(relayUrl, me)) return null
    void dropLostTeams(relayUrl, held, ask, me)
    return caughtUp(relayUrl, held, filters, ask, me, options.lane ?? (() => 'click'))
  }

  return {
    async catchUpFromCopy(relayUrl, filters, plain) {
      // What HTTP threw, so a read that fails fails as it did before: a busy relay or a spent minute keeps its own error.
      let failure: unknown
      const answer = await catchUpAnswer(relayUrl, filters, async (asking) => {
        try {
          return { ok: true, events: await plain(asking) }
        } catch (error) {
          failure = error
          return { ok: false, events: [], reason: error instanceof Error ? error.message : String(error) }
        }
      })
      if (!answer) return null
      if (!answer.ok) throw failure ?? new Error(`query failed: ${answer.reason ?? 'refused'}`)
      return answer.events
    },
    catchUp: catchUpAnswer,
    noteAnswered,
  }
}

/**
 * Rosters and team listings: small, and what hides a lost team, which every quick question waits for. Refused, they are
 * read plainly after the catch-up's own second try, not up to 30 s later.
 */
function saysWhoMayRead(filter: SnapshotFilter): boolean {
  return Array.isArray(filter.kinds) && filter.kinds.length > 0 && filter.kinds.every((kind) => MEMBERSHIP_KINDS.has(kind as number))
}

/** A filter as a question: its keys and its lists are sets on the relay, whatever order they are put in. */
function questionOf(filter: Record<string, unknown>): unknown {
  return Object.keys(filter)
    .sort()
    .map((name) => {
      const value = filter[name]
      return [name, Array.isArray(value) ? value.map((each) => JSON.stringify(each)).sort() : value]
    })
}
