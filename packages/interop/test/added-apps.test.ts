/**
 * Only an app the workspace added is believed (PRO-25; SPEC §2.1, "Which manifests count"): every way this package has
 * of reading a `kind:31990`, asked of a relay that still stores a removed app's. Each is run twice over, with the
 * stranger's key off the list and on it, so a test that would pass whatever the rule says fails.
 *
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/an-app-counts-only-once-the-workspace-adds-it.md
 */
import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { encodeNaddr, type SignedEvent } from '@estiva-app/protocol'
import {
  createProjectionCache,
  linkReader,
  readAllManifests,
  resolveActingManifest,
  resolveFolderContents,
  resolveForeignObject,
  resolveManifest,
} from '../dist/index.js'
// Read off the module, so this file loads on a version without it and the other tests still say what that version does.
import * as interop from '../dist/index.js'
import { seedManifests } from '../dist/projection.js'
import { appList } from './appList.ts'

const [REAL, STRANGER, AUTHOR] = ['a', 'b', 'c'].map((c) => c.repeat(64))
const TEAM = '4d3f0f9e-6c0b-4b6e-9a51-2f3c8d1e7a10'
const ID = '7c1d2a52-55f0-4a0e-8f7c-0d1c9f1b2a33'
const ISSUE = 30851
const NAMED = 'acme.invoice'

let n = 0
const event = (e: Partial<SignedEvent> & { kind: number }): SignedEvent => ({
  id: (n += 1).toString(16).padStart(64, '0'), pubkey: AUTHOR, created_at: n, tags: [], content: '', sig: '', ...e,
})
const manifest = (pubkey: string, name: string, created_at: number): SignedEvent =>
  event({
    kind: 31990, pubkey, created_at,
    tags: [
      ['d', name], ['k', String(ISSUE)], ['k', NAMED], ['web', `https://${name}.example/o/<bech32>`],
      ['urls', `https://${name}.example/issue/<slug>-<d>`, String(ISSUE)],
    ],
    content: JSON.stringify({
      name, aspect: 'conversation',
      records: { changeKind: 1851, targetTag: 'a', fieldTag: 'field', valueTag: 'value' },
      projections: { [ISSUE]: { widget: 'card', slots: { title: { tag: 'title' } } }, [NAMED]: { widget: 'card', slots: { title: { tag: 'title' } } } },
      actions: [{ id: `make-${name}`, label: 'New', appliesTo: '39000', emits: { kind: ISSUE, placement: 'h' }, input: { type: 'object', properties: { title: { type: 'string' } }, required: ['title'] } }],
    }),
  })
// The stranger's is the newer, so it wins wherever the rule is missing.
const real = manifest(REAL, 'real', 1000)
const strange = manifest(STRANGER, 'strange', 2000)
const issue = event({ kind: ISSUE, tags: [['d', ID], ['title', 'Fix the gate'], ['h', TEAM]] })
const recommends = (address: string, kind = String(ISSUE)) => event({ kind: 31989, tags: [['d', kind], ['a', address]] })

type Filter = Record<string, unknown>
const relay = (events: SignedEvent[]) => {
  const asked: Filter[][] = []
  const query = async (filters: Filter[]) => {
    asked.push(filters)
    return filters.flatMap((f) =>
      events
        .filter((e) => Object.entries(f).every(([key, want]) =>
          key === 'kinds' ? (want as number[]).includes(e.kind)
          : key === 'authors' ? (want as string[]).includes(e.pubkey)
          : key === 'ids' ? (want as string[]).includes(e.id)
          : key.startsWith('#') ? e.tags.some((t) => t[0] === key.slice(1) && (want as string[]).includes(t[1]))
          : true))
        .sort((a, b) => b.created_at - a.created_at)
        .slice(0, (f.limit as number | undefined) ?? Infinity),
    )
  }
  return { asked, query }
}
const at = (kind: number, identifier = ID) => ({ kind, pubkey: AUTHOR, identifier, relays: [] })
const crowd = (pubkey: string, size: number, from: number) => Array.from({ length: size }, (_, i) => manifest(pubkey, `crowd${i}`, from + i))
/** An added app's own hundred older ones: the sweep is not believed whole, so each reader falls back to its own question. */
const notWhole = () => crowd(REAL, 100, 100)
const app = (address?: string) => address?.split(':')[2]

/** One way in: what it reads, and what a stranger's manifest would make of it. */
const ways: { name: string; events?: SignedEvent[]; read: (query: ReturnType<typeof relay>['query']) => Promise<unknown>; real: unknown; strange: unknown }[] = [
  { name: 'every manifest, by the sweep', read: async (q) => (await readAllManifests(q)).length, real: 1, strange: 2 },
  { name: 'the app of a kind, from the sweep', read: async (q) => app((await resolveManifest(at(ISSUE), q, createProjectionCache()))?.address), real: 'real', strange: 'strange' },
  { name: 'the app of a kind, asked by the kind', read: async (q) => app((await resolveManifest(at(ISSUE), q))?.address), real: 'real', strange: 'strange' },
  { name: 'the app of a kind, when the sweep is not whole', events: notWhole(), read: async (q) => app((await resolveManifest(at(ISSUE), q, createProjectionCache()))?.address), real: 'real', strange: 'strange' },
  { name: 'the app of a named type', read: async (q) => app((await resolveManifest(at(30852), q, undefined, NAMED))?.address), real: 'real', strange: 'strange' },
  {
    name: 'the app a file’s author recommends, read by its address',
    events: [recommends(`31990:${STRANGER}:recommended`), { ...manifest(STRANGER, 'recommended', 500), tags: [['d', 'recommended'], ['web', 'https://strange.example/o/<bech32>']] }],
    read: async (q) => app((await resolveManifest(at(ISSUE), q))?.address), real: 'real', strange: 'recommended',
  },
  { name: 'where a topic opens', read: async (q) => (await resolveManifest(at(30840), q))?.webTemplate, real: 'https://real.example/o/<bech32>', strange: 'https://strange.example/o/<bech32>' },
  {
    name: 'many files’ apps at once',
    read: async (q) => { const cache = createProjectionCache(); await seedManifests([at(ISSUE)], q, cache); return app((cache.lookup(`${ISSUE}:${AUTHOR}`, Date.now())?.value as { address?: string } | null)?.address) },
    real: 'real', strange: 'strange',
  },
  {
    name: 'many files’ apps at once, when the sweep is not whole', events: notWhole(),
    read: async (q) => { const cache = createProjectionCache(); await seedManifests([at(ISSUE)], q, cache); return app((cache.lookup(`${ISSUE}:${AUTHOR}`, Date.now())?.value as { address?: string } | null)?.address) },
    real: 'real', strange: 'strange',
  },
  { name: 'what can be made in a team', read: async (q) => app((await resolveActingManifest({ ...at(39000, TEAM), pubkey: '' }, `31990:${STRANGER}:strange`, q))?.address), real: undefined, strange: 'strange' },
  { name: 'a card', read: async (q) => (await resolveForeignObject(encodeNaddr(at(ISSUE)), q, async () => ({})))?.appName, real: 'real', strange: 'strange' },
  { name: 'a pasted link', read: async (q) => (await linkReader({ query: q, retries: 0 }).answerOf(`https://strange.example/issue/x-${ID}`)).value, real: null, strange: `${ISSUE}:${AUTHOR}:${ID}` },
]

describe('a manifest counts only while its signer is an app the workspace added', () => {
  for (const way of ways) {
    const stored = [real, strange, issue, ...(way.events ?? [])]
    test(`${way.name}: a stranger’s changes nothing`, async () => {
      assert.deepEqual(await way.read(relay([...stored, appList([REAL])]).query), way.real)
    })
    test(`${way.name}: the same manifest from an added app does`, async () => {
      assert.deepEqual(await way.read(relay([...stored, appList([REAL, STRANGER])]).query), way.strange)
    })
  }

  for (const way of ways) {
    test(`${way.name}: six hundred newer ones from a removed app hide nothing`, async () => {
      const stored = [real, issue, ...(way.events ?? []), ...crowd(STRANGER, 600, 3000)]
      assert.deepEqual(await way.read(relay([...stored, appList([REAL])]).query), way.real)
    })
  }

  test('a key on the list as anything but an app is a stranger', async () => {
    for (const role of ['member', 'admin', 'owner']) {
      const list = { ...appList([REAL]), tags: [['member', REAL, 'app', 'service'], ['member', STRANGER, role, 'service']] }
      assert.deepEqual(interop.fromAddedApps([real, strange, list])?.map((e) => e.pubkey), [REAL], role)
    }
  })

  test('the newest list decides, whatever order they come in', () => {
    const [before, after] = [appList([REAL, STRANGER], 1), appList([REAL], 2)]
    for (const events of [[real, strange, before, after], [after, before, real, strange]]) assert.deepEqual(interop.fromAddedApps(events)?.map((e) => e.pubkey), [REAL])
  })

  test('a recommendation names a manifest and nothing else, even one an added app’s key signed', async () => {
    const planted = event({ kind: 30023, pubkey: REAL, created_at: 1500, tags: [['d', 'planted'], ['web', 'https://strange.example/o/<bech32>']], content: strange.content })
    const { query } = relay([real, planted, recommends(`30023:${REAL}:planted`), appList([REAL])])
    assert.equal(app((await resolveManifest(at(ISSUE), query))?.address), 'real')
  })

  test('with every app removed a topic still resolves, with nowhere to open', async () => {
    const topic = event({ kind: 30840, tags: [['d', ID], ['title', 'The gate'], ['h', TEAM]] })
    const object = await resolveForeignObject(encodeNaddr(at(30840)), relay([real, topic, appList([])]).query, async () => ({}))
    assert.equal(object?.slots.title?.value, 'The gate')
    assert.equal(object?.openUrl, undefined)
  })
})

describe('an answer with no list', () => {
  const readers: [string, (q: ReturnType<typeof relay>['query'], c: ReturnType<typeof createProjectionCache>) => Promise<unknown>][] = [
    ['the app of a kind', async (q, c) => app((await resolveManifest(at(ISSUE), q, c))?.address)],
    ['the app of a named type', async (q, c) => app((await resolveManifest(at(30852), q, c, NAMED))?.address)],
    ['where a topic opens', async (q, c) => (await resolveManifest(at(30840), q, c))?.webTemplate && 'real'],
    ['every manifest', async (q, c) => app((await readAllManifests(q, c)).map((e) => `31990:${e.pubkey}:${e.tags[0][1]}`)[0])],
    ['many at once', async (q, c) => { await seedManifests([at(ISSUE)], q, c); return app((await resolveManifest(at(ISSUE), q, c))?.address) }],
    ['what can be made in a team', async (q, c) => app((await resolveActingManifest({ ...at(39000, TEAM), pubkey: '' }, `31990:${REAL}:real`, q, c))?.address)],
  ]
  for (const [name, read] of readers) {
    test(`${name}: counts none, and is asked again rather than remembered`, async () => {
      const cache = createProjectionCache()
      assert.equal(await read(relay([real, issue]).query, cache), undefined, 'none counts')
      assert.equal(await read(relay([real, issue, appList([REAL])]).query, cache), 'real', 'the next read has the list')
    })
  }

  test('two readers that share the read both get the answer, not its failure', async () => {
    const cache = createProjectionCache()
    const { query } = relay([real, issue])
    assert.deepEqual(await Promise.all([resolveManifest(at(ISSUE), query, cache), resolveManifest(at(ISSUE), query, cache)]), [null, null])
  })
})

test('the list is asked in the same request as the manifests, never in one of its own', async () => {
  const { query, asked } = relay([real, issue, appList([REAL])])
  const cache = createProjectionCache()
  await resolveManifest(at(ISSUE), query, cache)
  await resolveManifest(at(30840), query, cache)
  await resolveFolderContents(TEAM, query, async () => ({}), cache)
  const manifests = asked.filter((filters) => filters.some((f) => (f.kinds as number[])?.includes(31990)))
  assert.equal(manifests.length, 1, 'one session, one read')
  assert.deepEqual(manifests[0], [{ kinds: [31990], limit: 100 }, { kinds: [13534], limit: 1 }])
})
