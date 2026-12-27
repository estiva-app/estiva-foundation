/**
 * PEE-5 — the socket's behaviour, against a fake relay.
 *
 * The done-when is "reaches `live`, survives a forced disconnect with
 * subscriptions restored, and survives a token renewal without dropping". Each
 * of those is a test here; the live half is a browser probe, since signing a
 * 22242 needs a real user token.
 *
 * The fake relay is deliberately faithful to three behaviours read out of
 * `crates/buzz-*` rather than imagined, because all three present as a healthy
 * socket that delivers nothing:
 *
 *   * AUTH arrives unprompted, immediately on connect
 *   * a refused AUTH leaves the socket **open** and every later REQ is answered
 *     `CLOSED … auth-required`
 *   * a second AUTH on an authenticated connection is refused
 */
import { beforeEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { KIND } from '../dist/index.js'
import type { ReconcileOutcome, SignedEvent, UnsignedEvent } from '../dist/index.js'
import { createLiveRelay, Negentropy, NegentropySet, parseFrame, toWebSocketUrl, type SocketLike } from '../dist/index.js'

/*
  Two helpers vitest provided and `node:test` does not, written out rather than
  pulled in. The package's whole argument for staying thin is that a dependency
  has to earn itself, and a spy plus a poll do not.
*/
function fn<A extends unknown[], R>(impl?: (...args: A) => R) {
  const calls: A[] = []
  const spy = (...args: A): R => {
    calls.push(args)
    return impl?.(...args) as R
  }
  return Object.assign(spy, { calls })
}

/** Poll until `assertion` stops throwing, or give up. Replaces vitest's waitFor. */
async function waitFor(assertion: () => void, { timeout = 2000, interval = 5 } = {}): Promise<void> {
  const deadline = Date.now() + timeout
  for (;;) {
    try {
      assertion()
      return
    } catch (error) {
      if (Date.now() > deadline) throw error
      await new Promise((resolve) => setTimeout(resolve, interval))
    }
  }
}


const PUBKEY = 'a'.repeat(64)
const CHALLENGE = 'c'.repeat(64)

/** A fake socket that records what was sent and can be driven from the test. */
class FakeSocket implements SocketLike {
  static all: FakeSocket[] = []
  sent: unknown[][] = []
  closed = false
  onopen: SocketLike['onopen'] = null
  onmessage: SocketLike['onmessage'] = null
  onclose: SocketLike['onclose'] = null
  onerror: SocketLike['onerror'] = null

  readonly url: string

  // An explicit field rather than a parameter property: this repo builds with
  // `erasableSyntaxOnly`, under which `constructor(readonly url: string)` is a
  // type error. `vitest` does not care and `tsc -b` does — and `tsc -b` runs
  // only on a push to main, so the difference is a broken deploy rather than a
  // red PR.
  constructor(url: string) {
    this.url = url
    FakeSocket.all.push(this)
  }

  send(data: string) {
    if (this.closed) throw new Error('send on a closed socket')
    this.sent.push(JSON.parse(data))
  }

  close() {
    this.closed = true
  }

  /** Drive the client: open, then hand it a challenge exactly as Buzz does. */
  open() {
    this.onopen?.call(null, {})
  }

  deliver(frame: unknown) {
    this.onmessage?.call(null, { data: JSON.stringify(frame) })
  }

  drop() {
    this.closed = true
    this.onclose?.call(null, {})
  }

  /** Frames of one verb, in order. */
  sentOf(verb: string) {
    return this.sent.filter((f) => f[0] === verb)
  }

  get authEvent(): SignedEvent | undefined {
    return this.sentOf('AUTH')[0]?.[1] as SignedEvent | undefined
  }
}

/** A signer that stamps an id and a pubkey, standing in for `/sign`. */
function fakeSigner() {
  let n = 0
  const calls: { unsigned: UnsignedEvent; token: string; expectedPubkey: string }[] = []
  const sign = fn(
    async (unsigned: UnsignedEvent, token: string, expectedPubkey: string): Promise<SignedEvent> => {
      calls.push({ unsigned, token, expectedPubkey })
      return { ...unsigned, pubkey: expectedPubkey, id: `evt-${n++}`, sig: 'f'.repeat(128) }
    },
  )
  return { sign, calls }
}

interface HarnessOptions {
  credential?: () => { accessToken: string; pubkey: string } | null
  backoff?: { baseMs: number; maxMs: number; jitter: () => number }
  /** The client's own clock on the fake one too (it stamps AUTH with the real time otherwise). */
  fakeNow?: boolean
}

function harness(opts: HarnessOptions = {}) {
  const { sign, calls } = fakeSigner()
  const states: string[] = []
  // A fake clock: timers are collected rather than run, so backoff costs no
  // wall time and a test says explicitly when the next attempt happens.
  type Timer = { fn: () => void; due: number; cleared: boolean }
  const timers: Timer[] = []
  let clock = 0
  const relay = createLiveRelay({
    url: 'https://relay.test',
    getCredential: opts.credential ?? (() => ({ accessToken: 'tok-1', pubkey: PUBKEY })),
    sign,
    onState: (s) => states.push(s),
    socketFactory: (url) => new FakeSocket(url),
    setTimer: (fn, ms) => {
      const timer = { fn, due: clock + ms, cleared: false }
      timers.push(timer)
      return timer
    },
    clearTimer: (handle) => {
      ;(handle as Timer).cleared = true
    },
    backoff: opts.backoff ?? { baseMs: 1, maxMs: 2, jitter: () => 0 },
    ...(opts.fakeNow ? { now: () => clock } : {}),
  })
  return {
    relay,
    states,
    signCalls: calls,
    sign,
    /** Run the pending reconnect, if one is scheduled. */
    runReconnect: () => timers.shift()?.fn(),
    /** Move the clock on by `ms`, running every live timer that falls due. */
    advance: (ms: number) => {
      clock += ms
      for (;;) {
        const due = timers
          .filter((t) => t.due <= clock)
          .sort((a, b) => a.due - b.due)[0]
        if (!due) return
        timers.splice(timers.indexOf(due), 1)
        if (!due.cleared) due.fn()
      }
    },
    socket: (i = 0) => FakeSocket.all[i] as FakeSocket,
    latest: () => FakeSocket.all[FakeSocket.all.length - 1] as FakeSocket,
  }
}

/** Connect and authenticate, the happy path, returning the live socket. */
async function reachLive(h: ReturnType<typeof harness>) {
  const s = h.latest()
  s.open()
  s.deliver(['AUTH', CHALLENGE])
  await waitFor(() => assert.notEqual(s.authEvent, undefined))
  s.deliver(['OK', s.authEvent?.id, true, ''])
  return s
}

beforeEach(() => {
  FakeSocket.all = []
})

describe('the URL', () => {
  it('converts an https relay origin to wss', () => {
    assert.equal(toWebSocketUrl('https://estiva.estiva.app'), 'wss://estiva.estiva.app')
    assert.equal(toWebSocketUrl('http://localhost:3000'), 'ws://localhost:3000')
  })

  it('leaves a ws-scheme URL alone and strips a trailing slash', () => {
    assert.equal(toWebSocketUrl('wss://estiva.estiva.app/'), 'wss://estiva.estiva.app')
    assert.equal(toWebSocketUrl('ws://localhost:3000'), 'ws://localhost:3000')
  })
})

describe('frame parsing', () => {
  it('reads every verb the relay sends', () => {
    assert.deepEqual(parseFrame(JSON.stringify(['AUTH', CHALLENGE])), {
      type: 'AUTH',
      challenge: CHALLENGE,
    })
    assert.deepEqual(parseFrame(JSON.stringify(['OK', 'id', false, 'nope'])), {
      type: 'OK',
      eventId: 'id',
      accepted: false,
      message: 'nope',
    })
    assert.deepEqual(parseFrame(JSON.stringify(['EOSE', 'sub'])), { type: 'EOSE', subId: 'sub' })
    assert.deepEqual(parseFrame(JSON.stringify(['CLOSED', 'sub', 'why'])), {
      type: 'CLOSED',
      subId: 'sub',
      message: 'why',
    })
    assert.deepEqual(parseFrame(JSON.stringify(['NOTICE', 'hi'])), { type: 'NOTICE', message: 'hi' })
  })

  it('ignores anything malformed rather than throwing', () => {
    // A relay that grows a frame must not be able to take the socket down.
    for (const raw of ['', 'not json', '{}', '[]', '[1,2]', JSON.stringify(['NEWVERB', 1])]) {
      assert.equal(parseFrame(raw).type, 'OTHER')
    }
    assert.equal(parseFrame(undefined).type, 'OTHER')
  })
})

describe('reaching live', () => {
  it('answers the challenge with a kind:22242 and goes live', async () => {
    const h = harness()
    const s = await reachLive(h)

    const auth = s.authEvent as SignedEvent
    assert.equal(auth.kind, KIND.RELAY_AUTH)
    assert.ok(auth.tags.some((t: string[]) => t.length === 2 && t[0] === 'challenge' && t[1] === CHALLENGE))
    // An origin, no path, no trailing slash — `nip42_expected_relay_url` is
    // `{scheme}://{tenant.host()}` and nothing else.
    assert.ok(auth.tags.some((t: string[]) => t.length === 2 && t[0] === 'relay' && t[1] === 'wss://relay.test'))
    assert.equal(h.relay.state(), 'live')
    assert.deepEqual(h.states, ['authenticating', 'live'])
  })

  it('passes expectedPubkey to the signer', async () => {
    // `/sign` signs as the token's subject whatever it is handed, so a mismatch
    // comes back 200 with an event authored by somebody else. The guard is the
    // only thing that catches it.
    const h = harness()
    await reachLive(h)
    assert.equal(h.signCalls[0]?.expectedPubkey, PUBKEY)
    assert.equal(h.signCalls[0]?.unsigned.pubkey, '')
  })

  it('stamps created_at in seconds, inside the relay’s ±60s window', async () => {
    const h = harness()
    const s = await reachLive(h)
    const createdAt = (s.authEvent as SignedEvent).created_at
    assert.ok((Math.abs(createdAt - Math.floor(Date.now() / 1000))) < (5))
  })
})

describe('subscriptions', () => {
  it('opens a subscription registered before the socket is live', async () => {
    const h = harness()
    const events: SignedEvent[] = []
    h.relay.subscribe([{ kinds: [9] }], (e) => events.push(e))

    const s = await reachLive(h)
    assert.equal((s.sentOf('REQ')).length, 1)

    const subId = s.sentOf('REQ')[0]?.[1] as string
    s.deliver(['EVENT', subId, { id: 'e1', kind: 9 }])
    assert.equal((events).length, 1)
  })

  it('restores every subscription after a reconnect', async () => {
    // The silent half of a reconnect: the socket comes back and the app hears
    // nothing again, because the REQs were lost with the old connection.
    const h = harness()
    h.relay.subscribe([{ kinds: [9] }], () => {})
    h.relay.subscribe([{ kinds: [7] }], () => {})
    const first = await reachLive(h)
    assert.equal((first.sentOf('REQ')).length, 2)

    first.drop()
    assert.equal(h.relay.state(), 'reconnecting')
    h.runReconnect()

    const second = h.latest()
    assert.notEqual(second, first)
    const reauthed = await reachLive(h)
    assert.equal((reauthed.sentOf('REQ')).length, 2)
    assert.deepEqual(reauthed.sentOf('REQ').map((f) => f[2]), [{ kinds: [9] }, { kinds: [7] }])
  })

  it('routes each event only to its own subscription', async () => {
    const h = harness()
    const nine: SignedEvent[] = []
    const seven: SignedEvent[] = []
    h.relay.subscribe([{ kinds: [9] }], (e) => nine.push(e))
    h.relay.subscribe([{ kinds: [7] }], (e) => seven.push(e))
    const s = await reachLive(h)

    const [reqA, reqB] = s.sentOf('REQ')
    s.deliver(['EVENT', reqA?.[1], { id: 'e1', kind: 9 }])
    s.deliver(['EVENT', reqB?.[1], { id: 'e2', kind: 7 }])
    assert.deepEqual(nine.map((e) => e.id), ['e1'])
    assert.deepEqual(seven.map((e) => e.id), ['e2'])
  })

  it('closes a subscription and stops delivering to it', async () => {
    const h = harness()
    const seen: SignedEvent[] = []
    const sub = h.relay.subscribe([{ kinds: [9] }], (e) => seen.push(e))
    const s = await reachLive(h)
    const subId = s.sentOf('REQ')[0]?.[1] as string

    sub.close()
    assert.equal(s.sentOf('CLOSE')[0]?.[1], subId)
    s.deliver(['EVENT', subId, { id: 'e1', kind: 9 }])
    assert.equal((seen).length, 0)

    sub.close() // idempotent
    assert.equal((s.sentOf('CLOSE')).length, 1)
  })

  it('does not re-open a closed subscription on reconnect', async () => {
    const h = harness()
    const sub = h.relay.subscribe([{ kinds: [9] }], () => {})
    h.relay.subscribe([{ kinds: [7] }], () => {})
    const first = await reachLive(h)
    sub.close()

    first.drop()
    h.runReconnect()
    const second = await reachLive(h)
    assert.equal((second.sentOf('REQ')).length, 1)
    assert.deepEqual(second.sentOf('REQ')[0]?.[2], { kinds: [7] })
  })

  it('reports EOSE and a relay-side CLOSED to the subscriber', async () => {
    const h = harness()
    const onEose = fn()
    const onClosed = fn()
    h.relay.subscribe([{ kinds: [9] }], () => {}, { onEose, onClosed })
    const s = await reachLive(h)
    const subId = s.sentOf('REQ')[0]?.[1] as string

    s.deliver(['EOSE', subId])
    assert.equal(onEose.calls.length, 1)
    // A refusal asking again cannot fix (a rate-limited one is asked again).
    s.deliver(['CLOSED', subId, 'restricted: not a member of this team'])
    assert.deepEqual(onClosed.calls.at(-1), ['restricted: not a member of this team'])
  })
})

describe('a relay too busy to answer a read', () => {
  it('asks again quietly and delivers what the relay then sends', async () => {
    const h = harness()
    const onEvent = fn()
    const onClosed = fn()
    h.relay.subscribe([{ kinds: [9] }], onEvent, { onClosed })
    const s = await reachLive(h)
    const subId = s.sentOf('REQ')[0]?.[1] as string

    s.deliver(['CLOSED', subId, 'error: relay busy'])
    assert.equal(onClosed.calls.length, 0, 'the app is not told, so it keeps what it shows')
    assert.equal(s.sentOf('REQ').length, 1, 'not before the backoff')

    h.runReconnect()
    assert.deepEqual(s.sentOf('REQ')[1], ['REQ', subId, { kinds: [9] }])
    s.deliver(['EVENT', subId, { id: 'e1' }])
    assert.deepEqual(onEvent.calls, [[{ id: 'e1' }]])
  })

  it('tells the subscriber "error: relay busy" once four quiet retries are spent', async () => {
    const h = harness()
    const onClosed = fn()
    h.relay.subscribe([{ kinds: [9] }], () => {}, { onClosed })
    const s = await reachLive(h)
    const subId = s.sentOf('REQ')[0]?.[1] as string

    for (let retry = 0; retry < 4; retry++) {
      s.deliver(['CLOSED', subId, 'error: relay busy'])
      h.runReconnect()
    }
    assert.equal(s.sentOf('REQ').length, 5)
    assert.equal(onClosed.calls.length, 0)

    s.deliver(['CLOSED', subId, 'error: relay busy'])
    assert.deepEqual(onClosed.calls, [['error: relay busy']])
    assert.equal(s.sentOf('REQ').length, 5, 'no fifth retry')
  })

  it('starts the count again after the relay answers in full', async () => {
    const h = harness()
    const onClosed = fn()
    h.relay.subscribe([{ kinds: [9] }], () => {}, { onClosed })
    const s = await reachLive(h)
    const subId = s.sentOf('REQ')[0]?.[1] as string

    for (let retry = 0; retry < 4; retry++) {
      s.deliver(['CLOSED', subId, 'error: relay busy'])
      h.runReconnect()
    }
    s.deliver(['EOSE', subId])
    s.deliver(['CLOSED', subId, 'error: relay busy'])
    h.runReconnect()
    assert.equal(onClosed.calls.length, 0)
    assert.equal(s.sentOf('REQ').length, 6)
  })

  it('does not ask again for a read cut off for running too long', async () => {
    const h = harness()
    const onClosed = fn()
    h.relay.subscribe([{ kinds: [9] }], () => {}, { onClosed })
    const s = await reachLive(h)
    const subId = s.sentOf('REQ')[0]?.[1] as string

    s.deliver(['CLOSED', subId, 'error: query timed out'])
    h.runReconnect()
    assert.deepEqual(onClosed.calls, [['error: query timed out']])
    assert.equal(s.sentOf('REQ').length, 1)
  })

  it('does not re-open a subscription closed while it waited', async () => {
    const h = harness()
    const sub = h.relay.subscribe([{ kinds: [9] }], () => {})
    const s = await reachLive(h)
    const subId = s.sentOf('REQ')[0]?.[1] as string

    s.deliver(['CLOSED', subId, 'error: relay busy'])
    sub.close()
    h.runReconnect()
    assert.equal(s.sentOf('REQ').length, 1)
  })
})

describe('a relay that rate-limits this person (two tabs opening at once)', () => {
  // buzz's own words past its per-person frame quota (ALO-13).
  const LIMITED = 'rate-limited: quota exceeded; retry in 2s'
  const FILTERS = [{ kinds: [9], '#h': ['team-1'] }, { kinds: [1111], limit: 50 }]
  // The default backoff's shape, with the jitter at its low end: the busy
  // waits are 500, 1000, 2000 and 4000 ms, and a rate-limited one is never
  // shorter than buzz's 5 s window.
  const BACKOFF = { baseMs: 1_000, maxMs: 30_000, jitter: () => 0 }

  async function limitedHarness() {
    const h = harness({ backoff: BACKOFF })
    const onEvent = fn()
    const onClosed = fn()
    const sub = h.relay.subscribe(FILTERS, onEvent, { onClosed })
    const s = await reachLive(h)
    const subId = s.sentOf('REQ')[0]?.[1] as string
    return { h, s, sub, subId, onEvent, onClosed }
  }

  it('asks again for the same read, under the same id, once the 5 s window has passed', async () => {
    const { h, s, subId, onEvent, onClosed } = await limitedHarness()

    s.deliver(['CLOSED', subId, LIMITED])
    assert.equal(onClosed.calls.length, 0, 'the app is not told, so it keeps what it shows')
    h.advance(4_999)
    assert.equal(s.sentOf('REQ').length, 1, 'not inside the window, where it would be refused again')

    h.advance(1)
    assert.deepEqual(s.sentOf('REQ')[1], ['REQ', subId, ...FILTERS])
    s.deliver(['EVENT', subId, { id: 'e1' }])
    assert.deepEqual(onEvent.calls, [[{ id: 'e1' }]], 'live updates arrive again')
  })

  it('waits out a fresh window again after a second refusal', async () => {
    const { h, s, subId } = await limitedHarness()

    s.deliver(['CLOSED', subId, LIMITED])
    h.advance(5_000)
    s.deliver(['CLOSED', subId, LIMITED])
    h.advance(4_999)
    assert.equal(s.sentOf('REQ').length, 2, 'still inside the second window')
    h.advance(1)
    assert.deepEqual(s.sentOf('REQ')[2], ['REQ', subId, ...FILTERS])
  })

  it('tells a one-shot read that asked not to wait at once, so it can ask elsewhere', async () => {
    const h = harness({ backoff: BACKOFF })
    const onClosed = fn()
    h.relay.subscribe(FILTERS, fn(), { onClosed, retryRateLimited: false })
    const s = await reachLive(h)
    const subId = s.sentOf('REQ')[0]?.[1] as string

    s.deliver(['CLOSED', subId, LIMITED])
    assert.deepEqual(onClosed.calls, [[LIMITED]])
    h.advance(60_000)
    assert.equal(s.sentOf('REQ').length, 1, 'not asked again over the socket')
  })

  it('keeps the shorter busy wait for a relay that says it is busy', async () => {
    const { h, s, subId } = await limitedHarness()

    s.deliver(['CLOSED', subId, 'error: relay busy'])
    h.advance(500)
    assert.deepEqual(s.sentOf('REQ')[1], ['REQ', subId, ...FILTERS])
  })

  it('tells the subscriber the relay\'s reason once four quiet retries are spent', async () => {
    const { h, s, subId, onClosed } = await limitedHarness()

    for (let retry = 0; retry < 4; retry++) {
      s.deliver(['CLOSED', subId, LIMITED])
      h.advance(60_000)
    }
    assert.equal(s.sentOf('REQ').length, 5)
    assert.equal(onClosed.calls.length, 0)

    s.deliver(['CLOSED', subId, LIMITED])
    assert.deepEqual(onClosed.calls, [[LIMITED]])
    h.advance(60_000)
    assert.equal(s.sentOf('REQ').length, 5, 'no fifth retry')
  })

  it('sends nothing when the app closes the subscription while it waits', async () => {
    const { h, s, sub, subId } = await limitedHarness()

    s.deliver(['CLOSED', subId, LIMITED])
    sub.close()
    h.advance(60_000)
    assert.equal(s.sentOf('REQ').length, 1)
    assert.deepEqual(s.sent[s.sent.length - 1], ['CLOSE', subId], 'the CLOSE is the last frame')
  })

  it('asks once, not twice, when the socket reconnects while it waits', async () => {
    const { h, s, subId } = await limitedHarness()

    s.deliver(['CLOSED', subId, LIMITED])
    h.relay.reconnect()
    const restored = await reachLive(h)
    assert.notEqual(restored, s)
    h.advance(60_000)
    assert.deepEqual(restored.sentOf('REQ'), [['REQ', subId, ...FILTERS]])
  })
})

describe('authentication failures', () => {
  it('reconnects when the relay refuses the auth event', async () => {
    // Relay-side this connection is now AuthState::Failed and stays OPEN,
    // refusing every REQ forever. Keeping it would be a socket that looks
    // healthy and delivers nothing.
    const h = harness()
    const s = h.latest()
    s.open()
    s.deliver(['AUTH', CHALLENGE])
    await waitFor(() => assert.notEqual(s.authEvent, undefined))

    s.deliver(['OK', s.authEvent?.id, false, 'auth-required: verification failed'])
    assert.equal(h.relay.state(), 'reconnecting')
  })

  it('gives up after repeated refusals rather than looping forever', async () => {
    // A missing 22242 grant or a clock more than 60s out fails identically
    // every time. `failed` is terminal on purpose; a relay that is merely down
    // never reaches it.
    const h = harness()
    for (let i = 0; i < 3; i++) {
      const s = h.latest()
      s.open()
      s.deliver(['AUTH', CHALLENGE])
      await waitFor(() => assert.notEqual(s.authEvent, undefined))
      s.deliver(['OK', s.authEvent?.id, false, 'auth-required: verification failed'])
      if (h.relay.state() === 'reconnecting') h.runReconnect()
    }
    assert.equal(h.relay.state(), 'failed')
  })

  it('reconnects when a REQ is refused for want of auth', async () => {
    const h = harness()
    h.relay.subscribe([{ kinds: [9] }], () => {})
    const s = await reachLive(h)
    const subId = s.sentOf('REQ')[0]?.[1] as string

    s.deliver(['CLOSED', subId, 'auth-required: authenticate before subscribing'])
    assert.equal(h.relay.state(), 'reconnecting')
  })

  it('does not count a signing failure against the give-up cap', async () => {
    // An expired token or a network blip is not the relay refusing us, and it
    // fixes itself on the next attempt.
    // vitest's `mockRejectedValue`, written out: the signer rejects rather than
    // signing, which is an expired token or a network blip and not the relay
    // refusing us.
    const sign = () => Promise.reject(new Error('POST /sign failed: 401'))
    const states: string[] = []
    const timers: (() => void)[] = []
    const relay = createLiveRelay({
      url: 'wss://relay.test',
      getCredential: () => ({ accessToken: 'stale', pubkey: PUBKEY }),
      sign,
      onState: (s) => states.push(s),
      socketFactory: (url) => new FakeSocket(url),
      setTimer: (fn) => timers.push(fn),
      clearTimer: () => {},
      backoff: { baseMs: 1, maxMs: 2, jitter: () => 0 },
    })

    for (let i = 0; i < 4; i++) {
      const s = FakeSocket.all[FakeSocket.all.length - 1] as FakeSocket
      s.open()
      s.deliver(['AUTH', CHALLENGE])
      await waitFor(() => assert.equal(relay.state(), 'reconnecting'))
      timers.shift()?.()
    }
    assert.notEqual(relay.state(), 'failed')
  })

  it('waits rather than failing when nobody is signed in', async () => {
    const h = harness({ credential: () => null })
    const s = h.latest()
    s.open()
    s.deliver(['AUTH', CHALLENGE])
    assert.equal(s.authEvent, undefined)
    assert.equal(h.relay.state(), 'reconnecting')
  })
})

describe('token rotation', () => {
  it('does not touch a live socket when the access token is renewed', async () => {
    // The relay authenticated a *pubkey*, by checking a signature. It never saw
    // the Estiva ID token. A renewal issues a new token for the same keypair,
    // so nothing the relay verified has changed — and a second AUTH would be
    // refused with "already authenticated" anyway.
    let token = 'tok-1'
    const { sign } = fakeSigner()
    const relay = createLiveRelay({
      url: 'wss://relay.test',
      getCredential: () => ({ accessToken: token, pubkey: PUBKEY }),
      sign,
      socketFactory: (url) => new FakeSocket(url),
      setTimer: () => 0,
      clearTimer: () => {},
    })
    const s = FakeSocket.all[0] as FakeSocket
    s.open()
    s.deliver(['AUTH', CHALLENGE])
    await waitFor(() => assert.notEqual(s.authEvent, undefined))
    s.deliver(['OK', s.authEvent?.id, true, ''])
    assert.equal(relay.state(), 'live')

    token = 'tok-2'
    assert.equal(relay.state(), 'live')
    assert.equal(s.closed, false)
    assert.equal((s.sentOf('AUTH')).length, 1)
  })

  it('signs with the token held at reconnect time, not the one it started with', async () => {
    let token = 'tok-1'
    const h = harness({ credential: () => ({ accessToken: token, pubkey: PUBKEY }) })
    const first = await reachLive(h)

    token = 'tok-2'
    first.drop()
    h.runReconnect()
    await reachLive(h)

    assert.deepEqual(h.signCalls.map((c) => c.token), ['tok-1', 'tok-2'])
  })
})

describe('reconnect(), for a network the socket cannot detect', () => {
  it('drops a socket that still claims to be open and builds a new one', async () => {
    // The case with no `onclose`: the peer became unreachable but the
    // connection is still OPEN, so nothing in the client would ever fire. Only
    // the browser's own `online`/`offline` events know, and they call this.
    const h = harness()
    const first = await reachLive(h)
    assert.equal(h.relay.state(), 'live')

    h.relay.reconnect()
    assert.equal(first.closed, true)
    const second = h.latest()
    assert.notEqual(second, first)
  })

  it('restores subscriptions on the new socket', async () => {
    const h = harness()
    h.relay.subscribe([{ kinds: [9] }], () => {})
    await reachLive(h)

    h.relay.reconnect()
    const restored = await reachLive(h)
    assert.equal((restored.sentOf('REQ')).length, 1)
  })

  it('connects immediately rather than waiting out the backoff', async () => {
    // Coming back online should not sit through a delay that may have grown to
    // half a minute while there was no network to reach.
    const h = harness()
    const first = await reachLive(h)
    first.drop()
    assert.equal(h.relay.state(), 'reconnecting')

    const before = FakeSocket.all.length
    h.relay.reconnect()
    // A new socket exists without any timer having been run.
    assert.equal(FakeSocket.all.length, before + 1)
  })

  it('does nothing once the relay is closed for good', () => {
    const h = harness()
    h.relay.close()
    const before = FakeSocket.all.length
    h.relay.reconnect()
    assert.equal((FakeSocket.all).length, before)
  })
})

describe('shutting down', () => {
  it('stops reconnecting once closed', async () => {
    const h = harness()
    const s = await reachLive(h)
    h.relay.close()
    assert.equal(s.closed, true)

    const before = FakeSocket.all.length
    h.runReconnect()
    assert.equal((FakeSocket.all).length, before)
  })

  it('ignores frames from a socket it has already replaced', async () => {
    // A dropped socket can still deliver a buffered frame. Acting on it would
    // reconnect a second time on top of the attempt already scheduled.
    const h = harness()
    const first = await reachLive(h)
    first.drop()
    h.runReconnect()
    const second = h.latest()

    first.deliver(['AUTH', 'stale-challenge'])
    assert.equal((second.sentOf('AUTH')).length, 0)
  })
})

/*
  THE-5 — NIP-77 reconciliation over the live socket. The relay side here is
  the same negentropy code playing the relay; negentropy.test.ts checks it
  against an independent implementation, and the production probe against
  the relay itself.
*/
describe('reconcile (NIP-77)', () => {
  const id = (n: number) => n.toString(16).padStart(64, '0')
  const held = [1, 2, 3, 4].map((n) => ({ id: id(n), created_at: 1_000 + n }))
  /** The relay holds 2, 3, 4 and a new 5: the copy needs 5 and holds a gone 1. */
  const relaySet = [2, 3, 4, 5].map((n) => ({ id: id(n), created_at: 1_000 + n }))

  /** Answer every NEG-OPEN / NEG-MSG the client has sent since `from`, as a relay holding `set`. */
  function serve(s: FakeSocket, set: { id: string; created_at: number }[], from = 0) {
    const relaySide = new Map<string, Negentropy>()
    let answered = from
    return () => {
      const frames = s.sent.slice(answered)
      answered = s.sent.length
      for (const frame of frames) {
        const subId = frame[1] as string
        if (frame[0] === 'NEG-OPEN') {
          const storage = new NegentropySet()
          for (const item of set) storage.insert(item.created_at, item.id)
          relaySide.set(subId, new Negentropy(storage, 0))
          const reply = relaySide.get(subId)!.reconcile(frame[3] as string, () => {}, () => {})
          s.deliver(['NEG-MSG', subId, reply ?? '61'])
        } else if (frame[0] === 'NEG-MSG') {
          const reply = relaySide.get(subId)!.reconcile(frame[2] as string, () => {}, () => {})
          s.deliver(['NEG-MSG', subId, reply ?? '61'])
        }
      }
    }
  }

  it('opens with the filter and what the copy holds, and resolves what it is missing and what is gone', async () => {
    const h = harness()
    const s = await reachLive(h)
    const outcome = h.relay.reconcile({ kinds: [9], '#h': ['team'] }, held)
    const open = s.sentOf('NEG-OPEN')[0]!
    assert.deepEqual(open[2], { kinds: [9], '#h': ['team'] })
    assert.equal(typeof open[3], 'string')
    const step = serve(s, relaySet)
    step()
    step()
    assert.deepEqual(await outcome, { ok: true, need: [id(5)], have: [id(1)] })
    assert.equal(s.sentOf('NEG-CLOSE').length, 1, 'closed on the relay when done')
    assert.equal(s.sentOf('EVENT').length, 0, 'nothing the copy holds is uploaded')
  })

  it('waits for the socket to be live before opening, like a subscription', async () => {
    const h = harness()
    const outcome = h.relay.reconcile({ kinds: [9] }, held)
    const s = await reachLive(h)
    assert.equal(s.sentOf('NEG-OPEN').length, 1)
    const step = serve(s, relaySet)
    step()
    step()
    assert.equal((await outcome).ok, true)
  })

  it('a relay that calls the question too big says how big it may be', async () => {
    const h = harness()
    const s = await reachLive(h)
    const outcome = h.relay.reconcile({ kinds: [1] }, held)
    const message = 'blocked: this question matches more than 100000 events; split it with since and until'
    s.deliver(['NEG-ERR', s.sentOf('NEG-OPEN')[0]![1], message])
    assert.deepEqual(await outcome, { ok: false, reason: 'blocked', message, max: 100000 })
  })

  it('a relay that does not know NEG-OPEN, and says so in a NOTICE, means asking again', async () => {
    const h = harness()
    const s = await reachLive(h)
    const outcome = h.relay.reconcile({ kinds: [1] }, held)
    s.deliver(['NOTICE', 'ERROR: bad msg: unknown cmd'])
    const result = await outcome
    assert.equal(result.ok === false ? result.reason : 'ok', 'unsupported')
  })

  it('a relay that never answers ends as timed out, and the reconciliation is closed', async () => {
    const h = harness()
    const s = await reachLive(h)
    let settled = false
    const outcome = h.relay.reconcile({ kinds: [1] }, held, { timeoutMs: 1_000 })
    void outcome.then(() => (settled = true))
    h.advance(999)
    await Promise.resolve()
    assert.equal(settled, false)
    h.advance(1)
    const result = await outcome
    assert.equal(result.ok === false ? result.reason : 'ok', 'timeout')
    assert.equal(s.sentOf('NEG-CLOSE').length, 1)
  })

  it('a relay slow to compare while it answers other questions is waited for, not given up on', async () => {
    const h = harness({ fakeNow: true })
    const s = await reachLive(h)
    let settled = false
    const outcome = h.relay.reconcile({ kinds: [9] }, held, { timeoutMs: 1_000 })
    void outcome.then(() => (settled = true))
    // Building a big set: another question is answered meanwhile, this one only after three timeouts' worth.
    h.advance(600)
    s.deliver(['EOSE', 'another-read'])
    h.advance(900)
    s.deliver(['NOTICE', 'something else'])
    h.advance(900)
    await Promise.resolve()
    assert.equal(settled, false, 'still waiting while the relay answers on the socket')
    assert.equal(s.sentOf('NEG-CLOSE').length, 0)
    const step = serve(s, relaySet)
    step()
    step()
    assert.deepEqual(await outcome, { ok: true, need: [id(5)], have: [id(1)] })
  })

  it('a slow comparison still ends once the relay goes quiet, and at most a bounded wait after its timeout', async () => {
    const h = harness({ fakeNow: true })
    const s = await reachLive(h)
    const quiet = h.relay.reconcile({ kinds: [9] }, held, { timeoutMs: 1_000 })
    let quietDone = false
    void quiet.then(() => (quietDone = true))
    h.advance(500)
    s.deliver(['EOSE', 'another-read'])
    h.advance(500) // the first wait ends with a frame since: waits on
    await Promise.resolve()
    assert.equal(quietDone, false, 'a frame since its wait began keeps it open')
    h.advance(1_000) // nothing since: ends
    await new Promise((r) => setImmediate(r))
    assert.equal(quietDone, true, 'nothing since its wait began ends it at its timeout')
    const result = await quiet
    assert.equal(result.ok === false ? result.reason : 'ok', 'timeout')

    // The relay's slow bound is 20 s past the timeout; a socket that never stops talking still ends there.
    const chatty = h.relay.reconcile({ kinds: [1] }, held, { timeoutMs: 1_000 })
    let settled = false
    void chatty.then(() => (settled = true))
    for (let waited = 0; waited < 20_500; waited += 500) {
      s.deliver(['NOTICE', 'keeps talking'])
      h.advance(500)
      await Promise.resolve()
    }
    assert.equal(settled, false, 'still waiting just before its timeout and the slow bound')
    s.deliver(['NOTICE', 'keeps talking'])
    h.advance(500)
    const capped = await chatty
    assert.equal(capped.ok === false ? capped.reason : 'ok', 'timeout', 'ends at its timeout and the slow bound, not later')
  })

  it('a relay that never lets the socket in ends the reconciliation as timed out', async () => {
    const h = harness()
    const outcome = h.relay.reconcile({ kinds: [9] }, held, { timeoutMs: 1_000 })
    h.advance(1_000)
    const result = await outcome
    assert.equal(result.ok === false ? result.reason : 'ok', 'timeout')
  })

  it('a NOTICE about something else leaves a reconciliation running', async () => {
    const h = harness()
    const s = await reachLive(h)
    const outcome = h.relay.reconcile({ kinds: [9] }, held)
    s.deliver(['NOTICE', 'invalid message: bad filter in another request'])
    const step = serve(s, relaySet)
    step()
    step()
    assert.deepEqual(await outcome, { ok: true, need: [id(5)], have: [id(1)] })
  })

  it('a rate-limited open is asked again after the wait, not handed back', async () => {
    const h = harness()
    const s = await reachLive(h)
    const outcome = h.relay.reconcile({ kinds: [9] }, held)
    s.deliver(['NEG-ERR', s.sentOf('NEG-OPEN')[0]![1], 'rate-limited: slow down'])
    assert.equal(s.sentOf('NEG-OPEN').length, 1)
    h.advance(6_000)
    assert.equal(s.sentOf('NEG-OPEN').length, 2)
    const step = serve(s, relaySet, s.sent.length - 1)
    step()
    step()
    assert.deepEqual(await outcome, { ok: true, need: [id(5)], have: [id(1)] })
  })

  it('a rate-limited open is handed back at once when the caller asks not to retry, and nothing is sent again', async () => {
    const h = harness()
    const s = await reachLive(h)
    let outcome: ReconcileOutcome | undefined
    void h.relay.reconcile({ kinds: [9] }, held, { retryRateLimited: false }).then((result) => (outcome = result))
    s.deliver(['NEG-ERR', s.sentOf('NEG-OPEN')[0]![1], 'rate-limited: slow down'])
    await Promise.resolve()
    assert.deepEqual(outcome, { ok: false, reason: 'refused', message: 'rate-limited: slow down' })
    h.advance(60_000)
    assert.equal(s.sentOf('NEG-OPEN').length, 1)
  })

  it('a socket lost mid-way starts the reconciliation again on the next one', async () => {
    const h = harness()
    const first = await reachLive(h)
    const outcome = h.relay.reconcile({ kinds: [9] }, held)
    assert.equal(first.sentOf('NEG-OPEN').length, 1)
    first.drop()
    h.advance(10) // the reconnect's backoff, well inside the reconciliation's own clock
    const second = await reachLive(h)
    assert.equal(second.sentOf('NEG-OPEN').length, 1, 'opened again on the new socket')
    const step = serve(second, relaySet)
    step()
    step()
    assert.deepEqual(await outcome, { ok: true, need: [id(5)], have: [id(1)] })
  })
})

// What a read on the live connection tells the page's open tally about itself
// (record a-page-open-timing-also-carries-its-slowest-relay-request).
describe('the open tally hears what kind of relay request waits', () => {
  const KEY = Symbol.for('estiva.open-tally')
  function listen() {
    const heard: { kind: string; ask: unknown; ended: boolean }[] = []
    ;(globalThis as Record<symbol, unknown>)[KEY] = {
      waiting(kind: string, ask: unknown) {
        const entry = { kind, ask, ended: false }
        heard.push(entry)
        return () => {
          entry.ended = true
        }
      },
    }
    return heard
  }
  const unlisten = () => delete (globalThis as Record<symbol, unknown>)[KEY]

  it('a subscription asked before the socket is live says so, with the kinds its filters name and no other part of them', async () => {
    const heard = listen()
    try {
      const h = harness()
      h.relay.subscribe([{ kinds: [9, 1059], '#h': ['plantedteam'] }, { kinds: [30851], authors: ['plantedauthor'] }], () => {})
      const s = await reachLive(h)
      h.relay.subscribe([{ kinds: [7] }], () => {})
      const relay = heard.filter((x) => x.kind === 'relay')
      assert.deepEqual(relay[0]?.ask, { lane: 'live', beforeLive: true, kinds: [9, 1059, 30851] })
      assert.deepEqual(relay[1]?.ask, { lane: 'live', beforeLive: false, kinds: [7] })
      assert.doesNotMatch(JSON.stringify(heard), /planted/)
      const subId = s.sentOf('REQ')[0]?.[1] as string
      s.deliver(['EOSE', subId])
      assert.equal(relay[0]?.ended, true)
    } finally {
      unlisten()
    }
  })

  it('a catch-up says it is one, and whether the socket was live when it was asked', async () => {
    const heard = listen()
    try {
      const h = harness()
      void h.relay.reconcile({ kinds: [9], '#h': ['plantedteam'] }, [])
      await reachLive(h)
      void h.relay.reconcile({ kinds: [1111] }, [])
      const relay = heard.filter((x) => x.kind === 'relay')
      assert.deepEqual(relay[0]?.ask, { lane: 'catch-up', beforeLive: true, kinds: [9] })
      assert.deepEqual(relay[1]?.ask, { lane: 'catch-up', beforeLive: false, kinds: [1111] })
      assert.doesNotMatch(JSON.stringify(heard), /planted/)
    } finally {
      unlisten()
    }
  })
})
