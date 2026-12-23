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
declare const location: { readonly hostname: string } | undefined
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
  if (host === identity.hostname) return note
  const domain = sharedDomain(identity.hostname)
  return domain && (host === domain || host.endsWith(`.${domain}`)) ? `${note}; Domain=${domain}` : null
}

/** Leave the note: the first thing an app's own Sign out does, before it clears. Never throws. */
export function leaveSignOutNote(base: string): void {
  try {
    const note = signOutNoteCookie(base, location!.hostname, Date.now())
    if (note) document!.cookie = note
  } catch {
    // No cookies here: the other apps clear at the identity service's pass, or once their sign-in is refused.
  }
}
