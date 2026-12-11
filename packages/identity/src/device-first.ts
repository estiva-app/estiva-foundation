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
 *   **no answer** (a preview or local address is no registered app): from then
 *   on this page asks Estiva ID, as it did before. Sticky for the page's life,
 *   so a missing signer costs one wait, not one per request.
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
import { SignerTokenExpired, SignRefused } from './signer.js'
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
  /** Tells that this page now asks Estiva ID (once). */
  onFallback?: (why: 'not_on_device' | 'no_answer') => void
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
        fallBack('no_answer')
        return undefined
      }
      if (error instanceof DeviceSignerSignedOut) throw signedOut()
      if (error instanceof DeviceSignerRefused) throw refused(error)
      throw error
    }
  }

  async function nip44(op: 'encrypt' | 'decrypt', body: object, token: string): Promise<unknown> {
    const fetchIt = (options.fetch ?? (globalThis as { fetch?: Nip44Fetch }).fetch) as Nip44Fetch
    const waited = options.waiting?.()
    try {
      const response = await fetchIt(`${options.base.replace(/\/+$/, '')}/nip44/${op}`, {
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
      const signed = await onDevice(
        async (signer) => {
          const result = expectedPubkey
            ? await signerFor(signer, expectedPubkey).sign(unsigned)
            : await signer.signEvent(unsigned)
          return result
        },
        () => new SignerTokenExpired(),
        (error) => new SignRefused(statusForReason(error.code), `The signer refused: ${error.code}`),
      )
      return signed ?? options.signViaEstivaId(unsigned, token, expectedPubkey)
    },
    async encrypt(plaintext, token) {
      const ciphertext = await onDevice(
        (signer) => signer.encryptToSelf(plaintext),
        () => new Nip44Refused(401, 'Signed out of Estiva ID'),
        (error) => new Nip44Refused(statusForReason(error.code), `The signer refused: ${error.code}`),
      )
      if (ciphertext !== undefined) return ciphertext
      return ((await nip44('encrypt', { plaintext }, token)) as { ciphertext: string }).ciphertext
    },
    async decrypt(ciphertext, token) {
      const plaintext = await onDevice(
        (signer) => signer.decryptFromSelf(ciphertext),
        () => new Nip44Refused(401, 'Signed out of Estiva ID'),
        (error) => new Nip44Refused(statusForReason(error.code), `The signer refused: ${error.code}`),
      )
      if (plaintext !== undefined) return plaintext
      return ((await nip44('decrypt', { ciphertext }, token)) as { plaintext: string }).plaintext
    },
  }
}
