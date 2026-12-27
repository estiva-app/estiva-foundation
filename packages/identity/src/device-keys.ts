/**
 * `deviceKeys`: one app's way to sign and decrypt on the person's device, the
 * part Peek, Ship and Leaf share (PEEKS-7; Peek's own since PEEKS-6).
 *
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-persons-key-lives-only-on-their-devices-and-a-lost-key-is-replaced-not-restored.md
 *
 * Estiva ID's `/signer` page runs in a hidden frame and holds the unlocked key;
 * the app asks it in NIP-46's words and never receives the key. Where the
 * signer is not there (a preview or local address is no registered app) or the
 * person's key does not open on devices, {@link deviceFirst} asks Estiva ID's
 * `/sign` and `/nip44/*` as before, once for the whole page load.
 *
 * When no key is open on this browser the signer answers "locked" with the
 * Continue card's address. This keeps that address for the app's sign-in
 * screen ({@link DeviceKeys.lockedUrl}, {@link DeviceKeys.subscribe}); the
 * held request is answered by itself once the key opens.
 *
 * What stays in each app: drawing the screen, its own storage key name, and
 * where a lost key is reported.
 */
import type { SignedEvent, UnsignedEvent } from '@estiva-app/protocol'
import {
  deviceSigner,
  frameTransport,
  type DeviceSigner,
  type DeviceSignerTransport,
  type FrameHost,
} from './device-signer.js'
import type { ComeBack } from './client.js'
import { watchForReturn } from './come-back.js'
import { deviceFirst, type DeviceFirst, type Nip44Fetch } from './device-first.js'
import { online } from './page-wake.js'
import { SignerNoAnswer } from './signer.js'
import type { KeyValueStore } from './shell.js'

declare const URL: {
  new (url: string): { origin: string; searchParams: { get(name: string): string | null } }
}

export interface DeviceKeysOptions {
  /** Estiva ID's origin, e.g. `https://id.estiva.app`. */
  base: string
  /** The app's short name, for its own storage key (`estiva.<app>.keyAnsweredAt`). */
  app: string
  /** Whether the signer answers this page: the page is a registered app's own address (SPEC §4.3). Read when first needed. */
  signerAnswersHere: () => boolean
  /** The browser's frame and message objects. */
  frames: FrameHost
  /** How requests reach the signer; by default {@link frameTransport} on `frames`. Made when first needed. */
  transport?: () => DeviceSignerTransport
  /** The browser's user agent, to tell Safari (the tap runs in the app's frame) from the rest. */
  userAgent: () => string
  /** The app's `localStorage`, for the note that the key answered here; absent: no loss is reported. */
  storage?: KeyValueStore
  /** Whose sign-in this page holds: the signer's person is compared with it before anything is signed or decrypted. */
  pubkey: () => string | undefined
  /** How the app asks Estiva ID to sign (its own token renewal included); the device falls back to it. */
  signViaEstivaId: (unsigned: UnsignedEvent, token: string, expectedPubkey?: string) => Promise<SignedEvent>
  /** Wraps each wait on Estiva ID, so the page-open timing names only the requests that go there. */
  waiting?: () => () => void
  /**
   * A key that answered on this browser is gone, with no sign-out since (Safari
   * dropped it), or the signer says why it has none. Once per page; the error
   * says the reason and roughly when, never the key, the content or who.
   */
  onLost?: (lost: Error) => void
  /**
   * Why this page could not sign on the device, for the app's error reports (PEEKS-26): the signer stayed silent and
   * a request failed (`DeviceSignerSilent`), or the key does not open on devices and the page signs through Estiva
   * ID (`SigningThroughEstivaId`). Each has its own name, so a reporter that drops repeats keeps both. The error says
   * the reason only, never the key, the content or who. Once per page per reason, but a silence is told again, as the
   * same error, when the signer next answers, a refusal included: told while the network was away, the first was lost.
   */
  onSignerReport?: (report: Error) => void
  /**
   * The signer says the person is not signed in to Estiva ID on this browser
   * (or holds another person's key): end the app's own sign-in now, without
   * renewing its token, and show its sign-in screen (SPEC §4.3, §4.4).
   */
  onSignedOut?: () => void
  /** For tests. */
  now?: () => number
  fetch?: Nip44Fetch
}

export interface DeviceKeys {
  sign(unsigned: UnsignedEvent, token: string, expectedPubkey?: string): Promise<SignedEvent>
  encrypt(plaintext: string, token: string): Promise<string>
  decrypt(ciphertext: string, token: string): Promise<string>
  /** The Continue card's address while a request waits on the key; `null` when none does. */
  lockedUrl(): string | null
  /**
   * Whether a request has met silence and the signer is being asked again: a screen still loading says it is waiting
   * (PEEKS-26). False again once every such request is answered or has failed.
   */
  signerSilent(): boolean
  /** Called whenever {@link lockedUrl} or {@link signerSilent} changes. Returns the unsubscribe. */
  subscribe(listener: () => void): () => void
  /**
   * Safari (and every browser on iPhone) keeps an app's frame storage apart from
   * Estiva ID's own page, so the Continue card cannot open the key for the app:
   * the tap runs inside the app's frame (SPEC §4.3, informative).
   */
  keyOpensInFrame(): boolean
  /** The signer page's passkey button, shown in a frame of the app's own sign-in screen. */
  tapFrameUrl(): string
  /** Signed out from the app: the key is expected to be gone, so a later lock is no loss. Only on that click. */
  forgetKeyAnswered(): void
  /**
   * On the app's sign-in screen. Returns the cleanup.
   *
   * - The app goes back by itself once the person it was open for is signed in again here ({@link watchForReturn}),
   *   when `back` says who that was (`EstivaIdClient.comeBack`).
   * - On Safari, where the key sits in the app's own frame storage, loading the signer also wipes it there after a
   *   sign-out of Estiva ID: its first check hears the sign-in ended.
   */
  checkWhileSignedOut(back?: ComeBack): () => void
}

/** Coarse enough to say nothing about the person, fine enough to tell a restart from Safari's 7-day limit. */
export function sinceAnswered(ms: number): string {
  const minutes = ms / 60_000
  if (minutes < 10) return 'within 10 minutes'
  if (minutes < 24 * 60) return 'within a day'
  if (minutes < 7 * 24 * 60) return 'within a week'
  return 'after a week or more'
}

/** Whether this user agent keeps an app's frame storage apart from the signer's own page (Safari, any iPhone browser). */
export function opensInFrame(agent: string): boolean {
  if (/iPhone|iPad|iPod/.test(agent)) return true
  return /AppleWebKit/.test(agent) && !/Chrome|Chromium|Edg|Android|Firefox/.test(agent)
}

export function deviceKeys(options: DeviceKeysOptions): DeviceKeys {
  let end = options.base.length
  while (end > 0 && options.base[end - 1] === '/') end--
  const origin = options.base.slice(0, end)
  const answeredKey = `estiva.${options.app}.keyAnsweredAt`
  const now = options.now ?? (() => Date.now())
  const storage = options.storage

  /** The card is Estiva ID's own page: any other address in a frame's reply is not followed. */
  const isOurs = (url: string): boolean => {
    try {
      return new URL(url).origin === origin
    } catch {
      return false
    }
  }

  let locked: string | null = null
  const listeners = new Set<() => void>()
  function setLocked(url: string | null): void {
    if (locked === url) return
    if (url !== null && !isOurs(url)) return
    locked = url
    tellListeners()
  }
  function tellListeners(): void {
    for (const listener of listeners) {
      try {
        listener()
      } catch {
        // One screen's failure never stands between the others, or a request, and the key.
      }
    }
  }

  const keyOpensInFrame = () => opensInFrame(options.userAgent())

  let lossReported = false
  /** The key is open again: the card goes, and a later loss is a new one to report. */
  function unlockedHere(): void {
    lossReported = false
    setLocked(null)
  }

  function lockedHere(url: string): void {
    try {
      // Only Estiva ID's own card is followed, and only its reason is reported.
      if (!isOurs(url)) return
      if (storage && options.onLost) {
        const at = Number(storage.getItem(answeredKey))
        // The signer says why it has no key (`lost=` on the card's address): it reports nothing itself.
        const why = new URL(url).searchParams.get('lost')
        const known = why && /^[a-z-]{1,24}$/.test(why) ? why : undefined
        if (!lossReported && (known || (at && keyOpensInFrame()))) {
          // Once per page: every held request meets the same lock.
          lossReported = true
          storage.removeItem(answeredKey)
          const since = !at ? 'not answered here before' : sinceAnswered(now() - at)
          options.onLost(new Error(`device key lost (${known ?? 'gone'}), ${since}`))
        }
      }
    } catch {
      // Reporting never stands between the person and the card.
    }
    setLocked(url)
  }

  // Told before the sign-in goes: after it the app has nothing to send a report with.
  const onSignedOut =
    options.onSignedOut &&
    (() => {
      tellSilenceAgain()
      options.onSignedOut?.()
    })

  let silent = false
  let made: DeviceSigner | undefined
  function signerHere(): DeviceSigner | undefined {
    if (made) return made
    if (!options.signerAnswersHere()) return undefined
    made = deviceSigner({
      transport: options.transport ? options.transport() : frameTransport(origin, options.frames),
      onLocked: lockedHere,
      // Only once every request that met the lock has its answer: another request finishing says nothing about the key.
      onUnlocked: unlockedHere,
      // The signer's own check found the sign-in gone: the app hears it now, not at its next read (8f51dd07).
      ...(onSignedOut ? { onSignedOut } : {}),
      onSilent: (now) => {
        silent = now
        tellListeners()
      },
    })
    return made
  }

  let keysMade: DeviceFirst | undefined
  /** Made on first use, so making `deviceKeys` reads nothing. */
  const keys = (): DeviceFirst =>
    (keysMade ??= deviceFirst({
      base: origin,
      signer: signerHere,
      pubkey: options.pubkey,
      signViaEstivaId: options.signViaEstivaId,
      ...(options.waiting ? { waiting: options.waiting } : {}),
      ...(options.fetch ? { fetch: options.fetch } : {}),
      ...(onSignedOut ? { onSignedOut } : {}),
      onNoAnswer: () => {
        if (unanswered) return
        unanswered = named('DeviceSignerSilent', 'device signer did not answer')
        // With no network nothing can be sent: the report waits for the signer's next answer.
        if (online()) report(unanswered)
      },
      onFallback: (why) => {
        // A page the signer does not answer on (a preview, a local build) is meant to: nothing to report.
        if (why === 'not_on_device')
          report(named('SigningThroughEstivaId', 'signing through Estiva ID: key not on devices'))
      },
    }))

  /** This page's first silence, and whether it was told again once the signer answered. */
  let unanswered: Error | undefined
  let toldAgain = false
  const named = (name: string, reason: string): Error => Object.assign(new Error(reason), { name })
  function report(error: Error): void {
    try {
      options.onSignerReport?.(error)
    } catch {
      // Reporting never stands between the person and the page.
    }
  }

  /** A note in the app's own storage that the key answered here: a lock after it, with no sign-out since, means Safari lost it. */
  function noteAnswered(): void {
    try {
      if (storage && !keys().viaEstivaId && !storage.getItem(answeredKey)) storage.setItem(answeredKey, String(now()))
    } catch {
      // No storage: nothing to compare with later.
    }
  }

  /** The signer answered, if only to refuse: a silence before it is told again, now that the report can go out. */
  function tellSilenceAgain(): void {
    if (!unanswered || toldAgain) return
    toldAgain = true
    report(unanswered)
  }

  const answered = <T>(answer: Promise<T>): Promise<T> => {
    answer.then(tellSilenceAgain, (error: unknown) => {
      if (!(error instanceof SignerNoAnswer)) tellSilenceAgain()
    })
    return answer.then((result) => {
      noteAnswered()
      // An answer the key gave proves it open, even if the signer has not yet retried a held request (a frame
      // that missed the tap's word does so at its next check): the card goes now. A refusal proves nothing.
      if (!keys().viaEstivaId) unlockedHere()
      return result
    })
  }

  return {
    sign: (unsigned, token, expectedPubkey) => answered(keys().sign(unsigned, token, expectedPubkey)),
    encrypt: (plaintext, token) => answered(keys().encrypt(plaintext, token)),
    decrypt: (ciphertext, token) => answered(keys().decrypt(ciphertext, token)),
    lockedUrl: () => locked,
    signerSilent: () => silent,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    keyOpensInFrame,
    tapFrameUrl: () => `${origin}/signer?tap=1`,
    forgetKeyAnswered() {
      try {
        storage?.removeItem(answeredKey)
      } catch {
        // No storage.
      }
    },
    checkWhileSignedOut(back) {
      if (options.signerAnswersHere() && back?.person()) {
        return watchForReturn({
          back,
          openSigner: (onSignedIn) =>
            deviceSigner({
              transport: options.transport ? options.transport() : frameTransport(origin, options.frames),
              onLocked: () => {}, // Nothing this signer is asked needs the key.
              onSignedIn,
            }),
        })
      }
      // Elsewhere the key sits in Estiva ID's own storage, which its sign-out wipes itself: no extra load.
      if (!options.signerAnswersHere() || !keyOpensInFrame()) return () => {}
      const frame = options.frames.createFrame()
      frame.hidden = true
      frame.src = `${origin}/signer`
      options.frames.appendFrame(frame)
      return () => frame.remove()
    },
  }
}
