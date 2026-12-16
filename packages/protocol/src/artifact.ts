/**
 * An Artifact (TYPES `osnova.artifact`, SPEC §13.7): an AI-made page, kept as
 * an `estiva-html-1` body with block ids.
 *
 * {@link planArtifactSave} is the save as data: the body to store, the signals
 * and comments its maker's `data-signal` and `data-comment` become, and what it
 * took out. The writer then writes, in this order and all signed by one key:
 * the first record (only for a new Artifact, {@link artifactRootEvent}), the
 * text change carrying the body, each signal pinned to that change
 * ({@link artifactSignalMark}), and each comment (`kind:1111`, §13.6) with its
 * `tags`. A new version never undoes a review: a mark someone removed is not
 * made again, nor a comment already there.
 *
 * Parser-free, like `html.ts`: `@estiva-app/protocol/artifact-save` parses a
 * page with parse5 and calls this.
 *
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/an-ai-made-page-is-an-artifact-and-every-signal-its-maker-marks-is-made-on-the-page.md
 */
import { newBlockId, type BlockDocument } from './blocks.js'
import { quoteOf, selectionAnchorTags, type Quote } from './comment-anchor.js'
import { type HighlightSources, type MarkHighlight } from './highlight-source.js'
import {
  BLOCK_ATTRIBUTE,
  BLOCK_ID,
  COMMENT_HINT,
  SIGNAL_HINT,
  htmlBlockDocument,
  htmlBlockText,
  htmlBlocks,
  sanitizeHtml,
  serializeHtml,
  type HtmlElement,
  type HtmlHint,
  type HtmlNode,
  type HtmlRemoved,
} from './html.js'
import { HTML_FORMAT } from './html-allowlist.js'

/** An Artifact's type (TYPES.md). */
export const ARTIFACT_TYPE = 'osnova.artifact'

/** The most a signed event may weigh, so every reader can receive it over a websocket (SPEC §6.10). */
export const MAX_EVENT_BYTES = 512_000

/** What the rest of a text change takes besides its body: its tags, ids and signature, with room to spare. */
const CHANGE_OVERHEAD_BYTES = 4_096

const utf8Bytes = (s: string) => {
  let n = 0
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i)
    if (c < 0x80) n += 1
    else if (c < 0x800) n += 2
    else if (c >= 0xd800 && c <= 0xdbff) {
      n += 4
      i++
    } else n += 3
  }
  return n
}

/** Whether a signed event fits under {@link MAX_EVENT_BYTES}, measured as it goes on the wire. A writer checks it last. */
export function eventFits(event: object): boolean {
  return utf8Bytes(JSON.stringify(event)) <= MAX_EVENT_BYTES
}

/** What a writer can read of the Artifact as it stands, for a new version. */
export interface ArtifactPrior {
  /** The stored body, parsed: its blocks give their ids to the new version's. */
  nodes?: readonly HtmlNode[]
  /**
   * Every signal on the file the writer can read, deleted ones included: the word on its **first record** (a word
   * someone changed since is a review too) and every block id its passages name.
   */
  signals?: readonly { word?: string; blocks: readonly string[] }[]
  /** Every top-level comment on the file with a block run, resolved ones included: its text and its run's ids. */
  comments?: readonly { text: string; blocks: readonly string[] }[]
}

/** A signal the save makes: its word, a title, and its passage, to be pinned to the text change. */
export interface ArtifactSignal {
  word: string
  title: string
  blocks: string[]
  quote?: Quote
}

/** A comment the save makes: its text and the anchor tags it carries (§13.6). */
export interface ArtifactComment {
  text: string
  blocks: string[]
  quote?: Quote
  /** `block`, and `quote` when only words were marked. */
  tags: string[][]
}

export type ArtifactSavePlan =
  | {
      ok: true
      /** The body to store, `estiva-html-1`. */
      body: string
      format: typeof HTML_FORMAT
      /** The body as §13.3 blocks, ids set. */
      blocks: BlockDocument
      signals: ArtifactSignal[]
      comments: ArtifactComment[]
      removed: HtmlRemoved
      /** The body's weight on the wire, escaped as an event carries it. */
      bytes: number
    }
  | { ok: false; reason: string; bytes: number; removed: HtmlRemoved }

export interface ArtifactSaveInput {
  /** The page's content, parsed: the body's children. */
  nodes: readonly HtmlNode[]
  /** Stylesheets found outside the body (the page's `<head>`). */
  styles?: readonly string[]
  /** Whether a picture's address is in the company's file store (with its `imeta` on the change); none is otherwise. */
  picture?: (src: string) => boolean
}

const words = (text: string) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean)

/** How alike two texts' words are, 0 to 1 (the Dice coefficient of their word lists). */
function likeness(a: string, b: string): number {
  const x = words(a)
  const y = words(b)
  if (x.length === 0 || y.length === 0) return 0
  const counts = new Map<string, number>()
  for (const w of x) counts.set(w, (counts.get(w) ?? 0) + 1)
  let shared = 0
  for (const w of y) {
    const n = counts.get(w) ?? 0
    if (n > 0) {
      shared++
      counts.set(w, n - 1)
    }
  }
  return (2 * shared) / (x.length + y.length)
}

/** Below this, two blocks are not the same passage reworded. */
const LIKE_ENOUGH = 0.6

/** Each block's text, by element: §13.7's text, the same {@link htmlBlockDocument} reads. */
function blockTexts(nodes: readonly HtmlNode[]): Map<HtmlElement, string> {
  return new Map(htmlBlocks(nodes).map((el) => [el, htmlBlockText(el)]))
}

/**
 * Ids for every block (§13.7): a valid id the body already carries is kept (a repeat after its first, or an invalid
 * one, is replaced); a block without one takes the id of the stored block with the same element and text, else of
 * the stored block of the same element whose words are most alike; the rest get new ids. An id taken is never given
 * twice, and a new id is never one the stored body used.
 */
function assignIds(nodes: readonly HtmlNode[], prior: readonly HtmlNode[] | undefined): void {
  const blocks = htmlBlocks(nodes)
  const texts = blockTexts(nodes)
  const used = new Set<string>()
  const old = prior ? htmlBlocks(prior) : []
  const oldTexts = prior ? blockTexts(prior) : new Map<HtmlElement, string>()
  const oldIds = new Set(old.map((b) => b.attrs[BLOCK_ATTRIBUTE]).filter((id): id is string => !!id && BLOCK_ID.test(id)))
  const waiting: HtmlElement[] = []
  for (const block of blocks) {
    const id = block.attrs[BLOCK_ATTRIBUTE]
    if (id !== undefined && BLOCK_ID.test(id) && !used.has(id)) used.add(id)
    else {
      delete block.attrs[BLOCK_ATTRIBUTE]
      waiting.push(block)
    }
  }
  const free = old.filter((b) => {
    const id = b.attrs[BLOCK_ATTRIBUTE]
    return id !== undefined && BLOCK_ID.test(id) && !used.has(id)
  })
  const take = (block: HtmlElement, from: HtmlElement) => {
    const id = from.attrs[BLOCK_ATTRIBUTE]!
    block.attrs[BLOCK_ATTRIBUTE] = id
    used.add(id)
    free.splice(free.indexOf(from), 1)
  }
  // Exact first, for every waiting block, so a reworded block never takes an unchanged one's id.
  const still: HtmlElement[] = []
  for (const block of waiting) {
    const text = texts.get(block) ?? ''
    const same = free.find((b) => b.name === block.name && (oldTexts.get(b) ?? '') === text)
    if (same) take(block, same)
    else still.push(block)
  }
  const fresh: HtmlElement[] = []
  for (const block of still) {
    const text = texts.get(block) ?? ''
    let best: HtmlElement | undefined
    let score = LIKE_ENOUGH
    for (const b of free) {
      if (b.name !== block.name) continue
      const s = likeness(text, oldTexts.get(b) ?? '')
      if (s >= score && (best === undefined || s > score)) {
        best = b
        score = s
      }
    }
    if (best) take(block, best)
    else fresh.push(block)
  }
  for (const block of fresh) {
    let id = newBlockId()
    while (used.has(id) || oldIds.has(id)) id = newBlockId()
    block.attrs[BLOCK_ATTRIBUTE] = id
    used.add(id)
  }
  // Order the attribute first, so a block's id leads its tag when the body is read as text.
  for (const block of blocks) {
    const { [BLOCK_ATTRIBUTE]: id, ...rest } = block.attrs
    block.attrs = { [BLOCK_ATTRIBUTE]: id!, ...rest }
  }
}

/**
 * A block's words for a title. A page often sets a lead-in apart by its style alone (`<strong>Drop the role
 * picker</strong>Everyone gets…`), which the block's text runs together ("pickerEveryone"). So where an element
 * closes and the next words start with a capital, with no space between, a space goes in (`i<b>Phone</b>` stays
 * whole); another block inside it is always set apart.
 */
function titleTextOf(element: HtmlElement): string {
  // What lies between the previous run and the next: nothing, an element's end, or a block's edge.
  type Gap = 'none' | 'closed' | 'block'
  const runs: { text: string; gap: Gap }[] = []
  const wider = (a: Gap, b: Gap): Gap => (a === 'block' || b === 'block' ? 'block' : a === 'closed' || b === 'closed' ? 'closed' : 'none')
  const walk = (node: HtmlNode, gap: Gap): Gap => {
    if (node.type === 'text') {
      runs.push({ text: node.text, gap })
      return 'none'
    }
    const block = node !== element && BLOCK_ATTRIBUTE in node.attrs
    let next = block ? 'block' : gap
    for (const child of node.children) next = walk(child, next)
    return wider(next, block ? 'block' : 'closed')
  }
  walk(element, 'none')
  let line = ''
  for (const [i, { text, gap }] of runs.entries()) {
    const joined = i > 0 && /\S$/u.test(line) && /^\S/u.test(text)
    const space = joined && (gap === 'block' || (gap === 'closed' && /^\p{Lu}/u.test(text)))
    line += (space ? ' ' : '') + text
  }
  return line
}

/** A signal's title: its passage's words, one line, cut at a word near 80 characters. */
function titleOf(text: string): string {
  const line = text.replace(/\s+/g, ' ').trim()
  if (line.length <= 80) return line
  const cut = line.lastIndexOf(' ', 80)
  return `${line.slice(0, cut > 40 ? cut : 80)}…`
}

/**
 * The save as data (SPEC §13.7): the body kept to the allowlist, every block given its id, and the maker's hints
 * turned into signals and comments, minus any a person has already reviewed. Refuses a body that would not fit in
 * one event.
 */
export function planArtifactSave(input: ArtifactSaveInput, prior: ArtifactPrior = {}): ArtifactSavePlan {
  const clean = sanitizeHtml(input.nodes, { hints: true, picture: input.picture })
  // The head's stylesheets come before the body's, in their own order.
  const head = sanitizeHtml((input.styles ?? []).map((css) => ({ type: 'element', name: 'style', attrs: {}, children: [{ type: 'text', text: css }] })))
  clean.styles.unshift(...head.styles)
  clean.removed.fonts += head.removed.fonts
  clean.removed.pictures += head.removed.pictures
  clean.removed.css += head.removed.css
  assignIds(clean.nodes, prior.nodes)

  const hints: HtmlHint[] = []
  const blocks = htmlBlockDocument(clean.nodes, hints)
  const signals: ArtifactSignal[] = []
  const comments: ArtifactComment[] = []
  for (const hint of hints) {
    const id = hint.block.attrs[BLOCK_ATTRIBUTE]!
    const whole = hint.element === hint.block
    const anchor = whole
      ? selectionAnchorTags(blocks, [id])
      : selectionAnchorTags(blocks, [id], { start: { block: id, offset: hint.start! }, end: { block: id, offset: hint.end! } })
    const quote = quoteOf({ tags: anchor })
    const word = hint.element.attrs[SIGNAL_HINT]?.trim().toLowerCase()
    if (word) {
      const reviewed = (prior.signals ?? []).some((s) => (s.word ?? '').toLowerCase() === word && s.blocks.includes(id))
      const twice = signals.some((s) => s.word === word && s.blocks.includes(id))
      if (!reviewed && !twice) {
        const text = quote ? quote.start + (quote.end ? ` … ${quote.end}` : '') : titleTextOf(hint.block)
        signals.push({ word, title: titleOf(text) || word, blocks: [id], ...(quote ? { quote } : {}) })
      }
    }
    const note = hint.element.attrs[COMMENT_HINT]?.trim()
    if (note) {
      const there = (prior.comments ?? []).some((c) => c.text === note && c.blocks.includes(id))
      const twice = comments.some((c) => c.text === note && c.blocks.includes(id))
      if (!there && !twice) comments.push({ text: note, blocks: [id], ...(quote ? { quote } : {}), tags: anchor })
    }
  }
  // The hints are read; neither is ever stored. One no block holds is counted, so the writer can say so.
  const placed = new Set(hints.map((h) => h.element))
  const strip = (list: readonly HtmlNode[]) => {
    for (const node of list) {
      if (node.type !== 'element') continue
      if ((node.attrs[SIGNAL_HINT]?.trim() || node.attrs[COMMENT_HINT]?.trim()) && !placed.has(node)) clean.removed.marks++
      delete node.attrs[SIGNAL_HINT]
      delete node.attrs[COMMENT_HINT]
      strip(node.children)
    }
  }
  strip(clean.nodes)

  const body = serializeHtml(clean)
  const bytes = utf8Bytes(JSON.stringify(body))
  if (bytes + CHANGE_OVERHEAD_BYTES > MAX_EVENT_BYTES) {
    return {
      ok: false,
      reason: `This page is ${Math.ceil(bytes / 1000)} KB, more than the ${MAX_EVENT_BYTES / 1000} KB one save can hold. Split it into smaller pages, or leave out long code or data.`,
      bytes,
      removed: clean.removed,
    }
  }
  return { ok: true, body, format: HTML_FORMAT, blocks, signals, comments, removed: clean.removed, bytes }
}

/**
 * The first record of a new Artifact (SPEC §6.1): a `kind:30852` named `osnova.artifact`, in its team, with its
 * title (and summary, when it has one) as first values. Its text is its first change, never the record.
 */
export function artifactRootEvent(
  args: { d: string; team: string; title: string; summary?: string },
  createdAtMs: number,
): { kind: number; created_at: number; content: string; tags: string[][] } {
  const id = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
  if (!id.test(args.d)) throw new Error("an Artifact's id is a random (version 4) lowercase uuid")
  if (!id.test(args.team)) throw new Error('an Artifact is filed in a team, named by its id')
  const title = args.title.replace(/\s+/g, ' ').trim()
  if (!title) throw new Error('an Artifact has a title')
  const summary = args.summary?.trim()
  return {
    kind: 30852,
    created_at: Math.floor(createdAtMs / 1000),
    content: '',
    tags: [['d', args.d], ['k', ARTIFACT_TYPE], ['h', args.team], ['set', 'title', title], ...(summary ? [['set', 'summary', summary]] : [])],
  }
}

/**
 * A save's signal as the mark it becomes (`markHighlightEvent`): filed in the Artifact's team, its passage pinned to
 * the text change that carried the body. No status, as a mark in a Leaf document has none.
 */
export function artifactSignalMark(
  signal: ArtifactSignal,
  args: { d: string; artifact: string; team: string; pin: string; tell?: string },
): MarkHighlight {
  const sources: HighlightSources = {
    file: args.artifact,
    passages: [{ blocks: signal.blocks, pin: args.pin, ...(signal.quote ? { quote: signal.quote } : {}) }],
  }
  return { d: args.d, team: args.team, title: signal.title, word: signal.word, sources, ...(args.tell ? { tell: args.tell } : {}) }
}
