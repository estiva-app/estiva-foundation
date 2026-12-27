/**
 * A file no added app opens (SPEC §6.1): its app was removed from the workspace, or none was ever added for its type.
 * It keeps its row, title, type, place and conversation, and offers nothing else. The relay here still stores the
 * removed app's manifest, as a real one does: what changes is the workspace's list.
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { encodeNaddr, type SignedEvent } from '@estiva-app/protocol'
import {
  buildActionEvent,
  createProjectionCache,
  linkReader,
  resolveActingManifest,
  resolveFolderContents,
  resolveForeignObject,
  resolveForeignObjects,
  resolveForeignRoots,
  resolveManifest,
} from '../dist/index.js'
// Read off the module, so this file loads on a version without it and the other tests still say what that version does.
import * as interop from '../dist/index.js'
import { seedManifests } from '../dist/projection.js'
import { appList } from './appList.ts'
import { withListRead } from './list-read.mjs'

const [AUTHOR, SHIP, LEAF] = ['a', 'b', 'c'].map((c) => c.repeat(64)) as [string, string, string]
const TEAM = '4fea760b-5ad6-4c6a-b6d3-c105181d9a30'
const id = (n: number) => `0c6b1d2e-4f5a-4b6c-8d7e-${String(n).padStart(12, '0')}`
const PROJECT = `30850:${AUTHOR}:${id(1)}`
const ISSUE = `30851:${AUTHOR}:${id(2)}`
const PAGE = `30842:${AUTHOR}:${id(3)}`
const INVOICE = `30852:${AUTHOR}:${id(4)}`

let n = 0
const event = (e: Partial<SignedEvent> & { kind: number }): SignedEvent => ({
  id: (n += 1).toString(16).padStart(64, '0'), pubkey: AUTHOR, created_at: 1_700_000_000 + n, tags: [], content: '', sig: '', ...e,
})
const first = (address: string, ...tags: string[][]) => {
  const [kind, , d] = address.split(':')
  return event({ kind: Number(kind), tags: [['d', d!], ['h', TEAM], ...tags] })
}
const change = (address: string, field: string, value: string) => event({ kind: 1851, tags: [['a', address], ['h', TEAM], ['field', field], ['value', value]] })

const records = { changeKind: 1851, targetTag: 'a', fieldTag: 'field', valueTag: 'value' }
const row = (noun: string, more = {}) => ({ widget: 'row', noun, slots: { title: { tag: ['name', 'title'], fold: 'title' }, ...more } })
const ship = event({
  kind: 31990, pubkey: SHIP,
  tags: [['d', 'ship'], ['k', '30850'], ['k', '30851'], ['web', 'https://ship.example/o/<bech32>', 'naddr'], ['urls', 'https://ship.example/issue/<slug>-<d>', '30851']],
  content: JSON.stringify({
    name: 'Ship', records,
    projections: { 30850: row('project', { list: { children: { kind: 30851, via: 'a', movedBy: 'project' } } }), 30851: row('issue') },
    actions: [
      { id: 'rename', label: 'Rename', appliesTo: '30851', emits: { kind: 1851, field: 'title' }, input: { type: 'string' } },
      { id: 'file-issue', label: 'New issue', appliesTo: '30842', emits: { kind: 30851, placement: 'h' }, input: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] } },
    ],
  }),
})
const leaf = event({
  kind: 31990, pubkey: LEAF,
  tags: [['d', 'leaf'], ['k', '30842'], ['web', 'https://leaf.example/o/<bech32>', 'naddr'], ['urls', 'https://leaf.example/document/<slug>-<d>', '30842']],
  content: JSON.stringify({ name: 'Leaf', records, projections: { 30842: row('document') } }),
})
const files = [
  first(PROJECT, ['name', 'Autumn launch']),
  first(ISSUE, ['title', 'Fix the gate'], ['a', PROJECT]),
  first(PAGE, ['title', 'Gate notes']),
  first(INVOICE, ['k', 'acme.invoice'], ['set', 'title', 'March, Karlín']),
]
const teamList = (...addresses: string[]) => event({ kind: 30890, pubkey: 'f'.repeat(64), tags: [['d', TEAM], ...addresses.map((a) => ['a', a])] })

/** The workspace with these apps on its list, its removed ones' manifests still stored. `null`: a list not heard. */
function workspace(apps: string[] | null, more: SignedEvent[] = [], listed = [PROJECT, ISSUE, PAGE, INVOICE]) {
  const events = [ship, leaf, ...files, teamList(...listed), ...more, ...(apps ? [appList(apps) as SignedEvent] : [])]
  const plain = async (filters: Record<string, unknown>[]) =>
    filters.flatMap((f) =>
      events.filter((e) => Object.entries(f).every(([key, want]) =>
        key === 'kinds' ? (want as number[]).includes(e.kind)
        : key === 'authors' ? (want as string[]).includes(e.pubkey)
        : key === 'ids' ? (want as string[]).includes(e.id)
        : key.startsWith('#') ? e.tags.some((t) => t[0] === key.slice(1) && (want as string[]).includes(t[1]!))
        : true)))
  return withListRead(plain, events)
}
const nobody = async () => ({})
const open = (address: string, query: ReturnType<typeof workspace>) => resolveForeignObject(address, query, nobody)
const said = (o: Awaited<ReturnType<typeof open>>) => o && [o.slots.title?.value, o.noun, o.unclaimed, o.openUrl !== undefined, o.actions.map((a) => a.id)]

describe('a file whose app the workspace removed', () => {
  test('keeps its title and type, with nowhere to open and no action but the comment', async () => {
    const query = workspace([], [change(ISSUE, 'title', 'Fix the north gate')])
    assert.deepEqual(said(await open(PROJECT, query)), ['Autumn launch', 'project', true, false, ['comment']])
    assert.deepEqual(said(await open(ISSUE, query)), ['Fix the north gate', 'issue', true, false, ['comment']])
    assert.deepEqual(said(await open(PAGE, query)), ['Gate notes', 'document', true, false, ['comment']])
  })

  test('has the title it was last given, whatever its type', async () => {
    const query = workspace([], [PROJECT, ISSUE, PAGE, INVOICE].map((address) => change(address, 'title', 'Winter launch')))
    for (const address of [PROJECT, ISSUE, PAGE, INVOICE]) assert.equal((await open(address, query))?.slots.title?.value, 'Winter launch', address)
  })

  test('reads as its app says while the app is on the list', async () => {
    const query = workspace([SHIP, LEAF])
    assert.deepEqual(said(await open(ISSUE, query)), ['Fix the gate', 'issue', undefined, true, ['rename', 'comment']])
    assert.deepEqual((await open(PAGE, query))?.actions.map((a) => a.id), ['comment', 'file-issue'],'another app’s creation is offered on it')
  })

  test('is offered no other app’s action either', async () => {
    assert.deepEqual((await open(PAGE, workspace([SHIP])))?.actions.map((a) => a.id), ['comment'])
  })

  test('keeps its summary', async () => {
    assert.equal((await open(PAGE, workspace([], [change(PAGE, 'summary', 'What we learned')])))?.slots.subtitle?.value, 'What we learned')
  })

  test('keeps its row in the team and on a card, beside a file whose app is still there', async () => {
    const query = workspace([SHIP])
    const listed = (await resolveFolderContents(TEAM, query, nobody)).files
    assert.deepEqual(listed.map((f) => [f.slots.title?.value, f.noun, f.unclaimed]), [
      ['Autumn launch', 'project', undefined], ['Fix the gate', 'issue', undefined], ['Gate notes', 'document', true], ['March, Karlín', 'invoice', true],
    ])
    const cards = await resolveForeignRoots([ISSUE, PAGE], query)
    assert.deepEqual(cards.map((f) => [f.slots.title?.value, f.unclaimed]).sort(), [['Fix the gate', undefined], ['Gate notes', true]])
  })

  test('stays under its parent, and is hidden with an archived one', async () => {
    const [issue] = await resolveForeignRoots([ISSUE], workspace([]))
    assert.equal(issue?.parentRef, PROJECT)
    const { files: left } = await resolveFolderContents(TEAM, workspace([], [change(PROJECT, 'archived', 'true')]), nobody)
    assert.deepEqual(left.map((f) => f.address), [PAGE, INVOICE])
  })

  test('says nothing of the files under it that an added app does open', async () => {
    // An app that opens issues and no projects: the project is plain, its issue is not.
    const issues = event({
      kind: 31990, pubkey: 'd'.repeat(64), tags: [['d', 'issues'], ['k', '30851'], ['web', 'https://issues.example/o/<bech32>', 'naddr']],
      content: JSON.stringify({ name: 'Issues', records, projections: { 30851: row('issue') } }),
    })
    for (const [apps, plain] of [[[], true], [['d'.repeat(64)], undefined]] as const) {
      const query = workspace([...apps], [issues])
      const [listed] = await resolveForeignRoots([PROJECT], query, undefined, { children: true })
      const opened = await open(PROJECT, query)
      for (const project of [listed, opened]) {
        assert.equal(project?.unclaimed, true)
        assert.deepEqual(project?.children?.map((c) => [c.address, c.unclaimed]), [[ISSUE, plain]])
      }
    }
  })

  test('takes a comment, written as on any file', async () => {
    const pointer = { kind: 30851, pubkey: AUTHOR, identifier: id(2), relays: [] }
    const acting = await resolveActingManifest(pointer, undefined, workspace([]))
    assert.ok(acting)
    const built = buildActionEvent({ manifest: acting.manifest, kind: 30851, address: ISSUE, objectAuthor: AUTHOR, folder: TEAM, actionId: 'comment', value: 'Done?', pubkey: AUTHOR, createdAtMs: 1 })
    assert.ok(typeof built !== 'string', String(built))
    assert.deepEqual([built.kind, built.content, built.tags.find((t) => t[0] === 'A')?.[1]], [1111, 'Done?', ISSUE])
  })

  test('still has no app: a caller that writes or creates is told so', async () => {
    assert.equal(await resolveManifest({ kind: 30851, pubkey: AUTHOR, identifier: '', relays: [] }, workspace([])), null)
  })

  test('reads the same when its app was looked up with many others at once', async () => {
    const cache = createProjectionCache()
    const query = workspace([])
    await seedManifests([{ kind: 30851, pubkey: AUTHOR, identifier: id(2), relays: [] }], query, cache)
    assert.deepEqual((await resolveForeignRoots([ISSUE], query, cache)).map((o) => [o.slots.title?.value, o.unclaimed]), [['Fix the gate', true]])
  })

  test('that this reader cannot read is still unreadable, and on no list', async () => {
    const hidden = `30842:${AUTHOR}:${id(9)}`
    const object = await open(hidden, workspace([]))
    assert.deepEqual([object?.unreachable, object?.unclaimed], [true, undefined])
    assert.deepEqual(await resolveForeignRoots([hidden], workspace([])), [])
  })
})

describe('when nobody can tell which app opens it', () => {
  test('a list of apps not heard draws nothing, and is asked again', async () => {
    const cache = createProjectionCache()
    assert.equal(await resolveForeignObject(ISSUE, workspace(null), nobody, 0, cache), null)
    assert.equal(await resolveForeignObject(INVOICE, workspace(null), nobody, 0, cache), null)
    assert.equal((await resolveForeignObject(ISSUE, workspace([SHIP]), nobody, 0, cache))?.appName, 'Ship')
    assert.equal((await resolveForeignObject(INVOICE, workspace([SHIP]), nobody, 0, cache))?.unclaimed, true)
  })

  test('a refused read is a failure, never "no app"', async () => {
    const query = workspace([])
    const refusing = async (filters: Record<string, unknown>[]) => {
      if (filters.some((f) => (f.kinds as number[] | undefined)?.includes(31990))) throw new Error('rate-limited')
      return query(filters)
    }
    await assert.rejects(open(ISSUE, refusing), /rate-limited/)
  })
})

describe('a file of a type no app describes', () => {
  const FILE = `30852:${AUTHOR}:${id(5)}`
  const typed = (k: string, ...tags: string[][]) => [first(FILE, ['k', k], ['set', 'title', 'Forty-two'], ...tags)]

  test('says its type by the last part of its name, and no word for a name of another shape', async () => {
    assert.equal((await open(INVOICE, workspace([])))?.noun, 'invoice')
    assert.equal((await open(FILE, workspace([], typed('acme.purchase-order'))))?.noun, 'purchase order')
    const odd = await open(FILE, workspace([], typed('Whatever <b>')))
    assert.deepEqual([odd?.slots.title?.value, odd?.noun, odd?.unclaimed], ['Forty-two', undefined, true])
  })

  test('that describes another type is on no list, and reads when it is linked', async () => {
    const query = workspace([], typed('acme.settings', ['of', 'acme.invoice']), [INVOICE, FILE])
    assert.deepEqual((await resolveFolderContents(TEAM, query, nobody)).files.map((f) => f.address), [INVOICE])
    assert.deepEqual(await resolveForeignRoots([FILE], query), [])
    assert.equal((await resolveForeignObjects([FILE], query, nobody))[FILE]?.slots.title?.value, 'Forty-two')
  })
})

describe('a link to a removed app’s file', () => {
  const url = `https://leaf.example/document/gate-notes-${id(3)}`
  const tags = [['h', TEAM], ['a', PAGE], ['o', id(3)]]
  const reader = async (asked: string) => {
    const links = linkReader({ query: workspace([SHIP]), retries: 0 })
    await links.ask([asked])
    return links
  }

  test('names the file its message recorded', async () => {
    const links = await reader(url)
    assert.equal(links.known(url), undefined, 'no added app declares the host')
    assert.equal(links.knownIn(tags)(url), PAGE)
    assert.equal(links.knownIn([['h', TEAM]])(url), undefined, 'a description records nothing: a plain address')
  })

  test('names it on another app’s host too, where only the type word is the removed app’s', async () => {
    const swapped = `https://ship.example/document/gate-notes-${id(3)}`
    const links = await reader(swapped)
    assert.equal(links.known(swapped), undefined, 'no added app declares the word')
    assert.equal(links.knownIn(tags)(swapped), PAGE)
  })

  test('is not read from the tags where an added app’s shape reads it, and another’s file could be put under it', async () => {
    const other = `https://ship.example/issue/x-${id(8)}`
    assert.equal((await reader(other)).knownIn([['a', `30851:${LEAF}:${id(8)}`]])(other), undefined)
    for (const host of ['ship.example:443', 'ship%2Eexample']) {
      const spelled = other.replace('ship.example', host)
      assert.equal((await reader(spelled)).knownIn([['a', `30851:${LEAF}:${id(8)}`]])(spelled), undefined, host)
    }
  })

  test('names nothing until the link’s own answer is back', () => {
    const other = `https://ship.example/issue/x-${id(8)}`
    const links = linkReader({ query: workspace([SHIP]), retries: 0 })
    assert.equal(links.knownIn([['a', `30851:${LEAF}:${id(8)}`]])(other), undefined)
  })

  test('names nothing when no tag, or more than one, is the file, or it links one message', () => {
    assert.equal(interop.linkNamedByTags(url, [['a', ISSUE]]), undefined)
    assert.equal(interop.linkNamedByTags(url, [['a', PAGE], ['a', `30842:${SHIP}:${id(3)}`]]), undefined)
    assert.equal(interop.linkNamedByTags(`${url}?thread=${'e'.repeat(64)}`, tags), undefined)
  })

  test('written as /o/<naddr> names that address, when it was recorded', () => {
    const byAddress = `https://leaf.example/o/${encodeNaddr({ kind: 30842, pubkey: AUTHOR, identifier: id(3), relays: [] })}`
    assert.equal(interop.linkNamedByTags(byAddress, tags), PAGE)
    assert.equal(interop.linkNamedByTags(byAddress, [['a', ISSUE]]), undefined)
  })
})
