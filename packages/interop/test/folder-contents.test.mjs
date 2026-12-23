/**
 * The folder read model — RFC 0.4 §4 and §5.
 *
 * The claim under test is the one the whole navigation model rests on: given a
 * folder id, a consumer lists what is in it **across apps**, drawing each file
 * through the manifest of whoever owns it, and knowing nothing about any of
 * them. Two apps doing that show the same folder.
 *
 * The apps below are two nobody wrote — a bird-ringing log and a tide table —
 * for the same reason `action-conformance` uses one: the test of a vocabulary
 * is that it works for an app this team has never seen. If these tests only
 * passed for Ship and Peek they would be measuring an integration.
 */
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { resolveFolderContents, listFolders, listFolderRecords, topLevelFolders, createLoadQuery, KIND_FOLDER_STATE } from '../dist/index.js'
import { withAppList } from './appList.ts'

const RINGER = 'a'.repeat(64)
const TIDES = 'b'.repeat(64)
const RELAY = 'f'.repeat(64)
const FOLDER = '7b32200c-e4c0-4216-b79a-8490fc05e0bd'
const COLONY = 39701
const READING = 30911
const SIGHTING = 9

let seq = 0
const event = (partial) => ({
  id: String(++seq).padStart(64, '0'),
  sig: '',
  pubkey: RINGER,
  created_at: 1_700_000_000 + seq,
  tags: [],
  content: '',
  ...partial,
})

const relay = (given, events = withAppList(given)) => async (filters) =>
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

/** The ringing log: colonies, and sightings inside them. */
const ringingManifest = event({
  kind: 31990,
  pubkey: RINGER,
  tags: [['d', 'ringing-log'], ['k', String(COLONY)]],
  content: JSON.stringify({
    name: 'Ringing log',
    records: { changeKind: 1851, targetTag: 'a', fieldTag: 'f', valueTag: 'v', hiddenWhen: { field: 'archived', equals: 'true' } },
    projections: {
      [COLONY]: { widget: 'card', slots: { title: { tag: 'title' } } },
      [SIGHTING]: { widget: ['message', 'card'], slots: { title: { field: 'pubkey' } } },
    },
  }),
})

/**
 * The tide table, and the point of it: its widget is `tideboard`, which no
 * consumer has heard of. RFC 0.4 §13.3 closes the chain in `card`.
 */
const tidesManifest = event({
  kind: 31990,
  pubkey: TIDES,
  tags: [['d', 'tide-table'], ['k', String(READING)]],
  content: JSON.stringify({
    name: 'Tide table',
    projections: { [READING]: { widget: ['tideboard', 'card'], slots: { title: { tag: 'title' } } } },
  }),
})

const colony = event({ kind: COLONY, pubkey: RINGER, tags: [['d', 'weir'], ['title', 'Weir colony'], ['h', FOLDER]] })
const reading = event({ kind: READING, pubkey: TIDES, tags: [['d', 'spring'], ['title', 'Spring tides'], ['h', FOLDER]] })
const channel = event({ kind: 39000, pubkey: RELAY, tags: [['d', FOLDER], ['name', 'The estuary']] })

const addressOf = (e) => `${e.kind}:${e.pubkey}:${e.tags.find((t) => t[0] === 'd')[1]}`

/** Folder state: contents named by `a`, the way §5.2 says every file can be. */
const state = (contents, tags = []) =>
  event({
    kind: KIND_FOLDER_STATE,
    pubkey: RELAY,
    tags: [['d', FOLDER], ['name', 'Estuary survey'], ...contents.map((a) => ['a', a]), ...tags],
  })

describe('a folder lists files from different apps as peers', () => {
  test('one list, two apps, each drawn through its own manifest', async () => {
    const query = relay([ringingManifest, tidesManifest, channel, colony, reading, state([addressOf(colony), addressOf(reading)])])
    const contents = await resolveFolderContents(FOLDER, query, async () => ({}))

    assert.equal(contents.source, 'state')
    assert.equal(contents.name, 'The estuary', 'the title is the channel’s; a name on the state is never shown (SPEC §3.2)')
    assert.deepEqual(
      contents.files.map((f) => [f.appName, f.slots.title?.value]),
      [['Ringing log', 'Weir colony'], ['Tide table', 'Spring tides']],
    )
  })

  test('peers, not one nested inside the other', async () => {
    const query = relay([ringingManifest, tidesManifest, channel, colony, reading, state([addressOf(colony), addressOf(reading)])])
    const { files } = await resolveFolderContents(FOLDER, query, async () => ({}))
    // The thing A4 asks to be proved: neither is reachable only by expanding
    // the other. Both are top-level entries in one list.
    assert.equal(files.length, 2)
    for (const file of files) assert.ok(!file.children?.length, `${file.appName} holds the other`)
  })

  test('the order is the folder’s, not the relay’s', async () => {
    const query = relay([ringingManifest, tidesManifest, channel, colony, reading, state([addressOf(reading), addressOf(colony)])])
    const { files } = await resolveFolderContents(FOLDER, query, async () => ({}))
    assert.deepEqual(files.map((f) => f.slots.title?.value), ['Spring tides', 'Weir colony'])
  })

  test('a kind neither consumer designed for still renders, via the fallback chain', async () => {
    const query = relay([ringingManifest, tidesManifest, channel, colony, reading, state([addressOf(colony), addressOf(reading)])])
    const { files } = await resolveFolderContents(FOLDER, query, async () => ({}))
    const tide = files.find((f) => f.kind === READING)
    // Declared as a chain the consumer only half understands. It is handed the
    // whole chain and `pickWidget` walks it to something closed.
    assert.deepEqual(tide.widget, ['tideboard', 'card'])
  })
})

describe('a folder lists a file by its address or by its id, once (SPEC §3.3, C43)', () => {
  const byTags = (tags) => event({ kind: KIND_FOLDER_STATE, pubkey: RELAY, tags: [['d', FOLDER], ...tags] })
  // A file's id is a lowercase UUID, and only the file kinds hold one (§6.4): a project and a document here.
  const PROJECT = 30850
  const DOCUMENT = 30842
  const WEIR = '0c1d2e3f-0000-4000-8000-00000000000a'
  const SPRING = '0c1d2e3f-0000-4000-8000-00000000000b'
  const NOWHERE = '0c1d2e3f-0000-4000-8000-00000000000c'
  const manifestOf = (pubkey, kind, name) =>
    event({ kind: 31990, pubkey, tags: [['d', name], ['k', String(kind)]], content: JSON.stringify({ name, projections: { [kind]: { widget: 'card', slots: { title: { tag: 'title' } } } } }) })
  const manifests = [manifestOf(RINGER, PROJECT, 'Projects'), manifestOf(TIDES, DOCUMENT, 'Documents')]
  const weir = event({ kind: PROJECT, pubkey: RINGER, tags: [['d', WEIR], ['title', 'Weir colony'], ['h', FOLDER]] })
  const spring = event({ kind: DOCUMENT, pubkey: TIDES, tags: [['d', SPRING], ['title', 'Spring tides'], ['h', FOLDER]] })
  const drawn = async (events) => (await resolveFolderContents(FOLDER, relay([...manifests, channel, ...events]), async () => ({}))).files.map((f) => f.slots.title?.value)

  test('an `o` entry draws the file its id names, in the state’s order', async () => {
    assert.deepEqual(await drawn([weir, spring, byTags([['o', SPRING], ['a', addressOf(weir)]])]), ['Spring tides', 'Weir colony'])
  })

  test('a file named by its address and by its id is drawn once, at its first entry', async () => {
    for (const tags of [
      [['a', addressOf(weir)], ['a', addressOf(spring)], ['o', WEIR]],
      [['o', WEIR], ['a', addressOf(spring)], ['a', addressOf(weir)]],
    ]) {
      assert.deepEqual(await drawn([weir, spring, byTags(tags)]), ['Weir colony', 'Spring tides'], JSON.stringify(tags))
    }
  })

  test('an address with a file’s id and another author or kind is another entry: the file is still drawn, beside it', async () => {
    for (const [tags, want] of [
      [[['a', `${DOCUMENT}:${TIDES}:${WEIR}`], ['o', WEIR]], ['Weir colony']],
      [[['o', WEIR], ['a', `${PROJECT}:${TIDES}:${WEIR}`]], ['Weir colony']],
      [[['a', `${COLONY}:${RINGER}:${WEIR}`], ['o', WEIR]], ['Weir colony']],
    ]) {
      assert.deepEqual(await drawn([weir, spring, byTags(tags)]), want, JSON.stringify(tags))
    }
  })

  test('an id no file answers, or two authors answer, is dropped', async () => {
    const twin = event({ kind: PROJECT, pubkey: TIDES, tags: [['d', SPRING], ['title', 'Imposter'], ['h', FOLDER]] })
    assert.deepEqual(await drawn([weir, spring, twin, byTags([['o', NOWHERE], ['o', SPRING], ['o', WEIR]])]), ['Weir colony'])
  })

  test('an `o` that is not a file’s id names nothing, even where an event holds it as its `d`', async () => {
    assert.deepEqual(await drawn([ringingManifest, colony, byTags([['a', addressOf(colony)]])]), ['Weir colony'], 'control: listed by address it is drawn')
    assert.deepEqual(await drawn([ringingManifest, colony, byTags([['o', 'weir']])]), [])
  })

  test('an event of another kind holding a listed file’s id neither takes the file’s place nor drops it', async () => {
    // Anyone can write a 30023, or an app record, with any `d`: the relay keeps an id unique across the file kinds alone.
    const article = event({ kind: 30023, pubkey: TIDES, tags: [['d', WEIR], ['title', 'Squatter'], ['h', FOLDER]] })
    const record = event({ kind: COLONY, pubkey: TIDES, tags: [['d', NOWHERE], ['title', 'Squatter'], ['h', FOLDER]] })
    assert.deepEqual(await drawn([weir, article, record, byTags([['o', WEIR], ['o', NOWHERE]])]), ['Weir colony'])
  })

  test('the folder list says which files it lists by address and by id, and lists a file planted beside under its own id', async () => {
    const planted = `${DOCUMENT}:${TIDES}:${SPRING}`
    const [summary] = await listFolders(relay([channel, byTags([['a', addressOf(weir)], ['o', WEIR], ['a', planted], ['o', SPRING], ['o', 'weir']])]))
    assert.deepEqual(summary.addresses, [addressOf(weir), planted])
    // SPRING, listed by id after an address of another author with its id, is still listed.
    assert.deepEqual(summary.ids, [WEIR, SPRING])
  })
})

describe('what is not a file', () => {
  test('a message is conversation, not contents — it has no address', async () => {
    const message = event({ kind: SIGHTING, pubkey: RINGER, tags: [['h', FOLDER]], content: 'a chiffchaff' })
    const query = relay([ringingManifest, channel, colony, message])
    const { files, source } = await resolveFolderContents(FOLDER, query, async () => ({}))
    assert.equal(source, 'channel')
    assert.deepEqual(files.map((f) => f.kind), [COLONY], 'the kind:9 was listed as a file')
  })

  test('a folder is not a file inside itself', async () => {
    // The channel's own discovery event comes back from an `#h` query for that
    // channel; what marks it out is that its `d` is the folder uuid.
    const query = relay([ringingManifest, { ...channel, tags: [...channel.tags, ['h', FOLDER]] }, colony])
    const { files } = await resolveFolderContents(FOLDER, query, async () => ({}))
    assert.deepEqual(files.map((f) => f.kind), [COLONY])
  })
})

describe('a file the reader cannot see is absent, not “unavailable”', () => {
  test('the unreadable address is dropped', async () => {
    // The folder lists both; only one is readable. This is the divergence from
    // upstream NIP-MP, and the reason is that the count is the disclosure.
    const query = relay([ringingManifest, tidesManifest, channel, colony, state([addressOf(colony), `${READING}:${TIDES}:spring`])])
    const { files } = await resolveFolderContents(FOLDER, query, async () => ({}))
    assert.deepEqual(files.map((f) => f.slots.title?.value), ['Weir colony'])
    assert.ok(!files.some((f) => f.unreachable), 'an unreadable file was marked rather than dropped')
  })

  test('nothing in the result counts what was hidden', async () => {
    const query = relay([ringingManifest, tidesManifest, channel, colony, state([addressOf(colony), `${READING}:${TIDES}:spring`])])
    const contents = await resolveFolderContents(FOLDER, query, async () => ({}))
    // A total, a `hiddenCount`, or a length that disagreed with `files` would
    // all leak the same number.
    assert.equal(JSON.stringify(contents).includes('spring'), false)
  })

  test('an archived record is hidden, because its own app says so', async () => {
    const archived = event({
      kind: 1851,
      pubkey: RINGER,
      tags: [['a', addressOf(colony)], ['f', 'archived'], ['v', 'true'], ['h', FOLDER]],
    })
    const query = relay([ringingManifest, channel, colony, archived, state([addressOf(colony)])])
    const { files } = await resolveFolderContents(FOLDER, query, async () => ({}))
    assert.deepEqual(files, [])
  })
})

describe('a listed file says when it last changed — 5ebf2756', () => {
  test('its newest change, and its root for a file nothing changed', async () => {
    const counted = event({
      kind: 1851,
      pubkey: RINGER,
      tags: [['a', addressOf(colony)], ['f', 'size'], ['v', '40'], ['h', FOLDER]],
    })
    const query = relay([ringingManifest, tidesManifest, channel, colony, reading, counted, state([addressOf(colony), addressOf(reading)])])
    const { files } = await resolveFolderContents(FOLDER, query, async () => ({}))
    assert.deepEqual(
      files.map((f) => [f.slots.title?.value, f.changedAt]),
      [['Weir colony', counted.created_at], ['Spring tides', reading.created_at]],
    )
  })
})

describe('the folder that has no state yet', () => {
  test('containment by h still lists an app’s records', async () => {
    const query = relay([ringingManifest, tidesManifest, channel, colony, reading])
    const contents = await resolveFolderContents(FOLDER, query, async () => ({}))
    assert.equal(contents.source, 'channel')
    assert.equal(contents.hasState, false)
    assert.equal(contents.name, 'The estuary', 'falls back to the channel’s name')
    assert.deepEqual(new Set(contents.files.map((f) => f.kind)), new Set([COLONY, READING]))
  })

  test('a record placed globally is found by buzz-channel, not by h', async () => {
    // Reading only `h` is what made five of Ship's fifteen projects
    // unactionable, and on production today nine of nineteen are placed this way.
    const global = event({ kind: COLONY, pubkey: RINGER, tags: [['d', 'far'], ['title', 'Far colony'], ['buzz-channel', FOLDER]] })
    const query = relay([ringingManifest, channel, global])
    const { files } = await resolveFolderContents(FOLDER, query, async () => ({}))
    assert.deepEqual(files.map((f) => f.slots.title?.value), ['Far colony'])
    // LTX-4: and it has that Folder to write into, so another app can save or
    // comment on it; but nothing scopes the root itself, which the relay stores
    // globally — so a move into a private Folder is still refused.
    assert.equal(files[0].folder, FOLDER)
    assert.equal(files[0].scopedTo, undefined)
  })
})

/**
 * THE-11: a reader whose query catches lists up from a copy finds a Folder's projects as SPEC §6.13 says — in the
 * workspace's project list read, by `buzz-channel` — and never asks `#buzz-channel`, which a socket `REQ` ignores
 * (production answered 500 unrelated files, 575 KB, per Folder) and a catch-up refuses.
 */
describe('a Folder with no state finds its projects in the workspace project list, under a query that catches lists up', () => {
  const PROJECT = 30850
  const ELSEWHERE = '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f'
  const projectsManifest = event({
    kind: 31990,
    pubkey: RINGER,
    tags: [['d', 'projects'], ['k', String(PROJECT)]],
    content: JSON.stringify({
      name: 'Projects',
      records: { changeKind: 1851, targetTag: 'a', fieldTag: 'f', valueTag: 'v' },
      projections: { [PROJECT]: { widget: 'card', slots: { title: { tag: 'title' } } } },
    }),
  })
  const here = event({ kind: PROJECT, pubkey: RINGER, tags: [['d', 'here'], ['title', 'Placed here'], ['buzz-channel', FOLDER]] })
  const there = event({ kind: PROJECT, pubkey: RINGER, tags: [['d', 'there'], ['title', 'Placed elsewhere'], ['buzz-channel', ELSEWHERE]] })
  // A current change the list read answers beside its project, naming this Folder as a value: not a placement here.
  const retitle = event({ kind: 1851, pubkey: RINGER, tags: [['a', addressOf(there)], ['f', 'note'], ['v', FOLDER], ['h', ELSEWHERE]] })

  /** A relay over a socket: `#buzz-channel` is no tag a Nostr filter asks for, so it is ignored, as production did. */
  const socket = (events, asked) => {
    const answer = relay(events)
    return Object.assign(
      async (filters) => {
        asked.push(...filters)
        return answer(filters.map(({ ['#buzz-channel']: _ignored, ...rest }) => rest))
      },
      { catchesUpLists: true },
    )
  }

  test('lists only the projects whose buzz-channel names it, and never asks #buzz-channel', async () => {
    const asked = []
    const query = socket([projectsManifest, channel, here, there, retitle], asked)
    const { files } = await resolveFolderContents(FOLDER, query, async () => ({}))
    assert.deepEqual(files.map((f) => f.slots.title?.value), ['Placed here'])
    assert.equal(asked.some((f) => '#buzz-channel' in f), false, 'no #buzz-channel question')
    assert.ok(asked.some((f) => f.fields === 'newest' && f.kinds?.includes(PROJECT) && Object.keys(f).length === 2), 'the workspace project list read')
  })

  test('several Folders in one load ask the workspace project list once', async () => {
    const asked = []
    const load = createLoadQuery(socket([projectsManifest, channel, here, there], asked))
    await Promise.all([resolveFolderContents(FOLDER, load, async () => ({})), resolveFolderContents(ELSEWHERE, load, async () => ({}))])
    await resolveFolderContents(FOLDER, load, async () => ({}))
    const wide = asked.filter((f) => f.fields === 'newest' && Object.keys(f).length === 2)
    assert.equal(wide.length, 1)
  })

  test('a query that does not catch lists up keeps asking #buzz-channel, not the whole list', async () => {
    const asked = []
    const plain = async (filters) => {
      asked.push(...filters)
      return relay([projectsManifest, channel, here, there])(filters)
    }
    const { files } = await resolveFolderContents(FOLDER, plain, async () => ({}))
    assert.deepEqual(files.map((f) => f.slots.title?.value), ['Placed here'])
    assert.equal(asked.some((f) => f.fields === 'newest' && Object.keys(f).length === 2), false)
  })
})

/**
 * The union rule — FOL-20. A folder lists the files whose `h` it is *and* the
 * files placed in it. A placement is a change carried in the folder, naming
 * a target, whose value is the folder itself: what Ship announces into a
 * Folder when a project is linked to it, and the only thing an append-only
 * record can say once its `h` is fixed.
 */
describe('a folder lists the files placed in it, not only the files whose h it is', () => {
  const TEAM = '1d0f2a4e-9c7b-4e1a-8f3c-5b6d7e8f9a0b'
  const team = event({ kind: 39000, pubkey: RELAY, tags: [['d', TEAM], ['name', 'Ringers']] })
  /** The colony's record lives in the estuary; this statement links its work to the team. */
  const placement = (value = TEAM, at = {}) =>
    event({ kind: 1851, pubkey: RINGER, tags: [['a', addressOf(colony)], ['f', 'folder'], ['v', value], ['h', TEAM]], ...at })

  test('a record whose h is elsewhere lists under the folder it was placed in, when it names that folder too', async () => {
    // Ship's shape: a project's own channel in `h`, its team Folder in `buzz-channel`.
    const placedColony = { ...colony, tags: [...colony.tags, ['buzz-channel', TEAM]] }
    const query = relay([ringingManifest, channel, team, placedColony, placement()])
    const contents = await resolveFolderContents(TEAM, query, async () => ({}))
    assert.equal(contents.name, 'Ringers')
    assert.deepEqual(contents.files.map((f) => f.slots.title?.value), ['Weir colony'])
  })

  test('a placement signed in a folder the record is not filed in is ignored (SPEC §6.2)', async () => {
    // Any member of the team could otherwise pull a record from a Folder they cannot read into theirs.
    const query = relay([ringingManifest, channel, team, colony, placement()])
    const contents = await resolveFolderContents(TEAM, query, async () => ({}))
    assert.deepEqual(contents.files, [])
  })

  test('and still lists under the folder its h is — nothing moved', async () => {
    const query = relay([ringingManifest, channel, team, colony, placement()])
    const { files } = await resolveFolderContents(FOLDER, query, async () => ({}))
    assert.deepEqual(files.map((f) => f.slots.title?.value), ['Weir colony'])
  })

  test('a placement the record has since moved on from is not current, and the file is absent', async () => {
    // Linked to the team, then linked again to a third Folder from the record's
    // own Folder. The team keeps the first statement for ever; the fold does not.
    const ELSEWHERE = '9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b'
    const first = placement()
    const moved = event({ kind: 1851, pubkey: RINGER, tags: [['a', addressOf(colony)], ['f', 'folder'], ['v', ELSEWHERE], ['h', FOLDER]] })
    const query = relay([ringingManifest, channel, team, colony, first, moved])
    const { files } = await resolveFolderContents(TEAM, query, async () => ({}))
    assert.deepEqual(files, [])
  })

  test('an ordinary change that strayed into the folder places nothing', async () => {
    // The relay accepts a change published into the wrong Folder. Its value is
    // not the folder, so it is an edit that landed here, not a placement.
    const stray = event({ kind: 1851, pubkey: RINGER, tags: [['a', addressOf(colony)], ['f', 'title'], ['v', 'Renamed'], ['h', TEAM]] })
    const query = relay([ringingManifest, channel, team, colony, stray])
    const { files } = await resolveFolderContents(TEAM, query, async () => ({}))
    assert.deepEqual(files, [])
  })

  test('a placed record its app has archived is hidden like any other', async () => {
    const archived = event({ kind: 1851, pubkey: RINGER, tags: [['a', addressOf(colony)], ['f', 'archived'], ['v', 'true'], ['h', FOLDER]] })
    const query = relay([ringingManifest, channel, team, colony, placement(), archived])
    const { files } = await resolveFolderContents(TEAM, query, async () => ({}))
    assert.deepEqual(files, [])
  })

  test('the placement rides in the containment request — no extra round trip', async () => {
    let posts = 0
    const inner = relay([ringingManifest, channel, team, colony, placement()])
    const counting = async (filters) => {
      posts++
      return inner(filters)
    }
    await resolveFolderContents(TEAM, counting, async () => ({}))
    const before = posts
    posts = 0
    await resolveFolderContents(FOLDER, counting, async () => ({}))
    assert.equal(before, posts, 'listing a folder by placement cost more requests than listing one by h')
  })
})

describe('listFolders', () => {
  test('state and bare channels in one list, the channel titling the folder', async () => {
    const other = event({ kind: 39000, pubkey: RELAY, tags: [['d', 'aaa'], ['name', 'Another channel']] })
    const query = relay([channel, other, state([])])
    const folders = await listFolders(query)
    assert.deepEqual(folders, [
      { id: 'aaa', name: 'Another channel', hasState: false, channel: `39000:${RELAY}:aaa` },
      { id: FOLDER, name: 'The estuary', hasState: true, channel: addressOf(channel) },
    ])
  })

  test('a folder with state carries the addresses its state lists, in its order (FOL-5)', async () => {
    const query = relay([channel, colony, reading, state([addressOf(reading), addressOf(colony)])])
    const folders = await listFolders(query)
    const held = folders.find((f) => f.id === FOLDER)
    assert.deepEqual(held.addresses, [addressOf(reading), addressOf(colony)])
  })

  test('the channel names the folder whichever arrived first, as resolveFolderContents does (SHA-26)', async () => {
    const placed = event({ kind: KIND_FOLDER_STATE, pubkey: RELAY, tags: [['d', FOLDER]] })
    const named = state([])
    const orders = {
      'state first': [[placed, channel], 'The estuary'],
      'channel first': [[channel, placed], 'The estuary'],
      'a named state first': [[named, channel], 'The estuary'],
      'a named state, no channel': [[named], undefined],
    }
    for (const [order, [events, name]] of Object.entries(orders)) {
      const query = relay(events)
      const listed = (await listFolders(query)).find((f) => f.id === FOLDER)
      assert.equal(listed.name, name, order)
      assert.equal(listed.name, (await resolveFolderContents(FOLDER, query, async () => ({}))).name, order)
    }
  })

  test('the team the relay marks the Company team says so, in the list and in its contents (TEA-3)', async () => {
    const company = event({ kind: 39000, pubkey: RELAY, tags: [['d', FOLDER], ['name', 'Estiva HQ'], ['company']] })
    const other = event({ kind: 39000, pubkey: RELAY, tags: [['d', 'aaa'], ['name', 'Another channel']] })
    const query = relay([company, other, state([])])
    const folders = await listFolders(query)
    assert.equal(folders.find((f) => f.id === FOLDER).company, true)
    assert.equal(folders.find((f) => f.id === 'aaa').company, undefined)
    assert.equal((await resolveFolderContents(FOLDER, query, async () => ({}))).company, true)
  })
})

describe('listFolderRecords: a Folder by its own records, without the files’ change history (e0e3e907)', () => {
  test('one request, no change read, and each Folder as listFolders gives it less listedIn and archived', async () => {
    const saves = Array.from({ length: 3 }, (_, i) =>
      event({ kind: 1851, pubkey: RINGER, tags: [['a', addressOf(colony)], ['f', 'description'], ['v', `save ${i}`], ['h', FOLDER]] }),
    )
    const other = event({ kind: 39000, pubkey: RELAY, tags: [['d', 'aaa'], ['name', 'Another channel']] })
    const events = [ringingManifest, channel, other, colony, ...saves, state([addressOf(colony)])]
    const asked = []
    const query = async (filters) => {
      asked.push(filters)
      return relay(events)(filters)
    }
    const records = await listFolderRecords(query)
    assert.equal(asked.length, 1)
    assert.ok(asked.flat().every((f) => !f.kinds?.includes(1851)))
    const full = await listFolders(relay(events))
    assert.deepEqual(records, full.map(({ listedIn: _listed, archived: _archived, ...record }) => record))
    assert.deepEqual(records.map((f) => [f.id, f.name, f.hasState]), [['aaa', 'Another channel', false], [FOLDER, 'The estuary', true]])
  })

  test('a private team’s front is never a team, and its listing makes the team one for someone outside (SPEC §3)', async () => {
    const TEAM = '1c0f4a0e-2b9d-4c55-9a51-6f8f3a2b7c11'
    const FRONT = '9d1e7b52-0f3c-4e8a-b6a4-2c5d8e1f0a33'
    const team = event({ kind: 39000, pubkey: RELAY, tags: [['d', TEAM], ['name', 'Leadership'], ['private'], ['front', FRONT]] })
    const front = event({ kind: 39000, pubkey: RELAY, tags: [['d', FRONT], ['name', 'Leadership'], ['front-of', TEAM], ['closed']] })
    const frontState = event({ kind: KIND_FOLDER_STATE, pubkey: RELAY, tags: [['d', FRONT]] })
    // What someone outside reads: the team's 39000 and the front's, and only the front's listing.
    const records = await listFolderRecords(relay([team, front, frontState]))
    assert.deepEqual(records.map((f) => [f.id, f.name, f.hasState, f.private]), [[TEAM, 'Leadership', true, true]])

    // A front-of the named team does not point back at is not its front, and is not dropped.
    const stray = event({ kind: 39000, pubkey: RELAY, tags: [['d', 'stray'], ['name', 'Stray'], ['front-of', TEAM]] })
    const strayState = event({ kind: KIND_FOLDER_STATE, pubkey: RELAY, tags: [['d', 'stray']] })
    const withStray = await listFolderRecords(relay([team, front, frontState, stray, strayState]))
    assert.deepEqual(withStray.map((f) => f.id), [TEAM, 'stray'])

    // One team read the same way: the team by its id, and by its front's id too.
    for (const id of [TEAM, FRONT]) {
      const contents = await resolveFolderContents(id, relay([team, front, frontState]), async () => ({}))
      assert.deepEqual([contents.id, contents.name, contents.hasState, contents.private], [TEAM, 'Leadership', true, true], id)
      assert.equal(contents.address, `${KIND_FOLDER_STATE}:${RELAY}:${FRONT}`, id)
      assert.equal(contents.front, FRONT, id)
    }
    assert.equal(records[0].front, FRONT)
  })

  test('a member of a private team reads both its lists: the team’s own and its front’s, each file once (SPEC §3.1)', async () => {
    const TEAM = '1c0f4a0e-2b9d-4c55-9a51-6f8f3a2b7c11'
    const FRONT = '9d1e7b52-0f3c-4e8a-b6a4-2c5d8e1f0a33'
    const team = event({ kind: 39000, pubkey: RELAY, tags: [['d', TEAM], ['name', 'Leadership'], ['private'], ['front', FRONT]] })
    const front = event({ kind: 39000, pubkey: RELAY, tags: [['d', FRONT], ['name', 'Leadership'], ['front-of', TEAM], ['closed']] })
    const inside = { ...colony, tags: [['d', 'weir'], ['title', 'Budget 2027'], ['h', TEAM]] }
    const shared = { ...reading, tags: [['d', 'spring'], ['title', 'Ask Leadership'], ['h', FRONT]] }
    const teamState = event({ kind: KIND_FOLDER_STATE, pubkey: RELAY, tags: [['d', TEAM], ['a', addressOf(inside)]] })
    // A file listed on both is drawn once.
    const frontState = event({ kind: KIND_FOLDER_STATE, pubkey: RELAY, tags: [['d', FRONT], ['a', addressOf(shared)], ['a', addressOf(inside)]] })
    const titles = async (events) =>
      (await resolveFolderContents(TEAM, relay([ringingManifest, tidesManifest, team, front, ...events]), async () => ({}))).files.map(
        (f) => [f.slots.title?.value, f.scopedTo],
      )
    // A member holds both lists: the team's own first, then its front's.
    assert.deepEqual(await titles([inside, shared, teamState, frontState]), [['Budget 2027', TEAM], ['Ask Leadership', FRONT]])
    // Someone outside holds only the front's, and reads only what is on the front.
    assert.deepEqual(await titles([shared, frontState]), [['Ask Leadership', FRONT]])
    // A member of a team whose front lists nothing yet still reads the team's own.
    assert.deepEqual(await titles([inside, teamState]), [['Budget 2027', TEAM]])
  })
})

describe('topLevelFolders (FOL-5)', () => {
  test('state and nothing listing it; a bare channel and a listed folder are not', () => {
    const folders = [
      { id: 'team', hasState: true },
      { id: 'bare', hasState: false },
      { id: 'topic', hasState: true, listedIn: ['team'] },
      { id: 'empty-listing', hasState: true, listedIn: [] },
    ]
    assert.deepEqual(topLevelFolders(folders).map((f) => f.id), ['team', 'empty-listing'])
  })
})

describe('listFolders: a record’s own channel is listed wherever the record is (FOL-42)', () => {
  // The survey the colony's conversation happens in, and the reading's.
  const COLONY_TALK = '11111111-0000-4000-8000-000000000001'
  const READING_TALK = '11111111-0000-4000-8000-000000000002'
  const OTHER = '11111111-0000-4000-8000-000000000003'
  const talk = (id, name) => event({ kind: 39000, pubkey: RELAY, tags: [['d', id], ['name', name]] })
  // Both spellings production has: a record published globally names its
  // channel by `buzz-channel`, and one published into it by `h`.
  const colonyGlobal = event({
    kind: COLONY,
    pubkey: RINGER,
    tags: [['d', 'dunlin'], ['title', 'Dunlin colony'], ['buzz-channel', COLONY_TALK]],
  })
  const readingInOwn = event({
    kind: READING,
    pubkey: TIDES,
    tags: [['d', 'neap'], ['title', 'Neap tides'], ['h', READING_TALK]],
  })
  const find = (folders, id) => folders.find((f) => f.id === id)

  test('both spellings place the record’s channel in the folder that lists the record', async () => {
    const query = relay([
      channel,
      talk(COLONY_TALK, 'Dunlin talk'),
      talk(READING_TALK, 'Neap talk'),
      colonyGlobal,
      readingInOwn,
      state([addressOf(colonyGlobal), addressOf(readingInOwn)]),
    ])
    const folders = await listFolders(query)
    assert.deepEqual(find(folders, COLONY_TALK).listedIn, [FOLDER])
    assert.deepEqual(find(folders, READING_TALK).listedIn, [FOLDER])
    assert.equal(find(folders, FOLDER).listedIn, undefined, 'the container was placed inside something')
  })

  // Listed by id, a record is a file kind with a UUID `d` (§6.4): a named first record and a document here.
  const DUNLIN = '0c1d2e3f-0000-4000-8000-0000000000d1'
  const NEAP = '0c1d2e3f-0000-4000-8000-0000000000d2'
  const dunlinFile = event({ kind: 30852, pubkey: RINGER, tags: [['d', DUNLIN], ['k', 'colony'], ['buzz-channel', COLONY_TALK]] })
  const neapFile = event({ kind: 30842, pubkey: TIDES, tags: [['d', NEAP], ['title', 'Neap tides'], ['h', READING_TALK]] })
  const listsById = (...ids) => event({ kind: KIND_FOLDER_STATE, pubkey: RELAY, tags: [['d', FOLDER], ...ids.map((id) => ['o', id])] })

  test('a record listed by its id places its channel as one listed by address does (SPEC §3.3)', async () => {
    const query = relay([channel, talk(COLONY_TALK, 'Dunlin talk'), talk(READING_TALK, 'Neap talk'), dunlinFile, neapFile, listsById(DUNLIN, NEAP)])
    const folders = await listFolders(query)
    assert.deepEqual(find(folders, COLONY_TALK).listedIn, [FOLDER])
    assert.deepEqual(find(folders, READING_TALK).listedIn, [FOLDER])
  })

  test('an event of another kind holding a listed id places none of its channels, even when the file itself is out of reach', async () => {
    // The real root of NEAP is unreadable here; a 30023 with its `d` must not stand in for it.
    const squatter = event({ kind: 30023, pubkey: TIDES, tags: [['d', NEAP], ['title', 'Squatter'], ['h', OTHER]] })
    const query = relay([channel, talk(OTHER, 'Elsewhere'), squatter, listsById(NEAP)])
    const folders = await listFolders(query)
    assert.equal(find(folders, OTHER).listedIn, undefined)
  })

  test('a record listed in two folders places its channel in both', async () => {
    const second = event({
      kind: KIND_FOLDER_STATE,
      pubkey: RELAY,
      tags: [['d', OTHER], ['name', 'Second survey'], ['a', addressOf(colonyGlobal)]],
    })
    const query = relay([channel, talk(COLONY_TALK, 'Dunlin talk'), colonyGlobal, state([addressOf(colonyGlobal)]), second])
    const folders = await listFolders(query)
    assert.deepEqual(find(folders, COLONY_TALK).listedIn.sort(), [FOLDER, OTHER].sort())
  })

  test('a file published into its folder does not place the folder inside itself', async () => {
    // Every Peek file carries its Folder's `h`, and its Folder lists it.
    const query = relay([channel, colony, state([addressOf(colony)])])
    const folders = await listFolders(query)
    assert.equal(find(folders, FOLDER).listedIn, undefined)
  })

  test('a channel with state of its own is a Folder, and a record’s tag does not move it', async () => {
    // Measured on production: one project's `buzz-channel` is a Folder with
    // state. A sidebar draws it as a section exactly when nothing lists it.
    const ownState = event({ kind: KIND_FOLDER_STATE, pubkey: RELAY, tags: [['d', COLONY_TALK], ['name', 'A Folder']] })
    const query = relay([channel, talk(COLONY_TALK, 'Dunlin talk'), ownState, colonyGlobal, state([addressOf(colonyGlobal)])])
    const folders = await listFolders(query)
    assert.equal(find(folders, COLONY_TALK).listedIn, undefined)
  })

  test('a listed record the reader cannot see places nothing', async () => {
    const query = relay([channel, talk(COLONY_TALK, 'Dunlin talk'), state([addressOf(colonyGlobal)])])
    const folders = await listFolders(query)
    assert.equal(find(folders, COLONY_TALK).listedIn, undefined)
  })

  test('the record read is one request, grouped by kind and author', async () => {
    const posts = []
    const inner = relay([channel, talk(COLONY_TALK, 'Dunlin talk'), talk(READING_TALK, 'Neap talk'), colonyGlobal, readingInOwn, state([addressOf(colonyGlobal), addressOf(readingInOwn)])])
    await listFolders(async (filters) => {
      posts.push(filters)
      return inner(filters)
    })
    assert.equal(posts.length, 2, 'the folder read, then one read for the records and every archive')
    assert.deepEqual(
      posts[1].filter((f) => !f.kinds.includes(1851)).map((f) => [f.kinds, f.authors, f['#d']]),
      [[[COLONY], [RINGER], ['dunlin']], [[READING], [TIDES], ['neap']]],
    )
    // FOL-46: the archives ride with the roots rather than costing a request.
    const archives = posts[1].filter((f) => f.kinds.includes(1851)).flatMap((f) => f['#a'])
    assert.ok(archives.includes(addressOf(colonyGlobal)), 'a record’s archive is read with its root')
    assert.ok(archives.includes(addressOf(channel)), 'a Folder’s archive is read with the roots')
  })

  test('no listed record: one more request, for the Folders’ archives alone (FOL-46)', async () => {
    const posts = []
    const inner = relay([channel, state([])])
    await listFolders(async (filters) => {
      posts.push(filters)
      return inner(filters)
    })
    assert.equal(posts.length, 2)
    assert.deepEqual(posts[1].map((f) => [f.kinds, f['#a']]), [[[1851], [addressOf(channel)]]])
  })

  test('a refused record read throws, rather than returning a listing missing its placements', async () => {
    // 0.28.0 swallowed this, and a listing without the placements looks
    // exactly like a correct one — so the caller never knew to read again.
    const inner = relay([channel, talk(COLONY_TALK, 'Dunlin talk'), colonyGlobal, state([addressOf(colonyGlobal)])])
    let posts = 0
    await assert.rejects(
      listFolders(async (filters) => {
        if (++posts > 1) throw new Error('429 rate-limited')
        return inner(filters)
      }),
      /429 rate-limited/,
    )
  })
})
