/**
 * ALO-15 — finding a file's parents, and whether one is archived, by the
 * relay's list read (SPEC §6.13).
 *
 * Peek and Leaf opened a project without its old changes, yet the same page
 * read every change of each project it drew as a parent, or walked through to
 * see whether a parent was archived. The claims under test:
 *
 * - a parent is read as its first record and each field's current change,
 *   never by `#a`, and the answer is what a read of every change gives;
 * - a file the list read leaves out (deleted) is read by its changes, so a
 *   deleted parent is still found and still says it was archived.
 */
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { createLoadQuery, resolveForeignObject, resolveForeignRoots, resolveParents, readTopics, withTimes } from '../dist/index.js'
import { listAnswer, timesOver } from './list-read.mjs'
import { withAppList } from './appList.ts'

const OWNER = 'a'.repeat(64)
const OTHER = 'b'.repeat(64)
const TEAM = '22222222-0000-4000-8000-000000000002'
const PROJECT = 30850
const ISSUE = 30851
const CHANGE = 1851

let seq = 0
const event = (partial) => ({
  id: String(++seq).padStart(64, '0'),
  sig: '',
  pubkey: OWNER,
  created_at: 1_700_000_000 + seq,
  tags: [],
  content: '',
  ...partial,
})

const addressOf = (e) => `${e.kind}:${e.pubkey}:${e.tags.find((t) => t[0] === 'd')[1]}`

const ship = event({
  kind: 31990,
  tags: [['d', 'ship'], ['k', String(PROJECT)], ['k', String(ISSUE)]],
  content: JSON.stringify({
    name: 'Ship',
    records: { changeKind: CHANGE, targetTag: 'a', fieldTag: 'field', valueTag: 'value', order: ['ts', 'created_at', 'id'], rule: 'last-write-wins-per-field' },
    projections: {
      [PROJECT]: { widget: 'card', slots: { title: { fold: 'title', tag: 'title' }, list: { children: { kind: ISSUE, via: 'a', movedBy: 'project' } } } },
      [ISSUE]: { widget: 'row', slots: { title: { fold: 'title', tag: 'title' } } },
    },
  }),
})

const project = (d) => event({ kind: PROJECT, tags: [['d', d], ['title', d], ['h', TEAM]] })
const issue = (d, parent) => event({ kind: ISSUE, tags: [['d', d], ['title', d], ['a', addressOf(parent)], ['h', TEAM]] })
const change = (file, field, value, by = OWNER) =>
  event({ kind: CHANGE, pubkey: by, tags: [['a', addressOf(file)], ['field', field], ['value', value], ['h', TEAM]] })
/** Twenty text saves: the history a read by `#a` pays for and the list read does not. */
const edits = (file) => Array.from({ length: 20 }, (_, n) => change(file, 'description', `Draft ${n}`))

const matches = (f, e) => {
  if (f.ids && !f.ids.includes(e.id)) return false
  if (f.kinds && !f.kinds.includes(e.kind)) return false
  if (f.authors && !f.authors.includes(e.pubkey)) return false
  for (const [key, want] of Object.entries(f)) {
    if (!key.startsWith('#')) continue
    const held = e.tags.filter((t) => t[0] === key.slice(1)).map((t) => t[1])
    if (!want.some((v) => held.includes(v))) return false
  }
  return true
}

/**
 * A relay with §6.13's list, open and times reads: a request is all `fields` or none, and a deleted file is left out
 * of the list read; the query carries the times read (`withTimes`).
 */
function relay(given) {
  const events = withAppList(given)
  const asked = []
  const read = async (filters) => {
    asked.push(filters)
    const byFields = filters.filter((f) => f.fields)
    if (byFields.length === 0) return events.filter((e) => filters.some((f) => matches(f, e)))
    if (byFields.length !== filters.length) throw new Error('fields: every filter must ask for "fields": "newest"')
    return listAnswer(events, byFields, matches)
  }
  const timesRead = timesOver(events)
  return {
    query: withTimes(read, timesRead.times),
    /** Every file the times read was asked for, by `kind:author:d`. */
    timesAsked: () => timesRead.calls.flat().flatMap((f) => f['#d'].map((d) => `${f.kinds[0]}:${f.authors[0]}:${d}`)),
    /** Every event id read by `ids`. */
    byIds: () => asked.flat().flatMap((f) => f.ids ?? []),
    /** Every filter asked of the relay. */
    asked: () => asked.flat(),
    /** Every address whose changes were read one by one, by `#a` with the change kind. */
    changesByA: () => asked.flat().filter((f) => f.kinds?.includes(CHANGE)).flatMap((f) => f['#a'] ?? []),
  }
}

describe('resolveParents by the list read', () => {
  test('a moved issue’s parent is the project it was moved to, and no issue’s changes are read', async () => {
    const p1 = project('p1')
    const p2 = project('p2')
    const moved = issue('moved', p1)
    const stays = issue('stays', p1)
    const events = [ship, p1, p2, moved, stays, change(moved, 'project', addressOf(p2), OTHER), ...edits(moved), ...edits(stays)]
    const r = relay(events)
    const parents = await resolveParents([addressOf(moved), addressOf(stays)], r.query)
    assert.deepEqual(parents, { [addressOf(moved)]: addressOf(p2), [addressOf(stays)]: addressOf(p1) })
    assert.deepEqual(r.changesByA(), [])
  })

  test('a deleted issue, which the list read leaves out, still has its moved parent', async () => {
    const p1 = project('p1')
    const p2 = project('p2')
    const gone = issue('gone', p1)
    const moves = [change(gone, 'project', addressOf(p1)), change(gone, 'project', addressOf(p2))]
    const r = relay([ship, p1, p2, gone, ...moves, ...edits(gone), change(gone, 'deleted', 'true')])
    assert.deepEqual(await resolveParents([addressOf(gone)], r.query), { [addressOf(gone)]: addressOf(p2) })
    assert.deepEqual(r.changesByA(), [], 'never every change it ever had')
    assert.deepEqual(r.timesAsked(), [addressOf(gone)], 'found by the times read')
    assert.equal(r.byIds().length, 3, 'its current move, text and delete, by id: no older move, no older save')
    assert.ok(!r.byIds().includes(moves[0].id))
  })

  test('read through a load query, a deleted issue still has its moved parent, and no change is read by `#a`', async () => {
    const p1 = project('p1')
    const p2 = project('p2')
    const gone = issue('gone', p1)
    const r = relay([ship, p1, p2, gone, change(gone, 'project', addressOf(p2)), ...edits(gone), change(gone, 'deleted', 'true')])
    assert.deepEqual(await resolveParents([addressOf(gone)], createLoadQuery(r.query)), { [addressOf(gone)]: addressOf(p2) })
    assert.deepEqual(r.changesByA(), [])
  })

  test('another author’s file with the same id does not answer for a deleted one, which keeps its moved parent', async () => {
    const p1 = project('p1')
    const p2 = project('p2')
    const mine = issue('twin', p1)
    const theirs = event({ kind: ISSUE, pubkey: OTHER, tags: [['d', 'twin'], ['title', 'twin'], ['a', addressOf(p1)], ['h', TEAM]] })
    const r = relay([ship, p1, p2, mine, theirs, change(theirs, 'project', addressOf(p2), OTHER), change(theirs, 'deleted', 'true', OTHER)])
    const parents = await resolveParents([addressOf(mine), addressOf(theirs)], r.query)
    assert.deepEqual(parents, { [addressOf(mine)]: addressOf(p1), [addressOf(theirs)]: addressOf(p2) })
  })
})

describe('an archived parent, read by the list read', () => {
  const setup = ({ deleted = false } = {}) => {
    const shelved = project('shelved')
    const open = project('open')
    const under = issue('under', shelved)
    const fine = issue('fine', open)
    const events = [
      ship,
      shelved,
      open,
      under,
      fine,
      ...edits(shelved),
      ...edits(open),
      change(shelved, 'archived', 'true'),
      ...(deleted ? [change(shelved, 'deleted', 'true')] : []),
    ]
    return { shelved, open, under, fine, events }
  }

  test('an opened issue is archived with its project, and no project’s changes are read', async () => {
    const { shelved, under, fine, events } = setup()
    const r = relay(events)
    const opened = await resolveForeignObject(addressOf(under), r.query, async () => ({}), 0, undefined, { archivedWith: true })
    const other = await resolveForeignObject(addressOf(fine), r.query, async () => ({}), 0, undefined, { archivedWith: true })
    assert.equal(opened.archived?.with, addressOf(shelved))
    assert.equal(other.archived, undefined)
    const projects = r.changesByA().filter((a) => a.startsWith(`${PROJECT}:`))
    assert.deepEqual(projects, [], `read by #a: ${projects}`)
  })

  test('issues listed by the list read are archived with their project, and no changes are read one by one', async () => {
    const { shelved, under, fine, events } = setup()
    const r = relay(events)
    const roots = await resolveForeignRoots([addressOf(under), addressOf(fine)], r.query, undefined, { archivedWith: true })
    const byD = Object.fromEntries(roots.map((o) => [o.address, o.archived?.with]))
    assert.deepEqual(byD, { [addressOf(under)]: addressOf(shelved), [addressOf(fine)]: undefined })
    assert.deepEqual(r.changesByA(), [])
  })

  test('a deleted archived project, which the list read leaves out, is read by its current changes and still archives its issue', async () => {
    const { shelved, under, events } = setup({ deleted: true })
    const r = relay(events)
    const opened = await resolveForeignObject(addressOf(under), r.query, async () => ({}), 0, undefined, { archivedWith: true })
    assert.equal(opened.archived?.with, addressOf(shelved))
    assert.deepEqual(r.changesByA(), [], 'never every change it ever had')
    assert.deepEqual(r.timesAsked(), [addressOf(shelved)])
  })

  test('a deleted topic that is not archived is walked through to an archived one above it (SPEC §6.5)', async () => {
    const page = (d, parent) => event({ kind: 30840, tags: [['d', d], ['title', d], ...(parent ? [['a', addressOf(parent)]] : []), ['h', TEAM]] })
    const top = page('top')
    const middle = page('middle', top)
    const under = page('under-middle', middle)
    const events = [top, middle, under, change(top, 'archived', 'true'), change(middle, 'deleted', 'true'), ...edits(middle)]
    const r = relay(events)
    const [read] = await resolveForeignRoots([addressOf(under)], r.query, undefined, { archivedWith: true })
    assert.equal(read.archived?.with, addressOf(top))
    assert.deepEqual(r.timesAsked(), [addressOf(middle)], 'only the deleted topic is found by the times read')
    assert.deepEqual(r.changesByA(), [])
  })

  test('a parent this reader cannot read ends the walk, with nothing above it claimed', async () => {
    const { under, events } = setup({ deleted: true })
    // The relay answers no row for the deleted project: as for one in a team this reader is not in.
    const r = relay(events)
    const blind = withTimes(r.query, async () => [])
    const opened = await resolveForeignObject(addressOf(under), blind, async () => ({}), 0, undefined, { archivedWith: true })
    assert.equal(opened.archived, undefined)
    assert.deepEqual(r.changesByA(), [])
  })

})

describe('readTopics: a topic’s archived project, read by the list read', () => {
  const TOPIC = 30840
  const setup = () => {
    const shelved = project('shelved-t')
    const open = project('open-t')
    const topic = (d, parent) => event({ kind: TOPIC, tags: [['d', d], ['title', d], ['a', addressOf(parent)], ['h', TEAM]] })
    const under = topic('under-t', shelved)
    const fine = topic('fine-t', open)
    const text = change(under, 'description', 'The plan')
    const events = [ship, shelved, open, under, fine, ...edits(shelved), ...edits(open), change(shelved, 'archived', 'true'), text]
    return { shelved, under, fine, text, events }
  }

  test('a topic under an archived project is archived with it, and no project’s changes are read', async () => {
    const { shelved, under, fine, events } = setup()
    const r = relay(events)
    const read = await readTopics(r.query, OTHER)
    const archivedWith = Object.fromEntries(read.topics.map((t) => [t.address, t.object.archived?.with]))
    assert.deepEqual(archivedWith, { [addressOf(under)]: addressOf(shelved), [addressOf(fine)]: undefined })
    const projects = r.changesByA().filter((a) => a.startsWith(`${PROJECT}:`))
    assert.deepEqual(projects, [], `read by #a: ${projects}`)
    // The topics are listed too, so their text is not read: an edit of it opens the topic first.
    assert.equal(read.topics.find((t) => t.address === addressOf(under)).object.prevs?.description, '')
    assert.ok(!r.asked().some((f) => f.text === true), 'no open read for a list of topics')
  })

})

describe('resolveForeignRoots with children, by the list read (TOPI-8)', () => {
  const move = (file, to, by = OWNER) =>
    event({ kind: CHANGE, pubkey: by, tags: [['a', addressOf(file)], ['field', 'project'], ['value', addressOf(to)], ['A', addressOf(to)], ['h', TEAM]] })

  test('a file comes back with the files under it now: created here, moved in, not moved away or archived; and no text or change history is read', async () => {
    const p1 = project('p1')
    const p2 = project('p2')
    const stays = issue('stays', p1)
    const away = issue('away', p1)
    const shelved = issue('shelved', p1)
    const arrived = issue('arrived', p2)
    const events = [
      ship, p1, p2, stays, away, shelved, arrived,
      move(away, p2, OTHER), move(arrived, p1, OTHER),
      change(stays, 'title', 'Stays, renamed', OTHER),
      change(shelved, 'archived', 'true'),
      ...edits(stays), ...edits(p1),
    ]
    const r = relay(events)
    const roots = await resolveForeignRoots([addressOf(p1)], r.query, undefined, { children: true })
    assert.deepEqual(roots.map((o) => o.address), [addressOf(p1)])
    const children = roots[0].children ?? []
    assert.deepEqual(new Set(children.map((c) => c.slots.title?.value)), new Set(['Stays, renamed', 'arrived']))
    // Who changed a child last, from its current changes alone.
    assert.equal(children.find((c) => c.address === addressOf(stays)).changedBy, OTHER)
    assert.deepEqual(r.changesByA(), [])
    // The children are asked by the list read, which never carries text: no plain read of them by `#a`.
    const byParent = r.asked().filter((f) => f.kinds?.includes(ISSUE) && f['#a']?.includes(addressOf(p1)))
    assert.ok(byParent.length > 0)
    assert.ok(byParent.every((f) => f.fields === 'newest'), JSON.stringify(byParent))
  })

  test('a child moved in and moved away again, with the earlier move stamped later, is not drawn under the old parent', async () => {
    const p1 = project('p1')
    const p2 = project('p2')
    const back = issue('back', p2)
    // Alice's clock runs fast: her move to p1 says it is newer than Bob's move back, which the relay keeps current (§6.13).
    const stale = move(back, p1)
    const current = move(back, p2, OTHER)
    stale.created_at = current.created_at + 600
    const r = relay([ship, p1, p2, back, stale, current])
    const listRead = async (filters) => {
      const answer = await r.query(filters)
      return filters.every((f) => f.fields) ? [...answer.filter((e) => e.id !== stale.id), ...(answer.some((e) => e.id === stale.id) ? [current] : [])] : answer
    }
    const [root] = await resolveForeignRoots([addressOf(p1)], listRead, undefined, { children: true })
    assert.deepEqual(root.children ?? [], [])
  })

  test('a file asked for itself and as its parent’s child is that parent’s child once, from a relay that answers each filter on its own', async () => {
    // A Leaf document linking a project and one of its issues asks for both in one read (EAC-2: the ring read 1/4, not 1/3).
    const tracker = structuredClone(ship)
    const manifest = JSON.parse(tracker.content)
    manifest.projections[ISSUE].slots.status = { fold: 'status' }
    tracker.content = JSON.stringify(manifest)
    const p1 = project('p1')
    const linked = issue('linked', p1)
    const other = issue('other', p1)
    const r = relay([tracker, p1, linked, other, change(linked, 'status', 'done'), change(other, 'status', 'todo')])
    const eachOnItsOwn = async (filters) => (await Promise.all(filters.map((f) => r.query([f])))).flat()
    const roots = await resolveForeignRoots([addressOf(p1), addressOf(linked)], eachOnItsOwn, undefined, { children: true })
    const parent = roots.find((o) => o.address === addressOf(p1))
    assert.deepEqual(parent.children.map((c) => c.address).sort(), [addressOf(linked), addressOf(other)].sort())
    assert.deepEqual(parent.progress, { done: 1, total: 2 }, 'the ring the card draws')
  })

  test('without children, nothing under the file is read', async () => {
    const p1 = project('p1')
    const r = relay([ship, p1, issue('stays', p1)])
    const [root] = await resolveForeignRoots([addressOf(p1)], r.query)
    assert.equal(root.children, undefined)
    assert.deepEqual(r.asked().filter((f) => f['#a']?.includes(addressOf(p1)) || f['#A']?.includes(addressOf(p1))), [])
  })
})
