/**
 * 4fdfb448 — the socket reader, moved from Peek: what goes on the wire for a read and a catch-up, and when a read is
 * handed back to go over HTTP. Peek's own suite (`src/nostr/socketRead.test.ts`) runs the same reader with Peek's
 * frame shaper and numbers; this one runs it with an app's numbers passed in and no shaper, as Ship would.
 *
 * A fake live client records each REQ and NEG-OPEN; a hand-held clock runs the reader's and the pacer's timers.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { ReconcileOutcome, RelayState, SignedEvent } from '@estiva-app/protocol'
import {
  EOSE_TIMEOUT_MS,
  MAX_FILTERS_PER_REQ,
  MAX_REQS_IN_FLIGHT,
  createSocketReader,
  type LiveClient,
  type SocketReaderOptions,
  type SocketReaderPacing,
} from '../dist/index.js'

const ME = 'a'.repeat(64)
const RELAY = 'wss://relay'
const PACING: SocketReaderPacing = { perWindow: 20, windowMs: 6_000, aheadReserve: 5, spillPerMinute: 60, aheadSpillPerMinute: 10 }

function fakeClock() {
  let at = 0
  let next = 0
  const pending = new Map<number, { run: () => void; due: number }>()
  const settle = () => new Promise((resolve) => setImmediate(resolve))
  return {
    now: () => at,
    setTimer(run: () => void, ms: number) {
      pending.set(++next, { run, due: at + ms })
      return next
    },
    clearTimer(handle: unknown) {
      pending.delete(handle as number)
    },
    settle,
    async advance(ms: number) {
      const until = at + ms
      for (;;) {
        const due = [...pending].filter(([, t]) => t.due <= until).sort((a, b) => a[1].due - b[1].due)[0]
        if (!due) break
        pending.delete(due[0])
        at = due[1].due
        due[1].run()
        await settle()
      }
      at = until
      await settle()
    },
  }
}

interface Sub {
  filters: Record<string, unknown>[]
  onEvent: (event: SignedEvent) => void
  onEose?: () => void
  onClosed?: (reason: string) => void
  closed: boolean
}

function fakeClient() {
  const subs: Sub[] = []
  const reconciles: { filter: Record<string, unknown>; outcome: (value: ReconcileOutcome) => void }[] = []
  const client = {
    state: (): RelayState => 'live',
    onState: () => () => {},
    relay: {
      subscribe(filters: Record<string, unknown>[], onEvent: (event: SignedEvent) => void, options: Partial<Sub> = {}) {
        const sub: Sub = { filters, onEvent, ...options, closed: false }
        subs.push(sub)
        return { close: () => void (sub.closed = true) }
      },
      reconcile(filter: Record<string, unknown>) {
        return new Promise<ReconcileOutcome>((outcome) => reconciles.push({ filter, outcome }))
      },
    },
  } as unknown as LiveClient
  return { client, subs, reconciles }
}

const event = (id: string, h: string, created_at = 1) =>
  ({ id: id.padStart(64, '0'), kind: 9, pubkey: ME, created_at, tags: [['h', h]], content: '', sig: '' }) as SignedEvent

function readerOn(clock: ReturnType<typeof fakeClock>, client: LiveClient, extra: Partial<SocketReaderOptions> = {}) {
  const requests: { verb: string; filters: Record<string, unknown>[]; refused: string | null }[] = []
  const budget = { paused: 0, noteRateLimited: () => 0, pausedForMs: () => budget.paused }
  const read = createSocketReader({
    getClient: (url) => (url === RELAY ? client : null),
    currentPubkey: () => ME,
    budget,
    httpBudget: { pausedForMs: () => 0 },
    pacing: PACING,
    onRequest: (verb, filters, refused) => requests.push({ verb, filters, refused }),
    now: clock.now,
    setTimer: clock.setTimer,
    clearTimer: clock.clearTimer,
    ...extra,
  })
  return { read, requests, budget }
}

test(`sends at most ${MAX_FILTERS_PER_REQ} filters a REQ, merges the answers, and closes each REQ at EOSE`, async () => {
  const clock = fakeClock()
  const { client, subs } = fakeClient()
  const { read, requests } = readerOn(clock, client)
  const filters = Array.from({ length: 23 }, (_, i) => ({ kinds: [9], '#h': [`t${i}`] }))

  const answer = read(RELAY, filters, ME)
  await clock.settle()
  assert.deepEqual(
    subs.map((sub) => sub.filters.length),
    [10, 10, 3],
  )
  subs[0].onEvent(event('1', 't0'))
  subs[1].onEvent(event('1', 't0'))
  subs[1].onEvent(event('2', 't12'))
  for (const sub of subs) sub.onEose?.()

  assert.deepEqual(await answer, { ok: true, events: [event('1', 't0'), event('2', 't12')] })
  assert.ok(subs.every((sub) => sub.closed))
  assert.deepEqual(
    requests.map((r) => [r.verb, r.filters.length, r.refused]),
    [
      ['REQ', 10, null],
      ['REQ', 10, null],
      ['REQ', 3, null],
    ],
  )
})

test("one-filter reads asked in the same moment share a REQ, and each gets only what its own filter matches", async () => {
  const clock = fakeClock()
  const { client, subs } = fakeClient()
  const { read } = readerOn(clock, client)

  const a = read(RELAY, [{ kinds: [9], '#h': ['a'] }], ME)
  const b = read(RELAY, [{ kinds: [9], '#h': ['b'] }], ME)
  await clock.settle()
  assert.equal(subs.length, 1)
  assert.equal(subs[0].filters.length, 2)
  subs[0].onEvent(event('1', 'a'))
  subs[0].onEvent(event('2', 'b'))
  subs[0].onEose?.()

  assert.deepEqual((await a)?.events, [event('1', 'a')])
  assert.deepEqual((await b)?.events, [event('2', 'b')])
})

test("a read wider than the app's window goes over HTTP: the reader hands it back without sending a REQ", async () => {
  const clock = fakeClock()
  const { client, subs } = fakeClient()
  const { read } = readerOn(clock, client)
  const filters = Array.from({ length: (PACING.perWindow + 1) * MAX_FILTERS_PER_REQ }, (_, i) => ({ kinds: [9], '#h': [`t${i}`] }))

  assert.equal(await read(RELAY, filters, ME), null)
  assert.equal(subs.length, 0)
})

test('a REQ naming only teams the reader is not in answers nothing, as /query does, not an error', async () => {
  const clock = fakeClock()
  const { client, subs } = fakeClient()
  const { read, requests } = readerOn(clock, client)

  const answer = read(RELAY, [{ kinds: [9], '#h': ['private'] }, { kinds: [9], '#h': ['other'] }], ME)
  await clock.settle()
  subs[0].onClosed?.('restricted: not a channel member')

  assert.deepEqual(await answer, { ok: true, events: [] })
  assert.equal(requests[0].refused, null)
})

test('a REQ refused for quota goes over HTTP and pauses the socket; the refusal is reported with its reason', async () => {
  const clock = fakeClock()
  const { client, subs } = fakeClient()
  const noted: string[] = []
  const full: number[] = []
  const { read, requests } = readerOn(clock, client, {
    budget: { noteRateLimited: (reason: string) => (noted.push(reason), 0), pausedForMs: () => 0 },
    relayFull: (ms) => full.push(ms),
  })

  const answer = read(RELAY, [{ kinds: [9], '#h': ['a'] }, { kinds: [9], '#h': ['b'] }], ME)
  await clock.settle()
  subs[0].onClosed?.('rate-limited: quota exceeded, retry in 3s')

  assert.equal(await answer, null)
  assert.deepEqual(noted, ['rate-limited: quota exceeded, retry in 3s'])
  assert.deepEqual(full, [3_000])
  assert.deepEqual(requests[0].refused, 'rate-limited: quota exceeded, retry in 3s')
})

test('a REQ with no EOSE is closed and handed back to go over HTTP', async () => {
  const clock = fakeClock()
  const { client, subs } = fakeClient()
  const { read } = readerOn(clock, client)

  const answer = read(RELAY, [{ kinds: [9], '#h': ['a'] }, { kinds: [9], '#h': ['b'] }], ME)
  await clock.settle()
  await clock.advance(EOSE_TIMEOUT_MS)

  assert.equal(await answer, null)
  assert.equal(subs[0].closed, true)
})

test("a catch-up sends one NEG-OPEN, waits out a short quota pause first, and reports the relay's answer", async () => {
  const clock = fakeClock()
  const { client, reconciles } = fakeClient()
  const answered: boolean[] = []
  const { read, requests, budget } = readerOn(clock, client, { onAnswered: (ok) => answered.push(ok) })
  budget.paused = 2_000

  const outcome = read.reconcile!(RELAY, { kinds: [9], '#h': ['a'] }, [], ME)
  await clock.settle()
  assert.equal(reconciles.length, 0)
  budget.paused = 0
  await clock.advance(2_000)
  assert.equal(reconciles.length, 1)
  reconciles[0].outcome({ ok: true, need: ['x'], have: [] })

  assert.deepEqual(await outcome, { ok: true, need: ['x'], have: [] })
  assert.deepEqual(answered, [true])
  assert.deepEqual(
    requests.map((r) => [r.verb, r.refused]),
    [['NEG-OPEN', null]],
  )
})

test("after a quota refusal, a catch-up goes out when the relay's window starts again, not when this tab's own window has room", async () => {
  // SPD-7: another app of the person's filled the relay's fixed 5 s window. The frames this tab sent before the relay
  // said "retry in 3s" are in that old window; counted on, they held the retry until they aged out of this tab's 6 s.
  const clock = fakeClock()
  const { client, reconciles } = fakeClient()
  let pausedUntil = 0
  const { read } = readerOn(clock, client, {
    budget: {
      noteRateLimited: () => ((pausedUntil = clock.now() + 3_000), 3_000),
      pausedForMs: () => Math.max(0, pausedUntil - clock.now()),
    },
  })
  const first = Array.from({ length: PACING.perWindow }, (_, i) => read.reconcile!(RELAY, { kinds: [9], '#h': [`t${i}`] }, [], ME))
  await clock.settle()
  // Every one on the wire at t=0, the in-flight limit allowing; the first is refused for quota, the rest answered.
  const refused = reconciles.shift()!
  let sent = 1
  while (sent < PACING.perWindow) {
    const batch = reconciles.splice(0)
    assert.ok(batch.length > 0, `only ${sent} of ${PACING.perWindow} comparisons went out at t=0`)
    sent += batch.length
    for (const r of batch) r.outcome({ ok: true, need: [], have: [] })
    await clock.settle()
  }
  refused.outcome({ ok: false, reason: 'refused', message: 'rate-limited: quota exceeded; retry in 3s' })
  await Promise.all(first)

  // The relay said 3 s, in whole seconds: the window is new by 4 s at the latest, and not before the relay's pause.
  const again = read.reconcile!(RELAY, { kinds: [9], '#h': ['t0'] }, [], ME)
  await clock.advance(3_999)
  assert.equal(reconciles.length, 0, 'nothing goes out into what may still be the old window')
  await clock.advance(1)
  assert.equal(reconciles.length, 1, 'the comparison is on the wire once the relay said its window starts again')
  reconciles[0].outcome({ ok: true, need: [], have: [] })
  assert.equal((await again).ok, true)
})

/** Reconciliations Buzz keeps open on one connection (`MAX_OPEN_PER_CONNECTION`, `neg.rs`); one more is refused. */
const RELAY_OPEN_COMPARISONS = 8

test("a slow comparison takes no place from the reads and comparisons a screen waits for, and no more open than the relay's 8", async () => {
  // b716f91d, 6 Dec: the relay compared a whole issue list for 1.4–4.3 s, and the small comparisons a reopened topic
  // waited for went out three at a time behind it.
  const clock = fakeClock()
  const { client, subs, reconciles } = fakeClient()
  const { read } = readerOn(clock, client)

  const slow = read.reconcile!(RELAY, { kinds: [30851] }, [], ME)
  await clock.settle()
  const reads = Array.from({ length: MAX_REQS_IN_FLIGHT }, (_, i) => read(RELAY, [{ kinds: [9], '#h': [`r${i}`] }], ME))
  const small = Array.from({ length: 4 }, (_, i) => read.reconcile!(RELAY, { kinds: [9], '#h': [`c${i}`] }, [], ME))
  await clock.settle()
  assert.equal(
    subs.reduce((n, sub) => n + sub.filters.length, 0),
    MAX_REQS_IN_FLIGHT,
    'every read is on the wire while the slow comparison is open',
  )
  assert.equal(reconciles.length, 5, 'the slow comparison and the four small ones are on the wire together')

  // Many more: never more open than the relay keeps, and each goes out as an earlier one is answered.
  const more = Array.from({ length: 10 }, (_, i) => read.reconcile!(RELAY, { kinds: [9], '#h': [`m${i}`] }, [], ME))
  await clock.settle()
  let answered = 0
  while (reconciles.length < 15) {
    assert.ok(reconciles.length - answered <= RELAY_OPEN_COMPARISONS, `${reconciles.length - answered} comparisons open at once`)
    const next = reconciles.slice(1).find((r) => !(r as { done?: true }).done) as (typeof reconciles)[number] & { done?: true }
    assert.ok(next, `only ${reconciles.length} of 15 comparisons went out`)
    next.done = true
    next.outcome({ ok: true, need: [], have: [] })
    answered += 1
    await clock.settle()
  }

  for (const sub of subs) sub.onEose?.()
  for (const r of reconciles) r.outcome({ ok: true, need: [], have: [] })
  await Promise.all([slow, ...reads, ...small, ...more])
})

test('a catch-up does not wait out a quota pause longer than the relay window: it says to ask plainly', async () => {
  const clock = fakeClock()
  const { client, reconciles } = fakeClient()
  const { read, budget } = readerOn(clock, client)
  budget.paused = 8_000

  assert.equal(read.canReconcile!(RELAY, ME), false)
  const outcome = await read.reconcile!(RELAY, { kinds: [9], '#h': ['a'] }, [], ME)

  assert.equal(outcome.ok, false)
  assert.equal(reconciles.length, 0)
})

test("a read for another relay or another person's socket is handed back to go over HTTP", async () => {
  const clock = fakeClock()
  const { client, subs } = fakeClient()
  const { read } = readerOn(clock, client)

  assert.equal(await read('wss://elsewhere', [{ kinds: [9] }], ME), null)
  assert.equal(await read(RELAY, [{ kinds: [9] }], 'b'.repeat(64)), null)
  assert.equal(subs.length, 0)
})
