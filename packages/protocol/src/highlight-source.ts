/**
 * Where a highlight was marked from (SPEC §6.1, §13.6.1; TYPES `osnova.highlight`).
 *
 * A highlight made from a document carries one source on its first record:
 * the file it points into, named by id (`o` beside `part`, so the file finds
 * the highlights that point into it), the run of blocks, the words quoted as a
 * comment quotes them, and the save of the file the person was reading.
 * Written once and never re-pointed: a `part` or `quote` on a later change is
 * not a source. The relay stores the highlight only when everyone who reads it
 * can read the file (`restricted: source-readers`), and only with a pin that
 * is one of the file's saves (`invalid: bad-source`).
 *
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-highlight-points-into-a-document-as-a-comment-does-and-keeps-the-words-it-quotes.md
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/an-item-shows-its-source-as-marked-and-the-relay-refuses-one-its-readers-cannot-read.md
 */
import { QUOTE_TAG, quoteOf, quoteTag, readRunIds, type Quote } from './comment-anchor.js'
import { PART_TAG } from './anchors.js'

/** A highlight's type. */
export const HIGHLIGHT_SOURCE_TYPE = 'osnova.highlight'

/** The marker on the `e` that pins the save a highlight was marked on. */
export const MARKED_MARKER = 'marked'

/** A highlight's source. */
export interface HighlightSource {
  /** The id (`d`) of the file the highlight points into. */
  file: string
  /** The run of blocks, in order (SPEC §13.3). */
  blocks: string[]
  /** The words quoted, as a comment's; absent when whole blocks were marked. */
  quote?: Quote
  /** The id of the save read when marking: a `description` change of the file, or its first record. */
  pin: string
}

const FILE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
const EVENT_ID = /^[0-9a-f]{64}$/

/** The tags a highlight's first record carries for `source`, beside its `d`, `k`, `h` and first values. */
export function highlightSourceTags(source: HighlightSource): string[][] {
  if (!FILE_ID.test(source.file)) throw new Error('a source names its file by id')
  const blocks = readRunIds(source.blocks)
  if (!blocks || blocks.length !== source.blocks.length) throw new Error('a source names its blocks by valid, distinct ids')
  if (!EVENT_ID.test(source.pin)) throw new Error('a source pins a save by its event id')
  return [
    ['o', source.file],
    [PART_TAG, source.file, ...blocks],
    ...(source.quote ? [quoteTag(source.quote)] : []),
    ['e', source.pin, '', MARKED_MARKER],
  ]
}

/**
 * The source a highlight's first record carries, read as the relay checks it;
 * `undefined` for one with none, of another type or kind (the relay checks a
 * source only on a `kind:30852`), or malformed (two parts, an `o` that is not
 * the part's id, two quotes, no single marked pin).
 */
export function highlightSourceOf(root: { kind: number; tags: string[][] }): HighlightSource | undefined {
  if (root.kind !== 30852) return undefined
  const named = (name: string) => root.tags.filter((t) => t[0] === name)
  if (!named('k').some((t) => t[1] === HIGHLIGHT_SOURCE_TYPE)) return undefined
  const parts = named(PART_TAG)
  const pins = named('e').filter((t) => t[3] === MARKED_MARKER)
  if (parts.length !== 1 || pins.length !== 1 || named(QUOTE_TAG).length > 1) return undefined
  const [, file = '', ...rest] = parts[0]
  const blocks = readRunIds(rest)
  const ids = named('o').map((t) => t[1])
  const pin = pins[0][1] ?? ''
  if (!FILE_ID.test(file) || !blocks || ids.length !== 1 || ids[0] !== file || !EVENT_ID.test(pin)) return undefined
  const quote = quoteOf(root)
  return { file, blocks, ...(quote ? { quote } : {}), pin }
}

/** The read a file makes for the highlights that point into it (TYPES `osnova.highlight`). */
export function highlightsMarkedFromFilter(fileIds: readonly string[]): {
  kinds: number[]
  '#k': string[]
  '#o': string[]
} {
  return { kinds: [30852], '#k': [HIGHLIGHT_SOURCE_TYPE], '#o': [...fileIds] }
}
