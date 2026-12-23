/**
 * SPD-3 — the copy's remembered file lists in the browser's storage, and a list read answered from them on a reload.
 *
 * A list read (SPEC §6.13, `fields`) is answered from the copy by its last answer, which the copy keeps as ids beside
 * its events (THE-9). These go through the real IndexedDB storage, with the database kept in memory
 * (`fake-indexeddb.ts`): each "page load" opens a new storage and a new copy on the same device.
 */
import { beforeEach, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { SignedEvent } from '@estiva-app/protocol'
import {
  answerFromCopy,
  createEventSnapshot,
  indexedDbSnapshotStorage,
  snapshotListKey,
  snapshotScope,
  type EventSnapshot,
  type SnapshotTimers,
} from '../dist/index.js'
import { fakeIndexedDb } from './fake-indexeddb.ts'

const ME = 'a'.repeat(64)
const SCOPE = snapshotScope('wss://relay.test', ME)
/** Timers that never fire on their own: `flush()` is the test's save. */
const still: SnapshotTimers = { setTimeout: () => 1, clearTimeout: () => {} }

let seq = 0
const event = (kind: number, tags: string[][]): SignedEvent => {
  seq += 1
  return { id: seq.toString(16).padStart(64, '0'), pubkey: ME, created_at: 1_800_000_000 + seq, kind, tags, content: '', sig: 'f'.repeat(128) }
}

const TEAM = event(39000, [['d', 'team-1'], ['name', 'Design']])
const PLAN = event(30850, [['d', 'plan'], ['title', 'Q4 plan']])
const RENAMED = event(1851, [['a', `30850:${ME}:plan`], ['set', 'title', 'Q4 plan, final']])
const ROADMAP = event(30850, [['d', 'roadmap'], ['title', 'Roadmap']])

/** The project list Peek's listing asks for a team's files (interop asks a set of files this way). */
const LIST = { kinds: [30850], authors: [ME], '#d': ['plan', 'roadmap'], limit: 2, fields: 'newest' }
const TEAMS = { kinds: [39000], limit: 500 }
const newestFirst = (events: SignedEvent[]) => [...events].sort((a, b) => b.created_at - a.created_at || (a.id < b.id ? -1 : 1))

let device: ReturnType<typeof fakeIndexedDb>

/** A page load: a new storage on the same device, and a copy read from it. */
async function pageLoad(version = 1): Promise<EventSnapshot> {
  const snapshot = createEventSnapshot({ storage: indexedDbSnapshotStorage(device), scope: SCOPE, version, timers: still })
  await snapshot.ready
  return snapshot
}

beforeEach(() => {
  device = fakeIndexedDb()
})

describe('a file list kept in the browser’s storage', () => {
  it('answers the list read on the next page load, beside the plain reads asked with it, as the relay answered them', async () => {
    const first = await pageLoad()
    first.absorb([TEAMS], [TEAM])
    first.absorb([LIST], [PLAN, RENAMED, ROADMAP])
    await first.flush()
    first.close()

    const reload = await pageLoad()
    assert.deepEqual(answerFromCopy(reload, [TEAMS, LIST]), newestFirst([TEAM, PLAN, RENAMED, ROADMAP]))
  })

  it('negative control: a copy that never kept the list leaves the read to the relay', async () => {
    const first = await pageLoad()
    first.absorb([TEAMS], [TEAM, PLAN, RENAMED, ROADMAP])
    await first.flush()
    first.close()

    const reload = await pageLoad()
    assert.equal(answerFromCopy(reload, [TEAMS, LIST]), null)
  })

  it('keeps the stored list when a later save writes only events', async () => {
    const first = await pageLoad()
    first.absorb([LIST], [PLAN, RENAMED, ROADMAP])
    await first.flush()
    first.close()

    const second = await pageLoad()
    second.absorb([TEAMS], [TEAM])
    await second.flush()
    second.close()

    const third = await pageLoad()
    assert.deepEqual(answerFromCopy(third, [LIST]), newestFirst([PLAN, RENAMED, ROADMAP]))
  })

  it('stores a list as the relay last answered it: a file it no longer lists is not drawn after a reload', async () => {
    const first = await pageLoad()
    first.absorb([LIST], [PLAN, RENAMED, ROADMAP])
    await first.flush()
    first.close()

    // The roadmap was deleted while the app was open: the relay's next answer leaves it out.
    const second = await pageLoad()
    second.absorb([LIST], [PLAN, RENAMED])
    await second.flush()
    second.close()

    const third = await pageLoad()
    assert.deepEqual(answerFromCopy(third, [LIST]), newestFirst([PLAN, RENAMED]))
  })

  it('keeps no list after sign-out, and a copy opened before it cannot write one back', async () => {
    const before = await pageLoad()
    before.absorb([LIST], [PLAN, RENAMED, ROADMAP])
    await before.flush()

    await indexedDbSnapshotStorage(device).clear()
    // The copy still open in another tab answers the list again and saves.
    before.absorb([LIST], [PLAN, RENAMED, ROADMAP, event(1851, [['a', `30850:${ME}:roadmap`], ['set', 'status', 'done']])])
    await before.flush()
    before.close()

    const after = await pageLoad()
    assert.equal(answerFromCopy(after, [LIST]), null)
  })

  it('drops the stored lists with the copy when the app’s version changes', async () => {
    const first = await pageLoad(1)
    first.absorb([LIST], [PLAN, RENAMED, ROADMAP])
    await first.flush()
    first.close()

    const upgraded = await pageLoad(2)
    assert.equal(answerFromCopy(upgraded, [LIST]), null)
  })
})

describe('a read answered from the copy', () => {
  const copy = (held: SignedEvent[] | null, answered: SignedEvent[] | null) => ({ held: () => held, answer: () => answered })

  it('answers a list read by its last answer, beside the plain reads asked with it, in the relay’s order', () => {
    assert.deepEqual(answerFromCopy(copy([PLAN], [TEAM]), [TEAMS, LIST]), newestFirst([PLAN, TEAM]))
  })

  it('leaves the whole read to the relay when one list the relay never answered is in it', () => {
    assert.equal(answerFromCopy(copy(null, [TEAM]), [TEAMS, LIST]), null)
  })

  it('never answers an open read (`text`) from the copy', () => {
    assert.equal(answerFromCopy(copy([PLAN], []), [{ ...LIST, text: true }]), null)
  })

  it('keeps an open read (`text`) for an app that asks it by `held`, on the next page load, with its text change (SPD-5)', async () => {
    const OPEN = { kinds: [30850], '#d': ['plan'], fields: 'newest', text: true }
    const first = await pageLoad()
    first.absorb([OPEN], [PLAN, RENAMED])
    await first.flush()
    first.close()

    const reload = await pageLoad()
    assert.deepEqual(newestFirst(reload.held(OPEN) ?? []), newestFirst([PLAN, RENAMED]))
    assert.equal(answerFromCopy(reload, [OPEN]), null)
    // negative control: the list read without its text was never asked, and is not answered by the open read's
    assert.equal(reload.held({ kinds: [30850], '#d': ['plan'], fields: 'newest' }), null)
  })
})

/**
 * Peek's Open work and Screener read a set of files by `#d` alone, every form a file may have had (§6.15), with a
 * `limit` of ids × forms. No such list was remembered, so on every reopen those rows waited for the relay — 7–9 s
 * into Miky's Desk on 4 Dec, once the socket's first window was spent.
 */
describe('a set of files read by their ids alone, every form each may have had', () => {
  const OTHER = 'b'.repeat(64)
  const NOTE = event(30840, [['d', 'note'], ['title', 'Note']])
  const ISSUE = { ...event(30851, [['d', 'issue'], ['title', 'Issue']]), pubkey: OTHER }
  const FORMS = [30840, 30842, 30851, 30852]
  const SET = { fields: 'newest', kinds: FORMS, '#d': ['issue', 'note'], limit: 8 }

  it('answers the set on the next page load, and each file of it alone, as the relay answered them', async () => {
    const first = await pageLoad()
    first.absorb([SET], [NOTE, ISSUE])
    await first.flush()
    first.close()

    const reload = await pageLoad()
    assert.deepEqual(answerFromCopy(reload, [SET]), newestFirst([NOTE, ISSUE]))
    assert.deepEqual(answerFromCopy(reload, [{ ...SET, '#d': ['note'], limit: 4 }]), [NOTE])
  })

  it('negative control: an answer that filled its limit may be cut, and the file is left to the relay', async () => {
    // Four first records for one id, one of them someone else's under the same id: the relay may have left one out.
    const SAME = { ...event(30840, [['d', 'note'], ['title', 'Same id, someone else']]), pubkey: OTHER }
    const NOTE_AS_PAGE = event(30842, [['d', 'note']])
    const NOTE_AS_ISSUE = event(30851, [['d', 'note']])
    const ONE = { ...SET, '#d': ['note'], limit: 4 }
    const first = await pageLoad()
    first.absorb([ONE], [NOTE, SAME, NOTE_AS_PAGE, NOTE_AS_ISSUE])
    await first.flush()
    first.close()

    const reload = await pageLoad()
    assert.equal(answerFromCopy(reload, [ONE]), null)
  })

  it('a set a reopen’s catch-up filled to its limit is left to the relay, which would cut it', async () => {
    const SAME = { ...event(30840, [['d', 'note'], ['title', 'Same id, someone else']]), pubkey: OTHER }
    const ONE = { ...SET, '#d': ['note'], limit: 4 }
    const first = await pageLoad()
    first.absorb([ONE], [NOTE])
    await first.flush()
    first.close()

    const reload = await pageLoad()
    // The catch-up finds three more first records under the id; the list now holds as many as the read's limit.
    const { limit: _limit, ...reconciled } = ONE
    reload.caughtUp(ONE, reconciled, [SAME, event(30842, [['d', 'note']]), event(30851, [['d', 'note']])], [], reload.held(ONE)!, performance.now())
    assert.equal(answerFromCopy(reload, [ONE]), null)
  })

  it('negative control: a limit below one first record per form and file is not remembered', async () => {
    const first = await pageLoad()
    first.absorb([{ ...SET, limit: 3 }], [NOTE, ISSUE])
    await first.flush()
    first.close()

    const reload = await pageLoad()
    assert.equal(answerFromCopy(reload, [{ ...SET, limit: 3 }]), null)
  })
})

/**
 * SPD-5 — Ship lists every issue by pages of the relay's whole limit, stepping `until` back until the list ends.
 * One such page may be cut, so the copy keeps none; the reader that walked every page says the list is whole.
 */
describe('a list read paged to its end', () => {
  // A relay whose limit is 2 first records, so three projects take two pages.
  async function smallPageLoad(): Promise<EventSnapshot> {
    const snapshot = createEventSnapshot({ storage: indexedDbSnapshotStorage(device), scope: SCOPE, version: 1, timers: still, relayMaxLimit: 2 })
    await snapshot.ready
    return snapshot
  }
  const THIRD = event(30850, [['d', 'third'], ['title', 'Third']])
  const PAGE = { kinds: [30850], limit: 2, fields: 'newest' }
  const EVERY = { kinds: [30850], fields: 'newest' }

  it('answers the whole list on the next page load, with every page’s files and their changes', async () => {
    const first = await smallPageLoad()
    first.absorb([PAGE], [THIRD, ROADMAP])
    first.absorb([{ ...PAGE, until: ROADMAP.created_at }], [PLAN, RENAMED])
    first.keepWholeList(PAGE, [THIRD, ROADMAP, PLAN, RENAMED])
    await first.flush()
    first.close()

    const reload = await smallPageLoad()
    assert.deepEqual(answerFromCopy(reload, [EVERY]), newestFirst([THIRD, ROADMAP, PLAN, RENAMED]))
  })

  it('negative control: the same pages, never said to be whole, leave the list to the relay', async () => {
    const first = await smallPageLoad()
    first.absorb([PAGE], [THIRD, ROADMAP])
    first.absorb([{ ...PAGE, until: ROADMAP.created_at }], [PLAN, RENAMED])
    await first.flush()
    first.close()

    const reload = await smallPageLoad()
    assert.equal(answerFromCopy(reload, [EVERY]), null)
  })

  it('one page that came back short is not the whole list: the relay leaves deleted files out of a page', async () => {
    const first = await smallPageLoad()
    first.absorb([PAGE], [PLAN, RENAMED])
    await first.flush()
    first.close()

    const reload = await smallPageLoad()
    assert.equal(answerFromCopy(reload, [PAGE]), null)
    assert.equal(answerFromCopy(reload, [EVERY]), null)
  })

  it('negative control: a page the relay filled may be cut, and is not answered', async () => {
    const first = await smallPageLoad()
    first.absorb([PAGE], [THIRD, ROADMAP])
    await first.flush()
    first.close()

    const reload = await smallPageLoad()
    assert.equal(answerFromCopy(reload, [PAGE]), null)
    assert.equal(answerFromCopy(reload, [EVERY]), null)
  })

  it('keeps the whole list when the next read’s first page comes back full, before its reader has paged to the end', async () => {
    const first = await smallPageLoad()
    first.keepWholeList(PAGE, [THIRD, ROADMAP, PLAN, RENAMED])
    await first.flush()
    // The next reload's first page, cut by the relay's limit; the tab closes before the rest of the list is read.
    first.absorb([PAGE], [THIRD, ROADMAP])
    await first.flush()
    first.close()

    const reload = await smallPageLoad()
    assert.deepEqual(answerFromCopy(reload, [EVERY]), newestFirst([THIRD, ROADMAP, PLAN, RENAMED]))
  })

  it('a file the next whole list leaves out (deleted) is gone from the answer', async () => {
    const first = await smallPageLoad()
    first.keepWholeList(PAGE, [THIRD, ROADMAP, PLAN, RENAMED])
    first.keepWholeList(PAGE, [THIRD, PLAN, RENAMED])
    await first.flush()
    first.close()

    const reload = await smallPageLoad()
    assert.deepEqual(answerFromCopy(reload, [EVERY]), newestFirst([THIRD, PLAN, RENAMED]))
  })
})

/** The layout before 0.19, one row per event, as a device that ran an older build holds it. */
async function oldLayout(scope: string, stored: { event: SignedEvent; seenAt: number }[], lists: Record<string, string[]> = {}): Promise<void> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the fake's database, typed loosely for a raw write
  const db = await new Promise<any>((resolve) => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const req = device.open('estiva-snapshot', 1) as any
    req.onupgradeneeded = () => {
      req.result.createObjectStore('events', { keyPath: ['scope', 'id'] }).createIndex('scope', 'scope')
      req.result.createObjectStore('meta', { keyPath: 'scope' })
    }
    req.onsuccess = () => resolve(req.result)
  })
  const tx = db.transaction(['events', 'meta'], 'readwrite')
  for (const s of stored) tx.objectStore('events').put({ scope, id: s.event.id, ...s })
  tx.objectStore('meta').put({ scope, version: 1, filters: [], whole: [], lists })
  await new Promise((resolve) => (tx.oncomplete = resolve))
}

const change = (put: { event: SignedEvent; seenAt: number }[], remove: string[] = [], epoch = 0) => ({
  version: 1,
  epoch,
  put,
  remove,
  filters: [],
  whole: [],
})

describe('the copy kept in blocks (0.19)', () => {
  it('a copy kept one row per event by an older build is there on the next page load, and its old database is gone', async () => {
    await oldLayout(SCOPE, [{ event: PLAN, seenAt: 1 }, { event: RENAMED, seenAt: 2 }], { list: [PLAN.id] })

    const read = await indexedDbSnapshotStorage(device).load(SCOPE)
    assert.deepEqual(read.record?.events.map((s) => s.event.id).sort(), [PLAN.id, RENAMED.id].sort())
    assert.deepEqual(read.record?.lists, { list: [PLAN.id] })
    assert.equal(device.databases.has('estiva-snapshot'), false)

    // Moved, not only read: the next load reads it from the blocks.
    const again = await indexedDbSnapshotStorage(device).load(SCOPE)
    assert.equal(again.record?.events.length, 2)
  })

  it('two tabs opened at once on an old-layout copy both get the whole copy (a browser restoring its tabs)', async () => {
    await oldLayout(SCOPE, [{ event: PLAN, seenAt: 1 }, { event: RENAMED, seenAt: 2 }], { list: [PLAN.id] })

    // Tab B has found no copy in blocks yet; it reaches the old database only once tab A has moved and deleted it.
    let aDone!: () => void
    const aMoved = new Promise<void>((resolve) => (aDone = resolve))
    const tabB = {
      ...device,
      open(name: string, version: number) {
        if (name !== 'estiva-snapshot') return device.open(name, version)
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- a request handed on once the real one answers
        const req: any = { onsuccess: null, onerror: null, onupgradeneeded: null }
        void aMoved.then(() => {
          const real = device.open(name, version)
          real.onupgradeneeded = () => req.onupgradeneeded?.()
          real.onsuccess = () => ((req.result = real.result), req.onsuccess?.())
          real.onerror = () => ((req.error = real.error), req.onerror?.())
        })
        return req
      },
    }
    const b = indexedDbSnapshotStorage(tabB).load(SCOPE)
    const a = await indexedDbSnapshotStorage(device).load(SCOPE)
    aDone()
    for (const read of [a, await b]) {
      assert.deepEqual(read.record?.events.map((s) => s.event.id).sort(), [PLAN.id, RENAMED.id].sort())
      assert.deepEqual(read.record?.lists, { list: [PLAN.id] })
    }
  })

  it('a load is never held up by an older build’s tab keeping the old database open: it goes on without it', async () => {
    await oldLayout(SCOPE, [{ event: PLAN, seenAt: 1 }])
    // The old database's open waits behind that tab, and says so.
    const blocked = {
      ...device,
      open(name: string, version: number) {
        if (name !== 'estiva-snapshot') return device.open(name, version)
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- a request that only ever reports blocked
        const req: any = { onsuccess: null, onerror: null, onupgradeneeded: null, onblocked: null }
        queueMicrotask(() => req.onblocked?.())
        return req
      },
    }

    assert.deepEqual(await indexedDbSnapshotStorage(blocked).load(SCOPE), { epoch: 0, record: null })
  })

  it('a sign-out leaves nothing of a copy an older build kept, in either layout', async () => {
    await oldLayout(SCOPE, [{ event: PLAN, seenAt: 1 }])
    await indexedDbSnapshotStorage(device).clear()

    assert.equal((await indexedDbSnapshotStorage(device).load(SCOPE)).record, null)
    assert.equal(device.databases.has('estiva-snapshot'), false)
  })

  it('an old copy read before a sign-out in another tab is not written back after it', async () => {
    await oldLayout(SCOPE, [{ event: PLAN, seenAt: 1 }])
    // The load reads the sign-out count, then another tab signs out while it reads the old layout.
    const loading = indexedDbSnapshotStorage(device).load(SCOPE)
    await indexedDbSnapshotStorage(device).clear()
    await loading

    assert.equal((await indexedDbSnapshotStorage(device).load(SCOPE)).record, null)
  })

  it('two tabs saving events of the same block keep both, and a removal in one is not undone by the other', async () => {
    const a = indexedDbSnapshotStorage(device)
    const b = indexedDbSnapshotStorage(device)
    await a.load(SCOPE)
    await b.load(SCOPE)
    // Every id in this file starts with 0: one block.
    await a.save(SCOPE, change([{ event: PLAN, seenAt: 1 }]))
    await b.save(SCOPE, change([{ event: ROADMAP, seenAt: 1 }]))
    await a.save(SCOPE, change([], [PLAN.id]))

    const read = await indexedDbSnapshotStorage(device).load(SCOPE)
    assert.deepEqual(read.record?.events.map((s) => s.event.id), [ROADMAP.id])
  })

  it('a page whose files the copy let go says none was had and that data was let go, also after the next reload', async () => {
    const open = () => createEventSnapshot({ storage: indexedDbSnapshotStorage(device), scope: SCOPE, version: 1, timers: still, maxListedFiles: 1, noteHeldAtOpen: true })
    const one = (d: string) => ({ kinds: [30850], authors: [ME], '#d': [d], limit: 1, fields: 'newest' })
    const first = open()
    await first.ready
    first.absorb([one('plan')], [PLAN])
    await first.flush()
    const kept = open()
    const otherTab = open()
    await Promise.all([kept.ready, otherTab.ready])
    kept.noteAsked([one('plan')])
    assert.deepEqual(kept.heldAtOpen(), { had: 'all', letGo: false })
    kept.absorb([one('roadmap')], [ROADMAP])
    await kept.flush()
    // A tab open since before saves an event of its own: it does not unsay what this one let go.
    otherTab.absorb([TEAMS], [TEAM])
    await otherTab.flush()

    for (let reload = 0; reload < 2; reload++) {
      const again = open()
      await again.ready
      again.noteAsked([one('plan')])
      assert.deepEqual(again.heldAtOpen(), { had: 'none', letGo: true })
      again.absorb([one('roadmap')], [ROADMAP, RENAMED])
      await again.flush()
    }
  })

  it('a list whose events were trimmed is not one the copy had, until it is answered again', async () => {
    const open = () => createEventSnapshot({ storage: indexedDbSnapshotStorage(device), scope: SCOPE, version: 1, timers: still, maxEvents: 3, noteHeldAtOpen: true })
    const plans = { kinds: [30850], fields: 'newest' }
    const had = async (asked: Record<string, unknown>) => {
      const copy = open()
      await copy.ready
      copy.noteAsked([asked])
      return copy.heldAtOpen()
    }
    const first = open()
    await first.ready
    first.absorb([plans], [PLAN, RENAMED])
    await first.flush()
    assert.deepEqual(await had(plans), { had: 'all', letGo: false })

    const otherTab = open()
    await otherTab.ready
    first.absorb([TEAMS], [TEAM, event(39000, [['d', 'team-2']])])
    first.noteAsked([plans])
    assert.deepEqual(first.heldAtOpen(), { had: 'none', letGo: true }, 'trimmed on this page, then asked')
    await first.flush()
    assert.deepEqual(await had(plans), { had: 'none', letGo: true })
    // A tab open since before saves its lists, with the trimmed one as it knew it.
    otherTab.absorb([{ kinds: [30851], fields: 'newest' }], [])
    await otherTab.flush()
    assert.deepEqual(await had(plans), { had: 'none', letGo: true })
    first.absorb([plans], [PLAN])
    await first.flush()
    assert.deepEqual(await had(plans), { had: 'all', letGo: true })
  })

  it('a list whose events were all trimmed long ago is still not one the copy had', async () => {
    const open = () => createEventSnapshot({ storage: indexedDbSnapshotStorage(device), scope: SCOPE, version: 1, timers: still, maxEvents: 10, noteHeldAtOpen: true })
    const plans = { kinds: [30850], fields: 'newest' }
    const first = open()
    await first.ready
    first.absorb([plans], [PLAN, RENAMED])
    first.absorb([{ kinds: [9] }], Array.from({ length: 5_500 }, (_, i) => event(9, [['h', String(i)]])))
    await first.flush()
    first.absorb([{ kinds: [1] }], Array.from({ length: 5_500 }, (_, i) => event(1, [['h', String(i)]])))
    await first.flush()
    const again = open()
    await again.ready
    again.noteAsked([plans])
    assert.deepEqual(again.heldAtOpen(), { had: 'none', letGo: true })
  })

  it('a copy from before it said so has let data go when it is full, and files do not count as lists', async () => {
    const letGo = async (keys: number, maxLists: number) => {
      const lists = Object.fromEntries(Array.from({ length: keys }, (_, i) => [snapshotListKey({ kinds: [30850], authors: [ME], '#d': [`f${i}`], fields: 'newest' })!, []]))
      const storage = { load: async () => ({ epoch: 0, record: { version: 1, events: [], filters: [], lists } }), save: async () => {}, clear: async () => {} }
      const copy = createEventSnapshot({ storage, scope: SCOPE, version: 1, timers: still, maxLists, noteHeldAtOpen: true })
      await copy.ready
      return copy.heldAtOpen()?.letGo
    }
    assert.equal(await letGo(3, 3), true)
    assert.equal(await letGo(4, 3), false, 'written by 0.32, one key a file')
    assert.equal(await letGo(2, 3), false)
  })

  it('a question a wider answer covers is one the copy had', async () => {
    const open = () => createEventSnapshot({ storage: indexedDbSnapshotStorage(device), scope: SCOPE, version: 1, timers: still, noteHeldAtOpen: true })
    const first = open()
    await first.ready
    first.absorb([{ kinds: [39000], '#d': ['team-1', 'team-2'] }], [TEAM])
    await first.flush()
    const again = open()
    await again.ready
    again.noteAsked([{ kinds: [39000], '#d': ['team-1'] }])
    assert.equal(again.heldAtOpen()?.had, 'all')
  })

  it('negative control: a save after a sign-out writes nothing', async () => {
    const storage = indexedDbSnapshotStorage(device)
    await storage.load(SCOPE)
    await storage.clear()
    await storage.save(SCOPE, change([{ event: PLAN, seenAt: 1 }]))

    assert.equal((await indexedDbSnapshotStorage(device).load(SCOPE)).record, null)
  })
})
