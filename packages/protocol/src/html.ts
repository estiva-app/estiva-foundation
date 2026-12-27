/**
 * An HTML body, `estiva-html-1` (SPEC §13.7): an Artifact's text.
 *
 * Everything here works on an already parsed tree ({@link HtmlNode}), never on
 * a string, so a reader's `DOMParser` and a writer's parser build the same
 * blocks and the same text: {@link htmlNodesFromDom} turns a browser's nodes
 * into one, and `@estiva-app/protocol/artifact-save` a parse5 tree.
 *
 * - {@link sanitizeHtml} keeps only the allowlist ({@link HTML_ALLOWLIST}).
 *   Readers apply it as well: the save is a courtesy, and the relay checks
 *   nothing in a body (§13.5).
 * - {@link htmlBlockDocument} is the body seen as §13.3 blocks: every element
 *   the allowlist names a block, with its `data-block` id and its text. The
 *   run rule, comment anchors (§13.6) and signal sources then work on it as on
 *   a block document.
 * - {@link serializeHtml} writes the stored fragment: its styles, then its
 *   body's content, with no `<html>` or `<head>`.
 *
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/an-ai-made-page-is-a-document-with-blocks-a-person-can-mark.md
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/an-ai-made-page-is-an-artifact-and-every-signal-its-maker-marks-is-made-on-the-page.md
 */
import type { Block, BlockDocument } from './blocks.js'
import { HTML_ALLOWLIST } from './html-allowlist.js'

/** A parsed node: an element (in the HTML or the SVG namespace) or text. Comments are not nodes here. */
export type HtmlNode = HtmlElement | HtmlText

export interface HtmlElement {
  type: 'element'
  /** The element's local name: lower case for HTML, as written for SVG (`linearGradient`). */
  name: string
  /** `svg` for an element in the SVG namespace (the `svg` element itself included), `math` for MathML. */
  ns?: 'svg' | 'math'
  attrs: Record<string, string>
  children: HtmlNode[]
}

export interface HtmlText {
  type: 'text'
  text: string
}

/** The attribute that holds a block's id (§13.7). */
export const BLOCK_ATTRIBUTE = 'data-block'
/** The attribute a page's maker marks a signal with. Read by the save, never stored or drawn from. */
export const SIGNAL_HINT = 'data-signal'
/** The attribute a page's maker leaves a comment with. Read by the save, never stored or drawn from. */
export const COMMENT_HINT = 'data-comment'
/** A placeholder for a part the save could not keep. */
export const LOST_ATTRIBUTE = 'data-lost'

/** A valid block id (§13.3's run rule reads the same pattern). */
export const BLOCK_ID = /^[A-Za-z0-9_-]{1,64}$/

const set = (list: readonly string[]) => new Set(list)
const BLOCKS = set(HTML_ALLOWLIST.blocks)
const INLINE = set(HTML_ALLOWLIST.inline)
const SVG = set(HTML_ALLOWLIST.svg)
const DROP_WHOLE = set(HTML_ALLOWLIST.dropWhole)
const LOST = set(HTML_ALLOWLIST.lost)
const GLOBAL_ATTRS = set(HTML_ALLOWLIST.globalAttributes)
const SVG_ATTRS = set(HTML_ALLOWLIST.svgAttributes)
const CSS_PROPERTIES = set(HTML_ALLOWLIST.cssProperties)
const CSS_POSITIONS = set(HTML_ALLOWLIST.cssPositions)
const CSS_AT_RULES = set(HTML_ALLOWLIST.cssAtRules)
const VOID = set(['br', 'col', 'hr', 'img', 'wbr'])

/** Whether an element is a block: by its name alone (§13.7), never by how it is drawn. */
export function isHtmlBlock(node: HtmlNode): node is HtmlElement {
  return node.type === 'element' && BLOCKS.has(node.name) && (node.name === 'svg' ? node.ns === 'svg' : node.ns === undefined)
}

/** What a save took out, for the writer to tell the person (a reader never shows it). */
export interface HtmlRemoved {
  /** `<script>` elements, and attributes that run code (`onclick`, `javascript:` links). */
  scripts: number
  /** Outside fonts: `@font-face` rules and `<link>`s to stylesheets. */
  fonts: number
  /** Pictures not from the company's file store: `<img>`s, and CSS that loads one. */
  pictures: number
  /** Parts that needed a script or an outside source to draw, each left as a placeholder: `canvas`, `iframe`… */
  lost: string[]
  /** Every other element dropped, by name, with how many. */
  elements: Record<string, number>
  /** Attributes dropped that are none of the above. */
  attributes: number
  /** CSS declarations and rules dropped that are none of the above. */
  css: number
  /** Marks and comments asked for (`data-signal`, `data-comment`) on words no block holds, so no passage can carry them. */
  marks: number
}

const emptyRemoved = (): HtmlRemoved => ({ scripts: 0, fonts: 0, pictures: 0, lost: [], elements: {}, attributes: 0, css: 0, marks: 0 })

export interface SanitizeOptions {
  /** Whether a picture's address is the company's file store; none is, unless this says so. */
  picture?: (src: string) => boolean
  /** Keep `data-signal` and `data-comment` for the save to read (it removes them itself). */
  hints?: boolean
}

/** A body kept to the allowlist: its styles, each a filtered stylesheet, and its content. */
export interface SanitizedHtml {
  styles: string[]
  nodes: HtmlNode[]
  removed: HtmlRemoved
}

const count = (removed: HtmlRemoved, name: string) => {
  removed.elements[name] = (removed.elements[name] ?? 0) + 1
}

/** A CSS text as a browser takes it in, before reading any of it (CSS Syntax §3.3): one kind of line end, no null. */
const cssInput = (text: string) => text.replace(/\r\n|\r|\f/g, '\n').replace(/\0/g, '\ufffd')

/** Text with every CSS escape decoded and comments taken out, lower case: what a check reads. */
function cssPlain(value: string): string {
  // As a browser reads it: comments out (never inside a string), then escapes.
  const text = cssInput(value)
  let bare = ''
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '\\') {
      bare += text.slice(i, i + 2)
      i++
    } else if (c === '"' || c === "'") {
      let j = i + 1
      while (j < text.length && text[j] !== c && text[j] !== '\n') j += text[j] === '\\' ? 2 : 1
      bare += text.slice(i, j + 1)
      i = j
    } else if (text.startsWith('/*', i)) {
      const end = text.indexOf('*/', i + 2)
      i = end === -1 ? text.length : end + 1
      // A comment parts what stands on its two sides: `red/**/image-set(` is two words, not one.
      bare += ' '
    } else bare += c
  }
  return bare
    .replace(/\\([0-9a-fA-F]{1,6})\s?/g, (_, hex: string) => {
      const code = parseInt(hex, 16)
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '�'
    })
    .replace(/\\(.)/g, '$1')
    .toLowerCase()
}

/**
 * Whether every string, bracket and comment in a CSS text closes: one that does not would swallow what follows it,
 * so the stored stylesheet would read differently from the one checked.
 */
function balanced(raw: string): boolean {
  const text = cssInput(raw)
  const open: string[] = []
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '\\') {
      // Nothing after it: it would escape whatever is written next, a block's own `}` included.
      if (i + 1 >= text.length) return false
      i++
      continue
    }
    if (c === '"' || c === "'") {
      let j = i + 1
      while (j < text.length && text[j] !== c) {
        if (text[j] === '\n') return false
        j += text[j] === '\\' ? 2 : 1
      }
      if (j >= text.length) return false
      i = j
      continue
    }
    if (text.startsWith('/*', i)) {
      const end = text.indexOf('*/', i + 2)
      if (end === -1) return false
      i = end + 1
      continue
    }
    if (c === '(' || c === '[' || c === '{') open.push(c)
    else if (c === ')' || c === ']' || c === '}') {
      const want = c === ')' ? '(' : c === ']' ? '[' : '{'
      if (open.pop() !== want) return false
    }
  }
  return open.length === 0
}

/** A custom property's name, plain: a quote, bracket, comment or escape in one could change how the rest is read. */
const CUSTOM_PROPERTY = /^--[\w\u0080-\uffff-]+$/

/**
 * The one form of `url()` that stays: a place in the page, by a plain id. In an unquoted `url(`, a quote or a comment's
 * opening is part of the address and opens nothing, so any other form could hide what follows it from every check here.
 */
const PAGE_URL = /url\(\s*(['"]?)#[\w\u0080-\uffff.:-]*\1\s*\)/gi
const hasOtherUrl = (text: string) => /url\s*\(/.test(cssPlain(text.replace(PAGE_URL, ' ')))

/** Why a CSS value cannot stay: it loads something, or could end the stylesheet. */
function cssValueRefused(value: string): 'picture' | 'other' | undefined {
  if (!balanced(value)) return 'other'
  const plain = cssPlain(value)
  // `<` anywhere, a comment or a string included: the kept text is written as it came, comments and all, so a `</style`
  // in a comment would end the stylesheet for anyone who writes it into a page without this file's escape.
  if (value.includes('<') || plain.includes('<') || plain.includes('@import')) return 'other'
  if (/(^|[^a-z-])(image-set|-webkit-image-set|image|element|cross-fade|expression|src)\s*\(/.test(plain)) return 'picture'
  if (hasOtherUrl(value)) return 'picture'
  return undefined
}

/** Reads a CSS text: blocks, strings and comments respected, so a `;` or `}` inside one does not end anything. */
class CssReader {
  i = 0
  readonly s: string
  constructor(text: string) {
    this.s = cssInput(text)
  }
  get done() {
    return this.i >= this.s.length
  }
  skipSpace() {
    for (;;) {
      while (this.i < this.s.length && /\s/.test(this.s[this.i])) this.i++
      if (this.s.startsWith('/*', this.i)) {
        const end = this.s.indexOf('*/', this.i + 2)
        this.i = end === -1 ? this.s.length : end + 2
      } else return
    }
  }
  /** Up to (not including) the first of `stops` outside strings, brackets and comments, or the end. */
  until(stops: string): string {
    const start = this.i
    let depth = 0
    while (this.i < this.s.length) {
      const c = this.s[this.i]
      if (c === '\\') {
        this.i += 2
        continue
      }
      if (c === '"' || c === "'") {
        this.i++
        while (this.i < this.s.length && this.s[this.i] !== c && this.s[this.i] !== '\n') this.i += this.s[this.i] === '\\' ? 2 : 1
        this.i++
        continue
      }
      if (this.s.startsWith('/*', this.i)) {
        const end = this.s.indexOf('*/', this.i + 2)
        this.i = end === -1 ? this.s.length : end + 2
        continue
      }
      if (c === '(' || c === '[') depth++
      else if ((c === ')' || c === ']') && depth > 0) depth--
      else if (depth === 0 && stops.includes(c)) break
      this.i++
    }
    return this.s.slice(start, this.i)
  }
  /** The contents of a `{ … }` block, the reader standing on its `{`; leaves it after the matching `}`. */
  block(): string {
    this.i++
    const start = this.i
    let depth = 1
    while (this.i < this.s.length) {
      this.until('{}')
      if (this.i >= this.s.length) break
      if (this.s[this.i] === '{') depth++
      else if (--depth === 0) break
      this.i++
    }
    const inner = this.s.slice(start, this.i)
    this.i++
    return inner
  }
}

/** A declaration list (a style attribute, or a rule's block) kept to the allowlist. Nested rules are filtered as rules. */
export function sanitizeCssDeclarations(text: string, removed: HtmlRemoved = emptyRemoved()): string {
  const r = new CssReader(text)
  const out: string[] = []
  while (!r.done) {
    r.skipSpace()
    if (r.done) break
    const piece = r.until(';{}')
    if (r.s[r.i] === '{') {
      // A nested rule (CSS nesting): its selector, then its block.
      const block = r.block()
      const rule = sanitizeRule(piece.trim(), block, removed)
      if (rule) out.push(rule)
      continue
    }
    r.i++
    const colon = piece.indexOf(':')
    if (colon === -1) {
      if (piece.trim()) removed.css++
      continue
    }
    const name = piece.slice(0, colon).trim()
    const value = piece.slice(colon + 1).trim()
    const lower = name.toLowerCase()
    if (!value) continue
    const refused = cssValueRefused(value)
    if (refused === 'picture') {
      removed.pictures++
      continue
    }
    if (refused || name.includes('<') || (lower.startsWith('--') && !CUSTOM_PROPERTY.test(name))) {
      removed.css++
      continue
    }
    if (lower.startsWith('--')) {
      out.push(`${name}:${value}`)
      continue
    }
    const base = lower.replace(/^-(webkit|moz|ms|o)-/, '')
    if (!CSS_PROPERTIES.has(base)) {
      removed.css++
      continue
    }
    if (base === 'position' && !CSS_POSITIONS.has(cssPlain(value).replace(/!\s*important$/, '').trim())) {
      removed.css++
      continue
    }
    out.push(`${name}:${value}`)
  }
  return out.join(';')
}

function sanitizeRule(selector: string, block: string, removed: HtmlRemoved): string | undefined {
  // An unclosed bracket or a stray `}` would end a block the reader wraps the page's styles in.
  // `:host` and its kin reach the element a reader clips the page with.
  // A browser skips a `-->` between rules, so an `@import` after one would load; no selector holds a `url(`.
  const plain = cssPlain(selector)
  if (!selector || selector.includes('<') || selector.includes('-->') || /url\s*\(/.test(plain) || !balanced(selector) || /:host|::slotted|::part/.test(plain)) {
    removed.css++
    return undefined
  }
  const body = sanitizeCssDeclarations(block, removed)
  return body ? `${selector}{${body}}` : undefined
}

/** A stylesheet kept to the allowlist. */
export function sanitizeCss(text: string, removed: HtmlRemoved = emptyRemoved()): string {
  const r = new CssReader(text)
  const out: string[] = []
  while (!r.done) {
    r.skipSpace()
    if (r.done) break
    if (r.s[r.i] === '@') {
      r.i++
      const name = r.until(' \t\n\r\f{;(').toLowerCase()
      const prelude = r.until('{;').trim()
      const hasBlock = r.s[r.i] === '{'
      const block = hasBlock ? r.block() : (r.i++, '')
      const base = name.replace(/^-(webkit|moz|ms|o)-/, '')
      if (base === 'font-face') removed.fonts++
      else if (base === 'import') {
        if (/font/i.test(prelude)) removed.fonts++
        else removed.css++
      } else if (!CSS_AT_RULES.has(base) || !hasBlock || cssValueRefused(prelude)) removed.css++
      else {
        const inner = base === 'keyframes' ? sanitizeKeyframes(block, removed) : sanitizeCss(block, removed)
        if (inner) out.push(`@${name} ${prelude}{${inner}}`)
      }
      continue
    }
    const selector = r.until('{').trim()
    if (r.done) {
      if (selector) removed.css++
      break
    }
    const rule = sanitizeRule(selector, r.block(), removed)
    if (rule) out.push(rule)
  }
  return out.join('\n')
}

function sanitizeKeyframes(text: string, removed: HtmlRemoved): string {
  const r = new CssReader(text)
  const out: string[] = []
  while (!r.done) {
    r.skipSpace()
    if (r.done) break
    const selector = r.until('{').trim()
    if (r.done) break
    const rule = sanitizeRule(selector, r.block(), removed)
    if (rule) out.push(rule)
  }
  return out.join('')
}

/**
 * A `<style>`'s stylesheet with its `media` condition kept as an `@media` rule, so a print-only sheet stays print-only.
 * The condition is checked as any `@media` prelude is.
 */
export function styleText(css: string, media: string | undefined): string {
  const condition = media?.trim()
  return condition && condition.toLowerCase() !== 'all' ? `@media ${condition}{${css}\n}` : css
}

/** A link's address, if it may stay: one of the allowed schemes, or a place in the page. */
function allowedHref(value: string): string | undefined {
  const href = value.trim()
  if (href.startsWith('#')) return href
  const scheme = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(href.replace(/[\u0000- ]/g, ''))
  return scheme && HTML_ALLOWLIST.linkSchemes.includes(`${scheme[1].toLowerCase()}:`) ? href : undefined
}

const isCode = (name: string, value: string) => /^on/i.test(name) || /^\s*javascript:/i.test(value.replace(/[\u0000- ]/g, ''))

function sanitizeAttributes(node: HtmlElement, options: SanitizeOptions, removed: HtmlRemoved): Record<string, string> | undefined {
  const out: Record<string, string> = {}
  const svg = node.ns === 'svg'
  const own = svg ? undefined : HTML_ALLOWLIST.attributes[node.name]
  for (const [rawName, value] of Object.entries(node.attrs)) {
    const name = rawName === 'xlink:href' ? 'href' : rawName
    if ((name === SIGNAL_HINT || name === COMMENT_HINT) && options.hints) {
      out[name] = value
      continue
    }
    if (isCode(name, value)) {
      removed.scripts++
      continue
    }
    if (name === BLOCK_ATTRIBUTE) {
      if (isHtmlBlock(node)) out[name] = value
      continue
    }
    if (name === 'style') {
      const style = sanitizeCssDeclarations(value, removed)
      if (style) out.style = style
      continue
    }
    const allowed =
      GLOBAL_ATTRS.has(name) || /^aria-[a-z]+(-[a-z]+)*$/.test(name) || (svg ? SVG_ATTRS.has(name) : (own ?? []).includes(name))
    if (!allowed) {
      removed.attributes++
      continue
    }
    if (name === 'href') {
      const href = svg ? (value.trim().startsWith('#') ? value.trim() : undefined) : allowedHref(value)
      if (href === undefined) removed.attributes++
      else out.href = href
      continue
    }
    if (name === 'src') {
      if (options.picture?.(value)) out.src = value
      else return undefined
      continue
    }
    // An SVG attribute is read as CSS, escapes and all: held to the same check as a declaration.
    const refused = svg ? cssValueRefused(value) : undefined
    if (refused === 'picture') {
      removed.pictures++
      continue
    }
    if (refused) {
      removed.attributes++
      continue
    }
    out[name] = value
  }
  return out
}

/**
 * A parsed body kept to the allowlist (§13.7): scripts, outside fonts and outside pictures gone, every attribute and
 * CSS declaration on the lists, `<style>` elements taken out of the content into `styles`. An element the lists do
 * not know is dropped and its children kept; one they drop whole goes with its content, and a part that needed a
 * script or an outside source to draw leaves a placeholder.
 */
export function sanitizeHtml(nodes: readonly HtmlNode[], options: SanitizeOptions = {}): SanitizedHtml {
  const removed = emptyRemoved()
  const styles: string[] = []
  const walk = (list: readonly HtmlNode[], inSvg: boolean): HtmlNode[] => {
    const out: HtmlNode[] = []
    for (const node of list) {
      if (node.type === 'text') {
        out.push(node)
        continue
      }
      const name = node.name
      if (name === 'style') {
        const css = sanitizeCss(styleText(node.children.map((c) => (c.type === 'text' ? c.text : '')).join(''), node.attrs.media), removed)
        if (css) styles.push(css)
        continue
      }
      const svg = node.ns === 'svg'
      const kept = svg ? name === 'svg' || (inSvg && SVG.has(name)) : !node.ns && (BLOCKS.has(name) || INLINE.has(name))
      if (!kept) {
        if (name === 'script') removed.scripts++
        else if (name === 'link') {
          if (/stylesheet/i.test(node.attrs.rel ?? '')) removed.fonts++
        } else if (LOST.has(name)) removed.lost.push(name)
        else if (DROP_WHOLE.has(name) || (svg && name === 'image')) count(removed, name)
        else {
          count(removed, name)
          out.push(...walk(node.children, inSvg || svg))
          continue
        }
        if (LOST.has(name)) out.push({ type: 'element', name: 'div', attrs: { [LOST_ATTRIBUTE]: name }, children: [] })
        continue
      }
      const attrs = sanitizeAttributes(node, options, removed)
      if (!attrs) {
        // A picture not from the file store.
        removed.pictures++
        continue
      }
      out.push({ type: 'element', name, ...(node.ns ? { ns: node.ns } : {}), attrs, children: walk(node.children, inSvg || svg) })
    }
    return out
  }
  const kept = walk(nodes, false)
  return { styles, nodes: kept, removed }
}

// ---------------------------------------------------------------------------
// Text and blocks
// ---------------------------------------------------------------------------

/** Where a hinted element's words sit in its block's text, found while the text is read. */
export interface HtmlHint {
  element: HtmlElement
  /** The block the element is in (itself, when it is a block). */
  block: HtmlElement
  /** Offsets into the block's text, when the element is inside the block rather than the block itself. */
  start?: number
  end?: number
}

/** Elements whose text is not part of a block's text. */
const NO_TEXT = set(['desc', 'title'])

/**
 * One stretch of a block's own text, between its child blocks, read as §13.7 says: text nodes only; outside `pre`,
 * every run of ASCII whitespace is one space; `<br>` is a line break, with no space beside it; no space or break at
 * either end.
 */
class TextRun {
  out = ''
  private pending = false
  private opening: { hint: HtmlHint }[] = []
  constructor(readonly pre: boolean) {}
  /** Starts a hinted element: its start is where its first character lands. */
  open(hint: HtmlHint) {
    this.opening.push({ hint })
  }
  close(hint: HtmlHint) {
    this.opening = this.opening.filter((o) => o.hint !== hint)
    if (hint.start !== undefined) hint.end = this.out.length
  }
  private put(ch: string) {
    if (this.pending) {
      this.out += ' '
      this.pending = false
    }
    for (const { hint } of this.opening) hint.start = this.out.length
    this.opening = []
    this.out += ch
  }
  text(text: string) {
    if (this.pre) {
      for (const ch of text) this.put(ch)
      return
    }
    for (const ch of text) {
      if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f') {
        if (this.out !== '' && !this.out.endsWith('\n')) this.pending = true
      } else this.put(ch)
    }
  }
  br() {
    if (this.pre) {
      this.put('\n')
      return
    }
    this.pending = false
    if (this.out !== '') {
      for (const { hint } of this.opening) hint.start = this.out.length
      this.opening = []
      this.out += '\n'
    }
  }
  /** The run's text, with no break left at its end; hints that end past it are brought back. */
  finish(hints: HtmlHint[]): string {
    const text = this.pre ? this.out : this.out.replace(/\n+$/, '')
    for (const h of hints) {
      if (h.start !== undefined && h.start > text.length) h.start = text.length
      if (h.end !== undefined && h.end > text.length) h.end = text.length
    }
    return text
  }
}

/**
 * The body seen as §13.3 blocks (§13.7): a block for every element the allowlist names one, its `id` its
 * `data-block` (empty when it has none yet), its type its element name. A block's text is its own text, in runs
 * between its child blocks, and its child blocks' text, joined by `\n` in document order: a block with no child
 * blocks holds its text as one inline run; one with both holds each run of its own as a block with no id. The text
 * is read from the tree, never from the drawn page.
 *
 * `hints` collects the elements carrying `data-signal` or `data-comment`, with where their words sit in their
 * block's text (§13.6's offsets, into {@link inlineTextOf} of that block).
 */
export function htmlBlockDocument(nodes: readonly HtmlNode[], hints?: HtmlHint[]): BlockDocument {
  const top = buildContent(nodes, undefined, false, hints)
  return { type: 'doc', content: top.content }
}

function hasHint(node: HtmlElement): boolean {
  return node.attrs[SIGNAL_HINT] !== undefined || node.attrs[COMMENT_HINT] !== undefined
}

function buildContent(
  children: readonly HtmlNode[],
  owner: HtmlElement | undefined,
  pre: boolean,
  hints: HtmlHint[] | undefined,
): { content: Block[] } & { runs: { block: Block; hints: HtmlHint[] }[] } {
  const items: Block[] = []
  const runs: { block: Block; hints: HtmlHint[] }[] = []
  let run = new TextRun(pre)
  let runHints: HtmlHint[] = []
  const flush = () => {
    const text = run.finish(runHints)
    if (text !== '') {
      const block: Block = { type: '#text', id: '', content: [{ type: 'text', text }] }
      items.push(block)
      runs.push({ block, hints: runHints })
    }
    run = new TextRun(pre)
    runHints = []
  }
  const inline = (list: readonly HtmlNode[], inPre: boolean) => {
    for (const node of list) {
      if (node.type === 'text') {
        run.text(node.text)
        continue
      }
      if (isHtmlBlock(node) && !(owner?.name === 'svg')) {
        flush()
        items.push(buildBlock(node, inPre, hints))
        continue
      }
      if (node.name === 'br') {
        run.br()
        continue
      }
      if (node.ns === 'svg' && NO_TEXT.has(node.name)) continue
      const hint: HtmlHint | undefined = hints && owner && hasHint(node) ? { element: node, block: owner } : undefined
      if (hint) run.open(hint)
      inline(node.children, inPre)
      if (hint) {
        run.close(hint)
        if (hint.start !== undefined) runHints.push(hint)
      }
    }
  }
  inline(children, pre)
  flush()
  return { content: items, runs }
}

function buildBlock(node: HtmlElement, pre: boolean, hints: HtmlHint[] | undefined): Block {
  const inPre = pre || node.name === 'pre'
  const { content, runs } = buildContent(node.children, node, inPre, hints)
  const id = node.attrs[BLOCK_ATTRIBUTE] ?? ''
  if (hints && hasHint(node)) hints.push({ element: node, block: node })
  const block: Block = { type: node.name, id }
  if (content.length === 1 && content[0].type === '#text' && content[0].id === '') {
    block.content = content[0].content
  } else if (content.length > 0) block.content = content
  if (hints) {
    // Offsets into the block's whole text: the runs and child blocks before each run, joined by `\n`.
    const texts = content.map(textOf)
    for (const r of runs) {
      const index = content.indexOf(r.block)
      const base = index === 0 ? 0 : texts.slice(0, index).join('\n').length + 1
      for (const h of r.hints) {
        h.start = (h.start ?? 0) + base
        h.end = (h.end ?? 0) + base
        hints.push(h)
      }
    }
  }
  return block
}

/** {@link inlineTextOf}, here to avoid a cycle: a block's text, its children's joined by `\n`. */
function textOf(block: Block): string {
  if (!Array.isArray(block.content)) return ''
  if (block.content.every((n) => (n as { type?: string }).type === 'text')) {
    return (block.content as { text?: string }[]).map((n) => n.text ?? '').join('')
  }
  return (block.content as Block[]).map(textOf).join('\n')
}

/** A block element's text (§13.7), as {@link htmlBlockDocument} reads it. */
export function htmlBlockText(block: HtmlElement): string {
  return textOf(buildBlock(block, block.name === 'pre', undefined))
}

/** Every block element of a body, in document order. */
export function htmlBlocks(nodes: readonly HtmlNode[]): HtmlElement[] {
  const out: HtmlElement[] = []
  const walk = (list: readonly HtmlNode[], inSvg: boolean) => {
    for (const node of list) {
      if (node.type !== 'element') continue
      if (!inSvg && isHtmlBlock(node)) out.push(node)
      walk(node.children, inSvg || node.ns === 'svg')
    }
  }
  walk(nodes, false)
  return out
}

// ---------------------------------------------------------------------------
// Writing it out
// ---------------------------------------------------------------------------

const escapeText = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/ /g, '&nbsp;')
const escapeAttr = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

/**
 * The stored fragment (§13.7): each stylesheet in a `<style>`, then the content. Built from the tree, so nothing in a
 * text or an attribute can open an element.
 */
export function serializeHtml(html: { styles: readonly string[]; nodes: readonly HtmlNode[] }): string {
  const parts: string[] = html.styles.map((css) => `<style>${css.replace(/<\/(style)/gi, '<\\/$1')}</style>`)
  const write = (node: HtmlNode, pre: boolean): string => {
    if (node.type === 'text') return escapeText(node.text)
    const attrs = Object.entries(node.attrs)
      .map(([k, v]) => ` ${k}="${escapeAttr(v)}"`)
      .join('')
    if (!node.ns && VOID.has(node.name)) return `<${node.name}${attrs}>`
    const inPre = pre || node.name === 'pre'
    // A parser drops one newline straight after `<pre>`: give it one to drop.
    const lead = node.name === 'pre' && node.children[0]?.type === 'text' && node.children[0].text.startsWith('\n') ? '\n' : ''
    return `<${node.name}${attrs}>${lead}${node.children.map((c) => write(c, inPre)).join('')}</${node.name}>`
  }
  parts.push(html.nodes.map((n) => write(n, false)).join(''))
  return parts.join('')
}

/** A browser node, as much of one as {@link htmlNodesFromDom} reads. */
export interface DomLikeNode {
  nodeType: number
  localName?: string | null
  namespaceURI?: string | null
  data?: string
  attributes?: ArrayLike<{ name: string; value: string }>
  childNodes: ArrayLike<DomLikeNode>
  content?: DomLikeNode
}

/** A browser's parsed nodes (`DOMParser`, a `<template>`'s content) as {@link HtmlNode}s, for a reader. */
export function htmlNodesFromDom(nodes: ArrayLike<DomLikeNode>): HtmlNode[] {
  const out: HtmlNode[] = []
  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i]
    if (node.nodeType === 3) out.push({ type: 'text', text: node.data ?? '' })
    else if (node.nodeType === 1 && node.localName) {
      const attrs: Record<string, string> = {}
      for (let j = 0; j < (node.attributes?.length ?? 0); j++) {
        const a = node.attributes![j]
        attrs[a.name] = a.value
      }
      const ns = node.namespaceURI === 'http://www.w3.org/2000/svg' ? 'svg' : node.namespaceURI === 'http://www.w3.org/1998/Math/MathML' ? 'math' : undefined
      out.push({ type: 'element', name: node.localName, ...(ns ? { ns } : {}), attrs, children: htmlNodesFromDom(node.childNodes) })
    }
  }
  return out
}
