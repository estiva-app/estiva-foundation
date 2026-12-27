/**
 * An Artifact's save — SPEC §13.7. What is stored, what becomes a signal or a
 * comment, and what a new version must not undo, read off the plan a writer
 * puts on the wire.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { resolveBlockRun, htmlBlockDocument, inlineTextOf, quoteOf, blockRunOf, markHighlightEvent, resolveCommentAnchor } from '../dist/index.js'
import {
  planArtifactSaveFromHtml,
  parseArtifactBody,
  artifactRootEvent,
  artifactSignalMark,
} from '../dist/artifact-save.js'
import { sanitizeCss } from '../dist/index.js'

const ok = (plan: ReturnType<typeof planArtifactSaveFromHtml>) => {
  if (!plan.ok) throw new Error(`refused: ${plan.reason}`)
  return plan
}

const page = (body: string, head = '') => `<!doctype html><html><head>${head}</head><body>${body}</body></html>`

/** The stored body's blocks, by their text: what a reader resolves anchors against. */
const blocksOf = (body: string) => htmlBlockDocument(parseArtifactBody(body))
const idOfText = (body: string, text: string) => {
  const found: string[] = []
  const walk = (list: { id: string; type: string; content?: unknown }[]) => {
    for (const b of list) {
      if (b.id && inlineTextOf(b as never) === text) found.push(b.id)
      if (Array.isArray(b.content) && b.content.some((c: { type?: string }) => c.type !== 'text')) walk(b.content as never)
    }
  }
  walk(blocksOf(body).content as never)
  assert.equal(found.length, 1, `one block reads "${text}"`)
  return found[0]
}

describe('the save keeps a page\'s look and never its scripts', () => {
  it('drops scripts, handlers and javascript: links, and says how many', () => {
    const plan = ok(planArtifactSaveFromHtml(page(
      '<p onclick="steal()">Hi <a href="javascript:alert(1)">there</a></p><script>alert(1)</script><a href="https://estiva.app">site</a>',
    )))
    assert.doesNotMatch(plan.body, /script|onclick|javascript|alert/i)
    assert.match(plan.body, /<a href="https:\/\/estiva.app">site<\/a>/)
    assert.equal(plan.removed.scripts, 3)
  })

  it('keeps the page\'s own styles and drops outside fonts and pictures', () => {
    const plan = ok(planArtifactSaveFromHtml(page(
      '<div class="card" style="color:#141413;background:url(https://evil.example/x.png);position:fixed"><img src="https://evil.example/a.png" alt="a">Text</div>',
      '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter"><style>@import url(https://fonts.example/a.css);@font-face{font-family:X;src:url(https://x/x.woff)}.card{padding:12px;--accent:#d97757;border:1px solid var(--accent)} svg .bar{fill:url(#grad)}</style>',
    )))
    assert.match(plan.body, /\.card\{padding:12px;--accent:#d97757;border:1px solid var\(--accent\)\}/)
    assert.match(plan.body, /fill:url\(#grad\)/)
    assert.match(plan.body, /style="color:#141413"/)
    assert.doesNotMatch(plan.body, /evil|fonts\.|@import|@font-face|fixed|<img/)
    assert.equal(plan.removed.fonts, 3)
    assert.equal(plan.removed.pictures, 2)
  })

  it('cannot be made to end its stylesheet or open an element from inside a text or an attribute', () => {
    const plan = ok(planArtifactSaveFromHtml(page(
      '<style>p{content:"</style><script>x()</script>"}</style><p title="&quot;><script>x()</script>" aria-a&quot;b="1">&lt;script&gt;</p>',
    )))
    const again = planArtifactSaveFromHtml(page(plan.body))
    assert.equal(ok(again).body, plan.body, 'the stored body reads back as itself')
    assert.doesNotMatch(plan.body, /<script/)
    assert.match(plan.body, /&lt;script&gt;/)
  })

  it('leaves a placeholder where a part needed a script to draw', () => {
    const plan = ok(planArtifactSaveFromHtml(page('<p>Chart:</p><canvas id="c"></canvas>')))
    assert.match(plan.body, /<div data-block="[^"]+" data-lost="canvas"><\/div>/)
    assert.deepEqual(plan.removed.lost, ['canvas'])
  })

  it('keeps an inline drawing with its local gradient, and nothing it would fetch', () => {
    const plan = ok(planArtifactSaveFromHtml(page(
      '<svg viewBox="0 0 10 10"><defs><linearGradient id="g"><stop offset="0" stop-color="red"/></linearGradient></defs><rect fill="url(#g)" width="5" height="5"/><image href="https://x/y.png"/><use href="https://x/s.svg#a"/><foreignObject><p>x</p></foreignObject><text x="1" y="5">Label</text></svg>',
    )))
    assert.match(plan.body, /<rect fill="url\(#g\)"/)
    assert.doesNotMatch(plan.body, /image|foreignObject|https:\/\/x/)
    assert.equal(inlineTextOf(plan.blocks.content[0] as never), 'Label')
  })

  it('refuses a page over what one save can carry, and says why', () => {
    const plan = planArtifactSaveFromHtml(page(`<pre>${'x'.repeat(520_000)}</pre>`))
    assert.equal(plan.ok, false)
    assert.match((plan as { reason: string }).reason, /512 KB/)
  })
})

describe('every block gets a stable id', () => {
  it('puts a valid, unique id on each block and none on inline elements', () => {
    const plan = ok(planArtifactSaveFromHtml(page(
      '<section data-block="s1"><h2 data-block="s1">Title</h2><p data-block="bad id!">One <b>bold</b></p><ul><li>a</li><li>b</li></ul></section>',
    )))
    const ids = [...plan.body.matchAll(/data-block="([^"]+)"/g)].map((m) => m[1])
    assert.equal(ids.length, 6)
    assert.equal(new Set(ids).size, 6)
    assert.equal(ids[0], 's1', 'the first holder of an id keeps it')
    for (const id of ids) assert.match(id, /^[A-Za-z0-9_-]{1,64}$/)
    assert.doesNotMatch(plan.body, /<b data-block/)
  })

  it('reads a block\'s text from the tree: one space per run of whitespace, a line per <br>, pre as written', () => {
    const plan = ok(planArtifactSaveFromHtml(page('<p>\n  Two   words <br>\n next </p><pre>a  b\n  c</pre><div>Intro <p>inner</p> tail</div>')))
    const [p, pre, div] = plan.blocks.content as never[]
    assert.equal(inlineTextOf(p), 'Two words\nnext')
    assert.equal(inlineTextOf(pre), 'a  b\n  c')
    assert.equal(inlineTextOf(div), 'Intro\ninner\ntail')
  })
})

describe('the maker\'s marks and comments', () => {
  const marked = page(
    '<p>We chose <span data-signal="decision">one relay per company</span> for now.</p>' +
      '<p data-signal="Risk" data-comment="Check with Katerina">The prototype is late.</p>',
  )

  it('turns each mark into a signal and each comment into a comment, and stores neither', () => {
    const plan = ok(planArtifactSaveFromHtml(marked))
    assert.doesNotMatch(plan.body, /data-signal|data-comment/)
    const first = idOfText(plan.body, 'We chose one relay per company for now.')
    const second = idOfText(plan.body, 'The prototype is late.')
    assert.deepEqual(plan.signals.map((s) => [s.word, s.blocks, s.quote?.start]), [
      ['decision', [first], 'one relay per company'],
      ['risk', [second], undefined],
    ])
    assert.equal(plan.comments.length, 1)
    assert.equal(plan.comments[0].text, 'Check with Katerina')
    assert.deepEqual(blockRunOf({ kind: 1111, tags: plan.comments[0].tags }), [second])
    assert.equal(quoteOf({ tags: plan.comments[0].tags }), undefined, 'a whole block quotes no words')
  })

  it('titles a marked block by the lead-in it opens with, alone, and any other block by its own words', () => {
    const plan = ok(planArtifactSaveFromHtml(page(
      '<div data-signal="decision"><strong>Drop the role picker</strong>Everyone gets the default role.</div>' +
        '<section data-signal="risk"><h3>Late</h3><p>it ships after Friday.</p></section>' +
        '<p data-signal="question"><strong>Note:</strong> the export<br>is slow.</p>' +
        '<p data-signal="idea">Keep <b>bold</b>er words and i<b>Phone</b> whole.</p>',
    )))
    assert.deepEqual(plan.signals.map((s) => s.title), [
      'Drop the role picker',
      'Late',
      'Note: the export is slow.',
      'Keep bolder words and iPhone whole.',
    ])
  })

  it('makes a signal the relay takes: pinned to the save, in the Artifact\'s team', () => {
    const plan = ok(planArtifactSaveFromHtml(marked))
    const d = '6f1c1a52-6c1e-4d0f-9a43-2b1c0e2a7c11'
    const team = '05bebd5b-b699-4bd4-af50-f5377df0fd67'
    const artifact = '9b6f0d2e-1a52-4c3e-8f0a-0c2d4e6f8a10'
    const event = markHighlightEvent(artifactSignalMark(plan.signals[0], { d, artifact, team, pin: 'a'.repeat(64) }), 1_765_000_000_000)
    const sources = JSON.parse(event.tags.find((t) => t[0] === 'set' && t[1] === 'sources')![2])
    assert.deepEqual(sources, [{ part: plan.signals[0].blocks, pin: 'a'.repeat(64), quote: { start: 'one relay per company' } }])
    assert.deepEqual(event.tags.find((t) => t[0] === 'o'), ['o', artifact])
    assert.ok(!event.tags.some((t) => t[1] === 'status'), 'no status, as a mark in a Leaf document')
    const root = artifactRootEvent({ d: artifact, team, title: ' Weekly  review ' }, 1_765_000_000_000)
    assert.deepEqual(root.tags.slice(0, 4), [['d', artifact], ['k', 'osnova.artifact'], ['h', team], ['set', 'title', 'Weekly review']])
  })
})

describe('a new version never undoes a review', () => {
  const v1 = page('<h1>Plan</h1><p>First paragraph stays.</p><p data-signal="decision">We ship on Friday.</p><p>Third one.</p>')
  const stored = ok(planArtifactSaveFromHtml(v1))
  const commentOn = idOfText(stored.body, 'Third one.')
  const marked = stored.signals[0].blocks[0]

  it('keeps a comment on its paragraph when Claude rewrites from the stored copy', () => {
    const rewritten = stored.body.replace('First paragraph stays.', 'First paragraph, changed.')
    const v2 = ok(planArtifactSaveFromHtml(page(rewritten), { body: stored.body }))
    const run = resolveBlockRun(v2.blocks, [commentOn])
    assert.equal(run && inlineTextOf(run[0]), 'Third one.')
  })

  it('keeps it too when Claude rewrites from its own copy, with no ids', () => {
    const own = v1.replace('First paragraph stays.', 'First paragraph, changed.')
    const v2 = ok(planArtifactSaveFromHtml(own, { body: stored.body }))
    const run = resolveBlockRun(v2.blocks, [commentOn])
    assert.equal(run && inlineTextOf(run[0]), 'Third one.')
    assert.equal(idOfText(v2.body, 'First paragraph, changed.'), idOfText(stored.body, 'First paragraph stays.'), 'a reworded paragraph keeps its id')
  })

  it('does not mark again a passage whose mark someone removed, or re-sorted', () => {
    const removed = ok(planArtifactSaveFromHtml(v1, { body: stored.body, signals: [{ word: 'decision', blocks: [marked] }] }))
    assert.deepEqual(removed.signals, [])
    const other = ok(planArtifactSaveFromHtml(v1.replace('data-signal="decision"', 'data-signal="concern"'), { body: stored.body, signals: [{ word: 'decision', blocks: [marked] }] }))
    assert.deepEqual(other.signals.map((s) => s.word), ['concern'], 'a new word on the passage is a new signal')
  })

  it('does not leave the same comment twice', () => {
    const withNote = v1.replace('<p>Third one.</p>', '<p data-comment="Is this right?">Third one.</p>')
    const again = ok(planArtifactSaveFromHtml(withNote, { body: stored.body, comments: [{ text: 'Is this right?', blocks: [commentOn] }] }))
    assert.deepEqual(again.comments, [])
  })
})

describe('what review found (CLAUD-2 /land)', () => {
  it('drops a selector that would end a block the reader wraps the styles in', () => {
    const plan = ok(planArtifactSaveFromHtml(page('<p>x</p>', '<style>p{color:red}\n}:host,html{position:absolute;inset:0}\np:not({color:blue}</style>')))
    assert.ok(!plan.body.includes('}:host'), plan.body)
    assert.ok(plan.body.includes('p{color:red}'))
  })

  it('keeps the head stylesheets in their order, and a print-only one print-only', () => {
    const head = '<style>p{color:red}</style><style>p{color:blue}</style><style media="print">nav{display:none}</style>'
    const css = ok(planArtifactSaveFromHtml(page('<p>x</p>', head))).body.split('<p')[0]
    assert.ok(css.indexOf('color:red') < css.indexOf('color:blue'), css)
    assert.match(css, /@media print\{nav\{display:none\}/)
  })

  it('finds an outside picture however the CSS hides it: in a comment across strings, after an escape and a line end, in an SVG attribute', () => {
    const hidden = [
      '<style>p::after{content:"/*" url(https://evil.example/px.png) "*/"}</style><p>x</p>',
      '<p style="--u:&quot;/*&quot; url(https://evil.example/a.png) &quot;*/&quot;;content:var(--u)">x</p>',
      '<p style="background:u\\72&#13;&#10;l(https://evil.example/px.png)">x</p>',
      '<svg><rect width="10" height="10" fill="u\\72 l(https://evil.example/p.svg#a)" mask="u\\72l(https://evil.example/m.png)"/></svg>',
    ]
    for (const body of hidden) {
      const plan = ok(planArtifactSaveFromHtml(page(body)))
      assert.ok(!plan.body.includes('evil.example'), plan.body)
      assert.ok(plan.removed.pictures > 0, body)
    }
  })

  it('keeps no stylesheet text that could close its style element, even inside a comment (6d75ae75 /land)', () => {
    for (const head of [
      '<style media="screen /* </style><img src=x onerror=alert(1)> */">p{color:red}</style>',
      '<style>p{color:red /* </style><img src=x onerror=alert(1)> */}</style>',
    ]) {
      const body = ok(planArtifactSaveFromHtml(page('<p>x</p>', head))).body
      assert.ok(!/onerror|<\\?\/style><img/.test(body), body)
    }
  })

  it('drops a custom property whose name is not a plain name, and keeps the ones that are', () => {
    const odd = 'p{--a":x\n;--b:"} :host{position:fixed} q{--c:"}'
    // The rest stays inside the quotes it was read in: a string, never a rule.
    assert.equal(sanitizeCss(odd), 'p{--b:"} :host{position:fixed} q{--c:"}')
    const css = 'p{--a":x\n;--b/*:1;--c\\;:1;--d(:1;color:red}'
    assert.ok(!/["(\\]|\/\*/.test(sanitizeCss(css)), sanitizeCss(css))
    assert.equal(sanitizeCss(':root{--brand-1:#0a0;--größe:2px;--0:3px}'), ':root{--brand-1:#0a0;--größe:2px;--0:3px}')
  })

  it('drops a value or selector that ends in a backslash, which would swallow the brace after it', () => {
    assert.equal(sanitizeCss('p{--a:x\\ }q{color:red}'), 'q{color:red}')
    assert.equal(sanitizeCss('@media print{p\\ {color:red}}q{color:blue}'), 'q{color:blue}')
    assert.equal(sanitizeCss('.a\\:b{content:"\\201C"}'), '.a\\:b{content:"\\201C"}')
  })

  it('loads no outside stylesheet after a `-->`, which a browser skips', () => {
    assert.equal(sanitizeCss('-->@import "//evil.example/9";p{color:red}q{color:blue}'), 'q{color:blue}')
  })

  it('keeps only a plain url(#id), so nothing hides behind a comment or quote inside a url()', () => {
    for (const css of [
      'p{background:url(#a/*),url(//evil.example/2),url(#*/)}',
      'url(/*){} p{background:url(//evil.example/4)} x(*/){color:red}',
      '@media url(#/*){} p{background:url(//evil.example/5)} @media url(#*/){p{color:red}}',
      'p{background:url("\\\\23/evil.example")}',
      'p{fill:url(#a")}:host{contain:none!important;position:fixed}q{fill:url(#")}',
    ]) {
      assert.ok(!/evil|:host/.test(sanitizeCss(css)), sanitizeCss(css))
    }
    const body = ok(
      planArtifactSaveFromHtml(
        page(
          '<p style="background:url(#a/*),url(//evil.example/3),url(#*/)">x</p><svg><rect mask="url(#a/*),url(//evil.example/6),url(#*/)" fill="url(#ok)"/></svg>',
        ),
      ),
    ).body
    assert.ok(!body.includes('evil'), body)
    assert.ok(body.includes('url(#ok)'), body)
    const kept = 'p{fill:url(#grad-1);clip-path:url("#größe");background:url( \'#a.b\' )}'
    assert.equal(sanitizeCss(kept), kept)
  })

  it('reads a comment as a gap between two words, so an outside picture after one is dropped', () => {
    assert.equal(sanitizeCss('p{background:red/**/image-set("//evil.example/7" 1x);color:red}'), 'p{color:red}')
  })

  it('reads line ends as a browser does, so an escaped CRLF does not end a string early', () => {
    const css = '[a="x\\\r\ny"],p{background:url(//evil.example/13)} q[a="c"\n]{color:red}'
    assert.ok(!sanitizeCss(css).includes('evil'), sanitizeCss(css))
    const fixed = sanitizeCss('p{--x:"a\\\r\nb";position:fixed;--y:"c"\n}')
    assert.ok(!fixed.includes('position'), fixed)
  })

  it("never lets the page style the element a reader clips it with", () => {
    const css = ok(planArtifactSaveFromHtml(page('<p>x</p>', '<style>:host{contain:none!important} :host(*){overflow:visible} ::slotted(*){color:red} p{color:blue}</style>'))).body
    assert.ok(!/:host|slotted/.test(css), css)
    assert.ok(css.includes('p{color:blue}'))
  })

  it("takes the page's title from its head or first heading, never a drawing's tooltip", () => {
    const plan = planArtifactSaveFromHtml(page('<svg><title>Bar: Q3</title></svg><h1>Plan</h1>'))
    assert.equal(plan.title, 'Plan')
  })

  it('says how many marks no passage could hold', () => {
    const plan = ok(planArtifactSaveFromHtml(page('<span data-signal="decision">loose words</span><p><b data-signal="risk">held</b></p>')))
    assert.deepEqual(plan.signals.map((s) => s.word), ['risk'])
    assert.equal(plan.removed.marks, 1)
  })

  it("resolves a comment on an Artifact's paragraph, read as blocks", () => {
    const plan = ok(planArtifactSaveFromHtml(page('<p>One.</p><p data-comment="Why?">Two.</p>')))
    const comment = { kind: 1111, tags: plan.comments[0].tags }
    const anchor = resolveCommentAnchor(comment, blocksOf(plan.body), 'unknown')
    assert.equal(anchor.state, 'resolved')
  })
})
