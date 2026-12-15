/**
 * `@estiva-app/protocol/artifact-save`: an Artifact's save from a page's HTML
 * text, parsed as a browser parses it (parse5, the HTML standard's parser).
 *
 * Its own entry point, so an app that only reads Artifacts never loads a parser:
 * a reader parses with the browser's `DOMParser` and uses `htmlNodesFromDom`.
 * Miky, 2026-12-15 (kickoff of "An Artifact keeps a page's look, never its
 * scripts"): parse5 may be the package's dependency, kept to this entry point.
 */
import { parse, parseFragment } from 'parse5'
import { planArtifactSave, type ArtifactPrior, type ArtifactSavePlan } from './artifact.js'
import { styleText, type HtmlNode } from './html.js'

export * from './artifact.js'

type P5Node = {
  nodeName: string
  tagName?: string
  value?: string
  namespaceURI?: string
  attrs?: { name: string; value: string; prefix?: string }[]
  childNodes?: P5Node[]
  content?: P5Node
}

const SVG_NS = 'http://www.w3.org/2000/svg'
const MATH_NS = 'http://www.w3.org/1998/Math/MathML'

function convert(nodes: readonly P5Node[] | undefined): HtmlNode[] {
  const out: HtmlNode[] = []
  for (const node of nodes ?? []) {
    if (node.nodeName === '#text') out.push({ type: 'text', text: node.value ?? '' })
    else if (node.tagName) {
      const attrs: Record<string, string> = {}
      for (const a of node.attrs ?? []) attrs[a.prefix ? `${a.prefix}:${a.name}` : a.name] = a.value
      const ns = node.namespaceURI === SVG_NS ? 'svg' : node.namespaceURI === MATH_NS ? 'math' : undefined
      out.push({ type: 'element', name: node.tagName, ...(ns ? { ns } : {}), attrs, children: convert(node.childNodes) })
    }
  }
  return out
}

const child = (node: P5Node | undefined, name: string) => node?.childNodes?.find((c) => c.tagName === name)
const textIn = (node: P5Node): string =>
  node.nodeName === '#text' ? (node.value ?? '') : (node.childNodes ?? []).map(textIn).join('')

/** A page's parts: the body's content, the head's stylesheets, and its title (`<title>`, else its first `<h1>`). */
export function parseArtifactPage(html: string): { nodes: HtmlNode[]; styles: string[]; title?: string } {
  const doc = parse(html) as unknown as P5Node
  const root = child(doc, 'html')
  const head = child(root, 'head')
  const body = child(root, 'body')
  const styles = (head?.childNodes ?? [])
    .filter((c) => c.tagName === 'style')
    .map((c) => styleText(textIn(c), c.attrs?.find((a) => a.name === 'media')?.value))
  let title: string | undefined
  const find = (node: P5Node, name: string): P5Node | undefined => {
    if (node.tagName === name) return node
    for (const c of node.childNodes ?? []) {
      const hit = find(c, name)
      if (hit) return hit
    }
    return undefined
  }
  // The head's `<title>`: one in the body is a drawing's tooltip.
  const named = (head ? find(head, 'title') : undefined) ?? (body ? find(body, 'h1') : undefined)
  if (named) title = textIn(named).replace(/\s+/g, ' ').trim() || undefined
  // The head's scripts and stylesheet links go through the save too, so what it removed counts them.
  const loads = (head?.childNodes ?? []).filter((c) => c.tagName === 'script' || c.tagName === 'link')
  return { nodes: [...convert(loads), ...convert(body?.childNodes)], styles, ...(title ? { title } : {}) }
}

/** A stored body, parsed as the fragment it is. */
export function parseArtifactBody(body: string): HtmlNode[] {
  return convert((parseFragment(body) as unknown as P5Node).childNodes)
}

/**
 * The save of a page given as HTML text: {@link planArtifactSave} over it, with the stored body (`prior.body`) for a
 * new version. `title` is the page's own, for a new Artifact.
 */
export function planArtifactSaveFromHtml(
  html: string,
  prior: Omit<ArtifactPrior, 'nodes'> & { body?: string } = {},
  options: { picture?: (src: string) => boolean } = {},
): ArtifactSavePlan & { title?: string } {
  const page = parseArtifactPage(html)
  const { body, ...rest } = prior
  const plan = planArtifactSave(
    { nodes: page.nodes, styles: page.styles, picture: options.picture },
    { ...rest, ...(body !== undefined ? { nodes: parseArtifactBody(body) } : {}) },
  )
  return { ...plan, ...(page.title ? { title: page.title } : {}) }
}
