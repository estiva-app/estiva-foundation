/**
 * The forms of an action this library reads (SPEC §7.3), asked the way an app asks: which actions a file offers, and
 * what event pressing one writes. Every form a manifest declares today sits beside the ones that are none.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { SignedEvent } from '@estiva-app/protocol'
import { buildActionEvent, buildActionEvents, resolveForeignObject, type ManifestAction } from '../dist/index.js'
import { withAppList } from './appList.ts'

const OWNER = 'a'.repeat(64)
const APP = 'b'.repeat(64)
const PERSON = 'c'.repeat(64)
const RELAY = 'f'.repeat(64)
const TEAM = '22222222-2222-4222-8222-222222222222'
const D = '11111111-1111-4111-8111-111111111111'
const NEW = '33333333-3333-4333-8333-333333333333'
const ISSUE = 30851
const PROJECT = 30850

const RECORDS = { changeKind: 1851, targetTag: 'a', fieldTag: 'field', valueTag: 'value', order: ['ts', 'created_at', 'id'] }
const VOCABULARIES = {
  statuses: [
    { value: 'todo', label: 'To do', colour: 'neutral', stage: 'open' },
    { value: 'done', label: 'Done', colour: 'green', stage: 'done' },
  ],
  people: [{ value: PERSON, label: 'Person', colour: 'neutral' }],
}

const TEXT = { type: 'string' }
const form = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required })

type Declared = { emits: unknown; input?: unknown; [key: string]: unknown }
type Content = { records?: unknown; vocabularies?: unknown }

let seq = 0
const event = (partial: Partial<SignedEvent>): SignedEvent => ({
  id: String(++seq).padStart(64, '0'), sig: '', pubkey: OWNER, created_at: 1_760_000_000 + seq, kind: 1, tags: [], content: '', ...partial,
})
const relay = (given: SignedEvent[], events = withAppList(given)) => async (filters: Record<string, unknown>[]) =>
  events.filter((e) =>
    filters.some((f) => {
      if (Array.isArray(f.kinds) && !f.kinds.includes(e.kind)) return false
      if (Array.isArray(f.authors) && !f.authors.includes(e.pubkey)) return false
      return Object.entries(f).every(([key, want]) => !key.startsWith('#') || e.tags.some((t) => t[0] === key.slice(1) && (want as string[]).includes(t[1]!)))
    }),
  )

const contentOf = (kind: number, actions: unknown[], over: Content = {}) => ({
  name: 'Board',
  records: RECORDS,
  vocabularies: VOCABULARIES,
  projections: { [PROJECT]: { widget: 'card', slots: { title: { tag: 'title' } } }, [ISSUE]: { widget: 'card', slots: { title: { tag: 'title' } } } },
  actions,
  ...over,
  kindUnderTest: kind,
})

/** Kinds that are none of the table's, from each of the ranges NIP-01 gives kinds. */
const TABLE = [5, 1111, 1851, 30840, 30842, 30850, 30851]
const OTHER_KINDS = [...Array(10).keys(), ...Array.from({ length: 45 }, (_, i) => i * 1000 + 850), ...Array.from({ length: 30 }, (_, i) => 9000 + i), ...Array.from({ length: 12 }, (_, i) => 30842 + i)].filter((kind) => !TABLE.includes(kind))

/** A normal action beside the one under test: a file that offers nothing at all would prove nothing. */
const CONTROL = { id: 'control', label: 'Rename', emits: { kind: 1851, field: 'title' }, input: TEXT }
const TEAM_CONTROL = { id: 'control', label: 'New issue', emits: { kind: ISSUE }, input: form({ title: TEXT }, ['title']) }

const controlFor = (kind: number) => ({ ...(kind === 39000 ? TEAM_CONTROL : CONTROL), appliesTo: String(kind) })
const underTest = (declared: Declared, kind: number) => ({ id: 'one', label: 'Test action', appliesTo: String(kind), ...declared })

/** The ids a file of `kind` offers when its app declares the control and `declared`. */
async function offered(declared: unknown, kind: number, over: Content = {}): Promise<string[]> {
  const author = kind === 39000 ? RELAY : OWNER
  const manifest = event({
    kind: 31990, pubkey: APP, tags: [['d', 'board'], ['k', String(PROJECT)], ['k', String(ISSUE)]],
    content: JSON.stringify(contentOf(kind, [declared, controlFor(kind)], over)),
  })
  const file = kind === 39000 ? event({ kind, pubkey: author, tags: [['d', TEAM], ['name', 'Orchard']] }) : event({ kind, tags: [['d', D], ['title', 'A file'], ['h', TEAM]] })
  const found = await resolveForeignObject(`${kind}:${author}:${kind === 39000 ? TEAM : D}`, relay([manifest, file]))
  return found!.actions.map((a) => a.id).filter((id) => id === 'one' || id === 'control')
}

/** What pressing it writes: the events, or the sentence it is refused with. */
const pressed = (declared: unknown, kind: number, value: string | Record<string, string>, over: Content = {}) =>
  buildActionEvents({
    manifest: contentOf(kind, [declared], over) as unknown as { actions: ManifestAction[] },
    kind, address: `${kind}:${kind === 39000 ? RELAY : OWNER}:${kind === 39000 ? TEAM : D}`, objectAuthor: OWNER, folder: TEAM,
    actionId: 'one', value, newId: NEW, folderHasState: false, pubkey: OWNER, createdAtMs: 1_760_000_000_000,
  })

async function isAnAction(declared: Declared, kind: number, value: string | Record<string, string>, writes: number) {
  const action = underTest(declared, kind)
  assert.deepEqual((await offered(action, kind)).sort(), ['control', 'one'])
  const built = pressed(action, kind, value)
  assert.ok(Array.isArray(built), String(built))
  assert.equal(built[0]!.kind, writes)
  return built[0]!
}

async function isNoAction(declared: Declared, kind: number, value: string | Record<string, string>, over: Content = {}, others = ['control']) {
  const action = underTest(declared, kind)
  assert.deepEqual(await offered(action, kind, over), others, `offered ${JSON.stringify(declared)}`)
  const built = pressed(action, kind, value, over)
  assert.equal(typeof built, 'string', `built ${JSON.stringify(built)}`)
}

describe('the forms an action takes', () => {
  it('a change to a file, a comment, and a new file are offered and written', async () => {
    const change = await isAnAction({ emits: { kind: 1851, field: 'status' }, input: { type: 'string', enum: 'statuses' } }, ISSUE, 'done', 1851)
    assert.deepEqual(change.tags.filter((t) => ['field', 'value', 'stage'].includes(t[0]!)), [['field', 'status'], ['value', 'done'], ['stage', 'status', 'done']])
    await isAnAction({ emits: { kind: 1851, field: 'assignee' }, input: { type: 'pubkey' } }, ISSUE, PERSON, 1851)
    await isAnAction({ emits: { kind: 1851, field: 'acme.salary-band' }, input: TEXT }, ISSUE, 'B', 1851)
    await isAnAction({ emits: { kind: 1111, scope: 'address' }, input: TEXT }, ISSUE, 'Agreed.', 1111)
    const made = await isAnAction({ emits: { kind: ISSUE, setTag: 'a', toAddressOf: 'self' }, input: form({ title: TEXT, description: { type: 'string', target: 'content' }, 'acme.band': TEXT }) }, PROJECT, { title: 'New', 'acme.band': 'B' }, ISSUE)
    assert.deepEqual(made.tags, [['d', NEW], ['title', 'New'], ['acme.band', 'B'], ['a', `${PROJECT}:${OWNER}:${D}`], ['h', TEAM]])
  })

  it('a new project in a team is offered and written, listed in it', async () => {
    const action = underTest({ emits: { kind: PROJECT, placement: 'buzz-channel', listed: true }, input: form({ name: TEXT, key: TEXT, summary: TEXT }, ['name']) }, 39000)
    assert.deepEqual((await offered(action, 39000)).sort(), ['control', 'one'])
    const built = pressed(action, 39000, { name: 'Launch', key: 'LAU' })
    assert.ok(Array.isArray(built), String(built))
    assert.deepEqual(built[0]!.tags, [['d', NEW], ['name', 'Launch'], ['key', 'LAU'], ['buzz-channel', TEAM]])
  })

  it('a kind that is not a change, a comment or a file is no action, as a button and as a form', async () => {
    for (const kind of OTHER_KINDS) {
      await isNoAction({ emits: { kind }, input: TEXT }, ISSUE, 'x')
      await isNoAction({ emits: { kind, field: 'status' }, input: TEXT }, ISSUE, 'x')
      await isNoAction({ emits: { kind, scope: 'address' }, input: TEXT }, ISSUE, 'x')
      await isNoAction({ emits: { kind }, input: form({ title: TEXT }) }, ISSUE, { title: 'x' })
    }
  })

  it('a file’s field kept by the protocol is no app’s to change', async () => {
    for (const field of [`member:${PERSON}`, `follow:${PERSON}`, `lists:${D}`, `status:${D}`, `order:${D}`, `milestones:${D}`, 'form']) {
      await isNoAction({ emits: { kind: 1851, field }, input: TEXT }, ISSUE, 'true')
    }
  })

  it('a change is a file’s: none on a team', async () => {
    await isNoAction({ emits: { kind: 1851, field: 'archived' }, input: TEXT }, 39000, 'true')
  })

  it('a change is written in the protocol’s own tags', async () => {
    const change = { emits: { kind: 1851, field: 'true' }, input: TEXT }
    for (const over of [{ fieldTag: 'value', valueTag: 'field' }, { targetTag: 'target' }, { fieldTag: 'f' }, { valueTag: 'v' }, { changeKind: 1234 }]) {
      // The control is a change too, so an app whose changes are written otherwise offers neither.
      await isNoAction(change, ISSUE, 'x', { records: { ...RECORDS, ...over } }, [])
      // Nor a delete, which is kept as a change.
      await isNoAction({ emits: { kind: 5 } }, ISSUE, '', { records: { ...RECORDS, ...over } }, [])
    }
  })

  it('a delete is a file’s, kept as its `deleted` change', async () => {
    const remove = underTest({ emits: { kind: 5 } }, ISSUE)
    assert.ok((await offered(remove, ISSUE)).includes('one'))
    const built = buildActionEvents({
      manifest: contentOf(ISSUE, [remove]) as unknown as { actions: ManifestAction[] },
      kind: ISSUE, address: `${ISSUE}:${OWNER}:${D}`, objectAuthor: OWNER, folder: TEAM, actionId: 'one', value: '', prev: '9'.repeat(64), pubkey: OWNER, createdAtMs: 1_760_000_000_000,
    })
    assert.ok(Array.isArray(built), String(built))
    assert.deepEqual(built.map((e) => [e.kind, e.tags.find((t) => t[0] === 'field')?.[1]]), [[1851, 'deleted']])
    assert.equal(typeof pressed(underTest({ emits: { kind: 5 } }, 30078), 30078, ''), 'string')
    await isNoAction({ emits: { kind: 5 } }, 39000, '')
  })

  it('a new file’s property is a name of its own, never a tag with a meaning', async () => {
    for (const name of ['p', 'h', 'd', 'a', 'K', 'set', 'field', 'value', 'prev', 'stage', 'expiration', 'writers', 'private', 'buzz-channel', 'content-format', 'auth', 'delegate', `member:${PERSON}`, '-', ' title']) {
      await isNoAction({ emits: { kind: ISSUE }, input: form({ title: TEXT, [name]: TEXT }) }, PROJECT, { title: 'x', [name]: 'y' })
    }
    // One written as the file's text has a name of its own.
    const written = await isAnAction({ emits: { kind: ISSUE }, input: form({ title: TEXT, message: { type: 'string', target: 'content' } }) }, PROJECT, { title: 'x', message: 'y' }, ISSUE)
    assert.deepEqual([written.content, written.tags.map((t) => t[0])], ['y', ['d', 'title', 'h']])
    await isNoAction({ emits: { kind: ISSUE, setTag: 'p', toAddressOf: 'self' }, input: form({ title: TEXT }) }, PROJECT, { title: 'x' })
    // A named type's first record is written another way (§6.1), so no form makes one.
    await isNoAction({ emits: { kind: 30852 }, input: form({ title: TEXT }) }, PROJECT, { title: 'x' })
  })

  it('a newer app whose form is no action leaves the older app’s "New issue" on the team', async () => {
    const app = (pubkey: string, name: string, properties: Record<string, unknown>) => event({
      kind: 31990, pubkey, tags: [['d', name], ['k', String(ISSUE)]],
      content: JSON.stringify({ ...contentOf(39000, [{ ...TEAM_CONTROL, appliesTo: '39000', input: form(properties, ['title']) }]), name }),
    })
    const team = event({ kind: 39000, pubkey: RELAY, tags: [['d', TEAM], ['name', 'Orchard']] })
    const offeredBy = async (events: SignedEvent[]) =>
      (await resolveForeignObject(`39000:${RELAY}:${TEAM}`, relay([...events, team])))!.actions.filter((a) => a.id === 'control').map((a) => a.declaredBy?.appName)
    const older = app(APP, 'Older', { title: TEXT })
    assert.deepEqual(await offeredBy([older, app(OWNER, 'Newer', { title: TEXT, expiration: TEXT })]), ['Older'])
    // One whose form is an action does take its place.
    assert.deepEqual(await offeredBy([older, app(OWNER, 'Newer', { title: TEXT })]), ['Newer'])
  })

  it('a person is picked from the people, not from options', async () => {
    const person = { type: 'pubkey', enum: 'people' }
    await isNoAction({ emits: { kind: 1851, field: 'assignee' }, input: person }, ISSUE, PERSON)
    await isNoAction({ emits: { kind: ISSUE }, input: form({ title: TEXT, assignee: person }) }, PROJECT, { title: 'x', assignee: PERSON })
  })

  it('a comment is typed, not picked from options', async () => {
    await isNoAction({ id: 'one', emits: { kind: 1111, scope: 'address' }, input: { type: 'string', enum: 'statuses' } }, ISSUE, 'done')
  })

  it('a conversation started in a team is one typed message, whoever declares it', () => {
    const start = (emits: object, properties: object) => pressed(underTest({ emits, input: form(properties as Record<string, unknown>) }, 39000), 39000, { message: 'Hello' })
    const typed = { message: { type: 'string', target: 'content' } }
    const built = start({ kind: 9, toAddressOf: 'self' }, typed)
    assert.ok(Array.isArray(built), String(built))
    assert.deepEqual([built[0]!.kind, built[0]!.content, built[0]!.tags], [9, 'Hello', [['h', TEAM]]])
    assert.equal(typeof start({ kind: 9, toAddressOf: 'self', placement: 'buzz-channel' }, typed), 'string')
    assert.equal(typeof start({ kind: 9, setTag: 'e', toAddressOf: 'self' }, typed), 'string')
    assert.equal(typeof start({ kind: 9 }, { message: { type: 'string', target: 'content', enum: 'statuses' } }), 'string')
    assert.equal(typeof start({ kind: 9 }, { ...typed, p: TEXT }), 'string')
  })

  it('an action that cannot be read is left out, and the ones beside it stay', async () => {
    const at = { id: 'one', label: 'Test action', appliesTo: String(ISSUE) }
    const odd: unknown[] = [
      null, 'comment', [], at, { ...at, emits: null }, { ...at, emits: { kind: '1851', field: 'status' }, input: TEXT },
      { ...at, emits: { kind: 1851, field: ['status'] }, input: TEXT }, { ...at, emits: { kind: 1851, field: 'status' }, input: 'string' },
      { ...at, emits: { kind: 1851, field: 'status' }, input: { type: 'string', enum: 'constructor' } },
      { ...at, emits: { kind: ISSUE }, input: { type: 'object', properties: { title: null } } },
      { ...at, emits: { kind: ISSUE }, input: { type: 'object', properties: ['title'] } },
      { ...at, emits: { kind: ISSUE }, input: { type: 'object', properties: { title: TEXT }, required: 'title' } },
      { ...at, emits: { kind: ISSUE }, input: { type: 'object', properties: { title: TEXT }, required: ['toString'] } },
      { ...at, description: { text: 'x' }, emits: { kind: 1851, field: 'status' }, input: TEXT },
      { ...at, label: { text: 'x' }, emits: { kind: 1851, field: 'status' }, input: TEXT },
    ]
    for (const one of odd) assert.deepEqual(await offered(one, ISSUE), ['control'], JSON.stringify(one))
    // A list of options that is no list of names: the control names none, so it stays.
    for (const [vocabularies, name] of [[[], 'map'], [[], 'length'], ['picks', 'at'], [[[{ value: 'x', label: {} }]], '0'], [null, 'statuses']]) {
      const pick = { type: 'string', enum: name }
      await isNoAction({ emits: { kind: 1851, field: 'status' }, input: pick }, ISSUE, 'x', { vocabularies })
      await isNoAction({ emits: { kind: PROJECT }, input: form({ name: TEXT, look: pick }) }, 39000, { name: 'x', look: 'x' }, { vocabularies })
    }
    // Built from a manifest its caller read itself, each is answered with a sentence.
    for (const one of odd.slice(3)) {
      const args = { manifest: contentOf(ISSUE, [one]) as unknown as { actions: ManifestAction[] }, kind: ISSUE, address: `${ISSUE}:${OWNER}:${D}`, objectAuthor: OWNER, folder: TEAM, actionId: 'one', value: 'x', pubkey: OWNER, createdAtMs: 1_760_000_000_000 }
      assert.equal(typeof buildActionEvent(args), 'string', JSON.stringify(one))
      assert.equal(typeof buildActionEvents(args), 'string', JSON.stringify(one))
    }
    // On a team, where every app's creations are offered together.
    for (const one of odd) assert.deepEqual(await offered(one && typeof one === 'object' && !Array.isArray(one) ? { ...one, appliesTo: '39000' } : one, 39000), ['control'], JSON.stringify(one))
  })
})
