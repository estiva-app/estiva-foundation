/**
 * The shared read follows a convert — SPEC §6.15 (ATO-3).
 *
 * A To-do (a `30852` highlight) becomes an issue (a `30851` on the same id),
 * is turned back, and becomes a document by a third form. Every change stays
 * signed on the form that was current when it was written, so the convert
 * itself and everything before it name the To-do's address. The events are
 * the ones the production relay answered for a converted QA file on
 * 2 Dec 2026: a list read by kind holds the current form and every field's
 * head, a read by `#d` holds every form.
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import * as interop from '../dist/index.js'
import { encodeNaddr } from '@estiva-app/protocol'
import { withAppList } from './appList.ts'

const { filesOf, historyOf, openFile, projectEvents, resolveManifest } = interop
// Called through the module, so a build without it fails this file's other tests on their assertions.
const readHistory = (...args) => interop.readHistory(...args)

const ME = 'a'.repeat(64)
const KAT = 'b'.repeat(64)
const APP = 'c'.repeat(64)
const TEAM = '7b32200c-e4c0-4216-b79a-8490fc05e0bd'
const X = '0d92165a-0d5e-4b8c-9a51-3c2f6f0e7a11'
const P = '4d01d41c-7f1e-4c55-8a0b-1b2c3d4e5f60'
const TODO = `30852:${ME}:${X}`
const ISSUE = `30851:${ME}:${X}`
const DOC = `30842:${KAT}:${X}`
const PROJECT = `30850:${ME}:${P}`
const T0 = 1_800_000_000

let seq = 0
const event = (partial) => {
  seq += 1
  const created_at = partial.created_at ?? T0 + seq * 10
  return { id: String(seq).padStart(64, '0'), sig: '', pubkey: ME, content: '', ...partial, created_at, tags: [...(partial.tags ?? []), ['ts', String(created_at * 1000)]] }
}
const change = (on, type, sets, extra = {}) =>
  event({ kind: 1851, ...extra, tags: [['a', on], ['O', X], ['K', type], ...sets.map((s) => ['set', ...s]), ['h', TEAM], ...(extra.tags ?? [])] })

const project = event({ kind: 30850, tags: [['d', P], ['h', TEAM], ['title', 'Issues tab']] })
const todo = event({ kind: 30852, tags: [['d', X], ['k', 'osnova.highlight'], ['h', TEAM], ['set', 'title', 'Show the empty state'], ['set', 'word', 'todo']] })
const about = change(TODO, 'osnova.highlight', [['about', P, todo.id]])
const text = change(TODO, 'osnova.highlight', [['description', 'Draw it when nothing is there.', todo.id]])
const retitled = change(TODO, 'osnova.highlight', [['title', 'Show the empty state on Issues', todo.id]])
const comment = event({ kind: 1111, content: 'Do this before the release.', tags: [['A', TODO], ['K', '30852'], ['P', ME], ['O', X], ['a', TODO], ['k', '30852'], ['o', X], ['h', TEAM]] })
const issue = event({ kind: 30851, tags: [['d', X], ['h', TEAM]] })
const convert = change(
  TODO,
  'osnova.highlight',
  [['form', ISSUE, todo.id], ['title', 'Show the empty state on Issues', retitled.id], ['project', PROJECT, todo.id], ['ref', 'ATQ-1', todo.id], ['status', 'todo', todo.id]],
  { content: 'Miky asked to make it an issue.', tags: [['A', PROJECT]] },
)
const assigned = change(ISSUE, 'osnova.issue', [['assignee', KAT, todo.id]])
const back = change(ISSUE, 'osnova.issue', [['form', TODO, convert.id], ['status', 'proposed', convert.id]], { content: 'Wrong To-do.' })
const doc = event({ kind: 30842, pubkey: KAT, tags: [['d', X], ['h', TEAM]] })
const toDoc = change(TODO, 'osnova.highlight', [['form', DOC, back.id]], { pubkey: KAT, content: 'Write it up.' })
const docTitle = change(DOC, 'osnova.document', [['title', 'Empty states', convert.id]], { pubkey: KAT })

/** Each field's newest change by the file's id, as the relay's list read answers it (§6.13, §6.15). */
function heads(changes) {
  const byField = new Map()
  for (const c of changes) for (const t of c.tags) if (t[0] === 'set') {
    const held = byField.get(t[1])
    if (!held || c.created_at > held.created_at) byField.set(t[1], c)
  }
  return [...new Set(byField.values())]
}

const asIssue = [todo, about, text, retitled, issue, convert, assigned]
const turnedBack = [...asIssue, back]
const asDocument = [...turnedBack, doc, toDoc, docTitle]
const changesOf = (events) => events.filter((e) => e.kind === 1851)
const field = (file, name) => file.fields[name]?.value

describe('a converted file read by its fields', () => {
  test('a list of issues draws the converted To-do as one issue, with what the convert and the To-do set', () => {
    // What `{ fields: "newest", kinds: [30851], "#h": [team] }` answered: the issue form, and heads written on the To-do.
    const [file, ...more] = filesOf([issue, ...heads(changesOf(asIssue))])
    assert.equal(more.length, 0)
    assert.equal(file.address, ISSUE)
    assert.equal(field(file, 'title'), 'Show the empty state on Issues')
    assert.equal(field(file, 'project'), PROJECT)
    assert.equal(field(file, 'assignee'), KAT)
    assert.equal(field(file, 'status'), 'todo')
    // A field only the To-do knows stays on the file.
    assert.equal(field(file, 'about'), P)
  })

  test('read by its id, both forms are one file drawn as the issue', () => {
    const files = filesOf([todo, issue, ...heads(changesOf(asIssue))])
    assert.deepEqual(files.map((f) => f.address), [ISSUE])
    assert.deepEqual(files[0].forms.map((f) => f.id), [todo.id, issue.id])
  })

  test('asked for its old type only, a file that is an issue now is no To-do', () => {
    // `{ fields: "newest", kinds: [30852], "#d": [id] }` still answers the To-do form, and the `form` head naming the issue.
    assert.deepEqual(filesOf([todo, ...heads(changesOf(asIssue))]), [])
  })

  test('turned back, it is a To-do again and keeps what was set while it was an issue', () => {
    const [file, ...more] = filesOf([todo, issue, ...heads(changesOf(turnedBack))])
    assert.equal(more.length, 0)
    assert.equal(file.address, TODO)
    assert.equal(field(file, 'status'), 'proposed')
    assert.equal(field(file, 'assignee'), KAT)
    assert.equal(field(file, 'title'), 'Show the empty state on Issues')
  })

  test('with three forms, the one the newest convert names is the file, whoever wrote it', () => {
    const files = filesOf([todo, issue, doc, ...heads(changesOf(asDocument))])
    assert.deepEqual(files.map((f) => f.address), [DOC])
    assert.deepEqual(files[0].forms.map((f) => f.id), [todo.id, issue.id, doc.id])
    assert.equal(field(files[0], 'title'), 'Empty states')
    assert.equal(field(files[0], 'assignee'), KAT)
  })

  test('a change on a form is never another file, even with no form of the file in the answer', () => {
    // An issue list that misses the issue (paged out) holds the To-do's changes alone: nothing to draw.
    assert.deepEqual(filesOf(heads(changesOf(asIssue))), [])
  })

  test('a record of no file kind that shares the id is no form: the To-do is still drawn', () => {
    // An app's own record keyed by the file's id, in its team, written before it.
    const appData = event({ kind: 30078, created_at: todo.created_at - 5, tags: [['d', X], ['h', TEAM]] })
    const todoFile = filesOf([appData, todo, about, retitled]).find((f) => f.address === TODO)
    assert.equal(todoFile && field(todoFile, 'title'), 'Show the empty state on Issues')
    assert.deepEqual(todoFile.forms, [todo])
  })

  test('another team\'s file with the same id is another file: its convert changes nothing here', () => {
    const OTHER = '5e6f7a8b-1c2d-4e3f-9a0b-c1d2e3f4a5b6'
    const theirs = event({ kind: 30852, pubkey: KAT, tags: [['d', X], ['h', OTHER], ['set', 'title', 'Their To-do']] })
    const theirIssue = event({ kind: 30851, pubkey: KAT, tags: [['d', X], ['h', OTHER]] })
    const theirConvert = event({ kind: 1851, pubkey: KAT, tags: [['a', `30852:${KAT}:${X}`], ['O', X], ['set', 'form', `30851:${KAT}:${X}`], ['h', OTHER]] })
    const files = filesOf([todo, retitled, theirs, theirIssue, theirConvert])
    const mine = files.find((f) => f.forms.includes(todo))
    assert.equal(mine?.address, TODO)
    assert.deepEqual(mine.forms, [todo])
    assert.equal(field(mine, 'title'), 'Show the empty state on Issues')
  })
})

describe('a converted file\'s history', () => {
  test('is one history across its forms, the convert a line of its own with who and why', () => {
    const lines = historyOf([todo, issue, ...changesOf(asIssue)])
    assert.ok(lines.every((l) => l.address === ISSUE), 'every line is the file as it is now')
    assert.deepEqual(lines.filter((l) => l.field === 'title').map((l) => [l.value, l.form]), [
      ['Show the empty state on Issues', TODO],
      ['Show the empty state on Issues', TODO],
    ])
    const converted = lines.find((l) => l.field === 'form')
    assert.deepEqual([converted.value, converted.form, converted.pubkey, converted.note], [ISSUE, TODO, ME, 'Miky asked to make it an issue.'])
    assert.equal(lines.find((l) => l.field === 'assignee').form, ISSUE)
    assert.equal(lines.find((l) => l.field === 'description').value, 'Draw it when nothing is there.')
  })

  test('with three forms, every form\'s changes are in it, and both converts', () => {
    const lines = historyOf([todo, issue, doc, ...changesOf(asDocument)])
    assert.ok(lines.every((l) => l.address === DOC))
    assert.deepEqual(lines.filter((l) => l.field === 'form').map((l) => l.value), [ISSUE, TODO, DOC])
    assert.deepEqual([...new Set(lines.map((l) => l.form))].sort(), [DOC, ISSUE, TODO].sort())
  })
})

/** A relay over `events`: plain reads by `kinds`, `#d`, `#O`, `#a`; a list read answers each matched file's forms' heads. */
function relayOver(given) {
  const events = withAppList(given)
  const asked = []
  const matches = (f, e) =>
    (!f.kinds || f.kinds.includes(e.kind)) && Object.entries(f).every(([k, v]) => !k.startsWith('#') || e.tags.some((t) => t[0] === k.slice(1) && v.includes(t[1])))
  const query = async (filters) => {
    asked.push(...filters)
    const out = new Map()
    for (const f of filters) {
      const hit = events.filter((e) => matches(f, e))
      for (const e of hit) out.set(e.id, e)
      if (f.fields === 'newest') {
        const ids = new Set(hit.map((e) => e.tags.find((t) => t[0] === 'd')?.[1]))
        for (const id of ids) for (const h of heads(events.filter((e) => e.kind === 1851 && e.tags.find((t) => t[0] === 'O')?.[1] === id))) out.set(h.id, h)
      }
    }
    return [...out.values()]
  }
  return { query, asked }
}

describe('opening a converted file', () => {
  test('by the address it had before the convert, it opens as the issue', async () => {
    const relay = relayOver([project, ...asIssue, comment])
    const file = await openFile(relay.query, { kind: 30852, pubkey: ME, d: X }, { text: false })
    assert.equal(file?.address, ISSUE)
    assert.equal(field(file, 'title'), 'Show the empty state on Issues')
    assert.deepEqual(relay.asked[0]['#d'], [X])
  })

  test('by its current address after a turn-back, it opens as the To-do', async () => {
    const relay = relayOver([project, ...turnedBack])
    const file = await openFile(relay.query, { kind: 30851, pubkey: ME, d: X }, { text: false })
    assert.equal(file?.address, TODO)
  })

  test('its whole history reads by its id, from any of its addresses', async () => {
    for (const address of [TODO, ISSUE]) {
      const relay = relayOver([project, ...asIssue, comment])
      const [kind, pubkey, d] = address.split(':')
      const lines = await readHistory(relay.query, { kind: Number(kind), pubkey, d })
      assert.deepEqual(new Set(lines.map((l) => l.id)), new Set(changesOf(asIssue).map((c) => c.id)), address)
      assert.ok(relay.asked.some((f) => f['#O']?.[0] === X), 'its changes are read by its id')
    }
  })

  test('a change written before `O`, on the form it left, stays in the history after a convert', async () => {
    const old = '3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f'
    const was = event({ kind: 30851, tags: [['d', old], ['h', TEAM], ['title', 'Old issue']] })
    const WAS = `30851:${ME}:${old}`
    const NOW = `30852:${ME}:${old}`
    const renamed = event({ kind: 1851, tags: [['a', WAS], ['set', 'title', 'Renamed before ids', was.id], ['h', TEAM]] })
    const now = event({ kind: 30852, tags: [['d', old], ['k', 'osnova.highlight'], ['h', TEAM]] })
    const toTodo = event({ kind: 1851, tags: [['a', WAS], ['O', old], ['set', 'form', NOW, was.id], ['h', TEAM]] })
    const relay = relayOver([was, renamed, now, toTodo])
    const lines = await readHistory(relay.query, { kind: 30852, pubkey: ME, d: old })
    assert.deepEqual(lines.map((l) => [l.field, l.value, l.address]), [['title', 'Renamed before ids', NOW], ['form', NOW, NOW]])
  })

  test('a file that never converted reads the history it always had', async () => {
    const other = '9e1c2b3a-4d5e-4f60-8a7b-0c1d2e3f4a5b'
    const plain = event({ kind: 30851, tags: [['d', other], ['h', TEAM], ['title', 'Plain']] })
    const renamed = event({ kind: 1851, tags: [['a', `30851:${ME}:${other}`], ['O', other], ['set', 'title', 'Renamed', plain.id], ['h', TEAM]] })
    const relay = relayOver([plain, renamed, ...asIssue])
    const lines = await readHistory(relay.query, { kind: 30851, pubkey: ME, d: other })
    assert.deepEqual(lines.map((l) => [l.field, l.value, l.address, l.form]), [['title', 'Renamed', `30851:${ME}:${other}`, `30851:${ME}:${other}`]])
  })
})

describe('projectEvents over a converted file', () => {
  const manifest = event({
    kind: 31990,
    pubkey: APP,
    tags: [['d', 'tracker'], ['k', '30850'], ['k', '30851']],
    content: JSON.stringify({
      name: 'Tracker',
      records: { changeKind: 1851, targetTag: 'a', fieldTag: 'field', valueTag: 'value', order: ['ts', 'created_at', 'id'], rule: 'last-write-wins-per-field' },
      projections: {
        30850: { widget: 'card', slots: { title: { tag: 'title', fold: 'title' } } },
        30851: { widget: 'row', slots: { title: { tag: 'title', fold: 'title' }, status: { fold: 'status', map: 'statuses', default: 'todo' }, meta: [{ label: 'Assignee', fold: 'assignee', as: 'pubkey' }] } },
      },
      vocabularies: { statuses: [{ value: 'todo', label: 'Todo', colour: 'muted' }, { value: 'done', label: 'Done', colour: 'green' }] },
      actions: [],
    }),
  })
  const resolvedOver = (events) => resolveManifest({ kind: 30851, pubkey: ME, identifier: X, relays: [] }, relayOver([manifest, ...events]).query)

  test('the converted To-do is one issue, titled by the convert written on its old address', async () => {
    const events = [project, ...asIssue]
    const resolved = await resolvedOver(events)
    const objects = projectEvents(events, () => resolved)
    const object = objects.find((o) => o.address === ISSUE)
    assert.ok(object, 'the issue is an object')
    assert.equal(object.slots.title.value, 'Show the empty state on Issues')
    assert.equal(objects.filter((o) => o.address.endsWith(X)).length, 1)
  })

  test('the converted To-do knows every form it has had, the issue first, so its To-do comments stay its conversation', async () => {
    const events = [project, ...asIssue]
    const resolved = await resolvedOver(events)
    const objects = projectEvents(events, () => resolved)
    assert.deepEqual(objects.find((o) => o.address === ISSUE).forms, [ISSUE, TODO])
    assert.equal(objects.find((o) => o.address === PROJECT).forms, undefined)
  })

  test('a To-do with the issue\'s id that no convert names is no form: the issue is drawn, with no forms', async () => {
    const issueOnly = asIssue.filter((e) => e.kind !== 1851 && e.kind !== 30852)
    const stray = event({ kind: 30852, pubkey: ME, created_at: 1, tags: [['d', X], ['h', TEAM], ['k', 'osnova.highlight'], ['word', 'todo']] })
    const events = [project, stray, ...issueOnly]
    const resolved = await resolvedOver(events)
    const objects = projectEvents(events, () => resolved)
    const issue = objects.find((o) => o.address === ISSUE)
    assert.ok(issue, 'the issue is still an object')
    assert.equal(issue.forms, undefined)
  })

  test('read again with the To-do it came from, a remembered issue knows its forms', async () => {
    const issueAlone = asIssue.filter((e) => e.kind !== 30852)
    const resolved = await resolvedOver([project, ...asIssue])
    projectEvents([project, ...issueAlone], () => resolved, { remember: true })
    const again = projectEvents([project, ...asIssue], () => resolved, { remember: true })
    assert.deepEqual(again.find((o) => o.address === ISSUE).forms, [ISSUE, TODO])
  })

  test('turned back, it is no issue', async () => {
    const events = [project, ...turnedBack]
    const resolved = await resolvedOver(events)
    assert.deepEqual(projectEvents(events, () => resolved).map((o) => o.address), [PROJECT])
  })
})

describe('a link to a converted file opens what it is now, with every comment (ATO-4)', () => {
  // Peek's shape: one app claims issues and highlights, so a link to either form has a manifest.
  const manifest = event({
    kind: 31990,
    pubkey: APP,
    tags: [['d', 'tracker'], ['k', '30851'], ['k', '30852']],
    content: JSON.stringify({
      name: 'Tracker',
      records: { changeKind: 1851, targetTag: 'a', fieldTag: 'field', valueTag: 'value', order: ['ts', 'created_at', 'id'], rule: 'last-write-wins-per-field' },
      projections: {
        30851: { widget: 'row', noun: 'Issue', slots: { title: { tag: 'title', fold: 'title' } } },
        30852: { widget: 'row', noun: 'Highlight', slots: { title: { tag: 'title', fold: 'title' } } },
      },
      actions: [],
    }),
  })
  const naddrOf = (address) => {
    const [kind, pubkey, identifier] = address.split(':')
    return encodeNaddr({ kind: Number(kind), pubkey, identifier, relays: [] })
  }
  const onIssue = event({ kind: 1111, content: 'Started on it.', tags: [['A', ISSUE], ['K', '30851'], ['P', ME], ['O', X], ['a', ISSUE], ['k', '30851'], ['o', X], ['h', TEAM]] })
  const open = (address, events) => interop.resolveForeignObject(naddrOf(address), relayOver([manifest, ...events]).query, async () => new Map())

  test("the To-do's old link opens the issue, with the comment made on the To-do under it", async () => {
    const object = await open(TODO, [project, ...asIssue, comment])
    assert.equal(object?.address, ISSUE)
    assert.deepEqual(object.comments.map((c) => c.body), ['Do this before the release.'])
    // Its forms, current first: an app that keeps a comment by its address keeps the To-do's (Peek, Leaf).
    assert.deepEqual(object.forms, [ISSUE, TODO])
  })

  test("the issue's own link reads the To-do's comment too", async () => {
    const object = await open(ISSUE, [project, ...asIssue, comment, onIssue])
    assert.equal(object?.address, ISSUE)
    assert.deepEqual(object.comments.map((c) => c.body), ['Do this before the release.', 'Started on it.'])
  })

  test('turned back, the same link opens the To-do with what was said on the issue', async () => {
    const object = await open(ISSUE, [project, ...turnedBack, comment, onIssue])
    assert.equal(object?.address, TODO)
    assert.deepEqual(object.forms, [TODO, ISSUE])
    assert.deepEqual(object.comments.map((c) => c.body), ['Do this before the release.', 'Started on it.'])
  })

  test("a card for the To-do's old link, read beside another file's, names the issue", async () => {
    const other = event({ kind: 30851, tags: [['d', P], ['h', TEAM], ['title', 'Another issue']] })
    const cards = await interop.resolveForeignObjects([naddrOf(TODO), naddrOf(`30851:${ME}:${P}`)], relayOver([manifest, ...asIssue, comment, other]).query, async () => new Map())
    assert.equal(cards[naddrOf(TODO)]?.address, ISSUE)
    assert.deepEqual(cards[naddrOf(TODO)]?.forms, [ISSUE, TODO])
    assert.equal(cards[naddrOf(TODO)]?.slots.title?.value, 'Show the empty state on Issues')
    assert.equal(cards[naddrOf(`30851:${ME}:${P}`)]?.address, `30851:${ME}:${P}`)
  })

  test('many issues made from To-dos are read in as many requests as two, each as its own link reads it (PEE-109)', async () => {
    const files = [...asIssue, comment]
    /** The same converted To-do under another id, every event its own. */
    const another = (i) => {
      const n = String(i).padStart(4, '0')
      const ids = files.reduce((json, e, k) => json.replaceAll(e.id, `${n}${k}`.padStart(64, 'e')), JSON.stringify(files))
      return JSON.parse(ids.replaceAll(X, `0d92165a-0d5e-4b8c-9a51-3c2f6f0e${n}`).replaceAll('Do this before', `${n}: do this before`))
    }
    const read = async (count) => {
      const copies = Array.from({ length: count }, (_, i) => another(i))
      const links = copies.map(([root]) => naddrOf(`30852:${ME}:${root.tags[0][1]}`))
      const { query } = relayOver([manifest, project, ...copies.flat()])
      let requests = 0
      const found = await interop.resolveForeignObjects(links, async (filters) => (requests++, query(filters)), async () => ({}))
      for (const [i, link] of links.entries()) {
        assert.deepEqual(found[link], await interop.resolveForeignObject(link, query, async () => ({})))
        assert.deepEqual(found[link].comments.map((c) => c.body), [`${String(i).padStart(4, '0')}: do this before the release.`])
      }
      return requests
    }
    assert.equal(await read(12), await read(2))
  })

  test("a row for the To-do's old link, read without its text, asks no text for any form, so the copy on the device can answer it (SPD-15)", async () => {
    // The copy never answers a read asking for text: one such ask held a comment under a To-do 13 s behind the rest of Peek's Desk.
    const relay = relayOver([manifest, project, ...asIssue, comment])
    const rows = await interop.resolveForeignObjects([naddrOf(TODO)], relay.query, async () => new Map(), undefined, { withoutText: true })
    assert.equal(rows[naddrOf(TODO)]?.address, ISSUE)
    assert.deepEqual(rows[naddrOf(TODO)]?.comments.map((c) => c.body), ['Do this before the release.'])
    assert.deepEqual(relay.asked.filter((f) => f.text), [])
  })

  test('opened alone without its text, a file asks no text and reads its text as unread, as in a set', async () => {
    const relay = relayOver([manifest, project, ...asIssue, comment])
    const object = await interop.resolveForeignObject(naddrOf(TODO), relay.query, async () => new Map(), 0, undefined, { withoutText: true })
    assert.equal(object?.address, ISSUE)
    assert.equal(object.prevs.description, '')
    assert.deepEqual(relay.asked.filter((f) => f.text), [])
  })

  test('a form no convert ever named is ignored: the To-do opens as itself, with only its own conversation', async () => {
    const orphan = event({ kind: 30851, tags: [['d', X], ['h', TEAM]] })
    const onOrphan = event({ kind: 1111, content: 'On a form nobody chose.', tags: [['A', ISSUE], ['K', '30851'], ['P', ME], ['O', X], ['a', ISSUE], ['k', '30851'], ['o', X], ['h', TEAM]] })
    const object = await open(TODO, [project, todo, about, comment, orphan, onOrphan])
    assert.equal(object?.address, TODO)
    assert.deepEqual(object.comments.map((c) => c.body), ['Do this before the release.'])
  })

  test('a file first written as an issue and made a To-do by someone else says who wrote it first', async () => {
    const Y = '5e0c2b7a-1f3d-4c8e-9a6b-2d4f6a8c0e1f'
    const first = event({ kind: 30851, tags: [['d', Y], ['h', TEAM], ['title', 'Started as an issue']] })
    const theirs = event({ kind: 30852, pubkey: KAT, tags: [['d', Y], ['k', 'osnova.highlight'], ['h', TEAM]] })
    const made = event({ kind: 1851, pubkey: KAT, tags: [['a', `30851:${ME}:${Y}`], ['O', Y], ['K', 'osnova.issue'], ['set', 'form', `30852:${KAT}:${Y}`, first.id], ['set', 'word', 'todo', first.id], ['h', TEAM]] })
    const object = await open(`30851:${ME}:${Y}`, [first, theirs, made])
    assert.equal(object?.address, `30852:${KAT}:${Y}`)
    assert.equal(object.meta.find((m) => m.label === 'Written by')?.value, ME)
  })

  test('a file that never converted opens as before, in one read of its id', async () => {
    const relay = relayOver([manifest, project, todo, about, comment])
    const object = await interop.resolveForeignObject(naddrOf(TODO), relay.query, async () => new Map())
    assert.equal(object?.address, TODO)
    assert.equal(object.forms, undefined)
    assert.deepEqual(object.comments.map((c) => c.body), ['Do this before the release.'])
    assert.equal(relay.asked.filter((f) => f['#d']?.includes(X)).length, 1)
  })
})
