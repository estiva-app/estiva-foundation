/**
 * Signing by asking Estiva ID, holding no key at all.
 *
 * The point of the whole seam: an app publishes as a person without ever seeing
 * their secret. `POST /sign` takes a bearer token and an unsigned event and
 * returns a signed one.
 *
 * ## Why this is identity's and not protocol's
 *
 * `@estiva-app/protocol` owns how an event gets its signature — the id
 * computation, the serialization, the bytes. It owns the {@link Signer} seam and
 * the raw-secret-key implementation of it. What it deliberately does not own is
 * *who is allowed to ask*: the token, its renewal, and the round trip to an
 * identity service. That is this package, and `ship/lib/nostr/signer.ts` has
 * said so in a header comment since SHA-3 — "it is `@estiva-app/identity`'s
 * remit — SHA-4. Until then this file is the app's copy."
 *
 * There were three copies until this file existed:
 *
 * | where | what |
 * | --- | --- |
 * | `ship/lib/nostr/signer.ts` | `estivaIdSigner` |
 * | `estiva-agent/lib/nostr/signer.ts` | byte-identical to it |
 * | `peek/src/nostr/bridge.ts` | `signViaEstivaId`, a third |
 *
 * Three implementations of the one call that decides who authored an event, and
 * they had already drifted on the thing that matters most — see the guard below.
 *
 * ## Two exports over one round trip
 *
 * The consumers genuinely want different shapes, and this is not the same kind
 * of difference as `storage` or `clientId`. Peek signs *per request* with a token
 * it reads fresh each time (`signViaEstivaId`); Ship builds a `Signer` **once**,
 * at module scope, which then holds a live bearer for the life of the page and
 * renews it on a `401`. Neither can be expressed as the other without one of
 * them getting worse, so both are here, over one implementation of the round
 * trip and one copy of the guard.
 *
 * `@estiva-app/protocol` is a **peer** dependency, following `@estiva-app/interop`.
 * Nothing here calls a protocol function — only its types are used — so the
 * emitted `.js` imports nothing, and `dist/` keeps the property SHA-4's seam was
 * verified by: the complete list of imports in the shipped JavaScript is
 * `./client.js` and `./shell.js`.
 */
import type { SignedEvent, Signer, UnsignedEvent } from '@estiva-app/protocol'
import { waitingOn } from './open-wait.js'

/**
 * `fetch`, again, and for the same reason as in `client.ts` — `lib.es2022` has
 * no such global, and this package compiles with `types: []` and no `lib: dom`
 * so one published `.d.ts` works in every consumer (ADR 0002 §4a).
 *
 * Note this module needs a *slightly* wider `fetch` than `client.ts` does: it
 * reads `text()` rather than `json()`, because `/sign`'s error bodies are not
 * reliably JSON and the raw text is the only thing worth showing a person.
 */
declare const fetch: (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string },
) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>

/** Just the part of `fetch` this module uses. A parameter as well as a global. */
export type SignFetchLike = typeof fetch

declare const setTimeout: (run: () => void, ms: number) => unknown
declare const clearTimeout: (handle: unknown) => void
declare const AbortController: new () => { signal: unknown; abort(): void }

/**
 * How long one `POST /sign` may go unanswered before it counts as no answer
 * (EST-7). A normal signature takes at most ~160 ms; the request that motivated
 * this sat at the tunnel for five minutes while the person's message showed
 * "Sending…" and never failed.
 *
 * `estivaIdSigner` tries once more after a no-answer, so a person waits at most
 * about twice this before their app says the write was not sent, which keeps
 * inside the smoke test's 60 s wait.
 */
export const SIGN_ANSWER_MS = 15_000

/**
 * Estiva ID did not answer: no reply within {@link SIGN_ANSWER_MS}, or a 502,
 * 503 or 504 (the tunnel could not reach it, or it gave up on its own deadline).
 *
 * Deliberately **not** a {@link SignRefused}: apps word a refusal as "Estiva ID
 * would not sign this", which reads like a permission problem, when trying again
 * is exactly what fixes this one. Not a {@link SignerTokenExpired} either, so no
 * renewal is spent on it.
 */
export class SignerNoAnswer extends Error {
  constructor(readonly status?: number) {
    super(
      status === undefined
        ? `Estiva ID did not answer within ${SIGN_ANSWER_MS / 1000} s`
        : `Estiva ID could not answer (HTTP ${status})`,
    )
    this.name = 'SignerNoAnswer'
  }
}

/** Distinguishes "sign in again" from "this event was refused". */
export class SignerTokenExpired extends Error {
  constructor() {
    super('The signing token has expired')
    this.name = 'SignerTokenExpired'
  }
}

/**
 * A refusal that is not an expiry, **carrying the status that says which**.
 *
 * The status is on the error rather than only in its text because consumers
 * classify on it and a message is not an API. Peek maps `/sign` failures into
 * the auth shell's reason vocabulary — `403` is `identity_inactive`, an
 * administrator's problem, while a `422` policy refusal is not — and it did that
 * by regexing its own thrown string. A package that threw a differently worded
 * message would have quietly collapsed every one of those into the same reason,
 * and Peek's tests pass literal strings, so nothing would have failed.
 */
export class SignRefused extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
    this.name = 'SignRefused'
  }
}

export interface SignViaEstivaIdOptions {
  /** Origin of the identity service, e.g. `https://id.estiva.app`. */
  base: string
  /** A bearer token from `POST /token`, audience-bound to this app. */
  token: string
  /**
   * The pubkey the returned event **must** be authored by.
   *
   * Not a request. `/sign` ignores any pubkey it is handed and signs as the
   * token's subject, always — so this is a *check*, and the reason one is needed
   * at all is that a mismatch comes back as **HTTP 200 with a perfectly valid
   * event authored by somebody else**. Without it the failure is invisible at
   * the call site and surfaces later as a message attributed to the wrong
   * person, which is not a bug anybody can debug from the symptom.
   *
   * Optional only because `estivaIdSigner` always supplies it and a caller with
   * genuinely no expectation should be able to say so out loud. Supply it.
   */
  expectedPubkey?: string
  fetch?: SignFetchLike
  /** How long to wait for an answer. {@link SIGN_ANSWER_MS} unless a test says otherwise. */
  answerWithinMs?: number
}

/**
 * One `POST /sign`.
 *
 * **`/sign` refuses `kind:0` for every app, always.** Profiles belong to the
 * identity service (PEEK-31); a refusal here is the policy working rather than
 * something to route around.
 *
 * A `401` is thrown as {@link SignerTokenExpired} rather than a generic failure,
 * because "obtain a new token" and "this event was refused" call for completely
 * different responses from the caller and the status code is the only thing that
 * distinguishes them.
 */
export async function signViaEstivaId(
  unsigned: UnsignedEvent,
  options: SignViaEstivaIdOptions,
): Promise<SignedEvent> {
  /*
    One quiet retry when Estiva ID does not answer (EST-7; Miky, 5 Dec 2026:
    every app tries once more before telling the person). Here rather than in
    `estivaIdSigner`, because Peek, Ship and Leaf also call this directly.
    Safe to repeat: the app publishes only a signature it received, and the
    same unsigned event signed again has the same id, so the relay keeps one.
  */
  try {
    return await askOnce(unsigned, options)
  } catch (error) {
    if (!(error instanceof SignerNoAnswer)) throw error
    // A 503 says Estiva ID is shedding load: a short, spread-out pause keeps
    // every client from doubling it at once. A timeout has already waited.
    if (error.status !== undefined) await pause(250 + Math.random() * 500)
    return await askOnce(unsigned, options)
  }
}

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** One `/sign`, told to the page's open tally as a wait on Estiva ID while it is in flight. */
async function askOnce(unsigned: UnsignedEvent, options: SignViaEstivaIdOptions): Promise<SignedEvent> {
  const waited = waitingOn('id')
  try {
    return await askSign(unsigned, options)
  } finally {
    waited()
  }
}

async function askSign(unsigned: UnsignedEvent, options: SignViaEstivaIdOptions): Promise<SignedEvent> {
  const send = options.fetch ?? fetch
  const origin = options.base.replace(/\/+$/, '')
  const deadline = answerWithin(options.answerWithinMs ?? SIGN_ANSWER_MS)

  let response: Awaited<ReturnType<SignFetchLike>>
  let text: string
  try {
    response = await deadline.race(requestSign(send, origin, unsigned, options.token, deadline.signal))
    text = await deadline.race(response.text())
  } finally {
    deadline.clear()
  }
  if (response.status === 401) throw new SignerTokenExpired()
  if (response.status === 502 || response.status === 503 || response.status === 504) {
    throw new SignerNoAnswer(response.status)
  }
  if (!response.ok) {
    let reason = text.slice(0, 200)
    try {
      const body = JSON.parse(text) as { error?: { message?: string } }
      reason = body.error?.message ?? reason
    } catch {
      // Keep the raw text. `/sign`'s error bodies are not reliably JSON, and the
      // raw text is more use to a person than "unparseable response".
    }
    throw new SignRefused(response.status, `Estiva ID refused to sign kind:${unsigned.kind} — ${reason}`)
  }

  const event = (JSON.parse(text) as { event?: SignedEvent }).event
  if (!event) throw new Error('POST /sign returned no event')

  if (options.expectedPubkey && event.pubkey !== options.expectedPubkey) {
    throw new Error(
      `POST /sign returned an event authored by ${event.pubkey}, expected ${options.expectedPubkey}. ` +
        'That token belongs to a different identity — refusing to publish under the wrong author.',
    )
  }

  return event
}

function requestSign(
  send: SignFetchLike,
  origin: string,
  unsigned: UnsignedEvent,
  token: string,
  signal: unknown,
): ReturnType<SignFetchLike> {
  return send(`${origin}/sign`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      authorization: `Bearer ${token}`,
    },
    /*
      Only the four fields that go into the signature input. The unsigned event
      may carry a `pubkey` — Peek's NIP-98 path passes an empty one on purpose —
      and sending it would imply `/sign` honours it, which it does not.
    */
    body: JSON.stringify({
      event: {
        kind: unsigned.kind,
        created_at: unsigned.created_at,
        tags: unsigned.tags,
        content: unsigned.content,
      },
    }),
    // Not in `SignFetchLike`'s type, so a consumer's RequestInit-typed fetch
    // stays assignable; every real fetch reads it.
    ...{ signal },
  })
}

/**
 * A time limit on one request. `race` rejects with {@link SignerNoAnswer} once
 * it passes, whether or not the `fetch` honours `signal` (a test's fake, or a
 * consumer's wrapper, may not), and the request is aborted so the browser frees
 * its connection.
 */
function answerWithin(ms: number) {
  const controller = new AbortController()
  let timer: unknown
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      // Reject first: an aborted fetch rejects too, and the person should read
      // "no answer", not an AbortError.
      reject(new SignerNoAnswer())
      controller.abort()
    }, ms)
  })
  // A limit that passes while nothing is waiting on it is not an unhandled error.
  late.catch(() => {})
  return {
    signal: controller.signal,
    race: <T>(work: Promise<T>): Promise<T> => Promise.race([work, late]),
    clear: () => clearTimeout(timer),
  }
}

export interface EstivaIdSignerOptions {
  /** Origin of the identity service, e.g. `https://id.estiva.app`. */
  base: string
  /** The pubkey the token was issued for — `sub` in the JWT. */
  pubkey: string
  /**
   * A bearer token from `POST /token`, audience-bound to this app — or a
   * function returning the current one.
   *
   * **Pass the function if anything else can replace the token**, which
   * {@link EstivaIdClient.scheduleRenewal} does by design. A string is captured
   * once and held, so a scheduled renewal would refresh the *stored* token while
   * this signer kept presenting the old one: the next signature still pays a
   * `401`, and the retry spends a **second** grant for a token the app already
   * holds. Two rotations per expiry, and the invisible renewal the schedule
   * exists to provide never happens.
   *
   * A string stays supported because a script that obtains one token and exits
   * has nothing to read from, and making those pass `() => t` would be noise.
   */
  token: string | (() => string | undefined)
  /**
   * Renew the token, once, when `/sign` says it has expired (PEEK-108).
   *
   * Optional: without it a `401` surfaces as {@link SignerTokenExpired} for the
   * caller to deal with, exactly as before. With it, an expiry is invisible.
   *
   * Returning `null` means renewal failed and the expiry is real.
   *
   * Pass `client.refreshAccessToken` and nothing else: it coalesces concurrent
   * callers, and a refresh token is single-use with a replay read as theft.
   */
  renew?: () => Promise<string | null>
  fetch?: SignFetchLike
}

/**
 * A {@link Signer} that signs by asking Estiva ID.
 *
 * Holds the live bearer, so a renewal replaces it for every later signature
 * rather than being rediscovered on each one.
 */
export function estivaIdSigner({ base, pubkey, token, renew, fetch: send }: EstivaIdSignerOptions): Signer {
  /*
    A held bearer only when there is nothing to read from. When `token` is a
    function the current value is asked for per signature, so a renewal from
    anywhere — a schedule, another tab's write into shared storage, the retry
    below — is picked up without this signer being told.
  */
  const read = typeof token === 'function' ? token : undefined
  let held = typeof token === 'string' ? token : undefined
  const bearerNow = (): string | undefined => (read ? read() : held)

  return {
    pubkey,
    kind: 'estiva-id',
    async sign(unsigned) {
      const once = (auth: string) =>
        signViaEstivaId(unsigned, {
          base,
          token: auth,
          // The guard, unconditionally. Ship's copy of this signer never had it
          // and Peek's `signViaEstivaId` did, which is exactly the drift three
          // copies produce: the app that publishes every issue, comment and
          // status change was the one that could not tell it had signed as
          // somebody else. SHA-4's Traps section says both must keep it.
          expectedPubkey: pubkey,
          ...(send ? { fetch: send } : {}),
        })

      const bearer = bearerNow()
      if (bearer === undefined) throw new SignerTokenExpired()

      try {
        return await once(bearer)
      } catch (error) {
        /*
          Renew once and retry, never twice.

          A second 401 after a successful renewal is not an expiry — it is a
          token the service will not accept, and retrying that in a loop is how
          one refused signature becomes a hot loop against the identity service.
          Anything that is not an expiry is rethrown untouched, so a wrong-author
          refusal is never mistaken for something a new token would fix.
        */
        if (!(error instanceof SignerTokenExpired) || !renew) throw error
        const renewed = await renew()
        if (!renewed) throw error
        // Only a held bearer needs replacing. A reader already sees the new one,
        // because `renew` wrote it where the reader reads from.
        if (read === undefined) held = renewed
        return await once(renewed)
      }
    },
  }
}
