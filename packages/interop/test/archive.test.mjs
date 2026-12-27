/**
 * Archive is one concept for every file, and hides its subtree — FOL-46.
 *
 * The claims under test:
 *
 * - any file is archived by one change, `archived = 'true'` on its address,
 *   and restored by an empty value — a record, a bare file, a Folder;
 * - the cascade is computed when reading and never written to the children: an
 *   archived parent hides what is under it, and unarchiving it restores exactly
 *   what was there;
 * - a file another Folder also lists stays visible there;
 * - a link still opens an archived file, and says so, with the resolution.
 *
 * The app is one nobody wrote — a hive log whose hives hold inspections — for
 * the reason `folder-contents` gives: a rule that only held for Ship would be
 * measuring an integration.
 */
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import {
  resolveFolderContents,
  resolveForeignObject,
  resolveForeignObjects,
  resolveForeignRoots,
  listFolders,
  topLevelFolders,
  archiveImpact,
  isArchived,
  planArchiveFolder,
  planMoveFromFolders,
  buildActionEvent,
  filesOf,
  KIND_BARE_FILE,
  KIND_FOLDER_STATE,
} from '../dist/index.js'
import { FILE_KINDS } from '@estiva-app/protocol'
import { schnorr } from '@noble/curves/secp256k1'
import { sha256 } from '@noble/hashes/sha256'
import { bytesToHex, hexToBytes, utf8ToBytes } from '@noble/hashes/utils'
import { withListRead } from './list-read.mjs'
import { withAppList } from './appList.ts'

/** The fake relay, answering the list and open reads as the relay does (§6.13). */
function relay(given) {
  const events = withAppList(given)
  return withListRead(plainRelay(events), events)
}

const KEEPER = 'a'.repeat(64)
const HELPER = 'c'.repeat(64)
const RELAY = 'f'.repeat(64)
const APIARY = '7b32200c-e4c0-4216-b79a-8490fc05e0bd'
const ORCHARD = '05bebd5b-b699-4bd4-af50-f5377df0fd67'
const HIVE_TALK = '11111111-0000-4000-8000-000000000001'
const HIVE = 30871
const INSPECTION = 30872

let seq = 0
const event = (partial) => ({
  id: String(++seq).padStart(64, '0'),
  sig: '',
  pubkey: KEEPER,
  created_at: 1_700_000_000 + seq,
  tags: [],
  content: '',
  ...partial,
})

const plainRelay = (given, events = withAppList(given)) => async (filters) =>
  events.filter((e) =>
    filters.some((f) => {
      if (f.kinds && !f.kinds.includes(e.kind)) return false
      if (f.authors && !f.authors.includes(e.pubkey)) return false
      for (const [key, want] of Object.entries(f)) {
        if (!key.startsWith('#')) continue
        const held = e.tags.filter((t) => t[0] === key.slice(1)).map((t) => t[1])
        if (!want.some((v) => held.includes(v))) return false
      }
      return true
    }),
  )

const addressOf = (e) => `${e.kind}:${e.pubkey}:${e.tags.find((t) => t[0] === 'd')[1]}`

const hiveLog = event({
  kind: 31990,
  tags: [['d', 'hive-log'], ['k', String(HIVE)], ['k', String(INSPECTION)]],
  content: JSON.stringify({
    name: 'Hive log',
    records: {
      changeKind: 1851,
      targetTag: 'a',
      fieldTag: 'field',
      valueTag: 'value',
      order: ['ts', 'created_at', 'id'],
      rule: 'last-write-wins-per-field',
      hiddenWhen: { field: 'archived', equals: 'true' },
    },
    projections: {
      [HIVE]: {
        widget: 'card',
        slots: { title: { tag: 'title' }, list: { children: { kind: INSPECTION, via: 'a', limit: 200 } } },
      },
      [INSPECTION]: { widget: 'card', slots: { title: { tag: 'title' } } },
    },
    actions: [
      {
        id: 'archive',
        label: 'Archive',
        description: 'Take a hive and its inspections out of every list, or bring them back with an empty value.',
        effect: 'writes',
        appliesTo: [String(HIVE), String(INSPECTION)],
        emits: { kind: 1851, field: 'archived' },
        input: { type: 'string' },
      },
    ],
  }),
})

const channelOf = (id, name) => event({ kind: 39000, pubkey: RELAY, tags: [['d', id], ['name', name]] })
const apiary = channelOf(APIARY, 'Apiary')
const orchard = channelOf(ORCHARD, 'Orchard')
// The relay's admin list: a Folder's archive counts only from these (SPEC §3.2, MAN-17).
const adminsOf = (id, ...people) => event({ kind: 39001, pubkey: RELAY, tags: [['d', id], ...people.map((p) => ['p', p, 'owner'])] })
const apiaryAdmins = adminsOf(APIARY, HELPER)
const orchardAdmins = adminsOf(ORCHARD, HELPER)
const hiveTalk = channelOf(HIVE_TALK, 'Hive talk')

// A hive whose conversation is its own channel, and two inspections in it.
const hive = event({ kind: HIVE, tags: [['d', 'north'], ['title', 'North hive'], ['h', HIVE_TALK]] })
const inspect = (d, title) =>
  event({ kind: INSPECTION, pubkey: HELPER, tags: [['d', d], ['title', title], ['a', addressOf(hive)], ['h', HIVE_TALK]] })
const spring = inspect('spring', 'Spring inspection')
const summer = inspect('summer', 'Summer inspection')

const stateOf = (id, name, addresses) =>
  event({ kind: KIND_FOLDER_STATE, pubkey: RELAY, tags: [['d', id], ['name', name], ...addresses.map((a) => ['a', a])] })

let clock = 1_800_000_000
/** An archive change, or with `archived: false` the restore. SPEC's shape. */
const archive = (address, { folder = APIARY, archived = true, note = '', by = HELPER } = {}) => {
  clock += 10
  return event({
    kind: 1851,
    pubkey: by,
    created_at: clock,
    tags: [['a', address], ['field', 'archived'], ['value', archived ? 'true' : ''], ['h', folder], ['ts', String(clock * 1000)]],
    content: note,
  })
}

const titles = (contents) => contents.files.map((f) => f.slots.title?.value)
const noPeople = async () => ({})

describe('an archived parent hides what is under it, and unarchiving restores it', () => {
  // The hive's own channel lists by containment: the hive and both inspections.
  test('a hive and its inspections are listed until the hive is archived', async () => {
    const live = await resolveFolderContents(HIVE_TALK, relay([hiveLog, hiveTalk, hive, spring, summer]), noPeople)
    assert.deepEqual(new Set(titles(live)), new Set(['North hive', 'Spring inspection', 'Summer inspection']))

    const archived = archive(addressOf(hive), { folder: HIVE_TALK })
    const hidden = await resolveFolderContents(HIVE_TALK, relay([hiveLog, hiveTalk, hive, spring, summer, archived]), noPeople)
    assert.deepEqual(titles(hidden), [], 'the inspections went with their hive')
  })

  test('nothing was written to the inspections, so unarchiving the hive restores them all', async () => {
    const archived = archive(addressOf(hive), { folder: HIVE_TALK })
    const restored = archive(addressOf(hive), { folder: HIVE_TALK, archived: false })
    const events = [hiveLog, hiveTalk, hive, spring, summer, archived, restored]
    const back = await resolveFolderContents(HIVE_TALK, relay(events), noPeople)
    assert.equal(back.files.length, 3)
  })

  test('an inspection archived on its own stays archived when the hive comes back', async () => {
    const own = archive(addressOf(spring), { folder: HIVE_TALK })
    const archived = archive(addressOf(hive), { folder: HIVE_TALK })
    const restored = archive(addressOf(hive), { folder: HIVE_TALK, archived: false })
    const events = [hiveLog, hiveTalk, hive, spring, summer, own, archived, restored]
    const back = await resolveFolderContents(HIVE_TALK, relay(events), noPeople)
    assert.deepEqual(new Set(titles(back)), new Set(['North hive', 'Summer inspection']))
  })

  test('includeArchived returns them marked, each saying what it is archived with', async () => {
    const archived = archive(addressOf(hive), { folder: HIVE_TALK, note: 'Hive moved to the orchard.' })
    const events = [hiveLog, hiveTalk, hive, spring, summer, archived]
    const all = await resolveFolderContents(HIVE_TALK, relay(events), noPeople, undefined, { includeArchived: true })
    const byTitle = Object.fromEntries(all.files.map((f) => [f.slots.title?.value, f.archived]))
    assert.deepEqual(byTitle['North hive'], { by: HELPER, at: archived.created_at, resolution: 'Hive moved to the orchard.' })
    assert.equal(byTitle['Spring inspection'].with, addressOf(hive))
    assert.equal(byTitle['Spring inspection'].resolution, 'Hive moved to the orchard.')
  })

  test('archivedChildren keeps an inspection archived on its own on its live hive, marked; without it, it is left out (PEE-58)', async () => {
    // The hive log hides an archived record (`hiddenWhen`), as Ship does: that is an archive too, so it is kept.
    const own = archive(addressOf(spring), { folder: HIVE_TALK, note: 'Queen replaced.' })
    const events = [hiveLog, hive, spring, summer, own]
    const children = (card) => Object.fromEntries(card.children.map((c) => [c.slots.title?.value, c.archived]))
    const plain = await resolveForeignObject(addressOf(hive), relay(events), noPeople)
    assert.deepEqual(children(plain), { 'Summer inspection': undefined })
    const kept = await resolveForeignObject(addressOf(hive), relay(events), noPeople, 0, undefined, { archivedChildren: true })
    assert.deepEqual(children(kept), {
      'Spring inspection': { by: HELPER, at: own.created_at, resolution: 'Queen replaced.' },
      'Summer inspection': undefined,
    })
    const set = await resolveForeignObjects([addressOf(hive)], relay(events), noPeople, undefined, { archivedChildren: true })
    assert.deepEqual(children(set[addressOf(hive)]), children(kept))
  })

  test('a parent in another Folder is read once, and hides its child here', async () => {
    // The inspection is listed in the apiary; its hive is listed nowhere here.
    const archived = archive(addressOf(hive), { folder: HIVE_TALK })
    const events = [hiveLog, apiary, hive, spring, archived, stateOf(APIARY, 'Apiary', [addressOf(spring)])]
    assert.deepEqual(titles(await resolveFolderContents(APIARY, relay(events), noPeople)), [])
    assert.deepEqual(
      titles(await resolveFolderContents(APIARY, relay(events.filter((e) => e !== archived)), noPeople)),
      ['Spring inspection'],
    )
  })

  test('a parent in another Folder is not archived by a change signed from a third Folder (SPEC §6.2)', async () => {
    // The hive's root is in Hive talk; an archive signed from the orchard is not its Folder's word.
    const elsewhere = archive(addressOf(hive), { folder: ORCHARD })
    const events = [hiveLog, apiary, hive, spring, elsewhere, stateOf(APIARY, 'Apiary', [addressOf(spring)])]
    assert.deepEqual(titles(await resolveFolderContents(APIARY, relay(events), noPeople)), ['Spring inspection'])
  })

  test('above another Folder’s parent, the closest archived file still hides the child, by name (SPEC §6.5)', async () => {
    // Page C is listed in the apiary; B and A live in Hive talk, and only A is archived.
    const page = (d, parent) =>
      event({ kind: KIND_BARE_FILE, tags: [['d', d], ['title', d.toUpperCase()], ['h', HIVE_TALK], ...(parent ? [['a', parent]] : [])] })
    const a = page('a')
    const b = page('b', addressOf(a))
    const c = page('c', addressOf(b))
    const archived = archive(addressOf(a), { folder: HIVE_TALK })
    const events = [apiary, hiveTalk, a, b, c, archived, stateOf(APIARY, 'Apiary', [addressOf(c)])]
    assert.deepEqual(titles(await resolveFolderContents(APIARY, relay(events), noPeople)), [])
    const all = await resolveFolderContents(APIARY, relay(events), noPeople, undefined, { includeArchived: true })
    assert.equal(all.files[0].archived.with, addressOf(a))
  })

  test('above another Folder’s parent, a level no app can read ends the walk and its archive does not count (SPEC §6.5)', async () => {
    // Page C is listed in the apiary; its parent is a kind no app claims, archived in SPEC's shape.
    const unclaimed = event({ kind: 30899, tags: [['d', 'ledger'], ['title', 'Ledger'], ['h', HIVE_TALK]] })
    const c = event({ kind: KIND_BARE_FILE, tags: [['d', 'c'], ['title', 'C'], ['h', HIVE_TALK], ['a', addressOf(unclaimed)]] })
    const archived = archive(addressOf(unclaimed), { folder: HIVE_TALK })
    const events = [apiary, hiveTalk, unclaimed, c, archived, stateOf(APIARY, 'Apiary', [addressOf(c)])]
    assert.deepEqual(titles(await resolveFolderContents(APIARY, relay(events), noPeople)), ['C'])
  })

  test('one parent in another Folder, two children drawn by two apps: each app reads it by its own rule', async () => {
    // A second app draws the hive too, with notes under it, and archives with a change kind of its own.
    const NOTE = 30873
    const beeBoard = event({
      kind: 31990,
      tags: [['d', 'bee-board'], ['k', String(HIVE)], ['k', String(NOTE)]],
      content: JSON.stringify({
        name: 'Bee board',
        records: { ...JSON.parse(hiveLog.content).records, changeKind: 1852 },
        projections: {
          [HIVE]: { widget: 'card', slots: { title: { tag: 'title' }, list: { children: { kind: NOTE, via: 'a', limit: 200 } } } },
          [NOTE]: { widget: 'card', slots: { title: { tag: 'title' } } },
        },
      }),
    })
    const note = event({ kind: NOTE, tags: [['d', 'swarm'], ['title', 'Swarm note'], ['a', addressOf(hive)], ['h', HIVE_TALK]] })
    const boardArchive = { ...archive(addressOf(hive), { folder: HIVE_TALK }), kind: 1852 }
    // The inspection is listed first, so a walk keyed by the parent alone reads it by the hive log's rule for both.
    const events = [hiveLog, beeBoard, apiary, hiveTalk, hive, spring, note, boardArchive, stateOf(APIARY, 'Apiary', [addressOf(spring), addressOf(note)])]
    assert.deepEqual(titles(await resolveFolderContents(APIARY, relay(events), noPeople)), ['Spring inspection'])
  })

  test('two files under each other do not loop', async () => {
    const a = event({ kind: KIND_BARE_FILE, tags: [['d', 'a'], ['title', 'A'], ['h', APIARY], ['a', `${KIND_BARE_FILE}:${KEEPER}:b`]] })
    const b = event({ kind: KIND_BARE_FILE, tags: [['d', 'b'], ['title', 'B'], ['h', APIARY], ['a', `${KIND_BARE_FILE}:${KEEPER}:a`]] })
    const contents = await resolveFolderContents(APIARY, relay([apiary, a, b, stateOf(APIARY, 'Apiary', [addressOf(a), addressOf(b)])]), noPeople)
    assert.deepEqual(new Set(titles(contents)), new Set(['A', 'B']))
  })
})

describe('a link still opens an archived file, and says so', () => {
  test('a hive reached by address carries its archive and resolution', async () => {
    const archived = archive(addressOf(hive), { folder: HIVE_TALK, note: 'Swarmed in June.' })
    const found = await resolveForeignObject(addressOf(hive), relay([hiveLog, hive, archived]), noPeople)
    assert.ok(isArchived(found))
    assert.equal(found.archived.resolution, 'Swarmed in June.')
    assert.equal(found.archived.with, undefined, 'archived itself, not with anything')
  })

  test('an inspection reached by address is archived with its hive', async () => {
    const archived = archive(addressOf(hive), { folder: HIVE_TALK, note: 'Swarmed in June.' })
    const events = [hiveLog, hive, spring, archived]
    const withParent = { archivedWith: true }
    const found = await resolveForeignObject(addressOf(spring), relay(events), noPeople, 0, undefined, withParent)
    assert.equal(found.archived.with, addressOf(hive))
    assert.equal(found.archived.resolution, 'Swarmed in June.')
    const live = await resolveForeignObject(addressOf(spring), relay([hiveLog, hive, spring]), noPeople, 0, undefined, withParent)
    assert.equal(isArchived(live), false)
  })

  test('the parent is read only when asked for, and then in one more request for a whole set', async () => {
    const archived = archive(addressOf(hive), { folder: HIVE_TALK })
    const inner = relay([hiveLog, hive, spring, summer, archived])
    let posts = 0
    const counting = async (filters) => {
      posts++
      return inner(filters)
    }
    const plain = await resolveForeignObject(addressOf(spring), counting, noPeople)
    assert.equal(isArchived(plain), false, 'not asked, not read')
    const before = posts
    posts = 0
    await resolveForeignObject(addressOf(spring), counting, noPeople, 0, undefined, { archivedWith: true })
    assert.equal(posts, before + 1)

    const set = await resolveForeignObjects([addressOf(spring), addressOf(summer)], inner, noPeople, undefined, { archivedWith: true })
    assert.deepEqual(Object.values(set).map((o) => o.archived?.with), [addressOf(hive), addressOf(hive)])
  })

  test('a change archiving one file does not archive another it also names', async () => {
    const archived = archive(addressOf(spring), { folder: HIVE_TALK })
    archived.tags.push(['a', addressOf(summer)])
    const found = await resolveForeignObject(addressOf(summer), relay([hiveLog, summer, archived]), noPeople)
    assert.equal(isArchived(found), false)
  })

  test('a Folder busy with other changes still reads its archive', async () => {
    // 600 status changes on the hive, newer than the archive: past the shared filter's page.
    const archived = archive(addressOf(apiary))
    const busy = Array.from({ length: 600 }, (_, i) =>
      event({ kind: 1851, created_at: 1_900_000_000 + i, tags: [['a', addressOf(hive)], ['field', 'status'], ['value', 'open'], ['h', APIARY]] }),
    )
    const limited = (events) => async (filters) => {
      const out = []
      for (const f of filters) out.push(...(await relay(events)([f])).sort((a, b) => b.created_at - a.created_at).slice(0, f.limit ?? Infinity))
      return out
    }
    const contents = await resolveFolderContents(APIARY, limited([hiveLog, apiary, apiaryAdmins, hive, stateOf(APIARY, 'Apiary', [addressOf(hive)]), archived, ...busy]), noPeople)
    assert.ok(contents.archived, 'the archive was not pushed off the page')
  })

  test('Ship’s placeholder note is not a resolution', async () => {
    const archived = archive(addressOf(hive), { folder: HIVE_TALK, note: 'archived' })
    const found = await resolveForeignObject(addressOf(hive), relay([hiveLog, hive, archived]), noPeople)
    assert.ok(isArchived(found))
    assert.equal('resolution' in found.archived, false)
  })

  test('only `true` archives: any other value reads as live, as `hiddenWhen` does', async () => {
    const odd = archive(addressOf(hive), { folder: HIVE_TALK })
    odd.tags = odd.tags.map((t) => (t[0] === 'value' ? ['value', 'yes'] : t))
    const found = await resolveForeignObject(addressOf(hive), relay([hiveLog, hive, odd]), noPeople)
    assert.equal(isArchived(found), false)
  })
})

describe('reached by address, a file is archived with the closest archived file above it (SPEC §6.5, PEEKM-2)', () => {
  // Pages A > B > C, as a document app nests them.
  const page = (d, parent) =>
    event({ kind: KIND_BARE_FILE, tags: [['d', d], ['title', d.toUpperCase()], ['h', APIARY], ...(parent ? [['a', addressOf(parent)]] : [])] })
  const a = page('a')
  const b = page('b', a)
  const c = page('c', b)
  const withParent = { archivedWith: true }
  const open = (events) => resolveForeignObject(addressOf(c), relay(events), noPeople, 0, undefined, withParent)

  test('a page two levels under an archived page is archived with it', async () => {
    const found = await open([a, b, c, archive(addressOf(a))])
    assert.equal(found.archived?.with, addressOf(a))
  })

  test('with two archived above it, the closer one is named; unarchived, the next one is', async () => {
    const both = [a, b, c, archive(addressOf(a)), archive(addressOf(b))]
    assert.equal((await open(both)).archived?.with, addressOf(b))
    const bBack = [...both, archive(addressOf(b), { archived: false })]
    assert.equal((await open(bBack)).archived?.with, addressOf(a))
  })

  test('a page archived itself keeps its own archive when a page above is archived too', async () => {
    const own = archive(addressOf(c), { note: 'Done with C.' })
    const found = await open([a, b, c, archive(addressOf(a)), own])
    assert.equal(found.archived?.with, undefined)
    assert.equal(found.archived?.resolution, 'Done with C.')
  })

  test('nothing above it archived, or the archive taken back: open', async () => {
    assert.equal(isArchived(await open([a, b, c])), false)
    assert.equal(isArchived(await open([a, b, c, archive(addressOf(a)), archive(addressOf(a), { archived: false })])), false)
  })

  test('an archive of an ancestor signed in another Folder is ignored, at every level (SPEC §6.2)', async () => {
    assert.equal(isArchived(await open([a, b, c, archive(addressOf(b), { folder: ORCHARD })])), false, 'its parent')
    assert.equal(isArchived(await open([a, b, c, archive(addressOf(a), { folder: ORCHARD })])), false, 'its grandparent')
  })

  test('an ancestor this reader cannot see ends the walk, as not archived', async () => {
    assert.equal(isArchived(await open([c, archive(addressOf(b))])), false, 'its parent')
    assert.equal(isArchived(await open([b, c, archive(addressOf(a))])), false, 'its grandparent')
  })

  test('a page moved out from under the archived page reopens what is under it', async () => {
    clock += 10
    const bMovedToTop = event({
      kind: 1851,
      created_at: clock,
      tags: [['a', addressOf(b)], ['field', 'parent'], ['value', ''], ['h', APIARY], ['ts', String(clock * 1000)]],
    })
    assert.equal(isArchived(await open([a, b, c, archive(addressOf(a)), bMovedToTop])), false)
  })
})

describe('a Folder is archived the way any file is', () => {
  const topic = event({ kind: KIND_BARE_FILE, tags: [['d', 'queens'], ['title', 'Queens'], ['h', APIARY]] })
  const both = [addressOf(hive), addressOf(topic)]

  test('planArchiveFolder writes the change buildActionEvent writes for any other file', () => {
    const [folderChange] = planArchiveFolder(HELPER, 1_800_000_000_123, {
      folder: APIARY,
      channel: addressOf(apiary),
      archived: true,
      resolution: 'Season over.',
    })
    const own = JSON.parse(hiveLog.content)
    const fileChange = buildActionEvent({
      manifest: { ...own, actions: own.actions.map((a) => ({ ...a, appliesTo: '30850' })) },
      kind: 30850,
      address: addressOf(apiary),
      objectAuthor: RELAY,
      folder: APIARY,
      actionId: 'archive',
      value: 'true',
      note: 'Season over.',
      pubkey: HELPER,
      createdAtMs: 1_800_000_000_123,
    })
    assert.deepEqual(folderChange, fileChange)
    const [restore] = planArchiveFolder(HELPER, 1, { folder: APIARY, channel: addressOf(apiary), archived: false, resolution: 'ignored' })
    assert.deepEqual([restore.tags.find((t) => t[0] === 'value'), restore.content], [['value', ''], ''])
    // Always the Folder's own `h` (SPEC §3.3): readers count no other (MAN-17).
    const [nested] = planArchiveFolder(HELPER, 1, { folder: APIARY, channel: addressOf(apiary), archived: true, into: ORCHARD })
    assert.deepEqual(nested.tags.find((t) => t[0] === 'h'), ['h', APIARY])
  })

  test('an app’s own change tags are read for a parent and for a child, not only for the file itself', async () => {
    // The hive log, rewritten to fold `f`/`v` rather than SPEC's `field`/`value`.
    const own = { ...JSON.parse(hiveLog.content) }
    own.records = { ...own.records, fieldTag: 'f', valueTag: 'v' }
    const log = event({ ...hiveLog, id: 'e'.repeat(64), content: JSON.stringify(own), created_at: hiveLog.created_at + 1 })
    const archived = event({ kind: 1851, pubkey: HELPER, tags: [['a', addressOf(hive)], ['f', 'archived'], ['v', 'true'], ['h', HIVE_TALK]] })
    const found = await resolveForeignObject(addressOf(spring), relay([log, hive, spring, archived]), noPeople, 0, undefined, { archivedWith: true })
    assert.equal(found.archived?.with, addressOf(hive), 'the parent is read by the app that draws it')
    const childArchived = event({ kind: 1851, pubkey: HELPER, tags: [['a', addressOf(summer)], ['f', 'archived'], ['v', 'true'], ['h', HIVE_TALK]] })
    const impact = await archiveImpact(addressOf(hive), relay([log, hive, spring, summer, childArchived]))
    assert.deepEqual(impact.hides, [{ kind: INSPECTION, count: 1 }], 'an archived child is not counted as live')
  })

  test('an archived Folder is not top-level, and says why; restoring brings it back', async () => {
    const archived = archive(addressOf(apiary), { note: 'Season over.' })
    const base = [apiary, orchard, apiaryAdmins, stateOf(APIARY, 'Apiary', []), stateOf(ORCHARD, 'Orchard', [])]
    const folders = await listFolders(relay([...base, archived]))
    const held = folders.find((f) => f.id === APIARY)
    assert.equal(held.channel, addressOf(apiary))
    assert.deepEqual(held.archived, { by: HELPER, at: archived.created_at, resolution: 'Season over.' })
    assert.deepEqual(topLevelFolders(folders).map((f) => f.id), [ORCHARD])

    const restored = archive(addressOf(apiary), { archived: false })
    const back = await listFolders(relay([...base, archived, restored]))
    assert.deepEqual(new Set(topLevelFolders(back).map((f) => f.id)), new Set([APIARY, ORCHARD]))
  })

  test('a Folder’s archive counts only from its owners and admins, in its own h', async () => {
    const base = [apiary, stateOf(APIARY, 'Apiary', [])]
    const archivedOf = async (events) => (await listFolders(relay([...base, ...events]))).find((f) => f.id === APIARY).archived
    const opened = async (events) => (await resolveFolderContents(APIARY, relay([...base, ...events]), noPeople)).archived
    // A member who is not an admin: the relay accepts it, and it means nothing.
    assert.equal(await archivedOf([apiaryAdmins, archive(addressOf(apiary), { by: KEEPER })]), undefined)
    assert.equal(await opened([apiaryAdmins, archive(addressOf(apiary), { by: KEEPER })]), undefined)
    // An admin, from the Folder that used to list it: not its own h.
    assert.equal(await archivedOf([apiaryAdmins, archive(addressOf(apiary), { folder: ORCHARD })]), undefined)
    // An admin list somebody other than the relay signed.
    const forged = { ...adminsOf(APIARY, KEEPER), pubkey: KEEPER }
    assert.equal(await archivedOf([forged, archive(addressOf(apiary), { by: KEEPER })]), undefined)
    // The admin, in its own h: archived; and the listing says who may.
    const folders = await listFolders(relay([...base, apiaryAdmins, archive(addressOf(apiary))]))
    assert.equal(folders[0].archived?.by, HELPER)
    assert.deepEqual(folders[0].admins, [HELPER])
  })

  describe('a team with no owner is looked after by the workspace’s owners and admins (TEA-10)', () => {
    const WORKSPACE_ADMIN = 'd'.repeat(64)
    const WORKSPACE_OWNER = 'e'.repeat(64)
    // The relay's roster (NIP-43): one `member` tag per key, with its role; a service carries a fourth element.
    const rosterBy = (signer, ...members) => event({ kind: 13534, pubkey: signer, tags: [['-'], ...members.map((m) => ['member', ...m])] })
    const roster = rosterBy(RELAY, [WORKSPACE_ADMIN, 'admin'], [WORKSPACE_OWNER, 'owner', 'service'], [KEEPER, 'member'])
    // Its last owner left: the relay's list keeps the admin, and names no owner.
    const ownerless = event({ kind: 39001, pubkey: RELAY, tags: [['d', APIARY], ['p', HELPER, 'admin']] })
    const base = [apiary, stateOf(APIARY, 'Apiary', [])]
    const listed = async (events) => (await listFolders(relay([...base, ...events]))).find((f) => f.id === APIARY)
    const opened = (events) => resolveFolderContents(APIARY, relay([...base, ...events]), noPeople)

    test('a workspace admin’s archive counts on a team whose list names no owner, and the listing offers them Archive', async () => {
      const byWorkspaceAdmin = archive(addressOf(apiary), { by: WORKSPACE_ADMIN })
      const folder = await listed([ownerless, roster, byWorkspaceAdmin])
      assert.equal(folder.archived?.by, WORKSPACE_ADMIN)
      assert.deepEqual(new Set(folder.admins), new Set([HELPER, WORKSPACE_ADMIN, WORKSPACE_OWNER]))
      const contents = await opened([ownerless, roster, byWorkspaceAdmin])
      assert.equal(contents.archived?.by, WORKSPACE_ADMIN, 'opened by id, too')
      assert.deepEqual(new Set(contents.admins), new Set([HELPER, WORKSPACE_ADMIN, WORKSPACE_OWNER]))
      // A team with nobody on its list at all is looked after the same way.
      const empty = event({ kind: 39001, pubkey: RELAY, tags: [['d', APIARY]] })
      assert.equal((await listed([empty, roster, byWorkspaceAdmin])).archived?.by, WORKSPACE_ADMIN)
      // A plain member of the workspace is not one of them.
      assert.equal((await listed([ownerless, roster, archive(addressOf(apiary), { by: KEEPER })])).archived, undefined)
    })

    test('a nested team with no owner counts its archive from a workspace admin, in its own h', async () => {
      const peekLike = event({
        kind: 31990,
        pubkey: RELAY,
        tags: [['d', 'folders'], ['k', '39000']],
        content: JSON.stringify({ name: 'Folders', projections: { 39000: { widget: 'card', slots: { title: { tag: 'name' } } } } }),
      })
      const events = [peekLike, apiary, orchard, ownerless, roster, stateOf(APIARY, 'Apiary', []), stateOf(ORCHARD, 'Orchard', [addressOf(apiary)])]
      const gone = await resolveFolderContents(ORCHARD, relay([...events, archive(addressOf(apiary), { by: WORKSPACE_ADMIN })]), noPeople)
      assert.deepEqual(titles(gone), [])
      const stays = await resolveFolderContents(ORCHARD, relay([...events.filter((e) => e !== ownerless), apiaryAdmins, archive(addressOf(apiary), { by: WORKSPACE_ADMIN })]), noPeople)
      assert.deepEqual(titles(stays), ['Apiary'], 'with an owner, a workspace admin’s archive means nothing')
    })

    test('on a team with an owner, a workspace admin is not among who may archive it, and their archive means nothing', async () => {
      const byWorkspaceAdmin = archive(addressOf(apiary), { by: WORKSPACE_ADMIN })
      const folder = await listed([apiaryAdmins, roster, byWorkspaceAdmin])
      assert.equal(folder.archived, undefined)
      assert.deepEqual(folder.admins, [HELPER])
      assert.equal((await opened([apiaryAdmins, roster, byWorkspaceAdmin])).archived, undefined)
    })

    test('a DM, or a group with no team listing, is not looked after by the workspace’s admins', async () => {
      const byWorkspaceAdmin = archive(addressOf(apiary), { by: WORKSPACE_ADMIN })
      // No `kind:30890`: a conversation space, not a team (SPEC §3.1).
      const bare = [apiary, ownerless, roster, byWorkspaceAdmin]
      const unlisted = (await listFolders(relay(bare))).find((f) => f.id === APIARY)
      assert.equal(unlisted?.archived, undefined)
      assert.ok(!unlisted?.admins?.includes(WORKSPACE_ADMIN), 'listed without a listing')
      assert.ok(!(await resolveFolderContents(APIARY, relay(bare), noPeople)).admins?.includes(WORKSPACE_ADMIN), 'opened')
      // A DM nested in a team: the relay's 39000 for it says dm, and its list names no owner.
      const peekLike = event({
        kind: 31990,
        pubkey: RELAY,
        tags: [['d', 'folders'], ['k', '39000']],
        content: JSON.stringify({ name: 'Folders', projections: { 39000: { widget: 'card', slots: { title: { tag: 'name' } } } } }),
      })
      const dm = event({ kind: 39000, pubkey: RELAY, tags: [...apiary.tags.filter((t) => t[0] !== 't'), ['t', 'dm']] })
      const events = [peekLike, dm, orchard, ownerless, roster, stateOf(ORCHARD, 'Orchard', [addressOf(dm)])]
      const stays = await resolveFolderContents(ORCHARD, relay([...events, archive(addressOf(dm), { by: WORKSPACE_ADMIN })]), noPeople)
      assert.deepEqual(titles(stays), ['Apiary'], 'a workspace admin’s archive of a DM means nothing')
    })

    test('a roster somebody other than the relay signed is ignored', async () => {
      const forged = rosterBy(KEEPER, [KEEPER, 'owner'], [WORKSPACE_ADMIN, 'admin'])
      const folder = await listed([ownerless, forged, archive(addressOf(apiary), { by: KEEPER })])
      assert.equal(folder.archived, undefined)
      assert.deepEqual(folder.admins, [HELPER])
      assert.equal((await opened([ownerless, forged, archive(addressOf(apiary), { by: WORKSPACE_ADMIN })])).archived, undefined)
    })
  })

  describe('a team a person’s agent archived counts as its person’s archive (85a28cac)', () => {
    // Real keys: the agent's profile carries its person's NIP-OA line, which a reader verifies (SPEC §6.5).
    const personSk = hexToBytes('11'.repeat(32))
    const PERSON = bytesToHex(schnorr.getPublicKey(personSk))
    const AGENT = bytesToHex(schnorr.getPublicKey(hexToBytes('22'.repeat(32))))
    const WORKSPACE_ADMIN = 'd'.repeat(64)
    const ownerLine = ['auth', PERSON, '', bytesToHex(schnorr.sign(sha256(utf8ToBytes(`nostr:agent-auth:${AGENT}:`)), personSk))]
    const profile = ({ bot = true, line = ownerLine } = {}) =>
      event({ kind: 0, pubkey: AGENT, tags: line ? [line] : [], content: JSON.stringify({ name: 'Claude (steered by Person)', ...(bot ? { bot: true } : {}) }) })
    const rosterOf = (...members) => event({ kind: 13534, pubkey: RELAY, tags: [['-'], ...members.map((m) => ['member', ...m])] })
    const roster = rosterOf([PERSON, 'member'], [HELPER, 'member'], [WORKSPACE_ADMIN, 'admin'])
    const teamOf = (...rows) => event({ kind: 39001, pubkey: RELAY, tags: [['d', APIARY], ...rows.map(([key, role]) => ['p', key, role])] })
    const base = [apiary, stateOf(APIARY, 'Apiary', [])]
    const listed = async (events) => (await listFolders(relay([...base, ...events]))).find((f) => f.id === APIARY).archived
    const opened = async (events) => (await resolveFolderContents(APIARY, relay([...base, ...events]), noPeople)).archived
    const nested = async (events) => {
      const peekLike = event({
        kind: 31990,
        pubkey: RELAY,
        tags: [['d', 'folders'], ['k', '39000']],
        content: JSON.stringify({ name: 'Folders', projections: { 39000: { widget: 'card', slots: { title: { tag: 'name' } } } } }),
      })
      const all = [peekLike, apiary, orchard, stateOf(APIARY, 'Apiary', []), stateOf(ORCHARD, 'Orchard', [addressOf(apiary)]), ...events]
      return titles(await resolveFolderContents(ORCHARD, relay(all), noPeople))
    }
    const byAgent = (archived = true) => archive(addressOf(apiary), { by: AGENT, archived })

    test('an agent not on the list archives a team its person owns: archived, in the sidebar, opened by id and listed in another team', async () => {
      const events = [teamOf([PERSON, 'owner']), roster, profile(), byAgent()]
      assert.equal((await listed(events))?.by, AGENT)
      assert.equal((await opened(events))?.by, AGENT)
      assert.deepEqual(await nested(events), [], 'the team listing it leaves it out')
      // Its restore counts the same way.
      assert.equal(await listed([...events, byAgent(false)]), undefined)
    })

    test('an agent whose person is an admin of the team counts as well', async () => {
      assert.equal((await listed([teamOf([HELPER, 'owner'], [PERSON, 'admin']), roster, profile(), byAgent()]))?.by, AGENT)
    })

    test('it means nothing when its person is not on the team’s list, or has left the workspace, or no relay roster says who is in it', async () => {
      assert.equal(await listed([teamOf([HELPER, 'owner']), roster, profile(), byAgent()]), undefined, 'person not listed')
      const left = rosterOf([HELPER, 'member'])
      assert.equal(await listed([teamOf([PERSON, 'owner']), left, profile(), byAgent()]), undefined, 'person left')
      assert.equal(await opened([teamOf([PERSON, 'owner']), left, profile(), byAgent()]), undefined, 'person left, opened')
      const forged = { ...roster, pubkey: KEEPER }
      assert.equal(await listed([teamOf([PERSON, 'owner']), forged, profile(), byAgent()]), undefined, 'a roster the relay did not sign')
    })

    test('a profile that is not marked bot, or carries no owner line, names nobody', async () => {
      assert.equal(await listed([teamOf([PERSON, 'owner']), roster, profile({ bot: false }), byAgent()]), undefined)
      assert.equal(await listed([teamOf([PERSON, 'owner']), roster, profile({ line: null }), byAgent()]), undefined)
    })

    test('its newest profile decides: a person who disowned their agent since takes its archive away, and one who owned it since gives it', async () => {
      const owned = profile()
      const disowned = profile({ bot: false, line: null })
      const disownedSince = [teamOf([PERSON, 'owner']), roster, owned, disowned, byAgent()]
      assert.equal(await listed(disownedSince), undefined)
      assert.equal(await opened(disownedSince), undefined)
      const unmarked = profile({ bot: false, line: null })
      assert.equal((await listed([teamOf([PERSON, 'owner']), roster, unmarked, profile(), byAgent()]))?.by, AGENT)
    })

    test('an agent’s own owner row counts for nothing', async () => {
      // Listed before 8 Dec beside a person who is not its own: its archive is not that person's.
      const events = [teamOf([HELPER, 'owner'], [AGENT, 'owner']), roster, profile(), byAgent()]
      assert.equal(await listed(events), undefined)
      assert.equal(await opened(events), undefined)
      assert.deepEqual(await nested(events), ['Apiary'])
    })

    test('a team whose only owner row is an agent has no owner: the workspace’s admins look after it, and their agents do not', async () => {
      const agentOwned = teamOf([AGENT, 'owner'])
      const byWorkspaceAdmin = archive(addressOf(apiary), { by: WORKSPACE_ADMIN })
      assert.equal((await listed([agentOwned, roster, profile(), byWorkspaceAdmin]))?.by, WORKSPACE_ADMIN)
      assert.equal((await opened([agentOwned, roster, profile(), byWorkspaceAdmin]))?.by, WORKSPACE_ADMIN)
      // Its person a workspace admin, not on the team's list: the role is judged on the signer alone (SPEC §3.3).
      const personAdmin = rosterOf([PERSON, 'admin'], [HELPER, 'member'])
      assert.equal(await listed([teamOf([HELPER, 'admin']), personAdmin, profile(), byAgent()]), undefined)
    })

    test('an agent the roster still names as an admin never looks after a team with no owner: it holds no workspace role', async () => {
      const stale = rosterOf([PERSON, 'member'], [AGENT, 'admin'])
      const events = [teamOf([HELPER, 'admin']), stale, profile(), byAgent()]
      assert.equal(await listed(events), undefined)
      assert.equal(await opened(events), undefined)
    })

    test('a team with no archive change reads no profile', async () => {
      const asked = []
      const read = relay([...base, teamOf([PERSON, 'owner']), roster, profile()])
      await listFolders(async (filters) => (asked.push(...filters), read(filters)))
      assert.ok(!asked.some((f) => f.kinds?.includes(0)))
    })

    test('the profiles read are only the archived team’s owners and admins and who archived it, not every other team’s', async () => {
      const asked = []
      const orchardAdmins = event({ kind: 39001, pubkey: RELAY, tags: [['d', ORCHARD], ['p', WORKSPACE_ADMIN, 'owner']] })
      const read = relay([...base, orchard, stateOf(ORCHARD, 'Orchard', []), orchardAdmins, teamOf([PERSON, 'owner']), roster, profile(), byAgent()])
      await listFolders(async (filters) => (asked.push(...filters), read(filters)))
      const authors = asked.filter((f) => f.kinds?.includes(0)).flatMap((f) => f.authors ?? [])
      assert.deepEqual([...new Set(authors)].sort(), [AGENT, PERSON].sort())
    })
  })

  test('opened by id, an archived Folder still lists what it holds, and carries its archive', async () => {
    const archived = archive(addressOf(apiary), { note: 'Season over.' })
    const contents = await resolveFolderContents(APIARY, relay([hiveLog, apiary, apiaryAdmins, hive, topic, stateOf(APIARY, 'Apiary', both), archived]), noPeople)
    assert.equal(contents.archived.resolution, 'Season over.')
    assert.equal(contents.channel, addressOf(apiary))
    assert.deepEqual(new Set(titles(contents)), new Set(['North hive', 'Queens']))
    const empty = await resolveFolderContents(APIARY, relay([apiary, apiaryAdmins, stateOf(APIARY, 'Apiary', []), archived]), noPeople)
    assert.equal(empty.archived.resolution, 'Season over.', 'an empty Folder reads its archive too')
  })

  test('a nested Folder that is archived is left out of the Folder listing it', async () => {
    const archived = archive(addressOf(apiary))
    const events = [apiary, orchard, apiaryAdmins, stateOf(APIARY, 'Apiary', []), stateOf(ORCHARD, 'Orchard', [addressOf(apiary)])]
    // The orchard lists the apiary as a file; drawn with the relay's own 39000 projection, when there is one.
    const peekLike = event({
      kind: 31990,
      pubkey: RELAY,
      tags: [['d', 'folders'], ['k', '39000']],
      content: JSON.stringify({ name: 'Folders', projections: { 39000: { widget: 'card', slots: { title: { tag: 'name' } } } } }),
    })
    const live = await resolveFolderContents(ORCHARD, relay([peekLike, ...events]), noPeople)
    assert.deepEqual(titles(live), ['Apiary'])
    const gone = await resolveFolderContents(ORCHARD, relay([peekLike, ...events, archived]), noPeople)
    assert.deepEqual(titles(gone), [], 'archived, although its app folds nothing')
    // From a member who is not the apiary's admin, published in the orchard: means nothing (§3.2).
    const byMember = archive(addressOf(apiary), { by: KEEPER, folder: ORCHARD })
    const stays = await resolveFolderContents(ORCHARD, relay([peekLike, ...events, byMember]), noPeople)
    assert.deepEqual(titles(stays), ['Apiary'])
    // With no admin list read, no change counts.
    const unread = await resolveFolderContents(ORCHARD, relay([peekLike, ...events.filter((e) => e !== apiaryAdmins), archived]), noPeople)
    assert.deepEqual(titles(unread), ['Apiary'])
  })

  test('a record’s channel is archived with its record, and not with a topic published into it', async () => {
    const hiveArchived = archive(addressOf(hive), { folder: HIVE_TALK })
    const topicArchived = archive(addressOf(topic))
    const events = [apiary, hiveTalk, hive, topic, stateOf(APIARY, 'Apiary', both)]
    const folders = await listFolders(relay([...events, hiveArchived, topicArchived]))
    assert.equal(folders.find((f) => f.id === HIVE_TALK).archived.with, addressOf(hive))
    assert.equal(folders.find((f) => f.id === APIARY).archived, undefined, 'a topic’s `h` is its team, which it does not own')
  })

  test('without record channels, a listing reads no listed file, and its top-level Folders are the same (43e9a775)', async () => {
    const asked = []
    const spy = (events) => async (filters) => {
      asked.push(...filters)
      return relay(events)(filters)
    }
    const files = [hiveTalk, hive, topic, apiaryAdmins]
    const archivedApiary = [apiary, orchard, ...files, stateOf(APIARY, 'Apiary', both), stateOf(ORCHARD, 'Orchard', []), archive(addressOf(apiary))]
    const light = await listFolders(spy(archivedApiary), { recordChannels: false })
    const named = (filter) => Object.entries(filter).filter(([key]) => key.startsWith('#')).flatMap(([, values]) => values)
    assert.ok(
      asked.every((filter) => !named(filter).some((value) => [addressOf(hive), addressOf(topic), 'north', 'queens'].includes(value))),
      'nothing a Folder lists is asked for',
    )
    assert.equal(light.find((f) => f.id === APIARY).archived?.by, HELPER, 'a Folder’s own archive is still read')
    const full = await listFolders(relay(archivedApiary))
    assert.deepEqual(topLevelFolders(light).map((f) => f.id), topLevelFolders(full).map((f) => f.id))
    assert.deepEqual(topLevelFolders(light).map((f) => f.id), [ORCHARD])

    const nested = await listFolders(relay([apiary, orchard, stateOf(APIARY, 'Apiary', []), stateOf(ORCHARD, 'Orchard', [addressOf(apiary)])]), {
      recordChannels: false,
    })
    assert.deepEqual(nested.find((f) => f.id === APIARY).listedIn, [ORCHARD], 'a nested Folder is still not top-level')
  })

  // The relay's list read (§6.13), as buzz answers it: a request of `fields`
  // filters answers their first records and each one's current changes; one
  // mixing them with plain filters, or asking it of a kind the relay does not
  // keep as a file, is refused whole.
  const listing = (events) => async (filters) => {
    const byFields = filters.filter((f) => f.fields)
    if (byFields.length === 0) return relay(events)(filters)
    if (byFields.length !== filters.length) throw new Error('fields: every filter must ask for "fields": "newest"')
    if (byFields.some((f) => f.kinds.some((kind) => !FILE_KINDS.includes(kind)))) throw new Error('fields: kinds must be file kinds')
    const roots = await relay(events)(byFields)
    return [...roots, ...filesOf(events).filter((file) => roots.includes(file.root)).flatMap((file) => file.events.slice(1))]
  }
  const spying = (events) => {
    const asked = []
    const query = async (filters) => {
      asked.push(...filters)
      return listing(events)(filters)
    }
    // Every value asked for by `#a`: what reads a file's changes one by one.
    return { query, byA: () => asked.flatMap((f) => f['#a'] ?? []) }
  }
  const drones = event({ kind: KIND_BARE_FILE, tags: [['d', 'drones'], ['title', 'Drones'], ['h', APIARY]] })

  test('with the list read, a file’s archive comes with its root, and only other kinds are read by `#a` (ALO-5)', async () => {
    const base = [apiary, hiveTalk, hive, topic, drones, stateOf(APIARY, 'Apiary', [...both, addressOf(drones)])]
    const archived = archive(addressOf(hive), { folder: HIVE_TALK })
    const read = spying([...base, archived, archive(addressOf(topic))])
    const folders = await listFolders(read.query)
    assert.equal(folders.find((f) => f.id === HIVE_TALK).archived?.with, addressOf(hive), 'a hive is no file kind: read as before')
    assert.deepEqual(
      read.byA().filter((value) => [addressOf(topic), addressOf(drones)].includes(value)),
      [],
      'no listed file’s changes are asked for',
    )
    const restored = archive(addressOf(hive), { folder: HIVE_TALK, archived: false })
    const back = await listFolders(spying([...base, archived, restored]).query)
    assert.equal(back.find((f) => f.id === HIVE_TALK).archived, undefined, 'the newer restore stands')
  })

  test('with the list read, a Folder’s files are folded from their current changes, none read by `#a` (ALO-5)', async () => {
    const base = [hiveLog, apiary, hiveTalk, hive, topic, drones, stateOf(APIARY, 'Apiary', [...both, addressOf(drones)])]
    const live = spying(base)
    assert.deepEqual(titles(await resolveFolderContents(APIARY, live.query, noPeople)).sort(), [
      'Drones',
      'North hive',
      'Queens',
    ])
    const hidden = spying([...base, archive(addressOf(topic)), archive(addressOf(hive), { folder: HIVE_TALK })])
    assert.deepEqual(titles(await resolveFolderContents(APIARY, hidden.query, noPeople)), ['Drones'])
    assert.deepEqual(
      hidden.byA().filter((value) => [addressOf(topic), addressOf(drones)].includes(value)),
      [],
      'no file’s changes are asked for',
    )
  })

  test('with the list read, a file under an archived file in another Folder is hidden, and that parent’s changes are not read by `#a` (ALO-15)', async () => {
    const top = event({ kind: KIND_BARE_FILE, tags: [['d', 'season'], ['title', 'Season'], ['h', ORCHARD]] })
    const child = event({ kind: KIND_BARE_FILE, tags: [['d', 'frames'], ['title', 'Frames'], ['a', addressOf(top)], ['h', APIARY]] })
    const edits = Array.from({ length: 20 }, (_, n) =>
      event({ kind: 1851, tags: [['a', addressOf(top)], ['field', 'description'], ['value', `Draft ${n}`], ['h', ORCHARD]] }),
    )
    const base = [apiary, orchard, top, child, ...edits, stateOf(APIARY, 'Apiary', [addressOf(child)])]
    assert.deepEqual(titles(await resolveFolderContents(APIARY, spying(base).query, noPeople)), ['Frames'])
    const hidden = spying([...base, archive(addressOf(top), { folder: ORCHARD })])
    assert.deepEqual(titles(await resolveFolderContents(APIARY, hidden.query, noPeople)), [])
    assert.deepEqual(
      hidden.byA().filter((value) => [addressOf(top), addressOf(child)].includes(value)),
      [],
      'no file’s changes are asked for',
    )
  })

  test('with the list read, files read by address are folded from their current changes, none read by `#a` (ALO-5)', async () => {
    const renamed = event({ kind: 1851, tags: [['a', addressOf(drones)], ['field', 'title'], ['value', 'Drone frames'], ['h', APIARY]] })
    const read = spying([hiveLog, apiary, hive, topic, drones, renamed, archive(addressOf(topic))])
    const objects = await resolveForeignRoots([addressOf(drones), addressOf(topic), addressOf(hive)], read.query)
    assert.deepEqual(objects.map((o) => [o.slots.title?.value, !!o.archived]).sort(), [
      ['Drone frames', false],
      ['North hive', false],
      ['Queens', true],
    ])
    assert.deepEqual(read.byA(), [addressOf(hive)], 'only a hive, no file kind, has its changes asked for')
  })

  test('a listing leaves a file’s text unread, never the words it was created with (ALO-5)', async () => {
    const PLAN = 30850
    const own = JSON.parse(hiveLog.content)
    own.projections[PLAN] = { widget: 'card', slots: { title: { tag: 'title' }, body: { fold: 'description', tag: 'description' } } }
    const log = event({ ...hiveLog, id: 'd'.repeat(64), tags: [...hiveLog.tags, ['k', String(PLAN)]], content: JSON.stringify(own), created_at: hiveLog.created_at + 1 })
    const plan = event({ kind: PLAN, tags: [['d', 'season'], ['title', 'Season plan'], ['description', 'First words'], ['h', HIVE_TALK]] })
    const edited = event({ kind: 1851, tags: [['a', addressOf(plan)], ['field', 'description'], ['value', 'Newer words'], ['h', HIVE_TALK]] })
    const events = [log, hiveTalk, plan, edited]
    const bodyOf = (contents) => contents.files.find((f) => f.slots.title?.value === 'Season plan').slots.body?.value
    assert.equal(bodyOf(await resolveFolderContents(HIVE_TALK, listing(events), noPeople)), undefined)
  })
})

describe('a Folder read for some kinds only (43e9a775)', () => {
  const topic = event({ kind: KIND_BARE_FILE, tags: [['d', 'queens'], ['title', 'Queens'], ['h', APIARY]] })
  const listing = stateOf(APIARY, 'Apiary', [addressOf(hive), addressOf(spring), addressOf(topic)])
  const base = [hiveLog, apiary, hiveTalk, hive, spring, topic, listing]

  test('the other kinds are neither asked for nor returned', async () => {
    const asked = []
    const query = async (filters) => {
      asked.push(...filters)
      return relay(base)(filters)
    }
    const contents = await resolveFolderContents(APIARY, query, noPeople, undefined, { kinds: [KIND_BARE_FILE] })
    assert.deepEqual(titles(contents), ['Queens'])
    const named = asked.flatMap((filter) => Object.entries(filter).filter(([key]) => key.startsWith('#')).flatMap(([, values]) => values))
    assert.ok(!named.includes(addressOf(hive)) && !named.includes('north'), 'the hive is not read')
    assert.ok(!named.includes(addressOf(spring)), 'nor its inspection')
  })

  test('a parent of a kind left out still hides its child when archived', async () => {
    const live = await resolveFolderContents(APIARY, relay(base), noPeople, undefined, { kinds: [INSPECTION] })
    assert.deepEqual(titles(live), ['Spring inspection'])
    const archived = archive(addressOf(hive), { folder: HIVE_TALK })
    const hidden = await resolveFolderContents(APIARY, relay([...base, archived]), noPeople, undefined, { kinds: [INSPECTION] })
    assert.deepEqual(titles(hidden), [])
  })

  test('a Folder of 1,300 files resolves on a relay that refuses more than 128 filters a request', async () => {
    const topics = Array.from({ length: 1300 }, (_, n) =>
      event({ kind: KIND_BARE_FILE, tags: [['d', `t${n}`], ['title', `Topic ${n}`], ['h', APIARY]] }),
    )
    const strict = (events) => async (filters) => {
      if (filters.length > 128) throw new Error('too many explicit channels')
      return relay(events)(filters)
    }
    const contents = await resolveFolderContents(APIARY, strict([apiary, ...topics, stateOf(APIARY, 'Apiary', topics.map(addressOf))]), noPeople)
    assert.equal(contents.files.length, 1300)
  })
})

describe('archiveImpact counts what would be hidden', () => {
  const topic = event({ kind: KIND_BARE_FILE, tags: [['d', 'queens'], ['title', 'Queens'], ['h', APIARY]] })
  const sub = event({ kind: KIND_BARE_FILE, tags: [['d', 'marking'], ['title', 'Marking'], ['h', APIARY], ['a', addressOf(topic)]] })

  test('a hive: its live inspections, not the one already archived', async () => {
    const own = archive(addressOf(summer), { folder: HIVE_TALK })
    const impact = await archiveImpact(addressOf(hive), relay([hiveLog, hive, spring, summer, own]))
    assert.deepEqual(impact, { hides: [{ kind: INSPECTION, count: 1 }], staysVisible: [] })
  })

  test('a topic: the sub-topics under it', async () => {
    const impact = await archiveImpact(addressOf(topic), relay([topic, sub]))
    assert.deepEqual(impact.hides, [{ kind: KIND_BARE_FILE, count: 1 }])
  })

  test('a Folder: what only it lists, with their children; what another Folder lists stays visible', async () => {
    const events = [
      hiveLog, apiary, orchard, hive, spring, summer, topic, sub,
      stateOf(APIARY, 'Apiary', [addressOf(hive), addressOf(topic)]),
      stateOf(ORCHARD, 'Orchard', [addressOf(topic)]),
    ]
    const impact = await archiveImpact(addressOf(apiary), relay(events))
    assert.deepEqual(
      Object.fromEntries(impact.hides.map((h) => [h.kind, h.count])),
      { [HIVE]: 1, [INSPECTION]: 2 },
    )
    assert.deepEqual(impact.staysVisible, [{ address: addressOf(topic), kind: KIND_BARE_FILE, in: [{ id: ORCHARD, name: 'Orchard' }] }])
  })

  test('a Folder listed elsewhere only by an archived Folder hides it', async () => {
    const orchardArchived = archive(addressOf(orchard), { folder: ORCHARD })
    const events = [
      hiveLog, apiary, orchard, orchardAdmins, topic,
      stateOf(APIARY, 'Apiary', [addressOf(topic)]),
      stateOf(ORCHARD, 'Orchard', [addressOf(topic)]),
      orchardArchived,
    ]
    const impact = await archiveImpact(addressOf(apiary), relay(events))
    assert.deepEqual(impact, { hides: [{ kind: KIND_BARE_FILE, count: 1 }], staysVisible: [] })
  })

  test('a nested Folder only this one lists is walked, and what it holds is counted', async () => {
    const events = [
      hiveLog, apiary, orchard, hive, topic,
      stateOf(APIARY, 'Apiary', [addressOf(orchard)]),
      stateOf(ORCHARD, 'Orchard', [addressOf(hive), addressOf(topic)]),
      // The relay's 39000s are drawn through a manifest when one declares them.
      event({
        kind: 31990,
        pubkey: RELAY,
        tags: [['d', 'folders'], ['k', '39000']],
        content: JSON.stringify({ name: 'Folders', projections: { 39000: { widget: 'card', slots: { title: { tag: 'name' } } } } }),
      }),
    ]
    const impact = await archiveImpact(addressOf(apiary), relay(events))
    assert.deepEqual(
      Object.fromEntries(impact.hides.map((h) => [h.kind, h.count])),
      { 39000: 1, [HIVE]: 1, [KIND_BARE_FILE]: 1 },
    )
  })

  test('a record channel listing a hive and its inspections counts each once', async () => {
    const impact = await archiveImpact(addressOf(hiveTalk), relay([hiveLog, hiveTalk, hive, spring, summer]))
    assert.deepEqual(
      Object.fromEntries(impact.hides.map((h) => [h.kind, h.count])),
      { [HIVE]: 1, [INSPECTION]: 2 },
    )
  })
})

describe('a move takes what is archived beneath the file too (SHI-37)', () => {
  // The apiary lists the hive and its spring inspection; the hive is archived.
  const archived = archive(addressOf(hive), { folder: HIVE_TALK })
  const events = [hiveLog, apiary, hive, spring, archived, stateOf(APIARY, 'Apiary', [addressOf(hive), addressOf(spring)])]
  const file = { ref: addressOf(hive), address: addressOf(hive) }
  const from = { id: APIARY, hasState: true, addresses: [addressOf(hive), addressOf(spring)] }
  const to = { id: ORCHARD, hasState: true }
  const moveWith = (files) => planMoveFromFolders(KEEPER, 1_800_000_000_000, { file, from: [from], to, listings: new Map([[APIARY, files]]) })

  test('read with includeArchived, the inspection moves with its archived hive', async () => {
    const listing = await resolveFolderContents(APIARY, relay(events), noPeople, undefined, { includeArchived: true })
    const plan = moveWith(listing.files)
    assert.ok(plan.ok)
    assert.deepEqual(plan.moved, [addressOf(hive), addressOf(spring)])
  })

  test('read with the defaults, it would be left behind: the hive alone moves', async () => {
    const listing = await resolveFolderContents(APIARY, relay(events), noPeople)
    assert.deepEqual(listing.files, [])
    const plan = moveWith(listing.files)
    assert.ok(plan.ok)
    assert.deepEqual(plan.moved, [addressOf(hive)])
  })
})
