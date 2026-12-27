/**
 * Every file takes comments, whether or not its app offers them (SPEC §6.4, §7.3; ANE-2). The app is made up.
 *
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/every-file-takes-comments-whether-or-not-its-app-offers-them.md
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { SignedEvent } from '@estiva-app/protocol'
import {
  buildActionEvent, buildActionEvents, createProjectionCache, resolveActingManifest, resolveForeignObject,
  type ActionEventArgs, type UnsignedActionEvent,
} from '../dist/index.js'
import { withAppList } from './appList.ts'
import { withListRead } from './list-read.mjs'

const AUTHOR = 'a'.repeat(64)
const APP = 'b'.repeat(64)
const TEAM = '22222222-2222-4222-8222-222222222222'
const FILE = '11111111-1111-4111-8111-111111111111'
let seq = 0
const event = (partial: Partial<SignedEvent>): SignedEvent => ({
  id: String(++seq).padStart(64, '0'), sig: '', pubkey: AUTHOR, created_at: 1_766_000_000 + seq, kind: 1, tags: [], content: '', ...partial,
})
const RECORDS = { changeKind: 1851, targetTag: 'a', fieldTag: 'field', valueTag: 'value', order: ['ts', 'created_at', 'id'] }
const DECLARED = { id: 'comment', label: 'Discuss', effect: 'writes', emits: { kind: 1111, scope: 'address', alsoRead: [9] }, input: { type: 'string' } }
const STAGE = { id: 'set-stage', label: 'Stage', effect: 'writes', emits: { kind: 1851, field: 'stage' }, input: { type: 'string' } }

function world(kind: number, type: string | undefined, actions: unknown[], records: unknown = RECORDS) {
  const key = type ?? String(kind)
  const manifest = event({
    kind: 31990, pubkey: APP, tags: [['d', 'app'], ['k', key], ['k', 'acme.other']],
    content: JSON.stringify({ name: 'App', records, projections: { [key]: { widget: 'card', noun: 'thing', slots: { title: { tag: 'title', fold: 'title' } } } }, actions }),
  })
  const root = event({ kind, tags: [['d', FILE], ['h', TEAM], ...(type ? [['k', type], ['set', 'title', 'Northwind']] : [['title', 'Northwind']])] })
  const events = withAppList([manifest, root])
  const query = withListRead(async (filters: Record<string, unknown>[]) =>
    events.filter((e) => filters.some((f) => {
      if (Array.isArray(f.kinds) && !f.kinds.includes(e.kind)) return false
      if (Array.isArray(f.authors) && !f.authors.includes(e.pubkey)) return false
      return Object.entries(f).every(([k, want]) => !k.startsWith('#') || e.tags.some((t) => t[0] === k.slice(1) && (want as string[]).includes(t[1]!)))
    })), events)
  const address = `${kind}:${AUTHOR}:${FILE}`
  return {
    offered: async () => (await resolveForeignObject(address, query, async () => ({})))!.actions,
    /** The comments a reader sees on the file once this event is on the relay. */
    async shown(said: SignedEvent) {
      events.push(said)
      return (await resolveForeignObject(address, query, async () => ({})))!.comments
    },
    async say<Built = UnsignedActionEvent[] | string>(passType = true, build = buildActionEvents as (args: ActionEventArgs) => Built) {
      const acting = await resolveActingManifest({ kind, pubkey: AUTHOR, identifier: FILE, relays: [] }, undefined, query, createProjectionCache(), passType ? type : undefined)
      return build({
        manifest: acting!.manifest, kind, address, objectAuthor: AUTHOR, folder: TEAM, actionId: 'comment', value: 'Hello',
        pubkey: AUTHOR, createdAtMs: 1_766_000_000_000, ...(passType && type ? { type } : {}),
      })
    },
  }
}
const comments = (actions: { id: string }[]) => actions.filter((action) => action.id === 'comment')

describe('a file whose app offers no comment', () => {
  for (const [kind, type] of [[30851, undefined], [30842, undefined], [30850, undefined], [30852, 'acme.customer']] as const) {
    it(`${type ?? kind}: is offered one, and it is written`, async () => {
      const here = world(kind, type, [{ ...STAGE, appliesTo: type ?? String(kind) }])
      const offered = await here.offered()
      assert.deepEqual(offered.map((action) => action.id), ['set-stage', 'comment'])
      const said = await here.say()
      assert.ok(typeof said !== 'string', String(said))
      assert.equal(said.length, 1)
      assert.equal(said[0]!.kind, 1111)
      assert.deepEqual(said[0]!.tags.find((t) => t[0] === 'A'), ['A', `${kind}:${AUTHOR}:${FILE}`])
    })
  }

  it('can be commented on by a caller that does not know its type', async () => {
    const said = await world(30852, 'acme.customer', []).say(false)
    assert.ok(typeof said !== 'string', String(said))
  })

  it('takes one from an app that keeps no records', async () => {
    const said = await world(30852, 'acme.customer', [], undefined).say()
    assert.ok(typeof said !== 'string', String(said))
  })

  it('takes one when its app offers a comment on another of its types only', async () => {
    const here = world(30852, 'acme.customer', [{ ...DECLARED, appliesTo: 'acme.other' }])
    assert.equal(comments(await here.offered()).length, 1)
    assert.ok(typeof (await here.say()) !== 'string')
  })

  it('takes one when its app gave the id "comment" to something else', async () => {
    const here = world(30852, 'acme.customer', [{ ...STAGE, id: 'comment', appliesTo: 'acme.customer' }])
    assert.deepEqual(comments(await here.offered()).map((action) => (action as { field?: string }).field), [undefined])
    const said = await here.say()
    assert.ok(typeof said !== 'string')
    assert.equal(said[0]!.kind, 1111)
  })

  it('shows the comment written on it, whatever its app gave the id "comment" to', async () => {
    const page = { id: 'comment', label: 'New page', emits: { kind: 30842, setTag: 'a', toAddressOf: 'self', listed: true }, input: { type: 'object', properties: { title: { type: 'string' } } } }
    for (const odd of [{ ...STAGE, id: 'comment' }, page, { ...DECLARED, emits: { kind: 9, scope: 'address' } }]) {
      const here = world(30851, undefined, [{ ...odd, appliesTo: '30851' }])
      const said = await here.say(true, buildActionEvent)
      assert.ok(typeof said !== 'string' && !Array.isArray(said), String(said))
      assert.deepEqual([said.kind, said.content], [1111, 'Hello'])
      assert.deepEqual((await here.shown(event({ ...said, id: 'e'.repeat(64) }))).map((c) => c.body), ['Hello'], JSON.stringify(odd.emits))
    }
  })
})

it("an app's own comment is the one offered, once, by its own name", async () => {
  const offered = comments(await world(30852, 'acme.customer', [{ ...DECLARED, appliesTo: 'acme.customer' }]).offered())
  assert.deepEqual(offered.map((action) => (action as { label?: string }).label), ['Discuss'])
})
