/**
 * Page-open timings: how long a person waited for a page to open, sent to
 * Estiva ID beside the error reports and on to Sentry.
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/page-open-timings-go-to-sentry-named-by-the-person-built-from-an-allowed-list.md
 *
 * A timing is built from a fixed list and nothing else: the app's version, the
 * kind of screen (the same route names error reports use), how the page was
 * opened, how long it took and how its end was found. Never an address, a
 * title, which file was opened, or any text. Estiva ID adds who sent it and
 * their browser, and rebuilds it from its own list.
 *
 * - **Start:** the page's own start for a new tab or a reload; the moment the
 *   app navigates for an open inside it (a click, back or forward). A tab that
 *   passes through Estiva ID to sign in counts from its first page, before the
 *   pass, as the speed kit counts it (Miky, 19 Nov): the app calls
 *   {@link PageTimer.leaving} as it leaves, and the open goes on in the page it
 *   comes back to.
 * - **The saved picture** (Peek): when a page load drew a saved copy of the page
 *   first, the time it showed is a second number, never the wait.
 * - **Ready:** the moment the last loading placeholder outside the sidebar went
 *   (the speed kit's recorder reads the same selector), once none has come back
 *   for a short quiet spell.
 * - **No placeholder ever drawn:** sent marked `no-placeholder`, never as an
 *   instant open; it is counted apart.
 * - **Thrown away:** an open in a hidden tab or one hidden before it was ready,
 *   an open left for another before it was ready, a timing while signed out,
 *   and one that fails to send.
 *
 * Timings have their own per-tab allowance, apart from the error reporter's,
 * so a tab opening pages all day never crowds out a crash report.
 */
import type { FetchLike } from './error-reports.js'
import type { CopyHad } from './event-snapshot.js'
import { installOpenTally, type RelayLane, type TallyMarks } from './open-tally.js'

/** How a page was opened: a page load that was not a reload, a reload, or a navigation inside the app. */
export type OpenHow = 'new-tab' | 'reload' | 'in-app'

/**
 * How the end of the wait was found: the last placeholder went; no placeholder
 * was ever drawn (the wait is when the page last changed); or one was still
 * there when the timer gave up (the wait is the ceiling).
 */
export type OpenReady = 'placeholder-gone' | 'no-placeholder' | 'gave-up' | 'left'

/** The whole body sent to Estiva ID's `/timing`. */
export interface PageTimingBody {
  release: string
  screen: string
  how: OpenHow
  waitMs: number
  ready: OpenReady
  /** Only for a page load that drew a saved picture of the page first: when it showed, from the same start as the wait. */
  pictureMs?: number
  /** Page loads only, from the same start: when the app had read its copy on the device into the page. */
  copyMs?: number
  /** Page loads only: when the app sent its first request to the relay. */
  askMs?: number
  /** Page loads only: when the relay's first answer arrived. */
  answerMs?: number
  /** Page loads only: when the relay's last answer before the page was ready arrived. */
  lastMs?: number
  /**
   * Where the wait went, in an app that keeps a tally: six steps that add up
   * to `waitMs`, each moment in the first step it belongs to. Page loads and
   * moves inside the app alike.
   * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-page-open-timing-also-carries-where-its-wait-went-and-a-move-inside-the-app-sends-it-too.md
   */
  spentSignInMs?: number
  spentCodeMs?: number
  spentCopyMs?: number
  spentIdMs?: number
  spentRelayMs?: number
  spentWorkMs?: number
  /** How many requests the open started to Estiva ID, and to the relay. */
  idAsks?: number
  relayAsks?: number
  /** Page loads in an app that keeps a copy: whether it held anything before the open. */
  kept?: boolean
  /**
   * Page loads in an app that keeps a copy: how much of what the page asked for it had, and whether it has let data go
   * to make room since it was started empty.
   * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-page-load-timing-also-says-how-much-of-the-page-the-saved-copy-had-and-whether-the-copy-ever-let-data-go.md
   */
  copyHad?: CopyHad
  copyLetGo?: boolean
  /**
   * The open's slowest relay request: how long it waited inside the open, what kind of request it was, whether the
   * live connection was not open yet when it was asked, and the kinds of event it asked for.
   * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-page-open-timing-also-carries-its-slowest-relay-request.md
   */
  slowestRelayMs?: number
  slowestRelayLane?: RelayLane
  slowestRelayBeforeLive?: boolean
  slowestRelayKinds?: number[]
  /**
   * How long the page could not respond inside the open: the longest stretch, when it began (from the open's start,
   * left out when there was none), and all of them together. All three are left out where the browser does not report
   * them or the page could not know (an open carried across sign-in), so a missing number never reads as no freeze.
   * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-page-open-timing-also-carries-its-longest-freeze.md
   */
  longestFreezeMs?: number
  longestFreezeAtMs?: number
  frozenMs?: number
}

/** A stretch in which the page could not respond, on the page's own clock. */
export interface Freeze {
  start: number
  ms: number
}

/** The steps of a page load, each on the page's own clock (`now()`); a step not reached is left out. */
export interface OpenSteps {
  copy?: number
  ask?: number
  answer?: number
  /** The relay's last answer before the page was ready (`steps(ready)`). */
  last?: number
}

const STEP_FIELDS = [
  ['copy', 'copyMs'],
  ['ask', 'askMs'],
  ['answer', 'answerMs'],
  ['last', 'lastMs'],
] as const

/** An open carried to the tab's next page across a sign-in pass, in that page's own clock. */
export interface CarriedOpen {
  how: OpenHow
  /** When it started, in milliseconds on the page's own clock (`now()`); before the page, so below zero. */
  start: number
}

/** A loading placeholder, as the speed kit's recorder finds one (peek-app `scripts/app-speed-recorder.js`). */
export const PLACEHOLDER_SELECTOR = '[class*=animate-pulse], [aria-busy=true], [class*=skeleton], [data-skeleton]'

/** The page, as far as timing an open goes. {@link browserPage} builds one from a window. */
export interface TimedPage {
  /** Milliseconds since the page's own start (`performance.now()`). */
  now(): number
  /** Whether nobody can see the tab. */
  hidden(): boolean
  /** Loading placeholders on the page, not counting the sidebar's. */
  placeholders(): number
  /** Calls back on every change to the page or to whether it is seen; returns the way to stop. */
  watch(onChange: () => void): () => void
  /** How this page load started. */
  loadHow(): 'new-tab' | 'reload'
  /** The stretches this page could not respond in lately, an open's length back at least; nothing where the browser does not report them. */
  freezes?(): readonly Freeze[] | undefined
  /** Keeps an open for the tab's next page, which comes back from Estiva ID's sign-in. */
  carry?(open: CarriedOpen): void
  /** The open the tab's previous page carried here, once: nothing if none, or if it is too old to be the same wait. */
  carried?(): CarriedOpen | undefined
}

export interface PageTimerTimers {
  set(run: () => void, ms: number): unknown
  clear(handle: unknown): void
}

export interface PageTimerOptions {
  /** Estiva ID's timing address, e.g. `https://id.estiva.app/timing`. */
  endpoint: string
  /** The app's version: the commit it was built from. */
  release: string
  /** The current access token, or nothing when signed out (then nothing is sent). */
  token: () => string | undefined | Promise<string | undefined>
  /** The current screen, as the error reporter names it. */
  screen: () => string
  /** Every screen the app names; anything else is sent as `<unknown>`. */
  screens: readonly string[]
  page: TimedPage
  /**
   * When this page load drew a saved picture of the page, on the page's own
   * clock; nothing when it drew none. Read when the load's open is sent, and
   * sent beside the wait as `pictureMs`.
   */
  picture?: () => number | undefined
  /**
   * The steps this page load reached, on the page's own clock: read when the
   * load's open is sent, given when the page was ready, and sent beside the
   * wait as `copyMs`, `askMs`, `answerMs` and `lastMs`. A step outside the wait
   * is left out.
   * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-page-open-timing-also-carries-the-relays-last-answer-before-the-screen-was-current.md
   * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-page-open-timing-also-carries-when-the-copy-was-read-and-the-relay-asked-and-answered.md
   */
  steps?: (ready: number) => OpenSteps | undefined
  /**
   * Keep a tally of each open and send where its wait went (the `spent…`
   * fields, the two counts, `kept`). Without it nothing of the kind is kept or
   * sent. Requests are told about through {@link waitingOn}.
   * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-page-open-timing-also-carries-where-its-wait-went-and-a-move-inside-the-app-sends-it-too.md
   */
  tally?: {
    /** Page loads: whether the copy on the device held anything before the open. */
    kept?: () => boolean | undefined
    /** Page loads: `DeviceCopy.heldAtOpen`. */
    held?: () => { had?: CopyHad; letGo: boolean } | undefined
  }
  /** At most this many timings per tab in an hour. Default 120. */
  maxPerHour?: number
  /** How long no placeholder may be back before the page counts as ready. Default 1000 ms. */
  quietMs?: number
  /** With no placeholder drawn by this long after the start, the open is sent as `no-placeholder`. Default 5000 ms. */
  noPlaceholderAfterMs?: number
  /** A placeholder still there this long after the start: sent as `gave-up`. Default 60000 ms. */
  giveUpAfterMs?: number
  /** Defaults to the global `fetch`. */
  fetch?: FetchLike
  /** Defaults to the global `setTimeout` and `clearTimeout`. */
  timers?: PageTimerTimers
}

export interface PageTimer {
  /** Time this page load (a new tab or a reload), from the page's own start. Call once, at boot. */
  loaded(): void
  /** Time an open inside the app, from now: call it as the app navigates. */
  opened(): void
  /**
   * The tab is leaving for Estiva ID to sign in and will come back: the open
   * still running goes on in the page it comes back to, from its own start.
   * Call it just before navigating away; nothing is sent from this page.
   */
  leaving(): void
  /** Stop watching; an open still running is thrown away. */
  stop(): void
  /** The bodies sent so far, newest last (for a probe). */
  readonly sent: readonly PageTimingBody[]
}

const HOUR_MS = 60 * 60_000
/** The newest bodies kept in `sent` for a probe. */
const MAX_KEPT = 50

interface Open {
  how: OpenHow
  start: number
  /** The open this document loaded with (a new tab, a reload, or one carried across sign-in): the only one a saved picture belongs to. */
  fresh: boolean
  sawPlaceholder: boolean
  /** When the placeholders last went, while none has come back. */
  goneAt: number | undefined
  /** When the page last changed. */
  changedAt: number
  /** No placeholder yet, and the page has been still for a quiet spell: `changedAt` is when it drew. */
  settled: boolean
  /** The screen, read at the start and at each change, so a redirect is followed and the next page's is never taken. */
  screen: string
  timers: unknown[]
  quiet: unknown
}

export function createPageTimer(options: PageTimerOptions): PageTimer {
  const page = options.page
  const quietMs = options.quietMs ?? 1000
  const noPlaceholderAfterMs = options.noPlaceholderAfterMs ?? 5000
  const giveUpAfterMs = options.giveUpAfterMs ?? 60_000
  const maxPerHour = options.maxPerHour ?? 120
  const host = globalThis as unknown as {
    setTimeout(run: () => void, ms: number): unknown
    clearTimeout(handle: unknown): void
  }
  const timers: PageTimerTimers = options.timers ?? {
    set: (run, ms) => host.setTimeout(run, ms),
    clear: (handle) => host.clearTimeout(handle),
  }
  const send: FetchLike =
    options.fetch ?? ((url, init) => (globalThis as unknown as { fetch: FetchLike }).fetch(url, init))
  const sent: PageTimingBody[] = []
  const sentAt: number[] = []
  const listed = (screen: unknown): string =>
    typeof screen === 'string' && options.screens.includes(screen) ? screen : '<unknown>'

  let open: Open | undefined
  let unwatch: (() => void) | undefined
  const tally = options.tally ? installOpenTally(() => page.now()) : undefined
  /** When this page's code called `loaded()`: the end of the code step. */
  let codeAt: number | undefined
  /** The timings waiting for the task they ended in to be over (see `finish`). */
  const held = new Set<(told: boolean) => void>()
  const sendHeld = (told: boolean) => {
    for (const go of [...held]) go(told)
  }

  function end(): void {
    tally?.drop()
    if (!open) return
    for (const handle of open.timers) timers.clear(handle)
    if (open.quiet !== undefined) timers.clear(open.quiet)
    open = undefined
    // Watched only while an open runs: a ready page's live updates cost nothing.
    unwatch?.()
    unwatch = undefined
  }

  function finish(ready: OpenReady, at: number): void {
    const done = open
    if (!done) return
    let steps: OpenSteps | undefined
    try {
      // The page's own clock when it was ready: an app names its last answer before then.
      steps = done.fresh ? options.steps?.(at) : undefined
    } catch {
      // A step the app could not read is left out; the wait still goes.
    }
    let spent: ReturnType<NonNullable<typeof tally>['finish']>
    let kept: boolean | undefined
    let copy: { had?: CopyHad; letGo: boolean } | undefined
    try {
      if (tally) {
        const marks: TallyMarks = {}
        if (done.fresh) {
          // A start before this page's own is the pass through Estiva ID's sign-in pages.
          if (done.start < 0) marks.signIn = [done.start, 0]
          if (codeAt !== undefined) marks.code = [0, codeAt]
          const copied = steps?.copy
          if (codeAt !== undefined && typeof copied === 'number' && copied > codeAt) marks.copy = [codeAt, copied]
          const k = options.tally?.kept?.()
          if (typeof k === 'boolean') kept = k
          copy = options.tally?.held?.()
        }
        spent = tally.finish(at, marks)
      }
    } catch {
      // A tally the page could not read is left out; the wait still goes.
    }
    end()
    try {
      const body: PageTimingBody = {
        release: options.release,
        screen: done.screen,
        how: done.how,
        waitMs: Math.max(0, Math.round(at - done.start)),
        ready,
      }
      const shown = done.fresh ? options.picture?.() : undefined
      if (typeof shown === 'number' && Number.isFinite(shown) && shown >= done.start && shown <= at)
        body.pictureMs = Math.round(shown - done.start)
      for (const [step, field] of STEP_FIELDS) {
        const t = steps?.[step]
        if (typeof t === 'number' && Number.isFinite(t) && t >= done.start && t <= at)
          body[field] = Math.round(t - done.start)
      }
      if (spent) {
        body.spentSignInMs = spent.signIn
        body.spentCodeMs = spent.code
        body.spentCopyMs = spent.copy
        body.spentIdMs = spent.id
        body.spentRelayMs = spent.relay
        body.spentWorkMs = spent.work
        body.idAsks = spent.idAsks
        body.relayAsks = spent.relayAsks
        const slowest = spent.slowestRelay
        if (slowest) {
          body.slowestRelayMs = slowest.ms
          if (slowest.lane) body.slowestRelayLane = slowest.lane
          if (slowest.beforeLive !== undefined) body.slowestRelayBeforeLive = slowest.beforeLive
          if (slowest.kinds) body.slowestRelayKinds = slowest.kinds
        }
      }
      if (kept !== undefined) body.kept = kept
      if (copy?.had) body.copyHad = copy.had
      if (copy) body.copyLetGo = copy.letGo
      const go = (told: boolean) => {
        if (!held.delete(go)) return
        // Freezes the page cannot know yet, or of a page before this one (sign-in), are left out: never "none".
        if (told && done.start >= 0) addFreezes(body, done.start, at)
        deliver(body).catch(() => {
          // A timing that cannot be sent is dropped.
        })
      }
      held.add(go)
      // The browser tells a freeze as its task ends, and a click can be handled inside the freeze (laying the page out
      // to find what was clicked), so the timing goes in the next task. A hidden tab may be closing: its goes now.
      if (page.freezes && !page.hidden()) timers.set(() => go(true), 0)
      else go(true)
    } catch {
      // Never break the page while timing it.
    }
  }

  /** The open's freezes, each clipped to it. */
  function addFreezes(body: PageTimingBody, start: number, at: number): void {
    try {
      const freezes = page.freezes?.()
      if (!freezes) return
      let longest = { start: 0, ms: 0 }
      let all = 0
      for (const freeze of freezes) {
        const from = Math.max(freeze.start, start)
        const ms = Math.min(freeze.start + freeze.ms, at) - from
        if (!(ms > 0)) continue
        all += ms
        if (ms > longest.ms) longest = { start: from, ms }
      }
      // Rounded down, so no part is ever longer than the whole.
      body.longestFreezeMs = Math.floor(longest.ms)
      if (body.longestFreezeMs > 0) body.longestFreezeAtMs = Math.floor(longest.start - start)
      body.frozenMs = Math.min(Math.floor(all), body.waitMs)
    } catch {
      // Freezes the page could not read are left out; the wait still goes.
    }
  }

  async function deliver(body: PageTimingBody): Promise<void> {
    const token = await options.token()
    if (!token) return
    // Counted only when sent: opens while signed out leave the hour's allowance whole.
    const now = page.now()
    while (sentAt.length && now - (sentAt[0] as number) > HOUR_MS) sentAt.shift()
    if (sentAt.length >= maxPerHour) return
    sentAt.push(now)
    sent.push(body)
    if (sent.length > MAX_KEPT) sent.shift()
    await send(options.endpoint, {
      method: 'POST',
      keepalive: true,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    })
  }

  function check(): void {
    const current = open
    if (!current) return
    try {
      if (page.hidden()) {
        sendHeld(true)
        return leave(current)
      }
      const now = page.now()
      current.screen = listed(options.screen())
      if (!current.settled) {
        // A change after a still spell is the drawn page being updated (a live
        // comment, a clock), not the page drawing: the wait stays where it was.
        if (!current.sawPlaceholder && now - current.changedAt > quietMs) current.settled = true
        else current.changedAt = now
      }
      if (page.placeholders() > 0) {
        current.sawPlaceholder = true
        current.goneAt = undefined
        if (current.quiet !== undefined) timers.clear(current.quiet)
        current.quiet = undefined
        return
      }
      if (!current.sawPlaceholder || current.goneAt !== undefined) return
      current.goneAt = now
      current.quiet = timers.set(() => {
        if (open === current && current.goneAt !== undefined) finish('placeholder-gone', current.goneAt)
      }, quietMs)
    } catch {
      end()
    }
  }

  /**
   * The person moved on (another page, another tab) before this open was
   * ready. Drawn at once: sent as that. Placeholders already gone: ready when
   * they went. Still loading: sent as `left`, the wait until they left, counted
   * apart (Miky, 19 Nov: giving up on a slow page is the slowness we are for).
   * Hidden before anything was drawn: nothing to say, dropped.
   */
  function leave(current: Open): void {
    if (current.goneAt !== undefined) return finish('placeholder-gone', current.goneAt)
    if (current.sawPlaceholder) return finish('left', page.now())
    if (!page.hidden()) return finish('no-placeholder', current.changedAt)
    end()
  }

  function begin(how: OpenHow, start: number, fresh: boolean): void {
    try {
      if (open) leave(open)
      if (page.hidden()) return
      const now = page.now()
      const current: Open = {
        how,
        start,
        fresh,
        sawPlaceholder: false,
        goneAt: undefined,
        changedAt: now,
        settled: false,
        screen: listed(options.screen()),
        timers: [],
        quiet: undefined,
      }
      open = current
      tally?.begin(start)
      unwatch = page.watch(check)
      current.timers.push(
        timers.set(
          () => {
            if (open === current && !current.sawPlaceholder) finish('no-placeholder', current.changedAt)
          },
          Math.max(0, start + noPlaceholderAfterMs - now),
        ),
        timers.set(
          () => {
            if (open === current) finish('gave-up', start + giveUpAfterMs)
          },
          Math.max(0, start + giveUpAfterMs - now),
        ),
      )
      // An open inside the app is read from the page's first change on: the
      // page on screen at the navigation is still the one being left. A new
      // document has no page being left, whatever opened it.
      if (fresh) check()
    } catch {
      end()
    }
  }

  return {
    loaded() {
      try {
        let carried: CarriedOpen | undefined
        try {
          carried = page.carried?.()
        } catch {
          // Storage the browser blocks: the load is still timed, from its own start.
        }
        codeAt = page.now()
        if (carried) begin(carried.how, carried.start, true)
        else begin(page.loadHow(), 0, true)
      } catch {
        // Never break the page while timing it.
      }
    },
    opened() {
      try {
        begin('in-app', page.now(), false)
      } catch {
        // Never break the page while timing it.
      }
    },
    leaving() {
      try {
        sendHeld(false)
        const current = open
        if (!current) return
        end()
        page.carry?.({ how: current.how, start: current.start })
      } catch {
        // Never break the page while timing it.
      }
    },
    stop() {
      end()
      // A timer created after this one (a hot reload) keeps its own hook: only this one's is removed.
      tally?.uninstall()
    },
    sent,
  }
}

/** The parts of a browser window {@link browserPage} reads. */
export interface TimedWindow {
  document: {
    hidden: boolean
    body: { querySelectorAll(selector: string): ArrayLike<{ closest(selector: string): unknown }> } | null
    addEventListener(type: 'visibilitychange', listener: () => void): void
    removeEventListener(type: 'visibilitychange', listener: () => void): void
  }
  performance: { now(): number; timeOrigin?: number; getEntriesByType(type: 'navigation'): ArrayLike<object> }
  /** The tab's own storage, where an open waits out a sign-in pass. Without it, a pass is not counted. */
  sessionStorage?: {
    getItem(key: string): string | null
    setItem(key: string, value: string): void
    removeItem(key: string): void
  }
  MutationObserver: new (callback: () => void) => {
    observe(
      target: unknown,
      options: { childList: boolean; subtree: boolean; attributes: boolean; attributeFilter: string[] },
    ): void
    disconnect(): void
  }
  /** Chromium reports long tasks with it; a browser that does not leaves the freezes out. */
  PerformanceObserver?: {
    new (callback: (list: { getEntries(): ArrayLike<LongTask> }) => void): {
      observe(options: { type: string; buffered: boolean }): void
      takeRecords(): ArrayLike<LongTask>
    }
    readonly supportedEntryTypes?: readonly string[]
  }
}

interface LongTask {
  startTime: number
  duration: number
}

/**
 * Not long animation frames: those are told only once drawn, which a person leaving a frozen page can keep from happening
 * for as long as the next page takes. A long task is told as it ends.
 */
const LONG_TASK = 'longtask'
/** Longer than any open runs (a minute, then it gives up): an older freeze belongs to no open still to be sent. */
const FREEZE_KEPT_MS = 2 * 60_000

/** Keeps the page's freezes, those before this call included; nothing where the browser does not report them. */
function watchFreezes(win: TimedWindow): TimedPage['freezes'] {
  try {
    const Observer = win.PerformanceObserver
    if (!Observer?.supportedEntryTypes?.includes(LONG_TASK)) return undefined
    let kept: Freeze[] = []
    const add = (entries: ArrayLike<LongTask>) => {
      const since = win.performance.now() - FREEZE_KEPT_MS
      kept = kept.filter((freeze) => freeze.start + freeze.ms > since)
      for (let i = 0; i < entries.length; i++) {
        const { startTime: start, duration: ms } = entries[i] as LongTask
        kept.push({ start, ms })
      }
    }
    const observer = new Observer((list) => add(list.getEntries()))
    observer.observe({ type: LONG_TASK, buffered: true })
    return () => {
      // Reported, but not handed over yet.
      add(observer.takeRecords())
      return kept
    }
  } catch {
    // Never break the page while timing it.
    return undefined
  }
}

/** A real tab: placeholders outside `aside` and `nav`, every change to the document, and whether it is seen. */
export function browserPage(win: TimedWindow): TimedPage {
  const freezes = watchFreezes(win)
  return {
    ...(freezes ? { freezes } : {}),
    now: () => win.performance.now(),
    hidden: () => win.document.hidden,
    placeholders() {
      const found = win.document.body?.querySelectorAll(PLACEHOLDER_SELECTOR)
      let count = 0
      for (let i = 0; i < (found?.length ?? 0); i++) if (!found?.[i]?.closest('aside, nav')) count++
      return count
    },
    watch(onChange) {
      const observer = new win.MutationObserver(onChange)
      // Only what can make or clear a placeholder: an editor's or a focus ring's attribute churn is not read.
      observer.observe(win.document, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['class', 'aria-busy', 'data-skeleton'],
      })
      win.document.addEventListener('visibilitychange', onChange)
      return () => {
        observer.disconnect()
        win.document.removeEventListener('visibilitychange', onChange)
      }
    },
    loadHow() {
      const entry = win.performance.getEntriesByType('navigation')[0] as { type?: unknown } | undefined
      return entry?.type === 'reload' ? 'reload' : 'new-tab'
    },
    carry(open) {
      const origin = win.performance.timeOrigin
      if (origin === undefined || !win.sessionStorage) return
      const kept: KeptOpen = { how: open.how, startAt: origin + open.start, leftAt: origin + win.performance.now() }
      win.sessionStorage.setItem(CARRIED_KEY, JSON.stringify(kept))
    },
    carried() {
      const origin = win.performance.timeOrigin
      const storage = win.sessionStorage
      if (origin === undefined || !storage) return undefined
      const raw = storage.getItem(CARRIED_KEY)
      if (raw === null) return undefined
      // Taken once: the tab's later pages are their own opens.
      storage.removeItem(CARRIED_KEY)
      let kept: Partial<KeptOpen> | null
      try {
        kept = JSON.parse(raw) as Partial<KeptOpen> | null
      } catch {
        return undefined
      }
      const { how, startAt, leftAt } = kept ?? {}
      if (how !== 'new-tab' && how !== 'reload' && how !== 'in-app') return undefined
      if (typeof startAt !== 'number' || typeof leftAt !== 'number') return undefined
      // A sign-in that took a person's passkey, or was left and come back to, is not the wait we time.
      if (origin - leftAt > CARRY_FOR_MS || origin < leftAt - CLOCK_SLACK_MS || startAt > leftAt) return undefined
      return { how, start: startAt - origin }
    },
  }
}

/** Where a page leaving for sign-in keeps its open for the next one, in the tab's `sessionStorage`. */
const CARRIED_KEY = 'estiva.pageTimer.carried'

/** How soon after leaving the next page must start for the open to go on: a sign-in pass with no one asked is well under this. */
const CARRY_FOR_MS = 10_000

/** Browsers coarsen their clocks (Firefox's resistFingerprinting to 100 ms): the next page may seem to start just before the leave. */
const CLOCK_SLACK_MS = 100

/** An open waiting out a sign-in pass, in milliseconds since 1970. */
interface KeptOpen {
  how: OpenHow
  startAt: number
  leftAt: number
}
