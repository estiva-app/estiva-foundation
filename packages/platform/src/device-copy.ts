/**
 * The code around an app's copy on the device: one version for Peek, Ship and Leaf (Leaf opens instantly, e52a0229).
 *
 * {@link createEventSnapshot} is the copy itself. This is what each app had written around it: whose copy the device
 * holds, a wipe before somebody else's is read and at sign-out (in this tab and the others), the copy read while the
 * page boots, every relay answer kept when the tab is idle, a screen answered from the copy alone, and the texts held
 * from the last open. Moved from Ship's `src/nostr/deviceCopy.ts` (SPD-4–6), shaped so Peek's twin
 * (`src/nostr/deviceCopy.ts`) and Leaf can take it as it is: the database, the owner key, the version, what else goes
 * with the copy and the marks a speed kit reads are each app's own.
 *
 * Each app keeps its own copy, under its own database and owner key, until the shared copy for all three apps exists.
 *
 * It lasts exactly as long as the app's sign-in: {@link DeviceCopy.clear} at sign-out, every tab following through
 * {@link DeviceCopy.followWipeElsewhere}; a different person signing in wipes the last one's before theirs is read.
 *
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/ship-shows-a-reopened-screen-as-it-was-last-seen-while-the-sign-in-can-still-be-used.md
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/the-copy-on-the-device-is-the-persons-shared-by-every-estiva-app.md
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/leaf-keeps-its-own-copy-as-ship-does-and-a-document-shown-from-it-can-be-typed-in-at-once.md
 */
import type { SignedEvent } from '@estiva-app/protocol'
import type { CaughtUpAt, CaughtUpStorage } from './caught-up-at.js'
import { answerFromCopy, byRelayOrder } from './copy-catch-up.js'
import {
  askClock,
  createEventSnapshot,
  type CopyHad,
  snapshotRecordFromRows,
  snapshotScope,
  type EventSnapshot,
  type HeardAt,
  type SnapshotStorage,
  type StoredSnapshotBlock,
  type StoredSnapshotMeta,
} from './event-snapshot.js'

/** Kept as the owner while a sign-out's clear may not have finished: the next copy opened wipes first. */
export const DEVICE_COPY_SIGNED_OUT = 'signed-out'

/** Kept as the owner while a different person's sign-in clears the last copy: other tabs ignore it, the next copy opened wipes. */
export const DEVICE_COPY_CLEARING = 'clearing'

/** A file's change (SPEC §6.2). */
const KIND_CHANGE = 1851

/** How long a read from the copy waits for it to load: the relay's read runs beside it and wins if it lands first. */
export const DEVICE_COPY_READY_WAIT_MS = 3_000

/** What a page's own script read from the copy's storage before the app's code loaded: the rows as they are kept. */
export interface DeviceCopyPageRead {
  scope: string
  read: Promise<{ signOuts?: { epoch: number }; meta?: StoredSnapshotMeta; blocks?: StoredSnapshotBlock[] }>
}

/** A step of the copy's life, for an app's speed kit (`performance.mark`). */
export type DeviceCopyStep = 'open' | 'loaded' | 'early-read'

export interface DeviceCopyTimers {
  setTimeout(run: () => void, ms: number): unknown
}

export interface DeviceCopyOptions {
  /** The storage the copy lives in, asked on first use: IndexedDB under the app's own database, or memory without it. */
  storage(): SnapshotStorage
  /** Where the owner is kept (`localStorage`); `null` without one, and the copy is then this page's alone. */
  ownerStorage(): CaughtUpStorage | null
  /** The key the owner is kept under: `<app>-device-copy-owner`. Another tab writing it is how a sign-out reaches every tab. */
  ownerKey: string
  /** Bump when what the app folds from the copy changes meaning: a copy written under another is dropped unread. */
  version: number
  /** When each question last had a whole answer: saved with the copy, and wiped with it. */
  caughtUpAt: CaughtUpAt
  /**
   * What else names the person and goes with the copy: on another person's sign-in (`signOut: false`) and at sign-out.
   * Ship's remembered screens and their pictures; Peek's rail, recents and topic order.
   */
  forget?(why: { signOut: boolean }): void
  /**
   * Whether a read of a file's text (a list read with `text`, SPEC §6.13) is answered by its last answer, as a list
   * read is. Ship draws a project or an issue opened from the copy read-only until the relay answers, so its last
   * answer is what it draws; an app that writes on the text it opens leaves this off.
   */
  answersOpens?: boolean
  /** What the page's own script read before the app loaded, if it did, and how to drop it from the page. */
  pageRead?(): DeviceCopyPageRead | undefined
  dropPageRead?(): void
  /** Each step of the copy's life, for a speed kit. */
  mark?(step: DeviceCopyStep): void
  /** Runs `run` when the tab is idle: `requestIdleCallback` by default. Answers are kept there, never in front of a click. */
  whenIdle?(run: () => void): void
  /** Note what each page load asks for, for {@link DeviceCopy.heldAtOpen}. Off by default. */
  noteHeldAtOpen?: boolean
  /** A clock for the idle slot's length: `performance.now` by default. */
  now?(): number
  timers?: DeviceCopyTimers
  /** How long a read waits for the stored copy: {@link DEVICE_COPY_READY_WAIT_MS}. */
  readyWaitMs?: number
}

export interface DeviceCopy {
  /**
   * Keep a copy for this person on this relay, from now on. Another person's copy on this device (they signed out
   * somewhere else, or their sign-in ran out) is removed before this one is read.
   */
  open(relayUrl: string, pubkey: string): void
  /**
   * Start reading the stored copy at once, before sign-in has settled: the person this device last kept a copy for is
   * very likely the one opening the app again. Used only when the copy then opened is theirs; never anyone else's.
   */
  readEarly(): void
  /** Whose copy this device holds, as kept: a scope, {@link DEVICE_COPY_SIGNED_OUT}, {@link DEVICE_COPY_CLEARING} or `null`. */
  ownerOnDevice(): string | null
  /** The scope of the copy this page keeps, while it keeps one: `undefined` before {@link open}, or once a wipe began. */
  keepingFor(): string | undefined
  /** Whether a wipe began on this page: from then on it keeps nothing, whatever answers still arrive. */
  leaving(): boolean
  /** Whether this page load is a reopen whose copy can catch lists up: read and not empty, and no sign-out under way. */
  wasKept(): boolean
  /**
   * For the page-open timing's kind of open: whether the copy held anything when this page load read it, `undefined`
   * when that is not known (not read yet, no copy open, a sign-out under way), so an open is never called one with
   * nothing kept on a guess.
   */
  keptAtOpen(): boolean | undefined
  /** For the page-open timing, with `noteHeldAtOpen`: {@link EventSnapshot.heldAtOpen}, `undefined` when not known. */
  heldAtOpen(): { had?: CopyHad; letGo: boolean } | undefined
  /** The page asks these now ({@link ListReadRelay.onAsked}): they count in {@link heldAtOpen} before their answer. */
  noteAsked(filters: Record<string, unknown>[]): void
  /**
   * The copy, once read, for a reopen's catch-up: `null` on an open that found it empty (a first open, or the first
   * after a sign-out), for a copy not this person's, and for one not read within the wait. With `firstOpen`, the open
   * that first fills the copy catches up from it too: a screen gone back to within one visit (Peek's teams, THE-19).
   */
  toCatchUp(relayUrl: string, pubkey: string, options?: { firstOpen?: boolean }): Promise<EventSnapshot | null>
  /** Whether this is still the copy open: a sign-out or another person's copy since, and nothing read for it is kept. */
  isOpen(snapshot: EventSnapshot): boolean
  /** What the copy holds for these filters, or `null` when it has never seen the relay answer them, or nobody is signed in. */
  read(filters: Record<string, unknown>[]): Promise<SignedEvent[] | null>
  /**
   * Keep the relay's answer to one request: what it sent, and what it no longer has. When the tab is idle. Called as
   * the answer arrives, with when it was asked ({@link askClock}): one asked before another may arrive after it.
   */
  keep(filters: Record<string, unknown>[], events: SignedEvent[], askedAt?: number): void
  /** A list read paged to its end: the copy then answers it whole. Kept after the pages it is made of. */
  keepWholeList(filter: Record<string, unknown>, events: SignedEvent[], askedAt?: number): void
  /** The person's own plaintext of a ciphertext the copy holds: a ciphertext always decrypts to the same text. */
  plaintextOf(ciphertext: string): string | undefined
  keepPlaintext(ciphertext: string, plaintext: string): void
  /** The sign-in ended: every copy on this device goes. Never throws; waits at most `ms`. */
  clear(ms?: number): Promise<void>
  /** Opened with nobody signed in after a sign-out whose clear may not have finished: the storage is cleared again. */
  wipeIfSignedOut(): void
  /**
   * Another tab wiped the copy (its `storage` event): this tab stops keeping anything and clears again, since a save
   * it had in flight could otherwise land after the other tab's clear and refill the copy.
   */
  followWipeElsewhere(event: { key: string | null; newValue: string | null }): void
  /** Tests: forget the open copy and use this storage, as a reload would. */
  resetForTest(next?: SnapshotStorage): void
}

/** The page's rows as the storage's own `load` answers them. No copy there throws, so the storage's own load is asked. */
function storedFrom(raw: Awaited<DeviceCopyPageRead['read']>): Awaited<ReturnType<SnapshotStorage['load']>> {
  if (!raw.meta || !raw.blocks) throw new Error('no copy in blocks')
  return { epoch: raw.signOuts?.epoch ?? 0, record: snapshotRecordFromRows(raw.meta, raw.blocks) }
}

export function createDeviceCopy(options: DeviceCopyOptions): DeviceCopy {
  const { ownerKey, version, caughtUpAt } = options
  const answersOpens = options.answersOpens ?? false
  const readyWaitMs = options.readyWaitMs ?? DEVICE_COPY_READY_WAIT_MS
  const host = globalThis as unknown as {
    setTimeout(run: () => void, ms: number): unknown
    requestIdleCallback?: (run: () => void, options?: { timeout: number }) => unknown
    performance?: { now(): number }
  }
  const timers = options.timers ?? { setTimeout: (run, ms) => host.setTimeout(run, ms) }
  const now = options.now ?? (() => host.performance?.now() ?? Date.now())
  const whenIdle =
    options.whenIdle ??
    ((run: () => void) => {
      if (typeof host.requestIdleCallback === 'function') host.requestIdleCallback(run, { timeout: 2_000 })
      else timers.setTimeout(run, 50)
    })

  let storage: SnapshotStorage | undefined
  const deviceStorage = () => (storage ??= options.storage())

  /** The person this page keeps a copy for: set once, when the page is signed in. */
  let current: { scope: string; snapshot: EventSnapshot } | undefined
  /** Set by a wipe: from then on this page keeps nothing, whatever answers still arrive. */
  let leaving = false
  /** Whether the copy held anything when this page load read it. `undefined` until read, and with no copy open. */
  let keptBeforeOpen: boolean | undefined
  /** The stored copy of the person this device last kept one for, read while the page is still booting. */
  let early: { scope: string; read: ReturnType<SnapshotStorage['load']> } | undefined

  function ownerOnDevice(): string | null {
    try {
      return options.ownerStorage()?.getItem(ownerKey) ?? null
    } catch {
      return null
    }
  }

  function rememberOwner(scope: string): void {
    try {
      options.ownerStorage()?.setItem(ownerKey, scope)
    } catch {
      // Without storage the copy is this page's alone anyway.
    }
  }

  /** Let go of what the page read early: taken up by the copy opened, turned down, or wiped. Never left on the page. */
  function forgetEarly(): void {
    early = undefined
    options.dropPageRead?.()
  }

  function settled<T>(promise: Promise<T>, ms: number): Promise<T | undefined> {
    return Promise.race([promise, new Promise<undefined>((resolve) => timers.setTimeout(() => resolve(undefined), ms))])
  }

  const heardSince = (askedAt: number | undefined): HeardAt => {
    const arrived = askClock()
    return { asked: askedAt ?? arrived, arrived }
  }

  /** Relay answers waiting to be kept: taken in when the tab is idle, never in front of a click. */
  const toKeep: { snapshot: EventSnapshot; filters: Record<string, unknown>[]; events: SignedEvent[]; noted: number; heard: HeardAt }[] = []
  /** Whole lists waiting to be kept, each after the pages it is made of. */
  const toKeepWhole: { snapshot: EventSnapshot; filter: Record<string, unknown>; events: SignedEvent[]; heard: HeardAt }[] = []
  let keeping = false

  function keepWhenIdle(): void {
    if (keeping) return
    keeping = true
    whenIdle(() => {
      keeping = false
      const started = now()
      // About one frame's work per idle slot, in the order the answers came.
      while (toKeep.length && now() - started < 12) {
        const { snapshot, filters, events, heard } = toKeep.shift()!
        if (snapshot === current?.snapshot && !leaving) snapshot.absorb(filters, events, heard)
      }
      while (!toKeep.length && toKeepWhole.length && now() - started < 12) {
        const { snapshot, filter, events, heard } = toKeepWhole.shift()!
        if (snapshot === current?.snapshot && !leaving) snapshot.keepWholeList(filter, events, heard)
      }
      if (toKeep.length || toKeepWhole.length) keepWhenIdle()
    })
  }
  // A caught-up time noted while nothing waits to be taken in is held by the copy already.
  caughtUpAt.copyIdleIs(() => toKeep.length === 0)

  /**
   * Every change the copy holds of the files `opened` answers. One saved since comes back in another question's answer
   * (its team's re-read, a live change), so the last answer alone is the file as it was before the save: Ship drew a
   * description just written blank on a reopen, or its old words, until the relay answered (LFB-38). The reader takes
   * each field's newest, so an older change adds nothing.
   */
  function changesHeld(snapshot: EventSnapshot, opened: readonly SignedEvent[]): SignedEvent[] {
    const files = opened.flatMap((event) => {
      const d = event.kind === KIND_CHANGE ? undefined : event.tags.find((tag) => tag[0] === 'd')?.[1]
      return d ? [`${event.kind}:${event.pubkey}:${d}`] : []
    })
    return files.length ? (snapshot.held({ kinds: [KIND_CHANGE], '#a': files }) ?? []) : []
  }

  /**
   * `answerFromCopy`, and, when the app asks for it, a read of a file's text answered by its last answer as a list
   * read is, with every change the copy has taken in since ({@link changesHeld}). The copy itself never answers one:
   * an app may write on the text it opens.
   */
  function answerWithOpens(snapshot: EventSnapshot, filters: Record<string, unknown>[]): SignedEvent[] | null {
    const opens = answersOpens ? filters.filter((filter) => filter.fields !== undefined && filter.text === true) : []
    if (!opens.length) return answerFromCopy(snapshot, filters)
    const rest = filters.filter((filter) => !opens.includes(filter))
    const answered = rest.length ? answerFromCopy(snapshot, rest) : []
    if (!answered) return null
    const events = new Map(answered.map((event) => [event.id, event]))
    for (const open of opens) {
      const held = snapshot.held(open)
      if (!held) return null
      for (const event of [...held, ...changesHeld(snapshot, held)]) events.set(event.id, event)
    }
    return [...events.values()].sort(byRelayOrder)
  }

  async function clear(ms = 1_000): Promise<void> {
    leaving = true
    current?.snapshot.discard()
    current = undefined
    keptBeforeOpen = undefined
    toKeep.length = 0
    toKeepWhole.length = 0
    caughtUpAt.clear({ signOut: true })
    // What the page read early goes with it: never kept in the page past the wipe of the copy it came from.
    forgetEarly()
    // If the clear below does not finish before the page leaves, the next copy opened wipes first.
    rememberOwner(DEVICE_COPY_SIGNED_OUT)
    options.forget?.({ signOut: true })
    await settled(
      deviceStorage()
        .clear()
        .catch(() => undefined),
      ms,
    )
  }

  return {
    open(relayUrl, pubkey) {
      if (leaving) return
      const scope = snapshotScope(relayUrl, pubkey)
      if (current?.scope === scope) return
      current?.snapshot.discard()
      const base = deviceStorage()
      /*
        The new owner is written only once the clear has landed: a clear that fails, or a page closed before it commits,
        leaves CLEARING as the owner, so the next copy opened wipes again. An owner this device does not know (none, or
        storage cleared by hand) is wiped too.
      */
      let wiped: Promise<unknown> = Promise.resolve()
      if (ownerOnDevice() === scope) rememberOwner(scope)
      else {
        rememberOwner(DEVICE_COPY_CLEARING)
        options.forget?.({ signOut: false })
        // When another person's questions last had an answer says which teams and people they follow.
        caughtUpAt.clear()
        wiped = base.clear().then(
          () => current?.scope === scope && !leaving && rememberOwner(scope),
          () => undefined,
        )
      }
      // Read early for this same owner, nothing wiped since: that read is this load.
      const before = early?.scope === scope && ownerOnDevice() === scope ? early.read : undefined
      forgetEarly()
      const held: SnapshotStorage = {
        load: (s) => (before && s === scope ? before : wiped.then(() => base.load(s))),
        /*
          A save holds every answer noted before the first one still waiting to be kept: only then is "this question had
          a whole answer at" true of the copy on the device, so a reopen can ask it only what is newer.
        */
        save: (s, change) => {
          const upTo = toKeep.length ? toKeep[0].noted - 1 : caughtUpAt.caughtUpNoted()
          return base.save(s, change).then(() => caughtUpAt.caughtUpSaved(upTo))
        },
        clear: () => base.clear(),
      }
      const snapshot = createEventSnapshot({ storage: held, scope, version, noteHeldAtOpen: options.noteHeldAtOpen })
      current = { scope, snapshot }
      keptBeforeOpen = undefined
      options.mark?.('open')
      void snapshot.ready.then(() => {
        options.mark?.('loaded')
        if (current?.snapshot === snapshot) keptBeforeOpen = snapshot.size() > 0
      })
    },

    readEarly() {
      const owner = ownerOnDevice()
      if (!owner || owner === DEVICE_COPY_CLEARING || owner === DEVICE_COPY_SIGNED_OUT || early) return
      const page = options.pageRead?.()
      const read = page?.scope === owner ? page.read.then(storedFrom).catch(() => deviceStorage().load(owner)) : deviceStorage().load(owner)
      read.then(
        () => options.mark?.('early-read'),
        () => undefined,
      )
      // Held here only, where `open` and a wipe let go of it; never left on the page.
      options.dropPageRead?.()
      early = { scope: owner, read }
    },

    ownerOnDevice,
    keepingFor: () => (leaving ? undefined : current?.scope),
    leaving: () => leaving,
    wasKept: () => keptBeforeOpen === true && !leaving,
    keptAtOpen: () => (leaving ? undefined : keptBeforeOpen),
    heldAtOpen: () => (leaving ? undefined : current?.snapshot.heldAtOpen()),
    noteAsked(filters) {
      if (!leaving) current?.snapshot.noteAsked(filters)
    },

    async toCatchUp(relayUrl, pubkey, { firstOpen = false } = {}) {
      const snapshot = current?.snapshot
      if (!snapshot || leaving || current?.scope !== snapshotScope(relayUrl, pubkey)) return null
      await settled(snapshot.ready, readyWaitMs)
      // Not read yet (`undefined`) is no copy to catch up from, on any open.
      const usable = firstOpen ? keptBeforeOpen !== undefined : keptBeforeOpen
      return current?.snapshot === snapshot && !leaving && usable ? snapshot : null
    },

    isOpen: (snapshot) => !leaving && current?.snapshot === snapshot,

    async read(filters) {
      const snapshot = current?.snapshot
      if (!snapshot || leaving) return null
      snapshot.noteAsked(filters)
      await settled(snapshot.ready, readyWaitMs)
      return current?.snapshot === snapshot && !leaving ? answerWithOpens(snapshot, filters) : null
    },

    keep(filters, events, askedAt) {
      if (!current || leaving) return
      current.snapshot.noteAsked(filters)
      toKeep.push({ snapshot: current.snapshot, filters, events, noted: caughtUpAt.caughtUpNoted(), heard: heardSince(askedAt) })
      keepWhenIdle()
    },

    keepWholeList(filter, events, askedAt) {
      const snapshot = current?.snapshot
      if (!snapshot || leaving) return
      // Its pages were asked with a `limit`, which no copy holds: the list itself is what the page asked.
      const { limit: _limit, until: _until, ...whole } = filter
      snapshot.noteAsked([whole])
      toKeepWhole.push({ snapshot, filter, events, heard: heardSince(askedAt) })
      keepWhenIdle()
    },

    plaintextOf: (ciphertext) => (leaving ? undefined : current?.snapshot.plaintextOf(ciphertext)),
    keepPlaintext(ciphertext, plaintext) {
      if (!leaving) current?.snapshot.keepPlaintext(ciphertext, plaintext)
    },

    clear,

    wipeIfSignedOut() {
      if (ownerOnDevice() === DEVICE_COPY_SIGNED_OUT) void deviceStorage().clear().catch(() => undefined)
    },

    followWipeElsewhere(event) {
      if (event.key !== ownerKey || event.newValue !== DEVICE_COPY_SIGNED_OUT || leaving) return
      void clear()
    },

    resetForTest(next) {
      current?.snapshot.close()
      current = undefined
      keptBeforeOpen = undefined
      toKeep.length = 0
      toKeepWhole.length = 0
      early = undefined
      leaving = false
      storage = next
      // A reload: the times noted stay on the device, and a sign-out before it no longer stops noting.
      caughtUpAt.reload()
    },
  }
}
