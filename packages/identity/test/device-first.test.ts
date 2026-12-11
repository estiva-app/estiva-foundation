/**
 * What an app gets from `deviceFirst`: the device's answer, or Estiva ID's where
 * the device cannot answer, with the errors the app already classifies on.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { deviceFirst, deviceSigner } from '../dist/index.js'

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

function make(f: ReturnType<typeof fake> | undefined, h = http()) {
  let signedViaId = 0
  const first = deviceFirst({
    base: 'https://id.example',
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

  it('says the sign-in ended when the signer belongs to someone else', async () => {
    const m = make(fake(signedBy(OTHER)))
    await assert.rejects(m.first.sign(unsigned, 'tok', MINE), { name: 'SignerTokenExpired' })
    assert.equal(m.id(), 0)
  })

  it('refuses with the status the server gives for the reason, so the app does not retry', async () => {
    const m = make(fake((r) => ({ id: r.id, error: r.method === 'sign_event' ? 'kind_not_allowed' : 'undecryptable' })))
    await assert.rejects(m.first.sign(unsigned, 'tok'), { name: 'SignRefused', status: 422 })
    await assert.rejects(m.first.decrypt('ct', 'tok'), { name: 'Nip44Refused', status: 400 })
    assert.equal(m.id(), 0)
  })
})
