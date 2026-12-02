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

  it('one page of the relay’s whole limit that came back short is the whole list, asked again either way', async () => {
    const first = await smallPageLoad()
    first.absorb([PAGE], [PLAN, RENAMED])
    await first.flush()
    first.close()

    const reload = await smallPageLoad()
    assert.deepEqual(answerFromCopy(reload, [PAGE]), newestFirst([PLAN, RENAMED]))
    assert.deepEqual(answerFromCopy(reload, [EVERY]), newestFirst([PLAN, RENAMED]))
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
