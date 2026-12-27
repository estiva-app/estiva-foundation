/**
 * The page-open timer, read at the wire: every assertion is on the request
 * that would leave the browser (or on there being none), driven by a fake page
 * whose placeholders and clock the test moves by hand.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as platform from '../dist/index.js'
import { browserPage, createPageTimer, type CarriedOpen, type PageTimerOptions, type TimedWindow } from '../dist/index.js'

/** A request starts waiting; read off the module so a build without the tally fails on what it sends, not on the import. */
const waitingOn = (kind: 'id' | 'relay', ask?: unknown): (() => void) =>
  (platform as { waitingOn?: (kind: 'id' | 'relay', ask?: unknown) => () => void }).waitingOn?.(kind, ask) ?? (() => {})

/** One turn of the event loop: the timer reads the token before it sends. */
const flush = () => new Promise<void>((resolve) => setImmediate(resolve))

function harness(
  overrides: Partial<PageTimerOptions> = {},
  start: { how?: 'new-tab' | 'reload'; now?: number; carried?: CarriedOpen } = {},
) {
  let now = start.now ?? 0
  let carriedOut: CarriedOpen | undefined
  let placeholders = 0
  let hidden = false
  let onChange: (() => void) | undefined
  let address = '/issues/plantedaddress-5a1c9e'
  const pending = new Map<number, { at: number; run: () => void }>()
  let nextHandle = 1
  const requests: Array<{ url: string; headers: Record<string, string>; body: string }> = []

  const options: PageTimerOptions = {
    endpoint: 'https://id.estiva.app/timing',
    release: 'ded93b9c',
    token: () => 'qa-1-token',
    screen: () => (address.startsWith('/issues/') ? 'issue' : address === '/issues' ? 'issues' : address),
    screens: ['issue', 'issues', 'project'],
    page: {
      now: () => now,
      hidden: () => hidden,
      placeholders: () => placeholders,
      watch(callback) {
        onChange = callback
        return () => {
          if (onChange === callback) onChange = undefined
        }
      },
      loadHow: () => start.how ?? 'new-tab',
      carry: (open) => {
        carriedOut = open
      },
      carried: () => start.carried,
    },
    timers: {
      set(run, ms) {
        const handle = nextHandle++
        pending.set(handle, { at: now + ms, run })
        return handle
      },
      clear(handle) {
        pending.delete(handle as number)
      },
    },
    fetch: async (url, init) => {
      requests.push({ url, headers: init.headers, body: init.body })
      return {}
    },
    ...overrides,
  }
  const timer = createPageTimer(options)

  /** Move the clock, running each timer that falls due on the way. */
  function advance(ms: number) {
    const until = now + ms
    for (;;) {
      const due = [...pending.entries()].filter(([, t]) => t.at <= until).sort((a, b) => a[1].at - b[1].at)[0]
      if (!due) break
      pending.delete(due[0])
      now = Math.max(now, due[1].at)
      due[1].run()
    }
    now = until
  }

  return {
    timer,
    options,
    requests,
    /** Placeholders on the page with no change seen, as a page that drew them before the timer started. */
    setPlaceholders(n: number) {
      placeholders = n
    },
    bodies: () => requests.map((r) => JSON.parse(r.body)),
    advance,
    /** The page draws or clears placeholders now, as a DOM change. */
    placeholders(n: number) {
      placeholders = n
      onChange?.()
    },
    hide() {
      hidden = true
      onChange?.()
    },
    show() {
      hidden = false
    },
    go(to: string) {
      address = to
    },
    isWatching: () => onChange !== undefined,
    carriedOut: () => carriedOut,
  }
}

test('a new tab is timed from the page start to the moment the last placeholder went', async () => {
  const h = harness({}, { now: 300 })
  h.timer.loaded()
  h.advance(100)
  h.placeholders(3)
  h.advance(2000)
  h.placeholders(0) // at 2400
  h.advance(1000)
  await flush()
  assert.deepEqual(h.bodies(), [{ release: 'ded93b9c', screen: 'issue', how: 'new-tab', waitMs: 2400, ready: 'placeholder-gone' }])
  assert.equal(h.requests[0]?.url, 'https://id.estiva.app/timing')
  assert.equal(h.requests[0]?.headers.authorization, 'Bearer qa-1-token')
})

test('a reload says it was a reload', async () => {
  const h = harness({}, { how: 'reload' })
  h.timer.loaded()
  h.placeholders(1)
  h.advance(500)
  h.placeholders(0)
  h.advance(1000)
  await flush()
  assert.equal(h.bodies()[0]?.how, 'reload')
})

test('placeholders that come back inside the quiet spell are the same wait, ending when the last went', async () => {
  const h = harness()
  h.timer.opened()
  h.placeholders(2)
  h.advance(400)
  h.placeholders(0) // the header has drawn…
  h.advance(300)
  h.placeholders(5) // …and the list starts loading
  h.advance(900)
  h.placeholders(0) // at 1600
  h.advance(999)
  await flush()
  assert.equal(h.requests.length, 0, 'nothing sent before the quiet spell is over')
  h.advance(1)
  await flush()
  assert.deepEqual(h.bodies().map((b) => [b.how, b.waitMs, b.ready]), [['in-app', 1600, 'placeholder-gone']])
})

test('an open inside the app is timed from the navigation, not from the page start', async () => {
  const h = harness({}, { now: 50_000 })
  h.go('/issues')
  h.timer.opened()
  h.placeholders(1)
  h.advance(700)
  h.placeholders(0)
  h.advance(1000)
  await flush()
  assert.deepEqual(h.bodies(), [{ release: 'ded93b9c', screen: 'issues', how: 'in-app', waitMs: 700, ready: 'placeholder-gone' }])
})

test('an open where no placeholder was ever drawn is marked as such, not sent as instant', async () => {
  const h = harness()
  h.timer.opened()
  h.advance(5000)
  await flush()
  const [body] = h.bodies()
  assert.equal(body?.ready, 'no-placeholder')
})

test('leaving an open before any placeholder showed sends it as no-placeholder; leaving one still loading sends it as left, with the wait until then', async () => {
  const h = harness()
  h.timer.opened()
  h.advance(200)
  h.timer.opened() // left the first before any placeholder
  h.placeholders(2)
  h.advance(800)
  h.timer.opened() // left the second while it was loading
  h.placeholders(0)
  h.advance(5000)
  await flush()
  assert.deepEqual(h.bodies().map((b) => [b.ready, b.waitMs]), [
    ['no-placeholder', 0],
    ['left', 800],
    ['no-placeholder', 0],
  ])
})

test('an open left before any placeholder showed keeps its own screen, not the next page’s', async () => {
  const h = harness()
  h.go('/issues/plantedaddress-5a1c9e')
  h.timer.opened()
  h.placeholders(0) // the issue draws at once
  h.advance(200)
  h.go('/issues') // the app pushes the next address, then says so
  h.timer.opened()
  await flush()
  assert.deepEqual(h.bodies().map((b) => [b.screen, b.ready]), [['issue', 'no-placeholder']])
})

test('a page drawn at once keeps the moment it drew, whatever live updates follow', async () => {
  const h = harness()
  h.timer.opened()
  h.advance(50)
  h.placeholders(0) // drawn at 50
  h.advance(3000)
  h.placeholders(0) // a live comment arrives at 3,050
  h.advance(2000)
  await flush()
  assert.deepEqual(h.bodies().map((b) => [b.waitMs, b.ready]), [[50, 'no-placeholder']])
})

test('opens while signed out do not use up the hour’s allowance', async () => {
  let signedIn = false
  const h = harness({ maxPerHour: 2, token: () => (signedIn ? 'qa-1-token' : undefined) })
  const openOnce = () => {
    h.timer.opened()
    h.placeholders(1)
    h.advance(100)
    h.placeholders(0)
    h.advance(1000)
  }
  for (let i = 0; i < 3; i++) openOnce()
  await flush()
  signedIn = true
  openOnce()
  openOnce()
  await flush()
  assert.equal(h.requests.length, 2)
})

test('a page opened in a hidden tab sends no timing', async () => {
  const h = harness()
  h.hide()
  h.timer.loaded()
  h.show()
  h.placeholders(1)
  h.advance(400)
  h.placeholders(0)
  h.advance(60_000)
  await flush()
  assert.equal(h.requests.length, 0)
})

test('switching away from a tab still loading sends the open as left, with the wait until then', async () => {
  const h = harness()
  h.timer.loaded()
  h.placeholders(1)
  h.advance(400)
  h.hide()
  h.show()
  h.placeholders(0)
  h.advance(60_000)
  await flush()
  assert.deepEqual(h.bodies().map((b) => [b.ready, b.waitMs]), [['left', 400]])
})

test('leaving inside the quiet spell sends the open as ready when its placeholders went', async () => {
  const h = harness()
  h.timer.opened()
  h.placeholders(1)
  h.advance(300)
  h.placeholders(0) // ready at 300
  h.advance(500)
  h.timer.opened() // left before the quiet spell was over
  await flush()
  assert.deepEqual(h.bodies().map((b) => [b.ready, b.waitMs]), [['placeholder-gone', 300]])
})

test('a placeholder still there after a minute is sent as gave-up at the ceiling', async () => {
  const h = harness()
  h.timer.opened()
  h.placeholders(1)
  h.advance(60_000)
  await flush()
  assert.deepEqual(h.bodies().map((b) => [b.waitMs, b.ready]), [[60_000, 'gave-up']])
})

test('signed out, nothing is sent', async () => {
  const h = harness({ token: () => undefined })
  h.timer.opened()
  h.placeholders(1)
  h.advance(300)
  h.placeholders(0)
  h.advance(1000)
  await flush()
  assert.equal(h.requests.length, 0)
})

test('the body holds the listed fields only: no address, no title, a screen off the list is <unknown>', async () => {
  const h = harness()
  h.go('/projects/plantedtitle-board-offsite')
  h.timer.opened()
  h.placeholders(1)
  h.advance(300)
  h.placeholders(0)
  h.advance(1000)
  await flush()
  const raw = h.requests[0]?.body ?? ''
  assert.deepEqual(Object.keys(JSON.parse(raw)).sort(), ['how', 'ready', 'release', 'screen', 'waitMs'])
  assert.equal(JSON.parse(raw).screen, '<unknown>')
  assert.ok(!raw.includes('planted'), raw)
})

test('a tab sends at most its hourly allowance of timings, and more once the hour has passed', async () => {
  const h = harness({ maxPerHour: 3 })
  const openOnce = () => {
    h.timer.opened()
    h.placeholders(1)
    h.advance(100)
    h.placeholders(0)
    h.advance(1000)
  }
  for (let i = 0; i < 5; i++) openOnce()
  await flush()
  assert.equal(h.requests.length, 3)
  h.advance(60 * 60_000)
  openOnce()
  await flush()
  assert.equal(h.requests.length, 4)
})

test('a tab leaving for sign-in sends nothing, and the page it comes back to times the open from the first page’s start', async () => {
  const before = harness({}, { now: 350 })
  before.timer.loaded()
  before.placeholders(1)
  before.timer.leaving() // at 350, off to Estiva ID
  before.advance(60_000)
  await flush()
  assert.equal(before.requests.length, 0, 'nothing sent from the page that left')
  assert.deepEqual(before.carriedOut(), { how: 'new-tab', start: 0 })

  // Back 380 ms after the first page started: on this page's clock, that start was at -380.
  const after = harness({}, { how: 'new-tab', carried: { how: 'new-tab', start: -380 } })
  after.timer.loaded()
  after.placeholders(2)
  after.advance(900)
  after.placeholders(0) // at 900
  after.advance(1000)
  await flush()
  assert.deepEqual(after.bodies().map((b) => [b.how, b.waitMs, b.ready]), [['new-tab', 1280, 'placeholder-gone']])
})

test('a reload that passes through sign-in is still a reload', async () => {
  const h = harness({}, { how: 'new-tab', carried: { how: 'reload', start: -200 } })
  h.timer.loaded()
  h.placeholders(1)
  h.advance(300)
  h.placeholders(0)
  h.advance(1000)
  await flush()
  assert.deepEqual(h.bodies().map((b) => [b.how, b.waitMs]), [['reload', 500]])
})

test('leaving for sign-in after the page was ready carries nothing', async () => {
  const h = harness()
  h.timer.loaded()
  h.placeholders(1)
  h.advance(300)
  h.placeholders(0)
  h.advance(1000)
  h.timer.leaving()
  await flush()
  assert.equal(h.requests.length, 1)
  assert.equal(h.carriedOut(), undefined)
})

test('a page load that drew a saved picture sends when it showed beside the wait, from the same start', async () => {
  const h = harness({ picture: () => 120 }, { carried: { how: 'new-tab', start: -300 } })
  h.timer.loaded()
  h.placeholders(1)
  h.advance(2000)
  h.placeholders(0) // the live page, at 2000
  h.advance(1000)
  await flush()
  assert.deepEqual(h.bodies(), [
    { release: 'ded93b9c', screen: 'issue', how: 'new-tab', waitMs: 2300, ready: 'placeholder-gone', pictureMs: 420 },
  ])
})

test('no saved picture, and every open inside the app, sends no picture number', async () => {
  let shown: number | undefined
  const h = harness({ picture: () => shown })
  h.timer.loaded()
  h.placeholders(1)
  h.advance(300)
  h.placeholders(0)
  h.advance(1000)
  shown = 40 // a picture an earlier load drew is not an open inside the app's
  h.timer.opened()
  h.placeholders(1)
  h.advance(300)
  h.placeholders(0)
  h.advance(1000)
  await flush()
  assert.deepEqual(h.bodies().map((b) => 'pictureMs' in b), [false, false])
})

/** A tab's clock and its `sessionStorage`, which is all a sign-in pass touches. */
function tabPage(storage: Map<string, string>, timeOrigin: number, now: number) {
  const win = {
    document: {} as TimedWindow['document'],
    performance: { now: () => now, timeOrigin, getEntriesByType: () => [] },
    MutationObserver: class {} as unknown as TimedWindow['MutationObserver'],
    sessionStorage: {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => void storage.set(k, v),
      removeItem: (k: string) => void storage.delete(k),
    },
  } satisfies TimedWindow
  return browserPage(win)
}

test('a real tab carries the open across the sign-in pass once, and only if the pass was quick', () => {
  const storage = new Map<string, string>()
  // The first page started at 1,000,000 and leaves 350 ms in.
  tabPage(storage, 1_000_000, 350).carry?.({ how: 'new-tab', start: 0 })
  // The page it comes back to started 30 ms after that: the first page's start is 380 ms before its own.
  const back = tabPage(storage, 1_000_380, 0)
  assert.deepEqual(back.carried?.(), { how: 'new-tab', start: -380 })
  assert.equal(back.carried?.(), undefined, 'taken once: the tab’s next page is its own open')

  tabPage(storage, 2_000_000, 300).carry?.({ how: 'reload', start: 0 })
  assert.equal(tabPage(storage, 2_000_300 + 60_000, 0).carried?.(), undefined, 'a pass that took a minute is not carried')

  storage.set('estiva.pageTimer.carried', '{not json')
  assert.equal(tabPage(storage, 3_000_000, 0).carried?.(), undefined)

  // A coarse clock: the next page seems to start 40 ms before the leave.
  tabPage(storage, 4_000_000, 300).carry?.({ how: 'new-tab', start: 0 })
  assert.deepEqual(tabPage(storage, 4_000_260, 0).carried?.(), { how: 'new-tab', start: -260 })
})

test('a page load is still timed when the tab’s storage is blocked', async () => {
  const h = harness({}, { how: 'reload' })
  const timer = createPageTimer({
    ...h.options,
    page: { ...h.options.page, carried: () => { throw new Error('SecurityError: storage blocked') } },
  })
  timer.loaded()
  h.placeholders(1)
  h.advance(400)
  h.placeholders(0)
  h.advance(1000)
  await flush()
  assert.deepEqual(h.bodies().map((b) => [b.how, b.waitMs]), [['reload', 400]])
})

test('an open carried from inside the app sees the placeholders the new page drew before the timer started', async () => {
  const h = harness({}, { carried: { how: 'in-app', start: -300 } })
  h.setPlaceholders(2) // drawn at boot, before loaded()
  h.timer.loaded()
  h.advance(500)
  h.placeholders(0)
  h.advance(1000)
  await flush()
  assert.deepEqual(h.bodies().map((b) => [b.how, b.waitMs, b.ready]), [['in-app', 800, 'placeholder-gone']])
})

test('a page load sends when it read its copy, first asked the relay and had its first answer, from the same start as the wait', async () => {
  const h = harness(
    { picture: () => 900, steps: () => ({ copy: 500, ask: 700, answer: 1600 }) },
    { carried: { how: 'new-tab', start: -300 } },
  )
  h.timer.loaded()
  h.placeholders(1)
  h.advance(2000)
  h.placeholders(0)
  h.advance(1000)
  await flush()
  assert.deepEqual(h.bodies(), [
    {
      release: 'ded93b9c',
      screen: 'issue',
      how: 'new-tab',
      waitMs: 2300,
      ready: 'placeholder-gone',
      pictureMs: 1200,
      copyMs: 800,
      askMs: 1000,
      answerMs: 1900,
    },
  ])
})

test('a step not reached, past the live page, or on an open inside the app is not sent', async () => {
  const h = harness({ steps: () => ({ copy: 100, answer: 5000 }) })
  h.timer.loaded()
  h.placeholders(1)
  h.advance(400)
  h.placeholders(0)
  h.advance(1000)
  h.timer.opened()
  h.placeholders(1)
  h.advance(300)
  h.placeholders(0)
  h.advance(1000)
  await flush()
  assert.deepEqual(
    h.bodies().map((b) => [b.how, b.copyMs, 'askMs' in b, 'answerMs' in b]),
    [
      ['new-tab', 100, false, false],
      ['in-app', undefined, false, false],
    ],
  )
})

test('a page load sends the relay’s last answer before it was ready, named by the app from the ready time it is given', async () => {
  const answers = [300, 900, 1700, 2600]
  const h = harness({ steps: (ready) => ({ answer: 300, last: Math.max(...answers.filter((t) => t <= ready)) }) })
  h.timer.loaded()
  h.placeholders(1)
  h.advance(2000)
  h.placeholders(0) // ready at 2000; the answer at 2600 came in the quiet spell after
  h.advance(1000)
  await flush()
  assert.deepEqual(h.bodies().map((b) => [b.waitMs, b.answerMs, b.lastMs]), [[2000, 300, 1700]])
})

test('steps the app cannot read leave the wait to be sent without them', async () => {
  const h = harness({
    steps: () => {
      throw new Error('no marks in this browser')
    },
  })
  h.timer.loaded()
  h.placeholders(1)
  h.advance(400)
  h.placeholders(0)
  h.advance(1000)
  await flush()
  assert.deepEqual(h.bodies().map((b) => [b.waitMs, 'copyMs' in b]), [[400, false]])
})

test('a picture number later than the live page is not sent', async () => {
  const h = harness({ picture: () => 5000 })
  h.timer.loaded()
  h.placeholders(1)
  h.advance(400)
  h.placeholders(0)
  h.advance(1000)
  await flush()
  assert.equal('pictureMs' in (h.bodies()[0] ?? {}), false)
})

// Where the wait went (record a-page-open-timing-also-carries-where-its-wait-went-and-a-move-inside-the-app-sends-it-too).

const SPENT = ['spentSignInMs', 'spentCodeMs', 'spentCopyMs', 'spentIdMs', 'spentRelayMs', 'spentWorkMs'] as const
const spentOf = (body: Record<string, unknown>) => Object.fromEntries(SPENT.map((k) => [k, body[k]]))
const addsUp = (body: Record<string, unknown>) => SPENT.reduce((sum, k) => sum + (body[k] as number), 0)

test('a page load sends six steps that add up to the wait, each overlapping moment in the first step it belongs to, and the two counts', async () => {
  const h = harness({ steps: () => ({ copy: 500 }), tally: { kept: () => true, held: () => ({ had: 'some', letGo: true }) } }, { now: 300 })
  h.timer.loaded() // the code ran by 300
  h.placeholders(1)
  h.advance(250) // 550
  const relayA = waitingOn('relay')
  h.advance(50) // 600
  const idA = waitingOn('id')
  h.advance(50) // 650
  relayA()
  h.advance(50) // 700
  const idB = waitingOn('id')
  h.advance(200) // 900
  idB()
  h.advance(100) // 1000: a relay read wholly inside Estiva ID's wait
  const relayB = waitingOn('relay')
  h.advance(200)
  relayB() // 1200
  h.advance(200)
  idA() // 1400
  h.advance(100)
  const relayC = waitingOn('relay') // 1500
  h.advance(200)
  relayC() // 1700
  h.advance(300)
  h.placeholders(0) // ready at 2000
  h.advance(1000)
  await flush()
  const body = h.bodies()[0] as Record<string, unknown>
  assert.equal(body.waitMs, 2000)
  assert.deepEqual(spentOf(body), {
    spentSignInMs: 0,
    spentCodeMs: 300,
    spentCopyMs: 200,
    spentIdMs: 800,
    spentRelayMs: 250,
    spentWorkMs: 450,
  })
  assert.equal(addsUp(body), body.waitMs)
  assert.equal(body.idAsks, 2)
  assert.equal(body.relayAsks, 3)
  assert.equal(body.kept, true)
  assert.equal(body.copyHad, 'some')
  assert.equal(body.copyLetGo, true)
})

test('a move inside the app sends its steps too: no sign-in, code or copy, and a request already in flight counts its time from the click but not in the count', async () => {
  const h = harness({ tally: { kept: () => false } })
  h.timer.loaded()
  h.placeholders(1)
  h.advance(100)
  h.placeholders(0)
  h.advance(1000) // the page load is sent; now 1100
  const before = waitingOn('relay')
  h.advance(400) // 1500: the click
  h.timer.opened()
  h.placeholders(1)
  h.advance(300)
  before() // 1800
  const id = waitingOn('id')
  h.advance(500)
  id() // 2300
  h.advance(200)
  h.placeholders(0) // ready at 2500
  h.advance(1000)
  await flush()
  const body = h.bodies()[1] as Record<string, unknown>
  assert.equal(body.how, 'in-app')
  assert.equal(body.waitMs, 1000)
  assert.deepEqual(spentOf(body), {
    spentSignInMs: 0,
    spentCodeMs: 0,
    spentCopyMs: 0,
    spentIdMs: 500,
    spentRelayMs: 300,
    spentWorkMs: 200,
  })
  assert.equal(body.idAsks, 1)
  assert.equal(body.relayAsks, 0)
  assert.equal('kept' in body, false)
})

test('an open carried across the sign-in pass counts the pass as sign-in', async () => {
  const h = harness({ tally: {} }, { now: 300, carried: { how: 'new-tab', start: -4000 } })
  h.timer.loaded()
  h.placeholders(1)
  h.advance(700)
  h.placeholders(0) // ready at 1000
  h.advance(1000)
  await flush()
  const body = h.bodies()[0] as Record<string, unknown>
  assert.equal(body.waitMs, 5000)
  assert.equal(body.spentSignInMs, 4000)
  assert.equal(body.spentCodeMs, 300)
  assert.equal(body.spentWorkMs, 700)
  assert.equal(addsUp(body), 5000)
})

test('a request whose end was never told stops counting as a wait once it began over a minute before the open', async () => {
  const h = harness({ tally: {} })
  h.timer.loaded()
  h.placeholders(1)
  h.advance(100)
  h.placeholders(0)
  h.advance(1000) // the page load is sent; now 1100
  waitingOn('relay') // never ended
  h.advance(61_000)
  h.timer.opened()
  h.placeholders(1)
  h.advance(400)
  h.placeholders(0)
  h.advance(1000)
  await flush()
  const body = h.bodies()[1] as Record<string, unknown>
  assert.equal(body.spentRelayMs, 0)
  assert.equal(body.spentWorkMs, 400)
})

// The slowest relay request (record a-page-open-timing-also-carries-its-slowest-relay-request).

const SLOWEST = ['slowestRelayMs', 'slowestRelayLane', 'slowestRelayBeforeLive', 'slowestRelayKinds'] as const
const slowestOf = (body: Record<string, unknown>) =>
  Object.fromEntries(SLOWEST.filter((k) => k in body).map((k) => [k, body[k]]))

test('a page load sends its slowest relay request: how long it waited, its kind, whether it waited for the connection, and the kinds it asked, sorted once each', async () => {
  const h = harness({ tally: {} })
  h.timer.loaded()
  h.placeholders(1)
  const web = waitingOn('relay', { lane: 'web', kinds: [9] })
  h.advance(300)
  web() // 300
  const live = waitingOn('relay', { lane: 'live', beforeLive: true, kinds: [30851, 9, 9, 1059] })
  const id = waitingOn('id')
  h.advance(3600)
  id()
  live() // 3900: the slowest, overlapping Estiva ID's wait
  const info = waitingOn('relay', { lane: 'info' })
  h.advance(100)
  info()
  h.advance(300)
  h.placeholders(0) // ready at 4300
  h.advance(1000)
  await flush()
  const body = h.bodies()[0] as Record<string, unknown>
  assert.equal(body.waitMs, 4300)
  assert.deepEqual(slowestOf(body), {
    slowestRelayMs: 3600,
    slowestRelayLane: 'live',
    slowestRelayBeforeLive: true,
    slowestRelayKinds: [9, 1059, 30851],
  })
})

test('the slowest relay request counts only its wait inside the open: one already waiting at the click from the click, one still waiting at ready until ready', async () => {
  const h = harness({ tally: {} })
  h.timer.loaded()
  h.placeholders(1)
  h.advance(100)
  h.placeholders(0)
  h.advance(1000) // the page load is sent; now 1100
  const before = waitingOn('relay', { lane: 'catch-up', beforeLive: false, kinds: [9] }) // 5 s before the click
  h.advance(5000) // 6100: the click
  h.timer.opened()
  h.placeholders(1)
  h.advance(800)
  before() // 6900: 800 ms inside the open
  const after = waitingOn('relay', { lane: 'web', kinds: [1059] })
  h.advance(900)
  h.placeholders(0) // ready at 7800, `after` still waiting: 900 ms inside the open
  h.advance(1000)
  after()
  await flush()
  const body = h.bodies()[1] as Record<string, unknown>
  assert.equal(body.waitMs, 1700)
  assert.deepEqual(slowestOf(body), { slowestRelayMs: 900, slowestRelayLane: 'web', slowestRelayKinds: [1059] })
})

test('a slowest relay request sends only what the list allows: no kind of request off the list, no kinds when it names more than twelve, nothing but numbers among them', async () => {
  for (const [ask, expected] of [
    [{ lane: 'plantedlane', beforeLive: true, kinds: [9] }, { slowestRelayMs: 500 }],
    [{ lane: 'live', kinds: Array.from({ length: 13 }, (_, i) => i) }, { slowestRelayMs: 500, slowestRelayLane: 'live' }],
    [
      { lane: 'web', kinds: [9, 'plantedaddress', { '#h': ['plantedteam'] }, 70_000, 1.5], ids: ['plantedid'] },
      { slowestRelayMs: 500, slowestRelayLane: 'web', slowestRelayKinds: [9] },
    ],
    [undefined, { slowestRelayMs: 500 }],
  ] as const) {
    const h = harness({ tally: {} })
    h.timer.loaded()
    h.placeholders(1)
    const done = waitingOn('relay', ask)
    h.advance(500)
    done()
    h.placeholders(0)
    h.advance(1000)
    await flush()
    const body = h.bodies()[0] as Record<string, unknown>
    assert.deepEqual(slowestOf(body), expected)
    assert.doesNotMatch(JSON.stringify(body), /planted/)
    h.timer.stop()
  }
})

test('an open that waited on no relay request sends no slowest one', async () => {
  const h = harness({ tally: {} })
  h.timer.loaded()
  h.placeholders(1)
  const id = waitingOn('id')
  h.advance(500)
  id()
  h.placeholders(0)
  h.advance(1000)
  await flush()
  assert.deepEqual(slowestOf(h.bodies()[0] as Record<string, unknown>), {})
})

test('an app that keeps no tally sends none of it, whatever requests it makes', async () => {
  const h = harness({ steps: () => ({ copy: 50 }) })
  h.timer.loaded()
  h.placeholders(1)
  const id = waitingOn('id')
  h.advance(500)
  id()
  h.placeholders(0)
  h.advance(1000)
  await flush()
  const body = h.bodies()[0] as Record<string, unknown>
  for (const k of [...SPENT, 'idAsks', 'relayAsks', 'kept']) assert.equal(k in body, false, k)
})

// The page's freezes (record a-page-open-timing-also-carries-its-longest-freeze).

/** What a body says of freezes. */
const freezesIn = (body: Record<string, unknown>) =>
  Object.fromEntries(Object.entries(body ?? {}).filter(([key]) => /freeze|frozen/i.test(key)))

/** The harness's page, reporting `told` as its freezes; a test adds to the list as the browser would. */
function freezing(told: { start: number; ms: number }[], start: Parameters<typeof harness>[1] = {}) {
  const h = harness({}, start)
  ;(h.options.page as { freezes?: () => unknown }).freezes = () => told
  return h
}

test('an open sends its longest freeze, when that began from the open’s start, and all of them together, each clipped to the open', async () => {
  const told = [
    { start: 900, ms: 300.4 }, // 200 ms of it before the click at 1100
    { start: 1500, ms: 2200.7 },
    { start: 4900, ms: 500 }, // 400 ms of it after ready at 5000
    { start: 6000, ms: 9000 }, // after the open
  ]
  const h = freezing(told, { now: 1100 })
  h.timer.opened()
  h.placeholders(2)
  h.advance(3900)
  h.placeholders(0) // at 5000
  h.advance(1000)
  await flush()
  assert.equal(h.bodies()[0]?.waitMs, 3900)
  assert.deepEqual(freezesIn(h.bodies()[0]), { longestFreezeMs: 2200, longestFreezeAtMs: 400, frozenMs: 2401 })
})

test('an open with no freeze says so with zeros, and a browser that does not report them sends none of the three', async () => {
  for (const [h, said] of [
    [freezing([]), { longestFreezeMs: 0, frozenMs: 0 }],
    [harness(), {}],
  ] as const) {
    h.timer.loaded()
    h.placeholders(1)
    h.advance(500)
    h.placeholders(0)
    h.advance(1000)
    await flush()
    assert.deepEqual(freezesIn(h.bodies()[0]), said)
  }
})

test('an open the person leaves by clicking during a freeze carries it, though the browser tells it only as the click ends', async () => {
  const told: { start: number; ms: number }[] = []
  const h = freezing(told)
  h.timer.loaded()
  h.placeholders(1)
  h.advance(4000)
  h.timer.opened()
  told.push({ start: 500, ms: 4300 }) // the click was handled at 4000, inside it
  h.advance(0)
  await flush()
  assert.equal(h.bodies()[0]?.ready, 'left')
  assert.deepEqual(freezesIn(h.bodies()[0]), { longestFreezeMs: 3500, longestFreezeAtMs: 500, frozenMs: 3500 })
})

test('an open left by a click still goes, once, when the page then is hidden or leaves for sign-in before the click is over, and one leaving says nothing of freezes it cannot know yet', async () => {
  for (const [away, said] of [
    ['hide', { longestFreezeMs: 700, longestFreezeAtMs: 500, frozenMs: 700 }],
    ['leaving', {}],
  ] as const) {
    const h = freezing([{ start: 500, ms: 700 }])
    h.timer.loaded()
    h.placeholders(1)
    h.advance(2000)
    h.timer.opened()
    if (away === 'leaving') h.timer.leaving()
    else h.hide()
    await flush()
    h.advance(5000)
    await flush()
    const loads = h.bodies().filter((body) => body.how === 'new-tab')
    assert.deepEqual(loads.map((body) => body.ready), ['left'], away)
    assert.deepEqual(freezesIn(loads[0]), said, away)
  }
})

test('a second move in the same click does not send the first open before its freeze is told', async () => {
  const told: { start: number; ms: number }[] = []
  const h = freezing(told)
  h.timer.loaded()
  h.placeholders(1)
  h.advance(4000)
  h.timer.opened()
  h.timer.opened()
  told.push({ start: 500, ms: 4300 })
  h.advance(0)
  await flush()
  assert.equal(h.bodies().find((body) => body.how === 'new-tab')?.longestFreezeMs, 3500)
})

test('an open carried across the sign-in pass says nothing of freezes: those of the page it began on are not known', async () => {
  const h = freezing([{ start: 100, ms: 300 }], { carried: { how: 'new-tab', start: -3000 } })
  h.timer.loaded()
  h.placeholders(1)
  h.advance(500)
  h.placeholders(0)
  h.advance(1000)
  await flush()
  assert.equal(h.bodies()[0]?.waitMs, 3500)
  assert.deepEqual(freezesIn(h.bodies()[0]), {})
})

test('a tab hidden while loading sends its open at once, with the freezes reported so far', async () => {
  const h = freezing([{ start: 200, ms: 700 }])
  h.timer.loaded()
  h.placeholders(1)
  h.advance(1000)
  h.hide()
  await flush()
  assert.deepEqual(freezesIn(h.bodies()[0]), { longestFreezeMs: 700, longestFreezeAtMs: 200, frozenMs: 700 })
})

test('a real tab knows its freezes from before the timer started and one that ended just now, and has none to tell in a browser that does not report them', () => {
  const windowWith = (supported: string[]) => {
    let waiting: { startTime: number; duration: number }[] = []
    class Observer {
      static supportedEntryTypes = supported
      observe({ type, buffered }: { type: string; buffered: boolean }) {
        if (type === 'longtask' && buffered) waiting = [{ startTime: 400, duration: 2000 }]
      }
      takeRecords() {
        return waiting.splice(0)
      }
    }
    const win = { performance: { now: () => 5000 }, PerformanceObserver: Observer } as unknown as TimedWindow
    const page = browserPage(win) as { freezes?: () => unknown }
    return { page, end: (startTime: number, duration: number) => waiting.push({ startTime, duration }) }
  }
  const chromium = windowWith(['navigation', 'longtask'])
  chromium.end(3000, 1500)
  const both = [{ start: 400, ms: 2000 }, { start: 3000, ms: 1500 }]
  assert.deepEqual(chromium.page.freezes?.(), both)
  assert.deepEqual(chromium.page.freezes?.(), both, 'still there for the next open')
  assert.equal(windowWith(['navigation']).page.freezes, undefined)
})
