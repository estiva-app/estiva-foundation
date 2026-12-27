/**
 * What can be done to a file of an app's own type comes from that type's own app, picked by the type's name (SPEC
 * §7.3, ANE-1). Asked the way an app asks: which controls a card has, what pressing one writes, what it can only show.
 * The app is made up: it opens two types, customers and deals.
 *
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/an-app-names-the-types-it-opens-in-its-own-listing.md
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { SignedEvent } from '@estiva-app/protocol'
// Read off the module, so on a version without one of these the tests still say what that version does.
import * as interop from '../dist/index.js'
import { withAppList } from './appList.ts'
import { withListRead } from './list-read.mjs'

const { buildActionEvent, createProjectionCache, resolveActingManifest, resolveForeignObject, resolveForeignObjects } = interop

const AUTHOR = 'a'.repeat(64)
const CRM = 'b'.repeat(64)
const PERSON = 'c'.repeat(64)
const OTHER_APP = 'e'.repeat(64)
const TEAM = '22222222-2222-4222-8222-222222222222'
const FILE = '11111111-1111-4111-8111-111111111111'
const DEAL = '44444444-4444-4444-8444-444444444444'
const SIGNAL = '55555555-5555-4555-8555-555555555555'
const NEW = '33333333-3333-4333-8333-333333333333'

let seq = 0
const event = (partial: Partial<SignedEvent>): SignedEvent => ({
  id: String(++seq).padStart(64, '0'), sig: '', pubkey: AUTHOR, created_at: 1_766_000_000 + seq, kind: 1, tags: [], content: '', ...partial,
})
const relay = (given: SignedEvent[], events = withAppList(given)) => withListRead(async (filters: Record<string, unknown>[]) =>
  events.filter((e) =>
    filters.some((f) => {
      if (Array.isArray(f.kinds) && !f.kinds.includes(e.kind)) return false
      if (Array.isArray(f.authors) && !f.authors.includes(e.pubkey)) return false
      return Object.entries(f).every(([key, want]) => !key.startsWith('#') || e.tags.some((t) => t[0] === key.slice(1) && (want as string[]).includes(t[1]!)))
    }),
  ), events)

const change = (id: string, label: string, appliesTo: string | string[], field: string, input: unknown) => ({
  id, label, appliesTo, effect: 'writes', emits: { kind: 1851, field }, input,
  description: `Set the ${field} of a file this app opens, for anybody who works with it.`,
})
const STAGE = change('set-stage', 'Stage', 'acme.customer', 'stage', { type: 'string', enum: 'stages' })
const OWNER = change('set-owner', 'Owner', 'acme.customer', 'owner', { type: 'pubkey' })
const PHASE = change('set-phase', 'Phase', 'acme.deal', 'phase', { type: 'string' })

const projection = (noun: string) => ({
  widget: 'card', noun, slots: { title: { fold: 'title' }, status: { fold: 'stage', map: 'stages' }, meta: [{ label: 'Owner', fold: 'owner', as: 'pubkey' }] },
})
const crmContent = (actions: unknown[]) => ({
  name: 'CRM',
  records: { changeKind: 1851, targetTag: 'a', fieldTag: 'field', valueTag: 'value', order: ['ts', 'created_at', 'id'] },
  projections: { 'acme.customer': projection('customer'), 'acme.deal': projection('deal') },
  vocabularies: { stages: [{ value: 'lead', label: 'Lead', colour: 'blue', stage: 'open' }, { value: 'won', label: 'Won', colour: 'green', stage: 'done' }] },
  actions,
})
const crm = (actions: unknown[]) =>
  event({ kind: 31990, pubkey: CRM, tags: [['d', 'crm'], ['k', 'acme.customer'], ['k', 'acme.deal']], content: JSON.stringify(crmContent(actions)) })

const file = (type: string, d: string, first: string[][] = []) =>
  event({ kind: 30852, tags: [['d', d], ['k', type], ['h', TEAM], ['set', 'title', 'Northwind'], ...first] })
const addressOf = (d: string) => `30852:${AUTHOR}:${d}`

const world = (actions: unknown[], first: string[][] = [], more: SignedEvent[] = []) =>
  relay([crm(actions), file('acme.customer', FILE, first), file('acme.deal', DEAL), file('osnova.highlight', SIGNAL, [['set', 'word', 'decision']]), ...more])
const open = async (query: ReturnType<typeof relay>, d: string) => (await resolveForeignObject(addressOf(d), query, async () => ({})))!
const idsOf = (object: { actions: { id: string }[] }) => object.actions.map((action) => action.id)

/** Presses an action the way an app does: finds the app by the file's address and type, then builds with the same type. */
async function press(query: ReturnType<typeof relay>, d: string, type: string | undefined, actionId: string, value: string | Record<string, string>) {
  const pointer = { kind: 30852, pubkey: AUTHOR, identifier: d, relays: [] }
  const acting = await resolveActingManifest(pointer, undefined, query, createProjectionCache(), type)
  assert.ok(acting)
  return buildActionEvent({
    manifest: acting.manifest, kind: 30852, address: addressOf(d), type, objectAuthor: AUTHOR, folder: TEAM, actionId, value, newId: NEW, pubkey: PERSON, createdAtMs: 1_766_000_000_000,
  })
}

describe('what a type’s own app offers on its files', () => {
  it('a customer offers its stages and its owner, and each writes the change', async () => {
    const query = world([STAGE, OWNER, PHASE])
    const customer = await open(query, FILE)
    assert.deepEqual(customer.actions.map(({ id, control, options }) => [id, control, options?.map((o) => o.label)]), [
      ['set-stage', 'select', ['Lead', 'Won']],
      ['set-owner', 'pubkey', undefined],
      ['comment', 'text', undefined],
    ])
    const staged = await press(query, FILE, 'acme.customer', 'set-stage', 'won')
    assert.ok(typeof staged !== 'string', String(staged))
    assert.equal(staged.kind, 1851)
    for (const tag of [['a', addressOf(FILE)], ['K', 'acme.customer'], ['field', 'stage'], ['value', 'won'], ['h', TEAM], ['stage', 'stage', 'done']]) {
      assert.ok(staged.tags.some((t) => t.join() === tag.join()), `${tag} in ${JSON.stringify(staged.tags)}`)
    }
    const owned = await press(query, FILE, 'acme.customer', 'set-owner', PERSON)
    assert.ok(typeof owned !== 'string', String(owned))
    assert.deepEqual([owned.tags.find((t) => t[0] === 'value')?.[1], owned.tags.find((t) => t[0] === 'p')?.[1]], [PERSON, PERSON])
  })

  it('a deal offers only a deal’s, and a customer’s action is refused on it', async () => {
    const query = world([STAGE, OWNER, PHASE])
    assert.deepEqual(idsOf(await open(query, DEAL)), ['set-phase', 'comment'])
    assert.equal(typeof (await press(query, DEAL, 'acme.deal', 'set-stage', 'won')), 'string')
  })

  it('a signal offers its own three and none of the app’s, whether read alone or with a customer', async () => {
    const query = world([STAGE, OWNER, PHASE])
    const own = ['comment', 'set-highlight-status', 'set-decider']
    assert.deepEqual(idsOf(await open(query, SIGNAL)), own)
    const together = await resolveForeignObjects([addressOf(SIGNAL), addressOf(FILE)], query, async () => ({}))
    assert.deepEqual(idsOf(together[addressOf(SIGNAL)]!), own)
    assert.deepEqual(idsOf(together[addressOf(FILE)]!), ['set-stage', 'set-owner', 'comment'])
    const accepted = await press(query, SIGNAL, 'osnova.highlight', 'set-highlight-status', 'accepted')
    assert.ok(typeof accepted !== 'string', String(accepted))
    assert.equal(accepted.kind, 1851)
    for (const tag of [['K', 'osnova.highlight'], ['field', 'status'], ['value', 'accepted']]) assert.ok(accepted.tags.some((t) => t.join() === tag.join()), String(tag))
  })

  it('an action naming the kind every type shares, or another spelling of the type, is offered on no file', async () => {
    for (const name of ['30852', 'Acme.Customer', 'acme.customer ', 'acme', 'osnova.issue']) {
      const query = world([{ ...STAGE, appliesTo: name }, OWNER])
      assert.deepEqual(idsOf(await open(query, FILE)), ['set-owner', 'comment'], name)
      assert.deepEqual(idsOf(await open(query, SIGNAL)), ['comment', 'set-highlight-status', 'set-decider'], name)
      assert.equal(typeof (await press(query, FILE, 'acme.customer', 'set-stage', 'won')), 'string', name)
    }
  })

  it('of two actions with one id only the first is offered, so no control writes another one’s change', async () => {
    const remove = { ...change('x', 'Delete', 'acme.customer', 'deleted', { type: 'string' }), effect: 'destructive', emits: { kind: 5 } }
    const query = world([remove, { ...STAGE, id: 'x' }, { ...PHASE, id: 'x' }])
    assert.deepEqual((await open(query, FILE)).actions.map((a) => a.label), ['Delete', 'Comment'])
    assert.deepEqual(idsOf(await open(query, DEAL)), ['comment'])
    assert.equal(typeof (await press(query, DEAL, 'acme.deal', 'x', 'signed')), 'string')
  })

  it('a caller that does not know the type can comment, and change nothing', async () => {
    const query = world([STAGE])
    const said = await press(query, SIGNAL, undefined, 'comment', 'Agreed')
    assert.ok(typeof said !== 'string', String(said))
    assert.deepEqual([said.kind, said.content], [1111, 'Agreed'])
    assert.equal(typeof (await press(query, SIGNAL, undefined, 'set-highlight-status', 'accepted')), 'string')
    const built = buildActionEvent({
      manifest: crmContent([STAGE]) as never, kind: 30852, address: addressOf(FILE), objectAuthor: AUTHOR, folder: TEAM, actionId: 'set-stage', value: 'won', pubkey: PERSON, createdAtMs: 1,
    })
    assert.equal(typeof built, 'string')
    // A new file too: nothing says the one under it is a customer.
    const task = { ...change('add-task', 'New task', 'acme.customer', '', undefined), emits: { kind: 30851, setTag: 'a', toAddressOf: 'self' }, input: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] } }
    const made = buildActionEvent({
      manifest: crmContent([task]) as never, kind: 30852, address: addressOf(DEAL), objectAuthor: AUTHOR, folder: TEAM, actionId: 'add-task', value: { title: 'Call them' }, newId: NEW, pubkey: PERSON, createdAtMs: 1,
    })
    assert.match(String(made), /type is not known/)
  })

  it('another app may offer a new file on a customer, by the type’s name, and never a change to it', async () => {
    const theirs = event({
      kind: 31990, pubkey: OTHER_APP, tags: [['d', 'board'], ['k', '30851']],
      content: JSON.stringify({
        name: 'Board',
        records: crmContent([]).records,
        projections: { 30851: { widget: 'card', slots: { title: { tag: 'title' } } }, 30842: { widget: 'card', slots: { title: { tag: 'title' } } } },
        actions: [
          { id: 'add-task', label: 'New task', appliesTo: 'acme.customer', emits: { kind: 30851, setTag: 'a', toAddressOf: 'self' }, input: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] } },
          change('rename', 'Rename', 'acme.customer', 'title', { type: 'string' }),
          // That id is the comment's on every file, so a new page under it would be built as a comment.
          { id: 'comment', label: 'New page', appliesTo: 'acme.customer', emits: { kind: 30842, setTag: 'a', toAddressOf: 'self' }, input: { type: 'object', properties: { title: { type: 'string' } } } },
        ],
      }),
    })
    const query = world([STAGE], [], [theirs])
    const customer = await open(query, FILE)
    assert.deepEqual(idsOf(customer), ['set-stage', 'comment', 'add-task'])
    assert.deepEqual(idsOf(await open(query, DEAL)), ['comment'])
    assert.deepEqual(idsOf(await open(query, SIGNAL)), ['comment', 'set-highlight-status', 'set-decider'])
    const pointer = { kind: 30852, pubkey: AUTHOR, identifier: FILE, relays: [] }
    const declaredBy = customer.actions[2]!.declaredBy!.address
    const acting = await resolveActingManifest(pointer, declaredBy, query, undefined, 'acme.customer')
    assert.deepEqual(acting?.manifest.actions?.map((a) => a.id), ['add-task'])
    assert.equal(await resolveActingManifest(pointer, declaredBy, query, undefined, 'acme.deal'), null)
  })

  it('a file no added app opens still takes a comment', async () => {
    const query = relay([file('acme.invoice', FILE)])
    assert.deepEqual(idsOf(await open(query, FILE)), ['comment'])
    assert.ok(typeof (await press(query, FILE, 'acme.invoice', 'comment', 'Paid?')) !== 'string')
  })
})

describe('what a file was made with', () => {
  it('reads as its stage and its owner, until a change says otherwise', async () => {
    const first = [['set', 'stage', 'lead'], ['set', 'owner', PERSON], ['stage', 'stage', 'open']]
    const made = await open(world([STAGE, OWNER], first), FILE)
    assert.deepEqual([made.slots.status?.value, made.slots.status?.stage], ['Lead', 'open'])
    assert.equal(made.meta[0]?.value, PERSON)
    assert.deepEqual(made.actions.map((a) => a.current), ['lead', PERSON, undefined])

    const moved = event({ kind: 1851, tags: [['a', addressOf(FILE)], ['O', FILE], ['K', 'acme.customer'], ['h', TEAM], ['field', 'stage'], ['value', 'won']] })
    const later = await open(world([STAGE, OWNER], first, [moved]), FILE)
    assert.deepEqual(later.actions.map((a) => a.current), ['won', PERSON, undefined])
  })

  it('never makes a file deleted, or gives it a text no one wrote as a change', async () => {
    const odd = await open(world([STAGE], [['set', 'deleted', 'true'], ['set', 'description', 'Typed in the first record']]), FILE)
    assert.equal(odd.deleted, undefined)
    assert.equal(odd.slots.title?.value, 'Northwind')
    assert.ok(!JSON.stringify(odd.slots).includes('Typed in the first record'))
  })
})

describe('a value this library does not know', () => {
  const MET = change('set-met', 'First met', 'acme.customer', 'met', { type: 'date' })
  const TIER = change('set-tier', 'Tier', 'acme.customer', 'tier', { type: 'string', enum: 'tiers' })

  it('is shown with what it holds, and has no control and no way to be written', async () => {
    const query = world([STAGE, MET, TIER], [['set', 'met', '2026-12-01']])
    const customer = await open(query, FILE)
    assert.deepEqual(idsOf(customer), ['set-stage', 'comment'])
    assert.deepEqual(customer.shownOnly, [
      { field: 'met', label: 'First met', current: '2026-12-01', reason: 'kind-of-value' },
      { field: 'tier', label: 'Tier', current: undefined, reason: 'choices' },
    ])
    for (const [id, value] of [['set-met', '2026-12-24'], ['set-tier', 'gold']] as const) {
      assert.equal(typeof (await press(query, FILE, 'acme.customer', id, value)), 'string', id)
    }
  })

  it('holds text or nothing, whatever the app calls the field', async () => {
    const odd = ['__proto__', 'constructor'].map((field) => change(`set-${field}`, 'Odd', 'acme.customer', field, { type: 'date' }))
    assert.deepEqual((await open(world(odd), FILE)).shownOnly?.map((one) => typeof one.current), ['undefined', 'undefined'])
  })

  it('is on the customer only, and a file with none of them has no such list', async () => {
    const query = world([STAGE, MET])
    assert.equal((await open(query, DEAL)).shownOnly, undefined)
    assert.equal((await open(query, SIGNAL)).shownOnly, undefined)
    assert.equal((await open(world([STAGE]), FILE)).shownOnly, undefined)
  })

  it('is left out of a new file’s form when it is optional, and the form is not offered when it is needed', async () => {
    const add = (required: string[]) => ({
      id: 'add-doc', label: 'New page', appliesTo: 'acme.customer', emits: { kind: 30842, setTag: 'a', toAddressOf: 'self' },
      input: { type: 'object', properties: { title: { type: 'string' }, due: { type: 'date' }, tier: { type: 'string', enum: 'tiers' } }, required },
    })
    const optional = world([add(['title'])])
    assert.deepEqual((await open(optional, FILE)).actions.find((a) => a.id === 'add-doc')?.fields?.map((f) => f.name), ['title'])
    assert.ok(typeof (await press(optional, FILE, 'acme.customer', 'add-doc', { title: 'Notes' })) !== 'string')
    assert.equal(typeof (await press(optional, FILE, 'acme.customer', 'add-doc', { title: 'Notes', due: 'soon' })), 'string')
    const needed = world([add(['title', 'due']), STAGE])
    assert.deepEqual(idsOf(await open(needed, FILE)), ['set-stage', 'comment'])
    assert.equal(typeof (await press(needed, FILE, 'acme.customer', 'add-doc', { title: 'Notes', due: 'soon' })), 'string')
  })
})

describe('what an app is told before it publishes', () => {
  // A version without the check of a whole manifest answers with its check of each action.
  const check = interop.manifestActionProblems ?? ((manifest: { actions: unknown[] }) => manifest.actions.flatMap((action) => interop.actionProblems(action)))
  const problemsOf = (actions: unknown[]) => check(crmContent(actions) as never)

  it('nothing, when each action names its type, or makes a new file on another app’s', () => {
    const onIssues = {
      id: 'add-customer-page', label: 'New customer page', appliesTo: '30851', effect: 'writes', emits: { kind: 30842, setTag: 'a', toAddressOf: 'self' },
      description: 'Make a page about a customer from an issue, for anybody in its team.',
      input: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] },
    }
    assert.deepEqual(problemsOf([STAGE, OWNER, PHASE, onIssues]), [])
  })

  it('each name that matches no file, each value no app can offer, and an id used twice', () => {
    const one = (action: unknown, says: RegExp) => {
      const problems = problemsOf([action])
      assert.equal(problems.length, 1, JSON.stringify(problems))
      assert.match(problems[0]!, says)
    }
    one({ ...STAGE, appliesTo: '30852' }, /"30852".*Name the type/)
    one({ ...STAGE, appliesTo: 'osnova.issue' }, /Write "30851"/)
    one({ ...STAGE, appliesTo: undefined }, /no appliesTo/)
    one({ ...STAGE, appliesTo: 'acme.custmer' }, /"acme.custmer".*does not open/)
    one({ ...STAGE, input: { type: 'date' } }, /"date"/)
    one({ ...STAGE, input: { type: 'string', enum: 'tiers' } }, /"tiers".*does not carry/)
    const twice = problemsOf([STAGE, { ...PHASE, id: 'set-stage' }])
    assert.equal(twice.length, 1, JSON.stringify(twice))
    assert.match(twice[0]!, /"set-stage" is the id of more than one action/)
  })
})
