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
import type { CaughtUpAt } from './caught-up-at.js'
import { quickable, type CopyCatchUp } from './copy-catch-up.js'
import type { EventSnapshot, SnapshotFilter } from './event-snapshot.js'
import type { LanedSocketReader } from './socket-reader.js'

/** A question answered quickly on a reopen is compared in full this long after, in the background, by default. */
export const COMPARE_AFTER_MS = 20_000

/** The read over HTTP, not kept in the copy: what a catch-up asks for what is new and fetches by id. */
export type PlainRead = (filters: Record<string, unknown>[]) => Promise<SignedEvent[]>

export interface CopyReadsSetup {
  /** The copy to catch up from, and where an answer asked plainly is kept: the app's {@link DeviceCopy}. */
  copy: {
    toCatchUp(relayUrl: string, pubkey: string): Promise<EventSnapshot | null>
    keep(filters: Record<string, unknown>[], events: SignedEvent[]): void
  }
  catchUp: CopyCatchUp
  caughtUpAt: CaughtUpAt
  /** The tab's socket reader, which compares (NIP-77) on the app's share of the person's allowance. */
  reader(): LanedSocketReader
  /** Who is signed in: nobody, and every read is asked as before. */
  me(): string | null | undefined
  /** Whether this relay compares: one that cannot is asked as before, since asked only what is new nothing would ever find what went away. */
  speaksNip77(relayUrl: string): boolean | Promise<boolean>
  /** A full comparison after a quick answer changed what the screen drew: it reads again. */
  changedLater(): void
  /** {@link COMPARE_AFTER_MS} by default. */
  compareAfterMs?: number
  timers?: { setTimeout(run: () => void, ms: number): unknown }
}

export interface CopyReads {
  /**
   * `filters` brought up to date from the copy, or `null` to ask the relay as before: an open that found the copy
   * empty, no sign-in, a socket that cannot compare now, or questions the copy holds too little of.
   */
  catchUpFromCopy(relayUrl: string, filters: Record<string, unknown>[], plain: PlainRead): Promise<SignedEvent[] | null>
  /** A whole answer, from the relay or a catch-up: the next reopen asks these questions only what is newer. */
  noteAnswered(relayUrl: string, pubkey: string, filters: Record<string, unknown>[], at?: number): void
}

export function createCopyReads(setup: CopyReadsSetup): CopyReads {
  const { copy, catchUp, caughtUpAt } = setup
  const compareAfterMs = setup.compareAfterMs ?? COMPARE_AFTER_MS
  const host = globalThis as unknown as { setTimeout(run: () => void, ms: number): unknown }
  const timers = setup.timers ?? { setTimeout: (run, ms) => host.setTimeout(run, ms) }

  function noteAnswered(relayUrl: string, pubkey: string, filters: Record<string, unknown>[], at = Math.floor(Date.now() / 1000)): void {
    // Only what can be asked quickly (a team's lists, a person's profile): a search or a read by id is never noted.
    const quick = filters.filter(quickable)
    if (quick.length) caughtUpAt.noteCaughtUp(relayUrl, pubkey, quick, at)
  }

  /**
   * The full comparison after a quick answer, in the background: what it finds deleted, or no longer readable, leaves
   * the copy and the next read. One that cannot compare now asks the question whole, as before, and keeps that.
   */
  async function compareAfter(relayUrl: string, held: EventSnapshot, filters: Record<string, unknown>[], plain: PlainRead, me: string): Promise<void> {
    const before = new Set((held.answer(filters as SnapshotFilter[]) ?? []).map((event) => event.id))
    let after = await caughtUp(relayUrl, held, filters, plain, me, 'ahead')
    if (!after) {
      after = await plain(filters)
      copy.keep(filters, after)
      noteAnswered(relayUrl, me, filters)
    }
    // The screen drew the quick answer: it reads again only when the comparison changed it.
    if (after.length !== before.size || after.some((event) => !before.has(event.id))) setup.changedLater()
  }

  async function caughtUp(
    relayUrl: string,
    held: EventSnapshot,
    filters: Record<string, unknown>[],
    plain: PlainRead,
    me: string,
    lane: 'click' | 'ahead',
  ): Promise<SignedEvent[] | null> {
    const askedAt = Math.floor(Date.now() / 1000)
    // What HTTP threw, so a read that fails fails as it did before: a busy relay or a spent minute keeps its own error.
    let failure: unknown
    const answer = await catchUp.catchUpFromCopy(held, filters, {
      relayUrl,
      reconcile: (filter, ids) => setup.reader().reconcile!(relayUrl, filter, ids, me, { lane }),
      ask: async (asking) => {
        try {
          return { ok: true, events: await plain(asking) }
        } catch (error) {
          failure = error
          return { ok: false, events: [], reason: error instanceof Error ? error.message : String(error) }
        }
      },
      keep: (asked, events) => copy.keep(asked, events),
      member: me,
      // The first time this page load asks a question the copy holds: only what is newer (`undefined` after).
      quickSince: lane === 'click' ? (filter) => caughtUpAt.lastCaughtUp(relayUrl, me, filter) : undefined,
      later: (answered) =>
        void timers.setTimeout(() => void compareAfter(relayUrl, held, answered, plain, me).catch(() => {}), compareAfterMs),
    })
    if (!answer) return null
    if (!answer.ok) throw failure ?? new Error(`query failed: ${answer.reason ?? 'refused'}`)
    noteAnswered(relayUrl, me, filters, askedAt)
    return answer.events
  }

  return {
    async catchUpFromCopy(relayUrl, filters, plain) {
      const me = setup.me()
      if (!me) return null
      const held = await copy.toCatchUp(relayUrl, me)
      if (!held || !(await setup.speaksNip77(relayUrl)) || !(setup.reader().canReconcile?.(relayUrl, me) ?? true)) return null
      return caughtUp(relayUrl, held, filters, plain, me, 'click')
    },
    noteAnswered,
  }
}
