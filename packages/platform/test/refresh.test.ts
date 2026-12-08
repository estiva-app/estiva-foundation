/**
 * `createRefreshScheduler` and `createRelayBudget` (PER-13) — what a tab switch
 * costs, and what a 429 stops.
 *
 * Run against fakes for `document`, `window`, the clock and the channel, with no
 * DOM, for the same reason as `online.test.ts`: the environment is a parameter.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  DEFAULT_BACKOFF_MS,
  MIN_BACKOFF_MS,
  createRefreshScheduler,
  createRelayBudget,
  isRateLimited,
  retryHintMs,
  type BudgetChannel,
  type SchedulerClock,
} from '../dist/index.js'

const REFUSAL = 'rate-limited: quota exceeded; retry in 10s'

function fakeTab(startsVisible = true) {
  const handlers = new Map<string, Set<() => void>>()
  const add = (type: string, listener: () => void) => {
    const set = handlers.get(type) ?? new Set()
    set.add(listener)
    handlers.set(type, set)
  }
  const remove = (type: string, listener: () => void) => handlers.get(type)?.delete(listener)
  const document = {
    visibilityState: startsVisible ? 'visible' : 'hidden',
    addEventListener: add,
    removeEventListener: remove,
  }
  const window = { addEventListener: add, removeEventListener: remove }

  let now = 1_000_000
  let nextId = 1
  const timers = new Map<number, { run: () => void; ms: number; due: number }>()
  const clock: SchedulerClock = {
    now: () => now,
    setInterval(run, ms) {
      const id = nextId++
      timers.set(id, { run, ms, due: now + ms })
      return id
    },
    clearInterval(handle) {
      timers.delete(handle as number)
    },
  }
  const fire = (type: string) => {
    for (const listener of [...(handlers.get(type) ?? [])]) listener()
  }
  return {
    document,
    window,
    clock,
    /** Move time on, running every interval that falls due on the way. */
    advance(ms: number) {
      const end = now + ms
      for (;;) {
        const due = [...timers.values()].filter((t) => t.due <= end).sort((a, b) => a.due - b.due)[0]
        if (!due) break
        now = due.due
        due.due += due.ms
        due.run()
      }
      now = end
    },
    /** What switching to this tab raises: both events, back to back. */
    switchTo() {
      document.visibilityState = 'visible'
      fire('visibilitychange')
      fire('focus')
    },
    hide() {
      document.visibilityState = 'hidden'
      fire('visibilitychange')
    },
    focus: () => fire('focus'),
    listeners: (type: string) => handlers.get(type)?.size ?? 0,
    timers: () => timers.size,
  }
}

function counter() {
  let calls = 0
  return { refresh: () => void (calls += 1), calls: () => calls }
}

test('a tab switch is one read per subscriber, not two', () => {
  // Peek fired on both `visibilitychange` and `focus`, so every tab switch sent
  // every read twice — the doubled seconds in buzz's log.
  const tab = fakeTab(false)
  const scheduler = createRefreshScheduler({ document: tab.document, window: tab.window, clock: tab.clock })
  const a = counter()
  const b = counter()
  scheduler.subscribe(a.refresh)
  scheduler.subscribe(b.refresh)
  tab.switchTo()
  assert.equal(a.calls(), 1)
  assert.equal(b.calls(), 1)
})

test('two triggers further apart than the merge are two reads', () => {
  const tab = fakeTab()
  const scheduler = createRefreshScheduler({ document: tab.document, window: tab.window, clock: tab.clock })
  const a = counter()
  scheduler.subscribe(a.refresh, { interval: false })
  tab.focus()
  tab.advance(999)
  tab.focus()
  assert.equal(a.calls(), 1, 'inside the merge')
  tab.advance(1)
  tab.focus()
  assert.equal(a.calls(), 2)
})

test('the merge is per subscriber, so one mounted a moment ago still reads', () => {
  const tab = fakeTab()
  const scheduler = createRefreshScheduler({ document: tab.document, window: tab.window, clock: tab.clock })
  const early = counter()
  scheduler.subscribe(early.refresh, { interval: false })
  tab.focus()
  const late = counter()
  scheduler.subscribe(late.refresh, { interval: false })
  tab.focus()
  assert.equal(early.calls(), 1)
  assert.equal(late.calls(), 1)
})

test('never runs on subscribe — the caller owns its first read', () => {
  const tab = fakeTab()
  const scheduler = createRefreshScheduler({ document: tab.document, window: tab.window, clock: tab.clock })
  const a = counter()
  scheduler.subscribe(a.refresh)
  assert.equal(a.calls(), 0)
})

test('the interval runs while visible and never while hidden', () => {
  const tab = fakeTab()
  const scheduler = createRefreshScheduler({ document: tab.document, window: tab.window, clock: tab.clock })
  const a = counter()
  scheduler.subscribe(a.refresh, { intervalMs: 5_000 })
  tab.advance(15_000)
  assert.equal(a.calls(), 3)
  tab.hide()
  tab.advance(60_000)
  assert.equal(a.calls(), 3)
})

test('interval: false keeps focus and visibility, drops the timer', () => {
  const tab = fakeTab()
  const scheduler = createRefreshScheduler({ document: tab.document, window: tab.window, clock: tab.clock })
  const a = counter()
  scheduler.subscribe(a.refresh, { interval: false, intervalMs: 5_000 })
  assert.equal(tab.timers(), 0)
  tab.advance(60_000)
  assert.equal(a.calls(), 0)
  tab.focus()
  assert.equal(a.calls(), 1)
})

/**
 * PER-6 — Ship's project page read "every couple of seconds" on a 10 s
 * interval. Each of its three pollers subscribed as its section mounted, each
 * got its own timer, and the three phases never met.
 */
test('subscribers on one interval share one timer and wake together, whenever they joined', () => {
  const tab = fakeTab()
  const scheduler = createRefreshScheduler({ document: tab.document, window: tab.window, clock: tab.clock })
  const wakes = new Set<number>()
  const reader = () => () => void wakes.add(tab.clock.now())
  scheduler.subscribe(reader(), { intervalMs: 10_000 })
  tab.advance(3_100)
  scheduler.subscribe(reader(), { intervalMs: 10_000 })
  tab.advance(4_300)
  scheduler.subscribe(reader(), { intervalMs: 10_000 })
  assert.equal(tab.timers(), 1)
  wakes.clear()
  tab.advance(60_000)
  const at = [...wakes].sort((a, b) => a - b)
  assert.equal(at.length, 6, `one wake-up per interval, not three: ${at.join(', ')}`)
  for (let i = 1; i < at.length; i++) assert.equal(at[i] - at[i - 1], 10_000)
})

test('a subscriber sits out a shared tick that lands just after its own first read', () => {
  const tab = fakeTab()
  const scheduler = createRefreshScheduler({ document: tab.document, window: tab.window, clock: tab.clock })
  scheduler.subscribe(() => {}, { intervalMs: 10_000 })
  tab.advance(9_000)
  const late = counter()
  scheduler.subscribe(late.refresh, { intervalMs: 10_000 })
  tab.advance(1_000)
  assert.equal(late.calls(), 0, 'one second after it mounted and read')
  tab.advance(10_000)
  assert.equal(late.calls(), 1, 'then on the shared beat')
})

test('each interval has its own timer, gone with its last subscriber', () => {
  const tab = fakeTab()
  const scheduler = createRefreshScheduler({ document: tab.document, window: tab.window, clock: tab.clock })
  const a = scheduler.subscribe(() => {}, { intervalMs: 10_000 })
  const b = scheduler.subscribe(() => {}, { intervalMs: 10_000 })
  const c = scheduler.subscribe(() => {}, { intervalMs: 30_000 })
  assert.equal(tab.timers(), 2)
  a()
  assert.equal(tab.timers(), 2, 'one subscriber still on 10 s')
  b()
  assert.equal(tab.timers(), 1)
  c()
  assert.equal(tab.timers(), 0)
})

test('one pair of listeners however many subscribe, gone with the last', () => {
  const tab = fakeTab()
  const scheduler = createRefreshScheduler({ document: tab.document, window: tab.window, clock: tab.clock })
  assert.equal(tab.listeners('focus'), 0, 'nothing registered before anybody subscribes')
  const first = scheduler.subscribe(() => {})
  const second = scheduler.subscribe(() => {})
  assert.equal(tab.listeners('focus'), 1)
  assert.equal(tab.listeners('visibilitychange'), 1)
  first()
  first()
  assert.equal(tab.listeners('focus'), 1, 'one left, and unsubscribing twice is harmless')
  second()
  assert.equal(tab.listeners('focus'), 0)
  assert.equal(tab.listeners('visibilitychange'), 0)
  assert.equal(tab.timers(), 0)
})

test('a subscriber that throws or rejects does not stop the others', async () => {
  const tab = fakeTab()
  const scheduler = createRefreshScheduler({ document: tab.document, window: tab.window, clock: tab.clock })
  const a = counter()
  scheduler.subscribe(() => {
    throw new Error('mine')
  })
  scheduler.subscribe(() => Promise.reject(new Error('mine too')))
  scheduler.subscribe(a.refresh)
  tab.focus()
  await Promise.resolve()
  assert.equal(a.calls(), 1)
})

test('a pause skips every scheduled refresh, then the first trigger after it runs', () => {
  const tab = fakeTab()
  const budget = createRelayBudget({ now: tab.clock.now })
  const scheduler = createRefreshScheduler({ document: tab.document, window: tab.window, clock: tab.clock, budget })
  const a = counter()
  const b = counter()
  scheduler.subscribe(a.refresh, { intervalMs: 3_000 })
  scheduler.subscribe(b.refresh, { interval: false })
  budget.noteRateLimited(REFUSAL)
  tab.advance(9_000)
  tab.focus()
  assert.equal(a.calls(), 0, 'no interval tick inside the pause')
  assert.equal(b.calls(), 0, 'no focus read inside the pause')
  tab.advance(1_000)
  tab.focus()
  assert.equal(a.calls(), 1)
  assert.equal(b.calls(), 1)
})

test('a turn the pause skipped runs once when the pause ends, with no trigger', () => {
  const tab = fakeTab()
  const budget = createRelayBudget({ now: tab.clock.now })
  const scheduler = createRefreshScheduler({ document: tab.document, window: tab.window, clock: tab.clock, budget })
  const polled = counter()
  const slow = counter()
  const untouched = counter()
  scheduler.subscribe(polled.refresh, { intervalMs: 5_000 })
  scheduler.subscribe(slow.refresh, { intervalMs: 60_000 })
  scheduler.subscribe(untouched.refresh, { interval: false })
  tab.advance(2_000)
  budget.noteRateLimited(REFUSAL)
  // Its turns at 5 s and 10 s fall inside the pause (2–12 s) and its next is at 15 s; the minute poller's and
  // the focus-only one's turns do not.
  tab.advance(10_500)
  assert.equal(polled.calls(), 0, 'nothing inside the pause, nor the moment it ends')
  tab.advance(600)
  assert.equal(polled.calls(), 1, 'one read a second after the pause, not one per skipped turn')
  assert.equal(slow.calls(), 0, 'a subscriber with no skipped turn is not read')
  assert.equal(untouched.calls(), 0)
})

test('a read refused outside the timer is owed and runs when the pause ends', () => {
  const tab = fakeTab()
  const budget = createRelayBudget({ now: tab.clock.now })
  const scheduler = createRefreshScheduler({ document: tab.document, window: tab.window, clock: tab.clock, budget })
  const live = counter()
  // The timer is off, as under a live socket: before, nothing read again until a focus.
  const handle = scheduler.subscribe(live.refresh, { interval: false })
  budget.noteRateLimited(REFUSAL)
  handle.owe()
  handle.owe()
  tab.advance(10_900)
  assert.equal(live.calls(), 0)
  tab.advance(200)
  assert.equal(live.calls(), 1)
  tab.advance(60_000)
  assert.equal(live.calls(), 1, 'owed once')
})

test('a refusal heard after its pause has ended is read at once, and waits for a hidden tab to be shown', () => {
  const tab = fakeTab()
  const budget = createRelayBudget({ now: tab.clock.now })
  const scheduler = createRefreshScheduler({ document: tab.document, window: tab.window, clock: tab.clock, budget })
  const late = counter()
  const handle = scheduler.subscribe(late.refresh, { interval: false })
  // "retry in 2s", and the transport's quiet retries reject the read 7 s later.
  budget.noteRateLimited('rate-limited: quota exceeded; retry in 2s')
  tab.advance(7_000)
  handle.owe()
  assert.equal(late.calls(), 1)
  tab.hide()
  tab.advance(5_000)
  handle.owe()
  assert.equal(late.calls(), 1, 'nothing is read in a hidden tab')
  tab.switchTo()
  assert.equal(late.calls(), 2)
})

test('a wait the relay names in years does not spin the catch-up timer', () => {
  const tab = fakeTab()
  const budget = createRelayBudget({ now: tab.clock.now })
  const a = counter()
  let checks = 0
  const counted = { pausedForMs: () => ((checks += 1), budget.pausedForMs()) }
  const scheduler = createRefreshScheduler({ document: tab.document, window: tab.window, clock: tab.clock, budget: counted })
  const handle = scheduler.subscribe(a.refresh, { interval: false })
  // A browser fires a timer set past 2^31 ms at once; this fake fires it when due, so the cap shows as the
  // pause being asked about every five minutes, not once in a hundred years and not in a loop.
  budget.noteRateLimited('rate-limited: quota exceeded; retry in 9999999999s')
  handle.owe()
  checks = 0
  tab.advance(60 * 60_000)
  assert.equal(a.calls(), 0)
  assert.equal(checks, 24, 'the pause is asked about twice at each of twelve five-minute turns')
})

test('a pause extended while a turn is owed is waited out too', () => {
  const tab = fakeTab()
  const budget = createRelayBudget({ now: tab.clock.now })
  const scheduler = createRefreshScheduler({ document: tab.document, window: tab.window, clock: tab.clock, budget })
  const a = counter()
  const handle = scheduler.subscribe(a.refresh, { interval: false })
  budget.noteRateLimited(REFUSAL)
  handle.owe()
  tab.advance(8_000)
  budget.noteRateLimited(REFUSAL)
  tab.advance(9_500)
  assert.equal(a.calls(), 0, 'the first pause ended at 10 s, the second holds until 18 s')
  tab.advance(2_000)
  assert.equal(a.calls(), 1)
})

test('a hidden tab does not catch up; it reads when it is shown', () => {
  const tab = fakeTab()
  const budget = createRelayBudget({ now: tab.clock.now })
  const scheduler = createRefreshScheduler({ document: tab.document, window: tab.window, clock: tab.clock, budget })
  const a = counter()
  const handle = scheduler.subscribe(a.refresh, { interval: false })
  budget.noteRateLimited(REFUSAL)
  handle.owe()
  tab.hide()
  tab.advance(30_000)
  assert.equal(a.calls(), 0)
  tab.switchTo()
  assert.equal(a.calls(), 1)
})

test('a focus after the pause pays what is owed, and the catch-up does not read again', () => {
  const tab = fakeTab()
  const budget = createRelayBudget({ now: tab.clock.now })
  const scheduler = createRefreshScheduler({ document: tab.document, window: tab.window, clock: tab.clock, budget })
  const a = counter()
  const handle = scheduler.subscribe(a.refresh, { interval: false })
  budget.noteRateLimited(REFUSAL)
  handle.owe()
  tab.advance(10_200)
  tab.focus()
  assert.equal(a.calls(), 1)
  tab.advance(5_000)
  assert.equal(a.calls(), 1)
})

test('the catch-up timer goes with the last subscriber', () => {
  const tab = fakeTab()
  const budget = createRelayBudget({ now: tab.clock.now })
  const scheduler = createRefreshScheduler({ document: tab.document, window: tab.window, clock: tab.clock, budget })
  const a = counter()
  const handle = scheduler.subscribe(a.refresh, { interval: false })
  budget.noteRateLimited(REFUSAL)
  handle.owe()
  assert.equal(tab.timers(), 1)
  handle()
  assert.equal(tab.timers(), 0)
  handle.owe()
  tab.advance(20_000)
  assert.equal(a.calls(), 0, 'an unsubscribed page is owed nothing')
})

test('the budget reads the relay\'s wait and falls back when there is none', () => {
  let now = 0
  const budget = createRelayBudget({ now: () => now })
  assert.equal(budget.noteRateLimited(REFUSAL), 10_000)
  now = 6_000
  assert.equal(budget.pausedForMs(), 4_000)
  now = 20_000
  assert.equal(budget.pausedForMs(), 0)
  assert.equal(budget.noteRateLimited('rate-limited: shared admission unavailable'), DEFAULT_BACKOFF_MS)
  budget.reset()
  assert.equal(budget.noteRateLimited('rate-limited: quota exceeded; retry in 0s'), MIN_BACKOFF_MS)
  const custom = createRelayBudget({ now: () => 0, defaultBackoffMs: 10_000 })
  assert.equal(custom.noteRateLimited('rate-limited'), 10_000)
})

test('a shorter refusal never shortens a pause', () => {
  const budget = createRelayBudget({ now: () => 0 })
  budget.noteRateLimited('rate-limited: quota exceeded; retry in 30s')
  assert.equal(budget.noteRateLimited('rate-limited: quota exceeded; retry in 2s'), 30_000)
})

test('whenClear waits out a pause, including one extended while waiting', async () => {
  let now = 0
  const slept: number[] = []
  const budget = createRelayBudget({
    now: () => now,
    sleep: async (ms) => {
      slept.push(ms)
      now += ms
      // Another read is refused while this one waits.
      if (slept.length === 1) budget.noteRateLimited('rate-limited: quota exceeded; retry in 5s')
    },
  })
  await budget.whenClear()
  assert.deepEqual(slept, [], 'no pause, no wait')
  budget.noteRateLimited(REFUSAL)
  await budget.whenClear()
  assert.deepEqual(slept, [10_000, 5_000])
  assert.equal(budget.pausedForMs(), 0)
})

function fakeChannelPair(): [BudgetChannel, BudgetChannel] {
  const listeners = [new Set<(event: { data: unknown }) => void>(), new Set<(event: { data: unknown }) => void>()]
  const end = (mine: number): BudgetChannel => ({
    // Like BroadcastChannel: every other end hears it, never the sender.
    postMessage: (data) => listeners[1 - mine].forEach((listener) => listener({ data })),
    addEventListener: (_type, listener) => void listeners[mine].add(listener),
    removeEventListener: (_type, listener) => void listeners[mine].delete(listener),
  })
  return [end(0), end(1)]
}

test('a pause one tab learns holds in the app\'s other tabs', () => {
  const [left, right] = fakeChannelPair()
  const first = createRelayBudget({ now: () => 0, channel: left })
  const second = createRelayBudget({ now: () => 0, channel: right })
  first.noteRateLimited(REFUSAL)
  assert.equal(second.pausedForMs(), 10_000)
  second.noteRateLimited('rate-limited: quota exceeded; retry in 3s')
  assert.equal(first.pausedForMs(), 10_000, 'a peer\'s shorter pause does not cancel a longer one')
  second.close()
  first.noteRateLimited('rate-limited: quota exceeded; retry in 40s')
  assert.equal(second.pausedForMs(), 10_000, 'a closed budget hears nothing more')
})

test('ignores anything else on the channel', () => {
  const [left, right] = fakeChannelPair()
  const budget = createRelayBudget({ now: () => 0, channel: right })
  left.postMessage('hello')
  left.postMessage({ type: 'estiva-relay-budget', until: 'soon' })
  left.postMessage({ type: 'something-else', until: 99_999 })
  assert.equal(budget.pausedForMs(), 0)
})

test('recognises the relay\'s refusal and its hint', () => {
  assert.equal(isRateLimited(REFUSAL), true)
  assert.equal(isRateLimited('Rate-Limited: Quota Exceeded'), true)
  assert.equal(isRateLimited('relay_membership_required'), false)
  assert.equal(retryHintMs(REFUSAL), 10_000)
  assert.equal(retryHintMs('rate-limited: shared admission unavailable'), undefined)
})
