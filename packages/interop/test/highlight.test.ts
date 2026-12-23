/*
  A highlight — `kind:30852` with `k` `osnova.highlight` — is shown by every
  app, as a conversation is, and no app claims it (SPEC §6.1, THEJ-1).

  why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/every-app-shows-a-highlight-as-it-shows-a-conversation.md

  The fixture holds no manifest claiming `30852`, as production holds none:
  the property each test comes back to is that a Journal entry still resolves —
  which is what puts a mention under it on a person's Peek Desk.
*/
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { buildActionEvent, resolveFolderContents, resolveForeignEvent, resolveForeignObject, resolveForeignObjects, resolveManifest } from '../dist/index.js'
import type { SignedEvent } from '@estiva-app/protocol'
import { withListRead } from './list-read.mjs'
import { withAppList } from './appList.ts'

const TEAM = '7b32200c-e4c0-4216-b79a-8490fc05e0bd'
const AGENT = 'a'.repeat(64)
const MIKY = 'b'.repeat(64)
const QA2 = 'c'.repeat(64)
const PROJECT_ID = '976ff684-f988-47e3-8c5d-f8a4459e6cbf'
const ENTRY_ID = '7ae17257-e8ce-47ce-a618-ef3dcd7471d1'
const OTHER_ID = '0b9a3f0e-6a1d-4b55-9c1e-2f1c4a7b8d90'
const ENTRY = `30852:${AGENT}:${ENTRY_ID}`
const INVOICE = `30852:${AGENT}:${OTHER_ID}`

let seq = 0
function event(partial: Partial<SignedEvent> & { kind: number }): SignedEvent {
  seq += 1
  return { id: String(seq).padStart(64, '0'), sig: '', pubkey: AGENT, created_at: 1_700_000_000 + seq, tags: [], content: '', ...partial }
}

/** A Decision as Osnova's agent writes it: title and word first, then about, decider and status as one change (TYPES.md). */
function decision(word = 'decision'): SignedEvent[] {
  const root = event({
    kind: 30852,
    tags: [['d', ENTRY_ID], ['k', 'osnova.highlight'], ['h', TEAM], ['set', 'title', 'Ship the Journal first'], ['set', 'word', word]],
  })
  const change = event({
    kind: 1851,
    tags: [
      ['a', ENTRY],
      ['O', ENTRY_ID],
      ['K', 'osnova.highlight'],
      ['h', TEAM],
      ['set', 'about', PROJECT_ID, root.id],
      ['set', 'status', 'accepted', root.id],
      ['set', 'decider', MIKY, root.id],
      ['o', PROJECT_ID],
      ['p', MIKY],
      ['stage', 'status', 'accepted'],
    ],
  })
  return [root, change]
}

function mention(): SignedEvent {
  return event({
    kind: 1111,
    pubkey: QA2,
    tags: [['A', ENTRY], ['K', '30852'], ['P', AGENT], ['a', ENTRY], ['k', '30852'], ['p', AGENT], ['h', TEAM], ['p', MIKY]],
    content: 'Agreed, nostr:npub… please confirm',
  })
}

/** A generic app, as Peek publishes itself: it shows every file's conversation. */
function app(aspect: string, web: string, extra: Partial<SignedEvent> = {}): SignedEvent {
  return event({
    kind: 31990,
    pubkey: 'd'.repeat(64),
    tags: [['d', `${aspect}-app`], ['web', web, 'naddr'], ['web', web, 'nevent']],
    content: JSON.stringify({ name: aspect === 'highlight' ? 'Memory' : 'Peek', aspect, projections: {} }),
    ...extra,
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
  return withListRead(async (filters: Record<string, unknown>[]) => events.filter((e) => filters.some((f) => matches(e, f as Filter))), events)
}

describe('a Journal entry resolves with no app claiming it', () => {
  it('draws its title, its word as its noun, its status and decider, and its conversation', async () => {
    const found = await resolveForeignObject(ENTRY, relay([...decision(), mention()]))
    assert.ok(found, 'a highlight must resolve with no kind:31990 claiming 30852')
    assert.equal(found.unreachable, undefined)
    assert.equal(found.slots.title?.value, 'Ship the Journal first')
    assert.equal(found.noun, 'decision')
    assert.equal(found.slots.status?.value, 'Accepted')
    assert.equal(found.slots.status?.stored, 'accepted')
    assert.equal(found.slots.about?.value, PROJECT_ID)
    assert.deepEqual(
      found.meta.map((m) => [m.label, m.value]),
      [['Decided by', MIKY], ['Written by', AGENT]],
    )
    assert.deepEqual(found.comments.map((c) => c.author), [QA2])
  })

  it('shows a renamed or re-sorted highlight by its change, not by its first record', async () => {
    const [root, change] = decision()
    const later = event({
      kind: 1851,
      tags: [['a', ENTRY], ['O', ENTRY_ID], ['K', 'osnova.highlight'], ['h', TEAM], ['set', 'title', 'Ship Leaf first', root!.id], ['set', 'word', 'update', root!.id]],
    })
    const found = await resolveForeignObject(ENTRY, relay([root!, change!, later]))
    assert.equal(found?.slots.title?.value, 'Ship Leaf first')
    assert.equal(found?.noun, 'update')
  })

  it('says who decided only of a decision, and who wrote it always', async () => {
    const update = await resolveForeignObject(ENTRY, relay(decision('update')))
    assert.deepEqual(update?.meta.map((m) => [m.label, m.value]), [['Written by', AGENT]])
  })

  it('links the file it is about by its address, when the reader can read it', async () => {
    const project = event({ kind: 30850, pubkey: MIKY, tags: [['d', PROJECT_ID], ['h', TEAM], ['title', 'The Journal']] })
    const one = await resolveForeignObject(ENTRY, relay([project, ...decision()]))
    assert.equal(one?.about, `30850:${MIKY}:${PROJECT_ID}`)
    const batch = await resolveForeignObjects([ENTRY], relay([project, ...decision()]))
    assert.equal(batch[ENTRY]?.about, `30850:${MIKY}:${PROJECT_ID}`)
    // A project this reader cannot read: no link, and the entry still draws.
    const unseen = await resolveForeignObject(ENTRY, relay(decision()))
    assert.equal(unseen?.about, undefined)
    assert.equal(unseen?.noun, 'decision')
  })

  it('reads no decider, status or about from the first record, where they are never first values', async () => {
    const forged = event({
      kind: 30852,
      tags: [
        ['d', ENTRY_ID], ['k', 'osnova.highlight'], ['h', TEAM], ['set', 'title', 'Forged'], ['set', 'word', 'decision'],
        ['set', 'status', 'accepted'], ['set', 'decider', MIKY], ['set', 'about', PROJECT_ID],
      ],
    })
    const found = await resolveForeignObject(ENTRY, relay([forged]))
    assert.equal(found?.slots.status?.stored, 'proposed')
    assert.equal(found?.slots.about, undefined)
    assert.deepEqual(found?.meta.map((m) => m.label), ['Written by'])
  })

  it('names it by its current word, and a word it does not know as a plain signal, never "highlight"', async () => {
    const update = await resolveForeignObject(ENTRY, relay(decision('update')))
    assert.equal(update?.noun, 'update')
    const own = await resolveForeignObject(ENTRY, relay(decision('kudos')))
    assert.equal(own?.noun, 'signal')
  })

  it('names a To-do "to-do", not a plain highlight, so a Desk row reads "To-do: …" (SCO-4)', async () => {
    const todo = await resolveForeignObject(ENTRY, relay(decision('todo')))
    assert.equal(todo?.noun, 'to-do')
    const batched = await resolveForeignObjects([ENTRY], relay(decision('todo')))
    assert.equal(batched[ENTRY]?.noun, 'to-do')
  })

  it('resolves in a batch, as the Desk asks for its files', async () => {
    const found = await resolveForeignObjects([ENTRY], relay([...decision(), mention()]))
    assert.equal(found[ENTRY]?.slots.title?.value, 'Ship the Journal first')
    assert.equal(found[ENTRY]?.noun, 'decision')
  })

  it('reads any other named type plainly while no app claims it, never as a highlight', async () => {
    const invoice = event({ kind: 30852, tags: [['d', OTHER_ID], ['k', 'acme.invoice'], ['h', TEAM], ['set', 'title', 'INV-7']] })
    assert.equal((await resolveForeignObject(INVOICE, relay([invoice])))?.noun, 'invoice')
    const both = await resolveForeignObjects([INVOICE, ENTRY], relay([invoice, ...decision()]))
    assert.deepEqual([both[INVOICE]?.noun, both[INVOICE]?.unclaimed], ['invoice', true])
    assert.equal(both[ENTRY]?.noun, 'decision')
  })

  it('draws a highlight linked by its event id, and another named type plainly', async () => {
    const [root, change] = decision()
    const invoice = event({ kind: 30852, tags: [['d', OTHER_ID], ['k', 'acme.invoice'], ['h', TEAM], ['set', 'title', 'INV-7']] })
    const events = [root!, change!, invoice]
    assert.equal((await resolveForeignEvent(root!.id, relay(events)))?.noun, 'decision')
    const other = await resolveForeignEvent(invoice.id, relay(events))
    assert.deepEqual([other?.noun, other?.slots.title?.value, other?.unclaimed], ['invoice', 'INV-7', true])
  })

  it('reads no manifest that claims 30852', async () => {
    const claim = event({
      kind: 31990,
      pubkey: 'e'.repeat(64),
      tags: [['d', 'claimer'], ['k', '30852'], ['web', 'https://claimer.example/o/<bech32>', 'naddr']],
      content: JSON.stringify({ name: 'Claimer', projections: { '30852': { widget: 'row', noun: 'invoice', slots: { title: { tag: 'd' } } } } }),
    })
    const found = await resolveForeignObject(ENTRY, relay([claim, ...decision()]))
    assert.equal(found?.slots.title?.value, 'Ship the Journal first')
    assert.equal(found?.noun, 'decision')
    assert.equal(found?.openUrl, undefined)
  })
})

describe('a Journal entry opens where highlights are shown', () => {
  it('opens in the app that shows every conversation while no app is made for highlights', async () => {
    const found = await resolveForeignObject(ENTRY, relay([app('conversation', 'https://peek.example/o/<bech32>'), ...decision()]))
    assert.ok(found?.naddr)
    assert.equal(found.openUrl, `https://peek.example/o/${found.naddr}`)
    // The reading stays the built-in one; only the link and the name are the opener's.
    assert.equal(found.noun, 'decision')
  })

  it('opens in an app made for highlights once one says so', async () => {
    const events = [app('conversation', 'https://peek.example/o/<bech32>'), app('highlight', 'https://memory.example/h/<bech32>'), ...decision()]
    const found = await resolveForeignObject(ENTRY, relay(events))
    assert.equal(found?.openUrl, `https://memory.example/h/${found?.naddr}`)
    assert.equal(found?.appName, 'Memory')
  })
})

describe('a team lists no highlight among its files', () => {
  it('leaves a highlight out even when the team lists it', async () => {
    const list = event({ kind: 30890, pubkey: 'f'.repeat(64), tags: [['d', TEAM], ['a', ENTRY]] })
    const contents = await resolveFolderContents(TEAM, relay([list, ...decision()]))
    assert.deepEqual(contents.files.map((f) => f.address), [])
  })
})

describe('a highlight marked from a page has no status anywhere it opens', () => {
  /*
    HIGH-4. A highlight marked from a page (it carries `sources`) is made on one side and answered for by each app that
    uses it: no reader shows it Proposed or offers Accept, and a status or `about` someone writes on it is ignored
    (SPEC §6.1).

    why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-highlight-is-made-on-one-side-and-used-on-the-other-and-only-the-using-app-answers-for-itself.md
  */
  const PAGE_ID = '5d1f7a8e-3c2b-4e6f-9a01-b2c3d4e5f607'
  const SOURCES = JSON.stringify([{ part: ['b1'], pin: 'f'.repeat(64), quote: { start: 'the Desk comes first' } }])
  const marked = (extra: string[][] = []) =>
    event({
      kind: 30852,
      pubkey: MIKY,
      tags: [['d', ENTRY_ID], ['k', 'osnova.highlight'], ['h', TEAM], ['set', 'title', 'The Desk comes first'], ['set', 'word', 'decision'], ['o', PAGE_ID], ['set', 'sources', SOURCES], ...extra],
    })
  const MARKED = `30852:${MIKY}:${ENTRY_ID}`

  it('shows no status and offers no Accept on a decision marked from a page', async () => {
    const found = await resolveForeignObject(MARKED, relay([marked()]))
    assert.equal(found?.slots.title?.value, 'The Desk comes first')
    assert.equal(found?.slots.status, undefined)
    assert.equal(found?.actions.find((a) => a.id === 'set-highlight-status'), undefined)
  })

  it('ignores a status and an about someone wrote on one, and still shows and offers who decided it', async () => {
    const root = marked()
    const change = event({
      kind: 1851,
      pubkey: QA2,
      tags: [['a', MARKED], ['O', ENTRY_ID], ['K', 'osnova.highlight'], ['h', TEAM], ['set', 'status', 'accepted', root.id], ['set', 'about', PROJECT_ID, root.id], ['set', 'decider', QA2, root.id], ['stage', 'status', 'accepted']],
    })
    const found = await resolveForeignObject(MARKED, relay([root, change]))
    assert.equal(found?.slots.status, undefined)
    assert.equal(found?.slots.about, undefined)
    // Who decided is a fact about the words marked, read by every app (record every-app-reads-…-decider-…).
    assert.deepEqual(found?.meta.map((m) => [m.label, m.value]), [['Decided by', QA2], ['Written by', root.pubkey]])
    assert.ok(found?.actions.find((a) => a.id === 'set-decider'))
  })

  it('still shows a Journal entry, which has no sources, at Proposed with its answers', async () => {
    const [root, change] = decision()
    const unanswered = { ...change!, tags: change!.tags.filter((t) => t[1] !== 'status' && t[0] !== 'stage') }
    const found = await resolveForeignObject(ENTRY, relay([root!, unanswered]))
    assert.equal(found?.slots.status?.stored, 'proposed')
  })
})

describe('the person a decision names corrects it wherever it opens', () => {
  /*
    THE-26. Being named as a Decision's decider makes you a member of it, as an
    assignee is of an issue, and Peek tells you as it tells an assignee. You
    correct it where you are told: its status and who decided, offered from the
    highlight's own reading, as an issue's Assign is offered from Ship's.

    why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-journal-entrys-decider-becomes-a-member-of-it-as-an-assignee-does.md
  */
  const answers = (found: Awaited<ReturnType<typeof resolveForeignObject>>) =>
    found?.actions.filter((a) => a.id !== 'comment').map((a) => [a.label, a.control, a.current, a.options?.map((o) => o.value)])

  it('offers a decision its status and who decided, each holding its current value', async () => {
    const found = await resolveForeignObject(ENTRY, relay(decision()))
    assert.deepEqual(answers(found), [
      ['Status', 'select', 'accepted', ['proposed', 'accepted', 'rejected']],
      ['Decided by', 'pubkey', MIKY, undefined],
    ])
  })

  it('offers a decision with no status change at Proposed, as its slot reads it', async () => {
    const [root, change] = decision()
    const unanswered = { ...change!, tags: change!.tags.filter((t) => t[1] !== 'status' && t[0] !== 'stage') }
    const found = await resolveForeignObject(ENTRY, relay([root!, unanswered]))
    assert.equal(found?.actions.find((a) => a.id === 'set-highlight-status')?.current, 'proposed')
  })

  it('offers an update its status, and no decider', async () => {
    const found = await resolveForeignObject(ENTRY, relay(decision('update')))
    assert.deepEqual(answers(found), [['Status', 'select', 'accepted', ['proposed', 'accepted', 'rejected']]])
  })

  it('offers neither on a word it does not know, whose statuses no answer covers', async () => {
    const found = await resolveForeignObject(ENTRY, relay(decision('invoice')))
    assert.deepEqual(answers(found), [])
  })

  it('offers a question no "Decided by", which would say it was already decided', async () => {
    const found = await resolveForeignObject(ENTRY, relay(decision('question')))
    assert.deepEqual(answers(found), [])
  })

  it('shows a replaced decision as Superseded and offers no way back, which Ship makes with what replaced it', async () => {
    const [root, change] = decision()
    const replaced = event({
      kind: 1851,
      tags: [['a', ENTRY], ['O', ENTRY_ID], ['K', 'osnova.highlight'], ['h', TEAM], ['set', 'status', 'superseded', change!.id], ['stage', 'status', 'superseded']],
    })
    const found = await resolveForeignObject(ENTRY, relay([root!, change!, replaced]))
    assert.deepEqual(answers(found)?.[0], ['Status', 'select', 'superseded', ['superseded']])
  })

  describe('and the change is the one Ship writes', () => {
    const manifestOf = async () => (await resolveManifest({ kind: 30852, pubkey: AGENT, identifier: ENTRY_ID, relays: [] }, relay([])))!.manifest
    const build = async (actionId: string, value: string) =>
      buildActionEvent({ manifest: await manifestOf(), kind: 30852, address: ENTRY, objectAuthor: AGENT, folder: TEAM, actionId, value, pubkey: QA2, createdAtMs: 1_700_000_000_000, type: 'osnova.highlight' })

    it('names the new decider in a p, so they become a member', async () => {
      const built = await build('set-decider', MIKY)
      assert.notEqual(typeof built, 'string', String(built))
      const { kind, tags } = built as { kind: number; tags: string[][] }
      assert.equal(kind, 1851)
      assert.deepEqual(
        tags.filter((t) => ['a', 'K', 'field', 'value', 'h', 'p'].includes(t[0]!)),
        [['a', ENTRY], ['K', 'osnova.highlight'], ['field', 'decider'], ['value', MIKY], ['h', TEAM], ['p', MIKY]],
      )
    })

    it('turns it down at the dropped stage, as TYPES.md counts a rejection', async () => {
      const built = await build('set-highlight-status', 'rejected')
      assert.notEqual(typeof built, 'string', String(built))
      const { tags } = built as { tags: string[][] }
      assert.deepEqual(tags.find((t) => t[0] === 'value'), ['value', 'rejected'])
      assert.deepEqual(tags.find((t) => t[0] === 'stage'), ['stage', 'status', 'dropped'])
    })
  })
})
