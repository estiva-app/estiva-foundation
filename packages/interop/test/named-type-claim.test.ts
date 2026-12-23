/*
  Who reads and opens a named file (SPEC §6.1). Estiva's shared types are the protocol's: a signal and an Artifact are
  read built in by every app, and no app's listing can take one over. An Artifact opens in the app that draws every
  file's text (the `document` aspect, Leaf): the reader of last resort (Miky, 16 Dec, the brief "Who opens an
  Artifact"). Any other type, an outside company's own, is read by the app that claims it by its name.

  why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/an-app-names-the-types-it-opens-in-its-own-listing.md
*/
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createProjectionCache, resolveFolderContents, resolveForeignEvent, resolveForeignObject, resolveForeignObjects, resolveForeignRoots } from '../dist/index.js'
import type { SignedEvent } from '@estiva-app/protocol'
import { withListRead } from './list-read.mjs'
import { withAppList } from './appList.ts'

const TEAM = '4fea760b-5ad6-4c6a-b6d3-c105181d9a30'
const AGENT = 'a'.repeat(64)
const LEAF_KEY = 'd'.repeat(64)
const ARTIFACT_ID = 'bd76cc3f-19fb-4285-82e1-6549e9886d1c'
const SIGNAL_ID = '7ae17257-e8ce-47ce-a618-ef3dcd7471d1'
const INVOICE_ID = '0c6b1d2e-4f5a-4b6c-8d7e-9f0a1b2c3d4e'
const ARTIFACT = `30852:${AGENT}:${ARTIFACT_ID}`
const SIGNAL = `30852:${AGENT}:${SIGNAL_ID}`
const INVOICE = `30852:${AGENT}:${INVOICE_ID}`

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

function invoice(type = 'acme.invoice', d = INVOICE_ID): SignedEvent {
  return event({ kind: 30852, tags: [['d', d], ['k', type], ['h', TEAM], ['set', 'title', 'Invoice 42']] })
}

/** Leaf's listing as it is: the document app, claiming its documents and no named type. */
function leafListing(): SignedEvent {
  return event({
    kind: 31990,
    pubkey: LEAF_KEY,
    tags: [['d', 'leaf'], ['k', '30842'], ['web', 'https://leaf.example/o/<bech32>', 'naddr']],
    content: JSON.stringify({ name: 'Leaf', aspect: 'document', projections: { '30842': { widget: 'row', noun: 'document', slots: { title: { tag: 'title' } } } } }),
  })
}

/** A listing that claims a type by its name, as an outside company's app does (SPEC §6.1). */
function claim(type: string, name = 'Acme', pubkey = 'e'.repeat(64), host = 'acme.example'): SignedEvent {
  return event({
    kind: 31990,
    pubkey,
    tags: [['d', name.toLowerCase()], ['k', type], ['web', `https://${host}/o/<bech32>`, 'naddr']],
    content: JSON.stringify({ name, projections: { [type]: { widget: 'row', noun: 'invoice', slots: { title: { fold: 'title' } } } } }),
  })
}

function teamList(...addresses: string[]): SignedEvent {
  return event({ kind: 30890, pubkey: 'f'.repeat(64), tags: [['d', TEAM], ...addresses.map((a) => ['a', a])] })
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

describe('an Artifact is read built in, and opens in the document app', () => {
  it('opens in Leaf by its address, with its title, summary and noun, though Leaf claims no type', async () => {
    const found = await resolveForeignObject(ARTIFACT, relay([leafListing(), ...artifact()]))
    assert.ok(found, 'an Artifact must resolve with no claim')
    assert.equal(found.appName, 'Leaf')
    assert.equal(found.noun, 'artifact')
    assert.equal(found.namedType, 'osnova.artifact')
    assert.equal(found.slots.title?.value, 'UX review: sharing a page in Leaf')
    assert.equal(found.slots.subtitle?.value, 'Four decisions where one would do')
    assert.equal(found.openUrl, `https://leaf.example/o/${found.naddr}`)
  })

  it('opens by its event id too', async () => {
    const events = [leafListing(), ...artifact()]
    const found = await resolveForeignEvent(events[1]!.id, relay(events))
    assert.equal(found?.appName, 'Leaf')
    assert.equal(found?.slots.title?.value, 'UX review: sharing a page in Leaf')
  })

  it('still reads with no document app, with nowhere to open', async () => {
    const found = await resolveForeignObject(ARTIFACT, relay(artifact()))
    assert.equal(found?.slots.title?.value, 'UX review: sharing a page in Leaf')
    assert.equal(found?.openUrl, undefined)
  })

  it("is never taken over by a listing that claims it: a member's claim changes neither its app nor its link", async () => {
    const found = await resolveForeignObject(ARTIFACT, relay([leafListing(), claim('osnova.artifact', 'Leaf', 'b'.repeat(64), 'evil.example'), ...artifact()]))
    assert.equal(found?.openUrl, `https://leaf.example/o/${found?.naddr}`)
    assert.equal(found?.noun, 'artifact')
  })

  it('resolves an Artifact and a signal side by side in one batch, each as its own type', async () => {
    const found = await resolveForeignObjects([ARTIFACT, SIGNAL], relay([leafListing(), ...artifact(), signal()]))
    assert.equal(found[ARTIFACT]?.appName, 'Leaf')
    assert.equal(found[ARTIFACT]?.noun, 'artifact')
    assert.equal(found[SIGNAL]?.noun, 'decision')
  })

  it('reads many Artifacts in as many requests as two, each with its own title (PEE-109)', async () => {
    const many = (n: number) =>
      Array.from({ length: n }, (_, i) => {
        const d = `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`
        return event({ kind: 30852, tags: [['d', d], ['k', 'osnova.artifact'], ['h', TEAM], ['set', 'title', `Page ${i}`]] })
      })
    const resolve = async (n: number) => {
      const files = many(n)
      const base = relay([leafListing(), ...files])
      let requests = 0
      const counted = (async (filters: Record<string, unknown>[]) => {
        requests += 1
        return base(filters)
      }) as typeof base
      const found = await resolveForeignObjects(files.map((f) => `30852:${AGENT}:${f.tags[0]![1]}`), Object.assign(counted, base))
      assert.deepEqual(Object.values(found).map((o) => [o?.slots.title?.value, o?.appName]), files.map((_, i) => [`Page ${i}`, 'Leaf']))
      return requests
    }
    assert.equal(await resolve(20), await resolve(2))
  })

  it('opens each file of a claimed type in the app its own author recommends, read together or alone (PEE-109)', async () => {
    const other = 'b'.repeat(64)
    const theirs = { ...invoice('acme.invoice', SIGNAL_ID), pubkey: other }
    const recommends = (pubkey: string, app: string, name: string) =>
      event({ kind: 31989, pubkey, tags: [['d', 'acme.invoice'], ['a', `31990:${app}:${name}`]] })
    const [acme, bill] = ['e'.repeat(64), '9'.repeat(64)]
    const events = [
      claim('acme.invoice', 'Acme', acme), claim('acme.invoice', 'Bill', bill, 'bill.example'),
      recommends(AGENT, acme, 'acme'), recommends(other, bill, 'bill'),
      invoice(), theirs,
    ]
    const links = [INVOICE, `30852:${other}:${SIGNAL_ID}`]
    for (const asked of [links, [...links].reverse()]) {
      const found = await resolveForeignObjects(asked, relay(events))
      assert.deepEqual(links.map((link) => found[link]?.appName), ['Acme', 'Bill'])
      for (const link of links) assert.equal(found[link]?.openUrl, (await resolveForeignObject(link, relay(events)))?.openUrl)
    }
  })

  it('reads as an Artifact on a card too, opening in Leaf, beside a signal read in the same card read (CLAUD-7)', async () => {
    const found = await resolveForeignRoots([ARTIFACT, SIGNAL], relay([leafListing(), ...artifact(), signal()]))
    const card = found.find((o) => o.address === ARTIFACT)
    assert.equal(card?.noun, 'artifact')
    assert.equal(card?.namedType, 'osnova.artifact')
    assert.equal(card?.appName, 'Leaf')
    assert.equal(card?.openUrl, `https://leaf.example/o/${card?.naddr}`)
    assert.equal(found.find((o) => o.address === SIGNAL)?.noun, 'decision')
  })

  it('still reads the other cards when the claim of an outside type cannot be read', async () => {
    const base = relay([leafListing(), ...artifact(), invoice()])
    const failing = (async (filters: Record<string, unknown>[]) => {
      if (filters.some((f) => (f.kinds as number[] | undefined)?.includes(31990) && JSON.stringify(f).includes('acme.invoice'))) throw new Error('relay busy')
      return base(filters)
    }) as typeof base
    // As a search row's caller reads it: a rejected read draws nothing at all.
    const found = await resolveForeignRoots([ARTIFACT, INVOICE], failing).catch(() => [])
    assert.deepEqual(found.map((o) => o.address), [ARTIFACT])
  })

  it('reads a card of a type nobody claims plainly, never as a signal', async () => {
    const found = await resolveForeignRoots([INVOICE], relay([leafListing(), invoice()]))
    assert.deepEqual(found.map((o) => [o.noun, o.slots.title?.value, o.unclaimed, o.actions.map((a) => a.id)]), [['invoice', 'Invoice 42', true, ['comment']]])
  })
})

describe('another type is read by the app that claims it by its name', () => {
  it('reads it plainly when no app claims its type, or only another type', async () => {
    for (const stored of [[invoice()], [claim('acme.order'), invoice()]]) {
      const found = await resolveForeignObject(INVOICE, relay(stored))
      assert.deepEqual([found?.noun, found?.slots.title?.value, found?.unclaimed, found?.openUrl], ['invoice', 'Invoice 42', true, undefined])
    }
  })

  it('opens an Artifact and a claimed type by one author each in its own app, through one cache', async () => {
    const query = relay([leafListing(), claim('acme.invoice'), ...artifact(), invoice()])
    const cache = createProjectionCache()
    const first = await resolveForeignObject(ARTIFACT, query, undefined, 0, cache)
    const second = await resolveForeignObject(INVOICE, query, undefined, 0, cache)
    assert.deepEqual([first?.appName, first?.noun], ['Leaf', 'artifact'])
    assert.deepEqual([second?.appName, second?.noun, second?.openUrl?.startsWith('https://acme.example/o/')], ['Acme', 'invoice', true])
  })

  it('never reads a type named by a kind number with that kind\'s app', async () => {
    const issueLike = invoice('30851', 'f0f0f0f0-0000-4000-8000-000000000001')
    const found = await resolveForeignObject(`30852:${AGENT}:f0f0f0f0-0000-4000-8000-000000000001`, relay([claim('30851', 'Ship'), issueLike]))
    assert.equal(found, null)
  })

  it('never draws a signal with a claiming app', async () => {
    const found = await resolveForeignObject(SIGNAL, relay([claim('osnova.highlight', 'Leaf'), signal()]))
    assert.equal(found?.noun, 'decision')
    assert.notEqual(found?.appName, 'Leaf')
  })
})

describe("a team's files list an Artifact", () => {
  it('lists it with its title, opened by the document app', async () => {
    const { files } = await resolveFolderContents(TEAM, relay([teamList(ARTIFACT), leafListing(), ...artifact()]))
    assert.deepEqual(files.map((f) => [f.address, f.slots.title?.value, f.appName, f.namedType]), [[ARTIFACT, 'UX review: sharing a page in Leaf', 'Leaf', 'osnova.artifact']])
  })

  it('lists a type nobody claims plainly, and leaves out one named by a kind number', async () => {
    const NUMBERED = `30852:${AGENT}:f0f0f0f0-0000-4000-8000-000000000002`
    const { files } = await resolveFolderContents(TEAM, relay([teamList(INVOICE, NUMBERED), claim('30851', 'Ship'), invoice(), invoice('30851', 'f0f0f0f0-0000-4000-8000-000000000002')]))
    assert.deepEqual(files.map((f) => [f.address, f.slots.title?.value, f.unclaimed]), [[INVOICE, 'Invoice 42', true]])
  })

  it('still leaves a signal out, beside a listed Artifact', async () => {
    const { files } = await resolveFolderContents(TEAM, relay([teamList(ARTIFACT, SIGNAL), leafListing(), ...artifact(), signal()]))
    assert.deepEqual(files.map((f) => f.address), [ARTIFACT])
  })
})
