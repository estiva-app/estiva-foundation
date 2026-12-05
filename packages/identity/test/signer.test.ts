/**
 * `POST /sign`, and the guard three copies of it had already drifted on.
 *
 * Collapsed here from `ship/lib/nostr/signer.ts`, its byte-identical twin in
 * `estiva-agent`, and `peek/src/nostr/bridge.ts`. The tests that matter most are
 * the wrong-author ones: `/sign` signs as the token's subject regardless of what
 * it is handed, so a mismatch is **HTTP 200 with a valid event by somebody
 * else** — and Ship's copy, the one that publishes every issue, comment and
 * status change, had no check for it at all.
 */
import { afterEach, describe, it, mock } from 'node:test'
import assert from 'node:assert/strict'
import type { UnsignedEvent } from '@estiva-app/protocol'
import { SignRefused, SignerTokenExpired, estivaIdSigner, signViaEstivaId } from '../dist/index.js'

/** EST-7's limit, written out so these tests load (and fail on an assertion) on the code before it. */
const SIGN_ANSWER_MS = 15_000
const isNoAnswer = (error: unknown) => error instanceof Error && error.name === 'SignerNoAnswer'

/** Records how a promise ended, so a test can look before and after time passes. */
function settle<T>(work: Promise<T>) {
  const seen: { outcome: 'pending' | 'resolved' | 'rejected'; value?: T; error?: unknown } = { outcome: 'pending' }
  work.then(
    (value) => Object.assign(seen, { outcome: 'resolved', value }),
    (error: unknown) => Object.assign(seen, { outcome: 'rejected', error }),
  )
  return seen
}

const MINE = 'a1'.repeat(32)
const SOMEBODY_ELSE = 'ff'.repeat(32)

/**
 * `pubkey: ''` is not laziness — it is what Peek's NIP-98 path actually passes.
 * `/sign` overwrites it with the token's subject, so filling it in would be
 * theatre, and the test below asserts it is not forwarded at all.
 */
const UNSIGNED: UnsignedEvent = { pubkey: '', kind: 1111, created_at: 1_787_142_018, tags: [['h', 'folder']], content: 'hello' }

interface Call {
  url: string
  headers: Record<string, string>
  body: { event: Record<string, unknown> }
}

/** Answers each call from `replies`, in order, and records what was asked. */
function fakeSign(replies: Array<{ status?: number; body: unknown }>) {
  const calls: Call[] = []
  let i = 0
  const fetch = async (url: string, init: { method: string; headers: Record<string, string>; body: string }) => {
    calls.push({ url, headers: init.headers, body: JSON.parse(init.body) })
    const reply = replies[Math.min(i++, replies.length - 1)]
    const status = reply.status ?? 200
    return {
      ok: status >= 200 && status < 300,
      status,
      text: async () => (typeof reply.body === 'string' ? reply.body : JSON.stringify(reply.body)),
    }
  }
  return { calls, fetch }
}

const signedBy = (pubkey: string) => ({ event: { ...UNSIGNED, pubkey, id: 'de'.repeat(32), sig: 'ab'.repeat(64) } })

describe('POST /sign', () => {
  it('sends the bearer and only the four fields that go into the signature', async () => {
    const f = fakeSign([{ body: signedBy(MINE) }])
    await signViaEstivaId(UNSIGNED, { base: 'https://id.estiva.app/', token: 'at', expectedPubkey: MINE, fetch: f.fetch })

    // The trailing slash on `base` is stripped rather than doubled into `//sign`.
    assert.equal(f.calls[0].url, 'https://id.estiva.app/sign')
    assert.equal(f.calls[0].headers.authorization, 'Bearer at')
    /*
      No `pubkey` in the body. An unsigned event may carry one — Peek's NIP-98
      path passes an empty string on purpose — and sending it would imply /sign
      honours it, which it never does.
    */
    assert.deepEqual(Object.keys(f.calls[0].body.event).sort(), ['content', 'created_at', 'kind', 'tags'])
  })

  it('returns the signed event', async () => {
    const f = fakeSign([{ body: signedBy(MINE) }])
    const event = await signViaEstivaId(UNSIGNED, { base: 'https://id.estiva.app', token: 'at', expectedPubkey: MINE, fetch: f.fetch })
    assert.equal(event.pubkey, MINE)
    assert.equal(event.content, 'hello')
  })

  it('REFUSES an event authored by somebody else, on HTTP 200', async () => {
    /*
      The reason the check exists. This is not an error path the service reports
      — it is a success the service reports, carrying an event signed by the
      wrong person. Ship's copy of this signer returned it. The symptom arrives
      much later, as a comment attributed to a colleague, with nothing in any log
      to connect it to the call that made it.
    */
    const f = fakeSign([{ body: signedBy(SOMEBODY_ELSE) }])
    await assert.rejects(
      signViaEstivaId(UNSIGNED, { base: 'https://id.estiva.app', token: 'at', expectedPubkey: MINE, fetch: f.fetch }),
      /authored by ff.*expected a1.*refusing to publish under the wrong author/s,
    )
  })

  it('throws SignerTokenExpired on 401, distinctly', async () => {
    // "Obtain a new token" and "this event was refused" call for completely
    // different things from the caller, and the status is all that separates them.
    const f = fakeSign([{ status: 401, body: { error: { message: 'expired' } } }])
    await assert.rejects(
      signViaEstivaId(UNSIGNED, { base: 'https://id.estiva.app', token: 'at', fetch: f.fetch }),
      SignerTokenExpired,
    )
  })

  it('carries the refusal reason, and falls back to raw text when it is not JSON', async () => {
    const json = fakeSign([{ status: 403, body: { error: { message: 'kind:0 belongs to the identity service' } } }])
    await assert.rejects(
      signViaEstivaId(UNSIGNED, { base: 'https://id.estiva.app', token: 'at', fetch: json.fetch }),
      /refused to sign kind:1111 — kind:0 belongs to the identity service/,
    )

    // /sign's error bodies are not reliably JSON, and raw text is more use to a
    // person than "unparseable response".
    // (A 502, 503 or 504 is no answer rather than a refusal: see below.)
    const plain = fakeSign([{ status: 500, body: 'internal error' }])
    await assert.rejects(
      signViaEstivaId(UNSIGNED, { base: 'https://id.estiva.app', token: 'at', fetch: plain.fetch }),
      /refused to sign kind:1111 — internal error/,
    )
  })

  it('carries the status on a refusal, because consumers classify on it', async () => {
    /*
      A message is not an API. Peek maps `/sign` failures into the shell's reason
      vocabulary and `403` is `identity_inactive` — an administrator's problem —
      while a `422` policy refusal is not. It did that by regexing its own thrown
      string, so a package throwing a differently worded message would have
      collapsed every one of those into a single reason with nothing failing:
      Peek's tests pass literal strings, not real errors.
    */
    for (const status of [403, 422, 500]) {
      const f = fakeSign([{ status, body: { error: { message: 'nope' } } }])
      const refusal = await signViaEstivaId(UNSIGNED, { base: 'https://id.estiva.app', token: 'at', fetch: f.fetch }).then(
        () => null,
        (e: unknown) => e,
      )
      assert.ok(refusal instanceof SignRefused, `status ${status} should be a SignRefused`)
      assert.equal((refusal as SignRefused).status, status)
      assert.match((refusal as SignRefused).message, /refused to sign kind:1111/)
    }
  })

  it('keeps an expiry a SignerTokenExpired, not a SignRefused', async () => {
    // 401 is the one refusal a new token fixes, so it stays its own type.
    const f = fakeSign([{ status: 401, body: {} }])
    const refusal = await signViaEstivaId(UNSIGNED, { base: 'https://id.estiva.app', token: 'at', fetch: f.fetch }).then(
      () => null,
      (e: unknown) => e,
    )
    assert.ok(refusal instanceof SignerTokenExpired)
    assert.ok(!(refusal instanceof SignRefused))
  })

  it('refuses a 200 that carries no event', async () => {
    const f = fakeSign([{ body: {} }])
    await assert.rejects(
      signViaEstivaId(UNSIGNED, { base: 'https://id.estiva.app', token: 'at', fetch: f.fetch }),
      /returned no event/,
    )
  })
})

describe('estivaIdSigner', () => {
  it('supplies the author guard whether or not the caller thought about it', async () => {
    /*
      The guard is not optional on this path. Ship builds this signer once, at
      module scope, and every write in the app goes through it — so if the stored
      pubkey and the stored token ever describe different people, this is the only
      place that can notice.
    */
    const f = fakeSign([{ body: signedBy(SOMEBODY_ELSE) }])
    const signer = estivaIdSigner({ base: 'https://id.estiva.app', pubkey: MINE, token: 'at', fetch: f.fetch })
    await assert.rejects(signer.sign(UNSIGNED), /refusing to publish under the wrong author/)
  })

  it('reports the pubkey and kind synchronously', () => {
    const f = fakeSign([{ body: signedBy(MINE) }])
    const signer = estivaIdSigner({ base: 'https://id.estiva.app', pubkey: MINE, token: 'at', fetch: f.fetch })
    assert.equal(signer.pubkey, MINE)
    assert.equal(signer.kind, 'estiva-id')
  })

  it('renews once on a 401 and retries, invisibly', async () => {
    const f = fakeSign([{ status: 401, body: {} }, { body: signedBy(MINE) }])
    let renewals = 0
    const signer = estivaIdSigner({
      base: 'https://id.estiva.app',
      pubkey: MINE,
      token: 'stale',
      renew: async () => (renewals++, 'fresh'),
      fetch: f.fetch,
    })

    const event = await signer.sign(UNSIGNED)

    assert.equal(event.pubkey, MINE)
    assert.equal(renewals, 1)
    assert.equal(f.calls[0].headers.authorization, 'Bearer stale')
    assert.equal(f.calls[1].headers.authorization, 'Bearer fresh')
  })

  it('keeps the renewed bearer for later signatures', async () => {
    // Rediscovering the expiry on every subsequent signature would spend a
    // single-use refresh token per event, which Estiva ID reads as theft.
    const f = fakeSign([{ status: 401, body: {} }, { body: signedBy(MINE) }])
    let renewals = 0
    const signer = estivaIdSigner({
      base: 'https://id.estiva.app',
      pubkey: MINE,
      token: 'stale',
      renew: async () => (renewals++, 'fresh'),
      fetch: f.fetch,
    })

    await signer.sign(UNSIGNED)
    await signer.sign(UNSIGNED)

    assert.equal(renewals, 1, 'the second signature must not renew again')
    assert.equal(f.calls[2].headers.authorization, 'Bearer fresh')
  })

  it('reads the current token per signature when given a function', async () => {
    /*
      The reason this option exists. `scheduleRenewal` replaces the stored token
      before it expires; a signer holding a string would keep presenting the old
      one, pay a 401 on the next signature, and spend a SECOND grant to get back
      to a token the app already had. Two rotations per expiry, and the renewal
      the schedule exists to make invisible is not invisible at all.
    */
    const f = fakeSign([{ body: signedBy(MINE) }])
    let current = 'first'
    const signer = estivaIdSigner({
      base: 'https://id.estiva.app',
      pubkey: MINE,
      token: () => current,
      renew: async () => {
        throw new Error('renew must not be reached: the reader already has a live token')
      },
      fetch: f.fetch,
    })

    await signer.sign(UNSIGNED)
    current = 'renewed-by-the-schedule'
    await signer.sign(UNSIGNED)

    assert.equal(f.calls[0].headers.authorization, 'Bearer first')
    assert.equal(f.calls[1].headers.authorization, 'Bearer renewed-by-the-schedule')
  })

  it('treats a reader with nothing to read as an expiry', async () => {
    // Signed out mid-session. Not a signing failure — there is no token, which
    // is the one thing `SignerTokenExpired` is for.
    const f = fakeSign([{ body: signedBy(MINE) }])
    const signer = estivaIdSigner({ base: 'https://id.estiva.app', pubkey: MINE, token: () => undefined, fetch: f.fetch })
    await assert.rejects(signer.sign(UNSIGNED), SignerTokenExpired)
    assert.equal(f.calls.length, 0, 'and does not ask /sign to judge an absent token')
  })

  it('still holds a string, so a script that obtains one token is unaffected', async () => {
    const f = fakeSign([{ status: 401, body: {} }, { body: signedBy(MINE) }])
    const signer = estivaIdSigner({
      base: 'https://id.estiva.app',
      pubkey: MINE,
      token: 'stale',
      renew: async () => 'fresh',
      fetch: f.fetch,
    })
    await signer.sign(UNSIGNED)
    // The renewed value is kept for later signatures, as before.
    await signer.sign(UNSIGNED)
    assert.equal(f.calls[2].headers.authorization, 'Bearer fresh')
  })

  it('renews once and never twice', async () => {
    // A second 401 after a successful renewal is not an expiry — it is a token
    // the service will not accept, and retrying it is how one refused signature
    // becomes a hot loop against the identity service.
    const f = fakeSign([{ status: 401, body: {} }])
    let renewals = 0
    const signer = estivaIdSigner({
      base: 'https://id.estiva.app',
      pubkey: MINE,
      token: 'stale',
      renew: async () => (renewals++, 'fresh'),
      fetch: f.fetch,
    })

    await assert.rejects(signer.sign(UNSIGNED), SignerTokenExpired)
    assert.equal(renewals, 1)
    assert.equal(f.calls.length, 2, 'one attempt, one renewal, one retry, and then stop')
  })

  it('reports the expiry when renewal fails', async () => {
    const f = fakeSign([{ status: 401, body: {} }])
    const signer = estivaIdSigner({
      base: 'https://id.estiva.app',
      pubkey: MINE,
      token: 'stale',
      renew: async () => null,
      fetch: f.fetch,
    })
    await assert.rejects(signer.sign(UNSIGNED), SignerTokenExpired)
    assert.equal(f.calls.length, 1, 'a failed renewal must not be retried against')
  })

  it('behaves exactly as before with no renew callback', async () => {
    const f = fakeSign([{ status: 401, body: {} }])
    const signer = estivaIdSigner({ base: 'https://id.estiva.app', pubkey: MINE, token: 'at', fetch: f.fetch })
    await assert.rejects(signer.sign(UNSIGNED), SignerTokenExpired)
    assert.equal(f.calls.length, 1)
  })

  it('does NOT renew on anything that is not an expiry', async () => {
    /*
      The control, and the one that makes the retry safe to have. A wrong-author
      refusal and a policy refusal are not fixed by a new token, and treating
      them as expiries would spend a single-use refresh token on every one of
      them.
    */
    const wrongAuthor = fakeSign([{ body: signedBy(SOMEBODY_ELSE) }])
    let renewals = 0
    const signer = estivaIdSigner({
      base: 'https://id.estiva.app',
      pubkey: MINE,
      token: 'at',
      renew: async () => (renewals++, 'fresh'),
      fetch: wrongAuthor.fetch,
    })

    await assert.rejects(signer.sign(UNSIGNED), /wrong author/)
    assert.equal(renewals, 0)
    assert.equal(wrongAuthor.calls.length, 1)
  })
})

/**
 * EST-7: a `/sign` that Estiva ID never answered used to leave the person's
 * write on "Sending…" for good. These run on fake timers: the 15 s pass at once.
 */
describe('no answer from Estiva ID', () => {
  afterEach(() => mock.timers.reset())

  /** Each call answers from `replies` in order; `'hang'` never answers. */
  function sometimesSilent(replies: Array<'hang' | { status?: number; body: unknown }>) {
    const calls: string[] = []
    let i = 0
    const fetch = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => {
      calls.push(url)
      const reply = replies[i++]
      if (reply === 'hang') return new Promise<never>(() => {})
      return fakeSign([reply]).fetch(url, init)
    }
    return { calls, fetch }
  }

  /** Let the pending awaits run, then move the clock. */
  async function passTime(ms: number) {
    await new Promise((resolve) => setImmediate(resolve))
    mock.timers.tick(ms)
    await new Promise((resolve) => setImmediate(resolve))
  }

  it('ends a sign that gets no answer twice as no answer, after two limits and not before', async () => {
    mock.timers.enable({ apis: ['setTimeout'] })
    const f = sometimesSilent(['hang', 'hang'])
    const seen = settle(signViaEstivaId(UNSIGNED, { base: 'https://id.estiva.app', token: 'at', expectedPubkey: MINE, fetch: f.fetch }))

    await passTime(SIGN_ANSWER_MS)
    assert.equal(seen.outcome, 'pending', 'still on its quiet second try')
    assert.equal(f.calls.length, 2)
    await passTime(SIGN_ANSWER_MS)
    assert.equal(seen.outcome, 'rejected')
    assert.ok(isNoAnswer(seen.error), `expected SignerNoAnswer, got ${String(seen.error)}`)
    // Not a refusal: apps word those as "Estiva ID would not sign this".
    assert.ok(!(seen.error instanceof SignRefused))
  })

  it('reads a 502, 503 or 504 as no answer, not as a refusal, and asks again after a short pause', async () => {
    mock.timers.enable({ apis: ['setTimeout'] })
    for (const status of [502, 503, 504]) {
      const f = fakeSign([{ status, body: 'took too long' }])
      const seen = settle(signViaEstivaId(UNSIGNED, { base: 'https://id.estiva.app', token: 'at', fetch: f.fetch }))
      await passTime(0)
      assert.equal(f.calls.length, 1, 'no second request without a pause')
      await passTime(1_000)
      assert.equal(f.calls.length, 2)
      assert.equal(seen.outcome, 'rejected')
      assert.ok(isNoAnswer(seen.error), `status ${status} should be no answer, got ${String(seen.error)}`)
      assert.ok(!(seen.error instanceof SignRefused))
    }
  })

  it('tries once more, quietly, when called directly (as Peek, Ship and Leaf do) and returns the second answer', async () => {
    mock.timers.enable({ apis: ['setTimeout'] })
    const f = sometimesSilent(['hang', { body: signedBy(MINE) }])
    const seen = settle(signViaEstivaId(UNSIGNED, { base: 'https://id.estiva.app', token: 'at', expectedPubkey: MINE, fetch: f.fetch }))

    await passTime(SIGN_ANSWER_MS)
    assert.equal(seen.outcome, 'resolved')
    assert.equal(seen.value?.pubkey, MINE)
    assert.equal(f.calls.length, 2)
  })

  it('through estivaIdSigner, gives up after the second silence, without a third try or a renewal', async () => {
    mock.timers.enable({ apis: ['setTimeout'] })
    const f = sometimesSilent(['hang', 'hang', { body: signedBy(MINE) }])
    let renewals = 0
    const signer = estivaIdSigner({
      base: 'https://id.estiva.app',
      pubkey: MINE,
      token: 'at',
      renew: async () => (renewals++, 'fresh'),
      fetch: f.fetch,
    })
    const seen = settle(signer.sign(UNSIGNED))

    await passTime(SIGN_ANSWER_MS)
    await passTime(SIGN_ANSWER_MS)
    assert.equal(seen.outcome, 'rejected')
    assert.ok(isNoAnswer(seen.error), `expected SignerNoAnswer, got ${String(seen.error)}`)
    assert.equal(f.calls.length, 2)
    assert.equal(renewals, 0)
  })

  it('does not retry a refusal', async () => {
    const f = fakeSign([{ status: 422, body: { error: { message: 'kind not allowed' } } }, { body: signedBy(MINE) }])
    const signer = estivaIdSigner({ base: 'https://id.estiva.app', pubkey: MINE, token: 'at', fetch: f.fetch })
    await assert.rejects(signer.sign(UNSIGNED), SignRefused)
    assert.equal(f.calls.length, 1)
  })
})
