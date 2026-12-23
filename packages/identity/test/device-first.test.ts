/**
 * What an app gets from `deviceFirst`: the device's answer, or Estiva ID's where
 * the device cannot answer, with the errors the app already classifies on.
 */
import { describe, it, mock } from 'node:test'
import assert from 'node:assert/strict'
import * as identity from '../dist/index.js'
import { SignerTokenExpired, deviceFirst, deviceSigner } from '../dist/index.js'

/** Read through the namespace, so a build without it fails this file's assertions rather than its import. */
const signedOutOfEstivaId = (error: unknown): boolean =>
  typeof (identity as Record<string, unknown>).signedOutOfEstivaId === 'function' &&
  (identity as unknown as { signedOutOfEstivaId: (e: unknown) => boolean }).signedOutOfEstivaId(error)

const MINE = 'a1'.repeat(32)
const OTHER = 'b2'.repeat(32)
interface Req { id: string; method: string; params: string[] }
interface Rep { id: string; result?: string; error?: string }

function fake(answer: (r: Req) => Rep | undefined) {
  const sent: Req[] = []
  let deliver: (r: Rep) => void = () => {}
  const transport = {
    send(r: Req) {
      sent.push(r)
      const a = answer(r)
      if (a) queueMicrotask(() => deliver(a))
    },
    listen(on: (r: Rep) => void) {
      deliver = on
      return () => {}
    },
    close() {},
  }
  // One signer for the page, as an app keeps it.
  const made = deviceSigner({ transport, onLocked: () => {} })
  return { sent, signer: () => made }
}

const unsigned = { kind: 1, pubkey: MINE, created_at: 1765400000, tags: [], content: 'hi' }
const signedBy = (pubkey: string) => (r: Req): Rep =>
  r.method === 'get_public_key'
    ? { id: r.id, result: pubkey }
    : { id: r.id, result: JSON.stringify({ ...JSON.parse(r.params[0] ?? '{}'), pubkey, id: 'e'.repeat(64), sig: 'f'.repeat(128) }) }

function http() {
  const asked: string[] = []
  const fetch = async (url: string) => {
    asked.push(url)
    return { ok: true, status: 200, text: async () => '', json: async () => ({ plaintext: 'from id', ciphertext: 'ct from id' }) }
  }
  return { asked, fetch }
}

function make(f: ReturnType<typeof fake> | undefined, h = http(), pubkey?: string) {
  let signedViaId = 0
  const first = deviceFirst({
    base: 'https://id.example',
    ...(pubkey ? { pubkey: () => pubkey } : {}),
    signer: f ? f.signer : () => undefined,
    signViaEstivaId: async (u) => {
      signedViaId++
      return { ...u, id: 'x'.repeat(64), sig: 'y'.repeat(128) } as never
    },
    fetch: h.fetch as never,
  })
  return { first, h, id: () => signedViaId }
}

describe('signing and decrypting on the device first', () => {
  it('signs on the device and asks Estiva ID for nothing', async () => {
    const m = make(fake(signedBy(MINE)))
    const event = await m.first.sign(unsigned, 'tok', MINE)
    assert.equal(event.pubkey, MINE)
    assert.equal(m.id(), 0)
    assert.deepEqual(m.h.asked, [])
  })

  it('asks the signer who is signed in once, not before every signature', async () => {
    const f = fake(signedBy(MINE))
    const m = make(f)
    await m.first.sign(unsigned, 'tok', MINE)
    await m.first.sign(unsigned, 'tok', MINE)
    await m.first.sign(unsigned, 'tok', MINE)
    assert.equal(f.sent.filter((r) => r.method === 'get_public_key').length, 1)
    assert.equal(f.sent.filter((r) => r.method === 'sign_event').length, 3)
  })

  it('decrypts on the device, not through /nip44/decrypt', async () => {
    const m = make(fake((r) => ({ id: r.id, result: r.method === 'get_public_key' ? MINE : 'plain' })))
    assert.equal(await m.first.decrypt('ct', 'tok'), 'plain')
    assert.deepEqual(m.h.asked, [])
  })

  it('asks Estiva ID, and keeps asking it, once the key is not on the device', async () => {
    const f = fake((r) => ({ id: r.id, error: 'not_on_device' }))
    const m = make(f)
    await m.first.sign(unsigned, 'tok', MINE)
    await m.first.sign(unsigned, 'tok', MINE)
    assert.equal(await m.first.decrypt('ct', 'tok'), 'from id')
    assert.equal(m.id(), 2)
    assert.equal(f.sent.length, 1)
    assert.deepEqual(m.h.asked, ['https://id.example/nip44/decrypt'])
  })

  it('asks Estiva ID on a page the signer does not know, without a frame', async () => {
    const m = make(undefined)
    assert.equal(await m.first.encrypt('p', 'tok'), 'ct from id')
    assert.equal(m.first.viaEstivaId, true)
  })

  it('says the sign-in ended when the person signed out of Estiva ID', async () => {
    const m = make(fake((r) => ({ id: r.id, error: 'not_signed_in' })))
    await assert.rejects(m.first.sign(unsigned, 'tok', MINE), { name: 'SignerTokenExpired' })
    await assert.rejects(m.first.decrypt('ct', 'tok'), { name: 'Nip44Refused', status: 401 })
  })

  it('tells a signed-out Estiva ID apart from an expired token, and tells the app at once, so it ends the sign-in without renewing', async () => {
    let told = 0
    const first = deviceFirst({
      base: 'https://id.example',
      signer: fake((r) => ({ id: r.id, error: 'not_signed_in' })).signer,
      signViaEstivaId: async () => assert.fail('asked Estiva ID to sign for a browser signed out of it'),
      fetch: (async () => assert.fail('asked Estiva ID to decrypt for a browser signed out of it')) as never,
      onSignedOut: () => told++,
    })
    const signing = await first.sign(unsigned, 'tok', MINE).catch((e: unknown) => e)
    assert.ok(signedOutOfEstivaId(signing), 'signing: not told apart from an expired token')
    assert.ok(signing instanceof SignerTokenExpired, 'signing: code that reads an expired token no longer sees an ended sign-in')
    const decrypting = await first.decrypt('ct', 'tok').catch((e: unknown) => e)
    assert.ok(signedOutOfEstivaId(decrypting), 'decrypting: not told apart from an expired token')
    assert.equal((decrypting as { status?: number }).status, 401)
    assert.equal(told, 2)
    assert.equal(signedOutOfEstivaId(new SignerTokenExpired()), false, 'an expired token read as signed out')
  })

  it('says the sign-in ended when the signer belongs to someone else', async () => {
    const m = make(fake(signedBy(OTHER)))
    await assert.rejects(m.first.sign(unsigned, 'tok', MINE), { name: 'SignerTokenExpired' })
    assert.equal(m.id(), 0)
  })

  it('signs nowhere a request whose app has signed out meanwhile: not on the device, not through Estiva ID (PEEKS-26)', async () => {
    const f = fake(signedBy(OTHER))
    const m = make(f)
    const signing = await m.first.sign({ ...unsigned, pubkey: '' }, 'tok').catch((e: unknown) => e)
    assert.equal(m.id(), 0)
    assert.equal(f.sent.length, 0)
    assert.ok(signedOutOfEstivaId(signing))
  })

  it('does not decrypt for another person’s key when the account was switched in another tab', async () => {
    const f = fake((r) => (r.method === 'get_public_key' ? { id: r.id, result: OTHER } : { id: r.id, result: 'secret' }))
    const m = make(f, http(), MINE)
    await assert.rejects(m.first.decrypt('ct', 'tok'), { name: 'Nip44Refused', status: 401 })
    await assert.rejects(m.first.encrypt('p', 'tok'), { name: 'Nip44Refused', status: 401 })
    assert.equal(f.sent.filter((r) => r.method.startsWith('nip44')).length, 0)
    assert.deepEqual(m.h.asked, [])
  })

  it('decrypts and encrypts nothing with another person’s key when the account is switched in another tab after the app has worked', async () => {
    let now = MINE
    // As the signer does (SPEC §4.3): it opens and seals for its own person only.
    const f = fake((r) => {
      if (r.method === 'sign_event') return signedBy(now)(r)
      if (r.method === 'get_public_key') return { id: r.id, result: now }
      return r.params[0] === now ? { id: r.id, result: 'secret' } : { id: r.id, error: 'peer_not_allowed' }
    })
    const m = make(f, http(), MINE)
    await m.first.sign(unsigned, 'tok', MINE)
    assert.equal(await m.first.decrypt('ct', 'tok'), 'secret')
    now = OTHER
    await assert.rejects(m.first.decrypt('ct', 'tok'), { name: 'Nip44Refused', status: 401 })
    await assert.rejects(m.first.encrypt('p', 'tok'), { name: 'Nip44Refused', status: 401 })
    assert.deepEqual(m.h.asked, [])
  })

  it('does not hand a slow signer’s work to Estiva ID once the signer has answered on this page', async () => {
    mock.timers.enable({ apis: ['setTimeout'] })
    let silent = false
    const f = fake((r) => (silent ? undefined : { id: r.id, result: r.method === 'get_public_key' ? MINE : 'plain' }))
    const m = make(f, http(), MINE)
    assert.equal(await m.first.decrypt('ct', 'tok'), 'plain')
    silent = true
    const slow = m.first.decrypt('ct2', 'tok')
    const refused = assert.rejects(slow, { name: 'SignerNoAnswer' })
    // Let the request reach the signer, then let its 30 s (it has answered before) run out.
    await new Promise((resolve) => setImmediate(resolve))
    mock.timers.tick(30_000)
    await refused
    assert.deepEqual(m.h.asked, [])
    mock.timers.reset()
  })

  it('never signs or decrypts through Estiva ID when the signer on this address is silent from the first request (PEEKS-26), and says so', async () => {
    mock.timers.enable({ apis: ['setTimeout'] })
    // A laptop waking: the signer's page loaded before the network was back and answers nothing.
    let silent = true
    const f = fake((r) => (silent ? undefined : { id: r.id, result: r.method === 'get_public_key' ? MINE : 'plain' }))
    let reports = 0
    const h = http()
    let signedViaId = 0
    const first = deviceFirst({
      base: 'https://id.example',
      pubkey: () => MINE,
      signer: f.signer,
      signViaEstivaId: async (u: typeof unsigned) => {
        signedViaId++
        return { ...u, id: 'x'.repeat(64), sig: 'y'.repeat(128) } as never
      },
      fetch: h.fetch as never,
      onNoAnswer: () => reports++,
    } as never)
    const signing = assert.rejects(first.sign(unsigned, 'tok', MINE), { name: 'SignerNoAnswer' })
    await new Promise((resolve) => setImmediate(resolve))
    mock.timers.tick(5_000)
    await signing
    // The page did not move to Estiva ID: the next request goes to the device, which now answers.
    silent = false
    assert.equal(await first.decrypt('ct', 'tok'), 'plain')
    assert.equal(signedViaId, 0)
    assert.deepEqual(h.asked, [])
    assert.equal(first.viaEstivaId, false)
    assert.equal(reports, 1)
    mock.timers.reset()
  })

  it('refuses with the status the server gives for the reason, so the app does not retry', async () => {
    const m = make(
      fake((r) =>
        r.method === 'get_public_key'
          ? { id: r.id, result: MINE }
          : { id: r.id, error: r.method === 'sign_event' ? 'kind_not_allowed' : 'undecryptable' },
      ),
      http(),
      MINE,
    )
    await assert.rejects(m.first.sign(unsigned, 'tok'), { name: 'SignRefused', status: 422 })
    await assert.rejects(m.first.decrypt('ct', 'tok'), { name: 'Nip44Refused', status: 400 })
    assert.equal(m.id(), 0)
  })
})
