/**
 * What `[` offers, and in what order — CON-26's ranking (Miky, 2026-10-02),
 * in one place for every app (PEE-21).
 *
 * Two capped sections, Files above Messages ({@link referenceSectionsOf};
 * Katerina, 2026-10-30, widget review item 19 — Messages led until then, and
 * typing a file's word picked a message):
 *
 * - **Files:** this Folder first, then files you read recently (your §11 read
 *   markers), then everything else, which you reach only by typing (relay
 *   search).
 * - **Messages:** this thread or file first, then the parent file's. A message
 *   is found by its own words ({@link messageWords}), never by a link's raw
 *   text: a row built by {@link messageCandidate} carries them.
 *
 * With nothing typed the tiers set the order. Once you type, a better title
 * match beats a higher tier; an open issue goes before a done or cancelled
 * one on an equal match (Miky, 2026-10-03); the app's own kinds only break the
 * ties that are left.
 *
 * The menu that draws the result is an editor's (`@estiva-app/ui/editor`'s
 * `ReferenceTrigger`); this is the half a client that does not use React can
 * take too. Where the candidates come from — a Folder's files, the read
 * markers, a relay search — is the app's: each app holds them differently.
 */
import { addrToNaddr } from '@estiva-app/protocol'
import { messageReference } from './compose.js'
import { messageWords, openingWords, type OpeningWordsOptions } from './openingWords.js'

/** What a reference names, as the row's type word says it (label objects by type, not app). */
export type ReferenceType = 'message' | 'issue' | 'project' | 'topic' | 'document' | 'highlight'

/** Something `[` can offer. */
export interface ReferenceCandidate {
  /** The event id of a message, the `kind:pubkey:d` address of a file. Unique across the list. */
  id: string
  /** `nostr:…`, exactly as the body will carry it: {@link fileReference} or `messageReference`. */
  uri: string
  type: ReferenceType
  kind: number
  /**
   * A named file's type (`30852`'s `k`, e.g. `osnova.artifact`), so a row draws its own icon where the kind number
   * cannot tell an Artifact from a signal (SPEC §6.1). Absent on every other kind.
   */
  namedType?: string
  /** A file's current title; a message's author. */
  title: string
  /** An issue's project title, a message's opening words; `''` when there is none. */
  caption: string
  /**
   * A file's summary (SPEC §6.12), plain text on one line: the row's second
   * line, with `caption` moving up beside the title. Absent when the file has
   * none, and on a message. For a file the relay found only by its text, the
   * words around the match instead.
   */
  summary?: string
  /**
   * The fields a relay's search found the typed words in, best first (SPEC
   * §6.13 `matches`): a file found by its summary, key or text is offered
   * though its title does not hold them, after every title match.
   */
  matched?: readonly string[]
  /**
   * Matched beside `title`: a message's own words ({@link messageWords}), an
   * issue's ref (`CON-33`). A message without it is matched on `caption`.
   */
  search?: string
  /** 0 is closest: {@link MESSAGE_TIER} or {@link FILE_TIER}. */
  tier: number
  /** A done or cancelled issue: offered, after an open one on an equal match. */
  closed?: boolean
  /**
   * An archived file, or an issue in an archived project: offered at the lowest
   * priority — after every row that is not, on an equal match (Miky, 2026-10-03).
   */
  archived?: boolean
  /** A team marks this topic as its own: the app draws its row with a #. Set by `referenceFiles`, never by a source of rows. */
  space?: boolean
  /** When it was written or last read, in seconds — newer first within a tier. */
  at?: number
}

/** Where a message sits relative to the box you are writing in. */
export const MESSAGE_TIER = { here: 0, parent: 1 } as const

/** Where a file sits relative to you. `search` only ever comes from typing. */
export const FILE_TIER = { folder: 0, recent: 1, search: 2 } as const

/** How many rows each section shows (Miky, 2026-10-03): the box stays at the old list's height. */
export const REFERENCE_CAPS = { messages: 4, files: 6 } as const

export interface RankedReferences {
  messages: ReferenceCandidate[]
  files: ReferenceCandidate[]
}

/** One of `[`'s sections, by name: the app gives it its heading. */
export interface RankedSection {
  name: 'files' | 'messages'
  items: ReferenceCandidate[]
}

/**
 * {@link rankReferences}' sections in the order `[` draws them: Files, then
 * Messages (Katerina, 2026-10-30), in every app. An empty one is kept: the
 * menu draws no heading for it.
 */
export function referenceSectionsOf(ranked: RankedReferences): RankedSection[] {
  return [
    { name: 'files', items: ranked.files },
    { name: 'messages', items: ranked.messages },
  ]
}

/** A message `[` can offer, as the app holds it. */
export interface ReferableMessage {
  /** Its event id. */
  id: string
  /** Its kind, carried in the reference so a reader fetches the right thing: 9 for chat, 1111 for a comment. */
  kind: number
  /** Who wrote it, as the row names them. */
  author: string
  body: string
  /** When it was written, in seconds, or any number that is higher for a newer one. */
  at?: number
}

/**
 * A message as `[`'s row offers it, the same in every app: its reference
 * (`messageReference`), its author as the title, its opening words as the
 * caption ({@link openingWords}, an app link read as what it names when
 * `resolveLink` has answered for it), and its own words to be found by
 * ({@link messageWords}) — not the raw text of a link in it.
 */
export function messageCandidate(
  message: ReferableMessage,
  tier: number,
  nameOf: (pubkey: string) => string | undefined,
  options: OpeningWordsOptions = {},
): ReferenceCandidate {
  return {
    id: message.id,
    uri: messageReference(message.id, message.kind),
    type: 'message',
    kind: message.kind,
    title: message.author,
    caption: openingWords(message.body, nameOf, options),
    search: messageWords(message.body, nameOf),
    tier,
    ...(message.at === undefined ? {} : { at: message.at }),
  }
}

export interface RankReferencesInput {
  messages: readonly ReferenceCandidate[]
  files: readonly ReferenceCandidate[]
  /** What was typed after `[`. */
  query: string
  /** The kinds the app itself writes — the last tie-breaker. */
  ownKinds?: readonly number[]
  caps?: { messages: number; files: number }
  /**
   * Files never offered, by address: the file you are writing in, whose
   * messages already lead Messages (Miky, 2026-10-03).
   */
  exclude?: readonly string[]
}

const normalize = (text: string) => text.toLowerCase().replace(/\s+/g, ' ').trim()

const isWordStart = (text: string, at: number) => at === 0 || !/[\p{L}\p{N}]/u.test(text[at - 1]!)

/** The words of `text`: its runs of letters and digits, so `SUM-7.` is `sum`, `7`. */
const wordsOf = (text: string): string[] => text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []

/** One piece of a typed query: a word, `"a phrase"`, `-a word` or `-"a phrase"` left out. */
interface SearchTerm {
  kind: 'word' | 'phrase' | 'not' | 'notPhrase'
  text: string
}

/**
 * Splits typed text as the relay does (buzz's `parse_word_start`): `"…"` is a
 * phrase, `-"…"` a phrase left out, a word opening with `-` is left out,
 * anything else is a word, `or` and `key:value` included. A quote with no
 * closing partner is ignored, so `"short summ` finds by word starts while it
 * is typed; after `-"` it ends the query, so a phrase being typed to leave out
 * never turns into words to find.
 */
function searchTerms(query: string): SearchTerm[] {
  const terms: SearchTerm[] = []
  let rest = query
  while ((rest = rest.trimStart())) {
    if (rest.startsWith('-"')) {
      const end = rest.indexOf('"', 2)
      if (end < 0) break
      const phrase = rest.slice(2, end).trim()
      if (wordsOf(phrase).length > 0) terms.push({ kind: 'notPhrase', text: phrase })
      rest = rest.slice(end + 1)
      continue
    }
    if (rest.startsWith('"')) {
      const end = rest.indexOf('"', 1)
      if (end > 0) {
        const phrase = rest.slice(1, end).trim()
        if (phrase) terms.push({ kind: 'phrase', text: phrase })
        rest = rest.slice(end + 1)
      } else rest = rest.slice(1)
      continue
    }
    const end = rest.search(/[\s"]/u)
    const token = end < 0 ? rest : rest.slice(0, end)
    rest = end < 0 ? '' : rest.slice(end)
    if (token.startsWith('-')) {
      if (token.length > 1) terms.push({ kind: 'not', text: token.slice(1) })
    } else terms.push({ kind: 'word', text: token })
  }
  return terms
}

/** Whether `words` holds every word of `typed` at the start of one of its words. */
const startsWords = (words: readonly string[], typed: string) => {
  const wanted = wordsOf(typed)
  return wanted.length > 0 && wanted.every((w) => words.some((word) => word.startsWith(w)))
}

/** Whether `words` holds the whole words of `phrase`, next to each other and in order. */
const holdsPhrase = (words: readonly string[], phrase: string) => {
  const wanted = wordsOf(phrase)
  if (wanted.length === 0) return false
  for (let at = 0; at + wanted.length <= words.length; at++) if (wanted.every((w, i) => words[at + i] === w)) return true
  return false
}

/**
 * How well `text` holds `query`, by the rule every Estiva search uses (SPEC
 * §5.2): each typed word matches the start of a word, in any order; `"…"`
 * matches those whole words next to each other; `-word` leaves out a text with
 * a word starting that way, and `-"…"` one with those whole words next to each
 * other. Punctuation at a typed word's ends is ignored, and
 * so is case. A query with nothing to find but words left out matches nothing.
 *
 * Of the texts that match, a hit where every typed word is a whole word ranks
 * above one where a word is only started (the record: "re" finds hundreds), and
 * within each, by where it was found: the whole text, its start, what was typed
 * as one run at the start of a word, every word somewhere. So 8 is the whole
 * text, 7–5 whole words, 3–1 word starts, and 0 no match.
 *
 * Every text the rule finds, this finds, so a title the relay found by the rule
 * is never dropped. A relay MAY find more (another may stem or fold accents;
 * buzz caps a typed word at 4 pieces), and this drops what the rule does not.
 */
// why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/search-matches-every-word-as-a-word-start.md
export function referenceMatch(text: string, query: string): number {
  const terms = searchTerms(query)
  const wanted = wantedOf(terms)
  if (wanted.length === 0) return 0
  const words = wordsOf(text)
  const holds = (t: SearchTerm) => (t.kind === 'phrase' ? holdsPhrase(words, t.text) : startsWords(words, t.text))
  const leftOut = (t: SearchTerm) =>
    (t.kind === 'not' && startsWords(words, t.text)) || (t.kind === 'notPhrase' && holdsPhrase(words, t.text))
  if (!wanted.every(holds) || terms.some(leftOut)) return 0
  const whole = wanted.every((w) => w.kind === 'phrase' || wordsOf(w.text).every((piece) => words.includes(piece))) ? 4 : 0
  const t = normalize(text)
  const q = normalize(wanted.map((w) => w.text.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')).join(' '))
  if (t === q) return 8
  if (t.startsWith(q)) return whole + 3
  for (let at = t.indexOf(q); at >= 0; at = t.indexOf(q, at + 1)) if (isWordStart(t, at)) return whole + 2
  return whole + 1
}

/** The terms that ask for something: words and phrases with a letter or digit, not what is left out. */
const wantedOf = (terms: readonly SearchTerm[]) =>
  terms.filter((t) => (t.kind === 'word' || t.kind === 'phrase') && wordsOf(t.text).length > 0)

/**
 * Whether a longer query's answer is within `query`'s: it asks for a word and
 * no quote is still open, since closing it can turn `"x -y` (y left out) into
 * `"x -y z"` (a phrase that needs y).
 */
const narrowsBy = (query: string) => wantedOf(searchTerms(query)).length > 0 && (query.split('"').length - 1) % 2 === 0

/**
 * How well an issue's ref (`CON-33`) holds `query`: only from its start, and
 * only once what was typed has a digit or a hyphen (Miky, 2026-10-05) — so
 * `con-3` finds it, `con` on the way to "Conversation…" does not fill the list
 * with every CON issue, and a bare `33` does not pull in every ref ending so.
 * 0 is no match.
 */
export function refMatch(ref: string | undefined, query: string): number {
  const score = ref && /[\d-]/.test(query) ? referenceMatch(ref, query) : 0
  // 8, 7 and 3: the whole ref or its start.
  return score === 8 || score % 4 === 3 ? score : 0
}

/**
 * How well a relay's search says a file matched, below any title match (1 and
 * up): its summary or key, then only its text. Title first, then summary and
 * key, then text, as the relay ranks them.
 *
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/search-finds-a-file-by-the-words-of-its-current-fields.md
 */
function relayMatch(matched: readonly string[] | undefined): number {
  const best = matched?.[0]
  if (!best) return 0
  return best === 'title' ? 1 : best === 'text' ? 0.25 : 0.5
}

/**
 * Keeps each id once, at its closest tier, with what a search found it by: a
 * file in your Folder found only by its text still shows the words around them.
 */
function closest(candidates: readonly ReferenceCandidate[]): ReferenceCandidate[] {
  const best = new Map<string, ReferenceCandidate>()
  for (const c of candidates) {
    const known = best.get(c.id)
    if (!known) {
      best.set(c.id, c)
      continue
    }
    const [near, far] = c.tier < known.tier ? [c, known] : [known, c]
    best.set(c.id, far.matched && !near.matched ? { ...near, matched: far.matched, ...(far.summary !== undefined ? { summary: far.summary } : {}) } : near)
  }
  return [...best.values()]
}

const newer = (a: ReferenceCandidate, b: ReferenceCandidate) => (b.at ?? 0) - (a.at ?? 0)

/**
 * The two sections `[` draws, each ranked and capped.
 *
 * Nothing in the `search` tier is offered with nothing typed, nor anything that
 * does not match what was typed. Ties end on recency, then the title, so the
 * list holds still between keystrokes.
 */
export function rankReferences({ messages, files, query, ownKinds = [], caps = REFERENCE_CAPS, exclude = [] }: RankReferencesInput): RankedReferences {
  const typed = normalize(query) !== ''
  const own = new Set(ownKinds)
  const excluded = new Set(exclude)
  const ownFirst = (a: ReferenceCandidate, b: ReferenceCandidate) => Number(!own.has(a.kind)) - Number(!own.has(b.kind))
  const byTitle = (a: ReferenceCandidate, b: ReferenceCandidate) => a.title.localeCompare(b.title)

  const messageScore = (m: ReferenceCandidate) => Math.max(referenceMatch(m.title, query), referenceMatch(m.search ?? m.caption, query))
  const shownMessages = closest(messages)
    .map((m) => ({ m, score: typed ? messageScore(m) : 0 }))
    .filter(({ score }) => !typed || score > 0)
    .sort((a, b) => b.score - a.score || a.m.tier - b.m.tier || newer(a.m, b.m) || a.m.id.localeCompare(b.m.id))
    .slice(0, caps.messages)
    .map(({ m }) => m)

  const shownFiles = closest(files)
    .filter((f) => !excluded.has(f.id) && (typed || f.tier !== FILE_TIER.search))
    .map((f) => ({ f, score: typed ? Math.max(referenceMatch(f.title, query), refMatch(f.search, query), relayMatch(f.matched)) : 0 }))
    .filter(({ score }) => !typed || score > 0)
    .sort(
      (a, b) =>
        b.score - a.score ||
        Number(!!a.f.archived) - Number(!!b.f.archived) ||
        (typed ? Number(!!a.f.closed) - Number(!!b.f.closed) || a.f.tier - b.f.tier : a.f.tier - b.f.tier || Number(!!a.f.closed) - Number(!!b.f.closed)) ||
        ownFirst(a.f, b.f) ||
        newer(a.f, b.f) ||
        byTitle(a.f, b.f),
    )
    .slice(0, caps.files)
    .map(({ f }) => f)

  return { messages: shownMessages, files: shownFiles }
}

/**
 * A file as the body references it: `nostr:naddr…` with no relay hint, the
 * same bytes a pasted link resolves to — so it earns its `["a", <address>]`
 * through `referenceTagsFor` and draws as the same widget (SPEC §13.1). The
 * title is never in the body: a file from a private Folder named in a wider
 * one leaks nothing but its pointer.
 *
 * `address` is `kind:pubkey:d`; anything else throws.
 */
export function fileReference(address: string): string {
  return `nostr:${addrToNaddr(address)}`
}

/** What a {@link referenceSearch} asks the relay for: the files whose title holds `query`. */
export type ReferenceSearchFn = (query: string) => Promise<readonly ReferenceCandidate[]>

// The package targets no runtime's lib, and a pause is all it needs of one.
const timers = globalThis as unknown as { setTimeout(run: () => void, ms: number): unknown; clearTimeout(id: unknown): void }

export interface ReferenceSearch {
  /**
   * The search tier for `query`: what the relay last answered for it, or —
   * while it is asked — for the longest query before it that it answered.
   * Asks it, after a pause, when it has not been asked.
   */
  hits(query: string): readonly ReferenceCandidate[]
  /** Called when an answer lands; returns the unsubscribe. */
  subscribe(listener: () => void): () => void
  /**
   * Drops what is pending and what was answered. Call it when the signed-in
   * person changes: answers are kept by the text asked, not by who asked, and
   * the last person's hits name files the next one may not be able to read.
   */
  reset(): void
}

export interface ReferenceSearchOptions {
  /**
   * Must find no more for `q + " words"` than for `q` (every word must match,
   * SPEC §5.2), since a longer query after an empty answer is not asked.
   */
  search: ReferenceSearchFn
  /** The pause after a keystroke before asking. Default 200ms. */
  delayMs?: number
  /** How long a failed query answers no hits before it may be asked again. Default 5s. */
  retryMs?: number
  /** Shorter queries ask nothing. Default 2. */
  minLength?: number
}

/**
 * The third Files tier, as the list asks for it on every keystroke: answers
 * now from what it holds, and asks the relay behind it.
 *
 * The rows already on screen never wait for the relay: a slow or failing
 * search leaves them as they are, with no spinner and no error row
 * (PEE-21). A failure answers no hits for `retryMs`, so a rate limit is not
 * hammered on every render, and is then forgotten, so one blip does not hide
 * that query for the rest of the session. Answers are filtered again by
 * {@link rankReferences}, so a shorter query's hits shown meanwhile never
 * offer a row the typed text does not match.
 *
 * Only the pause is cancelled by the next keystroke: a query already asked
 * keeps its answer, which is still true of that query.
 *
 * Once a query found nothing, adding whole words to it is not asked (08d7f243):
 * relay search needs every word to match (SPEC §5.2), so `see [the fig` cannot
 * find what `the` did not, and a sentence typed after an unmatched `[` would
 * otherwise spend the rate limit on every longer version of itself. A failure
 * is not "nothing", so it never stops a longer query.
 */
export function referenceSearch({ search, delayMs = 200, retryMs = 5000, minLength = 2 }: ReferenceSearchOptions): ReferenceSearch {
  const answered = new Map<string, readonly ReferenceCandidate[]>()
  const failures = new WeakSet<readonly ReferenceCandidate[]>()
  const foundNothing = (query: string) => {
    for (let at = query.indexOf(' '); at >= 0; at = query.indexOf(' ', at + 1)) {
      const prefix = query.slice(0, at)
      // `--` or `-draft` asks for no word at all, so its empty answer says nothing of `-draft budget`.
      if (!narrowsBy(prefix)) continue
      const shorter = answered.get(prefix)
      if (shorter && shorter.length === 0 && !failures.has(shorter)) return true
    }
    return false
  }
  const asking = new Set<string>()
  const listeners = new Set<() => void>()
  let paused: { query: string; timer: unknown } | null = null

  const cancel = () => {
    if (paused) timers.clearTimeout(paused.timer)
    paused = null
  }

  const ask = (query: string) => {
    cancel()
    const timer = timers.setTimeout(() => {
      paused = null
      asking.add(query)
      search(query)
        .then(
          (found) => found,
          () => {
            const failed: readonly ReferenceCandidate[] = []
            failures.add(failed)
            timers.setTimeout(() => {
              if (answered.get(query) === failed) answered.delete(query)
            }, retryMs)
            return failed
          },
        )
        .then((found) => {
          if (!asking.delete(query)) return
          answered.set(query, found.length ? found.map((f) => ({ ...f, tier: FILE_TIER.search })) : found)
          // A session's worth of queries; the oldest goes first.
          if (answered.size > 64) answered.delete(answered.keys().next().value!)
          for (const listener of listeners) listener()
        })
    }, delayMs)
    paused = { query, timer }
  }

  return {
    hits(raw) {
      const query = normalize(raw)
      if (query.length < minLength) {
        cancel()
        return []
      }
      const known = answered.get(query)
      if (known) return known
      if (foundNothing(query)) {
        cancel()
        return []
      }
      if (paused?.query !== query && !asking.has(query)) ask(query)
      for (let n = query.length - 1; n >= minLength; n--) {
        const shorter = answered.get(query.slice(0, n).trim())
        if (shorter) return shorter
      }
      return []
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    reset() {
      cancel()
      asking.clear()
      answered.clear()
    },
  }
}
