/**
 * The note a sign-out leaves on the browser, for the apps it could not reach (SPEC §4.4).
 *
 * A sign-out may miss an app: it did not answer, or Sign out was pressed with no network. The note is a cookie on the
 * domain the identity service and its apps share, so each app reads it the moment it opens, with or without a network,
 * before it draws anything. It holds one number, which changes at every sign-out and says nothing of who signed out. An
 * app keeps the number it last cleared for: a different one means somebody signed out since, and the app clears first.
 *
 * Until the identity service has heard of the sign-out the number is followed by {@link UNHEARD}: it then ends the
 * sign-in it still holds. An app on another domain sees no note, and clears once its sign-in is refused.
 *
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/signing-out-clears-what-every-app-keeps-on-that-computer-what-you-read-and-what-you-typed.md
 */

export const SIGN_OUT_NOTE = 'estiva_signed_out'

/** After the number while the identity service has not heard. */
const UNHEARD = '.unheard'

const YEAR_S = 365 * 24 * 60 * 60

declare const document: { cookie: string } | undefined
declare const location: { readonly hostname: string; reload(): void } | undefined
declare const window: Listens | undefined
declare const setInterval: (run: () => void, ms: number) => unknown
declare const URL: { new (url: string): { readonly hostname: string; readonly protocol: string } }

/** The number in the note, from `document.cookie`; `null` when nobody signed out here. */
export function signOutNote(cookies: string | undefined = typeof document === 'undefined' ? undefined : document.cookie): string | null {
  return /(?:^|;\s*)estiva_signed_out=(\d+)/.exec(cookies ?? '')?.[1] ?? null
}

/** The domain the identity service at `host` shares with its apps: `example.com` for `id.example.com`. */
const sharedDomain = (host: string): string | null => {
  const parts = host.split('.')
  if (parts.length < 2 || /^[\d.]+$/.test(host)) return null
  return parts.length === 2 ? host : parts.slice(1).join('.')
}

/** The cookie an app writes as the person signs out, or `null` on an address that shares no domain with `base`. */
export function signOutNoteCookie(base: string, host: string, now: number): string | null {
  const identity = new URL(base)
  const note = `${SIGN_OUT_NOTE}=${now}${UNHEARD}; Path=/; Max-Age=${YEAR_S}; SameSite=Lax${identity.protocol === 'https:' ? '; Secure' : ''}`
  const domain = sharedDomain(identity.hostname)
  // The identity service writes the same cookie by the same rule: with another domain there would be two.
  if (!domain) return host === identity.hostname ? note : null
  return host === domain || host.endsWith(`.${domain}`) ? `${note}; Domain=${domain}` : null
}

/** This page signed the person out itself, and is on its way to the identity service. */
let leaving = false

/** Leave the note: the first thing an app's own Sign out does, before it clears. Never throws. */
export function leaveSignOutNote(base: string): void {
  leaving = true
  try {
    const note = signOutNoteCookie(base, location!.hostname, Date.now())
    if (note) document!.cookie = note
  } catch {
    // No cookies here: the other apps clear at the identity service's pass, or once their sign-in is refused.
  }
}

interface Listens {
  addEventListener(type: string, listener: (event: { persisted?: boolean; stopImmediatePropagation(): void }) => void, capture?: boolean): void
}

/** How long an open page may show what it has after a sign-out nothing else told it of. */
const LOOK_EVERY_MS = 5000

/** What `watchSignOutNote` needs of the page it runs in. */
export interface WatchedPage {
  events: Listens
  every(run: () => void, ms: number): void
  note(): string | null
  /** Takes what is drawn off the screen, then loads the page again. */
  startOver(): void
}

const thisPage = (): WatchedPage => ({
  events: window!,
  every: (run, ms) => void setInterval(run, ms),
  note: () => signOutNote(),
  startOver: () => {
    ;(document as unknown as { documentElement: { style: { display: string } } }).documentElement.style.display = 'none'
    location!.reload()
  },
})

let startingOver = false

/**
 * Whether this page is going because somebody signed out. An app that asks "Leave site?" about unsent work must not ask
 * then: Cancel would keep the page.
 */
export const isStartingOver = (): boolean => startingOver

/**
 * An app calls this first of all as it loads. When somebody signs out while the page is open, and also when the browser brings back a
 * page it had put away (Back after a sign-out), the page runs `clear` and starts over. With no network nothing else tells
 * an open page. Compared with the note at load, not with what the app last cleared for: another tab may have cleared.
 */
export function watchSignOutNote(clear: () => void, page: WatchedPage = thisPage()): void {
  const atLoad = page.note()
  const look = () => {
    const now = page.note()
    if (leaving || now === null || now === atLoad) return
    startingOver = true
    clear()
    page.startOver()
  }
  // The page still holds what the person had open, so nothing on it may save that as it goes. Listening from the start,
  // because Chrome runs a window's listeners in the order they were added.
  for (const last of ['pagehide', 'visibilitychange']) {
    page.events.addEventListener(last, (event) => {
      if (startingOver) event.stopImmediatePropagation()
    }, true)
  }
  for (const wake of ['visibilitychange', 'focus', 'online']) page.events.addEventListener(wake, look, true)
  page.events.addEventListener('pageshow', (event) => {
    if (event.persisted) leaving = false
    look()
  })
  page.every(look, LOOK_EVERY_MS)
}
