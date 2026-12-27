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
 * No answer at all means the signer cannot be reached for now, never that it
 * is not there (SPEC §4.3): its page is loaded again and the request sent
 * again, and then it fails as {@link DeviceSignerNoAnswer}. An app asks only on
 * an address it knows the signer answers on (a preview or local address is not).
 *
 * Like the rest of this package it names no ambient global: the frame and its
 * messages come in through a {@link DeviceSignerTransport}, and
 * {@link frameTransport} is the browser's.
 */
import type { Signer, SignedEvent, UnsignedEvent } from '@estiva-app/protocol'
import { pageWake } from './page-wake.js'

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
 * How long a request may take once the signer's page was loaded again, before it fails (PEEKS-26): long enough for
 * the page's own sign-in check on a slow connection.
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
   * Requests sent after this wait for the new page; one not yet delivered is dropped, as the caller sends it again.
   * Settles once the new page has loaded. Absent: the signer cannot be reloaded, and silence is final.
   */
  reload?(): Promise<void>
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
  /**
   * The signer said unasked that a person is signed in again on this browser (`{ result: "signed_in" }` with no id,
   * SPEC §4.3; PEEKS-32). It says neither who nor that it is this app's person: ask {@link DeviceSigner.getPublicKey}.
   */
  onSignedIn?: () => void
  /**
   * Whether a request has met silence and is being asked again: `true` when the first one does, `false` once none
   * waits any more, answered or failed. For an app to say that it is waiting (PEEKS-26).
   */
  onSilent?: (silent: boolean) => void
  /** For tests. */
  answerMs?: number
  stallMs?: number
  loadMs?: number
  retryMs?: number
  /** Calls back when the tab is shown again or the network is back; returns how to stop. The page's own by default. */
  onWake?: (wake: () => void) => () => void
}

export interface DeviceSigner {
  /**
   * Says which app is on this page and asks nothing about the person, so the signer can tell it later that somebody
   * signed in. Refused with {@link DeviceSignerSignedOut} while nobody is, which introduces the app all the same.
   */
  connect(): Promise<void>
  /** The signed-in person's pubkey, as the signer knows it. */
  getPublicKey(): Promise<string>
  signEvent(unsigned: Omit<UnsignedEvent, 'pubkey'> & { pubkey?: string }): Promise<SignedEvent>
  /**
   * NIP-44, the person to themselves (read state, mutes, follows). `as` is the pubkey this app's own sign-in holds:
   * when the signer's person is someone else, nothing is encrypted or decrypted, and it is {@link DeviceSignerSignedOut}.
   */
  encryptToSelf(plaintext: string, as?: string): Promise<string>
  decryptFromSelf(ciphertext: string, as?: string): Promise<string>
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
  /** The id it was last sent under. */
  id: string
  /** Whether it has met its first deadline without any answer. */
  silent: boolean
  /** Whether it has been sent to a page loaded after it was asked. */
  moved: boolean
  /** Whether the network or the tab coming back has already given it a fresh deadline: once, so its wait ends. */
  woken: boolean
}

export function deviceSigner({
  transport,
  onLocked,
  onUnlocked,
  onSignedOut,
  onSignedIn,
  onSilent,
  answerMs = DEVICE_ANSWER_MS,
  stallMs = DEVICE_STALL_MS,
  loadMs = DEVICE_LOAD_MS,
  retryMs = DEVICE_RETRY_MS,
  onWake = pageWake,
}: DeviceSignerOptions): DeviceSigner {
  const pending = new Map<string, Pending>()
  /** Requests answered "locked" and not yet answered for good. */
  const locked = new Set<string>()
  let next = 0
  /** Whether the signer has answered anything on this page. */
  let heard = false
  /** Whether a request failed for want of an answer, with nothing heard since: the page is likely dead. */
  let gaveUp = false

  /** Counts the requests that have met silence, so the key check below knows whether one has since it began. */
  let silences = 0

  let saidSilent = false
  /** Tells the app when the first request meets silence, and when none waits in it any more. */
  const tellSilent = () => {
    const silent = [...pending.values()].some((entry) => entry.silent)
    if (silent === saidSilent) return
    saidSilent = silent
    try {
      onSilent?.(silent)
    } catch {
      // What the app draws never stands between a request and its answer.
    }
  }

  /** Settles with `loading`, or after loadMs whatever happens. */
  const loadedOrLate = (loading: Promise<void>): Promise<void> =>
    new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, loadMs)
      loading.then(
        () => {
          clearTimeout(timer)
          resolve()
        },
        () => {},
      )
    })

  // The deadline starts once the page can be asked.
  const ready = transport.ready ? loadedOrLate(transport.ready) : undefined

  const settled = (id: string) => {
    if (locked.delete(id) && locked.size === 0) onUnlocked?.()
  }

  const stop = transport.listen((reply) => {
    if (reply.id === undefined) {
      // The two unasked messages; anything else without an id is not for us.
      if (reply.error === 'not_signed_in') onSignedOut?.()
      else if (reply.result === 'signed_in') onSignedIn?.()
      return
    }
    // A late answer, to a request that already failed, still says the page is alive.
    heard = true
    gaveUp = false
    const waiting = pending.get(reply.id)
    if (!waiting) return
    clearTimeout(waiting.timer)
    if (reply.result === 'auth_url' && typeof reply.error === 'string') {
      // NIP-46: the same id is answered again once the key opens; no deadline meanwhile.
      waiting.timer = undefined
      waiting.silent = false
      tellSilent()
      locked.add(reply.id)
      onLocked(reply.error)
      return
    }
    pending.delete(reply.id)
    tellSilent()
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

  const arm = (entry: Pending) => {
    entry.timer = setTimeout(() => wentSilent(entry), entry.silent ? retryMs : heard ? stallMs : answerMs)
  }

  /** Starts the deadline of a request that still waits without one. */
  const armIfWaiting = (entry: Pending) => {
    if (pending.get(entry.id) === entry && !locked.has(entry.id) && entry.timer === undefined) arm(entry)
  }

  const send = (entry: Pending) => {
    next += 1
    entry.id = `${entry.method}-${next}`
    pending.set(entry.id, entry)
    transport.send({ id: entry.id, method: entry.method, params: entry.params })
  }

  /** The latest reload that has not had its time yet: a page just loaded is not loaded again under its own check. */
  let settling: object | undefined

  /**
   * Loads the signer's page again and sends every waiting request to it. Each goes under a new id, so a late answer
   * to the old one finds nothing waiting. Those `fresh` names get a new deadline, from the page's load; the others keep
   * theirs, so requests that keep coming cannot put off the failure of the ones before them.
   */
  function reloadPage(reload: () => Promise<void>, fresh: (entry: Pending) => boolean): void {
    const mine = {}
    settling = mine
    heard = false
    gaveUp = false
    const loading = loadedOrLate(reload())
    const again: Pending[] = []
    for (const [id, waiting] of [...pending]) {
      pending.delete(id)
      if (waiting.silent && (fresh(waiting) || waiting.timer === undefined)) {
        clearTimeout(waiting.timer)
        waiting.timer = undefined
        again.push(waiting)
      }
      waiting.moved = true
      send(waiting)
    }
    void loading.then(() => {
      again.forEach(armIfWaiting)
      setTimeout(() => {
        if (settling !== mine) return
        settling = undefined
        // Asked of this page after it loaded, and silent: loaded again for it now, within the deadline it has. A
        // "Try again" pressed while an older request waited on a dead page would fail with the signer back.
        const next = canReload()
        if (next && [...pending.values()].some((entry) => entry.silent && !entry.moved)) reloadPage(next, () => false)
      }, retryMs)
    })
  }

  /** The reload to use now; none when the transport has none, or a request waits on the passkey tap (it would lose it). */
  const canReload = (): (() => Promise<void>) | undefined =>
    transport.reload && locked.size === 0 ? () => (transport.reload as () => Promise<void>)() : undefined

  /**
   * A request met its deadline with no answer at all (PEEKS-26). A laptop waking loads the signer's page before its
   * network is back, and that page then never answers: it is loaded again, once, before the request fails.
   */
  function wentSilent(entry: Pending): void {
    if (pending.get(entry.id) !== entry) return
    if (entry.silent || !transport.reload) {
      pending.delete(entry.id)
      gaveUp = true
      // The next new request waits 5 s again, not 30.
      heard = false
      tellSilent()
      entry.reject(new DeviceSignerNoAnswer())
      return
    }
    entry.silent = true
    silences += 1
    tellSilent()
    const reload = settling ? undefined : canReload()
    if (reload) reloadPage(reload, () => true)
    else arm(entry)
  }

  // The network back, or the tab: a request that has met silence is asked afresh now, not at its next deadline. With
  // none waiting the page stays: only a page that has answered this app tells it unasked that the sign-in ended.
  const stopWaking = onWake(() => {
    const reload = canReload()
    if (!reload || ![...pending.values()].some((entry) => entry.silent)) return
    reloadPage(reload, (entry) => !entry.woken)
    for (const entry of pending.values()) if (entry.silent) entry.woken = true
  })

  function ask(method: string, params: string[] = []): Promise<string> {
    return new Promise<string>((resolve, reject) => {
      // "Try again" after a failure: the page that did not answer then is not asked again.
      const reload = gaveUp && !settling ? canReload() : undefined
      if (reload) reloadPage(reload, () => true)
      const entry: Pending = { resolve, reject, timer: undefined, method, params, id: '', silent: false, moved: false, woken: false }
      send(entry)
      if (ready) void ready.then(() => armIfWaiting(entry))
      else arm(entry)
    })
  }

  async function signEvent(
    unsigned: Omit<UnsignedEvent, 'pubkey'> & { pubkey?: string },
  ): Promise<SignedEvent> {
    const { kind, created_at, tags, content } = unsigned
    const raw = await ask('sign_event', [JSON.stringify({ kind, created_at, tags, content })])
    return JSON.parse(raw) as SignedEvent
  }

  /** Per person the app names: asked once; `begun` is {@link silences} as the check began. */
  const checks = new Map<string, { asked: Promise<void>; begun: number; passed: boolean }>()

  /** The signer's person is `pubkey`, the app's own sign-in: compared once, before the first request made as them (SPEC §4.3). */
  const isPerson = (pubkey: string): Promise<void> => {
    const last = checks.get(pubkey)
    // Requests made together share one check. One made after silence asks its own: the older check is about to fail.
    if (last && (last.passed || last.begun === silences)) return last.asked
    const asked = ask('get_public_key').then((theirs) => {
      if (theirs !== pubkey) throw new DeviceSignerSignedOut()
    })
    const mine = { asked, begun: silences, passed: false }
    checks.set(pubkey, mine)
    asked.then(
      () => (mine.passed = true),
      () => {
        if (checks.get(pubkey) === mine) checks.delete(pubkey)
      },
    )
    return asked
  }

  /**
   * One request each, after the one check. An account switched later is caught by the signer: it opens and seals for
   * its own person only, so the app's own pubkey as the peer is refused once that is someone else.
   */
  const toSelf = async (method: 'nip44_encrypt' | 'nip44_decrypt', text: string, as?: string): Promise<string> => {
    if (!as) return ask(method, [await ask('get_public_key'), text])
    await isPerson(as)
    try {
      return await ask(method, [as, text])
    } catch (error) {
      if (error instanceof DeviceSignerRefused && error.code === 'peer_not_allowed') throw new DeviceSignerSignedOut()
      throw error
    }
  }

  const self: DeviceSigner = {
    connect: async () => void (await ask('connect')),
    getPublicKey: () => ask('get_public_key'),
    signEvent,
    encryptToSelf: (plaintext, as) => toSelf('nip44_encrypt', plaintext, as),
    decryptFromSelf: (ciphertext, as) => toSelf('nip44_decrypt', ciphertext, as),
    asSigner(pubkey) {
      return {
        pubkey,
        // Estiva ID's signer, on the device rather than at the server.
        kind: 'estiva-id',
        async sign(unsigned) {
          await isPerson(pubkey)
          const signed = await signEvent(unsigned)
          if (signed.pubkey !== pubkey) throw new DeviceSignerSignedOut()
          return signed
        },
      }
    },
    close() {
      stop()
      stopWaking()
      for (const [, waiting] of pending) {
        clearTimeout(waiting.timer)
        waiting.reject(new DeviceSignerNoAnswer())
      }
      pending.clear()
      tellSilent()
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
  const queue: DeviceSignerRequest[] = []
  let loaded = false
  let frame: FrameLike

  /** A new frame each time: pointing the old one at its address again would add a step to the app's Back button. */
  function load(): Promise<void> {
    loaded = false
    const mine = host.createFrame()
    frame = mine
    mine.hidden = true
    mine.src = `${origin}/signer`
    return new Promise<void>((resolve) => {
      mine.addEventListener('load', () => {
        if (frame !== mine) return
        loaded = true
        resolve()
        for (const request of queue.splice(0)) mine.contentWindow?.postMessage(request, origin)
      })
      host.appendFrame(mine)
    })
  }
  const ready = load()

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
      queue.length = 0
      frame.remove()
      return load()
    },
    close() {
      stop()
      listeners.clear()
      frame.remove()
    },
  }
}
