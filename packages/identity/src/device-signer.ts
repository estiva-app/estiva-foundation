/**
 * Signing and decrypting with the person's own key, by asking the signer on
 * their device: Estiva ID's `/signer` page in a hidden frame (deabcb2d).
 *
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-persons-key-lives-only-on-their-devices-and-a-lost-key-is-replaced-not-restored.md
 *
 * The app never receives the key. It asks in Nostr's remote-signer words
 * (NIP-46 method names and parameters), sent as browser messages:
 *
 *     { id, method, params: string[] }   →   { id, result } | { id, error, message? }
 *
 * and the signer answers under the same rules `/sign` applies to that app
 * (SPEC §4.3). Three answers change what the app does next:
 *
 * - **"locked"**, NIP-46's challenge `{ id, result: "auth_url", error: <url> }`:
 *   no key is open on this browser. {@link DeviceSignerOptions.onLocked} gets the
 *   Continue card's address to show the person, and the request stays open
 *   until the signer answers it with the same id once the key opens.
 * - **`not_on_device`**: this person's key does not open on devices yet; the
 *   app keeps asking Estiva ID (`estivaIdSigner`). {@link DeviceSignerNotOnDevice}.
 * - **`not_signed_in`**, or a pubkey other than the app's own sign-in: the
 *   person signed out of Estiva ID. {@link DeviceSignerSignedOut}.
 *
 * No answer at all within {@link DEVICE_ANSWER_MS} means the signer is not
 * there for this app (a preview or local address is no registered app, or
 * Estiva ID could not be reached at the frame's first load):
 * {@link DeviceSignerNoAnswer}, on which the app keeps asking Estiva ID.
 *
 * Like the rest of this package it names no ambient global: the frame and its
 * messages come in through a {@link DeviceSignerTransport}, and
 * {@link frameTransport} is the browser's.
 */
import type { Signer, SignedEvent, UnsignedEvent } from '@estiva-app/protocol'

declare const setTimeout: (run: () => void, ms: number) => unknown
declare const clearTimeout: (handle: unknown) => void

/** How long the signer may take to say anything about a request. A signature takes a few ms. */
export const DEVICE_ANSWER_MS = 5_000
/**
 * How long a signer that has already answered on this page may take: it may be
 * checking the sign-in with Estiva ID over a slow phone connection first.
 */
export const DEVICE_STALL_MS = 30_000
/** How long the signer's page may take to load before requests start their deadline anyway. */
export const DEVICE_LOAD_MS = 20_000
/**
 * How long a request sent again to a reloaded signer page may take before the page is reloaded once more: long
 * enough for the page's own sign-in check on a slow connection, short enough that a laptop waking with no network
 * gets a working page soon after the network is back (PEEKS-26).
 */
export const DEVICE_RETRY_MS = 15_000

export interface DeviceSignerRequest {
  id: string
  method: string
  params: string[]
}

export interface DeviceSignerReply {
  /** The request it answers; absent on the one unasked message, "signed out". */
  id?: string
  result?: string
  error?: string
  message?: string
}

/** How requests reach the signer and its replies come back. */
export interface DeviceSignerTransport {
  send(request: DeviceSignerRequest): void
  /**
   * Settles once the signer's page has loaded and can be asked: a request's
   * deadline counts from then, not from a slow first load. Absent: ready now.
   */
  ready?: Promise<void>
  /** Every reply the signer sends; returns a function that stops listening. */
  listen(onReply: (reply: DeviceSignerReply) => void): () => void
  /**
   * Loads the signer's page again, for a page that went silent (it loaded while the network was down, or froze).
   * Requests sent meanwhile wait for the new page. Absent: the signer cannot be reloaded, and silence is final.
   */
  reload?(): void
  close(): void
}

/** The signer refused, with the server's reason (`kind_not_allowed`, …). */
export class DeviceSignerRefused extends Error {
  constructor(
    readonly code: string,
    message?: string,
  ) {
    super(message ?? `The signer refused: ${code}`)
    this.name = 'DeviceSignerRefused'
  }
}

/** The person is no longer signed in to Estiva ID, or is someone else there now. */
export class DeviceSignerSignedOut extends Error {
  constructor() {
    super('Signed out of Estiva ID')
    this.name = 'DeviceSignerSignedOut'
  }
}

/** This person's key does not open on devices yet: keep asking Estiva ID. */
export class DeviceSignerNotOnDevice extends Error {
  constructor() {
    super('This key does not open on devices yet')
    this.name = 'DeviceSignerNotOnDevice'
  }
}

/**
 * The signer did not answer, even after its page was loaded again: it is unreachable for now (PEEKS-26). On an
 * address the signer answers for, this is never a reason to ask Estiva ID instead (SPEC §4.3).
 */
export class DeviceSignerNoAnswer extends Error {
  constructor() {
    super('The signer on this device did not answer')
    this.name = 'DeviceSignerNoAnswer'
  }
}

export interface DeviceSignerOptions {
  transport: DeviceSignerTransport
  /**
   * No key is open on this browser: show the person `url` (the Continue card).
   * The request that met it is answered once the key opens.
   */
  onLocked: (url: string) => void
  /**
   * Every request that met a locked key has had its answer (the key opened, or
   * it was refused): the Continue card can go. Not called for other requests.
   */
  onUnlocked?: () => void
  /**
   * The signer said unasked that the person is no longer signed in to Estiva
   * ID on this browser (`{ error: "not_signed_in" }` with no id, SPEC §4.3):
   * its own check found the sign-in gone while the app had nothing to ask
   * (8f51dd07). May come more than once, and beside requests refused the same way.
   */
  onSignedOut?: () => void
  /** For tests. */
  answerMs?: number
  stallMs?: number
  loadMs?: number
  retryMs?: number
}

export interface DeviceSigner {
  /** The signed-in person's pubkey, as the signer knows it. */
  getPublicKey(): Promise<string>
  signEvent(unsigned: Omit<UnsignedEvent, 'pubkey'> & { pubkey?: string }): Promise<SignedEvent>
  /** NIP-44, the person to themselves (read state, mutes, follows). */
  encryptToSelf(plaintext: string): Promise<string>
  decryptFromSelf(ciphertext: string): Promise<string>
  /**
   * A {@link Signer} for the person this app signed in. The signer's own
   * pubkey is compared with it once; a difference is {@link DeviceSignerSignedOut}.
   */
  asSigner(pubkey: string): Signer
  close(): void
}

interface Pending {
  resolve: (result: string) => void
  reject: (error: Error) => void
  timer: unknown
  method: string
  params: string[]
  /** How many deadlines this request has met without any answer. */
  silences: number
}

export function deviceSigner({
  transport,
  onLocked,
  onUnlocked,
  onSignedOut,
  answerMs = DEVICE_ANSWER_MS,
  stallMs = DEVICE_STALL_MS,
  loadMs = DEVICE_LOAD_MS,
  retryMs = DEVICE_RETRY_MS,
}: DeviceSignerOptions): DeviceSigner {
  const pending = new Map<string, Pending>()
  /** Requests answered "locked" and not yet answered for good. */
  const locked = new Set<string>()
  let next = 0
  /** Whether the signer has answered anything on this page. */
  let heard = false

  // The deadline starts once the page can be asked, or after loadMs whatever happens.
  const ready = transport.ready
    ? new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, loadMs)
        transport.ready?.then(
          () => {
            clearTimeout(timer)
            resolve()
          },
          () => {},
        )
      })
    : undefined

  const settled = (id: string) => {
    if (locked.delete(id) && locked.size === 0) onUnlocked?.()
  }

  const stop = transport.listen((reply) => {
    if (reply.id === undefined) {
      // The one unasked message; anything else without an id is not for us.
      if (reply.error === 'not_signed_in') onSignedOut?.()
      return
    }
    const waiting = pending.get(reply.id)
    if (!waiting) return
    heard = true
    clearTimeout(waiting.timer)
    if (reply.result === 'auth_url' && typeof reply.error === 'string') {
      // NIP-46: the same id is answered again once the key opens; no deadline meanwhile.
      waiting.timer = undefined
      locked.add(reply.id)
      onLocked(reply.error)
      return
    }
    pending.delete(reply.id)
    settled(reply.id)
    if (typeof reply.error === 'string') {
      if (reply.error === 'not_signed_in') waiting.reject(new DeviceSignerSignedOut())
      else if (reply.error === 'not_on_device') waiting.reject(new DeviceSignerNotOnDevice())
      else waiting.reject(new DeviceSignerRefused(reply.error, reply.message))
      return
    }
    if (typeof reply.result === 'string') waiting.resolve(reply.result)
    else waiting.reject(new DeviceSignerRefused('bad_reply', 'The signer answered without a result'))
  })

  /** How long a request may stay silent, by how many deadlines it has met already. */
  const deadline = (entry: Pending): number =>
    entry.silences === 0 ? (heard ? stallMs : answerMs) : entry.silences === 1 ? retryMs : stallMs

  const arm = (id: string, entry: Pending) => {
    entry.timer = setTimeout(() => silent(id, entry), deadline(entry))
  }

  const send = (entry: Pending): string => {
    next += 1
    const id = `${entry.method}-${next}`
    pending.set(id, entry)
    transport.send({ id, method: entry.method, params: entry.params })
    return id
  }

  /**
   * A request met its deadline with no answer at all. The signer's page is reloaded and every request still waiting
   * is sent again, twice; only then is the signer unreachable (PEEKS-26). A laptop waking loads the page before its
   * network is back, and the page answers only after its own sign-in check with Estiva ID.
   */
  function silent(id: string, entry: Pending): void {
    if (pending.get(id) !== entry) return
    entry.silences += 1
    // A signer that went quiet (its page froze or reloaded): the next new request waits 5 s again, not 30.
    heard = false
    if (entry.silences >= 3 || !transport.reload) {
      pending.delete(id)
      entry.reject(new DeviceSignerNoAnswer())
      return
    }
    // A page holding a request that waits on the passkey tap is alive, and reloading it would lose the tap: wait on.
    if (locked.size > 0) return arm(id, entry)
    transport.reload()
    // Each is sent under a new id: a late answer from the old page finds nothing waiting and is dropped, so one
    // request is never signed twice.
    for (const [oldId, waiting] of [...pending]) {
      clearTimeout(waiting.timer)
      pending.delete(oldId)
      waiting.silences = Math.max(waiting.silences, 1)
      arm(send(waiting), waiting)
    }
  }

  function ask(method: string, params: string[] = []): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      const entry: Pending = { resolve, reject, timer: undefined, method, params, silences: 0 }
      const id = send(entry)
      const start = () => {
        if (pending.get(id) !== entry || locked.has(id) || entry.timer !== undefined) return
        arm(id, entry)
      }
      if (ready) void ready.then(start)
      else start()
    })
  }

  async function signEvent(
    unsigned: Omit<UnsignedEvent, 'pubkey'> & { pubkey?: string },
  ): Promise<SignedEvent> {
    const { kind, created_at, tags, content } = unsigned
    const raw = await ask('sign_event', [JSON.stringify({ kind, created_at, tags, content })])
    return JSON.parse(raw) as SignedEvent
  }

  const self: DeviceSigner = {
    getPublicKey: () => ask('get_public_key'),
    signEvent,
    async encryptToSelf(plaintext) {
      return ask('nip44_encrypt', [await self.getPublicKey(), plaintext])
    },
    async decryptFromSelf(ciphertext) {
      return ask('nip44_decrypt', [await self.getPublicKey(), ciphertext])
    },
    asSigner(pubkey) {
      let checked: Promise<void> | undefined
      const check = () => {
        checked ??= self.getPublicKey().then((theirs) => {
          if (theirs !== pubkey) throw new DeviceSignerSignedOut()
        })
        checked.catch(() => {
          checked = undefined
        })
        return checked
      }
      return {
        pubkey,
        // Estiva ID's signer, on the device rather than at the server.
        kind: 'estiva-id',
        async sign(unsigned) {
          await check()
          const signed = await signEvent(unsigned)
          if (signed.pubkey !== pubkey) throw new DeviceSignerSignedOut()
          return signed
        },
      }
    },
    close() {
      stop()
      for (const [, waiting] of pending) {
        clearTimeout(waiting.timer)
        waiting.reject(new DeviceSignerNoAnswer())
      }
      pending.clear()
      if (locked.size) {
        locked.clear()
        onUnlocked?.()
      }
      transport.close()
    },
  }
  return self
}

// --- The browser's transport --------------------------------------------------

interface FrameLike {
  src: string
  hidden: boolean
  contentWindow: { postMessage(message: unknown, targetOrigin: string): void } | null
  addEventListener(type: 'load', listener: () => void): void
  remove(): void
}

interface MessageEventLike {
  source: unknown
  origin: string
  data: unknown
}

/** The browser objects {@link frameTransport} uses, injected so this package names no global. */
export interface FrameHost {
  createFrame(): FrameLike
  appendFrame(frame: FrameLike): void
  addMessageListener(listener: (event: MessageEventLike) => void): () => void
}

/**
 * Estiva ID's `/signer` page in a hidden frame. `base` is Estiva ID's origin.
 * Requests wait for the frame to load; replies are taken only from that frame.
 */
export function frameTransport(base: string, host: FrameHost): DeviceSignerTransport {
  let end = base.length
  while (end > 0 && base[end - 1] === '/') end--
  const origin = base.slice(0, end)
  const frame = host.createFrame()
  frame.hidden = true
  frame.src = `${origin}/signer`
  const queue: DeviceSignerRequest[] = []
  let loaded = false
  let markReady = () => {}
  const ready = new Promise<void>((resolve) => {
    markReady = resolve
  })
  frame.addEventListener('load', () => {
    loaded = true
    markReady()
    for (const request of queue.splice(0)) frame.contentWindow?.postMessage(request, origin)
  })
  host.appendFrame(frame)

  const listeners = new Set<(reply: DeviceSignerReply) => void>()
  const stop = host.addMessageListener((event) => {
    if (event.origin !== origin || event.source !== frame.contentWindow) return
    const reply = event.data as DeviceSignerReply
    if (typeof reply !== 'object' || reply === null) return
    if (typeof reply.id !== 'string' && reply.id !== undefined) return
    for (const listener of listeners) listener(reply)
  })

  return {
    ready,
    send(request) {
      if (loaded) frame.contentWindow?.postMessage(request, origin)
      else queue.push(request)
    },
    listen(onReply) {
      listeners.add(onReply)
      return () => listeners.delete(onReply)
    },
    reload() {
      // Requests wait for the new page's load; setting the address again loads it even when it is unchanged.
      loaded = false
      frame.src = `${origin}/signer`
    },
    close() {
      stop()
      listeners.clear()
      frame.remove()
    },
  }
}
