/**
 * Asking the signer on the person's device (deabcb2d): what an app gets back
 * for each answer the signer can give. The transport is a fake signer that
 * answers like Estiva ID's `/signer` page; time is the test's clock.
 */
import { afterEach, describe, it, mock } from 'node:test'
import assert from 'node:assert/strict'
import { deviceFirst, deviceSigner, frameTransport } from '../dist/index.js'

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

describe('telling the app that a silent signer is being asked again (PEEKS-26)', () => {
  /** A signer that answers nothing by itself, and whose page can be loaded again. */
  const silentSigner = (onSilent: (silent: boolean) => void, onLocked: (url: string) => void = () => {}) => {
    const fake = fakeSigner(() => undefined)
    const signer = deviceSigner({ transport: { ...fake.transport, reload: async () => {} }, onLocked, onSilent })
    const flush = () => new Promise((resolve) => setImmediate(resolve))
    return { fake, signer, flush }
  }

  it('stops saying so once the signer asks for the passkey: the Continue card says what to do', async () => {
    mock.timers.enable({ apis: ['setTimeout'] })
    const told: boolean[] = []
    const { fake, signer, flush } = silentSigner((silent) => told.push(silent))
    const key = signer.getPublicKey()
    mock.timers.tick(5_000)
    await flush()
    fake.reply({ id: fake.sent.at(-1)?.id, result: 'auth_url', error: 'https://id.estiva.app/unlock' })
    assert.deepEqual(told, [true, false])
    fake.reply({ id: fake.sent.at(-1)?.id, result: 'a1' })
    assert.equal(await key, 'a1')
  })

  it('stops saying so when the signer is closed', async () => {
    mock.timers.enable({ apis: ['setTimeout'] })
    const told: boolean[] = []
    const { signer, flush } = silentSigner((silent) => told.push(silent))
    const key = assert.rejects(signer.getPublicKey())
    mock.timers.tick(5_000)
    await flush()
    signer.close()
    await key
    assert.deepEqual(told, [true, false])
  })

  it('still asks again, and still answers, when the app throws on hearing it', async () => {
    mock.timers.enable({ apis: ['setTimeout'] })
    const { fake, signer, flush } = silentSigner(() => {
      throw new Error('a screen broke')
    })
    const key = signer.getPublicKey()
    mock.timers.tick(5_000)
    await flush()
    assert.equal(fake.sent.length, 2)
    fake.reply({ id: fake.sent.at(-1)?.id, result: 'a1' })
    assert.equal(await key, 'a1')
  })
})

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
  /**
   * Estiva ID's signer page in a browser's frame: each page load is the test's to finish, a page signs what it is
   * sent only if the test says it answers, and the network or the tab coming back is the test's to say.
   */
  function browser() {
    const pages: { sent: Req[]; load: () => void; answer: (r: Req) => void; answers: boolean; removed: boolean }[] = []
    let onMessage: (event: { source: unknown; origin: string; data: unknown }) => void = () => {}
    let wake = () => {}
    const windows: unknown[] = []
    const say = (source: unknown, data: Rep) => onMessage({ source, origin: 'https://id.estiva.app', data })
    const transport = frameTransport('https://id.estiva.app', {
      createFrame: () => {
        const page = { sent: [] as Req[], load: () => {}, answer: (_: Req) => {}, answers: false, removed: false }
        const contentWindow = {
          postMessage(request: Req) {
            page.sent.push(request)
            if (page.answers) queueMicrotask(() => page.answer(request))
          },
        }
        windows.push(contentWindow)
        page.answer = (r) => say(contentWindow, r.method === 'sign_event' ? signedBy(MINE, r) : { id: r.id, result: r.method === 'get_public_key' ? MINE : 'opened' })
        pages.push(page)
        return {
          src: '',
          hidden: false,
          contentWindow,
          addEventListener: (_: 'load', listener: () => void) => {
            page.load = listener
          },
          remove() {
            page.removed = true
          },
        }
      },
      appendFrame() {},
      addMessageListener: (listener) => {
        onMessage = listener
        return () => {}
      },
    })
    const options = {
      transport,
      onLocked: () => {},
      onWake: (listener: () => void) => {
        wake = listener
        return () => {}
      },
    }
    const hold = (_: Req, locked: Rep) => say(windows[0], locked)
    return { pages, signer: deviceSigner(options as never), hold, wake: () => wake() }
  }
  const flush = () => new Promise((resolve) => setImmediate(resolve))
  const pass = async (ms: number) => {
    mock.timers.tick(ms)
    await flush()
  }
  /** A request's end: its event's pubkey, or the name of what it failed with; undefined while it waits. */
  function outcome(asked: Promise<{ pubkey: string }>) {
    const seen: { is?: string } = {}
    asked.then((event) => (seen.is = event.pubkey), (error: Error) => (seen.is = error.name))
    return seen
  }

  it('a laptop waking: the page that loaded with no network is replaced, and the request is signed once', async () => {
    mock.timers.enable({ apis: ['setTimeout'] })
    const b = browser()
    const signing = outcome(b.signer.signEvent(unsigned))
    b.pages[0]?.load()
    await flush()
    await pass(5_000)
    assert.equal(b.pages.length, 2)
    assert.equal(b.pages[0]?.removed, true)
    Object.assign(b.pages[1] ?? {}, { answers: true })
    b.pages[1]?.load()
    await flush()
    assert.equal(signing.is, MINE)
    assert.equal(b.pages[1]?.sent.length, 1)
  })

  it('fails once the new page was silent too, and signs a late answer to nothing', async () => {
    mock.timers.enable({ apis: ['setTimeout'] })
    const b = browser()
    const signing = outcome(b.signer.signEvent(unsigned))
    b.pages[0]?.load()
    await flush()
    await pass(5_000)
    b.pages[1]?.load()
    await flush()
    await pass(14_999)
    assert.equal(signing.is, undefined)
    await pass(1)
    assert.equal(signing.is, 'DeviceSignerNoAnswer')
    assert.equal(b.pages.length, 2)
  })

  it('lets a new page finish its own slow sign-in check while more requests keep coming', async () => {
    mock.timers.enable({ apis: ['setTimeout'] })
    const b = browser()
    const asked = [outcome(b.signer.signEvent(unsigned))]
    b.pages[0]?.load()
    await flush()
    await pass(5_000)
    b.pages[1]?.load()
    await flush()
    // An app opening: a request a second, while the new page needs 9 s before it can answer anything.
    for (let second = 0; second < 9; second++) {
      asked.push(outcome(b.signer.signEvent(unsigned)))
      await pass(1_000)
    }
    assert.equal(b.pages.length, 2)
    for (const request of b.pages[1]?.sent ?? []) b.pages[1]?.answer(request)
    await flush()
    assert.deepEqual(asked.map((a) => a.is), asked.map(() => MINE))
  })

  it('fails the first request on time though others keep coming after it', async () => {
    mock.timers.enable({ apis: ['setTimeout'] })
    const b = browser()
    const first = outcome(b.signer.signEvent(unsigned))
    b.pages[0]?.load()
    await flush()
    for (let second = 0; second < 21; second++) {
      b.signer.signEvent(unsigned).catch(() => {})
      b.pages.at(-1)?.load()
      await pass(1_000)
    }
    assert.equal(first.is, 'DeviceSignerNoAnswer')
  })

  it('counts the second deadline from when the new page has loaded', async () => {
    mock.timers.enable({ apis: ['setTimeout'] })
    const b = browser()
    const signing = outcome(b.signer.signEvent(unsigned))
    b.pages[0]?.load()
    await flush()
    await pass(5_000)
    // A phone: the new page takes 16 s to load.
    await pass(16_000)
    assert.equal(signing.is, undefined)
    Object.assign(b.pages[1] ?? {}, { answers: true })
    b.pages[1]?.load()
    await flush()
    assert.equal(signing.is, MINE)
  })

  it('sends a request once to the new page when the old one never loaded', async () => {
    mock.timers.enable({ apis: ['setTimeout'] })
    const b = browser()
    const signing = outcome(b.signer.signEvent(unsigned))
    // 20 s for a page that never loads, then the request's own 5 s.
    await pass(20_000)
    await pass(5_000)
    Object.assign(b.pages[1] ?? {}, { answers: true })
    b.pages[1]?.load()
    await flush()
    assert.equal(signing.is, MINE)
    assert.equal(b.pages[1]?.sent.length, 1)
  })

  it('asks again at once when the network or the tab comes back, with the whole wait again', async () => {
    mock.timers.enable({ apis: ['setTimeout'] })
    const b = browser()
    const signing = outcome(b.signer.signEvent(unsigned))
    b.pages[0]?.load()
    await flush()
    await pass(5_000)
    b.pages[1]?.load()
    await flush()
    await pass(14_000)
    b.wake()
    assert.equal(b.pages.length, 3)
    b.pages[2]?.load()
    await flush()
    // Past the old deadline: the new page still has its time.
    await pass(9_000)
    assert.equal(signing.is, undefined)
    for (const request of b.pages[2]?.sent ?? []) b.pages[2]?.answer(request)
    await flush()
    assert.equal(signing.is, MINE)
  })

  it('still fails a request whose network keeps dropping and coming back', async () => {
    mock.timers.enable({ apis: ['setTimeout'] })
    const b = browser()
    const signing = outcome(b.signer.signEvent(unsigned))
    b.pages[0]?.load()
    await flush()
    await pass(5_000)
    for (let second = 0; second < 36; second += 4) {
      b.pages.at(-1)?.load()
      await flush()
      await pass(4_000)
      b.wake()
    }
    assert.equal(signing.is, 'DeviceSignerNoAnswer')
  })

  it('keeps the page that can say the sign-in ended when the tab comes back after a failure', async () => {
    mock.timers.enable({ apis: ['setTimeout'] })
    const b = browser()
    const failed = outcome(b.signer.signEvent(unsigned))
    b.pages[0]?.load()
    await flush()
    await pass(5_000)
    b.pages[1]?.load()
    await flush()
    await pass(15_000)
    assert.equal(failed.is, 'DeviceSignerNoAnswer')
    // It recovers and answers late; the person then signs out elsewhere, and only this page knows to say so.
    b.pages[1]?.answer(b.pages[1]?.sent[0] as Req)
    b.wake()
    assert.equal(b.pages.length, 2)
    assert.equal(b.pages[1]?.removed, false)
  })

  it('leaves a working page alone when the tab comes back', async () => {
    mock.timers.enable({ apis: ['setTimeout'] })
    const b = browser()
    Object.assign(b.pages[0] ?? {}, { answers: true })
    b.pages[0]?.load()
    await b.signer.signEvent(unsigned)
    const next = b.signer.signEvent(unsigned)
    b.wake()
    await next
    assert.equal(b.pages.length, 1)
  })

  it('after a failure, Try again asks a new page at once', async () => {
    mock.timers.enable({ apis: ['setTimeout'] })
    const b = browser()
    const failed = outcome(b.signer.signEvent(unsigned))
    b.pages[0]?.load()
    await flush()
    await pass(5_000)
    b.pages[1]?.load()
    await flush()
    await pass(15_000)
    await pass(1_000)
    assert.equal(failed.is, 'DeviceSignerNoAnswer')
    const again = outcome(b.signer.signEvent(unsigned))
    assert.equal(b.pages.length, 3)
    Object.assign(b.pages[2] ?? {}, { answers: true })
    b.pages[2]?.load()
    await flush()
    assert.equal(again.is, MINE)
    assert.equal(b.pages[2]?.sent.length, 1)
  })

  /** Estiva ID down: the first page and the one after it are silent, and a request already waits on the second. */
  async function waitingOnADeadPage() {
    mock.timers.enable({ apis: ['setTimeout'] })
    const b = browser()
    const app = deviceFirst({ base: 'https://id.estiva.app', signer: () => b.signer, signViaEstivaId: async () => assert.fail('asked the server to sign'), pubkey: () => MINE })
    const asks = {
      sign: () => app.sign({ ...unsigned, pubkey: MINE }, 'token', MINE),
      decrypt: () => app.decrypt('sealed', 'token').then((text) => ({ pubkey: text })),
      encrypt: () => app.encrypt('plain', 'token').then((text) => ({ pubkey: text })),
    }
    const before = Object.values(asks).map((asked) => outcome(asked()))
    b.pages[0]?.load()
    await flush()
    await pass(5_000)
    b.pages[1]?.load()
    await flush()
    return { b, asks, before }
  }
  /** Estiva ID is back: every page loaded from now on answers. */
  async function runAnswering(b: ReturnType<typeof browser>, seconds: number) {
    const dead = b.pages.length
    const loaded = new Set<unknown>()
    for (let second = 0; second < seconds; second++) {
      for (const page of b.pages.slice(dead))
        if (!loaded.has(page)) {
          loaded.add(page)
          page.answers = true
          page.load()
          await flush()
        }
      await pass(1_000)
    }
  }

  for (const op of ['sign', 'decrypt', 'encrypt'] as const) for (const asked of [0, 4, 10, 14]) {
    it(`a ${op} pressed ${asked} s into another request's wait on a dead page is answered within its own 20 s`, async () => {
      const { b, asks, before } = await waitingOnADeadPage()
      for (let second = 0; second < asked; second++) await pass(1_000)
      const pressed = outcome(asks[op]())
      await runAnswering(b, 21)
      assert.equal(pressed.is, op === 'sign' ? MINE : 'opened')
      // The older ones may fail on their own deadline; what they must never do is take the new one with them.
      for (const { is } of before) assert.ok(is === MINE || is === 'opened' || is === 'SignerNoAnswer', is)
    })
  }

  it('a request pressed into a wait that stays silent still fails within its own 20 s', async () => {
    const { b, asks } = await waitingOnADeadPage()
    await pass(4_000)
    const pressed = outcome(asks.decrypt())
    for (let second = 0; second < 21; second++) {
      b.pages.at(-1)?.load()
      await pass(1_000)
    }
    assert.equal(pressed.is, 'SignerNoAnswer')
  })

  it('never loads again a page holding a request that waits on the passkey tap', async () => {
    mock.timers.enable({ apis: ['setTimeout'] })
    const b = browser()
    const onTap = outcome(b.signer.signEvent(unsigned))
    b.pages[0]?.load()
    await flush()
    const held = b.pages[0]?.sent[0] as Req
    // The page is asked again while it holds that one, and stays silent on the rest.
    const locked = { id: held.id, result: 'auth_url', error: 'https://id.estiva.app/unlock?app=Peek' }
    const silent = outcome(b.signer.signEvent(unsigned))
    await flush()
    b.hold(held, locked)
    await pass(30_000)
    b.wake()
    await pass(30_000)
    assert.equal(silent.is, 'DeviceSignerNoAnswer')
    assert.equal(b.pages.length, 1)
    b.pages[0]?.answer(held)
    await flush()
    assert.equal(onTap.is, MINE)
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

describe('encrypting and decrypting as the app’s own sign-in', () => {
  /** Answers as the real signer: its own person only, and `who` can change as an account switch does. */
  const signerOf = (who: { now: string }) =>
    fakeSigner((r) => {
      if (r.method === 'get_public_key') return { id: r.id, result: who.now }
      if (r.method === 'sign_event') return signedBy(who.now, r)
      return r.params[0] === who.now ? { id: r.id, result: `done:${r.params[1]}` } : { id: r.id, error: 'peer_not_allowed' }
    })
  const methods = (fake: { sent: { method: string }[] }) => fake.sent.map((r) => r.method)

  it('sends one request for each item, after one check of who is signed in', async () => {
    const fake = signerOf({ now: MINE })
    const signer = deviceSigner({ transport: fake.transport, onLocked: () => {} })
    assert.deepEqual(await Promise.all(['a', 'b', 'c'].map((ct) => signer.decryptFromSelf(ct, MINE))), ['done:a', 'done:b', 'done:c'])
    assert.equal(await signer.encryptToSelf('d', MINE), 'done:d')
    assert.deepEqual(methods(fake), ['get_public_key', 'nip44_decrypt', 'nip44_decrypt', 'nip44_decrypt', 'nip44_encrypt'])
  })

  it('does not ask who is signed in again after a signature has', async () => {
    const fake = signerOf({ now: MINE })
    const signer = deviceSigner({ transport: fake.transport, onLocked: () => {} })
    await signer.asSigner(MINE).sign({ ...unsigned, pubkey: MINE })
    await signer.decryptFromSelf('a', MINE)
    assert.deepEqual(methods(fake), ['get_public_key', 'sign_event', 'nip44_decrypt'])
  })

  it('sends nothing to open or seal when the signer’s person is someone else', async () => {
    const fake = signerOf({ now: OTHER })
    const signer = deviceSigner({ transport: fake.transport, onLocked: () => {} })
    await assert.rejects(signer.decryptFromSelf('a', MINE), { name: 'DeviceSignerSignedOut' })
    await assert.rejects(signer.encryptToSelf('b', MINE), { name: 'DeviceSignerSignedOut' })
    assert.equal(methods(fake).filter((m) => m.startsWith('nip44')).length, 0)
  })

  it('is signed out when the account is switched after the check', async () => {
    const who = { now: MINE }
    const signer = deviceSigner({ transport: signerOf(who).transport, onLocked: () => {} })
    assert.equal(await signer.decryptFromSelf('a', MINE), 'done:a')
    who.now = OTHER
    await assert.rejects(signer.decryptFromSelf('b', MINE), { name: 'DeviceSignerSignedOut' })
    await assert.rejects(signer.encryptToSelf('c', MINE), { name: 'DeviceSignerSignedOut' })
  })

  it('checks again after a check that failed', async () => {
    const who = { now: OTHER }
    const signer = deviceSigner({ transport: signerOf(who).transport, onLocked: () => {} })
    await assert.rejects(signer.decryptFromSelf('a', MINE), { name: 'DeviceSignerSignedOut' })
    who.now = MINE
    assert.equal(await signer.decryptFromSelf('a', MINE), 'done:a')
  })
})
