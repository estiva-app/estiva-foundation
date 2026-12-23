/**
 * An app on its sign-in screen goes back by itself once its person is signed in again on this browser, after a tap in
 * another app (PEEKS-32; SPEC §4.4).
 *
 * The signer is asked who is signed in: when the screen appears, when the tab is shown again or the network is back, and
 * when the signer says unasked that somebody signed in. Only the person the app was open for brings it back; the
 * signer's word is a hint to ask now, never proof of who it is.
 */
import type { ComeBack } from './client.js'
import { type DeviceSigner, DeviceSignerSignedOut } from './device-signer.js'
import { pageShown, pageWake } from './page-wake.js'

export interface WatchForReturnOptions {
  back: ComeBack
  /**
   * Opens a signer of its own. Not the one the app signed with: a signer answers one person for its whole life
   * (SPEC §4.3), and the app may have to ask after somebody else signed in.
   */
  openSigner: (onSignedIn: () => void) => DeviceSigner
  /** For tests: the page's own by default. */
  shown?: () => boolean
  onWake?: (wake: () => void) => () => void
}

/** Returns how to stop. */
export function watchForReturn({ back, openSigner, shown = pageShown, onWake = pageWake }: WatchForReturnOptions): () => void {
  let stopped = false
  let asking = false
  /** Told to ask while an answer was on its way: that answer may be older than the news. */
  let again = false
  let signer: DeviceSigner

  function open(): void {
    signer = openSigner(() => {
      // Said only after a sign-in that ended, or somebody else's: whatever went wrong with the last return is over.
      back.clear()
      void ask()
    })
    // Says which app is on this page, so the signer can tell it later. A refusal is that same introduction.
    signer.connect().catch(() => undefined)
  }

  async function ask(): Promise<void> {
    if (stopped) return
    if (asking) {
      again = true
      return
    }
    asking = true
    try {
      do {
        again = false
        await askOnce()
      } while (again && !stopped)
    } finally {
      asking = false
    }
  }

  async function askOnce(): Promise<void> {
    const person = back.person()
    if (!person) return
    let theirs: string
    try {
      theirs = await signer.getPublicKey()
    } catch (error) {
      // Nobody is signed in: the next sign-in is a new one, and may bring the app back again.
      if (error instanceof DeviceSignerSignedOut) back.clear()
      return
    }
    if (stopped) return
    if (theirs !== person) {
      // Somebody else: the app stays, and that signer now answers for them alone. A new one can tell of a return.
      signer.close()
      open()
      return
    }
    if (!back.allowed()) return
    try {
      await back.enter()
      // Leaving: this page lives until the trip is over, and nothing it hears meanwhile is for it any more.
      stop()
    } catch {
      // The tab did not leave: the screen stays, with its button.
    }
  }

  open()
  /**
   * Only a page somebody is looking at asks by itself. A hidden one waits for the signer's word, which comes once the key
   * is open too: with the key closed it would end up on the identity service's Continue card, behind the person's back.
   */
  if (shown()) void ask()
  const stopWaking = onWake(() => {
    if (shown()) void ask()
  })
  function stop(): void {
    if (stopped) return
    stopped = true
    stopWaking()
    signer.close()
  }
  return stop
}
