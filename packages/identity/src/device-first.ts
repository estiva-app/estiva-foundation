/**
 * One place for "sign and decrypt on the device, and ask Estiva ID where the
 * device cannot" (PEEKS-6; Ship and Leaf adopt it in PEEKS-7).
 *
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-persons-key-lives-only-on-their-devices-and-a-lost-key-is-replaced-not-restored.md
 *
 * An app gives this the signer on the person's device ({@link DeviceSigner})
 * and what to do when that signer is not there:
 *
 * - **`not_on_device`** (this person's key does not open on devices yet) and
 *   **no signer** (the app's own address list says the signer does not answer
 *   on this address: a preview or a local build): from then on this page asks
 *   Estiva ID, as it did before. Sticky for the page's life.
 * - **silence** from a signer that answers on this address: it is unreachable
 *   for now (a laptop waking with no network, a slow sign-in check), never
 *   absent. The request fails with {@link SignerNoAnswer}, which the app shows
 *   as a failed load, and Estiva ID is never asked instead (PEEKS-26, SPEC §4.3).
 * - **signed out**: the app's sign-in has ended. Signing says so with
 *   {@link SignerTokenExpired}, which the app already meets on a `/sign` 401;
 *   decrypting with {@link Nip44Refused} 401.
 * - **a refusal**: the same errors `/sign` and `/nip44/*` raise, with the status
 *   the server gives for that reason, so the app's classifying code is unchanged.
 *
 * The decrypt and encrypt requests to Estiva ID that this replaces were Peek's
 * own (`appData.ts`); they live here so the three apps share one.
 */
import type { SignedEvent, UnsignedEvent } from '@estiva-app/protocol'
import {
  DeviceSignerNoAnswer,
  DeviceSignerNotOnDevice,
  DeviceSignerRefused,
  DeviceSignerSignedOut,
  type DeviceSigner,
} from './device-signer.js'
import { SignerNoAnswer, SignerTokenExpired, SignRefused } from './signer.js'
import type { Signer } from '@estiva-app/protocol'

/** `POST /nip44/*` answered, and not with 200. */
export class Nip44Refused extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
    this.name = 'Nip44Refused'
  }
}

/**
 * The signer on the device says the person is not signed in to Estiva ID on
 * this browser, or holds someone else's key (SPEC §4.3: the app treats its own
 * sign-in as ended, §4.4).
 *
 * A {@link SignerTokenExpired} still, so code that reads an expired token as an
 * ended sign-in keeps doing so, under the same name. It is not an expired
 * token, though: the app's own token renews fine, because a refresh token lives
 * with the sign-in on the server and not with the browser's cookie. Renewing
 * and asking again only meets the same answer (77d13eb4, 17 Dec: Edge dropped
 * Estiva ID's cookie overnight; Ship and Leaf said "Could not load" on every
 * wake, and Peek renewed about 20 times a minute). Tell it apart with
 * {@link signedOutOfEstivaId} and end the sign-in without renewing.
 */
export class SignedOutOfEstivaId extends SignerTokenExpired {
  readonly signedOut = true
  constructor() {
    super()
    this.message = 'Signed out of Estiva ID on this browser'
  }
}

/** The same answer to an encrypt or decrypt: a 401 under the name the app already classifies on. */
export class Nip44SignedOut extends Nip44Refused {
  readonly signedOut = true
  constructor() {
    super(401, 'Signed out of Estiva ID on this browser')
  }
}

/** Whether `error` is the signer's "not signed in" (or another person's key), on which an app ends its sign-in without renewing. */
export function signedOutOfEstivaId(error: unknown): boolean {
  // The marker too, not only instanceof: an app bundling two copies of this package gets the other copy's class.
  return (
    error instanceof SignedOutOfEstivaId ||
    error instanceof Nip44SignedOut ||
    (error instanceof Error && (error as { signedOut?: unknown }).signedOut === true)
  )
}

/** The status Estiva ID's `/sign` and `/nip44/*` give for a reason the signer reports. */
export function statusForReason(code: string): number {
  switch (code) {
    case 'undecryptable':
    case 'invalid_plaintext':
      return 400
    case 'peer_not_allowed':
      return 403
    default:
      // The per-app rules (SPEC §4.3): `422 policy_violation`.
      return 422
  }
}

export interface Nip44Fetch {
  (
    url: string,
    init: { method: string; headers: Record<string, string>; body: string },
  ): Promise<{ ok: boolean; status: number; text(): Promise<string>; json(): Promise<unknown> }>
}

export interface DeviceFirstOptions {
  /** Estiva ID's origin, for `/nip44/*` when the device cannot answer. */
  base: string
  /** The device's signer, made when first needed; `undefined` when this page is no app the signer knows. */
  signer: () => DeviceSigner | undefined
  /** Asks Estiva ID to sign: what the app did before (its own renewal of an ended token included). */
  signViaEstivaId: (unsigned: UnsignedEvent, token: string, expectedPubkey?: string) => Promise<SignedEvent>
  /** Wraps each wait on Estiva ID for `/nip44/*`, so the page-open timing can name it; returns the call that ends it. */
  waiting?: () => () => void
  fetch?: Nip44Fetch
  /** The pubkey this app's own sign-in holds, for what an app signs or decrypts without naming one. */
  pubkey?: () => string | undefined
  /** Tells that this page now asks Estiva ID (once): the key is not on devices, or no signer answers on this address. */
  onFallback?: (why: 'not_on_device' | 'no_answer') => void
  /**
   * The signer on the device stayed silent, even after its page was loaded again, and a request failed (PEEKS-26).
   * Called on each such failure; the app reports it once, by its reason and roughly when.
   */
  onNoAnswer?: () => void
  /**
   * The signer said the person is not signed in to Estiva ID on this browser
   * (or holds another person's key): the app ends its own sign-in now and shows
   * its sign-in screen (SPEC §4.3, §4.4). Called on each such answer, before the
   * request rejects with {@link SignedOutOfEstivaId} or {@link Nip44SignedOut}.
   */
  onSignedOut?: () => void
}

export interface DeviceFirst {
  sign(unsigned: UnsignedEvent, token: string, expectedPubkey?: string): Promise<SignedEvent>
  encrypt(plaintext: string, token: string): Promise<string>
  decrypt(ciphertext: string, token: string): Promise<string>
  /** Whether requests now go to Estiva ID. */
  readonly viaEstivaId: boolean
}

export function deviceFirst(options: DeviceFirstOptions): DeviceFirst {
  let fallen = false

  // Whose key the signer holds is compared with the app's own sign-in once, before anything is encrypted or
  // decrypted (SPEC §4.3): a person who switched accounts in another tab is signed out here, not read as someone else.
  const checked = new Map<string, Promise<void>>()
  const sameAsSignIn = (signer: DeviceSigner, pubkey: string): Promise<void> => {
    let found = checked.get(pubkey)
    if (!found) {
      found = signer.getPublicKey().then((theirs) => {
        if (theirs !== pubkey) throw new DeviceSignerSignedOut()
      })
      found.catch(() => checked.delete(pubkey))
      checked.set(pubkey, found)
    }
    return found
  }

  /** Whose sign-in this app holds: the caller's, else the event's, else the app's own. */
  const signedInAs = (given?: string): string | undefined => given || options.pubkey?.() || undefined

  // One per person: a signer compares the signed-in pubkey once, not on every signature.
  const signers = new Map<string, Signer>()
  const signerFor = (signer: DeviceSigner, pubkey: string): Signer => {
    let found = signers.get(pubkey)
    if (!found) signers.set(pubkey, (found = signer.asSigner(pubkey)))
    return found
  }

  const fallBack = (why: 'not_on_device' | 'no_answer') => {
    if (!fallen) options.onFallback?.(why)
    fallen = true
  }

  /** The device signer for this request, or `undefined` once this page asks Estiva ID. */
  const device = (): DeviceSigner | undefined => {
    if (fallen) return undefined
    const signer = options.signer()
    if (!signer) fallBack('no_answer')
    return signer
  }

  /** Runs on the device; `undefined` when the device cannot answer. */
  async function onDevice<T>(
    run: (signer: DeviceSigner) => Promise<T>,
    signedOut: () => Error,
    refused: (error: DeviceSignerRefused) => Error,
  ): Promise<T | undefined> {
    const signer = device()
    if (!signer) return undefined
    try {
      return await run(signer)
    } catch (error) {
      if (error instanceof DeviceSignerNotOnDevice) {
        fallBack('not_on_device')
        return undefined
      }
      if (error instanceof DeviceSignerNoAnswer) {
        // The app built this signer because it answers on this address: silence means unreachable, not absent.
        // Asking Estiva ID now would have it sign and read for a person whose key is on this device (PEEKS-26).
        options.onNoAnswer?.()
        const unreachable = new SignerNoAnswer()
        // A screen that shows an error's own words shows these.
        unreachable.message = 'Estiva ID did not answer. Try again.'
        throw unreachable
      }
      if (error instanceof DeviceSignerSignedOut) {
        options.onSignedOut?.()
        throw signedOut()
      }
      if (error instanceof DeviceSignerRefused) throw refused(error)
      throw error
    }
  }

  async function nip44(op: 'encrypt' | 'decrypt', body: object, token: string): Promise<unknown> {
    const fetchIt = (options.fetch ?? (globalThis as { fetch?: Nip44Fetch }).fetch) as Nip44Fetch
    const waited = options.waiting?.()
    try {
      let end = options.base.length
      while (end > 0 && options.base[end - 1] === '/') end--
      const response = await fetchIt(`${options.base.slice(0, end)}/nip44/${op}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify(body),
      })
      if (!response.ok) {
        // 429 is a real case: 120 operations per minute per app per person.
        throw new Nip44Refused(response.status, `POST /nip44/${op} failed: ${response.status} ${await response.text()}`)
      }
      return await response.json()
    } finally {
      waited?.()
    }
  }

  return {
    get viaEstivaId() {
      return fallen
    },
    async sign(unsigned, token, expectedPubkey) {
      const mine = signedInAs(expectedPubkey)
      if (!mine) {
        // No sign-in to compare with: the app has signed out while this was on its way. Where the signer answers,
        // Estiva ID is not asked instead (PEEKS-26); where it does not, Estiva ID signs as the token's person.
        if (device()) throw new SignedOutOfEstivaId()
        return options.signViaEstivaId(unsigned, token, expectedPubkey)
      }
      const signed = await onDevice(
        (signer) => signerFor(signer, mine).sign(unsigned),
        () => new SignedOutOfEstivaId(),
        (error) => new SignRefused(statusForReason(error.code), `The signer refused: ${error.code}`),
      )
      return signed ?? options.signViaEstivaId(unsigned, token, expectedPubkey)
    },
    async encrypt(plaintext, token) {
      const mine = signedInAs()
      const ciphertext = await onDevice(
        async (signer) => {
          if (mine) await sameAsSignIn(signer, mine)
          return signer.encryptToSelf(plaintext)
        },
        () => new Nip44SignedOut(),
        (error) => new Nip44Refused(statusForReason(error.code), `The signer refused: ${error.code}`),
      )
      if (ciphertext !== undefined) return ciphertext
      return ((await nip44('encrypt', { plaintext }, token)) as { ciphertext: string }).ciphertext
    },
    async decrypt(ciphertext, token) {
      const mine = signedInAs()
      const plaintext = await onDevice(
        async (signer) => {
          if (mine) await sameAsSignIn(signer, mine)
          return signer.decryptFromSelf(ciphertext)
        },
        () => new Nip44SignedOut(),
        (error) => new Nip44Refused(statusForReason(error.code), `The signer refused: ${error.code}`),
      )
      if (plaintext !== undefined) return plaintext
      return ((await nip44('decrypt', { ciphertext }, token)) as { plaintext: string }).plaintext
    },
  }
}
