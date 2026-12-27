/**
 * A screen as it was last seen (Ship's `screenPicture`, 3 Dec, shared by Leaf since LEAFO-5): kept for the copy's owner,
 * shown by the page's own script before the app has loaded and only to that person, and replaced by the live screen once
 * it has drawn. Run in jsdom, on a clock the test moves.
 */
import { afterEach, beforeEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createSavedScreen, savedScreenScript } from '../dist/saved-screen/index.js'

type Dom = { window: Window & typeof globalThis }
const { JSDOM } = (await import('jsdom' as string)) as { JSDOM: new (html: string, options: object) => Dom }

const ME = 'a'.repeat(64)
const SOMEONE = 'b'.repeat(64)
const OWNER = `https://relay.test|${ME}`
const CSS = '/assets/index-abc.css'
const PATH = '/projects'

const GLOBALS = [
  'window', 'document', 'location', 'history', 'localStorage', 'Element', 'HTMLTextAreaElement', 'HTMLInputElement', 'Event', 'MouseEvent',
  'KeyboardEvent', 'MutationObserver', 'getComputedStyle', 'performance', 'requestAnimationFrame', 'setTimeout', 'clearTimeout',
] as const
const before = Object.fromEntries(GLOBALS.map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]))

let now = 0
let due: { at: number; id: number; run: () => void }[] = []
let ids = 0
const later = (run: () => void, ms: number) => {
  due.push({ at: now + ms, id: ++ids, run })
  return ids
}

/** Moves the clock on, a frame at a time, letting the page's own watchers hear each change in between. */
async function pass(ms: number) {
  const end = now + ms
  while (now < end) {
    now = Math.min(end, now + 16)
    const ready = due.filter((d) => d.at <= now)
    due = due.filter((d) => d.at > now)
    for (const d of ready) d.run()
    for (let i = 0; i < 4; i++) await Promise.resolve()
  }
}

const saved = createSavedScreen({ app: 'leaf', isScreen: () => document.querySelector('[data-signin],[data-failed]') === null })
const keptAt = (path = PATH) => localStorage.getItem(`leaf-screen-picture:${path}`)
const cover = () => document.getElementById('leaf-picture')
const root = () => document.getElementById('root')!

function signIn(pubkey: string, token: { expiresAt?: number; refreshToken?: string } = { refreshToken: 'rt' }) {
  localStorage.setItem('leaf.estiva-id.token', JSON.stringify({ accessToken: 'at', pubkey, expiresAt: 0, ...token }))
}

function draw(screen: string) {
  document.head.innerHTML = `<link rel="stylesheet" href="${CSS}">`
  document.body.innerHTML = `<div id="root"><nav>Sidebar</nav><main>${screen}</main></div>`
}

/** The page in front of the person stays unchanged long enough to be kept. */
async function seen(screen: string) {
  draw(screen)
  const stop = saved.keep()
  await pass(1_100)
  stop()
}

/** A new tab at the same address: the page arrives empty and its own script runs. */
function reopen(css = CSS) {
  delete (window as unknown as Record<string, unknown>).__leafPicture
  document.head.innerHTML = `<link rel="stylesheet" href="${css}">`
  document.body.innerHTML = '<div id="root"></div>'
  new Function(savedScreenScript('leaf'))()
  return cover()
}

beforeEach(() => {
  const { window } = new JSDOM('<!doctype html><html><head></head><body></body></html>', { url: `https://leaf.test${PATH}` })
  now = 0
  due = []
  const own: Partial<Record<(typeof GLOBALS)[number], unknown>> = {
    window,
    performance: { now: () => now },
    requestAnimationFrame: (run: () => void) => later(run, 16),
    setTimeout: (run: () => void, ms = 0) => later(run, ms),
    clearTimeout: (id: number) => void (due = due.filter((d) => d.id !== id)),
    getComputedStyle: window.getComputedStyle.bind(window),
  }
  for (const name of GLOBALS)
    Object.defineProperty(globalThis, name, { value: own[name] ?? (window as unknown as Record<string, unknown>)[name], configurable: true, writable: true })
  localStorage.setItem('leaf-device-copy-owner', OWNER)
  signIn(ME)
})

afterEach(() => {
  for (const name of GLOBALS) {
    const was = before[name]
    if (was) Object.defineProperty(globalThis, name, was)
    else delete (globalThis as Record<string, unknown>)[name]
  }
})

describe('a screen as it was last seen', () => {
  it('opens the next tab on what this one showed, without its element ids or the pictures only this page could show', async () => {
    await seen('<span id="row-1">Plan for January</span><img src="blob:https://leaf.test/1">')
    const shown = reopen()
    assert.match(shown?.textContent ?? '', /SidebarPlan for January/)
    assert.equal(shown?.querySelector('[id]'), null)
    assert.equal(shown?.querySelector('img')?.hasAttribute('src'), false)
  })

  it('runs nothing written into a kept screen by anything but the app: no script, frame or handler is shown', () => {
    const html =
      '<main>Rows<img src="x" onerror="window.__ran=1"><script>window.__ran=2</script><iframe src="https://evil.test"></iframe><a href="javascript:void 0">x</a></main>'
    localStorage.setItem(`leaf-screen-picture:${PATH}`, JSON.stringify({ owner: OWNER, css: CSS, html }))
    const shown = reopen()
    assert.match(shown?.textContent ?? '', /Rows/)
    assert.equal(shown?.querySelector('script,iframe,[onerror]'), null)
    assert.equal(shown?.querySelector('a')?.hasAttribute('href'), false)
  })

  it('keeps each screen at its own address: another screen opens on nothing saved', async () => {
    await seen('Plan for January')
    history.replaceState(null, '', '/issues')
    assert.equal(reopen(), null)
    history.replaceState(null, '', PATH)
    assert.match(reopen()?.textContent ?? '', /Plan for January/)
  })

  it('opens a file on what it showed whether its address carries the title or not', async () => {
    const id = 'de0f339b-f24e-4d3c-8932-459a11fc9f71'
    history.replaceState(null, '', `/topic/conversation-across-apps-${id}`)
    await seen('Conversation across apps')
    history.replaceState(null, '', `/topic/${id}`)
    assert.match(reopen()?.textContent ?? '', /Conversation across apps/)
  })

  it('opens at every address of the same screen, for an app that keeps its sign-in under a name of its own', async () => {
    const peek = { app: 'peek', token: 'peek.estivaId.token', clearedFor: 'peek.estivaId.cleared-for', same: { '/': '/app/desk' } }
    localStorage.setItem('peek-device-copy-owner', OWNER)
    localStorage.setItem('peek.estivaId.token', JSON.stringify({ pubkey: ME, refreshToken: 'rt' }))
    history.replaceState(null, '', '/app/desk')
    draw('Open work')
    const stop = createSavedScreen({ ...peek, isScreen: () => true }).keep()
    await pass(1_100)
    stop()
    const opens = (path: string) => {
      history.replaceState(null, '', path)
      document.body.innerHTML = '<div id="root"></div>'
      new Function(savedScreenScript(peek))()
      return document.getElementById('peek-picture')?.textContent ?? null
    }
    assert.match(opens('/') ?? '', /Open work/)
    assert.match(opens('/app/desk') ?? '', /Open work/)
    assert.equal(opens('/app/teams'), null)
    document.cookie = 'estiva_signed_out=2; path=/'
    assert.equal(opens('/'), null)
    localStorage.setItem('peek.estivaId.cleared-for', '2')
    assert.match(opens('/') ?? '', /Open work/)
  })

  it('is never shown to someone else signed in on the device, to nobody signed in, nor with another stylesheet', async () => {
    await seen('Plan for January')
    signIn(SOMEONE)
    assert.equal(reopen(), null)
    localStorage.removeItem('leaf.estiva-id.token')
    assert.equal(reopen(), null)
    signIn(ME)
    assert.equal(reopen('/assets/index-new.css'), null)
    assert.notEqual(reopen(), null)
  })

  it('is shown while the sign-in on the device can still be used or renewed, and never once it cannot', async () => {
    await seen('Plan for January')
    signIn(ME, { refreshToken: undefined, expiresAt: Date.now() - 1 })
    assert.equal(reopen(), null)
    signIn(ME, { refreshToken: undefined, expiresAt: Date.now() + 60_000 })
    assert.notEqual(reopen(), null)
    signIn(ME, { refreshToken: 'rt', expiresAt: Date.now() - 1 })
    assert.notEqual(reopen(), null)
  })

  it('is not shown after a sign-out in another app that this one has not cleared for yet', async () => {
    await seen('Plan for January')
    document.cookie = 'estiva_signed_out=1766500000'
    assert.equal(reopen(), null)
    localStorage.setItem('leaf.estiva-id.cleared-for', '1766500000')
    assert.notEqual(reopen(), null)
  })

  it('keeps nothing while the screen is loading, has a dialog open, is the sign-in page, or nobody owns the copy', async () => {
    await seen('<div class="animate-pulse"></div>')
    assert.equal(keptAt(), null)
    await seen('Plan for January<div role="dialog">New document</div>')
    assert.equal(keptAt(), null)
    await seen('<p data-signin>Sign in with Estiva ID</p>')
    assert.equal(keptAt(), null)
    localStorage.setItem('leaf-device-copy-owner', 'signed-out')
    await seen('Plan for January')
    assert.equal(keptAt(), null)
  })

  it('opens on the good page last seen after one that did not load, not on the failure', async () => {
    await seen('Plan for January')
    await seen('<p data-failed>This did not load. Try again</p>')
    assert.match(reopen()?.textContent ?? '', /Plan for January/)
  })

  it('lets go of the one page its reader lost, and keeps the others', async () => {
    await seen('Plan for January')
    history.replaceState(null, '', '/issues')
    await seen('Issues')
    history.replaceState(null, '', PATH)
    saved.drop()
    assert.equal(reopen(), null)
    history.replaceState(null, '', '/issues')
    assert.match(reopen()?.textContent ?? '', /Issues/)
  })

  it('keeps a screen whose only placeholders sit in a closed section, where nobody sees them', async () => {
    await seen('Plan for January<section hidden="until-found"><div class="animate-pulse"></div></section>')
    assert.match(reopen()?.textContent ?? '', /Plan for January/)
  })

  it('keeps nothing from a tab still showing one person after another signed in elsewhere on the device', async () => {
    draw('Only I can read this')
    saved.keep()
    signIn(SOMEONE)
    localStorage.setItem('leaf-device-copy-owner', `https://relay.test|${SOMEONE}`)
    await pass(1_100)
    assert.equal(keptAt(), null)
    assert.equal(reopen(), null)
  })

  it('goes when the app clears what it kept', async () => {
    await seen('Plan for January')
    saved.clear()
    assert.equal(reopen(), null)
    assert.deepEqual(Object.keys(localStorage).filter((key) => key.includes('picture')), [])
  })

  it('keeps the eight screens seen last: a ninth lets the oldest go', async () => {
    for (let n = 1; n <= 9; n++) {
      history.replaceState(null, '', `/page/${n}`)
      await seen(`Page ${n}`)
    }
    assert.equal(keptAt('/page/1'), null)
    assert.match(keptAt('/page/2') ?? '', /Page 2/)
    assert.match(keptAt('/page/9') ?? '', /Page 9/)
  })

  it('is kept once the screen has stopped changing for a second, not while it is still drawing', async () => {
    draw('<div class="animate-pulse"></div>')
    saved.keep()
    await pass(500)
    document.querySelector('main')!.innerHTML = 'Plan for January'
    await pass(800)
    assert.equal(keptAt(), null)
    await pass(400)
    assert.match(keptAt() ?? '', /Plan for January/)
  })
})

describe('the live screen takes over', () => {
  beforeEach(() => seen('Plan for January'))

  it('only once it has drawn: never while it still shows a placeholder', async () => {
    reopen()
    root().innerHTML = '<main><div class="animate-pulse"></div></main>'
    saved.watch()
    await pass(1_000)
    assert.notEqual(cover(), null)
    document.querySelector('#root main')!.innerHTML = 'Plan for January, and a new row'
    await pass(300)
    assert.equal(cover(), null)
    assert.match(document.querySelector('main')?.textContent ?? '', /a new row/)
  })

  it('at once when it reads the same as the saved one, placeholders nobody sees aside', async () => {
    reopen()
    root().innerHTML = '<nav><div hidden="until-found"><i class="animate-pulse"></i></div></nav><main>Plan for January</main>'
    saved.watch()
    await pass(40)
    assert.equal(cover(), null)
  })

  it('after 4 s whatever the live page shows, so a sign-in page or an error never sits under it', async () => {
    reopen()
    root().innerHTML = '<div class="animate-pulse">Signing in…</div>'
    saved.watch()
    await pass(3_500)
    assert.notEqual(cover(), null)
    await pass(1_000)
    assert.equal(cover(), null)
  })

  it('at once when Search or a dialog opens on the live screen under it', async () => {
    reopen()
    root().innerHTML = '<main><div class="animate-pulse"></div></main>'
    saved.watch()
    await pass(100)
    document.body.insertAdjacentHTML('beforeend', '<div role="dialog">Search</div>')
    await pass(50)
    assert.equal(cover(), null)
  })

  it('at once when the person goes to another screen', async () => {
    reopen()
    root().innerHTML = '<main><div class="animate-pulse"></div></main>'
    saved.watch()
    await pass(100)
    history.pushState(null, '', '/issues')
    await pass(50)
    assert.equal(cover(), null)
  })
})

describe('a click on the saved screen', () => {
  /** jsdom lays nothing out: the row under the click is the one marked, in both the saved and the live screen. */
  function underClick() {
    window.Element.prototype.getBoundingClientRect = function (this: Element) {
      const side = this.hasAttribute('data-row') ? 100 : 0
      return { left: 0, top: 0, right: side, bottom: side, width: side, height: side, x: 0, y: 0, toJSON: () => ({}) }
    }
    document.elementFromPoint = () => root().querySelector('[data-row]')
  }
  const click = () => cover()!.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 10, clientY: 10 }))

  /** The saved screen shows `savedRow`, the click lands on it, the live screen draws `liveRow`: what was clicked there. */
  async function clickThenDraw(savedRow: string, liveRow: string) {
    await seen(`<ul>${savedRow}</ul>`)
    reopen()
    underClick()
    click()
    const opened: string[] = []
    root().innerHTML = `<main><ul>${liveRow}</ul></main>`
    root().addEventListener('click', (e) => opened.push((e.target as Element).textContent ?? ''))
    saved.watch()
    await pass(300)
    assert.equal(cover(), null)
    return opened
  }
  const row = (href: string, title: string) => `<li><a href="${href}"><span data-row>${title}</span></a></li>`

  it('opens the same row on the live screen', async () => {
    const plan = row('/document/plan-1', 'Plan')
    assert.deepEqual(await clickThenDraw(plan, plan), ['Plan'])
  })

  it('opens nothing when another row has moved under it meanwhile, even one that reads the same', async () => {
    assert.deepEqual(await clickThenDraw(row('/document/plan-1', 'Plan'), row('/document/notes-2', 'Notes')), [])
    assert.deepEqual(await clickThenDraw(row('/document/plan-1', 'Plan'), row('/document/plan-3', 'Plan')), [])
  })

  const card = (id: string, inside: string) => `<li><div data-opens="${id}">${inside}</div></li>`

  it('opens the same card, when a card that is no link says what it opens', async () => {
    const message = '<p data-row>Can you look?</p><button>Dismiss</button>'
    assert.deepEqual(await clickThenDraw(card('m1', message), card('m1', message)), ['Can you look?'])
    assert.deepEqual(await clickThenDraw(card('m1', message), card('m2', message)), [], 'another message has moved under it')
  })

  it('never presses a button or ticks a box inside a card that says what it opens', async () => {
    const dismiss = card('m1', '<p>Can you look?</p><button data-row>Dismiss</button>')
    assert.deepEqual(await clickThenDraw(dismiss, dismiss), [])
    const done = card('m1', '<p>Can you look?</p><input type="checkbox" data-row>')
    assert.deepEqual(await clickThenDraw(done, done), [])
    assert.equal(root().querySelector('input')!.checked, false)
  })

  it('never presses a button for the person: an Accept on the saved screen accepts nothing on the live one', async () => {
    const accept = '<li><span>Insight waiting<button data-row>Accept</button></span></li>'
    assert.deepEqual(await clickThenDraw(accept, accept), [])
  })

  it('on the comment box keeps every letter typed before the live box was there', async () => {
    const box = '<textarea data-row placeholder="Write a comment"></textarea>'
    await seen(box)
    reopen()
    underClick()
    click()
    for (const key of ['H', 'i', 'x', 'Backspace', '!']) document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
    root().innerHTML = `<main>${box}</main>`
    saved.watch()
    await pass(300)
    const live = root().querySelector('textarea')!
    assert.equal(live.value, 'Hi!')
    assert.equal(document.activeElement, live)
  })
})
