/**
 * `estiva-html-1`'s allowlist (SPEC §13.7): the elements, attributes and CSS an
 * HTML body may keep. This file is the reference copy; estiva-docs publishes it
 * as `protocol/estiva-html-1.json`, printed by `scripts/emit-html-allowlist.mjs`.
 *
 * `version` counts changes to the list. The format's name stays `estiva-html-1`
 * while the list only widens or narrows: a reader applies the list it knows and
 * drops what that list does not hold (keeping an unknown element's text), so an
 * older reader draws a newer body less richly, never unsafely. A change to which
 * elements are blocks, or to how a block's text is read, is `estiva-html-2`.
 *
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/an-ai-made-page-is-a-document-with-blocks-a-person-can-mark.md
 */

export const HTML_FORMAT = 'estiva-html-1'

export const HTML_ALLOWLIST = {
  format: HTML_FORMAT,
  version: 1,
  /**
   * Elements that are blocks: each carries a `data-block` id, by its name alone,
   * never by how it is drawn. Every other kept element is inline and never does.
   */
  blocks: [
    'address', 'article', 'aside', 'blockquote', 'caption', 'dd', 'details', 'div', 'dl', 'dt', 'figcaption', 'figure',
    'footer', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'header', 'hgroup', 'hr', 'li', 'main', 'nav', 'ol', 'p', 'pre',
    'section', 'summary', 'svg', 'table', 'td', 'th', 'tr', 'ul',
  ],
  /** Inline elements, and table parts that only group rows or columns. */
  inline: [
    'a', 'abbr', 'b', 'bdi', 'bdo', 'br', 'cite', 'code', 'col', 'colgroup', 'data', 'del', 'dfn', 'em', 'i', 'img',
    'ins', 'kbd', 'mark', 'q', 's', 'samp', 'small', 'span', 'strong', 'sub', 'sup', 'tbody', 'tfoot', 'thead', 'time',
    'u', 'var', 'wbr',
  ],
  /** The SVG subset, kept only inside an `svg`. No `script`, `foreignObject`, `image` or outside `href`. */
  svg: [
    'circle', 'clipPath', 'defs', 'desc', 'ellipse', 'g', 'line', 'linearGradient', 'marker', 'mask', 'path', 'pattern',
    'polygon', 'polyline', 'radialGradient', 'rect', 'stop', 'symbol', 'text', 'textPath', 'title', 'tspan', 'use',
  ],
  /** Dropped with everything inside them. Any other element not listed is dropped and its children kept. */
  dropWhole: [
    'audio', 'base', 'button', 'canvas', 'datalist', 'embed', 'foreignObject', 'form', 'frame', 'frameset', 'head', 'iframe',
    'image', 'input', 'link', 'meta', 'noscript', 'object', 'option', 'optgroup', 'output', 'picture', 'portal',
    'script', 'select', 'slot', 'source', 'template', 'textarea', 'title', 'track', 'video',
  ],
  /**
   * Dropped wholes a reader marks with a placeholder, `<div data-lost="<name>">`: a part that needed a script or an
   * outside source to draw.
   */
  lost: ['audio', 'canvas', 'embed', 'iframe', 'object', 'video'],
  /** Attributes any kept element may carry. `aria-*` are kept as well. */
  globalAttributes: ['class', 'data-block', 'data-lost', 'dir', 'hidden', 'id', 'lang', 'role', 'style', 'title'],
  /** Attributes per element, besides the global ones. */
  attributes: {
    a: ['href'],
    abbr: ['title'],
    col: ['span'],
    colgroup: ['span'],
    data: ['value'],
    details: ['open'],
    img: ['alt', 'height', 'src', 'width'],
    li: ['value'],
    ol: ['reversed', 'start', 'type'],
    td: ['colspan', 'headers', 'rowspan'],
    th: ['abbr', 'colspan', 'headers', 'rowspan', 'scope'],
    time: ['datetime'],
  } as Record<string, string[]>,
  /** Attributes any SVG element may carry. A value with `url(` keeps only `url(#…)`. */
  svgAttributes: [
    'clip-path', 'clip-rule', 'clipPathUnits', 'cx', 'cy', 'd', 'display', 'dominant-baseline', 'dx', 'dy', 'fill',
    'fill-opacity', 'fill-rule', 'font-family', 'font-size', 'font-style', 'font-weight', 'fx', 'fy', 'gradientTransform',
    'gradientUnits', 'height', 'href', 'letter-spacing', 'marker-end', 'marker-mid', 'marker-start', 'markerHeight',
    'markerUnits', 'markerWidth', 'mask', 'maskContentUnits', 'maskUnits', 'offset', 'opacity', 'orient',
    'patternContentUnits', 'patternTransform', 'patternUnits', 'points', 'preserveAspectRatio', 'r', 'refX', 'refY',
    'rotate', 'rx', 'ry', 'spreadMethod', 'startOffset', 'stop-color', 'stop-opacity', 'stroke', 'stroke-dasharray',
    'stroke-dashoffset', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit', 'stroke-opacity', 'stroke-width',
    'text-anchor', 'text-decoration', 'textLength', 'transform', 'vector-effect', 'viewBox', 'visibility', 'width', 'x',
    'x1', 'x2', 'y', 'y1', 'y2',
  ],
  /** Where a link may point: these schemes, or `#` within the page. Anything else loses its `href`. */
  linkSchemes: ['http:', 'https:', 'mailto:'],
  /**
   * CSS properties a declaration may set, without a vendor prefix (`-webkit-line-clamp` is read as `line-clamp`).
   * Custom properties (`--name`) are kept too. Any value holding `url(` other than `url(#…)`, `image-set(`, `image(`,
   * `element(` or `expression(` drops the declaration.
   */
  cssProperties: [
    'accent-color', 'align-content', 'align-items', 'align-self', 'animation', 'animation-delay', 'animation-direction',
    'animation-duration', 'animation-fill-mode', 'animation-iteration-count', 'animation-name', 'animation-play-state',
    'animation-timing-function', 'aspect-ratio', 'backdrop-filter', 'backface-visibility', 'background',
    'background-attachment', 'background-blend-mode', 'background-clip', 'background-color', 'background-image',
    'background-origin', 'background-position', 'background-position-x', 'background-position-y', 'background-repeat',
    'background-size', 'block-size', 'border', 'border-block', 'border-block-end', 'border-block-start', 'border-bottom',
    'border-bottom-color', 'border-bottom-left-radius', 'border-bottom-right-radius', 'border-bottom-style',
    'border-bottom-width', 'border-collapse', 'border-color', 'border-inline', 'border-inline-end', 'border-inline-start',
    'border-left', 'border-left-color', 'border-left-style', 'border-left-width', 'border-radius', 'border-right',
    'border-right-color', 'border-right-style', 'border-right-width', 'border-spacing', 'border-style', 'border-top',
    'border-top-color', 'border-top-left-radius', 'border-top-right-radius', 'border-top-style', 'border-top-width',
    'border-width', 'bottom', 'box-decoration-break', 'box-orient', 'box-shadow', 'box-sizing', 'break-after',
    'break-before', 'break-inside', 'caption-side', 'caret-color', 'clear', 'clip-path', 'color', 'color-scheme',
    'column-count', 'column-fill', 'column-gap', 'column-rule', 'column-rule-color', 'column-rule-style',
    'column-rule-width', 'column-span', 'column-width', 'columns', 'contain', 'content', 'counter-increment',
    'counter-reset', 'counter-set', 'cursor', 'direction', 'display', 'empty-cells', 'fill', 'fill-opacity', 'fill-rule',
    'filter', 'flex', 'flex-basis', 'flex-direction', 'flex-flow', 'flex-grow', 'flex-shrink', 'flex-wrap', 'float', 'font',
    'font-family', 'font-feature-settings', 'font-kerning', 'font-size', 'font-size-adjust', 'font-smoothing',
    'font-stretch', 'font-style', 'font-synthesis', 'font-variant', 'font-variant-caps', 'font-variant-ligatures',
    'font-variant-numeric', 'font-variation-settings', 'font-weight', 'gap', 'grid', 'grid-area', 'grid-auto-columns',
    'grid-auto-flow', 'grid-auto-rows', 'grid-column', 'grid-column-end', 'grid-column-gap', 'grid-column-start',
    'grid-gap', 'grid-row', 'grid-row-end', 'grid-row-gap', 'grid-row-start', 'grid-template', 'grid-template-areas',
    'grid-template-columns', 'grid-template-rows', 'height', 'hyphens', 'image-rendering', 'inline-size', 'inset',
    'inset-block', 'inset-block-end', 'inset-block-start', 'inset-inline', 'inset-inline-end', 'inset-inline-start',
    'isolation', 'justify-content', 'justify-items', 'justify-self', 'left', 'letter-spacing', 'line-break', 'line-clamp',
    'line-height', 'list-style', 'list-style-position', 'list-style-type', 'margin', 'margin-block', 'margin-block-end',
    'margin-block-start', 'margin-bottom', 'margin-inline', 'margin-inline-end', 'margin-inline-start', 'margin-left',
    'margin-right', 'margin-top', 'marker', 'marker-end', 'marker-mid', 'marker-start', 'max-block-size', 'max-height',
    'max-inline-size', 'max-width', 'min-block-size', 'min-height', 'min-inline-size', 'min-width', 'mix-blend-mode',
    'object-fit', 'object-position', 'opacity', 'order', 'orphans', 'outline', 'outline-color', 'outline-offset',
    'outline-style', 'outline-width', 'overflow', 'overflow-wrap', 'overflow-x', 'overflow-y', 'padding', 'padding-block',
    'padding-block-end', 'padding-block-start', 'padding-bottom', 'padding-inline', 'padding-inline-end',
    'padding-inline-start', 'padding-left', 'padding-right', 'padding-top', 'page-break-after', 'page-break-before',
    'page-break-inside', 'paint-order', 'place-content', 'place-items', 'place-self', 'position', 'quotes', 'right',
    'rotate', 'row-gap', 'scale', 'scroll-margin', 'scroll-margin-top', 'shape-rendering', 'stop-color', 'stop-opacity',
    'stroke', 'stroke-dasharray', 'stroke-dashoffset', 'stroke-linecap', 'stroke-linejoin', 'stroke-miterlimit',
    'stroke-opacity', 'stroke-width', 'tab-size', 'table-layout', 'text-align', 'text-align-last', 'text-anchor',
    'text-decoration', 'text-decoration-color', 'text-decoration-line', 'text-decoration-skip-ink',
    'text-decoration-style', 'text-decoration-thickness', 'text-emphasis', 'text-indent', 'text-orientation',
    'text-overflow', 'text-rendering', 'text-shadow', 'text-size-adjust', 'text-transform', 'text-underline-offset',
    'text-underline-position', 'text-wrap', 'top', 'transform', 'transform-box', 'transform-origin', 'transform-style',
    'transition', 'transition-delay', 'transition-duration', 'transition-property', 'transition-timing-function',
    'translate', 'unicode-bidi', 'user-select', 'vector-effect', 'vertical-align', 'visibility', 'white-space', 'widows',
    'width', 'will-change', 'word-break', 'word-spacing', 'word-wrap', 'writing-mode', 'z-index',
  ],
  /** `position` values kept: never `fixed` or `sticky`, which draw over the app around the page. */
  cssPositions: ['absolute', 'relative', 'static'],
  /** At-rules kept; their contents are filtered by the same rules. Every other at-rule is dropped whole. */
  cssAtRules: ['keyframes', 'media', 'supports'],
}

export type HtmlAllowlist = typeof HTML_ALLOWLIST
