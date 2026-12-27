/**
 * PER-10 — a set of objects for the price of one.
 *
 * Peek's Screener resolved every followed file on its own, every minute, and
 * an idle Desk spent 144 of its 194 requests in five minutes doing it, against
 * a relay metering 300 a minute per person. `resolveForeignObjects` reads the
 * same objects together.
 *
 * Two things are tested, and the second is the one that could go wrong
 * quietly: that the set costs a constant number of requests, and that every
 * object in it is *exactly* what `resolveForeignObject` returns for it alone —
 * a pooled answer is where one object's comments turn up on another.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolveForeignObject, resolveForeignObjects, createProjectionCache } from '../dist/index.js'
import { MAX_FILTERS_PER_QUERY } from '@estiva-app/protocol'
import { withListRead } from './list-read.mjs'
import { withAppList } from './appList.ts'

const AUTHOR = 'a'.repeat(64)
const OTHER = 'b'.repeat(64)
const ASSIGNEE = 'c'.repeat(64)
const PROJECT = 30850
const ISSUE = 30851
const CHANGE = 1851

let seq = 0
const event = (partial) => ({
  id: String(++seq).padStart(64, '0'),
  sig: '',
  pubkey: AUTHOR,
  created_at: 1_700_000_000 + seq,
  tags: [],
  content: '',
  ...partial,
})

/** The fake relay: honours `limit` per filter and concatenates, as buzz does, and answers the list and open reads (§6.13). */
function countingRelay(given, { fail } = {}) {
  const events = withAppList(given)
  const calls = []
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
  const plain = async (filters) =>
    filters.flatMap((f) =>
      events
        .filter((e) => matches(f, e))
        .sort((a, b) => b.created_at - a.created_at)
        .slice(0, f.limit ?? Infinity),
    )
  const read = withListRead(plain, events)
  const query = async (filters) => {
    calls.push(filters)
    if (fail?.(filters)) throw new Error('rate_limited')
    return read(filters)
  }
  return { query, calls, get count() { return calls.length } }
}

const manifest = event({
  kind: 31990,
  tags: [['d', 'ship'], ['k', String(PROJECT)], ['k', String(ISSUE)]],
  content: JSON.stringify({
    name: 'Ship',
    records: { changeKind: CHANGE, targetTag: 'a', fieldTag: 'field', valueTag: 'value' },
    projections: {
      [PROJECT]: {
        widget: 'card',
        slots: { title: { tag: 'title' }, list: { children: { kind: ISSUE, via: 'a' } } },
      },
      [ISSUE]: {
        widget: 'row',
        slots: {
          title: { tag: 'title' },
          status: { fold: 'status', default: 'todo' },
          meta: [{ label: 'Assignee', fold: 'assignee', as: 'pubkey' }],
        },
      },
    },
    actions: [{ id: 'comment', label: 'Comment', appliesTo: String(ISSUE), emits: { kind: 1111, scope: 'address' } }],
  }),
})

const address = (d, pubkey = AUTHOR, kind = ISSUE) => `${kind}:${pubkey}:${d}`
const issue = (d, title, pubkey = AUTHOR) => event({ kind: ISSUE, pubkey, tags: [['d', d], ['title', title]] })
const change = (target, field, value) =>
  event({ kind: CHANGE, tags: [['a', target], ['field', field], ['value', value]] })
const comment = (on, body, extra = []) => event({ kind: 1111, tags: [['A', on], ['a', on], ...extra], content: body })

/** Twenty issues, each with a change and a comment, and a project listing them. */
function world() {
  const events = [manifest]
  const refs = []
  for (let i = 0; i < 20; i++) {
    const ref = address(`i${i}`)
    refs.push(ref)
    events.push(issue(`i${i}`, `Issue ${i}`), change(ref, 'status', i % 2 ? 'done' : 'in_progress'), comment(ref, `On ${i}`))
  }
  return { events, refs }
}

test('a warm set of twenty costs what one object costs, where it cost twenty times that', async () => {
  const { events, refs } = world()
  const relay = countingRelay(events)
  const cache = createProjectionCache()
  await resolveForeignObjects(refs, relay.query, undefined, cache)

  // One object, warm: its open read and the plain read of its comments (§6.13), never mixed in one request.
  const one = relay.count
  await resolveForeignObject(refs[0], relay.query, undefined, 0, cache)
  const perObject = relay.count - one
  assert.equal(perObject, 2)

  const before = relay.count
  const objects = await resolveForeignObjects(refs, relay.query, undefined, cache)
  assert.equal(relay.count - before, perObject, 'twenty objects for the price of one, the manifest memoised')
  assert.equal(Object.keys(objects).length, 20)
  assert.ok(refs.every((ref) => objects[ref]?.slots.title.value.startsWith('Issue')))

  // The baseline this replaces, measured the same way.
  const single = relay.count
  await Promise.all(refs.map((ref) => resolveForeignObject(ref, relay.query, undefined, 0, cache)))
  assert.equal(relay.count - single, 20 * perObject)
})

test('every object is exactly what the single resolve returns for it', async () => {
  const { events, refs } = world()
  const project = event({ kind: PROJECT, tags: [['d', 'p1'], ['title', 'A project']] })
  const listed = event({ kind: ISSUE, tags: [['d', 'child'], ['title', 'Listed'], ['a', address('p1', AUTHOR, PROJECT)]] })
  events.push(project, listed, change(refs[3], 'assignee', ASSIGNEE))
  const relay = countingRelay(events)
  const asked = [...refs, address('p1', AUTHOR, PROJECT), address('missing')]

  const batched = await resolveForeignObjects(asked, relay.query)
  for (const ref of asked) {
    assert.deepEqual(batched[ref], await resolveForeignObject(ref, relay.query), ref)
  }
  assert.equal(batched[address('p1', AUTHOR, PROJECT)].children.length, 1, 'children ride along')
  assert.equal(batched[address('missing')].unreachable, true, 'unreachable, as the single form says')
  assert.equal(batched[refs[3]].meta[0].value, ASSIGNEE)
  assert.deepEqual(Object.keys(batched[refs[3]].people ?? {}), [], 'no profile published, none invented')
})

test('each object keeps its own comments, and a comment naming two is drawn once, on its own file', async () => {
  const a = address('x')
  const b = address('y')
  const both = comment(a, 'About x, mentioning y', [['a', b]])
  const relay = countingRelay([manifest, issue('x', 'X'), issue('y', 'Y'), both, comment(b, 'About y')])

  const objects = await resolveForeignObjects([a, b], relay.query)
  assert.deepEqual(objects[a].comments.map((c) => c.body), ['About x, mentioning y'], 'once, though two filters matched it')
  assert.deepEqual(objects[b].comments.map((c) => c.body), ['About y'], 'a mention is not the discussion')
})

test('two authors may use the same kind and d, and each gets its own root', async () => {
  const mine = address('same')
  const theirs = address('same', OTHER)
  const relay = countingRelay([manifest, issue('same', 'Mine'), issue('same', 'Theirs', OTHER)])

  const objects = await resolveForeignObjects([mine, theirs], relay.query)
  assert.equal(objects[mine].slots.title.value, 'Mine')
  assert.equal(objects[theirs].slots.title.value, 'Theirs')
})

test('a set of 300 files asks the relay a few questions, not one per file, and none is left out', async () => {
  const events = [manifest]
  const refs = []
  for (let i = 0; i < 300; i++) {
    refs.push(address(`big${i}`))
    events.push(issue(`big${i}`, `Big ${i}`), comment(refs[i], `On ${i}`))
  }
  const relay = countingRelay(events)
  const cache = createProjectionCache()
  await resolveForeignObjects(refs.slice(0, 1), relay.query, undefined, cache)

  const before = relay.count
  const objects = await resolveForeignObjects(refs, relay.query, undefined, cache)
  const sent = relay.calls.slice(before)
  // The relay runs a statement per question, four at a time: one per file was 7-9 s for the 1,100 behind Miky's
  // Screener, and every other read of the open waited behind it (SAPOCW-9).
  const questions = sent.flat().length
  assert.ok(questions <= 12, `${questions} questions for 300 files`)
  assert.ok(sent.every((filters) => filters.length <= MAX_FILTERS_PER_QUERY))
  for (const [i, ref] of refs.entries()) {
    assert.equal(objects[ref].slots.title.value, `Big ${i}`)
    assert.deepEqual(objects[ref].comments.map((c) => c.body), [`On ${i}`])
  }
})

test('a file with more comments than a page holds hides no quiet file’s comment, and keeps its own newest', async () => {
  const quiet = Array.from({ length: 150 }, (_, i) => address(`quiet${i}`))
  const busy = address('busy')
  const events = [manifest, issue('busy', 'Busy'), ...quiet.map((_, i) => issue(`quiet${i}`, `Quiet ${i}`))]
  // Every quiet file's one comment is older than all 1,300 on the busy one.
  for (const [i, ref] of quiet.entries()) events.push(comment(ref, `On quiet ${i}`))
  for (let i = 0; i < 1300; i++) events.push(comment(busy, `Busy ${i}`))
  const relay = countingRelay(events)
  const cache = createProjectionCache()

  const objects = await resolveForeignObjects([busy, ...quiet], relay.query, undefined, cache)
  for (const [i, ref] of quiet.entries()) assert.deepEqual(objects[ref].comments.map((c) => c.body), [`On quiet ${i}`])
  assert.deepEqual(objects[busy], await resolveForeignObject(busy, relay.query, undefined, 0, cache), 'the busy file as it is alone')
})

test('one file with a long conversation is sent its newest 200 comments, not a full page of them', async () => {
  const busy = address('busy')
  const events = [manifest, issue('busy', 'Busy')]
  for (let i = 0; i < 1300; i++) events.push(comment(busy, `Busy ${i}`))
  const relay = countingRelay(events)
  let sent = 0
  const query = async (filters) => {
    const answer = await relay.query(filters)
    sent += answer.filter((e) => e.kind === 1111).length
    return answer
  }

  const objects = await resolveForeignObjects([busy], query, undefined, createProjectionCache())
  assert.equal(objects[busy].comments.length, 200)
  assert.equal(sent, 200)
})

test('a list its app gives a huge limit is one page of the relay, as when opened alone', async () => {
  const content = JSON.parse(manifest.content)
  content.projections[PROJECT].slots.list.children.limit = 100_000
  const parent = address('p', AUTHOR, PROJECT)
  const events = [{ ...manifest, content: JSON.stringify(content) }, event({ kind: PROJECT, tags: [['d', 'p'], ['title', 'P']] })]
  for (let i = 0; i < 2500; i++) events.push(event({ kind: ISSUE, tags: [['d', `c${i}`], ['title', `C ${i}`], ['a', parent]] }))
  const relay = countingRelay(events)
  // The relay answers no filter with more than its page, whatever it asks for.
  const paged = (filters) => relay.query(filters.map((f) => (f.fields ? f : { ...f, limit: Math.min(f.limit ?? 1000, 1000) })))
  const asked = () => relay.calls.flat().filter((f) => !f.fields && f.kinds?.includes(ISSUE) && f['#a']).length

  await resolveForeignObjects([parent], paged, undefined, createProjectionCache())
  assert.equal(asked(), 1)
})

test('a list its app limits to nothing is empty, and the other files of the set still open', async () => {
  const content = JSON.parse(manifest.content)
  content.projections[PROJECT].slots.list.children.limit = 0
  const parent = address('p', AUTHOR, PROJECT)
  const events = [{ ...manifest, content: JSON.stringify(content) }, event({ kind: PROJECT, tags: [['d', 'p'], ['title', 'P']] }), issue('i', 'I')]
  events.push(event({ kind: ISSUE, tags: [['d', 'c'], ['title', 'C'], ['a', parent]] }))
  const relay = countingRelay(events)

  const objects = await resolveForeignObjects([parent, address('i')], relay.query, undefined, createProjectionCache())
  assert.equal(objects[parent].slots.title.value, 'P')
  assert.equal(objects[address('i')].slots.title.value, 'I')
})

test('files of a kind the open read does not take keep their own newest 200 beside each other, as alone', async () => {
  const BOARD = 31234
  const content = JSON.parse(manifest.content)
  content.projections[BOARD] = { widget: 'card', slots: { title: { tag: 'title' }, list: { children: { kind: ISSUE, via: 'a', limit: 200 } } } }
  const boards = ['x', 'y'].map((d) => address(d, AUTHOR, BOARD))
  const events = [{ ...manifest, tags: [...manifest.tags, ['k', String(BOARD)]], content: JSON.stringify(content) }]
  for (const [i, d] of ['x', 'y'].entries()) {
    events.push(event({ kind: BOARD, tags: [['d', d], ['title', d]] }))
    for (let n = 0; n < 450; n++) events.push(event({ kind: ISSUE, tags: [['d', `${d}${n}`], ['title', `${d} ${n}`], ['a', boards[i]]] }))
  }
  const relay = countingRelay(events)
  const cache = createProjectionCache()

  const objects = await resolveForeignObjects(boards, relay.query, undefined, cache)
  for (const board of boards) assert.deepEqual(objects[board], await resolveForeignObject(board, relay.query, undefined, 0, cache))
})

test('without a cache, a manifest is still read once per app rather than once per object', async () => {
  const { events, refs } = world()
  const relay = countingRelay(events)
  await resolveForeignObjects(refs, relay.query)
  const discovery = relay.calls.filter((filters) => filters.some((f) => f.kinds?.includes(31990) || f.kinds?.includes(31989)))
  // The recommendation, the manifest, and one sweep for what other apps
  // create on the kind (MAN-8) — per kind, never per object.
  assert.ok(discovery.length <= 3, `discovery asked ${discovery.length} times for one app`)
})

test('two spellings of one object are two answers from one set of filters', async () => {
  const { events, refs } = world()
  const relay = countingRelay(events)
  const cache = createProjectionCache()
  await resolveForeignObjects([refs[0]], relay.query, undefined, cache)
  const naddr = (await resolveForeignObject(refs[0], relay.query, undefined, 0, cache)).naddr

  const once = relay.count
  await resolveForeignObjects([refs[0]], relay.query, undefined, cache)
  const filtersOf = (from) => relay.calls.slice(from).flat().length
  const alone = filtersOf(once)

  const before = relay.count
  const objects = await resolveForeignObjects([refs[0], `nostr:${naddr}`], relay.query, undefined, cache)
  assert.equal(filtersOf(before), alone, 'the filters of one object, not two')
  assert.equal(objects[refs[0]].eventId, objects[`nostr:${naddr}`].eventId)
})

test('what is not an addressed object is null, and costs nothing', async () => {
  const relay = countingRelay([manifest])
  const objects = await resolveForeignObjects(['not a reference', 'e'.repeat(64), address('z', AUTHOR, 12345)], relay.query)
  assert.deepEqual(objects, { 'not a reference': null, ['e'.repeat(64)]: null, [address('z', AUTHOR, 12345)]: null })
  assert.ok(relay.calls.every((filters) => filters.every((f) => [31990, 31989, 13534].some((kind) => f.kinds?.includes(kind)))), 'only discovery was asked')
})

test('a failed read rejects the whole set, as the single form throws', async () => {
  const { events, refs } = world()
  const cache = createProjectionCache()
  await resolveForeignObjects(refs, countingRelay(events).query, undefined, cache)
  const relay = countingRelay(events, { fail: (filters) => filters.some((f) => f['#d']) })
  await assert.rejects(resolveForeignObjects(refs, relay.query, undefined, cache), /rate_limited/)
})

test('an empty set asks nothing', async () => {
  const relay = countingRelay([manifest])
  assert.deepEqual(await resolveForeignObjects([], relay.query), {})
  assert.equal(relay.count, 0)
})
