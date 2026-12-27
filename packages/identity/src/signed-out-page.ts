/**
 * An app's own signed-out page: how a sign-out anywhere clears what this app keeps in the browser, open or closed.
 *
 * At a sign-out the identity service sends the tab through each registered app's page in turn (SPEC §4.4). The page is
 * on the app's own address, so it reaches the app's own storage, which a hidden frame does not: Safari gives a frame
 * storage of its own, and so does Chrome for an app on another domain. The page clears, then sends the tab back to one
 * fixed address, which goes on to the next app and in the end to the sign-in screen the person started from.
 *
 * An app builds the page as a small HTML file of its own, apart from the app, holding {@link SIGNED_OUT_PAGE_MARKER} as
 * `<meta name="…" content="1">` and a script that calls {@link runSignedOutPage}. The identity service reads the page
 * before it sends the tab there, and passes over an address that does not hold the marker, so an error page or the
 * app itself never keeps the person: serve the page with `Access-Control-Allow-Origin` naming the identity service.
 *
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/signing-out-clears-what-every-app-keeps-on-that-computer-what-you-read-and-what-you-typed.md
 */

/** The name of the `<meta>` that says a page is an app's signed-out page. */
export const SIGNED_OUT_PAGE_MARKER = 'signed-out-page'

/** How long the page may hold the tab. The clear goes on at the app's next open when it needs longer. */
export const SIGNED_OUT_PAGE_LIMIT_MS = 500

declare const setTimeout: (run: () => void, ms: number) => unknown
declare const URL: { new (url: string, base?: string): { readonly origin: string; toString(): string } }

export interface SignedOutPageOptions {
  /** The identity service's address, as given to `createEstivaId`. */
  base: string
  /** `document.referrer`: who sent the tab here. */
  referrer: string
  /**
   * Clear everything this app keeps of the person: its sign-in, what they read, what they typed and never sent.
   * First mark the app signed out, before anything waits, so an open tab stops keeping and the next open finishes.
   */
  clear(): void | Promise<void>
  /** Send the tab on without leaving a history entry: `(url) => location.replace(url)`. */
  navigate(url: string): void
  /** {@link SIGNED_OUT_PAGE_LIMIT_MS} by default. */
  limitMs?: number
}

const originOf = (url: string): string | null => {
  try {
    return new URL(url).origin
  } catch {
    return null
  }
}

/**
 * Clear, then send the tab back. Clears only when the identity service sent the tab: from anywhere else the person is
 * still signed in, and a link must not cost them what they typed. Never throws, and always sends the tab back.
 * Answers whether it cleared.
 */
export async function runSignedOutPage(options: SignedOutPageOptions): Promise<boolean> {
  const sent = originOf(options.referrer) !== null && originOf(options.referrer) === originOf(options.base)
  try {
    if (sent) {
      const limit = new Promise<void>((resolve) => setTimeout(resolve, options.limitMs ?? SIGNED_OUT_PAGE_LIMIT_MS))
      await Promise.race([Promise.resolve(options.clear()), limit])
    }
  } catch {
    // What could not be cleared here is cleared at the app's next open: the person still gets out.
  }
  options.navigate(new URL('/logout/next', options.base).toString())
  return sent
}
