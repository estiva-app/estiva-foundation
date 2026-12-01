/**
 * 4fdfb448 — when each question last had a whole answer, kept on the device (THE-22), moved from Peek with its tests.
 *
 * A Map stands in for `localStorage`; `reload` is a new page load on the same device. A hand-held clock runs the
 * write that happens when the copy has nothing to save.
 */
import { beforeEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { CAUGHT_UP_WRITE_AFTER_MS, createCaughtUpAt, type CaughtUpAt, type CaughtUpStorage, type CaughtUpTimers } from '../dist/index.js'

const RELAY = 'wss://relay'
const ME = 'a'.repeat(64)
const KEY = 'app.caughtUpAt'

function device() {
  const items = new Map<string, string>()
  const storage: CaughtUpStorage = {
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
  }
  let at = 0
  let timers: { at: number; run: () => void }[] = []
  const clock: CaughtUpTimers = {
    setTimeout(run, ms) {
      const timer = { at: at + ms, run }
      timers.push(timer)
      return timer
    },
    clearTimeout(handle) {
      timers = timers.filter((timer) => timer !== handle)
    },
  }
  const advance = (ms: number) => {
    at += ms
    for (const timer of timers.filter((t) => t.at <= at)) {
      timers = timers.filter((t) => t !== timer)
      timer.run()
    }
  }
  return { items, storage, clock, advance }
}

let here: ReturnType<typeof device>
let times: CaughtUpAt

/** The answer is noted, and the copy holding it is saved. */
function answered(filter: Record<string, unknown>, at: number) {
  times.noteCaughtUp(RELAY, ME, [filter], at)
  times.caughtUpSaved(times.caughtUpNoted())
}

describe('when a question last had a whole answer (THE-22)', () => {
  beforeEach(() => {
    here = device()
    times = createCaughtUpAt({ storageKey: KEY, storage: () => here.storage, timers: here.clock })
  })

  it('is asked only for what is newer after a reload, but compared in full when this page load asks it again', () => {
    answered({ kinds: [9], '#h': ['b', 'a'] }, 5_000)
    assert.equal(times.lastCaughtUp(RELAY, ME, { kinds: [9], '#h': ['a', 'b'] }), undefined)

    times.reload()
    assert.equal(times.lastCaughtUp(RELAY, ME, { '#h': ['a', 'b'], kinds: [9] }), 5_000)
    assert.equal(times.lastCaughtUp(RELAY, 'b'.repeat(64), { kinds: [9], '#h': ['a', 'b'] }), undefined)
  })

  it('is kept on the device under the key the app names', () => {
    answered({ kinds: [9], '#h': ['room'] }, 5_000)
    assert.deepEqual([...here.items.keys()], [KEY])

    const nextLoad = createCaughtUpAt({ storageKey: KEY, storage: () => here.storage, timers: here.clock })
    assert.equal(nextLoad.lastCaughtUp(RELAY, ME, { kinds: [9], '#h': ['room'] }), 5_000)
    const otherApp = createCaughtUpAt({ storageKey: 'other.caughtUpAt', storage: () => here.storage, timers: here.clock })
    assert.equal(otherApp.lastCaughtUp(RELAY, ME, { kinds: [9], '#h': ['room'] }), undefined)
  })

  it('a window of the last days is asked only for what is newer on every reload as it moves on; a wider one is not', () => {
    answered({ kinds: [9], '#h': ['room'], since: 1_000 }, 5_000)
    times.reload()
    assert.equal(times.lastCaughtUp(RELAY, ME, { kinds: [9], '#h': ['room'], since: 800 }), undefined)
    assert.equal(times.lastCaughtUp(RELAY, ME, { kinds: [9], '#h': ['room'], since: 1_200 }), 5_000)

    answered({ kinds: [9], '#h': ['room'], since: 1_200 }, 6_000)
    times.reload()
    assert.equal(times.lastCaughtUp(RELAY, ME, { kinds: [9], '#h': ['room'], since: 1_400 }), 6_000)
  })

  it('a tab closed before the copy saved the answer reopens comparing in full, not asking past what the copy holds', () => {
    answered({ kinds: [9], '#h': ['room'] }, 5_000)
    times.noteCaughtUp(RELAY, ME, [{ kinds: [9], '#h': ['room'] }], 6_000)
    const upTo = times.caughtUpNoted() - 1

    times.caughtUpSaved(upTo)
    times.reload()

    assert.equal(times.lastCaughtUp(RELAY, ME, { kinds: [9], '#h': ['room'] }), 5_000)
  })

  it('keeps the time when the copy had nothing new to save, but not while an answer still waits to be taken in', () => {
    times.noteCaughtUp(RELAY, ME, [{ kinds: [9], '#h': ['busy'] }], 5_000, () => false)
    here.advance(CAUGHT_UP_WRITE_AFTER_MS)
    times.reload()
    assert.equal(times.lastCaughtUp(RELAY, ME, { kinds: [9], '#h': ['busy'] }), undefined)

    times.noteCaughtUp(RELAY, ME, [{ kinds: [9], '#h': ['quiet'] }], 5_000, () => true)
    here.advance(CAUGHT_UP_WRITE_AFTER_MS)
    times.reload()
    assert.equal(times.lastCaughtUp(RELAY, ME, { kinds: [9], '#h': ['quiet'] }), 5_000)
  })

  it('forgets every question at sign-out: they name the teams and people this person follows', () => {
    answered({ kinds: [9], '#h': ['room'] }, 5_000)
    times.clear()
    times.reload()
    assert.equal(times.lastCaughtUp(RELAY, ME, { kinds: [9], '#h': ['room'] }), undefined)
    assert.equal(here.items.size, 0)
  })

  it('after a sign-out, an answer still on its way writes nothing back to the device', () => {
    times.noteCaughtUp(RELAY, ME, [{ kinds: [9], '#h': ['room'] }], 5_000, () => true)
    times.clear({ signOut: true })
    answered({ kinds: [9], '#h': ['late'] }, 6_000)
    here.advance(CAUGHT_UP_WRITE_AFTER_MS)
    assert.equal(here.items.size, 0)
  })
})
