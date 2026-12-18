/**
 * The HTTP bridge: the `accepted` rule, and a client that signs its own auth.
 *
 * `HTTP 200 {"accepted":false}` is a rejection that reads as a success, and it
 * is the failure no type and no status code catches. SPEC §5 states it and §9's
 * C3 makes it a conformance requirement; before SHA-3 the handling was written
 * out twice, once in Peek's browser bridge and once in Ship's `Relay`, which is
 * why `parsePublishResponse` is exported on its own — an app with its own
 * transport still shares the *interpretation of the answer*.
 *
 * The socket and the per-channel subscription manager are covered by
 * `live.test.ts` and `subscriptions.test.ts`, ported with the code itself out of
 * `peek-app/src/nostr/`. They go deeper than a second harness here would, so
 * this file stops at the bridge.
 */
import { mock, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  parsePublishResponse,
  parseQueryResponse,
  commandPayload,
  Relay,
  secretKeySigner,
  buildMessage,
} from '../dist/index.js'
// Read off the namespace, so the file still loads on a build without it.
import * as protocol from '../dist/index.js'

const CH = '24f5c271-3ed4-47f7-92e4-e9d6cf7f42d1'

// ── the `accepted` rule ────────────────────────────────────────────────────

test('HTTP 200 with accepted:false is a rejection, not a success', () => {
  const r = parsePublishResponse(200, JSON.stringify({ accepted: false, message: 'restricted: not a member' }))
  assert.equal(r.ok, false)
  assert.equal(r.duplicate, false)
  assert.equal(r.reason, 'restricted: not a member')
})

test('a duplicate is the desired end state, so it reports ok', () => {
  const r = parsePublishResponse(200, JSON.stringify({ accepted: false, message: 'duplicate: channel already exists', event_id: 'abc' }))
  assert.equal(r.ok, true)
  assert.equal(r.duplicate, true)
  assert.equal(r.eventId, 'abc')
})

test('accepted:true is ok, and the event id comes back', () => {
  const r = parsePublishResponse(200, JSON.stringify({ accepted: true, event_id: 'abc' }))
  assert.deepEqual(r, { ok: true, eventId: 'abc', httpStatus: 200 })
})

// ── a command kind's answer ────────────────────────────────────────────────
//
// Both bodies below are the relay's, copied from a production run on
// 2026-09-17: one 41010 opening a DM, then the same signed event replayed.

test('a command kind answers in `message`, and the accepted branch keeps it', () => {
  const r = parsePublishResponse(
    200,
    JSON.stringify({
      accepted: true,
      event_id: '66ae946e6242cf970258b1e9017eba1ba94a106a079fcd700825bbd788029d09',
      message: 'response:{"channel_id":"6a8d299d-f86c-4b42-a2de-8954f4ed1d91","created":false}',
    }),
  )
  assert.equal(r.ok, true)
  assert.deepEqual(commandPayload(r), {
    channel_id: '6a8d299d-f86c-4b42-a2de-8954f4ed1d91',
    created: false,
  })
})

test('a byte-identical replay is accepted, duplicate, and answers nothing', () => {
  const r = parsePublishResponse(
    200,
    JSON.stringify({
      accepted: true,
      event_id: '66ae946e6242cf970258b1e9017eba1ba94a106a079fcd700825bbd788029d09',
      message: 'duplicate: already processed',
    }),
  )
  assert.equal(r.ok, true)
  assert.equal(r.duplicate, true, 'a caller must be able to tell a replay from a command that said nothing')
  assert.equal(r.message, 'duplicate: already processed')
  assert.equal(commandPayload(r), undefined)
})

test('a message that is not a `response:` payload parses to nothing, not a throw', () => {
  assert.equal(commandPayload({ message: undefined }), undefined)
  assert.equal(commandPayload({ message: 'response:{not json' }), undefined)
  assert.equal(commandPayload({ message: 'response:"a string"' }), undefined)
})

test('a non-2xx keeps the status, so 403 is distinguishable from 500', () => {
  const r = parsePublishResponse(403, JSON.stringify({ error: 'relay_membership_required' }))
  assert.equal(r.ok, false)
  assert.equal(r.httpStatus, 403)
  assert.equal(r.reason, 'relay_membership_required')
})

test('an unparseable body is a failure that says so, not a crash', () => {
  const r = parsePublishResponse(502, '<html>bad gateway</html>')
  assert.equal(r.ok, false)
  assert.match(r.reason, /bad gateway/)
})

test('a query answers with events, and a refusal is not an empty result', () => {
  assert.deepEqual(parseQueryResponse(200, '[]').events, [])
  const refused = parseQueryResponse(403, JSON.stringify({ error: 'relay_membership_required' }))
  assert.equal(refused.ok, false)
  assert.equal(refused.reason, 'relay_membership_required')
  // "no events" and "you were refused" must not look alike: a caller that
  // cannot tell them apart renders an empty screen either way.
  assert.notEqual(refused.ok, parseQueryResponse(200, '[]').ok)
})

// ── the bridge client signs its own auth ───────────────────────────────────

const SECRET = '0000000000000000000000000000000000000000000000000000000000000001'

test('every request carries a NIP-98 header, and /query sends a bare array', async () => {
  const seen = []
  const relay = new Relay('https://estiva.estiva.app/', secretKeySigner(SECRET), {
    fetch: async (url, init) => {
      seen.push({ url, init })
      return { status: 200, text: async () => '[]' }
    },
  })
  await relay.query([{ '#h': [CH] }])
  assert.equal(seen.length, 1)
  assert.equal(seen[0].url, 'https://estiva.estiva.app/query', 'the trailing slash is trimmed once, at construction')
  assert.match(seen[0].init.headers.authorization, /^Nostr [A-Za-z0-9+/=]+$/)
  assert.equal(seen[0].init.body, JSON.stringify([{ '#h': [CH] }]), 'a bare array — one filter object gets "invalid type: map, expected a sequence"')

  const auth = JSON.parse(Buffer.from(seen[0].init.headers.authorization.slice('Nostr '.length), 'base64').toString('utf8'))
  assert.equal(auth.kind, 27235)
  assert.deepEqual(auth.tags.map((t) => t[0]), ['u', 'method', 'nonce', 'payload'])
  assert.equal(auth.tags[0][1], 'https://estiva.estiva.app/query')
})

test('two identical requests in one second get different auth event ids', async () => {
  const ids = []
  const relay = new Relay('https://estiva.estiva.app', secretKeySigner(SECRET), {
    fetch: async (_url, init) => {
      const auth = JSON.parse(Buffer.from(init.headers.authorization.slice('Nostr '.length), 'base64').toString('utf8'))
      ids.push(auth.id)
      return { status: 200, text: async () => '[]' }
    },
  })
  await relay.query([{ kinds: [9] }])
  await relay.query([{ kinds: [9] }])
  // Buzz records each auth event id in a Redis seen-set. `created_at` has
  // one-second resolution, so without the nonce these two would be
  // byte-identical and the second refused as `NIP-98: replay detected`.
  assert.notEqual(ids[0], ids[1])
})

test("a caller's extra headers cannot displace the authorization", async () => {
  let headers
  const relay = new Relay('https://r', secretKeySigner(SECRET), {
    headers: () => ({ 'x-auth-tag': 'attestation', authorization: 'Bearer nope' }),
    fetch: async (_u, init) => {
      headers = init.headers
      return { status: 200, text: async () => JSON.stringify({ accepted: true }) }
    },
  })
  const signer = secretKeySigner(SECRET)
  await relay.publish(await signer.sign(buildMessage(signer.pubkey, 1787142018561, { channelUuid: CH, content: 'x' })))
  assert.equal(headers['x-auth-tag'], 'attestation', 'an ambient credential still rides along')
  assert.match(headers.authorization, /^Nostr /, 'but it may not override this client’s own contract with the relay')
})

test('a bare headers callback is still accepted as the second option', async () => {
  let headers
  const relay = new Relay('https://r', secretKeySigner(SECRET), () => ({ 'x-auth-tag': 'v' }))
  // No transport override is possible through the old form, so drive it through
  // a global stub — the point is only that the callback shape still binds.
  const saved = globalThis.fetch
  globalThis.fetch = async (_u, init) => {
    headers = init.headers
    return { status: 200, text: async () => '[]' }
  }
  try {
    await relay.query([{ kinds: [9] }])
  } finally {
    globalThis.fetch = saved
  }
  assert.equal(headers['x-auth-tag'], 'v')
})

// ── a relay too busy to answer ─────────────────────────────────────────────
// why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-busy-relay-says-it-is-busy.md

const BUSY = { status: 503, body: JSON.stringify({ error: 'relay busy, retry shortly' }) }

/** A relay that gives `answers` in turn (the last one repeats), counting the asks. */
function scriptedRelay(answers) {
  const asked = []
  const relay = new Relay('https://r', secretKeySigner(SECRET), {
    fetch: async (url) => {
      const answer = answers[Math.min(asked.length, answers.length - 1)]
      asked.push(url)
      const headers = new Map(Object.entries(answer.headers ?? {}))
      return { status: answer.status, text: async () => answer.body, headers: { get: (name) => headers.get(name) ?? null } }
    },
  })
  return { relay, asked }
}

/** Run `promise` to its end under fake timers, moving the clock past each retry wait. */
async function settle(promise) {
  let done = false
  const tracked = promise.finally(() => {
    done = true
  })
  tracked.catch(() => {})
  while (!done) {
    await new Promise((resolve) => setImmediate(resolve))
    mock.timers.tick(10_000)
  }
  return tracked
}

test('a busy relay is asked again quietly, and the read returns what it then sends', async (t) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => mock.timers.reset())
  const event = { id: 'e1', kind: 9 }
  const { relay, asked } = scriptedRelay([BUSY, { status: 200, body: JSON.stringify([event]) }])
  const answer = await settle(relay.query([{ kinds: [9] }])).catch((error) => error.message)
  assert.deepEqual(answer, [event])
  assert.equal(asked.length, 2)
})

test('a relay that stays busy is reported as "the relay is busy, try again in a moment"', async (t) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => mock.timers.reset())
  const { relay, asked } = scriptedRelay([BUSY])
  await assert.rejects(settle(relay.query([{ kinds: [9] }])), (error) => {
    assert.equal(error.name, 'RelayBusyError')
    assert.equal(error.message, 'the relay is busy, try again in a moment')
    return true
  })
  assert.equal(asked.length, 4, 'the first ask and three quiet retries')
})

test('a read the relay cut off for running too long is not asked again', async (t) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => mock.timers.reset())
  const { relay, asked } = scriptedRelay([{ status: 503, body: JSON.stringify({ error: 'query timed out' }) }])
  await assert.rejects(settle(relay.query([{ kinds: [9] }])), (error) => error.name !== 'RelayBusyError')
  assert.equal(asked.length, 1)
})

test('the relay’s rate limit (a 503 marked rate-limited:) is not busy: asked once, and its own words reach the caller', async (t) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => mock.timers.reset())
  const { relay, asked } = scriptedRelay([
    { status: 503, body: JSON.stringify({ error: 'rate-limited: shared admission unavailable' }) },
  ])
  await assert.rejects(settle(relay.query([{ kinds: [9] }])), (error) => {
    assert.notEqual(error.name, 'RelayBusyError')
    assert.match(error.message, /rate-limited: shared admission unavailable/)
    return true
  })
  assert.equal(asked.length, 1)
})

test('a busy relay asking for five seconds is asked again once, after them, not three times inside them', async (t) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => mock.timers.reset())
  const { relay, asked } = scriptedRelay([{ ...BUSY, headers: { 'retry-after': '5' } }])
  const read = relay.query([{ kinds: [9] }])
  read.catch(() => {})
  const turn = () => new Promise((resolve) => setImmediate(resolve))
  for (let i = 0; i < 5; i++) await turn()
  assert.equal(asked.length, 1)
  mock.timers.tick(4_999)
  for (let i = 0; i < 5; i++) await turn()
  assert.equal(asked.length, 1, 'nothing is sent inside the Retry-After')
  mock.timers.tick(1)
  await assert.rejects(settle(read), (error) => error.name === 'RelayBusyError')
  assert.equal(asked.length, 2)
})

test('clients told the same five seconds come back spread out after them, not all at the fifth second', async (t) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => mock.timers.reset())
  t.mock.method(Math, 'random', () => 0.99)
  const { relay, asked } = scriptedRelay([{ ...BUSY, headers: { 'retry-after': '5' } }])
  const read = relay.query([{ kinds: [9] }])
  read.catch(() => {})
  const turn = () => new Promise((resolve) => setImmediate(resolve))
  for (let i = 0; i < 5; i++) await turn()
  mock.timers.tick(5_000)
  for (let i = 0; i < 5; i++) await turn()
  assert.equal(asked.length, 1, 'a jitter rides on top of the Retry-After')
  mock.timers.tick(500)
  for (let i = 0; i < 5; i++) await turn()
  assert.equal(asked.length, 2)
  await assert.rejects(settle(read), (error) => error.name === 'RelayBusyError')
})

test('a busy relay asking for longer than the retries last is still asked once more, at their end', async (t) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => mock.timers.reset())
  const { relay, asked } = scriptedRelay([{ ...BUSY, headers: { 'retry-after': '30' } }, { status: 200, body: '[]' }])
  const read = relay.query([{ kinds: [9] }])
  const turn = () => new Promise((resolve) => setImmediate(resolve))
  for (let i = 0; i < 5; i++) await turn()
  mock.timers.tick(7_000)
  assert.deepEqual(await read, [])
  assert.equal(asked.length, 2)
})

test('a 503 saying "error: relay busy" is busy, and asked again', async (t) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => mock.timers.reset())
  const { relay, asked } = scriptedRelay([
    { status: 503, body: JSON.stringify({ error: 'error: relay busy' }) },
    { status: 200, body: '[]' },
  ])
  assert.deepEqual(await settle(relay.query([{ kinds: [9] }])), [])
  assert.equal(asked.length, 2)
})

test('Retry-After is read as seconds; a date or anything else is no wait', () => {
  assert.equal(protocol.retryAfterMsOf(' 5 '), 5_000)
  assert.equal(protocol.retryAfterMsOf('Wed, 28 Oct 2026 16:00:00 GMT'), undefined)
  assert.equal(protocol.retryAfterMsOf('soon'), undefined)
  assert.equal(protocol.retryAfterMsOf('-1'), undefined)
  assert.equal(protocol.retryAfterMsOf(null), undefined)
})

test('a 502 page from the proxy while the relay restarts is busy, and a send says so', async (t) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => mock.timers.reset())
  const { relay, asked } = scriptedRelay([{ status: 502, body: '<!DOCTYPE html><title>502 Bad Gateway</title>' }])
  const signer = secretKeySigner(SECRET)
  const event = await signer.sign(buildMessage(signer.pubkey, 1787142018561, { channelUuid: CH, content: 'x' }))
  const result = await settle(relay.publish(event))
  assert.equal(result.ok, false)
  assert.equal(result.reason, 'the relay is busy, try again in a moment')
  assert.equal(asked.length, 4)
})

// ── a signed request the relay has already seen ────────────────────────────
// Ship, 23 Nov: three reads resent below the app were refused as replays, and the topic page said "Could not load".

const REPLAY = { status: 401, body: JSON.stringify({ error: 'NIP-98: replay detected' }) }

/** Like `scriptedRelay`, keeping each ask's authorization header. */
function signedScriptedRelay(answers) {
  const auths = []
  const relay = new Relay('https://r', secretKeySigner(SECRET), {
    fetch: async (_url, init) => {
      const answer = answers[Math.min(auths.length, answers.length - 1)]
      auths.push(init.headers.authorization)
      return { status: answer.status, text: async () => answer.body, headers: { get: () => null } }
    },
  })
  return { relay, auths }
}

test('a read the relay refuses as a replay is signed again and asked once more, and returns what the relay then sends', async () => {
  const event = { id: 'e1', kind: 9 }
  const { relay, auths } = signedScriptedRelay([REPLAY, { status: 200, body: JSON.stringify([event]) }])
  const answer = await relay.query([{ kinds: [9] }]).catch((error) => error.message)
  assert.deepEqual(answer, [event])
  assert.equal(auths.length, 2)
  assert.notEqual(auths[1], auths[0])
})

test('a read refused as a replay twice is not asked a third time, and fails', async () => {
  const { relay, auths } = signedScriptedRelay([REPLAY])
  await assert.rejects(relay.query([{ kinds: [9] }]))
  assert.equal(auths.length, 2)
})

test('a publish refused as a replay is signed again and sent once more, and the relay taking it as a duplicate counts as saved', async () => {
  const signed = { id: 'e2', kind: 1, pubkey: 'p', created_at: 1, tags: [], content: 'hi', sig: 's' }
  const duplicate = { status: 200, body: JSON.stringify({ accepted: true, event_id: 'e2', message: 'duplicate: already processed' }) }
  const { relay, auths } = signedScriptedRelay([REPLAY, duplicate])
  const result = await relay.publish(signed)
  assert.equal(result.ok, true)
  assert.equal(auths.length, 2)
  assert.notEqual(auths[1], auths[0])
})

test('a 401 that is not a replay is asked once, as before', async () => {
  const { relay, auths } = signedScriptedRelay([{ status: 401, body: JSON.stringify({ error: 'missing Nostr auth' }) }])
  await assert.rejects(relay.query([{ kinds: [9] }]))
  assert.equal(auths.length, 1)
})

// ── a signed request stamped too long ago ──────────────────────────────────
// Leaf, 26 Nov (LFB-18): a laptop asleep between a read's stamp and the relay; the document said "Could not load".

const STALE = { status: 401, body: JSON.stringify({ error: 'NIP-98: NIP-98 HTTP Auth verification failed: event timestamp outside ±60s window (delta: 370s)' }) }

/** The `created_at` of the kind:27235 event behind an `Authorization: Nostr …` header. */
const stampOf = (auth) => JSON.parse(Buffer.from(auth.slice('Nostr '.length), 'base64').toString('utf8')).created_at

test('a read refused as signed too long ago is signed again stamped now, and returns what the relay then sends', async (t) => {
  mock.timers.enable({ apis: ['Date'], now: 1_764_148_156_000 })
  t.after(() => mock.timers.reset())
  const event = { id: 'e1', kind: 9 }
  const answers = [STALE, { status: 200, body: JSON.stringify([event]) }]
  const auths = []
  const relay = new Relay('https://r', secretKeySigner(SECRET), {
    fetch: async (_url, init) => {
      const answer = answers[auths.length]
      auths.push(init.headers.authorization)
      // The laptop sleeps while the first request is out.
      if (auths.length === 1) mock.timers.tick(370_000)
      return { status: answer.status, text: async () => answer.body, headers: { get: () => null } }
    },
  })
  assert.deepEqual(await relay.query([{ kinds: [9] }]).catch((error) => error.message), [event])
  assert.equal(auths.length, 2)
  assert.equal(stampOf(auths[0]), 1_764_148_156)
  assert.equal(stampOf(auths[1]), 1_764_148_156 + 370)
})

test('a publish refused as signed too long ago is sent once more and saved', async () => {
  const signed = { id: 'e3', kind: 1, pubkey: 'p', created_at: 1, tags: [], content: 'hi', sig: 's' }
  const taken = { status: 200, body: JSON.stringify({ accepted: true, event_id: 'e3', message: '' }) }
  const { relay, auths } = signedScriptedRelay([STALE, taken])
  assert.equal((await relay.publish(signed)).ok, true)
  assert.equal(auths.length, 2)
  assert.notEqual(auths[1], auths[0])
})

test('a read refused as signed too long ago twice is not asked a third time, and fails', async () => {
  const { relay, auths } = signedScriptedRelay([STALE])
  await assert.rejects(relay.query([{ kinds: [9] }]), /timestamp outside/)
  assert.equal(auths.length, 2)
})

test('an app with its own transport gets a refused replay asked again too', async () => {
  const answers = [{ status: REPLAY.status, text: REPLAY.body }, { status: 200, text: '[]' }]
  let asks = 0
  assert.deepEqual(await protocol.retryWhileBusy(async () => answers[asks++]), { status: 200, text: '[]' })
  assert.equal(asks, 2)
})

test('an app with its own transport gets the same quiet retries, each ask sent afresh', async (t) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => mock.timers.reset())
  // Peek posts through Estiva ID's /sign, not a Relay: each ask signs new auth.
  const answers = [{ status: 502, text: 'Bad Gateway' }, { status: BUSY.status, text: BUSY.body }, { status: 200, text: '[]' }]
  let asks = 0
  const answer = await settle(protocol.retryWhileBusy(async () => answers[asks++]))
  assert.deepEqual(answer, { status: 200, text: '[]' })
  assert.equal(asks, 3)
})

test('an app with its own transport hears the last busy answer when the relay stays busy', async (t) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => mock.timers.reset())
  let asks = 0
  const answer = await settle(protocol.retryWhileBusy(async () => (asks++, { status: BUSY.status, text: BUSY.body })))
  assert.equal(protocol.isRelayBusyResponse(answer.status, answer.text), true)
  assert.equal(asks, 4, 'the first ask and three quiet retries')
})

// ── a refusal, told to the app's error reporter by its code (PROD-5) ───────
// why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-refusal-starts-with-a-reason-code-every-app-reads.md

/** A relay giving `answer` to every publish, with the codes `onRefused` hears. */
function refusingRelay(answer) {
  const codes = []
  const relay = new Relay('https://r', secretKeySigner(SECRET), {
    busyRetryDelaysMs: [],
    fetch: async () => ({ status: answer.status, text: async () => answer.body, headers: { get: () => null } }),
    onRefused: (code) => codes.push(code),
  })
  return { relay, codes }
}

const PLANTED = 'plantedtitle board offsite'

for (const [what, answer, code] of [
  ['a coded refusal by its code', { status: 200, body: JSON.stringify({ accepted: false, message: `invalid: archived: team “${PLANTED}” is archived` }) }, 'archived'],
  ['an uncoded refusal by its NIP-01 prefix', { status: 200, body: JSON.stringify({ accepted: false, message: `blocked: ${PLANTED}` }) }, 'blocked'],
  ['the bridge’s own one-word error, dashed', { status: 403, body: JSON.stringify({ error: 'relay_membership_required' }) }, 'relay-membership-required'],
  ['a refusal by status alone by its status', { status: 500, body: JSON.stringify({ error: `team ${PLANTED} broke` }) }, 'http-500'],
  ['a relay that stays busy as busy', BUSY, 'busy'],
  ['a sentence with no prefix as uncoded', { status: 200, body: JSON.stringify({ accepted: false, message: `team ${PLANTED} is archived` }) }, 'uncoded'],
]) {
  test(`a refused publish reaches onRefused as ${what}, never its sentence`, async () => {
    const { relay, codes } = refusingRelay(answer)
    const result = await relay.publish({ id: 'e1', kind: 9 })
    assert.equal(result.ok, false)
    assert.deepEqual(codes, [code])
  })
}

test('an accepted publish and a duplicate are not refusals', async () => {
  for (const message of [undefined, 'duplicate: already have this event']) {
    const { relay, codes } = refusingRelay({ status: 200, body: JSON.stringify({ accepted: message === undefined, event_id: 'e1', message }) })
    assert.equal((await relay.publish({ id: 'e1', kind: 9 })).ok, true)
    assert.deepEqual(codes, [])
  }
})

test('an onRefused that throws never changes what the caller is told', async () => {
  const relay = new Relay('https://r', secretKeySigner(SECRET), {
    fetch: async () => ({ status: 200, text: async () => JSON.stringify({ accepted: false, message: 'blocked: no' }), headers: { get: () => null } }),
    onRefused: () => {
      throw new Error('reporter broke')
    },
  })
  const result = await relay.publish({ id: 'e1', kind: 9 })
  assert.equal(result.ok, false)
  assert.equal(result.reason, 'blocked: no')
})

// ── a write past the relay's per-minute limit (SHI-69) ─────────────────────
// 20 Nov, 19:51: an archive and a save in the same second were refused as rate-limited and Ship said "Not archived"
// and "Not saved". A write the relay refused for the limit waits for the minute to turn and is sent again.

const QUOTA = { status: 429, body: JSON.stringify({ error: 'rate-limited: quota exceeded; retry in 12s' }) }
const TAKEN = { status: 200, body: JSON.stringify({ accepted: true, event_id: 'e1' }) }

/** A relay giving `answers` to each publish in turn (the last repeats), with the bodies sent and the codes heard. */
function waitingRelay(answers, options = {}) {
  const sent = []
  const codes = []
  const waits = []
  const relay = new Relay('https://r', secretKeySigner(SECRET), {
    busyRetryDelaysMs: [],
    writeWaitMs: protocol.RATE_LIMITED_WRITE_WAIT_MS,
    onRefused: (code) => codes.push(code),
    onWriteWaiting: (event, done) => waits.push({ event, done }),
    ...options,
    fetch: async (_url, init) => {
      const answer = answers[Math.min(sent.length, answers.length - 1)]
      sent.push({ at: Date.now(), body: init.body, auth: init.headers.authorization })
      if (answer.throws) throw answer.throws()
      return { status: answer.status, text: async () => answer.body, headers: { get: () => null } }
    },
  })
  return { relay, sent, codes, waits }
}

const EVENT = { id: 'e1', kind: 30851, pubkey: 'p', created_at: 1, tags: [], content: '', sig: 's' }

/** `settle`, moving the clock a second at a time, so the times the relay is asked are read to the second. */
async function settleBySecond(promise) {
  let done = false
  const tracked = promise.finally(() => {
    done = true
  })
  tracked.catch(() => {})
  while (!done) {
    await new Promise((resolve) => setImmediate(resolve))
    mock.timers.tick(1_000)
  }
  return tracked
}

test('a publish refused for the per-minute limit waits the time the relay names, then the same event is sent again and saved', async (t) => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  t.after(() => mock.timers.reset())
  const { relay, sent, codes } = waitingRelay([QUOTA, TAKEN])
  const result = await settleBySecond(relay.publish(EVENT))
  assert.equal(result.ok, true)
  assert.equal(sent.length, 2)
  assert.equal(sent[1].body, sent[0].body, 'the same signed event, not a new one')
  assert.notEqual(sent[1].auth, sent[0].auth, 'each ask signs its own authorization')
  assert.ok(sent[1].at - sent[0].at >= 12_000, `waited ${sent[1].at - sent[0].at} ms, the relay asked for 12 s`)
  assert.deepEqual(codes, [], 'a write that went through is not reported as refused')
})

test('a write refused for the limit in the relay’s OK, with no wait named, is sent again too', async (t) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => mock.timers.reset())
  const { relay, sent } = waitingRelay([{ status: 200, body: JSON.stringify({ accepted: false, message: 'rate-limited: slow down' }) }, TAKEN])
  assert.equal((await settleBySecond(relay.publish(EVENT))).ok, true)
  assert.equal(sent.length, 2)
})

test('the app is told the write is waiting, and told again when it is through', async (t) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => mock.timers.reset())
  const { relay, waits } = waitingRelay([QUOTA, TAKEN])
  const publish = relay.publish(EVENT)
  for (let i = 0; i < 5 && waits.length === 0; i++) await new Promise((resolve) => setImmediate(resolve))
  assert.equal(waits.length, 1)
  assert.equal(waits[0].event.id, 'e1')
  await settleBySecond(publish)
  assert.equal((await waits[0].done).ok, true)
})

test('a relay still refusing after a little over a minute is given up on, and its refusal reaches the caller and onRefused once', async (t) => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  t.after(() => mock.timers.reset())
  const { relay, sent, codes } = waitingRelay([QUOTA])
  const result = await settleBySecond(relay.publish(EVENT))
  assert.equal(result.ok, false)
  assert.match(result.reason, /^rate-limited:/)
  // Each ask is read to the second the clock moved by, so each may show up to a second late.
  const span = sent.at(-1).at - sent[0].at
  assert.ok(span > 60_000, `waited ${span} ms, past the relay's minute`)
  assert.ok(span <= protocol.RATE_LIMITED_WRITE_WAIT_MS + 1_000 * sent.length, `waited ${span} ms, never past the limit`)
  assert.ok(sent.length >= 5 && sent.length <= 7, `asked ${sent.length} times, about once per 12 s`)
  assert.deepEqual(codes, ['rate-limited'])
})

test('a write made while an earlier one waits out the limit reaches the relay after it, in the order they were made', async (t) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => mock.timers.reset())
  // A member added past the limit, then removed once the minute has turned: the relay applies them as they arrive.
  const add = { ...EVENT, id: 'add', kind: 9000 }
  const remove = { ...EVENT, id: 'remove', kind: 9001 }
  const sent = []
  const relay = new Relay('https://r', secretKeySigner(SECRET), {
    busyRetryDelaysMs: [],
    writeWaitMs: protocol.RATE_LIMITED_WRITE_WAIT_MS,
    fetch: async (_url, init) => {
      const { id } = JSON.parse(init.body)
      sent.push(id)
      const refused = id === 'add' && sent.length === 1
      return { status: refused ? QUOTA.status : 200, text: async () => (refused ? QUOTA.body : JSON.stringify({ accepted: true, event_id: id })), headers: { get: () => null } }
    },
  })
  const adding = relay.publish(add)
  for (let i = 0; i < 5 && sent.length === 0; i++) await new Promise((resolve) => setImmediate(resolve))
  await new Promise((resolve) => setImmediate(resolve))
  const removing = relay.publish(remove)
  const [added, removed] = await settleBySecond(Promise.all([adding, removing]))
  assert.equal(added.ok, true)
  assert.equal(removed.ok, true)
  assert.deepEqual(sent, ['add', 'add', 'remove'])
})

test('a write refused for any other reason is not sent again', async () => {
  const { relay, sent, waits } = waitingRelay([{ status: 200, body: JSON.stringify({ accepted: false, message: 'blocked: not a member' }) }])
  assert.equal((await relay.publish(EVENT)).ok, false)
  assert.equal(sent.length, 1)
  assert.equal(waits.length, 0)
})

test('an app that has not asked to wait hears the limit at once, as before', async () => {
  const { relay, sent } = waitingRelay([QUOTA, TAKEN], { writeWaitMs: undefined })
  const result = await relay.publish(EVENT)
  assert.equal(result.ok, false)
  assert.match(result.reason, /^rate-limited: quota exceeded/)
  assert.equal(sent.length, 1)
})

// ── a write while the relay is away (LFB-17) ──────────────────────────────
// 10 Dec 2026, 08:17:01: a document made on Leaf's Home seven seconds into a relay restart got no answer (the proxy's
// 502 has no CORS headers, so the page sees "Failed to fetch"), and Leaf said it could not reach the workspace. The
// relay was back at 08:17:13. A write that gets no answer, or a busy one, waits for the relay and is sent again.

const AWAY = { throws: () => new TypeError('Failed to fetch') }
const RESTARTING = { status: 502, body: '<html>Bad gateway</html>' }

test('a write that gets no answer while the relay restarts is sent again, the same signed event, and saved when it is back', async (t) => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  t.after(() => mock.timers.reset())
  // Away for the first three asks (about 0, 2 and 6 s in), back by the fourth (about 14 s in).
  const { relay, sent, codes } = waitingRelay([AWAY, AWAY, AWAY, TAKEN])
  const result = await settleBySecond(relay.publish(EVENT))
  assert.equal(result.ok, true)
  assert.equal(sent.length, 4)
  assert.ok(sent.every((s) => s.body === sent[0].body), 'the same signed event each time, not a new one')
  assert.ok(sent[3].at - sent[0].at <= 20_000, `saved ${sent[3].at - sent[0].at} ms in, inside a restart's span`)
  assert.deepEqual(codes, [])
})

test('a write whose first copy landed though its answer was lost is saved when the relay says duplicate', async (t) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => mock.timers.reset())
  const { relay } = waitingRelay([AWAY, { status: 200, body: JSON.stringify({ accepted: true, message: 'duplicate: already processed' }) }])
  const result = await settleBySecond(relay.publish(EVENT))
  assert.equal(result.ok, true)
})

test('a relay still unreachable after half a minute is given up on, and the caller hears the network’s own error', async (t) => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  t.after(() => mock.timers.reset())
  const { relay, sent } = waitingRelay([AWAY])
  await assert.rejects(settleBySecond(relay.publish(EVENT)), (error) => error instanceof TypeError && error.message === 'Failed to fetch')
  const span = sent.at(-1).at - sent[0].at
  assert.ok(span >= 20_000 && span <= protocol.RELAY_AWAY_WRITE_WAIT_MS + 1_000 * sent.length, `asked for ${span} ms`)
  assert.ok(sent.length >= 4 && sent.length <= 7, `asked ${sent.length} times, not hammered`)
})

test('a relay still busy after the quiet retries is waited for too, and the write saved when it answers', async (t) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => mock.timers.reset())
  const { relay, sent } = waitingRelay([RESTARTING, RESTARTING, TAKEN])
  assert.equal((await settleBySecond(relay.publish(EVENT))).ok, true)
  assert.equal(sent.length, 3)
})

test('a relay that stays busy is given up on about half a minute after the write was made, quiet retries included', async (t) => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  t.after(() => mock.timers.reset())
  // The quiet retries as an app runs them: about seven seconds in each ask.
  const { relay, sent, codes } = waitingRelay([RESTARTING], { busyRetryDelaysMs: undefined })
  const result = await settleBySecond(relay.publish(EVENT))
  assert.equal(result.ok, false)
  assert.equal(result.reason, protocol.RELAY_BUSY_MESSAGE)
  const span = sent.at(-1).at - sent[0].at
  // One last ask may start at the limit and run its own quiet retries; each ask is read up to a second late.
  assert.ok(span >= 25_000 && span <= 45_000, `asked for ${span} ms`)
  assert.equal(codes.length, 1, 'reported once, not once per ask')
})

test('a write made while an earlier one waits on an offline device is given up on with it, not half a minute later', async (t) => {
  mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  t.after(() => mock.timers.reset())
  const { relay, waits } = waitingRelay([AWAY])
  const started = Date.now()
  const failedAt = () => Date.now() - started
  const first = relay.publish(EVENT).catch(failedAt)
  for (let i = 0; i < 5 && waits.length === 0; i++) await new Promise((resolve) => setImmediate(resolve))
  assert.equal(waits.length, 1, 'the first write is waiting')
  const later = ['e2', 'e3'].map((id) => relay.publish({ ...EVENT, id }).catch(failedAt))
  const spans = await settleBySecond(Promise.all([first, ...later]))
  for (const span of spans) assert.ok(span >= 25_000 && span <= 45_000, `given up on after ${spans.join(', ')} ms`)
})

test('a member added and then removed while the first request hangs is not left added once the relay is back', async (t) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => mock.timers.reset())
  const landed = []
  let asks = 0
  const relay = new Relay('https://r', secretKeySigner(SECRET), {
    busyRetryDelaysMs: [],
    writeWaitMs: protocol.RATE_LIMITED_WRITE_WAIT_MS,
    fetch: async (_url, init) => {
      if (++asks === 1) {
        // The connection hangs for three seconds, then drops: the add never landed.
        await new Promise((resolve) => setTimeout(resolve, 3_000))
        throw new TypeError('Failed to fetch')
      }
      const { id } = JSON.parse(init.body)
      landed.push(id)
      return { status: 200, text: async () => JSON.stringify({ accepted: true, event_id: id }), headers: { get: () => null } }
    },
  })
  const add = relay.publish({ ...EVENT, id: 'add', kind: 9000 })
  // Removed a second later, while the first request still hangs.
  const remove = new Promise((resolve) => setTimeout(resolve, 1_000)).then(() => relay.publish({ ...EVENT, id: 'remove', kind: 9001 }))
  await settleBySecond(Promise.all([add, remove]))
  assert.deepEqual(landed, ['add', 'remove'])
})

test('the app is told a write waits for a relay that is away, so leaving the page asks first', async (t) => {
  mock.timers.enable({ apis: ['setTimeout'] })
  t.after(() => mock.timers.reset())
  const { relay, waits } = waitingRelay([AWAY, TAKEN])
  const publish = relay.publish(EVENT)
  for (let i = 0; i < 5 && waits.length === 0; i++) await new Promise((resolve) => setImmediate(resolve))
  assert.equal(waits.length, 1)
  await settleBySecond(publish)
  assert.equal((await waits[0].done).ok, true)
})

test('a write that fails for a reason other than no answer is not sent again', async () => {
  const { relay, sent } = waitingRelay([{ throws: () => new Error('the signer refused') }, TAKEN])
  await assert.rejects(relay.publish(EVENT), /the signer refused/)
  assert.equal(sent.length, 1)
})

test('an app that has not asked to wait hears an unreachable relay at once, as before', async () => {
  const { relay, sent } = waitingRelay([AWAY, TAKEN], { writeWaitMs: undefined })
  await assert.rejects(relay.publish(EVENT), /Failed to fetch/)
  assert.equal(sent.length, 1)
})
