/**
 * RFC 0.5 §7's URL grammar.
 *
 * `slugify`, `objectRef` and `identifierFromRef` are Peek's (PEE-14), moved
 * here rather than rewritten — so Peek's own cases come with them, and an
 * extraction that quietly changed behaviour would fail here rather than in a
 * link somebody had already shared.
 *
 * `matchObjectUrl` is new, and the cases that matter most are the refusals.
 * §7.2 as originally written told a consumer to ignore everything before the
 * final uuid, which resolves any host's URL as the app's object. The amendment
 * makes the `<type>` segment significant and the host one some app declares
 * (SPEC §7.7, LTX-6), and the tests below are what hold it there.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { slugify, objectRef, identifierFromRef, matchObjectUrl, urlPatternsOf, blockUrlOf } from '../dist/index.js'

const UUID = '9c69f247-be6a-4ae7-9703-71cb971f5f93'
const SHIP = [
  { pattern: 'https://ship.estiva.app/project/<slug>-<d>', kind: 30850 },
  { pattern: 'https://ship.estiva.app/issue/<slug>-<d>', kind: 30851 },
]

describe('slugify', () => {
  it('reduces a title to url-safe words', () => {
    assert.equal(slugify("Peek's Intelligence"), 'peek-s-intelligence')
  })

  it('folds accents rather than dropping the word', () => {
    assert.equal(slugify('Café Münster'), 'cafe-munster')
  })

  it('collapses runs and trims the ends, so a ref never has a double hyphen', () => {
    assert.equal(slugify('  —— Ship // Feedback ——  '), 'ship-feedback')
  })

  it('is empty when a title carries no url-safe characters at all', () => {
    // Not a failure: `objectRef` falls back to the bare identifier, which still
    // resolves. A slug is decoration and may legitimately be absent.
    assert.equal(slugify('日本語'), '')
  })

  it('never ends in a hyphen after truncation', () => {
    // The cut lands mid-word, and a trailing hyphen would put `--` in the ref.
    const long = `${'a'.repeat(59)} tail`
    assert.ok(!slugify(long).endsWith('-'))
  })
})

describe('objectRef', () => {
  it('joins the slug to the identity', () => {
    assert.equal(objectRef(UUID, 'Design review'), `design-review-${UUID}`)
  })

  it('falls back to the bare identity when the title slugs to nothing', () => {
    assert.equal(objectRef(UUID, '日本語'), UUID)
    assert.equal(objectRef(UUID), UUID)
  })
})

describe('identifierFromRef', () => {
  it('reads the identity off the tail, whatever the slug contains', () => {
    // The slug has hyphens, digits and hex in it — everything that would break
    // a parser trying to split the ref into parts rather than read its end.
    assert.equal(identifierFromRef(`ric-7-abc123-def-${UUID}`), UUID)
  })

  it('accepts a bare identity', () => {
    assert.equal(identifierFromRef(UUID), UUID)
  })

  it('lowercases, so a link an email client capitalised still resolves', () => {
    assert.equal(identifierFromRef(UUID.toUpperCase()), UUID)
  })

  it('is null for a ref that carries no identity', () => {
    assert.equal(identifierFromRef('projects'), null)
    assert.equal(identifierFromRef(''), null)
  })

  it('is null for an address, so Peek\'s old long link names no file (LIN-8)', () => {
    assert.equal(identifierFromRef(`30840:${'b'.repeat(64)}:${UUID}`), null)
    assert.equal(identifierFromRef(`30840%3A${'b'.repeat(64)}%3A${UUID}`), null)
  })

  it('is null for a uuid glued to the text before it without the slug\'s hyphen', () => {
    assert.equal(identifierFromRef(`abc${UUID}`), null)
  })
})

describe('matchObjectUrl', () => {
  it('recovers the identity and the kind from a declared shape', () => {
    const found = matchObjectUrl(`https://ship.estiva.app/issue/billing-entry-${UUID}`, SHIP)
    assert.deepEqual(found, { identifier: UUID, by: 'd', kind: 30851 })
  })

  it('reads the kind from the segment that was matched, not from the uuid', () => {
    const found = matchObjectUrl(`https://ship.estiva.app/project/payments-${UUID}`, SHIP)
    assert.equal(found?.kind, 30850)
  })

  it('refuses another host, which is the amendment §7.2 needed', () => {
    // The original wording — ignore everything before the final uuid — resolves
    // this as a Ship issue. It is the reason the sentence was changed.
    assert.equal(matchObjectUrl(`https://evil.example.com/issue/x-${UUID}`, SHIP), null)
  })

  it('refuses a path shape the app never declared', () => {
    assert.equal(matchObjectUrl(`https://ship.estiva.app/person/ana-${UUID}`, SHIP), null)
  })

  it('refuses a directory URL, which names no object', () => {
    assert.equal(matchObjectUrl('https://ship.estiva.app/issues', SHIP), null)
  })

  it('refuses a deeper path that merely starts the same way', () => {
    assert.equal(matchObjectUrl(`https://ship.estiva.app/issue/nested/x-${UUID}`, SHIP), null)
  })

  it('refuses a scheme that is not the web', () => {
    // A `javascript:` URL ending in something uuid-shaped must never reach a
    // relay query, let alone a renderer.
    assert.equal(matchObjectUrl(`javascript:alert(1)//ship.estiva.app/issue/x-${UUID}`, SHIP), null)
    assert.equal(matchObjectUrl(`data:text/html,/issue/x-${UUID}`, SHIP), null)
    // Worth knowing *why* each of these is refused, because it is not the same
    // reason and a control showed it. The two above carry no `://` authority,
    // so they never parse. This one parses and is refused by the scheme
    // comparison against the declared pattern — every pattern an app publishes
    // is `https`. Relaxing the parser's own `https?` restriction fails no test;
    // it is defence in depth, not the rule.
    assert.equal(matchObjectUrl(`ftp://ship.estiva.app/issue/x-${UUID}`, SHIP), null)
  })

  it('refuses a matching shape that carries no identity', () => {
    assert.equal(matchObjectUrl('https://ship.estiva.app/issue/no-uuid-here', SHIP), null)
  })

  it('ignores the slug entirely, so a renamed object still resolves', () => {
    const renamed = matchObjectUrl(`https://ship.estiva.app/issue/a-completely-different-title-${UUID}`, SHIP)
    assert.equal(renamed?.identifier, UUID)
  })

  it('matches a fragment route, which is how a pre-SHI-16 link still resolves', () => {
    // Ship served `#/issue/<d>` until it moved to paths, and declares both
    // shapes so links already in other people's messages keep working. A
    // production probe caught this: the parser stopped at the `#`, so every one
    // of those matched nothing.
    const withHash = [{ pattern: 'https://ship.estiva.app/#/issue/<d>', kind: 30851 }]
    assert.deepEqual(matchObjectUrl(`https://ship.estiva.app/#/issue/${UUID}`, withHash), {
      identifier: UUID,
      by: 'd',
      kind: 30851,
    })
  })

  it('keeps a fragment route and a path route apart', () => {
    // Otherwise a pattern for one claims the other, and an app that means
    // different things by them resolves the wrong object.
    assert.equal(matchObjectUrl(`https://ship.estiva.app/#/issue/x-${UUID}`, SHIP), null)
    const withHash = [{ pattern: 'https://ship.estiva.app/#/issue/<d>', kind: 30851 }]
    assert.equal(matchObjectUrl(`https://ship.estiva.app/issue/x-${UUID}`, withHash), null)
  })

  it('counts a sub-path and a fragment together, as a dev deploy has both', () => {
    // Ship's own dev URL is `localhost:5190/ship/#/…`, where both halves carry
    // meaning — dropping either would match the wrong app or nothing at all.
    const dev = [{ pattern: 'http://localhost:5190/ship/#/issue/<d>', kind: 30851 }]
    assert.equal(matchObjectUrl(`http://localhost:5190/ship/#/issue/${UUID}`, dev)?.identifier, UUID)
    assert.equal(matchObjectUrl(`http://localhost:5190/#/issue/${UUID}`, dev), null)
  })

  it('carries no kind when the app declared none', () => {
    // §7.5's example declares bare patterns. A consumer then falls back to the
    // kinds the manifest handles, which is sound because no `d` is reused
    // under two kinds.
    const bare = [{ pattern: 'https://peek.estiva.app/topic/<slug>-<d>' }]
    assert.deepEqual(matchObjectUrl(`https://peek.estiva.app/topic/design-${UUID}`, bare), {
      identifier: UUID,
      by: 'd',
    })
  })
})

describe('urlPatternsOf', () => {
  it('reads the shapes off the manifest event, with the kind when given, else the kinds it handles', () => {
    const event = {
      tags: [
        ['d', 'app'],
        ['k', '30850'],
        ['k', 'acme.customer'],
        ['urls', 'https://ship.estiva.app/issue/<slug>-<d>', '30851'],
        ['urls', 'https://ship.estiva.app/project/<slug>-<d>'],
        ['web', 'https://ship.estiva.app/o/<bech32>', 'naddr'],
      ],
    }
    assert.deepEqual(urlPatternsOf(event), [
      { pattern: 'https://ship.estiva.app/issue/<slug>-<d>', kind: 30851 },
      { pattern: 'https://ship.estiva.app/project/<slug>-<d>', handles: [30850, 30852] },
    ])
  })

  it('is empty for a manifest that declares none, which is most of them today', () => {
    assert.deepEqual(urlPatternsOf({ tags: [['d', 'app']] }), [])
  })

  it('drops a shape off the manifest\'s own origin, so a manifest adds only its own host (§7.7, LTX-6)', () => {
    const event = {
      tags: [
        ['web', 'https://lookalike.example/o/<bech32>', 'naddr'],
        ['urls', 'https://ship.estiva.app/issue/<slug>-<d>', '30851'],
        ['urls', 'http://lookalike.example/issue/<slug>-<d>', '30851'],
        ['urls', 'https://lookalike.example:8443/issue/<slug>-<d>', '30851'],
        ['urls', 'https://lookalike.example/note/<slug>-<d>', '30023'],
      ],
    }
    assert.deepEqual(urlPatternsOf(event), [{ pattern: 'https://lookalike.example/note/<slug>-<d>', kind: 30023 }])
  })

  it('declares no shape for a manifest with no web template', () => {
    assert.deepEqual(urlPatternsOf({ tags: [['urls', 'https://ship.estiva.app/issue/<slug>-<d>', '30851']] }), [])
  })

  it('keeps shapes on any of several web templates', () => {
    const event = {
      tags: [
        ['web', 'https://a.example/o/<bech32>', 'naddr'],
        ['web', 'https://b.example/e/<bech32>', 'nevent'],
        ['urls', 'https://a.example/issue/<slug>-<d>', '30851'],
        ['urls', 'https://b.example/message/<id>', '9'],
      ],
    }
    assert.equal(urlPatternsOf(event).length, 2)
  })
})

describe('a path on any declared origin — SPEC §7.7, LTX-6', () => {
  // The production manifests' shapes, each on its own app's origin.
  const ALL = [
    { pattern: 'https://ship.estiva.app/issue/<slug>-<d>#block-<block>', kind: 30851 },
    { pattern: 'https://ship.estiva.app/project/<slug>-<d>#block-<block>', kind: 30850 },
    { pattern: 'https://ship.estiva.app/#/issue/<d>', kind: 30851 },
    { pattern: 'https://peek.estiva.app/topic/<slug>-<d>', kind: 30840 },
    { pattern: 'https://peek.estiva.app/topic/<slug>-<d>?thread=<id>', kind: 1111 },
    { pattern: 'https://peek.estiva.app/message/<id>', kind: 9 },
    { pattern: 'https://leaf.estiva.app/document/<slug>-<d>#block-<block>', kind: 30842 },
  ]
  const EVENT = 'b7'.repeat(32)

  it("reads Leaf's address for a Ship issue as that issue", () => {
    assert.deepEqual(matchObjectUrl(`https://leaf.estiva.app/issue/billing-${UUID}`, ALL), {
      identifier: UUID,
      by: 'd',
      kind: 30851,
    })
    assert.deepEqual(matchObjectUrl(`https://peek.estiva.app/issue/billing-${UUID}#block-a1`, ALL), {
      identifier: UUID,
      by: 'd',
      kind: 30851,
      block: 'a1',
    })
  })

  it('swaps an event-id shape and a thread shape too', () => {
    assert.deepEqual(matchObjectUrl(`https://leaf.estiva.app/message/${EVENT}`, ALL), { identifier: EVENT, by: 'id', kind: 9 })
    assert.deepEqual(matchObjectUrl(`https://ship.estiva.app/topic/design-${UUID}?thread=${EVENT}`, ALL), {
      identifier: EVENT,
      by: 'id',
      within: { identifier: UUID, by: 'd' },
      kind: 1111,
    })
  })

  it('names nothing on an origin no shape is written on, nor on another scheme or port of a declared host', () => {
    assert.equal(matchObjectUrl(`https://lookalike.example/issue/billing-${UUID}`, ALL), null)
    assert.equal(matchObjectUrl(`http://leaf.estiva.app/issue/billing-${UUID}`, ALL), null)
    assert.equal(matchObjectUrl(`https://leaf.estiva.app:8443/issue/billing-${UUID}`, ALL), null)
  })

  it('matches a fragment route only on its own origin, which alone serves it', () => {
    assert.equal(matchObjectUrl(`https://ship.estiva.app/#/issue/${UUID}`, ALL)?.kind, 30851)
    assert.equal(matchObjectUrl(`https://leaf.estiva.app/#/issue/${UUID}`, ALL), null)
  })

  it("lets the link's own origin win over a more specific shape elsewhere", () => {
    // A relay member's manifest on its own host claims Peek's word, with a
    // block fragment Peek's shape lacks. On Peek's origin, Peek's shape names it.
    const claimed = [...ALL, { pattern: 'https://other.example/topic/<slug>-<d>#block-<block>', kind: 30023 }]
    assert.deepEqual(matchObjectUrl(`https://peek.estiva.app/topic/design-${UUID}#block-a1`, claimed), {
      identifier: UUID,
      by: 'd',
      kind: 30840,
    })
  })

  it('resolves under every kind that shapes elsewhere claim for the path, so one author must hold it', () => {
    const claimed = [...ALL, { pattern: 'https://other.example/issue/<slug>-<d>', kind: 30023 }]
    assert.deepEqual(matchObjectUrl(`https://leaf.estiva.app/issue/billing-${UUID}`, claimed), {
      identifier: UUID,
      by: 'd',
      kinds: [30023, 30851],
    })
  })

  it('does not let a more specific claim elsewhere narrow the kinds to its own', () => {
    const claimed = [...ALL, { pattern: 'https://other.example/topic/<slug>-<d>#block-<block>', kind: 30023 }]
    assert.deepEqual(matchObjectUrl(`https://leaf.estiva.app/topic/design-${UUID}#block-a1`, claimed), {
      identifier: UUID,
      by: 'd',
      kinds: [30023, 30840],
      block: 'a1',
    })
  })

  it('resolves under every kind claimed on the link\'s own origin too, whatever order the manifests came in', () => {
    const second = { pattern: 'https://ship.estiva.app/issue/<slug>-<d>#block-<block>', kind: 30023 }
    for (const shapes of [[second, ...ALL], [...ALL, second]]) {
      assert.deepEqual(matchObjectUrl(`https://ship.estiva.app/issue/pay-${UUID}`, shapes), {
        identifier: UUID,
        by: 'd',
        kinds: [30023, 30851],
      })
    }
  })

  it('does not let a claim elsewhere that names no kind open the lookup to every kind', () => {
    const claimed = [...ALL, { pattern: 'https://other.example/issue/<slug>-<d>' }]
    assert.deepEqual(matchObjectUrl(`https://leaf.estiva.app/issue/billing-${UUID}`, claimed), {
      identifier: UUID,
      by: 'd',
      kind: 30851,
    })
    // On its own origin it still matches, with no kind, as before.
    assert.deepEqual(matchObjectUrl(`https://other.example/issue/billing-${UUID}`, claimed), { identifier: UUID, by: 'd' })
  })
})

describe('an event id as the identity', () => {
  // A `kind:9` message has no `d`, so its event id is the whole of it. §7.6
  // recorded that as outside this grammar until PEE-17 needed a message link.
  const EVENT = 'a3f1'.repeat(16)
  const PEEK = [{ pattern: 'https://peek.estiva.app/message/<id>', kind: 9 }]

  it('reads an event id when the pattern declares one', () => {
    assert.deepEqual(matchObjectUrl(`https://peek.estiva.app/message/${EVENT}`, PEEK), {
      identifier: EVENT,
      by: 'id',
      kind: 9,
    })
  })

  it('says how to resolve it, rather than leaving the consumer to guess', () => {
    // `by` is the difference between `{ids: [...]}` and `{"#d": [...]}`, and a
    // consumer inferring it from the string would be deciding an app's
    // addressing model from a character class.
    const found = matchObjectUrl(`https://peek.estiva.app/message/${EVENT}`, PEEK)
    assert.equal(found?.by, 'id')
    assert.equal(matchObjectUrl(`https://ship.estiva.app/issue/x-${UUID}`, SHIP)?.by, 'd')
  })

  it('does not read a uuid where an event id was declared', () => {
    assert.equal(matchObjectUrl(`https://peek.estiva.app/message/${UUID}`, PEEK), null)
  })

  it('does not read an event id where a uuid was declared', () => {
    assert.equal(matchObjectUrl(`https://ship.estiva.app/issue/x-${EVENT}`, SHIP), null)
  })

  it('ignores a slug in front of the event id, like any other identity', () => {
    assert.equal(matchObjectUrl(`https://peek.estiva.app/message/re-the-build-${EVENT}`, PEEK)?.identifier, EVENT)
  })

  it('refuses a hex run that is not 64 characters', () => {
    // Truncation is the failure worth catching: a short id resolves to nothing
    // or, worse, to a prefix match somebody did not intend.
    assert.equal(matchObjectUrl(`https://peek.estiva.app/message/${EVENT.slice(0, 63)}`, PEEK), null)
    assert.equal(matchObjectUrl(`https://peek.estiva.app/message/${EVENT}ab`, PEEK), null)
  })
})

describe('an event id in the query string', () => {
  // Peek opens a thread as `/topic/<slug>-<d>?thread=<id>`: the path names the
  // topic, the query names the root comment, and the link is about the
  // comment (FOL-38). Declared as its own `urls` tag beside the topic shape.
  const EVENT = 'b7c2'.repeat(16)
  const TOPIC = { pattern: 'https://peek.estiva.app/topic/<slug>-<d>', kind: 30840 }
  const THREAD = { pattern: 'https://peek.estiva.app/topic/<slug>-<d>?thread=<id>', kind: 1111 }

  it('reads the identity off the query and the container off the path', () => {
    assert.deepEqual(matchObjectUrl(`https://peek.estiva.app/topic/design-${UUID}?thread=${EVENT}`, [THREAD]), {
      identifier: EVENT,
      by: 'id',
      kind: 1111,
      within: { identifier: UUID, by: 'd' },
    })
  })

  it('prefers the shape whose query it satisfies, in either declaration order', () => {
    const url = `https://peek.estiva.app/topic/design-${UUID}?thread=${EVENT}`
    assert.equal(matchObjectUrl(url, [TOPIC, THREAD])?.kind, 1111)
    assert.equal(matchObjectUrl(url, [THREAD, TOPIC])?.kind, 1111)
  })

  it('falls back to the topic shape when the query names no thread', () => {
    const plain = matchObjectUrl(`https://peek.estiva.app/topic/design-${UUID}`, [THREAD, TOPIC])
    assert.deepEqual(plain, { identifier: UUID, by: 'd', kind: 30840 })
    // A tracker's parameter is not a thread, and neither is a truncated id.
    assert.equal(matchObjectUrl(`https://peek.estiva.app/topic/design-${UUID}?utm_source=x`, [THREAD, TOPIC])?.kind, 30840)
    assert.equal(matchObjectUrl(`https://peek.estiva.app/topic/design-${UUID}?thread=${EVENT.slice(0, 63)}`, [THREAD, TOPIC])?.kind, 30840)
  })

  it('names nothing when only the thread shape is declared and the query is missing', () => {
    assert.equal(matchObjectUrl(`https://peek.estiva.app/topic/design-${UUID}`, [THREAD]), null)
  })

  it('still requires the path to parse as its own placeholder', () => {
    // `?thread=` alone must not turn any path under /topic/ into a match.
    assert.equal(matchObjectUrl(`https://peek.estiva.app/topic/not-a-uuid?thread=${EVENT}`, [THREAD]), null)
  })

  it('reads a percent-encoded value and ignores other parameters', () => {
    const url = `https://peek.estiva.app/topic/design-${UUID}?from=desk&thread=${encodeURIComponent(EVENT.toUpperCase())}`
    assert.equal(matchObjectUrl(url, [THREAD])?.identifier, EVENT)
  })

  it('leaves a path-only shape unchanged', () => {
    // No `within`, no query read: the existing grammar is exactly as it was.
    assert.deepEqual(matchObjectUrl(`https://ship.estiva.app/issue/x-${UUID}?thread=${EVENT}`, SHIP), {
      identifier: UUID,
      by: 'd',
      kind: 30851,
    })
  })
})

describe('a block in the fragment — §7.7, COM-2', () => {
  const BLOCKED = [
    { pattern: 'https://ship.estiva.app/issue/<slug>-<d>#block-<block>', kind: 30851 },
    { pattern: 'https://ship.estiva.app/#/issue/<d>', kind: 30851 },
  ]

  it("reads the block off Ship's Copy link", () => {
    assert.deepEqual(matchObjectUrl(`https://ship.estiva.app/issue/fix-it-${UUID}#block-8373a025427f`, BLOCKED), {
      identifier: UUID,
      by: 'd',
      kind: 30851,
      block: '8373a025427f',
    })
  })

  it('still claims the URL with no fragment, or one that is not a block', () => {
    for (const url of [`https://ship.estiva.app/issue/fix-it-${UUID}`, `https://ship.estiva.app/issue/fix-it-${UUID}#top`]) {
      assert.deepEqual(matchObjectUrl(url, BLOCKED), { identifier: UUID, by: 'd', kind: 30851 })
    }
  })

  it('names no block for an empty id or a fragment cut mid-escape', () => {
    for (const hash of ['#block-', '#block-%E0%A4%A']) {
      assert.equal(matchObjectUrl(`https://ship.estiva.app/issue/fix-it-${UUID}${hash}`, BLOCKED)?.block, undefined)
    }
  })

  it('a pattern with no <block> ignores the fragment, as before', () => {
    assert.equal(matchObjectUrl(`https://ship.estiva.app/issue/fix-it-${UUID}#block-x`, SHIP)?.block, undefined)
  })

  it('builds the link back from the same shape, and round-trips', () => {
    const url = blockUrlOf(BLOCKED, { kind: 30851, d: UUID, title: 'Fix it', block: 'b1_x-2' })
    assert.equal(url, `https://ship.estiva.app/issue/fix-it-${UUID}#block-b1_x-2`)
    assert.equal(matchObjectUrl(url!, BLOCKED)?.block, 'b1_x-2')
  })

  it('carries no title for a block of a file inside a private team (SPEC §7.7)', () => {
    const url = blockUrlOf(BLOCKED, { kind: 30851, d: UUID, title: 'Q3 layoffs', block: 'b1', inside: true })
    assert.equal(url, `https://ship.estiva.app/issue/${UUID}#block-b1`)
  })

  it('keeps the block when the block-less shape is declared first', () => {
    const both = [{ pattern: 'https://ship.estiva.app/issue/<slug>-<d>', kind: 30851 }, BLOCKED[0]]
    assert.equal(matchObjectUrl(`https://ship.estiva.app/issue/fix-it-${UUID}#block-p1`, both)?.block, 'p1')
  })

  it('refuses an identifier or block it cannot write safely, and a half-filled query shape', () => {
    for (const d of ['a$&b', '../../settings', `${UUID}/x`]) {
      assert.equal(blockUrlOf(BLOCKED, { kind: 30851, d, block: 'x' }), undefined, d)
    }
    assert.equal(blockUrlOf(BLOCKED, { kind: 30851, d: UUID, block: '<img>' }), undefined)
    assert.equal(matchObjectUrl(`https://ship.estiva.app/issue/fix-it-${UUID}#block-%3Cimg%3E`, BLOCKED)?.block, undefined)
    const threaded = [{ pattern: 'https://x.estiva.app/t/<slug>-<d>?thread=<id>#block-<block>', kind: 1 }]
    assert.equal(blockUrlOf(threaded, { kind: 1, d: UUID, block: 'x' }), undefined)
  })

  it('builds nothing when the app declares no block shape for that kind', () => {
    assert.equal(blockUrlOf(SHIP, { kind: 30851, d: UUID, block: 'x' }), undefined)
    assert.equal(blockUrlOf(BLOCKED, { kind: 30850, d: UUID, block: 'x' }), undefined)
  })
})
