/**
 * # An open app follows the workspace's apps (SPEC §2.1, §7; ANE-4)
 *
 * An app reads the manifests of the apps the workspace added and holds them, because every card, link and picker asks
 * for them. {@link followManifests} says when what it holds stopped being true: an app published a new manifest or took
 * its own back, or an admin added or removed one.
 *
 * It listens, so an idle page asks nothing. What it hears is only a reason to read again: which manifests count is
 * decided by that read ({@link askManifests}), never by the event. While the relay does not keep its request open, it
 * reads again every five minutes instead, which is as old as the SPEC lets a held list be.
 *
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/an-app-counts-only-once-the-workspace-adds-it.md
 */
import type { SignedEvent } from '@estiva-app/protocol'
import { addedAppsOf, askManifests, HANDLER_SWEEP_LIMIT, holdManifests, type ProjectionCache, type QueryFn } from './projection.js'

const KIND_MANIFEST = 31990
const KIND_LIST = 13534
const KIND_DELETION = 5

/** How old what an app holds may get while the relay does not say when it changes (SPEC §2.1). */
export const MANIFESTS_MAX_AGE_MS = 5 * 60_000
/** A relay takes an event dated up to 15 minutes off its own clock, and `since` leaves out by that date. */
const CLOCK_WINDOW_S = 960
/** Changes that come together, an app added and its manifest published, are one read. */
const SETTLE_MS = 500
/** Every open tab hears a change at once: each waits up to this much longer, so they do not all ask together. */
const SPREAD_MS = 2000
const RETRY_MS = 5000
/** The longest a failed read, or a request the relay ended, waits: a removed app is to be gone within five minutes. */
const RETRY_MAX_MS = 60_000

export interface FollowManifestsOptions {
  /** Keep a request open on the app's one connection: `LiveRelay.subscribe`. */
  subscribe: (
    filters: Record<string, unknown>[],
    onEvent: (event: SignedEvent) => void,
    options: { onEose: () => void; onClosed: (reason: string) => void },
  ) => { close(): void }
  /** Whether that connection is up now. A request it dropped is sent again when it is back, and hears what it missed. */
  connected: () => boolean
  /** A read as the viewer. Throws when the relay could not be asked. */
  query: QueryFn
  /** Every cache the app's resolves use: emptied when the manifests change, and handed the new ones, so nothing asks for them again. */
  caches: readonly ProjectionCache[]
  /**
   * The manifests that count now, newest first, whenever they differ from the last ones: empty when no app is left. The
   * caches hold them already. Draw from them what is on screen, and hand them to `linkReader`'s `askAgain`.
   */
  changed: (manifests: readonly SignedEvent[]) => void
  /** @internal Tests only. */
  timing?: { settleMs?: number; spreadMs?: number; retryMs?: number; maxAgeMs?: number }
}

export interface ManifestFollower {
  /**
   * The app read the manifests itself (`readAllManifests`): its first read is what a change is told from, so hand over
   * every one. One that differs from the last is a change like any other. An empty read says nothing, as it may hold no list.
   */
  heard(manifests: readonly SignedEvent[]): void
  /** Read them now, whatever is known, and say so if they changed. Never rejects: a read that failed is tried again. */
  check(): Promise<void>
  stop(): void
}

// The runtime's, in every app and in node; this package compiles without the DOM or node types.
declare const setTimeout: (run: () => void, ms: number) => unknown
declare const clearTimeout: (timer: unknown) => void
declare const setInterval: (run: () => void, ms: number) => unknown
declare const clearInterval: (timer: unknown) => void

const sameKeys = (a: ReadonlySet<string>, b: ReadonlySet<string>) => a.size === b.size && [...a].every((key) => b.has(key))

/** Follow the manifests of the apps the workspace added, for as long as the app is open. One per tab. */
export function followManifests(options: FollowManifestsOptions): ManifestFollower {
  const { settleMs = SETTLE_MS, spreadMs = SPREAD_MS, retryMs = RETRY_MS, maxAgeMs = MANIFESTS_MAX_AGE_MS } = options.timing ?? {}
  /** The manifests the app draws from, by id; null until it has read any. */
  let held: Map<string, SignedEvent> | null = null
  /** The keys the list held as `app` when it was last read here. */
  let apps: Set<string> | null = null
  /** Events read after already: a request sent again brings them again. */
  const done = new Set<string>()
  const due = new Set<string>()
  let open = false
  let stopped = false
  let failures = 0
  let waiting: unknown
  let reading: Promise<void> | null = null
  let again = false
  /** Heard while a read is out: judged once it lands, as what is held and listed now may be behind them. */
  let meanwhile: SignedEvent[] = []
  /** The app read something else than what is held here, so the next answer is handed on whatever it is. */
  let unsure = false

  const take = (manifests: readonly SignedEvent[]) => {
    const next = new Map(manifests.map((manifest) => [manifest.id, manifest]))
    const first = held === null
    if (!first && !unsure && sameKeys(new Set(held!.keys()), new Set(next.keys()))) return
    unsure = false
    held = next
    if (first) return
    options.changed(manifests)
  }

  const read = async () => {
    const answering = [...due]
    const { manifests, listed, answered } = await askManifests([{ kinds: [KIND_MANIFEST], limit: HANDLER_SWEEP_LIMIT }], options.query)
    if (stopped) return
    // Without the list nothing is known of any app: what is shown stays, and it is asked again.
    if (!listed) throw new Error('The relay answered without the list of the workspace’s apps.')
    const differ = unsure || held === null || !sameKeys(new Set(held.keys()), new Set(manifests.map((manifest) => manifest.id)))
    if (differ) for (const cache of options.caches) holdManifests(cache, manifests, answered)
    apps = addedAppsOf(answered)
    for (const id of answering) {
      due.delete(id)
      done.add(id)
    }
    failures = 0
    // Nothing was drawn from before the first read, so an app that has read none is told as well: it may be drawing without.
    if (held === null) {
      held = new Map()
      if (manifests.length === 0) return
    }
    take(manifests)
  }

  const check = (): Promise<void> => {
    if (reading) {
      // The read that is out may have asked before the change.
      again = true
      return reading
    }
    clearTimeout(waiting)
    waiting = undefined
    reading = read()
      .catch(() => {
        failures += 1
        soon(Math.min(retryMs * 2 ** (failures - 1), RETRY_MAX_MS))
      })
      .finally(() => {
        reading = null
        const events = meanwhile
        meanwhile = []
        for (const event of events) hear(event)
        if (!again || stopped) return
        again = false
        soon(settleMs)
      })
    return reading
  }

  const soon = (ms: number) => {
    if (stopped || waiting !== undefined) return
    waiting = setTimeout(() => {
      waiting = undefined
      void check()
    }, ms)
  }

  const hear = (event: SignedEvent) => {
    if (stopped || done.has(event.id) || due.has(event.id)) return
    if (reading) return void meanwhile.push(event)
    // Any member may publish a manifest; one by a key the list does not hold counts for nothing, and adding the key is heard as the list.
    if (event.kind === KIND_MANIFEST && (held?.has(event.id) || (apps && !apps.has(event.pubkey)))) return
    if (event.kind === KIND_LIST) {
      const now = addedAppsOf([event])
      // The list is everyone's: it changes when a person joins too.
      if (apps && now && sameKeys(apps, now)) return
    }
    if (event.kind === KIND_DELETION) {
      const taken = new Set(event.tags.filter((tag) => tag[0] === 'a' || tag[0] === 'e').map((tag) => tag[1]))
      const ours = [...(held?.values() ?? [])].some(
        (manifest) => taken.has(manifest.id) || taken.has(`${KIND_MANIFEST}:${manifest.pubkey}:${manifest.tags.find((tag) => tag[0] === 'd')?.[1] ?? ''}`),
      )
      if (held && !ours) return
    }
    due.add(event.id)
    soon(settleMs + Math.random() * spreadMs)
  }

  const since = Math.floor(Date.now() / 1000) - CLOCK_WINDOW_S
  let sub: { close(): void } | null = null
  let reopening: unknown
  let refusals = 0
  const listen = () => {
    if (stopped) return
    // A connection keeps a request the relay ended, and sends it again when it reconnects.
    sub?.close()
    sub = options.subscribe(
      [
        { kinds: [KIND_MANIFEST, KIND_LIST], since },
        { kinds: [KIND_DELETION], '#k': [String(KIND_MANIFEST)], since },
      ],
      hear,
      {
        onEose: () => {
          open = true
          refusals = 0
        },
        onClosed: () => {
          // The relay ended this one request; the connection itself still reads as up.
          open = false
          refusals += 1
          clearTimeout(reopening)
          reopening = setTimeout(listen, Math.min(retryMs * 2 ** (refusals - 1), RETRY_MAX_MS))
        },
      },
    )
  }
  listen()
  const aging = setInterval(() => {
    if (!open || !options.connected()) void check()
  }, maxAgeMs)

  return {
    heard(manifests) {
      if (stopped || manifests.length === 0) return
      if (held === null) return take(manifests)
      if (sameKeys(new Set(held.keys()), new Set(manifests.map((manifest) => manifest.id)))) return
      // Newer than what is held here, or a read that was asked before it: only the relay can say.
      unsure = true
      void check()
    },
    check,
    stop() {
      stopped = true
      sub?.close()
      clearTimeout(waiting)
      clearTimeout(reopening)
      clearInterval(aging)
    },
  }
}
