/**
 * Four times the workspace is about four times the work, for every read that builds many files from one answer (EVE-10).
 *
 * Peek's Desk froze for seconds because each card walked the whole answer again: work of files × events, which no test
 * noticed, because the answers were right and a test's workspace is small. So this counts work rather than time: how
 * often a read looks at any event's tags, at one size and at four times that size. A walk per file makes it about
 * sixteen times, on any machine, however busy.
 *
 * A new read that builds many files from one answer belongs in `reads`. One that fails here asks a question per file
 * with `events.filter` or `events.find`: ask it through `src/answerIndex.ts`.
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import {
  createLoadQuery,
  listedConversationsOf,
  resolveFolderContents,
  resolveForeignObjects,
  resolveForeignRoots,
  resolveParents,
} from '../dist/index.js'
import { matchesFilter, withListRead } from './list-read.mjs'

const ME = 'a'.repeat(64)
const RELAY = 'd'.repeat(64)
const TEAM = '7b32200c-e4c0-4216-b79a-8490fc05e0bd'
const [PROJECT, ISSUE, PAGE] = [30850, 30851, 30842]
const id = (n) => `${n.toString(16).padStart(8, '0')}-0d5e-4b8c-9a51-${n.toString(16).padStart(12, '0')}`

/** `size` projects of four issues each and `size` pages of four sub-pages each, every file changed and commented on. */
function workspace(size) {
  const work = { reads: 0 }
  // The relay matches on its own plain events and hands out counted ones, so its matching is not the read's work.
  const events = []
  const counted = new Map()
  const add = (kind, tags, extra = {}) => {
    const n = events.length + 1
    const event = { id: n.toString(16).padStart(64, '0'), sig: '', pubkey: ME, kind, created_at: 1_800_000_000 + n, content: '', ...extra }
    events.push({ ...event, tags })
    counted.set(event.id, Object.defineProperty(event, 'tags', { enumerable: true, get: () => (work.reads++, tags) }))
  }
  const app = (name, kinds, projections) =>
    add(31990, [['d', name], ...kinds.map((k) => ['k', String(k)])], {
      content: JSON.stringify({ name, records: { changeKind: 1851, targetTag: 'a', fieldTag: 'field', valueTag: 'value' }, projections }),
    })
  const title = { tag: 'title', fold: 'title' }
  app('ship', [PROJECT, ISSUE], {
    [PROJECT]: { widget: 'card', slots: { title, list: { children: { kind: ISSUE, via: 'a', limit: 200, movedBy: 'project' } } } },
    [ISSUE]: { widget: 'card', slots: { title } },
  })
  app('leaf', [PAGE], { [PAGE]: { widget: 'card', slots: { title, list: { children: { kind: PAGE, via: 'a', limit: 200, movedBy: 'parent' } } } } })
  add(39000, [['d', TEAM], ['name', 'Ringers']], { pubkey: RELAY })
  add(13534, [['member', events[0].pubkey, 'app', 'service']], { pubkey: RELAY })
  add(39002, [['d', TEAM], ['p', ME]], { pubkey: RELAY })

  const files = []
  const file = (kind, parent) => {
    const d = id(files.length + 1)
    const address = `${kind}:${ME}:${d}`
    files.push({ file: d, address, folder: TEAM })
    add(kind, [['d', d], ['h', TEAM], ['title', 'first'], ...(parent ? [['a', parent]] : [])])
    add(1851, [['a', address], ['O', d], ['h', TEAM], ['set', 'title', 'changed']])
    add(1111, [['A', address], ['a', address], ['O', d], ['h', TEAM]], { content: 'a comment' })
    return address
  }
  for (let i = 0; i < size; i++) {
    for (const [parent, child] of [[PROJECT, ISSUE], [PAGE, PAGE]]) {
      const at = file(parent)
      for (let c = 0; c < 4; c++) file(child, at)
    }
  }
  const answered = withListRead(async (filters) => events.filter((e) => filters.some((f) => matchesFilter(f, e))), events)
  const query = Object.assign(async (filters) => (await answered(filters)).map((e) => counted.get(e.id)), { times: answered.times })
  return { files, addresses: files.map((f) => f.address), query, work }
}

const noPeople = async () => ({})
const drawn = (objects) => Object.values(objects).filter(Boolean).length
/** Each read, and how many files it built: all of them, or the count below would measure nothing. */
const reads = {
  'a set of cards': async (w) => drawn(await resolveForeignObjects(w.addresses, w.query, noPeople)),
  'a list of files, with the files under each': async (w) => {
    const read = await resolveForeignRoots(w.addresses, w.query, undefined, { children: true })
    return (Array.isArray(read) ? read : (read.objects ?? Object.values(read).filter(Boolean))).length
  },
  'the parents of many files': async (w) => Object.keys(await resolveParents(w.addresses, w.query)).length,
  'a team’s files': async (w) => (await resolveFolderContents(TEAM, w.query, noPeople)).files.length,
  'the conversations of listed files': async (w) =>
    (await listedConversationsOf(w.query, w.files)).files.filter((f) => f.events.length === 1).length,
  'one list read kept per file': async (w) => {
    const ds = w.files.map((f) => f.file)
    const load = createLoadQuery(w.query)
    const asked = [ISSUE, PROJECT, PAGE].map((kind) => ({ kinds: [kind], authors: [ME], '#d': ds, limit: ds.length, fields: 'newest' }))
    await load(asked)
    return (await load(asked)).filter((e) => e.kind !== 1851).length
  },
}

describe('four times the workspace is not sixteen times the work', () => {
  for (const [name, read] of Object.entries(reads)) {
    test(name, async () => {
      const workOf = async (size) => {
        const w = workspace(size)
        const built = await read(w)
        assert.equal(built, w.files.length, 'every file was built')
        return w.work.reads
      }
      const small = await workOf(8)
      const large = await workOf(32)
      assert.ok(large < small * 6, `tags read ${small} times for 80 files and ${large} times for 320: ${(large / small).toFixed(1)} times`)
    })
  }
})
