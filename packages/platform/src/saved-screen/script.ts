/**
 * The part that runs before the app has loaded: a script written into the app's `index.html`, which shows the saved
 * screen the moment the page arrives. Made from the function below, so it is typed, tested and shared, and an app never
 * keeps a copy of it: `savedScreenScript` gives the text, an app's build puts it right after `<div id="root">`.
 */

/** What both halves read, so they cannot name a key differently. */
export interface SavedScreenNames {
  /** `<prefix><address>`: one saved screen. */
  prefix: string
  /** The addresses kept, the most recently seen first. */
  list: string
  /** Whose copy this device holds: `<relay>|<pubkey>` (`createDeviceCopy`'s `ownerKey`). */
  owner: string
  /** The sign-in on this device. */
  token: string
  /** The last sign-out note the app cleared for (`signOutNote`, @estiva-app/identity). */
  clearedFor: string
  /** The element the saved screen is drawn in. */
  cover: string
  /** What the page notes about it, on `window`: read by the speed kit too. */
  noted: string
  /** A file's address with its title in it: the title is left out of the key. */
  titled: string
  /** Addresses that open the same screen as another: `/` and `/app/desk`. */
  same: Record<string, string>
}

/** What an app names in its own way, given the same to both halves. */
export interface SavedScreenApp {
  /** `leaf`, `ship`, `peek`: what the app's keys start with. */
  app: string
  /** Where the app keeps its sign-in, when it is not `<app>.estiva-id.token`. */
  token?: string
  /** Where it notes the last sign-out it cleared for, when it is not `<app>.estiva-id.cleared-for`. */
  clearedFor?: string
  /** Addresses that open the same screen as another: `{ '/': '/app/desk' }`. */
  same?: Record<string, string>
}

export function namesOf({ app, token, clearedFor, same }: SavedScreenApp): SavedScreenNames {
  return {
    prefix: `${app}-screen-picture:`,
    list: `${app}-screen-pictures`,
    owner: `${app}-device-copy-owner`,
    token: token ?? `${app}.estiva-id.token`,
    clearedFor: clearedFor ?? `${app}.estiva-id.cleared-for`,
    cover: `${app}-picture`,
    noted: `__${app}Picture`,
    titled: '/[^/]*-([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?=/|$)',
    same: same ?? {},
  }
}

/** What the page notes about a saved screen while it stands in. */
export interface Shown {
  shownAt: number
  path?: string
  click?: { x: number; y: number }
  /** Letters typed after the click, kept for the live box. */
  typed?: string
  /** When the live screen first had nothing left to load. */
  drawnAt?: number
  /** When the live screen took over. */
  liveAt?: number
  clicked?: boolean
}

/**
 * Runs in the page on its own, as text: it may use nothing from outside itself but its argument.
 *
 * Shown only to the person whose copy this device holds, while their sign-in can be used or renewed, when nobody signed
 * out since, and only with the stylesheet it was kept with.
 */
function show(names: SavedScreenNames): void {
  try {
    const path = (names.same[location.pathname] || location.pathname.replace(new RegExp(names.titled, 'g'), '/$1')) + location.search
    // Coming back from Estiva ID.
    if (/[?&](code|state|error)=/.test(location.search)) return
    // Somebody signed out here since, and this app was not reached: it clears what it kept as it starts.
    const note = /(?:^|;\s*)estiva_signed_out=(\d+)/.exec(document.cookie)
    if (note && note[1] !== localStorage.getItem(names.clearedFor)) return
    const session = JSON.parse(localStorage.getItem(names.token) || 'null')
    const kept = JSON.parse(localStorage.getItem(names.prefix + path) || 'null')
    if (!session || !session.pubkey || !kept || typeof kept.owner !== 'string') return
    // A sign-in Estiva ID refuses to renew is wiped as soon as it says so, and the sign-in page takes this one's place.
    if (!session.refreshToken && !(session.expiresAt > Date.now())) return
    if (kept.owner !== localStorage.getItem(names.owner)) return
    if (kept.owner.slice(kept.owner.lastIndexOf('|') + 1) !== session.pubkey) return
    const css = document.querySelector('link[rel="stylesheet"][href*="/assets/"]')
    if (!css || css.getAttribute('href') !== kept.css) return
    const root = document.getElementById('root')
    if (!root || !root.parentNode) return
    const cover = document.createElement('div')
    cover.id = names.cover
    cover.setAttribute('aria-hidden', 'true')
    // A stand-in while the live screen loads: whoever times the page waits until it goes.
    cover.setAttribute('aria-busy', 'true')
    cover.style.cssText = 'position:fixed;inset:0;z-index:2147483647;overflow:hidden;isolation:isolate;background:var(--bg-base)'
    const content = document.createElement('div')
    content.inert = true
    content.style.minHeight = '100vh'
    // Parsed where nothing runs, and only markup kept: an app's screens hold no script, frame or handler, so one written
    // into storage by anything else never runs on each open.
    const parsed = document.createElement('template')
    parsed.innerHTML = kept.html
    for (const node of Array.from(parsed.content.querySelectorAll('*'))) {
      if (/^(script|iframe|object|embed|frame|frameset|base|meta|link)$/i.test(node.tagName)) {
        node.remove()
        continue
      }
      for (const attr of Array.from(node.attributes)) {
        if (/^on/i.test(attr.name) || /^\s*javascript:/i.test(attr.value)) node.removeAttribute(attr.name)
      }
    }
    content.appendChild(parsed.content)
    cover.appendChild(content)
    const page = window as unknown as Record<string, Shown | undefined>
    // A click on the saved screen is carried to the live one once it is there, if it leads to the same thing.
    cover.addEventListener('click', (event) => {
      const shown = page[names.noted]
      if (shown) shown.click = { x: event.clientX, y: event.clientY }
    })
    // Letters typed after that click, into a box, are put into the live box. Only while nothing live has the keyboard.
    document.addEventListener(
      'keydown',
      (event) => {
        const shown = page[names.noted]
        const focused = document.activeElement
        if (event.defaultPrevented || !shown || !shown.click || !document.getElementById(names.cover)) return
        if (focused && focused !== document.body && focused !== document.documentElement) return
        if (event.ctrlKey || event.metaKey || event.altKey) return
        if (event.key === 'Backspace') shown.typed = (shown.typed || '').slice(0, -1)
        else if (event.key.length === 1) shown.typed = (shown.typed || '') + event.key
        else return
        event.preventDefault()
      },
      true,
    )
    root.parentNode.insertBefore(cover, root)
    page[names.noted] = { shownAt: Math.round(performance.now()), path }
  } catch {
    // Blocked or odd storage: the page opens as if nothing were saved.
  }
}

/** The script for this app's `index.html`, without its `<script>` tags. */
export function savedScreenScript(app: string | SavedScreenApp): string {
  return `;(${show.toString()})(${JSON.stringify(namesOf(typeof app === 'string' ? { app } : app))})`
}
