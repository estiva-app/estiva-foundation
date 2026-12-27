/**
 * A screen as it was last seen: the markup an app last drew for an address, kept on the device and shown by a script in
 * `index.html` the moment the page arrives, before the app has loaded. The live screen replaces it in place once it has
 * drawn, and a click made on it in between is carried over then, only if it leads to the same thing (Miky, 3 Dec: "a
 * reopened Ship screen shows as it was last seen within ~0.2 s, then the live screen replaces it").
 *
 * It is markup, not an image, drawn with the stylesheet the page loads, so it is shown only when that stylesheet is the
 * one it was kept with. It belongs to the person whose copy on the device it sits beside (`createDeviceCopy`): kept under
 * the copy's owner, shown only to them, and removed by the app whenever the copy is.
 */
import { namesOf, savedScreenScript, type SavedScreenApp, type Shown } from './script.js'

export { savedScreenScript, type SavedScreenApp }

/** The app's names, the same ones its `savedScreenScript` is given, and what counts as a screen. */
export interface SavedScreenOptions extends SavedScreenApp {
  /**
   * Whether what is on screen now is one of the app's screens as a person should find it again: loaded, and theirs to
   * see. Never a sign-in page, a page on its way elsewhere, or one that says it did not load: this cannot tell those
   * apart, and one kept would take the place of the good one. A mark the app puts on a loaded page says it best.
   */
  isScreen: () => boolean
}

export interface SavedScreen {
  /** Started with the app: a saved screen gives way to the live one. */
  watch(): void
  /** The live screen shows now, drawn or not: a sign-in page or an error must never sit under a saved one. */
  reveal(): void
  /** Keep each screen as it is seen, for the next tab. Started once somebody is signed in; returns the way to stop. */
  keep(): () => void
  /** What was kept of this address goes: the page there is deleted, or no longer this person's to see. */
  drop(): void
  /** Every saved screen goes: with the copy, always, and when this person loses access to something any of them shows. */
  clear(): void
}

/** How many screens are kept, and how much markup in all: `localStorage` holds about 5 MB for the whole of an app. */
const KEPT = 8
const KEPT_CHARS = 2_500_000
/** A screen bigger than this is not kept: it would push out every other. */
const SCREEN_CHARS = 1_000_000
/** How long a saved screen may stand in before the live one shows regardless. */
const STAND_IN_MS = 4_000
/** How long the live screen must stay unchanged, with nothing loading, before it replaces a saved one that differs. */
const STILL_MS = 200
/** How long a drawn live screen waits for the rest when it keeps changing (peek#492). */
const SETTLE_MS = 100
/** How long a drawn screen must stay unchanged before what it shows is kept again. */
const KEEP_AFTER_MS = 1_000

const NOT_AN_OWNER = new Set(['signed-out', 'clearing'])
/** Anything still loading, the sidebar's included. */
const LOADING = '.animate-pulse,[aria-busy=true],[class*=skeleton],[data-skeleton]'
/** Something open over the screen — a dialog, a menu — is not what the next tab opens to. */
const OPEN_OVER = '[role=dialog],[role=menu],[role=listbox],[data-state=open][role]'
/** A control that does something where it is (accept, undo, a status, a menu): never pressed for the person. */
const CONTROL = 'button,[role=button],[role=menuitem],[role=checkbox],[role=switch],[role=tab],select,summary'
/** A box: a text field, or an editor's editable part. */
const BOX = 'textarea,input,[contenteditable=""],[contenteditable=true]'

const textOf = (el: Element | null | undefined) => (el?.textContent ?? '').replace(/\s+/g, ' ').trim()

const stylesheet = () => document.querySelector('link[rel="stylesheet"][href*="/assets/"]')?.getAttribute('href') ?? null

/** Nothing left to load that a person can see: a closed section keeps its placeholders, hidden, for good. */
function isDrawn(): boolean {
  const root = document.getElementById('root')
  return !!root?.querySelector('main') && !Array.from(root.querySelectorAll(LOADING)).some((el) => !el.closest('[hidden]'))
}

/**
 * The saved screen's element under a point, as a hit test would find it (the saved copy is inert, so the browser's own
 * does not): the deepest visible one whose box holds it — not a control drawn invisible until hover.
 */
function savedElementAt(root: Element, x: number, y: number): Element | undefined {
  let found: Element | undefined
  let foundDepth = -1
  for (const el of Array.from(root.querySelectorAll('*'))) {
    const box = el.getBoundingClientRect()
    if (!(x >= box.left && x < box.right && y >= box.top && y < box.bottom)) continue
    const style = getComputedStyle(el)
    if (style.visibility === 'hidden' || style.opacity === '0' || style.pointerEvents === 'none') continue
    let depth = 0
    let faded = false
    for (let p = el.parentElement; p && p !== root; p = p.parentElement) {
      depth++
      if (getComputedStyle(p).opacity === '0') faded = true
    }
    if (!faded && depth >= foundDepth) [found, foundDepth] = [el, depth]
  }
  return found
}

/**
 * Where a click on an element goes: the link it opens, or the thing a card that is no link says it opens
 * (`data-opens="<id>"`) — only when no control or field sits between — or the box it puts the cursor in, by what the box reads.
 * Nothing else is carried over to the live screen.
 */
function destinationOf(el: Element | null | undefined): string {
  if (!el) return ''
  const link = el.closest('a[href],[data-opens]')
  const between = el.closest(`${CONTROL},${BOX},label,[data-interactive]`)
  if (link && !(between && link.contains(between))) return `link|${link.getAttribute('data-opens') ?? link.getAttribute('href')}`
  const box = el.closest(BOX)
  if (box) return `box|${box.tagName}|${box.getAttribute('placeholder') ?? box.getAttribute('aria-label') ?? ''}|${textOf(box)}`
  return ''
}

/** The letters typed on the saved screen go into the live box at its end, as typing would have put them. */
function typeInto(live: Element, typed: string): void {
  const box = (live.closest(BOX) ?? live.querySelector(BOX)) as HTMLElement | null
  if (!box) return
  box.focus()
  if (!typed) return
  if (box instanceof HTMLTextAreaElement || box instanceof HTMLInputElement) {
    box.setRangeText(typed, box.value.length, box.value.length, 'end')
    box.dispatchEvent(new Event('input', { bubbles: true }))
    return
  }
  // An editor takes it as typed text, through its own input handling.
  const selection = window.getSelection()
  selection?.selectAllChildren(box)
  selection?.collapseToEnd()
  document.execCommand('insertText', false, typed)
}

/** Touches nothing until one of its parts is called, so an app can make it as a module constant. */
export function createSavedScreen({ isScreen, ...named }: SavedScreenOptions): SavedScreen {
  const { app } = named
  const names = namesOf(named)
  /** Sent when the saved screen goes, so a save it held back can run. */
  const gone = `${app}-screen-picture-gone`

  /** `/topic/launch-<uuid>` and `/topic/<uuid>` are one screen: an app rewrites the second to the first as it opens. */
  const screenKey = () => (names.same[location.pathname] ?? location.pathname.replace(new RegExp(names.titled, 'g'), '/$1')) + location.search
  const cover = () => (typeof document === 'undefined' ? null : document.getElementById(names.cover))
  const noted = () => (window as unknown as Record<string, Shown | undefined>)[names.noted]

  function reveal(): void {
    const el = cover()
    if (!el) return
    const shown = noted()
    const click = shown?.click
    const saved = click ? destinationOf(savedElementAt(el, click.x, click.y)) : ''
    el.remove()
    if (shown) shown.liveAt = Math.round(performance.now())
    window.dispatchEvent(new Event(gone))
    if (!click || !saved) return
    const live = document.elementFromPoint(click.x, click.y)
    if (!live || destinationOf(live) !== saved) return
    if (shown) shown.clicked = true
    if (saved.startsWith('box|')) typeInto(live, shown?.typed ?? '')
    else live.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, clientX: click.x, clientY: click.y }))
  }

  /**
   * It gives way as soon as the live screen has drawn and reads the same or has stopped changing, at once when the person
   * goes to another screen or opens something over this one, and after {@link STAND_IN_MS} whatever happened.
   */
  function watch(): void {
    const el = cover()
    const root = typeof document === 'undefined' ? null : document.getElementById('root')
    if (!el || !root) return
    const path = noted()?.path ?? screenKey()
    const saved = textOf(el.querySelector('main'))
    const started = performance.now()
    let changedAt = started
    const changes = new MutationObserver(() => (changedAt = performance.now()))
    // What is drawn, not attributes: a live screen restyling itself must not hold the saved one up.
    changes.observe(root, { subtree: true, childList: true, characterData: true })
    let drawnAt: number | undefined
    const check = () => {
      if (!cover()) return changes.disconnect()
      const now = performance.now()
      const opened = Array.from(document.querySelectorAll(OPEN_OVER)).some((over) => !el.contains(over))
      if (screenKey() !== path || now - started > STAND_IN_MS || opened) {
        changes.disconnect()
        return reveal()
      }
      const drawn = isDrawn()
      // A screen that goes back to a placeholder starts the wait again.
      drawnAt = drawn ? (drawnAt ?? now) : undefined
      const shown = noted()
      if (shown && drawnAt !== undefined && shown.drawnAt === undefined) shown.drawnAt = Math.round(drawnAt)
      const same = saved !== '' && textOf(root.querySelector('main')) === saved
      const settled = same || now - changedAt > STILL_MS || (drawnAt !== undefined && now - drawnAt > SETTLE_MS)
      if (drawn && settled) {
        changes.disconnect()
        return reveal()
      }
      requestAnimationFrame(check)
    }
    requestAnimationFrame(check)
  }

  /** Whom the sign-in on this device is for, or undefined. */
  function signedInPerson(): string | undefined {
    try {
      const session = JSON.parse(localStorage.getItem(names.token) ?? 'null') as { pubkey?: unknown } | null
      return typeof session?.pubkey === 'string' ? session.pubkey : undefined
    } catch {
      return undefined
    }
  }

  function keptScreens(): string[] {
    try {
      const kept = JSON.parse(localStorage.getItem(names.list) ?? '[]') as unknown
      return Array.isArray(kept) ? kept.filter((k): k is string => typeof k === 'string') : []
    } catch {
      return []
    }
  }

  /** Only a whole screen, nothing loading and nothing open over it, and only for the copy's owner. */
  function save(person: string): void {
    try {
      if (cover() || !isDrawn() || document.querySelector(OPEN_OVER) || !isScreen()) return
      const owner = localStorage.getItem(names.owner)
      const css = stylesheet()
      const root = document.getElementById('root')
      if (!owner || NOT_AN_OWNER.has(owner) || !css || !root) return
      // The person this page opened as, still the one signed in and the copy's owner: a tab left open while someone else
      // signed in elsewhere keeps nothing under their name.
      if (owner.slice(owner.lastIndexOf('|') + 1) !== person || signedInPerson() !== person) return
      // On a copy of the elements, never on the markup's text: a title reading ` id="` would steer a pattern into the
      // next element's attributes (peek#492 review). The live screen has its own ids, and a picture this page made for
      // itself means nothing in another.
      const copy = root.cloneNode(true) as HTMLElement
      copy.querySelectorAll('[id]').forEach((el) => el.removeAttribute('id'))
      copy.querySelectorAll('img[src^="blob:"]').forEach((img) => img.removeAttribute('src'))
      const html = copy.innerHTML
      if (html.length > SCREEN_CHARS) return
      const key = screenKey()
      const value = JSON.stringify({ owner, css, html })
      const before = keptScreens()
      // A screen that settled back to what is kept, already the most recent, costs no write.
      if (before[0] === key && localStorage.getItem(names.prefix + key) === value) return
      localStorage.setItem(names.prefix + key, value)
      // The oldest go first: past the count, past the size, or when storage is full.
      let chars = 0
      const stay: string[] = []
      for (const k of [key, ...before.filter((other) => other !== key)]) {
        const size = localStorage.getItem(names.prefix + k)?.length ?? 0
        if (!size) continue
        if (stay.length >= KEPT || chars + size > KEPT_CHARS) {
          localStorage.removeItem(names.prefix + k)
          continue
        }
        chars += size
        stay.push(k)
      }
      localStorage.setItem(names.list, JSON.stringify(stay))
    } catch {
      // Full or blocked storage: the oldest screen goes, and the next tab draws this one as before.
      try {
        const screens = keptScreens()
        const oldest = screens.at(-1)
        if (oldest !== undefined) {
          localStorage.removeItem(names.prefix + oldest)
          localStorage.setItem(names.list, JSON.stringify(screens.slice(0, -1)))
        }
      } catch {
        // Nothing more to do without storage.
      }
    }
  }

  /** Once a screen has stopped changing for a second, and as the tab is left. */
  function keep(): () => void {
    const root = typeof document === 'undefined' ? null : document.getElementById('root')
    // Kept for the person signed in as the app is entered, and only for them, for this page's life.
    const person = signedInPerson()
    if (!root || !person) return () => undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    const saveNow = () => save(person)
    // Off the path of anything the person does.
    const keepSoon = () => {
      clearTimeout(timer)
      timer = setTimeout(() => (typeof requestIdleCallback === 'function' ? requestIdleCallback(saveNow, { timeout: 2_000 }) : saveNow()), KEEP_AFTER_MS)
    }
    const onHide = () => {
      if (document.visibilityState === 'hidden') saveNow()
    }
    const changes = new MutationObserver(keepSoon)
    changes.observe(root, { subtree: true, childList: true, characterData: true, attributes: true })
    keepSoon()
    window.addEventListener(gone, keepSoon)
    document.addEventListener('visibilitychange', onHide)
    window.addEventListener('pagehide', saveNow)
    return () => {
      clearTimeout(timer)
      changes.disconnect()
      window.removeEventListener(gone, keepSoon)
      document.removeEventListener('visibilitychange', onHide)
      window.removeEventListener('pagehide', saveNow)
    }
  }

  function drop(): void {
    try {
      const key = screenKey()
      localStorage.removeItem(names.prefix + key)
      localStorage.setItem(names.list, JSON.stringify(keptScreens().filter((other) => other !== key)))
    } catch {
      // Nothing kept without storage.
    }
  }

  function clear(): void {
    try {
      for (const key of Object.keys(localStorage)) if (key.startsWith(names.prefix)) localStorage.removeItem(key)
      localStorage.removeItem(names.list)
    } catch {
      // Nothing kept without storage.
    }
  }

  return { watch, reveal, keep, drop, clear }
}
