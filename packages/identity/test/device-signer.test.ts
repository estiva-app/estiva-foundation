/**
 * Asking the signer on the person's device (deabcb2d): what an app gets back
 * for each answer the signer can give. The transport is a fake signer that
 * answers like Estiva ID's `/signer` page; time is the test's clock.
 */
import { afterEach, describe, it, mock } from 'node:test'
import assert from 'node:assert/strict'
import { deviceSigner, frameTransport } from '../dist/index.js'

const MINE = 'a1'.repeat(32)
const OTHER = 'b2'.repeat(32)

interface Req { id: string; method: string; params: string[] }
interface Rep { id?: string; result?: string; error?: string; message?: string }

/** A signer whose answers the test writes. */
function fakeSigner(answer: (request: Req) => Rep | Rep[] | undefined) {
  const sent: Req[] = []
  let deliver: (reply: Rep) => void = () => {}
  return {
    sent,
    reply: (r: Rep) => deliver(r),
    transport: {
      send(request: Req) {
        sent.push(request)
        const replies = answer(request)
        for (const r of [replies ?? []].flat()) queueMicrotask(() => deliver(r))
      },
      listen(onReply: (r: Rep) => void) {
        deliver = onReply
        return () => {
          deliver = () => {}
        }
      },
      close() {},
    },
  }
}

const signedBy = (pubkey: string, request: Req) => ({
  id: request.id,
  result: JSON.stringify({ ...JSON.parse(request.params[0] ?? '{}'), pubkey, id: 'e'.repeat(64), sig: 'f'.repeat(128) }),
})

const unsigned = { kind: 1, created_at: 1765400000, tags: [['t', 'x']], content: 'hi' }

afterEach(() => mock.timers.reset())

describe('signing on the device', () => {
  it('sends the event as NIP-46 sign_event and returns the signed event', async () => {
    const fake = fakeSigner((r) => (r.method === 'sign_event' ? signedBy(MINE, r) : undefined))
    const signer = deviceSigner({ transport: fake.transport, onLocked: () => {} })
    const event = await signer.signEvent({ ...unsigned, pubkey: OTHER })
    assert.equal(fake.sent[0]?.method, 'sign_event')
    // The app's pubkey is never sent: the signer signs as the signed-in person.
    assert.deepEqual(JSON.parse(fake.sent[0]?.params[0] ?? ''), unsigned)
    assert.equal(event.pubkey, MINE)
  })

  it('throws the server’s reason when the signer refuses', async () => {
    const fake = fakeSigner((r) => ({ id: r.id, error: 'kind_not_allowed', message: 'App estiva-peek may not sign kind 30023' }))
    const signer = deviceSigner({ transport: fake.transport, onLocked: () => {} })
    await assert.rejects(signer.signEvent(unsigned), (e: Error & { code?: string }) => e.name === 'DeviceSignerRefused' && e.code === 'kind_not_allowed')
  })

  it('on "locked", shows the Continue card and waits for the same request to be answered once the key opens', async () => {
    mock.timers.enable({ apis: ['setTimeout'] })
    const fake = fakeSigner((r) => ({ id: r.id, result: 'auth_url', error: 'https://id.estiva.app/unlock?app=Peek' }))
    const shown: string[] = []
    const signer = deviceSigner({ transport: fake.transport, onLocked: (url) => shown.push(url) })
    let done = false
    const signing = signer.signEvent(unsigned).then((e) => {
      done = true
      return e
    })
    await Promise.resolve()
    await Promise.resolve()
    assert.deepEqual(shown, ['https://id.estiva.app/unlock?app=Peek'])
    // A person may take a while to tap: no deadline while locked.
    mock.timers.tick(60_000)
    await Promise.resolve()
    assert.equal(done, false)
    fake.reply(signedBy(MINE, fake.sent[0] as Req))
    assert.equal((await signing).pubkey, MINE)
  })

  it('says "not on this device" so the app keeps asking Estiva ID', async () => {
    const fake = fakeSigner((r) => ({ id: r.id, error: 'not_on_device' }))
    const signer = deviceSigner({ transport: fake.transport, onLocked: () => {} })
    await assert.rejects(signer.signEvent(unsigned), { name: 'DeviceSignerNotOnDevice' })
  })

  it('says "no answer" when a signer that cannot be loaded again stays silent', async () => {
    mock.timers.enable({ apis: ['setTimeout'] })
    const fake = fakeSigner(() => undefined)
    const signer = deviceSigner({ transport: fake.transport, onLocked: () => {} })
    const signing = signer.signEvent(unsigned)
    mock.timers.tick(5_000)
    await assert.rejects(signing, { name: 'DeviceSignerNoAnswer' })
  })

  it('takes the Continue card away only once every request that met the locked key is answered', async () => {
    // First sign meets the lock; a later refusal of another request must not hide the card.
    const fake = fakeSigner((r) =>
      r.method === 'sign_event'
        ? { id: r.id, result: 'auth_url', error: 'https://id.estiva.app/unlock?app=Peek' }
        : { id: r.id, error: 'kind_not_allowed' },
    )
    const events: string[] = []
    const signer = deviceSigner({
      transport: fake.transport,
      onLocked: () => events.push('locked'),
      onUnlocked: () => events.push('unlocked'),
    })
    const signing = signer.signEvent(unsigned)
    await Promise.resolve()
    await Promise.resolve()
    await assert.rejects(signer.encryptToSelf('x'), { name: 'DeviceSignerRefused' })
    assert.deepEqual(events, ['locked'])
    fake.reply(signedBy(MINE, fake.sent[0] as Req))
    await signing
    assert.deepEqual(events, ['locked', 'unlocked'])
  })

  it('counts the deadline from when the signer’s page has loaded, not from a slow first load', async () => {
    mock.timers.enable({ apis: ['setTimeout'] })
    // Estiva ID's /signer page in a frame, whose load the test fires; the page signs what it is sent.
    let onLoad = () => {}
    let onMessage: (event: { source: unknown; origin: string; data: unknown }) => void = () => {}
    const window = {
      postMessage(request: Req) {
        queueMicrotask(() => onMessage({ source: window, origin: 'https://id.estiva.app', data: signedBy(MINE, request) }))
      },
    }
    const frame = {
      src: '',
      hidden: false,
      contentWindow: window,
      addEventListener: (_: 'load', listener: () => void) => {
        onLoad = listener
      },
      remove() {},
    }
    const transport = frameTransport('https://id.estiva.app', {
      createFrame: () => frame,
      appendFrame() {},
      addMessageListener: (listener) => {
        onMessage = listener
        return () => {}
      },
    })
    const signer = deviceSigner({ transport, onLocked: () => {} })
    let failed = false
    const signing = signer.signEvent(unsigned).catch(() => {
      failed = true
      return undefined
    })
    // A cold phone: the page takes 8 s to load. No "no answer" meanwhile.
    mock.timers.tick(8_000)
    await new Promise(setImmediate)
    assert.equal(failed, false)
    onLoad()
    assert.equal((await signing)?.pubkey, MINE)
  })

  it('takes the Continue card away when the signer is closed while a request waits on the key', async () => {
    const fake = fakeSigner((r) => ({ id: r.id, result: 'auth_url', error: 'https://id.estiva.app/unlock?app=Peek' }))
    const events: string[] = []
    const signer = deviceSigner({
      transport: fake.transport,
      onLocked: () => events.push('locked'),
      onUnlocked: () => events.push('unlocked'),
    })
    const signing = signer.signEvent(unsigned)
    signing.catch(() => {})
    await new Promise(setImmediate)
    signer.close()
    await assert.rejects(signing, { name: 'DeviceSignerNoAnswer' })
    assert.deepEqual(events, ['locked', 'unlocked'])
  })

  it('gives a signer that has answered before longer than 5 s, while it checks the sign-in on a slow connection', async () => {
    mock.timers.enable({ apis: ['setTimeout'] })
    let answer = true
    const fake = fakeSigner((r) => (answer ? signedBy(MINE, r) : undefined))
    const signer = deviceSigner({ transport: fake.transport, onLocked: () => {} })
    await signer.signEvent(unsigned)
    answer = false
    let failed = false
    const slow = signer.signEvent(unsigned).catch(() => {
      failed = true
    })
    mock.timers.tick(6_000)
    await new Promise(setImmediate)
    assert.equal(failed, false)
    fake.reply(signedBy(MINE, fake.sent[1] as Req))
    await slow
    assert.equal(failed, false)
  })
})

describe('a signer page that went silent is loaded again (PEEKS-26)', () => {
  /** A signer page that answers nothing until the test brings it back with a reload. */
  function reloadable() {
    const sent: Req[] = []
    let deliver: (reply: Rep) => void = () => {}
    let page = 0
    let answersFromPage = Infinity
    return {
      sent,
      reloads: () => page,
      answerFromPage: (n: number) => (answersFromPage = n),
      reply: (r: Rep) => deliver(r),
      transport: {
        send(request: Req) {
          sent.push(request)
          if (page >= answersFromPage) queueMicrotask(() => deliver(signedBy(MINE, request)))
        },
        listen(onReply: (r: Rep) => void) {
          deliver = onReply
          return () => {}
        },
        reload() {
          page += 1
        },
        close() {},
      },
    }
  }

  it('loads the page again and asks again when the first answer does not come, and signs the request once', async () => {
    mock.timers.enable({ apis: ['setTimeout'] })
    const fake = reloadable()
    fake.answerFromPage(1)
    const signer = deviceSigner({ transport: fake.transport, onLocked: () => {} })
    const signing = signer.signEvent(unsigned)
    mock.timers.tick(5_000)
    const signed = await signing
    assert.equal(signed.pubkey, MINE)
    assert.equal(fake.reloads(), 1)
    assert.equal(fake.sent.length, 2)
    // Sent again under a new id, so a late answer from the old page meets nothing waiting.
    assert.notEqual(fake.sent[0]?.id, fake.sent[1]?.id)
  })

  it('says "no answer" only after the page was loaded again twice and stayed silent', async () => {
    mock.timers.enable({ apis: ['setTimeout'] })
    const fake = reloadable()
    const signer = deviceSigner({ transport: fake.transport, onLocked: () => {} })
    let failed: unknown
    const signing = signer.signEvent(unsigned).catch((e) => (failed = e))
    mock.timers.tick(5_000)
    mock.timers.tick(15_000)
    await new Promise(setImmediate)
    assert.equal(failed, undefined)
    mock.timers.tick(30_000)
    await signing
    assert.equal((failed as Error)?.name, 'DeviceSignerNoAnswer')
    assert.equal(fake.reloads(), 2)
  })

  it('never loads again a page holding a request that waits on the passkey tap', async () => {
    mock.timers.enable({ apis: ['setTimeout'] })
    const fake = reloadable()
    const signer = deviceSigner({ transport: fake.transport, onLocked: () => {} })
    const waitingOnTap = signer.signEvent(unsigned)
    waitingOnTap.catch(() => {})
    fake.reply({ id: (fake.sent[0] as Req).id, result: 'auth_url', error: 'https://id.estiva.app/unlock?app=Peek' })
    const silent = signer.encryptToSelf('x').catch((e) => e)
    mock.timers.tick(30_000)
    mock.timers.tick(30_000)
    mock.timers.tick(30_000)
    assert.equal(((await silent) as Error).name, 'DeviceSignerNoAnswer')
    assert.equal(fake.reloads(), 0)
    fake.reply(signedBy(MINE, fake.sent[0] as Req))
    assert.equal((await waitingOnTap).pubkey, MINE)
  })
})

describe('the signer says unasked that the sign-in ended (8f51dd07)', () => {
  it('tells the app, with no request waiting, so it shows its sign-in screen now', () => {
    const fake = fakeSigner(() => undefined)
    let signedOut = 0
    deviceSigner({ transport: fake.transport, onLocked: () => {}, onSignedOut: () => (signedOut += 1) })
    fake.reply({ error: 'not_signed_in' })
    assert.equal(signedOut, 1)
  })

  it('takes no other message without an id as a sign-out, and leaves a waiting request alone', async () => {
    const fake = fakeSigner(() => undefined)
    let signedOut = 0
    const signer = deviceSigner({ transport: fake.transport, onLocked: () => {}, onSignedOut: () => (signedOut += 1) })
    const signing = signer.signEvent(unsigned)
    fake.reply({ error: 'kind_not_allowed' })
    fake.reply({ result: 'pong' })
    assert.equal(signedOut, 0)
    const request = fake.sent[0] as Req
    fake.reply(signedBy(MINE, request))
    assert.equal((await signing).pubkey, MINE)
  })

  it('reaches the app through the frame, and only from Estiva ID’s frame', () => {
    let onMessage: (event: { source: unknown; origin: string; data: unknown }) => void = () => {}
    const window = { postMessage() {} }
    const transport = frameTransport('https://id.estiva.app', {
      createFrame: () => ({ src: '', hidden: false, contentWindow: window, addEventListener() {}, remove() {} }),
      appendFrame() {},
      addMessageListener: (listener) => {
        onMessage = listener
        return () => {}
      },
    })
    let signedOut = 0
    deviceSigner({ transport, onLocked: () => {}, onSignedOut: () => (signedOut += 1) })
    onMessage({ source: {}, origin: 'https://id.estiva.app', data: { error: 'not_signed_in' } })
    onMessage({ source: window, origin: 'https://evil.example', data: { error: 'not_signed_in' } })
    assert.equal(signedOut, 0)
    onMessage({ source: window, origin: 'https://id.estiva.app', data: { error: 'not_signed_in' } })
    assert.equal(signedOut, 1)
  })
})

describe('the signer for the app’s own sign-in', () => {
  it('signs when the signer’s person is the app’s', async () => {
    const fake = fakeSigner((r) => (r.method === 'get_public_key' ? { id: r.id, result: MINE } : signedBy(MINE, r)))
    const signer = deviceSigner({ transport: fake.transport, onLocked: () => {} }).asSigner(MINE)
    assert.equal((await signer.sign({ ...unsigned, pubkey: MINE })).pubkey, MINE)
  })

  it('is signed out when Estiva ID’s sign-in is now someone else, and signs nothing', async () => {
    const fake = fakeSigner((r) => (r.method === 'get_public_key' ? { id: r.id, result: OTHER } : signedBy(OTHER, r)))
    const signer = deviceSigner({ transport: fake.transport, onLocked: () => {} }).asSigner(MINE)
    await assert.rejects(signer.sign({ ...unsigned, pubkey: MINE }), { name: 'DeviceSignerSignedOut' })
    assert.equal(fake.sent.filter((r) => r.method === 'sign_event').length, 0)
  })

  it('is signed out when the signer says the sign-in has ended', async () => {
    const fake = fakeSigner((r) => ({ id: r.id, error: 'not_signed_in' }))
    const signer = deviceSigner({ transport: fake.transport, onLocked: () => {} }).asSigner(MINE)
    await assert.rejects(signer.sign({ ...unsigned, pubkey: MINE }), { name: 'DeviceSignerSignedOut' })
  })
})

describe('encrypting on the device', () => {
  it('asks NIP-44 with the person’s own pubkey as the peer', async () => {
    const fake = fakeSigner((r) =>
      r.method === 'get_public_key' ? { id: r.id, result: MINE } : { id: r.id, result: `sealed:${r.params[1]}` },
    )
    const signer = deviceSigner({ transport: fake.transport, onLocked: () => {} })
    assert.equal(await signer.encryptToSelf('read up to 42'), 'sealed:read up to 42')
    const call = fake.sent.find((r) => r.method === 'nip44_encrypt')
    assert.deepEqual(call?.params, [MINE, 'read up to 42'])
  })
})
