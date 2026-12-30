/**
 * An open app follows the workspace's apps (SPEC §2.1, §7; ANE-4): what it hears, what it reads for it, and what it is
 * told, over a relay held in memory that pushes to the requests it keeps open.
 */
import { afterEach, beforeEach, describe, mock, test } from 'node:test'
import assert from 'node:assert/strict'
import { createProjectionCache, followManifests, linkReader, readAllManifests } from '../dist/index.js'
import { appList } from './appList.ts'

const CRM = 'a'.repeat(64)
const SHIP = 'b'.repeat(64)
const ID = '11111111-1111-4111-8111-111111111111'
const LINK = `https://crm.example/customer/jo-${ID}`
const MINUTE = 60_000
let serial = 0
const id = () => (++serial).toString(16).padStart(64, '0')
const now = () => Math.floor(Date.now() / 1000)

const manifestOf = (pubkey: string, label: string, host = 'https://crm.example') => ({
  id: id(), kind: 31990, pubkey, created_at: now(), sig: '', content: JSON.stringify({ name: label }),
  tags: [['d', 'app'], ['k', '30851'], ['web', `${host}/o/<bech32>`, 'naddr'], ['urls', `${host}/customer/<slug>-<d>`, '30851']],
})
type Event = ReturnType<typeof manifestOf>

/** A relay that answers reads from `events` and keeps requests open. */
function relayOf(...events: Event[]) {
  const subs = new Map<number, { filters: any[]; hear: (e: any) => void; on: any }>()
  const matches = (f: any, e: any) =>
    f.kinds.includes(e.kind) && (!f.since || e.created_at >= f.since) && (!f['#k'] || e.tags.some((t: string[]) => t[0] === 'k' && f['#k'].includes(t[1])))
  const relay = {
    events, reads: 0, refuse: 0, unlisted: false, up: true, opened: 0,
    query: async (filters: any[]) => {
      relay.reads += 1
      if (relay.refuse > 0) { relay.refuse -= 1; throw new Error('rate-limited') }
      return relay.events.filter((e) => filters.some((f) => matches({ ...f, since: undefined, '#k': undefined }, e)) && !(relay.unlisted && e.kind === 13534)) as any
    },
    subscribe: (filters: any[], hear: (e: any) => void, on: any) => {
      const n = (relay.opened += 1)
      subs.set(n, { filters, hear, on })
      on.onEose()
      return { close: () => void subs.delete(n) }
    },
    push: (e: any) => { for (const s of subs.values()) if (s.filters.some((f) => matches(f, e))) s.hear(e) },
    /** Publish: replaces the signer's event of that kind, and pushes. */
    publish: (e: any) => { relay.events = [...relay.events.filter((x) => !(x.kind === e.kind && x.pubkey === e.pubkey)), e]; relay.push(e) },
    refuseRequest: () => { for (const [n, s] of [...subs]) { subs.delete(n); s.on.onClosed('error') } },
  }
  return relay
}
const listOf = (...apps: string[]) => ({ ...appList(apps, now()), id: id() }) as unknown as Event

const settle = async (ms: number) => {
  mock.timers.tick(ms)
  for (let i = 0; i < 20; i++) await Promise.resolve()
}

async function open(relay: ReturnType<typeof relayOf>) {
  const cache = createProjectionCache(60 * MINUTE)
  const told: string[][] = []
  const names = (list: readonly any[]) => list.map((m) => JSON.parse(m.content).name).sort()
  const follower = followManifests({
    subscribe: relay.subscribe as any, connected: () => relay.up, query: relay.query as any, caches: [cache],
    changed: (manifests) => void told.push(names(manifests)),
  })
  follower.heard(await readAllManifests(relay.query as any, cache))
  relay.reads = 0
  return { cache, told, follower, held: async () => names(await readAllManifests(relay.query as any, cache)) }
}

beforeEach(() => mock.timers.enable({ apis: ['setTimeout', 'setInterval', 'Date'], now: 1_800_000_000_000 }))
afterEach(() => mock.timers.reset())

describe('followManifests', () => {
  test('a republished manifest is told once, read once, and held by the caches without another read', async () => {
    const relay = relayOf(manifestOf(CRM, 'Lead'), manifestOf(SHIP, 'Ship'), listOf(CRM, SHIP))
    const app = await open(relay)
    const renamed = manifestOf(CRM, 'Prospect')
    relay.publish(renamed)
    await settle(3000)
    assert.deepEqual(app.told, [['Prospect', 'Ship']])
    assert.deepEqual(await app.held(), ['Prospect', 'Ship'])
    assert.equal(relay.reads, 1)
    relay.push(renamed)
    await settle(3000)
    assert.equal(relay.reads, 1, 'heard again after a reconnect, it is not read again')
    app.follower.stop()
  })

  test('an app removed or added is told; with none left, the answer is none', async () => {
    const relay = relayOf(manifestOf(CRM, 'CRM'), listOf(CRM))
    const app = await open(relay)
    relay.publish(listOf())
    await settle(3000)
    relay.publish(listOf(CRM))
    await settle(3000)
    assert.deepEqual(app.told, [[], ['CRM']])
    app.follower.stop()
  })

  test('a manifest its app takes back is told, and another deletion is not read for', async () => {
    const mine = manifestOf(CRM, 'CRM')
    const relay = relayOf(mine, manifestOf(SHIP, 'Ship'), listOf(CRM, SHIP))
    const app = await open(relay)
    relay.push({ id: id(), kind: 5, pubkey: 'c'.repeat(64), created_at: now(), tags: [['a', `31990:${'c'.repeat(64)}:app`], ['k', '31990']] })
    await settle(3000)
    assert.equal(relay.reads, 0)
    relay.events = relay.events.filter((e) => e !== mine)
    relay.push({ id: id(), kind: 5, pubkey: CRM, created_at: now(), tags: [['a', `31990:${CRM}:app`], ['k', '31990']] })
    await settle(3000)
    assert.deepEqual(app.told, [['Ship']])
    app.follower.stop()
  })

  test('people joining redraw nothing, and only the first of them costs a read', async () => {
    const relay = relayOf(manifestOf(CRM, 'CRM'), listOf(CRM))
    const app = await open(relay)
    for (let i = 0; i < 5; i++) {
      const list = listOf(CRM)
      list.tags = [...list.tags, ['member', String(i).repeat(64), 'member']]
      relay.publish(list)
      await settle(3000)
    }
    assert.deepEqual([app.told, relay.reads], [[], 1])
    app.follower.stop()
  })

  test('a failed read, and one without the list, keep what is shown and are tried again', async () => {
    const relay = relayOf(manifestOf(CRM, 'Lead'), listOf(CRM))
    const app = await open(relay)
    relay.refuse = 1
    relay.publish(manifestOf(CRM, 'Prospect'))
    await settle(3000)
    assert.deepEqual([app.told, await app.held()], [[], ['Lead']])
    relay.unlisted = true
    await settle(5000)
    assert.deepEqual([app.told, await app.held()], [[], ['Lead']])
    relay.unlisted = false
    await settle(10_000)
    assert.deepEqual(app.told, [['Prospect']])
    app.follower.stop()
  })

  test('while it hears nothing it reads every five minutes, and while it listens it asks nothing', async () => {
    const relay = relayOf(manifestOf(CRM, 'Lead'), listOf(CRM))
    const app = await open(relay)
    for (let i = 0; i < 4; i++) await settle(5 * MINUTE)
    assert.equal(relay.reads, 0)
    relay.up = false
    relay.events = [manifestOf(CRM, 'Prospect'), listOf(CRM)]
    await settle(5 * MINUTE)
    assert.deepEqual([app.told, relay.reads], [[['Prospect']], 1])
    app.follower.stop()
  })

  test('a request the relay ends is opened again, though the connection stays up', async () => {
    const relay = relayOf(manifestOf(CRM, 'Lead'), listOf(CRM))
    const app = await open(relay)
    relay.refuseRequest()
    relay.publish(manifestOf(CRM, 'Prospect'))
    await settle(3000)
    assert.deepEqual(app.told, [])
    await settle(3000)
    assert.equal(relay.opened, 2)
    app.follower.stop()
  })

  test('a read the app made itself that differs is a change too', async () => {
    const relay = relayOf(manifestOf(CRM, 'Lead'), listOf(CRM))
    const app = await open(relay)
    app.follower.heard([manifestOf(CRM, 'Prospect')] as any)
    app.follower.heard([])
    assert.deepEqual([app.told, relay.reads], [[['Prospect']], 0])
    app.follower.stop()
  })
})

describe('linkReader.askAgain', () => {
  const file = { id: id(), kind: 30851, pubkey: 'c'.repeat(64), created_at: 1, sig: '', content: '', tags: [['d', ID]] }
  const reader = async () => {
    let asked = 0
    const links = linkReader({ query: (async () => ((asked += 1), [file])) as any, manifests: async () => [manifestOf(CRM, 'CRM')], retries: 0 })
    await links.ask([LINK])
    return { links, asked: () => asked }
  }

  test('a manifest that reads the link the same way costs no read, and the answer stays throughout', async () => {
    const { links, asked } = await reader()
    const before = links.known(LINK)
    links.askAgain([manifestOf(CRM, 'renamed')])
    assert.equal(links.known(LINK), before)
    await settle(0)
    assert.deepEqual([links.known(LINK), asked()], [`30851:${file.pubkey}:${ID}`, 1])
  })

  test('with no app left the link names nothing and its host is no app’s, and an app added again reads it', async () => {
    const { links } = await reader()
    links.askAgain([])
    await settle(0)
    assert.deepEqual([links.known(LINK), links.answered(LINK), [...links.declaredOrigins()]], [undefined, true, []])
    links.askAgain([manifestOf(CRM, 'CRM')])
    await settle(0)
    await settle(0)
    assert.equal(links.known(LINK), `30851:${file.pubkey}:${ID}`)
  })

  test('a link asked while the manifests change is answered by the new ones', async () => {
    let answer: (events: any[]) => void = () => {}
    const links = linkReader({ query: (() => new Promise((resolve) => { answer = resolve })) as any, manifests: async () => [manifestOf(CRM, 'CRM')], retries: 0 })
    const asked = links.answerOf(LINK)
    await settle(0)
    links.askAgain([])
    answer([file])
    assert.deepEqual((await asked).value, null)
  })
})
