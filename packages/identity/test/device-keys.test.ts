/**
 * What an app gets from `deviceKeys`: the Continue card's address while the key
 * is locked, the card gone once the key answers, a lost key reported once, and
 * Estiva ID asked where the signer does not answer this page.
 */
import { afterEach, describe, it, mock } from 'node:test'
import assert from 'node:assert/strict'
import { deviceKeys } from '../dist/index.js'

const ME = 'a1'.repeat(32)
const CARD = 'https://id.estiva.app/unlock?app=Ship'
const SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Version/18.0 Mobile/15E148 Safari/604.1'
const CHROME = 'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'
interface Req { id: string; method: string; params: string[] }
interface Rep { id?: string; result?: string; error?: string }

function store() {
  const map = new Map<string, string>()
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  }
}

function setup(opts: { agent?: string; here?: boolean; storage?: ReturnType<typeof store> } = {}) {
  const sent: Req[] = []
  let deliver: (r: Rep) => void = () => {}
  const lost: string[] = []
  const reports: string[] = []
  const reportNames: string[] = []
  const viaId: unknown[] = []
  const frames: { src: string; hidden: boolean; removed: boolean }[] = []
  const storage = opts.storage ?? store()
  let signedOut = 0
  let reportsAtSignOut: string[] = []
  const keys = deviceKeys({
    base: 'https://id.estiva.app/',
    app: 'ship',
    signerAnswersHere: () => opts.here ?? true,
    frames: {
      createFrame: () => {
        const frame = {
          src: '',
          hidden: false,
          removed: false,
          contentWindow: null,
          addEventListener() {},
          remove() {
            frame.removed = true
          },
        }
        frames.push(frame)
        return frame
      },
      appendFrame() {},
      addMessageListener: () => () => {},
    },
    transport: () => ({
      send(r: Req) {
        sent.push(r)
        if (r.method === 'get_public_key') queueMicrotask(() => deliver({ id: r.id, result: ME }))
      },
      listen(on: (r: Rep) => void) {
        deliver = on
        return () => {}
      },
      reload: async () => {},
      close() {},
    }),
    userAgent: () => opts.agent ?? CHROME,
    storage,
    pubkey: () => ME,
    signViaEstivaId: async (unsigned) => {
      viaId.push(unsigned)
      return { ...unsigned, pubkey: ME, id: 'e'.repeat(64), sig: 'f'.repeat(128) }
    },
    onLost: (error) => lost.push(error.message),
    onSignerReport: (error) => {
      reports.push(error.message)
      reportNames.push(error.name)
    },
    onSignedOut: () => {
      signedOut += 1
      reportsAtSignOut = [...reports]
    },
    now: () => 1_000_000,
  })
  // A flush of queued work, not a wait: no clock passes.
  const tick = () => new Promise((resolve) => setImmediate(resolve))
  async function held(method: string): Promise<Req> {
    for (let i = 0; i < 20; i++) {
      const found = [...sent].reverse().find((r: Req) => r.method === method)
      if (found) return found
      await tick()
    }
    throw new Error(`no ${method} reached the signer`)
  }
  return { keys, sent, deliver: (r: Rep) => deliver(r), lost, reports, reportNames, viaId, frames, storage, held, tick, signedOut: () => signedOut, reportsAtSignOut: () => reportsAtSignOut }
}

/** Runs `work` in a browser that says it is, or is not, online. */
async function whileOnline(onLine: boolean, work: () => Promise<void>) {
  const was = Object.getOwnPropertyDescriptor(globalThis, 'navigator')
  Object.defineProperty(globalThis, 'navigator', { value: { onLine }, configurable: true })
  try {
    await work()
  } finally {
    if (was) Object.defineProperty(globalThis, 'navigator', was)
    else delete (globalThis as { navigator?: unknown }).navigator
  }
}

const NOTE = { kind: 1, pubkey: ME, created_at: 1765400000, tags: [], content: 'hi' }
const SIGNED = JSON.stringify({ ...NOTE, id: 'e'.repeat(64), sig: 'f'.repeat(128) })

/** One signature the signer never answers, to its failure. */
async function silentSign(s: ReturnType<typeof setup>) {
  const signing = assert.rejects(s.keys.sign(NOTE, 'tok', ME), { name: 'SignerNoAnswer' })
  await s.held('sign_event')
  mock.timers.tick(30_000)
  // The page is loaded again, and gets its own deadline from then.
  await s.tick()
  mock.timers.tick(15_000)
  await signing
}

/** One signature the signer answers. */
async function answeredSign(s: ReturnType<typeof setup>) {
  const before = s.sent.length
  const signing = s.keys.sign(NOTE, 'tok', ME)
  await s.tick()
  const request = s.sent.slice(before).reverse().find((r) => r.method === 'sign_event')
  assert.ok(request, 'the signer was asked')
  s.deliver({ id: request.id, result: SIGNED })
  await signing
}

describe('deviceKeys tells the app why a page could not sign on the device (PEEKS-26)', () => {
  afterEach(() => mock.timers.reset())

  it('says it is waiting while a silent signer is asked again, and stops once the request fails', async () => {
    mock.timers.enable({ apis: ['setTimeout'] })
    const s = setup()
    const heard: boolean[] = []
    s.keys.subscribe(() => heard.push(s.keys.signerSilent?.()))
    await silentSign(s)
    assert.deepEqual(heard, [true, false])
  })

  it('stops saying it is waiting once the signer answers', async () => {
    mock.timers.enable({ apis: ['setTimeout'] })
    const s = setup()
    const heard: boolean[] = []
    s.keys.subscribe(() => heard.push(s.keys.signerSilent?.()))
    const signing = s.keys.sign(NOTE, 'tok', ME)
    await s.held('sign_event')
    mock.timers.tick(30_000)
    await s.tick()
    assert.deepEqual(heard, [true])
    s.deliver({ id: (await s.held('sign_event')).id, result: SIGNED })
    await signing
    assert.deepEqual(heard, [true, false])
  })

  it('tells of a silence again once the signer answers, since the first report may have been lost', async () => {
    mock.timers.enable({ apis: ['setTimeout'] })
    const s = setup()
    await silentSign(s)
    await answeredSign(s)
    await answeredSign(s)
    assert.deepEqual(s.reports, ['device signer did not answer', 'device signer did not answer'])
  })

  it('keeps a silence met with no network until the signer answers', async () => {
    mock.timers.enable({ apis: ['setTimeout'] })
    const s = setup()
    await whileOnline(false, () => silentSign(s))
    assert.deepEqual(s.reports, [])
    await whileOnline(true, () => answeredSign(s))
    assert.deepEqual(s.reports, ['device signer did not answer'])
  })

  it('tells a silence met with no network when the signer answers that you are signed out, before the sign-in goes', async () => {
    mock.timers.enable({ apis: ['setTimeout'] })
    const s = setup()
    await whileOnline(false, () => silentSign(s))
    const before = s.sent.length
    const signing = assert.rejects(s.keys.sign(NOTE, 'tok', ME))
    await s.tick()
    const request = s.sent.slice(before).reverse().find((r) => r.method === 'sign_event')
    s.deliver({ id: request?.id, error: 'not_signed_in' })
    await signing
    assert.equal(s.signedOut(), 1)
    assert.deepEqual(s.reportsAtSignOut(), ['device signer did not answer'])
  })

  it('tells a silence again when the signer answers with a refusal', async () => {
    mock.timers.enable({ apis: ['setTimeout'] })
    const s = setup()
    await whileOnline(false, () => silentSign(s))
    const before = s.sent.length
    const signing = assert.rejects(s.keys.sign(NOTE, 'tok', ME))
    await s.tick()
    const request = s.sent.slice(before).reverse().find((r) => r.method === 'sign_event')
    s.deliver({ id: request?.id, error: 'policy_violation' })
    await signing
    assert.deepEqual(s.reports, ['device signer did not answer'])
  })

  it('names the two reports apart, so a reporter that drops repeats by name and line sends both', async () => {
    mock.timers.enable({ apis: ['setTimeout'] })
    const s = setup()
    await silentSign(s)
    const before = s.sent.length
    const signing = s.keys.sign(NOTE, 'tok', ME)
    await s.tick()
    const request = s.sent.slice(before).reverse().find((r) => r.method === 'sign_event')
    s.deliver({ id: request?.id, error: 'not_on_device' })
    await signing
    assert.equal(new Set(s.reportNames).size, 2)
  })

  it('reports a silent signer once, and signs nothing through Estiva ID', async () => {
    mock.timers.enable({ apis: ['setTimeout'] })
    const s = setup()
    // The signer answered who is signed in, so it has 30 s, not 5: past both.
    for (let i = 0; i < 2; i++) await silentSign(s)
    assert.deepEqual(s.viaId, [])
    assert.deepEqual(s.reports, ['device signer did not answer'])
  })

  it('reports once that the page signs through Estiva ID when the key is not on devices', async () => {
    const s = setup()
    const unsigned = { kind: 1, pubkey: ME, created_at: 1765400000, tags: [], content: 'hi' }
    const signing = s.keys.sign(unsigned, 'tok', ME)
    s.deliver({ id: (await s.held('sign_event')).id, error: 'not_on_device' })
    await signing
    await s.keys.sign(unsigned, 'tok', ME)
    assert.equal(s.viaId.length, 2)
    assert.deepEqual(s.reports, ['signing through Estiva ID: key not on devices'])
  })

  it('reports nothing on a page the signer does not answer on (a preview)', async () => {
    const s = setup({ here: false })
    await s.keys.sign({ kind: 1, pubkey: ME, created_at: 1765400000, tags: [], content: 'hi' }, 'tok', ME)
    assert.equal(s.viaId.length, 1)
    assert.deepEqual(s.reports, [])
  })
})

describe('deviceKeys when the signer says unasked that the sign-in ended (8f51dd07)', () => {
  it('ends the app’s sign-in at once, though the app has asked nothing since', async () => {
    const t = setup()
    const signing = t.keys.sign({ kind: 1, pubkey: ME, created_at: 1765400000, tags: [], content: 'hi' }, 'token')
    const request = await t.held('sign_event')
    t.deliver({ id: request.id, result: JSON.stringify({ kind: 1, created_at: 1765400000, tags: [], content: 'hi', pubkey: ME, id: 'e'.repeat(64), sig: 'f'.repeat(128) }) })
    await signing
    assert.equal(t.signedOut(), 0)
    // The tab comes back into view; the signer's own check finds Estiva ID's cookie gone.
    t.deliver({ error: 'not_signed_in' })
    assert.equal(t.signedOut(), 1)
    assert.equal(t.viaId.length, 0)
  })
})

describe('deviceKeys while no key is open on this browser', () => {
  it('keeps the Continue card while a request waits, and takes it away once the key answers', async () => {
    const t = setup()
    let changes = 0
    t.keys.subscribe(() => changes++)
    const answer = t.keys.decrypt('ciphertext', 'token')
    const request = await t.held('nip44_decrypt')
    t.deliver({ id: request.id, result: 'auth_url', error: CARD })
    await t.tick()
    assert.equal(t.keys.lockedUrl(), CARD)
    t.deliver({ id: request.id, result: 'plain' })
    assert.equal(await answer, 'plain')
    assert.equal(t.keys.lockedUrl(), null)
    assert.equal(changes, 2)
  })

  it('does not follow a locked address that is not Estiva ID’s own page', async () => {
    const t = setup()
    const answer = t.keys.decrypt('ciphertext', 'token')
    const request = await t.held('nip44_decrypt')
    t.deliver({ id: request.id, result: 'auth_url', error: 'https://evil.example/unlock' })
    await t.tick()
    assert.equal(t.keys.lockedUrl(), null)
    t.deliver({ id: request.id, result: 'plain' })
    await answer
  })
})

describe('deviceKeys when a key that answered here is lost', () => {
  async function answeredThenLocked(agent: string, card: string, signedOut = false) {
    const storage = store()
    const first = setup({ agent, storage })
    const answer = first.keys.decrypt('ciphertext', 'token')
    first.deliver({ id: (await first.held('nip44_decrypt')).id, result: 'plain' })
    await answer
    if (signedOut) first.keys.forgetKeyAnswered()
    // A later page on the same browser meets the lock, twice.
    const later = setup({ agent, storage })
    for (const _ of [1, 2]) {
      later.keys.decrypt('ciphertext', 'token').catch(() => {})
      const request = await later.held('nip44_decrypt')
      later.sent.length = 0
      later.deliver({ id: request.id, result: 'auth_url', error: card })
    }
    await later.tick()
    return later.lost
  }

  it('reports once on Safari when the signer gives no reason', async () => {
    assert.deepEqual(await answeredThenLocked(SAFARI, CARD), ['device key lost (gone), within 10 minutes'])
  })

  it('reports the reason the signer gives on the card, on any browser', async () => {
    assert.deepEqual(await answeredThenLocked(CHROME, `${CARD}&lost=gone-mark-kept`), [
      'device key lost (gone-mark-kept), within 10 minutes',
    ])
  })

  it('reports nothing on Chrome when the signer gives no reason', async () => {
    assert.deepEqual(await answeredThenLocked(CHROME, CARD), [])
  })

  it('reports nothing on Safari after the person signed out of the app', async () => {
    assert.deepEqual(await answeredThenLocked(SAFARI, CARD, true), [])
  })
})

describe('deviceKeys on a page the signer does not answer', () => {
  it('asks Estiva ID to sign and never loads the signer', async () => {
    const t = setup({ here: false })
    const signed = await t.keys.sign({ kind: 1, pubkey: ME, created_at: 1765400000, tags: [], content: 'hi' }, 'token')
    assert.equal(signed.pubkey, ME)
    assert.equal(t.viaId.length, 1)
    assert.equal(t.sent.length, 0)
  })
})

describe('deviceKeys on the sign-in screen', () => {
  it('loads the signer once on Safari, so a sign-out wipes the frame’s copy, and removes it after', () => {
    const t = setup({ agent: SAFARI })
    const cleanup = t.keys.checkWhileSignedOut()
    assert.deepEqual(t.frames.map((f) => [f.src, f.hidden]), [['https://id.estiva.app/signer', true]])
    cleanup()
    assert.equal(t.frames[0]?.removed, true)
  })

  it('loads nothing on Chrome, where Estiva ID’s own sign-out wipes the key', () => {
    const t = setup({ agent: CHROME })
    t.keys.checkWhileSignedOut()
    assert.equal(t.frames.length, 0)
  })
})
