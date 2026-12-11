/**
 * Where a highlight was marked from (SPEC §6.1, §13.6.1; TYPES `osnova.highlight`).
 *
 * A highlight made from a file holds its passages in its `sources` field, a
 * list, all in that one file. The first record names the file once, by id, in
 * `o` (so the file finds the highlights marked from it) and sets the first
 * list. A passage is added by a change that writes the whole list again with
 * it at the end: the list only grows, and the relay refuses one that drops or
 * changes a passage. Each passage points as a comment does: a run of the
 * file's blocks pinned to the save the person was reading, or a comment on the
 * file, with the words it quotes. The relay stores the highlight only when
 * everyone who reads it can read the file (`restricted: source-readers`), and
 * only with passages in that file (`invalid: bad-source`).
 *
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-highlight-points-into-a-document-as-a-comment-does-and-keeps-the-words-it-quotes.md
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/an-item-shows-its-source-as-marked-and-the-relay-refuses-one-its-readers-cannot-read.md
 */
import { QUOTE_WHOLE_MAX, blockRunTag, quoteTag, readRunIds, resolveCommentAnchor, type CommentAnchor, type Quote } from './comment-anchor.js'
import type { ContentFormat } from './render.js'

/** A highlight's type. */
export const HIGHLIGHT_SOURCE_TYPE = 'osnova.highlight'

/** The field that holds a highlight's passages. */
export const SOURCES_FIELD = 'sources'

/** The most passages one highlight holds. */
export const MAX_PASSAGES = 50

/** One passage of a highlight: a run of the file's blocks and the save they were read in, or a comment on the file. */
export type Passage =
  | { blocks: string[]; pin: string; quote?: Quote }
  | { comment: string; quote?: Quote }

/** A highlight's sources: the file they are all in, by id, and its passages in the order they were added. */
export interface HighlightSources {
  file: string
  passages: Passage[]
}

const FILE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const EVENT_ID = /^[0-9a-f]{64}$/
const QUOTE_KEYS = ['start', 'end', 'prefix', 'suffix'] as const

function quoteOk(quote: unknown): quote is Quote {
  if (typeof quote !== 'object' || quote === null || Array.isArray(quote)) return false
  const q = quote as Record<string, unknown>
  if (!Object.keys(q).every((k) => (QUOTE_KEYS as readonly string[]).includes(k))) return false
  if (typeof q.start !== 'string' || !q.start) return false
  return QUOTE_KEYS.every((k) => q[k] === undefined || (typeof q[k] === 'string' && (q[k] as string).length <= QUOTE_WHOLE_MAX))
}

/** One passage as it goes on the wire, or why it cannot. */
function wirePassage(p: Passage): Record<string, unknown> {
  if ('comment' in p) {
    if (!EVENT_ID.test(p.comment)) throw new Error('a passage of a comment names it by its event id')
    if (p.quote && !quoteOk(p.quote)) throw new Error("a passage's quote is a comment's quote")
    return { comment: p.comment, ...(p.quote ? { quote: p.quote } : {}) }
  }
  const blocks = readRunIds(p.blocks)
  if (!blocks || blocks.length !== p.blocks.length) throw new Error('a passage names its blocks by valid, distinct ids')
  if (!EVENT_ID.test(p.pin)) throw new Error('a passage pins a save by its event id')
  if (p.quote && !quoteOk(p.quote)) throw new Error("a passage's quote is a comment's quote")
  return { part: blocks, pin: p.pin, ...(p.quote ? { quote: p.quote } : {}) }
}

/** The value of a `sources` field for `passages`. */
export function sourcesValue(passages: Passage[]): string {
  if (passages.length < 1 || passages.length > MAX_PASSAGES) throw new Error('a highlight holds 1 to 50 passages')
  return JSON.stringify(passages.map(wirePassage))
}

/** The tags a highlight's first record carries for `sources`, beside its `d`, `k`, `h` and other first values. */
export function highlightSourceTags(sources: HighlightSources): string[][] {
  if (!FILE_ID.test(sources.file)) throw new Error('a highlight names its file by id')
  return [
    ['o', sources.file],
    ['set', SOURCES_FIELD, sourcesValue(sources.passages)],
  ]
}

/** The `sources` value with `passage` added at its end: the value a change writes to add it. */
export function withPassage(current: Passage[], passage: Passage): string {
  return sourcesValue([...current, passage])
}

/** A `sources` value read as its passages, as the relay checks it; `undefined` when malformed. */
export function passagesOf(value: string): Passage[] | undefined {
  let list: unknown
  try {
    list = JSON.parse(value)
  } catch {
    return undefined
  }
  if (!Array.isArray(list) || list.length < 1 || list.length > MAX_PASSAGES) return undefined
  const out: Passage[] = []
  for (const entry of list) {
    if (typeof entry !== 'object' || entry === null || Array.isArray(entry)) return undefined
    const { quote, ...at } = entry as Record<string, unknown>
    if (quote !== undefined && !quoteOk(quote)) return undefined
    const keys = Object.keys(at).sort().join(',')
    if (keys === 'comment' && typeof at.comment === 'string' && EVENT_ID.test(at.comment)) {
      out.push({ comment: at.comment, ...(quote ? { quote } : {}) })
    } else if (keys === 'part,pin' && Array.isArray(at.part) && typeof at.pin === 'string' && EVENT_ID.test(at.pin)) {
      const blocks = at.part.every((b) => typeof b === 'string') ? readRunIds(at.part as string[]) : null
      if (!blocks || blocks.length !== at.part.length) return undefined
      out.push({ blocks, pin: at.pin, ...(quote ? { quote } : {}) })
    } else return undefined
  }
  return out
}

/**
 * The sources a highlight's first record carries, read as the relay checks
 * them; `undefined` for one with none, of another type or kind (the relay
 * checks sources only on a `kind:30852`), or malformed. Passages added later
 * are the `sources` field's current value, folded as any field is.
 */
export function highlightSourceOf(root: { kind: number; tags: string[][] }): HighlightSources | undefined {
  if (root.kind !== 30852) return undefined
  if (!root.tags.some((t) => t[0] === 'k' && t[1] === HIGHLIGHT_SOURCE_TYPE)) return undefined
  const ids = root.tags.filter((t) => t[0] === 'o').map((t) => t[1])
  // Set once, with `set`: the relay refuses a `field` naming them, or two values.
  const sets = root.tags.filter((t) => t[0] === 'set' && t[1] === SOURCES_FIELD)
  if (sets.length !== 1 || root.tags.some((t) => t[0] === 'field' && t[1] === SOURCES_FIELD)) return undefined
  const value = sets[0][2]
  if (ids.length !== 1 || !FILE_ID.test(ids[0] ?? '') || value === undefined) return undefined
  const passages = passagesOf(value)
  return passages ? { file: ids[0], passages } : undefined
}

/**
 * Where a passage of blocks sits in the file's text as it is now (`value`, the
 * folded `description`, and its `format`): a comment anchor's states (§13.6),
 * since a passage points as a comment does. `detached` is the passage gone
 * (cut from the page); `reworded` is not gone. A comment passage is not in the
 * text: undefined.
 */
export function resolvePassage(passage: Passage, value: string, format: ContentFormat): CommentAnchor | undefined {
  if ('comment' in passage) return undefined
  const tags = [blockRunTag(passage.blocks), ...(passage.quote ? [quoteTag(passage.quote)] : [])]
  return resolveCommentAnchor({ kind: 1111, tags }, value, format)
}

/**
 * Whether a person marked a highlight: its first record's signer is a person,
 * or a person added a passage to it (a `sources` change they signed). Adding a
 * passage is marking it (Miky, 9 Dec, 589dd295 kickoff); editing its title or
 * word, or commenting, steers it and is not marking. `isPerson` says whether a
 * key is a person's: its profile does not say `bot` (NIP-24) and the roster
 * does not mark it `service` (§3.4).
 */
export function markedByPerson(
  root: { pubkey: string },
  sourcesSigners: Iterable<string>,
  isPerson: (pubkey: string) => boolean,
): boolean {
  if (isPerson(root.pubkey)) return true
  for (const pubkey of sourcesSigners) if (isPerson(pubkey)) return true
  return false
}

/**
 * What a reader does with a highlight that has sources, from each passage's
 * state (`gone[i]`: a cut passage, a deleted comment) and whether a person
 * marked it (`keptByPerson`, {@link markedByPerson}; an app's add counts too once SPEC says how the using side writes
 * one, and the caller passes it in the same flag) (SPEC §6.1):
 * - `standing` while any passage is left: drawn at each one left;
 * - `kept` with every passage gone, when a person marked it or an app added
 *   it: it stays and says its passage is no longer in the file;
 * - `gone` with every passage gone otherwise: no reader draws or lists it, and
 *   it is back once a passage is (an undo). A rule every reader applies; no app
 *   writes a delete for it.
 *
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-highlight-can-have-several-sources-all-in-one-file.md
 */
export function highlightStanding(gone: readonly boolean[], keptByPerson: boolean): 'standing' | 'kept' | 'gone' {
  // No passages read (none, or a value that would not parse): not a highlight this rule is for; it keeps its own status.
  if (gone.length === 0 || gone.some((g) => !g)) return 'standing'
  return keptByPerson ? 'kept' : 'gone'
}

/** What a person marks: the highlight's own id, the team of the file it is marked from, its title, its word (none: a
 * highlight not sorted yet), and where it was marked from. */
export interface MarkHighlight {
  d: string
  team: string
  title: string
  word?: string
  sources: HighlightSources
  /**
   * Whose file an agent's mark is on, when that is not the agent's own person (SPEC §6.1): whoever made the file, or
   * the person the agent that made it works for. It tells them and places them on nothing (§11.8). A person's own
   * mark, and a run the file's maker started, name nobody: leave it out.
   */
  tell?: string
}

/**
 * The first record of a highlight marked from a file (SPEC §6.1): no status and no `about`, which each app that uses
 * it answers for itself. Filed in the file's own team, the one place the relay takes it (`restricted: source-readers`).
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-highlight-is-made-on-one-side-and-used-on-the-other-and-only-the-using-app-answers-for-itself.md
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/an-agents-mark-on-a-page-someone-else-made-names-them-and-places-them-on-nothing.md
 */
export function markHighlightEvent(mark: MarkHighlight, createdAtMs: number): { kind: number; created_at: number; content: string; tags: string[][] } {
  if (!FILE_ID.test(mark.d)) throw new Error('a highlight is named by a file id')
  if (!FILE_ID.test(mark.team)) throw new Error('a highlight is filed in a team, named by its id')
  const title = mark.title.trim()
  if (!title) throw new Error('a highlight has a title')
  const word = mark.word?.trim()
  if (mark.tell !== undefined && !/^[0-9a-f]{64}$/.test(mark.tell)) throw new Error('a mark names whose file it is by their public key')
  return {
    kind: 30852,
    created_at: Math.floor(createdAtMs / 1000),
    content: '',
    tags: [
      ['d', mark.d], ['k', HIGHLIGHT_SOURCE_TYPE], ['h', mark.team], ['set', 'title', title], ...(word ? [['set', 'word', word]] : []), ...highlightSourceTags(mark.sources),
      ...(mark.tell ? [['p', mark.tell], [...TOLD_TAG]] : []),
    ],
  }
}

/**
 * The searchable word on an event that tells someone (SPEC §6.1, §11.8): a delete naming whoever marked the signal,
 * or an agent's mark naming whose page it is. The word is an index only; what happened is still the event's `field`,
 * or that it is a mark.
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-change-that-tells-someone-carries-the-word-told.md
 */
export const TOLD_TAG: readonly ['t', 'told'] = ['t', 'told']

/**
 * The one read for what tells `pubkey`: deletes of signals and agents' marks that name them and carry the word. `p`
 * and `t` are anyone's to write, so the read only finds candidates: a reader shows a delete only when `pubkey` marked
 * the signal, their agent did, or they wrote what it marks, and ignores any other name (§11.8).
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-change-that-tells-someone-carries-the-word-told.md
 */
export function toldFilter(pubkey: string): { kinds: number[]; '#p': string[]; '#t': string[] } {
  return { kinds: [1851, 30852], '#p': [pubkey], '#t': [TOLD_TAG[1]] }
}

/** One field of a highlight changed (SPEC §6.2): its title, its word, `sources` grown, or `deleted`. */
export interface HighlightChange {
  address: string
  d: string
  team: string
  field: string
  value: string
  prev: string
  /** People the change tells, never placing them on it: on a `deleted` change, whoever marked it (§11.8). */
  tell?: readonly string[]
}

/**
 * The change to one field of a highlight. A delete names the people it tells: whoever marked it, or for one a run
 * made, whoever started the run; naming them places them on nothing.
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-delete-names-the-people-it-tells-and-places-them-on-nothing.md
 */
export function highlightChangeEvent(change: HighlightChange, createdAtMs: number): { kind: number; created_at: number; content: string; tags: string[][] } {
  // A restore (the empty value) names nobody (§11.8): its reader reads the signal's state, not a word on the restore.
  if (change.tell?.length && (change.field !== 'deleted' || change.value !== 'true')) throw new Error('only a delete tells people')
  if (!EVENT_ID.test(change.prev)) throw new Error('a change follows a change, named by its event id')
  // A key that is not one is refused, never dropped: a delete that names nobody tells nobody.
  if ((change.tell ?? []).some((p) => !/^[0-9a-f]{64}$/.test(p))) throw new Error('a delete names people by their public key')
  const tell = [...new Set(change.tell ?? [])]
  return {
    kind: 1851,
    created_at: Math.floor(createdAtMs / 1000),
    content: '',
    tags: [
      ['a', change.address],
      ['O', change.d],
      ['K', HIGHLIGHT_SOURCE_TYPE],
      ['field', change.field],
      ['value', change.value],
      ['h', change.team],
      ['ts', String(createdAtMs)],
      ['prev', change.prev],
      ...tell.map((p) => ['p', p]),
      ...(tell.length ? [[...TOLD_TAG]] : []),
    ],
  }
}

/** The read a file makes for the highlights marked from it (TYPES `osnova.highlight`). */
export function highlightsMarkedFromFilter(fileIds: readonly string[]): {
  kinds: number[]
  '#k': string[]
  '#o': string[]
} {
  return { kinds: [30852], '#k': [HIGHLIGHT_SOURCE_TYPE], '#o': [...fileIds] }
}
