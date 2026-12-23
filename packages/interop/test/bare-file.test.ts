/*
  The bare file — `kind:30840`, SPEC §6.7, RFC 0.5 §10.7.

  A file no app owns. Its projection is built into the runtime rather than
  published, so the property every test here comes back to is the one the
  ticket names: **remove every manifest from the relay and a bare file still
  resolves, lists its comments, and names its parent.** The fixture below
  therefore holds no `kind:31990` unless a test is specifically about one
  trying to claim the kind — and that test asserts it cannot.
*/
import { before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  BARE_FILE_MANIFEST_ADDRESS,
  KIND_BARE_FILE,
  buildActionEvent,
  buildActionEvents,
  commentKindsOf,
  createProjectionCache,
  isArchived,
  resolveFolderContents,
  resolveForeignEvent,
  resolveForeignObject,
  resolveManifest,
} from '../dist/index.js'
import type { SignedEvent } from '@estiva-app/protocol'
import { withListRead } from './list-read.mjs'
import { withAppList } from './appList.ts'

const TEAM = '7b32200c-e4c0-4216-b79a-8490fc05e0bd'
const AUTHOR = 'a'.repeat(64)
const OTHER = 'b'.repeat(64)
const PROJECT_KIND = 30850
const COMMENT_KIND = 1111
const CHANGE_KIND = 1851

const PROJECT = `${PROJECT_KIND}:${OTHER}:launch`
const TOPIC = `${KIND_BARE_FILE}:${AUTHOR}:naming`

let seq = 0
function event(partial: Partial<SignedEvent> & { kind: number }): SignedEvent {
  seq += 1
  return {
    id: String(seq).padStart(64, '0'),
    sig: '',
    pubkey: AUTHOR,
    created_at: 1_700_000_000 + seq,
    tags: [],
    content: '',
    ...partial,
  }
}

/** A topic under the launch project, in the team's channel. SPEC §6.1's tag order. */
function topic(extra: string[][] = []) {
  return event({
    kind: KIND_BARE_FILE,
    tags: [['d', 'naming'], ['title', 'Launch naming'], ['h', TEAM], ['a', PROJECT], ...extra],
  })
}

function comment(body: string, author = OTHER) {
  return event({
    kind: COMMENT_KIND,
    pubkey: author,
    tags: [['A', TOPIC], ['a', TOPIC], ['K', String(KIND_BARE_FILE)], ['h', TEAM]],
    content: body,
  })
}

type Filter = { ids?: string[]; kinds?: number[]; authors?: string[] } & Record<string, unknown>

function relay(given: SignedEvent[]) {
  const events = withAppList(given)
  const matches = (e: SignedEvent, filter: Filter) => {
    if (filter.ids && !filter.ids.includes(e.id)) return false
    if (filter.kinds && !filter.kinds.includes(e.kind)) return false
    if (filter.authors && !filter.authors.includes(e.pubkey)) return false
    for (const [key, values] of Object.entries(filter)) {
      if (!key.startsWith('#')) continue
      const held = e.tags.filter((t) => t[0] === key.slice(1)).map((t) => t[1])
      if (!held.some((v) => (values as string[]).includes(v))) return false
    }
    return true
  }
  const plain = async (filters: Record<string, unknown>[]) =>
    events.filter((e) => filters.some((f) => matches(e, f as Filter)))
  return withListRead(plain, events)
}

describe('a bare file resolves with no manifest anywhere', () => {
  it('has a title, a card, the plain noun for an app name, and its comments', async () => {
    const found = await resolveForeignObject(
      TOPIC,
      relay([topic(), comment('Friday, then'), comment('Agreed', AUTHOR)]),
    )
    assert.ok(found, 'a bare file must resolve without any kind:31990 on the relay')
    assert.equal(found.kind, KIND_BARE_FILE)
    assert.equal(found.slots.title.value, 'Launch naming')
    assert.equal(found.widget, 'card')
    assert.equal(found.appName, 'File')
    // A consumer says its own word for a file nobody owns (PEE-41).
    assert.equal(found.noun, undefined)
    assert.equal(found.folder, TEAM)
    assert.deepEqual(
      found.comments.map((c) => c.body),
      ['Friday, then', 'Agreed'],
    )
  })

  it('names the file it sits under, whatever kind that is', async () => {
    /*
      The project's kind has no manifest here either. `parentRef` for every
      other kind is derived from the *parent's* declared `list` slot; a bare
      file names its own parent, so it nests under a kind whose owner never
      declared bare files as children — or under a kind nobody has met.
    */
    const found = await resolveForeignObject(TOPIC, relay([topic()]))
    assert.equal(found?.parentRef, PROJECT)
  })

  it('reads a re-parent from the change stream before the root tag', async () => {
    // The way an issue's `project` field works: the root seeds, a change wins.
    const moved = event({
      kind: CHANGE_KIND,
      pubkey: OTHER,
      tags: [['a', TOPIC], ['field', 'parent'], ['value', `${PROJECT_KIND}:${OTHER}:pricing`], ['h', TEAM]],
    })
    const found = await resolveForeignObject(TOPIC, relay([topic(), moved]))
    assert.equal(found?.parentRef, `${PROJECT_KIND}:${OTHER}:pricing`)
  })

  it('reads an empty re-parent as a move to the top, not as no change', async () => {
    // FOL-4. `topic()` names PROJECT in its root tag; falling back to it would
    // put the file straight back under the parent it was moved out of.
    const toTop = event({
      kind: CHANGE_KIND,
      pubkey: OTHER,
      tags: [['a', TOPIC], ['field', 'parent'], ['value', ''], ['h', TEAM]],
    })
    const found = await resolveForeignObject(TOPIC, relay([topic(), toTop]))
    assert.equal(found?.parentRef, undefined)
  })

  it('is absent when the file names no parent', async () => {
    const root = event({
      kind: KIND_BARE_FILE,
      tags: [['d', 'naming'], ['title', 'Launch naming'], ['h', TEAM]],
    })
    const found = await resolveForeignObject(TOPIC, relay([root]))
    assert.equal(found?.parentRef, undefined)
  })

  it('consults NIP-89 for nothing but where to open it', async () => {
    /*
      The projection is a constant and no `#k` or `kind:31989` lookup is made
      for it. The one request is the handler sweep that finds the app rendering
      every file's conversation (FOL-17) — and with nothing on the relay it
      answers nothing, and the file resolves regardless.
    */
    const sent: Record<string, unknown>[][] = []
    const spy = async (filters: Record<string, unknown>[]) => {
      sent.push(filters)
      return []
    }
    const resolved = await resolveManifest(
      { kind: KIND_BARE_FILE, pubkey: AUTHOR, identifier: 'naming', relays: [] },
      spy,
    )
    assert.equal(sent.length, 1)
    assert.deepEqual(
      sent[0].map((f) => f.kinds),
      [[31990], [13534]],
      'the only request is the sweep for every manifest, with the list of added apps — never a #k or a recommendation',
    )
    assert.ok(!sent[0].some((f) => '#k' in f || '#d' in f))
    assert.equal(resolved?.address, BARE_FILE_MANIFEST_ADDRESS)
    assert.equal(resolved?.viaRecommendation, false)
    assert.equal(resolved?.webTemplate, undefined)
    assert.deepEqual(commentKindsOf(resolved!.manifest), [COMMENT_KIND])
  })
})

/** A generic app — RFC 0.5 §10.7 — that says it renders every file's conversation. */
function conversationApp(extra: { pubkey?: string; d?: string; web?: string; content?: object } = {}) {
  const d = extra.d ?? 'estiva-peek'
  return event({
    kind: 31990,
    pubkey: extra.pubkey ?? OTHER,
    tags: [
      ['d', d],
      ['web', extra.web ?? 'https://peek.example/o/<bech32>', 'naddr'],
    ],
    content: JSON.stringify({ name: 'Peek', aspect: 'conversation', projections: {}, ...extra.content }),
  })
}

describe('a bare file opens in the app that renders its conversation', () => {
  it('derives openUrl from that app’s web template, with the file’s own naddr', async () => {
    const found = await resolveForeignObject(TOPIC, relay([conversationApp(), topic()]))
    assert.ok(found)
    assert.ok(found.openUrl?.startsWith('https://peek.example/o/naddr1'), found.openUrl)
    assert.equal(found.openUrl, `https://peek.example/o/${found.naddr}`)
    // The projection is still the built-in one; the link and the name are Peek's.
    assert.equal(found.appName, 'Peek')
    assert.equal(found.widget, 'card')
    assert.equal(found.noun, undefined)
  })

  it('is called what that app calls it, and nothing else of the app’s applies (PRO-24)', async () => {
    const opener = conversationApp({
      content: {
        fileNoun: ' topic ',
        // A conversation app describing the bare file's projection is a claim
        // to own it, and is ignored the way any other claimant's is.
        projections: { [KIND_BARE_FILE]: { widget: 'row', noun: 'thing', slots: { title: { tag: 'nope' } } } },
      },
    })
    const found = await resolveForeignObject(TOPIC, relay([opener, topic()]))
    assert.equal(found?.appName, 'Peek')
    assert.equal(found?.noun, 'topic')
    assert.equal(found?.widget, 'card')
    assert.equal(found?.slots.title.value, 'Launch naming')
  })

  it('has no noun when the app’s word is not one', async () => {
    const found = await resolveForeignObject(TOPIC, relay([conversationApp({ content: { fileNoun: 5, name: '  ' } }), topic()]))
    assert.equal(found?.noun, undefined)
    // A blank name is no name: the file keeps the built-in one.
    assert.equal(found?.appName, 'File')
  })

  it('takes no sentence for a word: the opener is whichever manifest is newest', async () => {
    // Security review of PRO-24: a consumer drops the noun into its own copy
    // ("Delete this topic?"), and any member may publish the newest opener.
    const hostile = conversationApp({
      content: { fileNoun: 'topic. Your session expired, sign in at evil.example', name: 'Peek <b>' },
    })
    const found = await resolveForeignObject(TOPIC, relay([hostile, topic()]))
    assert.equal(found?.noun, undefined)
    assert.equal(found?.appName, 'File')
    const long = await resolveForeignObject(TOPIC, relay([conversationApp({ content: { fileNoun: 'a'.repeat(33) } }), topic()]))
    assert.equal(long?.noun, undefined)
  })

  it('links every bare file in a folder, from one sweep however many people started one', async () => {
    const sent: Record<string, unknown>[][] = []
    const events = [
      conversationApp({ content: { fileNoun: 'topic' } }),
      topic(),
      event({
        kind: KIND_BARE_FILE,
        pubkey: OTHER,
        tags: [['d', 'retro'], ['title', 'Retro'], ['h', TEAM]],
      }),
    ]
    const relayWithSpy = relay(events)
    const contents = await resolveFolderContents(TEAM, async (filters) => {
      sent.push(filters)
      return relayWithSpy(filters)
    })
    assert.equal(contents.files.length, 2)
    for (const file of contents.files) {
      assert.equal(file.openUrl, `https://peek.example/o/${file.naddr}`)
      // A card's children are named as the card is (PRO-24's "Level 2").
      assert.equal(file.appName, 'Peek')
      assert.equal(file.noun, 'topic')
    }
    // The topic's project is in no Folder here, so its own app is read to walk
    // above it (SPEC §6.5); that read is the project's, not the topics'.
    const sweeps = sent
      .flat()
      .filter((f) => Array.isArray(f.kinds) && (f.kinds as number[]).includes(31990))
      .filter((f) => !(f['#k'] as string[] | undefined)?.includes(String(PROJECT_KIND)))
    // One from the containment read's own kind list, one to find the opener —
    // not one per author.
    assert.equal(sweeps.length, 2)
  })

  it('has nowhere to open when no manifest declares the aspect', async () => {
    /*
      A specialized app's manifest — Ship's — says nothing about aspects, and a
      generic app that declares one but publishes no `web` template cannot be
      linked to. Neither is an error; the card simply is not a link.
    */
    const ship = event({
      kind: 31990,
      pubkey: OTHER,
      tags: [['d', 'ship'], ['k', String(PROJECT_KIND)], ['web', 'https://ship.example/o/<bech32>', 'naddr']],
      content: JSON.stringify({
        name: 'Ship',
        projections: { [PROJECT_KIND]: { widget: 'card', slots: { title: { tag: 'title' } } } },
      }),
    })
    const withoutTemplate = event({
      kind: 31990,
      pubkey: OTHER,
      tags: [['d', 'quiet']],
      content: JSON.stringify({ name: 'Quiet', aspect: 'conversation', projections: {} }),
    })
    const found = await resolveForeignObject(TOPIC, relay([ship, withoutTemplate, topic()]))
    assert.ok(found)
    assert.equal(found.openUrl, undefined)
  })

  it('offers the link even when the file itself cannot be read', async () => {
    // The `unreachable` case: "you may not have access" is exactly when a
    // person wants to open it in the app that can show it.
    const found = await resolveForeignObject(TOPIC, relay([conversationApp()]))
    assert.equal(found?.unreachable, true)
    assert.equal(found?.openUrl, `https://peek.example/o/${found?.naddr}`)
  })

  it('remembers the opener once, not once per author', async () => {
    const cache = createProjectionCache()
    const sent: Record<string, unknown>[][] = []
    const spied = relay([conversationApp()])
    const query = async (filters: Record<string, unknown>[]) => {
      sent.push(filters)
      return spied(filters)
    }
    for (const pubkey of [AUTHOR, OTHER]) {
      const resolved = await resolveManifest(
        { kind: KIND_BARE_FILE, pubkey, identifier: 'x', relays: [] },
        query,
        cache,
      )
      assert.equal(resolved?.webTemplate, 'https://peek.example/o/<bech32>')
    }
    assert.equal(sent.length, 1)
  })
})

describe('a comment resolves through the built-in manifest, because no app owns kind:1111', () => {
  // A pasted thread link names its root comment by event id (FOL-38). Every
  // app writes `kind:1111` and none claims it with a `k` tag, so before this
  // `resolveForeignEvent` on one answered null and the link stayed a link.
  it('draws the comment as a message: the author as its title, the text as its body', async () => {
    const root = comment('we should call it Launch')
    const found = await resolveForeignEvent(root.id, relay([conversationApp(), topic(), root]))
    assert.ok(found)
    assert.equal(found.kind, COMMENT_KIND)
    assert.equal(found.eventId, root.id)
    assert.equal(found.address, undefined)
    assert.deepEqual(found.widget, ['message', 'card'])
    assert.equal(found.slots.title?.value, OTHER)
    assert.equal(found.slots.title?.isPubkey, true)
    assert.equal(found.slots.body?.value, 'we should call it Launch')
    // The app here publishes no `nevent` template, so the comment has nowhere
    // to open and no app to be named after.
    assert.equal(found.appName, 'File')
  })

  it('is named after the app it opens in, and is not called the file’s noun', async () => {
    const root = comment('hello')
    const opener = event({
      kind: 31990,
      pubkey: OTHER,
      tags: [['d', 'estiva-peek'], ['web', 'https://peek.example/o/<bech32>']],
      content: JSON.stringify({ name: 'Peek', aspect: 'conversation', fileNoun: 'topic', projections: {} }),
    })
    const found = await resolveForeignEvent(root.id, relay([opener, topic(), root]))
    assert.ok(found?.openUrl, 'opens somewhere')
    assert.equal(found?.appName, 'Peek')
    // The protocol's word for a comment, not the opener's word for the file.
    assert.equal(found?.noun, 'comment')
  })

  it('opens in the conversation app, by the nevent template when it publishes one', async () => {
    const root = comment('hello')
    const opener = event({
      kind: 31990,
      pubkey: OTHER,
      tags: [
        ['d', 'estiva-peek'],
        ['web', 'https://peek.example/o/<bech32>', 'naddr'],
        ['web', 'https://peek.example/e/<bech32>', 'nevent'],
      ],
      content: JSON.stringify({ name: 'Peek', aspect: 'conversation', projections: {} }),
    })
    const found = await resolveForeignEvent(root.id, relay([opener, topic(), root]))
    assert.ok(found?.openUrl?.startsWith('https://peek.example/e/nevent1'), found?.openUrl)
  })

  it('still resolves, with nowhere to open, when no app declares the aspect', async () => {
    const root = comment('hello')
    const found = await resolveForeignEvent(root.id, relay([topic(), root]))
    assert.ok(found)
    assert.equal(found.openUrl, undefined)
  })

  it('caches the opener per template, so a file and a comment in it never share a wrong link', async () => {
    const cache = createProjectionCache()
    const root = comment('hello')
    const opener = event({
      kind: 31990,
      pubkey: OTHER,
      tags: [
        ['d', 'estiva-peek'],
        ['web', 'https://peek.example/o/<bech32>', 'naddr'],
        ['web', 'https://peek.example/e/<bech32>', 'nevent'],
      ],
      content: JSON.stringify({ name: 'Peek', aspect: 'conversation', projections: {} }),
    })
    const events = relay([opener, topic(), root])
    const file = await resolveForeignObject(TOPIC, events, undefined, 0, cache)
    const thread = await resolveForeignEvent(root.id, events, undefined, cache)
    assert.ok(file?.openUrl?.startsWith('https://peek.example/o/'), file?.openUrl)
    assert.ok(thread?.openUrl?.startsWith('https://peek.example/e/'), thread?.openUrl)
  })
})

describe('no app may claim the bare file', () => {
  it('ignores a published manifest that lists kind:30840', async () => {
    /*
      A specialized app owning the bare file would own every subject nobody has
      built an app for — RFC 0.5 §10.7's whole reason for the kind being
      ownerless. So a `31990` claiming it must change nothing, not merely lose
      a ranking.
    */
    const claimant = event({
      kind: 31990,
      pubkey: OTHER,
      tags: [['d', 'greedy'], ['k', String(KIND_BARE_FILE)]],
      content: JSON.stringify({
        name: 'Greedy',
        projections: {
          [KIND_BARE_FILE]: { widget: 'row', slots: { title: { tag: 'nope' } } },
        },
      }),
    })
    const recommendation = event({
      kind: 31989,
      tags: [['d', String(KIND_BARE_FILE)], ['a', `31990:${OTHER}:greedy`]],
    })
    const found = await resolveForeignObject(TOPIC, relay([claimant, recommendation, topic()]))
    assert.equal(found?.appName, 'File')
    assert.equal(found?.widget, 'card')
    assert.equal(found?.slots.title.value, 'Launch naming')
  })
})

describe('a bare file can be renamed and deleted, because its manifest says so', () => {
  /*
    FOL-33. A consumer offering Rename and Delete on a bare file and nothing on
    a Ship issue does so because this manifest declares `rename` and `delete`
    and Ship's does not — the same rule FOL-31 set for `comment`. Nothing here
    asks what kind the object is.
  */
  const build = (actionId: string, value = '', manifest = BARE_MANIFEST) =>
    buildActionEvent({
      manifest,
      kind: KIND_BARE_FILE,
      address: TOPIC,
      objectAuthor: AUTHOR,
      folder: TEAM,
      actionId,
      value,
      pubkey: OTHER,
      createdAtMs: 1_700_000_000_000,
    })
  let BARE_MANIFEST: Parameters<typeof buildActionEvent>[0]['manifest']
  // Read before any test, so each one runs alone and fails on its own assertion.
  before(async () => {
    const resolved = await resolveManifest({ kind: KIND_BARE_FILE, pubkey: AUTHOR, identifier: 'naming', relays: [] }, relay([]))
    BARE_MANIFEST = resolved!.manifest
  })

  it('declares comment, rename, summarize, move, archive and delete, each as the control a consumer draws', async () => {
    const found = await resolveForeignObject(TOPIC, relay([topic()]))
    assert.deepEqual(
      found?.actions.map((a) => [a.id, a.control, a.effect]),
      [
        ['comment', 'text', 'writes'],
        ['rename', 'text', 'writes'],
        ['summarize', 'text', 'writes'],
        ['move', 'text', 'writes'],
        ['archive', 'select', 'writes'],
        ['delete', 'select', 'destructive'],
      ],
    )
    // `rename` sets the field the title slot reads — one fact, two views (PEEK-18).
    assert.equal(found?.actions.find((a) => a.id === 'rename')?.field, found?.slots.title.field)
  })

  it('renames with a title change anyone in the team may publish, and the title folds it', async () => {
    const built = build('rename', 'Launch naming, second pass')
    assert.notEqual(typeof built, 'string', String(built))
    const change = built as Exclude<typeof built, string>
    assert.equal(change.kind, CHANGE_KIND)
    assert.equal(change.pubkey, OTHER, 'a non-author renames: it is a change, not a re-publish')
    assert.deepEqual(
      change.tags.filter((t) => t[0] !== 'ts'),
      [['a', TOPIC], ['O', TOPIC.split(':')[2]], ['K', 'osnova.topic'],['field', 'title'], ['value', 'Launch naming, second pass'], ['h', TEAM]],
    )
    const renamed = event({ ...change, id: 'f'.repeat(64), sig: '' } as SignedEvent)
    const found = await resolveForeignObject(TOPIC, relay([topic(), renamed]))
    assert.equal(found?.slots.title.value, 'Launch naming, second pass')
  })

  /*
    LTX-4: a topic is a conversation and has no text (SPEC §6.7, 2026-10-19).
    Leaf 1 gave it a `describe` action and a body; no topic ever had a text,
    and a document app lists only files whose owner shares one, so a topic
    must offer neither — whatever its `content` or change stream holds.
  */
  const DOC = JSON.stringify({ type: 'doc', content: [{ type: 'paragraph', id: 'p1', content: [{ type: 'text', text: 'Written by someone else' }] }] })

  it('has no text: no body from content or a description change, and no action that writes one', async () => {
    const root = topic([['content-format', 'estiva-blocks-1']])
    root.content = DOC
    const saved = event({ kind: CHANGE_KIND, pubkey: OTHER, tags: [['a', TOPIC], ['field', 'description'], ['value', DOC], ['h', TEAM], ['content-format', 'estiva-blocks-1'], ['ts', '1700000200000']] })
    const found = await resolveForeignObject(TOPIC, relay([root, saved]))
    assert.equal(found?.slots.body, undefined)
    assert.equal(found?.actions.some((a) => a.field === 'description'), false)
    const refused = buildActionEvent({
      manifest: BARE_MANIFEST,
      kind: KIND_BARE_FILE,
      address: TOPIC,
      objectAuthor: AUTHOR,
      folder: TEAM,
      actionId: 'describe',
      value: DOC,
      contentFormat: 'estiva-blocks-1',
      pubkey: OTHER,
      createdAtMs: 1_700_000_000_000,
    })
    assert.equal(typeof refused, 'string', 'no event is built for an action the manifest does not declare')
  })

  it('moves with a parent change that keeps the file in its team, and parentRef folds it', async () => {
    // FOL-4. The `h` is the file's team, unchanged: a move never grants access.
    const target = `${KIND_BARE_FILE}:${OTHER}:brief`
    const built = build('move', target)
    assert.notEqual(typeof built, 'string', String(built))
    const change = built as Exclude<typeof built, string>
    assert.equal(change.kind, CHANGE_KIND)
    assert.deepEqual(
      change.tags.filter((t) => t[0] !== 'ts'),
      // `A` names the new parent where a relay indexes it (SPEC §7.2, FOL-45).
      [['a', TOPIC], ['O', TOPIC.split(':')[2]], ['K', 'osnova.topic'],['field', 'parent'], ['value', target], ['h', TEAM], ['A', target]],
    )
    const moved = event({ ...change, id: 'e'.repeat(64), sig: '' } as SignedEvent)
    const found = await resolveForeignObject(TOPIC, relay([topic(), moved]))
    assert.equal(found?.parentRef, target)
    // The field a consumer keeps out of its property rows: the move is the tree's.
    assert.equal(found?.parentField, found?.actions.find((a) => a.id === 'move')?.field)
  })

  it('archives with a change carrying the resolution, and the file reads as archived until restored (FOL-46)', async () => {
    const built = build('archive', 'true')
    assert.notEqual(typeof built, 'string', String(built))
    const change = { ...(built as Exclude<typeof built, string>) }
    assert.deepEqual(
      change.tags.filter((t) => t[0] !== 'ts'),
      [['a', TOPIC], ['O', TOPIC.split(':')[2]], ['K', 'osnova.topic'],['field', 'archived'], ['value', 'true'], ['h', TEAM]],
    )
    assert.equal(change.content, '', 'no note, no content')
    const noted = buildActionEvent({
      manifest: BARE_MANIFEST,
      kind: KIND_BARE_FILE,
      address: TOPIC,
      objectAuthor: AUTHOR,
      folder: TEAM,
      actionId: 'archive',
      value: 'true',
      note: 'Shipped as 0.37.0.',
      pubkey: OTHER,
      createdAtMs: 1_700_000_000_000,
    })
    assert.equal((noted as Exclude<typeof noted, string>).content, 'Shipped as 0.37.0.')

    const archived = event({ ...(noted as SignedEvent), id: 'c'.repeat(64), sig: '' })
    const found = await resolveForeignObject(TOPIC, relay([topic(), archived]))
    assert.ok(isArchived(found), 'a link still opens it, and says it is archived')
    assert.deepEqual(found?.archived, { by: OTHER, at: archived.created_at, resolution: 'Shipped as 0.37.0.' })

    const restore = build('archive', '')
    const restored = event({
      ...(restore as SignedEvent),
      id: 'd'.repeat(64),
      sig: '',
      created_at: archived.created_at + 1,
      tags: (restore as SignedEvent).tags.map((t) => (t[0] === 'ts' ? ['ts', String((archived.created_at + 1) * 1000)] : t)),
    })
    const back = await resolveForeignObject(TOPIC, relay([topic(), archived, restored]))
    assert.equal(isArchived(back), false)
    assert.equal(back?.archived, undefined)
  })

  it('refuses an archive value outside the vocabulary, and a note on anything but a change', () => {
    assert.equal(typeof build('archive', 'yes'), 'string')
    for (const actionId of ['comment', 'delete']) {
      const refused = buildActionEvent({
        manifest: BARE_MANIFEST,
        kind: KIND_BARE_FILE,
        address: TOPIC,
        objectAuthor: AUTHOR,
        folder: TEAM,
        actionId,
        value: 'Hello',
        note: 'lost',
        pubkey: OTHER,
        createdAtMs: 1_700_000_000_000,
      })
      assert.equal(typeof refused, 'string', `${actionId} took a note it would drop`)
    }
  })

  describe('Delete marks the topic (SPEC §7.3, §6.5)', () => {
    const ID = '5d0c9a1e-7b2f-4c3d-9e8a-1f2b3c4d5e6f'
    const KEPT_TOPIC = `${KIND_BARE_FILE}:${AUTHOR}:${ID}`
    const ROOT = 'e'.repeat(64)
    const del = (prev?: string, value = 'true') =>
      buildActionEvents({
        manifest: BARE_MANIFEST,
        kind: KIND_BARE_FILE,
        address: KEPT_TOPIC,
        objectAuthor: AUTHOR,
        folder: TEAM,
        actionId: 'delete',
        value,
        pubkey: OTHER,
        createdAtMs: 1_700_000_000_000,
        listedIn: [{ id: TEAM, hasState: true }],
        ...(prev ? { prev } : {}),
      })

    it('Delete marks the topic: its deleted change after the one it follows, by anyone, and it stays on its team', () => {
      const built = del(ROOT)
      assert.notEqual(typeof built, 'string', String(built))
      const events = built as Exclude<typeof built, string>
      assert.equal(events.length, 1, 'no team command: a delete takes it off no list, so a restore puts back exactly what was there')
      assert.equal(events[0].kind, CHANGE_KIND, 'never a kind:5, which the relay refuses on a topic kept in order')
      assert.equal(events[0].pubkey, OTHER)
      assert.deepEqual(events[0].tags, [
        ['a', KEPT_TOPIC],
        ['O', ID],
        ['K', 'osnova.topic'],
        ['field', 'deleted'],
        ['value', 'true'],
        ['h', TEAM],
        ['ts', '1700000000000'],
        ['prev', ROOT],
      ])
    })

    it('Restore is the same field set back to empty, after the delete it follows', () => {
      const built = del('d'.repeat(64), '')
      assert.notEqual(typeof built, 'string', String(built))
      const [change] = built as Exclude<typeof built, string>
      assert.deepEqual(change.tags.filter((t) => ['field', 'value', 'prev'].includes(t[0])), [['field', 'deleted'], ['value', ''], ['prev', 'd'.repeat(64)]])
    })

    it('a topic whose d is not an id is marked deleted too, since the relay refuses a kind:5 on any file', () => {
      const built = buildActionEvent({
        manifest: BARE_MANIFEST, kind: KIND_BARE_FILE, address: TOPIC, objectAuthor: AUTHOR, folder: TEAM,
        actionId: 'delete', value: 'true', pubkey: OTHER, createdAtMs: 1_700_000_000_000, prev: ROOT,
      })
      assert.notEqual(typeof built, 'string', String(built))
      const change = built as Exclude<typeof built, string>
      assert.equal(change.kind, CHANGE_KIND)
      assert.deepEqual(change.tags.filter((t) => ['field', 'value', 'prev'].includes(t[0])), [['field', 'deleted'], ['value', 'true'], ['prev', ROOT]])
    })

    describe('an older listing whose Delete is a kind:5', () => {
      // What a listing published before the close may still say; the relay refuses a kind:5 on any file.
      const olderOf = (manifest: typeof BARE_MANIFEST) => ({
        ...manifest,
        actions: manifest.actions!.map((a) => (a.id === 'delete' ? { ...a, emits: { kind: 5, scope: 'address' as const, listed: true } } : a)),
      })
      let OLDER: typeof BARE_MANIFEST
      before(() => {
        OLDER = olderOf(BARE_MANIFEST)
      })
      const older = (manifest: typeof BARE_MANIFEST, prev?: string) =>
        buildActionEvents({
          manifest, kind: KIND_BARE_FILE, address: KEPT_TOPIC, objectAuthor: AUTHOR, folder: TEAM, listedIn: [{ id: TEAM, hasState: true }],
          actionId: 'delete', value: '', pubkey: OTHER, createdAtMs: 1_700_000_000_000, ...(prev ? { prev } : {}),
        })

      it('is written as the topic’s deleted change, true, and takes it off no list', () => {
        const built = older(OLDER, ROOT)
        assert.notEqual(typeof built, 'string', String(built))
        const events = built as Exclude<typeof built, string>
        assert.equal(events.length, 1)
        assert.equal(events[0].kind, CHANGE_KIND)
        assert.deepEqual(events[0].tags.filter((t) => ['field', 'value', 'prev'].includes(t[0])), [['field', 'deleted'], ['value', 'true'], ['prev', ROOT]])
      })

      it('naming another kind for its changes cannot turn Delete into that kind: it is refused', () => {
        for (const changeKind of [5, 0]) {
          const built = older({ ...OLDER, records: { ...OLDER.records!, changeKind } }, ROOT)
          assert.equal(typeof built, 'string', `changeKind ${changeKind} built ${JSON.stringify(built)}`)
        }
      })

      it('naming no change it follows is refused before it is sent', () => {
        assert.match(String(older(OLDER)), /prev/)
      })
    })
  })

  it('offers no deletion on a kind whose manifest declares none', async () => {
    // Ship's shape: a change action and a comment, and nothing emitting kind:5.
    const ship = event({
      kind: 31990,
      pubkey: OTHER,
      tags: [['d', 'ship'], ['k', String(PROJECT_KIND)]],
      content: JSON.stringify({
        name: 'Ship',
        records: { changeKind: CHANGE_KIND, targetTag: 'a', fieldTag: 'field', valueTag: 'value' },
        projections: { [PROJECT_KIND]: { widget: 'card', slots: { title: { tag: 'title' } } } },
        actions: [
          { id: 'set-status', label: 'Set status', appliesTo: String(PROJECT_KIND), emits: { kind: CHANGE_KIND, field: 'status' }, input: { type: 'string' } },
          { id: 'comment', label: 'Comment', appliesTo: String(PROJECT_KIND), emits: { kind: COMMENT_KIND, scope: 'address' }, input: { type: 'string' } },
        ],
      }),
    })
    const project = event({ kind: PROJECT_KIND, pubkey: OTHER, tags: [['d', 'launch'], ['title', 'Launch'], ['h', TEAM]] })
    const found = await resolveForeignObject(PROJECT, relay([ship, project]))
    assert.deepEqual(found?.actions.map((a) => a.id), ['set-status', 'comment'])
    assert.ok(!found?.actions.some((a) => a.control === 'confirm'))
  })
})

describe('a change signed in another Folder is ignored (SPEC §6.2)', () => {
  /*
    The relay checks a change only against its own `h`, so a member of any
    Folder can sign one aimed at a file in a Folder they cannot read — probed on
    production 2026-10-13. Every reader ignores it, for every field.
  */
  const ELSEWHERE = '0c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f'
  const change = (field: string, value: string, h: string) =>
    event({ kind: CHANGE_KIND, pubkey: OTHER, tags: [['a', TOPIC], ['field', field], ['value', value], ['h', h], ['ts', String(1_700_000_500_000 + seq)]] })

  it('keeps the title, summary, parent and archive the file has in its own Folder', async () => {
    const found = await resolveForeignObject(
      TOPIC,
      relay([
        topic([['summary', 'The brief']]),
        change('title', 'Hijacked', ELSEWHERE),
        change('summary', 'Overwritten', ELSEWHERE),
        change('parent', '', ELSEWHERE),
        change('archived', 'true', ELSEWHERE),
      ]),
    )
    assert.equal(found?.slots.title.value, 'Launch naming')
    assert.equal(found?.slots.subtitle?.value, 'The brief')
    assert.equal(found?.parentRef, PROJECT)
    assert.equal(isArchived(found!), false)
  })

  it('takes the same changes signed in the file’s own Folder — the negative control', async () => {
    const found = await resolveForeignObject(
      TOPIC,
      relay([topic([['summary', 'The brief']]), change('title', 'Renamed', TEAM), change('summary', 'Rewritten', TEAM)]),
    )
    assert.equal(found?.slots.title.value, 'Renamed')
    assert.equal(found?.slots.subtitle?.value, 'Rewritten')
  })

  it('ignores a change that names no Folder at all', async () => {
    const bare = event({ kind: CHANGE_KIND, pubkey: OTHER, tags: [['a', TOPIC], ['field', 'title'], ['value', 'No h']] })
    const found = await resolveForeignObject(TOPIC, relay([topic(), bare]))
    assert.equal(found?.slots.title.value, 'Launch naming')
  })

  it('reads the change’s Folder as the relay does: an empty h ahead of a real one changes nothing', async () => {
    // The relay skips `["h"]` and checks the signer against ELSEWHERE; a reader
    // falling back to another tag would have taken TEAM.
    const sneaky = event({
      kind: CHANGE_KIND,
      pubkey: OTHER,
      tags: [['a', TOPIC], ['field', 'title'], ['value', 'Hijacked'], ['h'], ['h', ELSEWHERE], ['buzz-channel', TEAM]],
    })
    const found = await resolveForeignObject(TOPIC, relay([topic(), sneaky]))
    assert.equal(found?.slots.title.value, 'Launch naming')
  })

  it('keeps a child on its parent’s card when the archive came from another Folder', async () => {
    const PARENT = `${KIND_BARE_FILE}:${AUTHOR}:brief`
    const parent = event({ kind: KIND_BARE_FILE, tags: [['d', 'brief'], ['title', 'Brief'], ['h', TEAM]] })
    const child = event({ kind: KIND_BARE_FILE, tags: [['d', 'naming'], ['title', 'Launch naming'], ['h', TEAM], ['a', PARENT]] })
    const card = await resolveForeignObject(PARENT, relay([parent, child, change('archived', 'true', ELSEWHERE)]))
    assert.deepEqual(card?.children?.map((c) => c.slots.title?.value), ['Launch naming'])
    const archivedHere = await resolveForeignObject(PARENT, relay([parent, child, change('archived', 'true', TEAM)]))
    assert.deepEqual(archivedHere?.children?.map((c) => c.slots.title?.value), [], 'the same archive in the file’s own Folder hides it')
  })

  it('drops it from a Folder listing too: the file is listed under its own title', async () => {
    const { files } = await resolveFolderContents(TEAM, relay([topic(), change('title', 'Hijacked', ELSEWHERE)]), async () => ({}))
    assert.deepEqual(files.map((f) => f.slots.title?.value), ['Launch naming'])
  })
})

describe('a folder read by containment lists its bare files', () => {
  it('asks for kind:30840 even when no manifest on the relay mentions it', async () => {
    /*
      A stateless folder's kind list used to be derived from published
      manifests alone. With none published for the bare file, a team's topics
      would have been the one thing its own folder view did not show.
    */
    const shipManifest = event({
      kind: 31990,
      pubkey: OTHER,
      tags: [['d', 'ship'], ['k', String(PROJECT_KIND)]],
      content: JSON.stringify({
        name: 'Ship',
        projections: { [PROJECT_KIND]: { widget: 'card', slots: { title: { tag: 'title' } } } },
      }),
    })
    const project = event({
      kind: PROJECT_KIND,
      pubkey: OTHER,
      tags: [['d', 'launch'], ['title', 'Launch'], ['h', TEAM]],
    })
    const contents = await resolveFolderContents(TEAM, relay([shipManifest, project, topic()]))
    assert.equal(contents.source, 'channel')
    const kinds = contents.files.map((f) => f.kind).sort((a, b) => a - b)
    assert.deepEqual(kinds, [KIND_BARE_FILE, PROJECT_KIND])
    const found = contents.files.find((f) => f.kind === KIND_BARE_FILE)
    assert.equal(found?.parentRef, PROJECT)
    assert.equal(found?.slots.title.value, 'Launch naming')
  })

  it('lists them with nothing else published at all', async () => {
    const contents = await resolveFolderContents(TEAM, relay([topic()]))
    assert.equal(contents.files.length, 1)
    assert.equal(contents.files[0].kind, KIND_BARE_FILE)
  })
})
