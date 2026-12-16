/*
  An app claims a named type by its name (SPEC §6.1, "An app claims a named type by its name"): a `kind:31990` with
  `["k", "osnova.artifact"]` and a projection under `"osnova.artifact"`. A `30852` of that type then resolves to that
  app, by its address, its id or in a team's files, and opens there; one of a type nobody claims stays unread, and a
  signal is still read as built in.

  why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/an-app-names-the-types-it-opens-in-its-own-listing.md
*/
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createProjectionCache, resolveFolderContents, resolveForeignEvent, resolveForeignObject, resolveForeignObjects } from '../dist/index.js'
import type { SignedEvent } from '@estiva-app/protocol'
import { withListRead } from './list-read.mjs'

const TEAM = '4fea760b-5ad6-4c6a-b6d3-c105181d9a30'
const AGENT = 'a'.repeat(64)
const LEAF_KEY = 'd'.repeat(64)
const ARTIFACT_ID = 'bd76cc3f-19fb-4285-82e1-6549e9886d1c'
const SIGNAL_ID = '7ae17257-e8ce-47ce-a618-ef3dcd7471d1'
const ARTIFACT = `30852:${AGENT}:${ARTIFACT_ID}`
const SIGNAL = `30852:${AGENT}:${SIGNAL_ID}`

let seq = 0
function event(partial: Partial<SignedEvent> & { kind: number }): SignedEvent {
  seq += 1
  return { id: String(seq).padStart(64, '0'), sig: '', pubkey: AGENT, created_at: 1_700_000_000 + seq, tags: [], content: '', ...partial }
}

/** The UX review as the agent saves it (TYPES.md `osnova.artifact`): title and summary first, its page a change. */
function artifact(): SignedEvent[] {
  const root = event({
    kind: 30852,
    tags: [['d', ARTIFACT_ID], ['k', 'osnova.artifact'], ['h', TEAM], ['set', 'title', 'UX review: sharing a page in Leaf'], ['set', 'summary', 'Four decisions where one would do']],
  })
  const text = event({
    kind: 1851,
    tags: [['a', ARTIFACT], ['O', ARTIFACT_ID], ['K', 'osnova.artifact'], ['h', TEAM], ['field', 'description'], ['value', '<p data-block="b1">Drop the role picker.</p>'], ['content-format', 'estiva-html-1']],
  })
  return [root, text]
}

function signal(): SignedEvent {
  return event({ kind: 30852, tags: [['d', SIGNAL_ID], ['k', 'osnova.highlight'], ['h', TEAM], ['set', 'title', 'Drop the role picker'], ['set', 'word', 'decision']] })
}

/** Leaf's listing as it claims the type: its `k` tag and its projection under the type's name. */
function leafClaim(type = 'osnova.artifact'): SignedEvent {
  return event({
    kind: 31990,
    pubkey: LEAF_KEY,
    tags: [['d', 'leaf'], ['k', '30842'], ['k', type], ['web', 'https://leaf.example/o/<bech32>', 'naddr']],
    content: JSON.stringify({
      name: 'Leaf',
      aspect: 'document',
      projections: {
        '30842': { widget: 'row', noun: 'document', slots: { title: { tag: 'title' } } },
        [type]: { widget: 'row', noun: 'artifact', slots: { title: { fold: 'title' }, subtitle: { fold: 'summary' } } },
      },
    }),
  })
}

function teamList(...addresses: string[]): SignedEvent {
  return event({ kind: 30890, pubkey: 'f'.repeat(64), tags: [['d', TEAM], ...addresses.map((a) => ['a', a])] })
}

type Filter = { ids?: string[]; kinds?: number[]; authors?: string[] } & Record<string, unknown>
function relay(events: SignedEvent[]) {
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

describe('a named type an app claims by its name resolves to that app', () => {
  it('opens an Artifact in Leaf by its address, with its title, summary and noun', async () => {
    const found = await resolveForeignObject(ARTIFACT, relay([leafClaim(), ...artifact()]))
    assert.ok(found, 'an Artifact Leaf claims must resolve')
    assert.equal(found.appName, 'Leaf')
    assert.equal(found.noun, 'artifact')
    assert.equal(found.slots.title?.value, 'UX review: sharing a page in Leaf')
    assert.equal(found.slots.subtitle?.value, 'Four decisions where one would do')
    assert.equal(found.openUrl, `https://leaf.example/o/${found.naddr}`)
  })

  it('opens it by its event id too', async () => {
    const events = [leafClaim(), ...artifact()]
    const found = await resolveForeignEvent(events[1]!.id, relay(events))
    assert.equal(found?.appName, 'Leaf')
    assert.equal(found?.slots.title?.value, 'UX review: sharing a page in Leaf')
  })

  it('leaves it unread when no app claims its type, or only another type', async () => {
    assert.equal(await resolveForeignObject(ARTIFACT, relay(artifact())), null)
    assert.equal(await resolveForeignObject(ARTIFACT, relay([leafClaim('acme.invoice'), ...artifact()])), null)
  })

  it('resolves an Artifact and a signal side by side in one batch, each as its own type', async () => {
    const found = await resolveForeignObjects([ARTIFACT, SIGNAL], relay([leafClaim(), ...artifact(), signal()]))
    assert.equal(found[ARTIFACT]?.appName, 'Leaf')
    assert.equal(found[ARTIFACT]?.noun, 'artifact')
    assert.equal(found[SIGNAL]?.noun, 'decision')
  })

  it("opens two types by one author each in its own app, through one cache", async () => {
    const INVOICE_ID = '0c6b1d2e-4f5a-4b6c-8d7e-9f0a1b2c3d4e'
    const INVOICE = `30852:${AGENT}:${INVOICE_ID}`
    const invoice = event({ kind: 30852, tags: [['d', INVOICE_ID], ['k', 'acme.invoice'], ['h', TEAM], ['set', 'title', 'Invoice 42']] })
    const acme = event({
      kind: 31990,
      pubkey: 'e'.repeat(64),
      tags: [['d', 'acme'], ['k', 'acme.invoice'], ['web', 'https://acme.example/o/<bech32>', 'naddr']],
      content: JSON.stringify({ name: 'Acme', projections: { 'acme.invoice': { widget: 'row', noun: 'invoice', slots: { title: { fold: 'title' } } } } }),
    })
    const query = relay([leafClaim(), acme, ...artifact(), invoice])
    const cache = createProjectionCache()
    const first = await resolveForeignObject(ARTIFACT, query, undefined, 0, cache)
    const second = await resolveForeignObject(INVOICE, query, undefined, 0, cache)
    assert.deepEqual([first?.appName, first?.noun], ['Leaf', 'artifact'])
    assert.deepEqual([second?.appName, second?.noun, second?.openUrl?.startsWith('https://acme.example/o/')], ['Acme', 'invoice', true])
  })

  it('never draws a signal with the claiming app', async () => {
    const found = await resolveForeignObject(SIGNAL, relay([leafClaim('osnova.highlight'), signal()]))
    assert.equal(found?.noun, 'decision')
    assert.notEqual(found?.appName, 'Leaf')
  })
})

describe("a team's files list an Artifact once an app claims its type", () => {
  it('lists it with its title when Leaf claims the type', async () => {
    const { files } = await resolveFolderContents(TEAM, relay([teamList(ARTIFACT), leafClaim(), ...artifact()]))
    assert.deepEqual(files.map((f) => [f.address, f.slots.title?.value, f.appName]), [[ARTIFACT, 'UX review: sharing a page in Leaf', 'Leaf']])
  })

  it('leaves it out when no app claims the type', async () => {
    const { files } = await resolveFolderContents(TEAM, relay([teamList(ARTIFACT), ...artifact()]))
    assert.deepEqual(files.map((f) => f.address), [])
  })

  it('still leaves a signal out, beside a listed Artifact', async () => {
    const { files } = await resolveFolderContents(TEAM, relay([teamList(ARTIFACT, SIGNAL), leafClaim(), ...artifact(), signal()]))
    assert.deepEqual(files.map((f) => f.address), [ARTIFACT])
  })
})
