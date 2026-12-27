/**
 * The files half of `[`, once for every app (PEE-126): what it offers, in
 * which order, and which rows wear the #.
 *
 * - **Order:** the Folder's files, the ones read recently, relay search's
 *   answers, then every topic you can open. Search comes before the topics
 *   held: its answer has the title a topic was renamed to since.
 * - **Every topic and initiative you can open** is found by its title, whoever
 *   made it (PEE-118): asked for when the list opens, never by a page's load,
 *   and again once what is held is {@link TOPICS_FRESH_MS} old. None is left
 *   once the relay says you are no longer a member.
 * - **The file you are in** is left out until its name is typed: its messages
 *   are listed already (Miky, 3 Oct and 22 Dec, PEE-119).
 * - **A team's topic** is marked `space`, and the app draws its #; an
 *   initiative keeps its own icon (Katerina, 19 Dec).
 *
 * The editor asks synchronously on every keystroke, so the rows are held here.
 * Where they come from stays the app's: each reads and holds them differently.
 *
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/someone-you-remove-loses-access-at-once.md
 */
import type { KnownSpaces } from './knownSpaces.js'
import { rankReferences, type RankedReferences, type ReferenceCandidate, type ReferenceSearch } from './references.js'

/** How old the topics may be when the list opens before they are read again: one may have been archived since. */
export const TOPICS_FRESH_MS = 5 * 60_000

/** Every topic the reader can open, as an app reads and holds them. `R` is the app's own read, compared by identity. */
export interface ReferenceTopics<R extends object> {
  /** What the tab holds and when it was read; `undefined` when it holds none, or the reader may no longer see them. */
  now(): { read: R; at: number } | undefined
  /** Reads them, or reads them again. A read that fails hands its error to `refused`, which drops them if access ended. */
  ask(refused: (error: unknown) => void): void
  /** The rows of a read: its archived topics left out. */
  rows(read: R): Promise<readonly ReferenceCandidate[]>
  /** Told when {@link now} may have changed; returns the unsubscribe. */
  subscribe(listener: () => void): () => void
}

export interface ReferenceFilesOptions<R extends object> {
  /** The app's relay search; the app may use the same one elsewhere (⌘K). */
  search: ReferenceSearch
  topics: ReferenceTopics<R>
  spaces: KnownSpaces
  /** The kinds the app itself writes: {@link rankReferences}' last tie-breaker. */
  ownKinds?: readonly number[]
}

export interface RankedFilesOptions {
  messages?: readonly ReferenceCandidate[]
  /** Only the files this keeps. */
  only?: (candidate: ReferenceCandidate) => boolean
  /** Files never offered, by address. */
  exclude?: readonly string[]
}

export interface ReferenceFiles {
  /** Replaces the Folder's rows or the recently read ones, and tells the open list. */
  hold(tier: 'folder' | 'recent', rows: readonly ReferenceCandidate[]): void
  /** The Folder's rows and the recently read ones, as held. */
  held(): readonly ReferenceCandidate[]
  /** The file you are in, by address; `null` when the page goes. */
  setOpenFile(address: string | null): void
  openFile(): string | null
  /** What `[` offers for what was typed, ranked and capped. */
  ranked(query: string, options?: RankedFilesOptions): RankedReferences
  /** Called while the list is open, which is when the topics are asked for; told when what it offers may have changed. */
  subscribe(listener: () => void): () => void
  /**
   * Drops what was read for one person, when another signs in: search answers,
   * recently read files and topics. The Folder's rows go with its page. Tells
   * nobody, so a list may call it while it draws.
   */
  reset(): void
}

const accessEnded = (error: unknown) => /membership[_ ]required/i.test(error instanceof Error ? error.message : String(error))

export function referenceFiles<R extends object>({ search, topics, spaces, ownKinds }: ReferenceFilesOptions<R>): ReferenceFiles {
  const tiers: Record<'folder' | 'recent', readonly ReferenceCandidate[]> = { folder: [], recent: [] }
  let topicRows: readonly ReferenceCandidate[] = []
  /** The read `topicRows` are from, or are being built from. */
  let builtFrom: R | undefined
  /** The read held when the relay said the reader is no longer a member: never offered again. */
  let ended: R | undefined
  let open: string | null = null
  const listeners = new Set<() => void>()
  const notify = () => {
    for (const listener of listeners) listener()
  }

  const topicsNow = () => {
    const held = topics.now()
    return held && held.read !== ended ? held : undefined
  }

  /** Builds the topics' rows, once per read. */
  const offerTopics = () => {
    const read = topicsNow()?.read
    if (read ? read === builtFrom : !topicRows.length && !builtFrom) return
    builtFrom = read
    if (!read) {
      topicRows = []
      notify()
      return
    }
    topics
      .rows(read)
      .then((rows) => {
        if (builtFrom !== read) return
        topicRows = rows
        notify()
      })
      .catch(() => {
        // Built again the next time the list opens.
        if (builtFrom === read) builtFrom = undefined
      })
  }

  const askForTopics = () => {
    const held = topicsNow()
    if (held && Date.now() - held.at < TOPICS_FRESH_MS) return
    topics.ask((error) => {
      if (!accessEnded(error)) return
      ended = topics.now()?.read
      offerTopics()
    })
  }

  return {
    hold(tier, rows) {
      tiers[tier] = rows
      notify()
    },
    held: () => [...tiers.folder, ...tiers.recent],
    setOpenFile(address) {
      open = address
    },
    openFile: () => open,
    ranked(query, { messages = [], only, exclude = [] } = {}) {
      // Asked on every draw: access may have ended while the list was closed, when nothing here is told.
      const files = [...tiers.folder, ...tiers.recent, ...search.hits(query), ...(topicsNow() ? topicRows : [])]
      const ranked = rankReferences({
        messages,
        files: only ? files.filter(only) : files,
        query,
        ownKinds,
        exclude: open && !query.trim() ? [...exclude, open] : exclude,
      })
      return { ...ranked, files: ranked.files.map((file) => (spaces.has(file.id) ? { ...file, space: true } : file)) }
    },
    subscribe(listener) {
      listeners.add(listener)
      const stops = [search.subscribe(listener), spaces.subscribe(listener), topics.subscribe(offerTopics)]
      askForTopics()
      offerTopics()
      return () => {
        listeners.delete(listener)
        for (const stop of stops) stop()
      }
    },
    reset() {
      search.reset()
      tiers.recent = []
      topicRows = []
      builtFrom = undefined
    },
  }
}
