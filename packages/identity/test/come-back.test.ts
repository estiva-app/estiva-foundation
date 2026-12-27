/**
 * An app on its sign-in screen goes back by itself once its person is signed in again on this browser (PEEKS-32). The
 * client and `deviceKeys` are the real ones; Estiva ID, its signer page and the browser around them are stood in for.
 */
import { afterEach, describe, it, mock } from 'node:test'
import assert from 'node:assert/strict'
import { type KeyValueStore, SignedInAsSomeoneElse, createEstivaId, deviceKeys } from '../dist/index.js'

const ANA = 'a1'.repeat(32)
const BEN = 'b2'.repeat(32)
const CHROME = 'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36'
interface Req { id: string; method: string }
interface Rep { id?: string; result?: string; error?: string }

function memoryStore(): KeyValueStore & { map: Map<string, string> } {
  const map = new Map<string, string>()
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  }
}

/** A page's own document and window, as far as `pageWake` and `pageShown` read them. */
function browserTab() {
  const listeners = new Map<string, Set<() => void>>()
  const target = {
    addEventListener: (type: string, on: () => void) =>
      void (listeners.get(type) ?? listeners.set(type, new Set()).get(type)!).add(on),
    removeEventListener: (type: string, on: () => void) => void listeners.get(type)?.delete(on),
  }
  const document = { ...target, visibilityState: 'visible', cookie: '' }
  Object.assign(globalThis, { document, window: target })
  const see = (state: 'visible' | 'hidden') => {
    document.visibilityState = state
    for (const on of listeners.get('visibilitychange') ?? []) on()
  }
  return { hide: () => see('hidden'), show: () => see('visible'), cookie: (said: string) => void (document.cookie = said) }
}

afterEach(() => {
  Reflect.deleteProperty(globalThis, 'document')
  Reflect.deleteProperty(globalThis, 'window')
  mock.timers.reset()
})

/** Queued work only: no clock passes. Leaving for Estiva ID waits on a digest, which is made off this thread. */
const settle = async () => {
  for (let i = 0; i < 5; i++) {
    await new Promise((resolve) => setImmediate(resolve))
    await crypto.subtle.digest('SHA-256', new Uint8Array(1024))
  }
}

function setup() {
  const tab = browserTab()
  const local = memoryStore()
  const perTab = memoryStore()
  const left: URL[] = []
  let clock = 1_787_142_018_561
  let tokenFor: string | null = ANA
  const client = createEstivaId({
    base: 'https://id.estiva.app',
    clientId: 'estiva-ship',
    redirectUri: () => 'https://ship.estiva.app/',
    storage: () => local,
    pendingStore: () => perTab,
    keyPrefix: 'ship.estiva-id',
    navigate: (url) => void left.push(new URL(url)),
    now: () => clock,
    fetch: async () => ({
      ok: tokenFor !== null,
      status: tokenFor === null ? 400 : 200,
      json: async () => ({ access_token: 'at', pubkey: tokenFor, expires_in: 3600, refresh_token: 'rt' }),
    }),
  })

  /** Who Estiva ID's signer says is signed in; each page of it answers one person for its life. */
  let signedIn: string | null = null
  const pages: { boundTo?: string; deliver: (r: Rep) => void; closed: boolean }[] = []
  const keys = deviceKeys({
    base: 'https://id.estiva.app',
    app: 'ship',
    signerAnswersHere: () => true,
    frames: {} as never,
    transport: () => {
      const page: (typeof pages)[number] = { deliver: () => {}, closed: false }
      pages.push(page)
      return {
        send(r: Req) {
          const answer = (): Rep => {
            if (!signedIn) return { id: r.id, error: 'not_signed_in' }
            if (r.method === 'connect') return { id: r.id, result: 'ack' }
            page.boundTo ??= signedIn
            return page.boundTo === signedIn ? { id: r.id, result: signedIn } : { id: r.id, error: 'not_signed_in' }
          }
          queueMicrotask(() => page.deliver(answer()))
        },
        listen(on: (r: Rep) => void) {
          page.deliver = on
          return () => {}
        },
        reload: async () => {},
        close: () => void (page.closed = true),
      }
    },
    userAgent: () => CHROME,
    pubkey: () => client.storedToken()?.pubkey,
    signViaEstivaId: async () => assert.fail('nothing is signed here'),
  })

  return {
    client,
    tab,
    left,
    pages,
    local,
    perTab,
    /** The round trip to Estiva ID comes back with a code, for `person`. */
    async returnsAs(person: string) {
      tokenFor = person
      return client.completeSignIn(`?code=c&state=${left.at(-1)?.searchParams.get('state')}`)
    },
    /** Ana works in the app; then the server ends her sign-in and the app hears it at its renewal. */
    async runsOut() {
      await client.beginSignIn('/issue/1')
      await this.returnsAs(ANA)
      tokenFor = null
      await client.renew()
      left.length = 0
      clock += 10 * 60_000
    },
    screen: (person = true) => keys.checkWhileSignedOut(person ? client.comeBack(() => '/issue/1#block-2') : undefined),
    /** Somebody taps in another app; the signer then says so, unasked, to the pages still open. */
    signsIn(person: string, { told = true } = {}) {
      signedIn = person
      if (told) for (const page of pages) if (!page.closed) page.deliver({ result: 'signed_in' })
    },
    later: (ms: number) => void (clock += ms),
  }
}

describe('back in the app by itself after a tap in another app (PEEKS-32)', () => {
  it('goes back to the page it was on, asking nothing, when its person signs in again', async () => {
    const t = setup()
    await t.runsOut()
    t.screen()
    await settle()
    assert.equal(t.left.length, 0, 'nobody is signed in yet')
    t.signsIn(ANA)
    await settle()
    assert.equal(t.left.length, 1)
    assert.equal(t.left[0]?.pathname, '/authorize')
    assert.equal(t.left[0]?.searchParams.get('prompt'), 'none')
    const { returnTo } = await t.returnsAs(ANA)
    assert.equal(returnTo, '/issue/1#block-2')
    assert.equal(t.client.hasSession(), true)
  })

  it('goes back in a tab nobody is looking at, once told', async () => {
    const t = setup()
    await t.runsOut()
    t.tab.hide()
    t.screen()
    t.signsIn(ANA)
    await settle()
    assert.equal(t.left.length, 1)
  })

  it('asks by itself when the tab is looked at again, and never while it is hidden (Safari, or a missed word)', async () => {
    const t = setup()
    await t.runsOut()
    t.tab.hide()
    t.screen()
    t.signsIn(ANA, { told: false })
    await settle()
    assert.equal(t.left.length, 0)
    t.tab.show()
    await settle()
    assert.equal(t.left.length, 1)
  })

  it('stays when somebody else signs in, and goes back when its own person does after them', async () => {
    const t = setup()
    await t.runsOut()
    t.screen()
    t.signsIn(BEN)
    await settle()
    assert.equal(t.left.length, 0)
    t.signsIn(ANA)
    await settle()
    assert.equal(t.left.length, 1)
  })

  it('never enters as somebody who signs in while it is on its way, though the tab is looked at meanwhile', async () => {
    const t = setup()
    await t.runsOut()
    t.screen()
    t.signsIn(ANA)
    await settle()
    // The page is still here until Estiva ID answers.
    t.signsIn(BEN)
    t.tab.show()
    await settle()
    await assert.rejects(t.returnsAs(BEN), SignedInAsSomeoneElse)
    assert.equal(t.client.hasSession(), false)
    assert.equal(t.left.length, 1)
  })

  it('stays when a second tab of the same app lets somebody else in', async () => {
    const t = setup()
    await t.runsOut()
    t.screen()
    await settle()
    t.local.setItem('ship.estiva-id.token', JSON.stringify({ accessToken: 'at', pubkey: BEN, expiresAt: 4e12 }))
    t.signsIn(BEN)
    t.tab.show()
    await settle()
    assert.equal(t.left.length, 0)
  })

  it('waits for a click after a sign-out it knows only by the note', async () => {
    const t = setup()
    await t.runsOut()
    t.screen()
    t.tab.cookie('estiva_signed_out=1787142018999')
    t.signsIn(ANA)
    await settle()
    assert.equal(t.left.length, 0)
  })

  it('keeps nothing of the person in the tab after a sign-out, though a return had failed', async () => {
    const t = setup()
    await t.runsOut()
    t.screen()
    t.signsIn(ANA)
    await settle()
    t.client.beginSignOut()
    assert.equal([...t.local.map.values(), ...t.perTab.map.values()].some((kept) => kept.includes(ANA)), false)
  })

  it('waits for a click after a sign-out, whoever signs in next', async () => {
    const t = setup()
    await t.client.beginSignIn('/')
    await t.returnsAs(ANA)
    t.client.beginSignOut()
    t.left.length = 0
    t.screen()
    t.signsIn(ANA)
    t.tab.show()
    await settle()
    assert.equal(t.left.length, 0)
  })

  it('keeps nothing when somebody else turns out to be signed in on the way, and says so apart from a failure', async () => {
    const t = setup()
    await t.runsOut()
    t.screen()
    t.signsIn(ANA)
    await settle()
    const before = t.local.map.get('ship.estiva-id.token')
    await assert.rejects(t.returnsAs(BEN), (error) => error instanceof SignedInAsSomeoneElse && error.returnTo === '/issue/1#block-2')
    assert.equal(t.local.map.get('ship.estiva-id.token'), before)
    assert.equal(t.client.hasSession(), false)
    // Nor again and again: this return failed, though the signer still says Ana.
    t.later(60 * 60_000)
    t.screen()
    await settle()
    assert.equal(t.left.length, 1)
  })

  it('does not go again after a return that failed, until a new sign-in; a click still works', async () => {
    const t = setup()
    await t.runsOut()
    t.screen()
    t.signsIn(ANA)
    await settle()
    assert.equal(t.left.length, 1)
    // Estiva ID answered `login_required`: a new page on the sign-in screen, and the signer still says Ana.
    t.later(60 * 60_000)
    t.screen()
    await settle()
    assert.equal(t.left.length, 1)
    t.signsIn(ANA)
    await settle()
    assert.equal(t.left.length, 2)
    // The person clicks: whoever is signed in enters.
    await t.client.beginSignIn('/')
    await t.returnsAs(BEN)
    assert.equal(t.client.storedToken()?.pubkey, BEN)
  })

  it('does not bounce when the sign-in it went back with is lost again at once', async () => {
    const t = setup()
    await t.runsOut()
    let leave = t.screen()
    t.signsIn(ANA)
    await settle()
    await t.returnsAs(ANA)
    leave()
    t.client.clearSession()
    leave = t.screen()
    await settle()
    assert.equal(t.left.length, 1, 'within the minute')
    leave()
    t.later(60_000)
    t.screen()
    await settle()
    assert.equal(t.left.length, 2)
  })

  it('stops asking, and closes its signer, once the screen is gone', async () => {
    const t = setup()
    await t.runsOut()
    t.screen()()
    t.signsIn(ANA)
    t.tab.show()
    await settle()
    assert.equal(t.left.length, 0)
    assert.equal(t.pages.every((page) => page.closed), true)
  })
})
