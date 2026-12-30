/**
 * 4fdfb448 — the reopen's catch-up from the copy, moved from Peek with its tests (THE-6, THE-9, THE-19, THE-22).
 *
 * The fake relay keeps its own events, answers a plain read as NIP-01 does, and answers a comparison with what the
 * copy lacks and what it holds that the relay no longer has. One catch-up for the whole file, as one page load.
 */
import { beforeEach, describe, it, mock } from 'node:test'
import assert from 'node:assert/strict'
import { isDeepStrictEqual } from 'node:util'
import type { ReconcileOutcome, SignedEvent } from '@estiva-app/protocol'
import { createCopyCatchUp, createEventSnapshot, matchesSnapshotFilter, memorySnapshotStorage, type SnapshotFilter } from '../dist/index.js'

const { catchUpFromCopy } = createCopyCatchUp({ speaksNip77: () => true })

const ME = 'a'.repeat(64)
let n = 0
function event(kind: number, tags: string[][], created_at: number): SignedEvent {
  n += 1
  return { id: n.toString(16).padStart(64, '0'), pubkey: ME, created_at, kind, tags, content: `e${n}`, sig: 'f'.repeat(128) }
}

const newestFirst = (a: SignedEvent, b: SignedEvent) => b.created_at - a.created_at || (a.id < b.id ? -1 : 1)
const without = ({ limit: _limit, fields: _fields, ...rest }: Record<string, unknown>) => rest as SnapshotFilter
/**
 * What a filter matches. A list read (`fields`) answers its first records and, for each, the changes whose `a` names
 * it (SPEC §6.13); a first record's own `a` tags name other files and never make it theirs.
 */
function matches(filter: Record<string, unknown>, e: SignedEvent): boolean {
  if (matchesSnapshotFilter(without(filter), e)) return true
  if (!('fields' in filter) || e.kind >= 30_000) return false
  const target = e.tags.find((tag) => tag[0] === 'a')?.[1]
  if (!target) return false
  const [kind, pubkey, d] = target.split(':')
  return matchesSnapshotFilter(without(filter), { ...e, kind: Number(kind), pubkey, tags: [['d', d]] })
}

/** A relay holding `events`: it answers a plain read, and a catch-up by comparing what the copy holds. */
function fakeRelay(events: SignedEvent[]) {
  const plain: Record<string, unknown>[][] = []
  const reconciled: SnapshotFilter[] = []
  const answer = (filters: Record<string, unknown>[]) => {
    const out = new Map<string, SignedEvent>()
    for (const filter of filters) {
      const matched = events.filter((e) => matches(filter, e)).sort(newestFirst)
      // A list's `limit` counts its first records; their changes come with them.
      const firsts = matched.filter((e) => matchesSnapshotFilter(without(filter), e))
      const kept = typeof filter.limit === 'number' ? firsts.slice(0, filter.limit) : firsts
      const keptAt = new Set(kept.map((e) => `${e.kind}:${e.pubkey}:${e.tags.find((t) => t[0] === 'd')?.[1]}`))
      const changes = matched.filter((e) => !firsts.includes(e) && keptAt.has(e.tags.find((t) => t[0] === 'a')?.[1] ?? ''))
      for (const e of [...kept, ...changes]) out.set(e.id, e)
    }
    return [...out.values()]
  }
  return {
    plain,
    reconciled,
    /** Plain reads that were not a fetch by id. */
    asked: () => plain.filter((filters) => !filters.every((f) => 'ids' in f)),
    fetchedIds: () => plain.filter((filters) => filters.every((f) => 'ids' in f)).flatMap((filters) => filters.flatMap((f) => f.ids as string[])),
    ask: mock.fn(async (filters: Record<string, unknown>[]) => {
      plain.push(filters)
      return { ok: true, events: answer(filters) }
    }),
    reconcile: mock.fn(async (filter: SnapshotFilter, held: readonly { id: string }[]): Promise<ReconcileOutcome> => {
      reconciled.push(filter)
      const set = new Set(events.filter((e) => matches(filter, e)).map((e) => e.id))
      const holds = new Set(held.map((h) => h.id))
      return { ok: true, need: [...set].filter((id) => !holds.has(id)), have: [...holds].filter((id) => !set.has(id)) }
    }),
  }
}

async function copyHolding(filters: Record<string, unknown>[], events: SignedEvent[]) {
  const copy = createEventSnapshot({ storage: memorySnapshotStorage(), scope: 'test', version: 1 })
  await copy.ready
  copy.absorb(filters as SnapshotFilter[], events)
  return copy
}

const options = (relay: ReturnType<typeof fakeRelay>, keep = mock.fn()) => ({
  relayUrl: 'wss://relay',
  speaksNip77: () => true,
  reconcile: relay.reconcile,
  ask: relay.ask,
  keep,
})

describe('a reopen catches a question up from the copy (THE-6)', () => {
  const room = 'room-1'
  const asked = [{ kinds: [9], '#h': [room] }]

  it('downloads only the message that arrived while Peek was closed, and answers the whole room', async () => {
    const before = Array.from({ length: 20 }, (_, i) => event(9, [['h', room]], 1_000 + i))
    const copy = await copyHolding(asked, before)
    const arrived = event(9, [['h', room]], 2_000)
    const relay = fakeRelay([...before, arrived])

    const answer = await catchUpFromCopy(copy, asked, options(relay))

    assert.deepEqual(relay.asked(), [])
    assert.deepEqual(relay.fetchedIds(), [arrived.id])
    assert.equal(answer?.ok, true)
    assert.deepEqual(answer?.events.map((e) => e.id), [arrived, ...before.slice().reverse()].map((e) => e.id))
  })

  it('leaves out a message deleted while Peek was closed, and the copy no longer holds it', async () => {
    const before = Array.from({ length: 20 }, (_, i) => event(9, [['h', room]], 1_000 + i))
    const copy = await copyHolding(asked, before)
    const [deleted, ...kept] = before
    const relay = fakeRelay(kept)

    const answer = await catchUpFromCopy(copy, asked, options(relay))

    assert.ok(!(answer?.events.map((e) => e.id))?.includes(deleted.id))
    assert.equal((answer?.events)?.length, 19)
    assert.ok(!(copy.held(asked[0] as SnapshotFilter)?.map((e) => e.id))?.includes(deleted.id))
  })

  it('drops a whole team the person can no longer read', async () => {
    const before = Array.from({ length: 20 }, (_, i) => event(9, [['h', room]], 1_000 + i))
    const copy = await copyHolding(asked, before)
    const relay = fakeRelay([])

    const answer = await catchUpFromCopy(copy, asked, options(relay))

    assert.deepEqual(answer, { ok: true, events: [] })
    assert.deepEqual(copy.held(asked[0] as SnapshotFilter), [])
  })

  it("catches up a hundred files' comments as one question, each still answered to its own limit", async () => {
    const files = Array.from({ length: 100 }, (_, i) => `30851:${ME}:issue-${i}`)
    const perFile = files.map((a) => ({ kinds: [1111], '#a': [a], limit: 200 }))
    const comments = files.flatMap((a, i) => [event(1111, [['a', a]], 1_000 + i), event(1111, [['a', a]], 1_500 + i)])
    const copy = await copyHolding(perFile, comments)
    const fresh = event(1111, [['a', files[7]]], 3_000)
    const relay = fakeRelay([...comments, fresh])

    const answer = await catchUpFromCopy(copy, perFile, options(relay))

    assert.equal(relay.reconcile.mock.callCount(), 1)
    assert.equal((relay.reconciled[0]['#a'] as unknown[]).length, 100)
    assert.deepEqual(relay.asked(), [])
    assert.deepEqual(relay.fetchedIds(), [fresh.id])
    assert.equal((answer?.events)?.length, 201)
  })

  it("answers each packed file only its newest events up to its limit when one grew past it while away", async () => {
    const files = [`30851:${ME}:one`, `30851:${ME}:two`]
    const perFile = files.map((a) => ({ kinds: [1111], '#a': [a], limit: 10 }))
    const held = files.flatMap((a) => Array.from({ length: 9 }, (_, i) => event(1111, [['a', a]], 1_000 + i)))
    const copy = await copyHolding(perFile, held)
    const flood = Array.from({ length: 5 }, (_, i) => event(1111, [['a', files[0]]], 2_000 + i))
    const relay = fakeRelay([...held, ...flood])

    const answer = await catchUpFromCopy(copy, perFile, options(relay))

    const first = answer!.events.filter((e) => e.tags[0][1] === files[0])
    assert.equal((first)?.length, 10)
    assert.deepEqual(first.slice(0, 5).map((e) => e.id), flood.slice().reverse().map((e) => e.id))
    assert.equal((answer!.events.filter((e) => e.tags[0][1] === files[1]))?.length, 9)
  })

  it('asks a packed file that grew by hundreds while away by its window, never downloading all of it', async () => {
    const files = [`30851:${ME}:one`, `30851:${ME}:two`]
    const perFile = files.map((a) => ({ kinds: [1111], '#a': [a], limit: 10 }))
    const held = files.flatMap((a) => Array.from({ length: 9 }, (_, i) => event(1111, [['a', a]], 1_000 + i)))
    const copy = await copyHolding(perFile, held)
    const flood = Array.from({ length: 500 }, (_, i) => event(1111, [['a', files[0]]], 2_000 + i))
    const relay = fakeRelay([...held, ...flood])

    const answer = await catchUpFromCopy(copy, perFile, options(relay))

    assert.deepEqual(relay.fetchedIds(), [])
    const first = answer!.events.filter((e) => e.tags[0][1] === files[0])
    assert.deepEqual(first.map((e) => e.id), flood.slice(-10).reverse().map((e) => e.id))
    assert.equal((answer!.events.filter((e) => e.tags[0][1] === files[1]))?.length, 9)
  })

  it("catches up forty files' newest comment as one question when none had one, downloading only the comment made while Peek was closed (THE-22)", async () => {
    // The Desk's topic activity asks each listed file for its newest comment; on Miky's Desk 372 of 407 answer nothing.
    const files = Array.from({ length: 40 }, (_, i) => `30851:${ME}:issue-${i}`)
    const newest = files.map((a) => ({ kinds: [1111], '#A': [a], limit: 1 }))
    const copy = await copyHolding(newest, [])
    const fresh = event(1111, [['A', files[3]]], 3_000)
    const relay = fakeRelay([fresh])

    const answer = await catchUpFromCopy(copy, newest, options(relay))

    assert.equal(relay.reconcile.mock.callCount(), 1)
    assert.equal((relay.reconciled[0]['#A'] as unknown[]).length, 40)
    assert.deepEqual(relay.asked(), [])
    assert.deepEqual(relay.fetchedIds(), [fresh.id])
    assert.deepEqual(answer?.events.map((e) => e.id), [fresh.id])
  })

  it('asks a question the copy holds too little of as before, beside the catch-up, and keeps its answer', async () => {
    const before = Array.from({ length: 20 }, (_, i) => event(9, [['h', room]], 1_000 + i))
    const profile = { kinds: [0], authors: [ME] }
    const copy = await copyHolding(asked, before)
    const relay = fakeRelay([...before, event(0, [], 500)])
    const keep = mock.fn()

    const answer = await catchUpFromCopy(copy, [...asked, profile], options(relay, keep))

    assert.deepEqual(relay.asked(), [[profile]])
    assert.ok(
      keep.mock.calls.some((call) => {
        const [filters, events] = call.arguments as unknown as [unknown, SignedEvent[]]
        return isDeepStrictEqual(filters, [profile]) && events.length === 1 && events[0].kind === 0
      }),
    )
    assert.equal((answer?.events)?.length, 21)
  })

  it('a list whose comparison is refused, answered by a read sent earlier, does not bring back a file a newer answer left out', async () => {
    const file = (d: string, at: number) => event(30851, [['d', d]], at)
    const files = Array.from({ length: 40 }, (_, i) => file(`f${i}`, 1_000 + i))
    const list = { kinds: [30851], authors: [ME], '#d': files.map((_, i) => `f${i}`), fields: 'newest' }
    const sent = performance.now()
    const copy = await copyHolding([], [])
    // Newer than the read on its way: the first file is gone.
    copy.absorb([list], files.slice(1), { asked: sent + 0.001, arrived: sent + 0.002 })
    const relay = fakeRelay(files)

    await catchUpFromCopy(copy, [list], {
      ...options(relay),
      keep: (filters: SnapshotFilter[], events: SignedEvent[], asked: number) => copy.absorb(filters, events, { asked, arrived: performance.now() }),
      reconcile: async () => ({ ok: false, reason: 'refused', message: 'restricted' }),
      ask: async (filters: Record<string, unknown>[]) => ({ ...(await relay.ask(filters)), askedAt: sent }),
    } as unknown as Parameters<typeof catchUpFromCopy>[2])

    assert.equal(relay.asked().length, 1)
    assert.ok(!(copy.held(list) ?? []).some((e) => e.id === files[0]!.id))
  })

  describe("the workspace's project list (SPEC §6.13), which lists each team's projects (THE-11)", () => {
    const projectList = { fields: 'newest', kinds: [30850] }
    const project = (i: number, at: number) => event(30850, [['d', `p${i}`], ['buzz-channel', `team-${i % 3}`]], at)

    it('downloads none of it again on a reopen with nothing new, and answers every project', async () => {
      const projects = Array.from({ length: 20 }, (_, i) => project(i, 1_000 + i))
      const copy = await copyHolding([projectList], projects)
      const relay = fakeRelay(projects)

      const answer = await catchUpFromCopy(copy, [projectList], options(relay))

      assert.deepEqual(relay.asked(), [])
      assert.deepEqual(relay.fetchedIds(), [])
      assert.deepEqual(relay.reconciled, [projectList])
      assert.deepEqual(answer?.events.map((e) => e.id).sort(), projects.map((e) => e.id).sort())
    })

    it('downloads only a project made while Peek was closed, and lists it with the rest', async () => {
      const projects = Array.from({ length: 20 }, (_, i) => project(i, 1_000 + i))
      const copy = await copyHolding([projectList], projects)
      const made = project(20, 2_000)
      const relay = fakeRelay([...projects, made])

      const answer = await catchUpFromCopy(copy, [projectList], options(relay))

      assert.deepEqual(relay.asked(), [])
      assert.deepEqual(relay.fetchedIds(), [made.id])
      assert.ok((answer?.events.map((e) => e.id))?.includes(made.id))
      assert.equal((answer?.events)?.length, 21)
    })

    it('leaves out a project deleted while Peek was closed', async () => {
      const projects = Array.from({ length: 20 }, (_, i) => project(i, 1_000 + i))
      const copy = await copyHolding([projectList], projects)
      const [gone, ...kept] = projects
      const relay = fakeRelay(kept)

      const answer = await catchUpFromCopy(copy, [projectList], options(relay))

      assert.deepEqual(relay.asked(), [])
      assert.ok(!(answer?.events.map((e) => e.id))?.includes(gone.id))
      assert.equal((answer?.events)?.length, 19)
    })

    it("catches each team's file list up as it was asked, never as one list of both teams", async () => {
      const lists = ['team-a', 'team-b'].map((team) => ({ fields: 'newest', kinds: [30850], '#h': [team] }))
      const files = lists.flatMap((list) =>
        Array.from({ length: 20 }, (_, i) => event(30850, [['d', `${list['#h'][0]}-${i}`], ['h', list['#h'][0]]], 1_000 + i)),
      )
      const copy = createEventSnapshot({ storage: memorySnapshotStorage(), scope: 'test', version: 1 })
      await copy.ready
      for (const list of lists) copy.absorb([list as SnapshotFilter], files.filter((e) => e.tags[1][1] === list['#h'][0]))
      const relay = fakeRelay(files)

      const answer = await catchUpFromCopy(copy, lists, options(relay))

      assert.deepEqual(relay.asked(), [])
      for (const list of lists) assert.ok(relay.reconciled.some((filter) => isDeepStrictEqual(filter, list)))
      assert.equal((relay.reconciled)?.length, 2)
      assert.equal((answer?.events)?.length, 40)
    })
  })

  /*
    A team's listing asks the newest version of each file it shows, one list per file (`#d`, `limit` 1), all in one
    read: as Miky on 28 Nov a reopened team read 164 KB of them in full, each list holding one file, too few to catch
    up alone (THE-19).
  */
  describe("a team's listing, one list per file it shows (THE-19)", () => {
    const d = (i: number) => `file-${i}`
    const perFile = Array.from({ length: 30 }, (_, i) => ({ fields: 'newest', kinds: [30840], authors: [ME], '#d': [d(i)], limit: 1 }))
    const version = (i: number, at: number) => event(30840, [['d', d(i)]], at)

    it('downloads only the file that changed while Peek was closed, and answers every file at its newest', async () => {
      const files = perFile.map((_, i) => version(i, 1_000 + i))
      const copy = await copyHolding(perFile, files)
      const edited = version(7, 3_000)
      const relay = fakeRelay([...files.filter((_, i) => i !== 7), edited])

      const answer = await catchUpFromCopy(copy, perFile, options(relay))

      assert.deepEqual(relay.asked(), [])
      assert.equal(relay.reconcile.mock.callCount(), 1)
      assert.deepEqual(relay.fetchedIds(), [edited.id])
      assert.equal((answer?.events)?.length, 30)
      assert.ok((answer?.events.map((e) => e.id))?.includes(edited.id))
      assert.ok(!(answer?.events.map((e) => e.id))?.includes(files[7].id))
    })

    it('catches up a list of three files too, downloading none of them again', async () => {
      const few = perFile.slice(0, 3)
      const files = few.map((_, i) => version(i, 1_000 + i))
      const copy = await copyHolding(few, files)
      const relay = fakeRelay(files)

      const answer = await catchUpFromCopy(copy, few, options(relay))

      assert.deepEqual(relay.asked(), [])
      assert.deepEqual(relay.fetchedIds(), [])
      assert.equal((answer?.events)?.length, 3)
    })

    it('asks the lists of files the copy never held as before', async () => {
      const files = perFile.map((_, i) => version(i, 1_000 + i))
      const copy = await copyHolding([], [])
      const relay = fakeRelay(files)

      assert.equal(await catchUpFromCopy(copy, perFile, options(relay)), null)
      assert.equal(relay.reconcile.mock.callCount(), 0)
    })
  })

  describe('a read of many lists of other kinds and authors, as the Desk asks its files on a reopen (THE-22)', () => {
    const OTHER = 'b'.repeat(64)
    const topicList = (i: number) => ({ fields: 'newest', kinds: [30840], authors: [ME], '#d': [`topic-${i}`], limit: 1 })
    const issueList = (i: number) => ({ fields: 'newest', kinds: [30851], authors: [OTHER], '#d': [`issue-${i}`], limit: 1 })
    const lists = [0, 1, 2].flatMap((i) => [topicList(i), issueList(i)])
    const topic = (i: number) => event(30840, [['d', `topic-${i}`]], 1_000 + i)
    // An issue's first record names its topic: that never makes it the topic's.
    const issue = (i: number) => ({ ...event(30851, [['d', `issue-${i}`], ['a', `30840:${ME}:topic-${i}`]], 1_100 + i), pubkey: OTHER })
    const change = (i: number, at: number) => event(1851, [['a', `30851:${OTHER}:issue-${i}`], ['field', 'status']], at)

    async function reopen() {
      const topics = [0, 1, 2].map(topic)
      const issues = [0, 1, 2].map(issue)
      const held = change(1, 1_200)
      const copy = createEventSnapshot({ storage: memorySnapshotStorage(), scope: 'test', version: 1 })
      await copy.ready
      // Each list as the relay answered it on the visit before.
      for (const i of [0, 1, 2]) {
        copy.absorb([topicList(i) as SnapshotFilter], [topics[i]])
        copy.absorb([issueList(i) as SnapshotFilter], i === 1 ? [issues[i], held] : [issues[i]])
      }
      return { copy, topics, issues, held }
    }

    it('catches them all up as one question, downloading only what changed while Peek was closed', async () => {
      const { copy, topics, issues, held } = await reopen()
      const moved = change(2, 2_000)
      // While Peek was closed: issue 2 moved, and topic 0 was deleted.
      const relay = fakeRelay([...topics.slice(1), ...issues, held, moved])

      const answer = await catchUpFromCopy(copy, lists, options(relay))

      assert.equal(relay.reconcile.mock.callCount(), 1)
      assert.deepEqual(relay.asked(), [])
      assert.deepEqual(relay.fetchedIds(), [moved.id])
      const ids = answer?.events.map((e) => e.id)
      for (const id of [...topics.slice(1), ...issues, held, moved].map((e) => e.id)) assert.ok(ids?.includes(id))
      assert.ok(!(ids)?.includes(topics[0].id))
    })

    it('leaves each list in the copy holding only its own file and changes', async () => {
      const { copy, topics, issues, held } = await reopen()
      const moved = change(2, 2_000)
      const relay = fakeRelay([...topics.slice(1), ...issues, held, moved])

      await catchUpFromCopy(copy, lists, options(relay))

      const holds = (list: Record<string, unknown>) => (copy.held(list as SnapshotFilter) ?? []).map((e) => e.id).sort()
      assert.deepEqual(holds(issueList(2)), [issues[2].id, moved.id].sort())
      assert.deepEqual(holds(issueList(1)), [issues[1].id, held.id].sort())
      assert.deepEqual(holds(topicList(1)), [topics[1].id])
      assert.deepEqual(holds(topicList(0)), [])
    })

    it("compares once more when the person's quota refused it, never downloading the lists in full (THE-15)", async () => {
      const { copy, topics, issues, held } = await reopen()
      const relay = fakeRelay([...topics, ...issues, held])
      relay.reconcile.mock.mockImplementationOnce(async () => ({ ok: false, reason: 'refused', message: 'rate-limited: quota exceeded' }))

      const answer = await catchUpFromCopy(copy, lists, options(relay))

      assert.equal(relay.reconcile.mock.callCount(), 2)
      assert.deepEqual(relay.asked(), [])
      assert.deepEqual(relay.fetchedIds(), [])
      assert.equal((answer?.events)?.length, 7)
    })

    it('asks each list as it was put when the relay will not compare them together', async () => {
      const { copy, topics, issues, held } = await reopen()
      const relay = fakeRelay([...topics, ...issues, held])
      relay.reconcile.mock.mockImplementationOnce(async () => ({ ok: false, reason: 'refused', message: 'invalid: too many kinds' }))

      const answer = await catchUpFromCopy(copy, lists, options(relay))

      assert.deepEqual(relay.asked(), [lists])
      assert.equal((answer?.events)?.length, 7)
    })
  })

  it('asks a list cut by its limit plainly, though the copy holds the whole list: files past the cut are not its answer', async () => {
    const whole = { fields: 'newest', kinds: [9], '#h': [room] }
    const before = Array.from({ length: 20 }, (_, i) => event(9, [['h', room]], 1_000 + i))
    const copy = await copyHolding([whole], before)
    const relay = fakeRelay(before)

    assert.equal(await catchUpFromCopy(copy, [{ ...whole, limit: 10 }], options(relay)), null)
    assert.equal(relay.reconcile.mock.callCount(), 0)
  })

  it("asks a list read the copy never answered plainly: its events alone do not say what it lists", async () => {
    const before = Array.from({ length: 20 }, (_, i) => event(9, [['h', room]], 1_000 + i))
    const copy = await copyHolding(asked, before)
    const relay = fakeRelay(before)
    const list = { fields: 'newest', kinds: [9], '#h': [room] }

    assert.equal(await catchUpFromCopy(copy, [list], options(relay)), null)
    assert.equal(relay.reconcile.mock.callCount(), 0)
  })

  it('leaves every question to be asked as before when the relay does not speak NIP-77', async () => {
    const before = Array.from({ length: 20 }, (_, i) => event(9, [['h', room]], 1_000 + i))
    const copy = await copyHolding(asked, before)
    const relay = fakeRelay(before)

    assert.equal(await catchUpFromCopy(copy, asked, { ...options(relay), speaksNip77: () => false }), null)
    assert.equal(relay.reconcile.mock.callCount(), 0)
    assert.equal(relay.ask.mock.callCount(), 0)
  })

  it("answers the relay's refusal when fetching what is missing is refused", async () => {
    const before = Array.from({ length: 20 }, (_, i) => event(9, [['h', room]], 1_000 + i))
    const copy = await copyHolding(asked, before)
    const relay = fakeRelay([...before, event(9, [['h', room]], 2_000)])
    relay.ask.mock.mockImplementation(async () => ({ ok: false, events: [], reason: 'restricted: not a member' }) as never)

    assert.deepEqual(await catchUpFromCopy(copy, asked, options(relay)), { ok: false, events: [], reason: 'restricted: not a member' })
  })
})

describe('a reopen asks first what is new, and compares in full after (THE-22)', () => {
  // A room of its own per test: a page load compares each team's roster once.
  let rooms = 0
  let room = ''
  let asked: Record<string, unknown>[] = []
  let rosterQ: Record<string, unknown> = {}
  beforeEach(() => {
    room = `room-q${++rooms}`
    asked = [{ kinds: [9], '#h': [room] }]
    rosterQ = { kinds: [39002], '#d': [room] }
  })
  // The room last had a whole answer at 5 000 s: what is newer, less the margin, is asked from 3 200 s.
  const quick = (later = mock.fn()) => ({ quickSince: () => 5_000, later, member: ME })
  // The room's roster, naming these people: compared in full before the room is asked quickly.
  const roster = (...members: string[]) => event(39002, [['d', room], ...members.map((p) => ['p', p])], 900)
  const notRoster = (filters: Record<string, unknown>[]) => !filters.some((f) => (f.kinds as number[])?.includes(39002))

  it('asks a room only for what is newer than its last whole answer, compares nothing now, and answers the whole room', async () => {
    const before = Array.from({ length: 20 }, (_, i) => event(9, [['h', room]], 1_000 + i))
    const copy = await copyHolding([...asked, rosterQ], [...before, roster(ME)])
    const arrived = event(9, [['h', room]], 4_500)
    const relay = fakeRelay([...before, arrived, roster(ME)])
    const later = mock.fn()

    const answer = await catchUpFromCopy(copy, asked, { ...options(relay), ...quick(later) })

    assert.deepEqual(relay.reconciled.filter((f) => notRoster([f])), [])
    assert.deepEqual(relay.plain.filter(notRoster), [[{ kinds: [9], '#h': [room], since: 3_200 }]])
    assert.deepEqual(answer?.events.map((e) => e.id), [arrived, ...before.slice().reverse()].map((e) => e.id))
    assert.ok((copy.held(asked[0] as SnapshotFilter)?.map((e) => e.id))?.includes(arrived.id))
    assert.ok(later.mock.calls.some((call) => isDeepStrictEqual(call.arguments, [asked])))
  })

  it('asks a question the copy answered with nothing in full, so an old issue in a team joined while away shows at once (SPD-6)', async () => {
    // Asked before and answered empty: the issue's team did not let them read it then.
    const issue = [{ kinds: [30851], '#d': [`${room}-issue`] }]
    const copy = await copyHolding(issue, [])
    // Added to the team while away: the issue is older than the last whole answer less the margin.
    const old = event(30851, [['d', `${room}-issue`], ['h', room]], 1_000)
    const relay = fakeRelay([old, roster(ME)])
    const later = mock.fn()

    const answer = await catchUpFromCopy(copy, issue, { ...options(relay), ...quick(later) })

    // Left to be asked as before (`null`), whole: never asked only for what is newer, which leaves the issue out.
    assert.equal(answer, null)
    assert.deepEqual(relay.asked(), [])
    assert.equal(later.mock.callCount(), 0)
  })

  it('shows nothing more of a team the person was removed from while Peek was closed', async () => {
    const before = Array.from({ length: 20 }, (_, i) => event(9, [['h', room]], 1_000 + i))
    const copy = await copyHolding([...asked, rosterQ], [...before, roster(ME)])
    // Removed: the roster no longer names them, and the relay leaves the team's messages out of their reads.
    const relay = fakeRelay([roster('b'.repeat(64))])
    const later = mock.fn()

    const answer = await catchUpFromCopy(copy, asked, { ...options(relay), ...quick(later), smallestHeld: 1 })

    assert.deepEqual(answer?.events.filter((e) => e.kind === 9), [])
    assert.deepEqual(copy.held(asked[0] as SnapshotFilter), [])
    assert.equal(later.mock.callCount(), 0)
  })

  it('compares a question spanning two teams in full when the person was removed from one of them, and shows nothing more of it', async () => {
    const kept = `${room}-kept`
    const both = [{ kinds: [9], '#h': [room, kept] }]
    const rosters = { kinds: [39002], '#d': [room, kept] }
    const keptRoster = event(39002, [['d', kept], ['p', ME]], 900)
    const left = Array.from({ length: 10 }, (_, i) => event(9, [['h', room]], 1_000 + i))
    const stays = Array.from({ length: 10 }, (_, i) => event(9, [['h', kept]], 1_000 + i))
    const copy = await copyHolding([...both, rosters], [...left, ...stays, roster(ME), keptRoster])
    // Removed from `room` only: its roster no longer names them, and the relay leaves its messages out.
    const relay = fakeRelay([...stays, roster('b'.repeat(64)), keptRoster])
    const later = mock.fn()

    const answer = await catchUpFromCopy(copy, both, { ...options(relay), ...quick(later), smallestHeld: 1 })

    assert.deepEqual(relay.plain.filter((filters) => filters.some((f) => 'since' in f)), [])
    assert.equal(later.mock.callCount(), 0)
    assert.deepEqual(
      answer?.events.filter((e) => e.kind === 9).map((e) => e.id).sort(),
      stays.map((e) => e.id).sort(),
    )
    assert.ok(!copy.held(both[0] as SnapshotFilter)?.some((e) => e.tags.some((t) => t[0] === 'h' && t[1] === room)))
  })

  it('compares a room at once when more arrived while away than its window shows, so no message is left out between', async () => {
    const window = [{ kinds: [9], '#h': [room], limit: 5 }]
    const before = Array.from({ length: 20 }, (_, i) => event(9, [['h', room]], 1_000 + i))
    const copy = await copyHolding([...window, rosterQ], [...before, roster(ME)])
    const arrived = Array.from({ length: 8 }, (_, i) => event(9, [['h', room]], 4_000 + i))
    const relay = fakeRelay([...before, ...arrived, roster(ME)])
    const later = mock.fn()

    const answer = await catchUpFromCopy(copy, window, { ...options(relay), ...quick(later), smallestHeld: 1 })

    assert.deepEqual(relay.reconciled.filter((f) => notRoster([f])).map((f) => f['#h']), [[room]])
    assert.deepEqual(answer?.events.map((e) => e.id), arrived.slice(-5).reverse().map((e) => e.id))
    assert.equal(later.mock.callCount(), 0)
  })

  it("compares who is in a team in full at once: a person removed from it stops seeing the team's roster", async () => {
    const roster = [{ kinds: [39002], '#d': ['team-q'] }]
    const members = event(39002, [['d', 'team-q']], 1_000)
    const copy = await copyHolding(roster, [members])
    const relay = fakeRelay([])
    const later = mock.fn()

    const answer = await catchUpFromCopy(copy, roster, { ...options(relay), ...quick(later), smallestHeld: 1 })

    assert.deepEqual(relay.reconciled.map((f) => f.kinds), [[39002]])
    assert.deepEqual(answer, { ok: true, events: [] })
    assert.equal(later.mock.callCount(), 0)
  })

  it('still shows a message deleted while Peek was closed, until the comparison after drops it', async () => {
    const before = Array.from({ length: 20 }, (_, i) => event(9, [['h', room]], 1_000 + i))
    const copy = await copyHolding([...asked, rosterQ], [...before, roster(ME)])
    const [deleted, ...kept] = before
    const relay = fakeRelay([...kept, roster(ME)])
    let after: Record<string, unknown>[] = []

    const first = await catchUpFromCopy(copy, asked, { ...options(relay), ...quick(mock.fn((filters) => (after = filters))) })
    assert.ok((first?.events.map((e) => e.id))?.includes(deleted.id))

    const compared = await catchUpFromCopy(copy, after, options(relay))
    assert.ok(!(compared?.events.map((e) => e.id))?.includes(deleted.id))
    assert.ok(!(copy.held(asked[0] as SnapshotFilter)?.map((e) => e.id))?.includes(deleted.id))
  })
})

describe('what the copy holds of a team the person is out of leaves it (LEAFO-7)', () => {
  const roster = (team: string, ...members: string[]) => event(39002, [['d', team], ...members.map((member) => ['p', member])], 5_000)
  const about = (team: string, access: string) => event(39000, [['d', team], [access]], 5_000)
  /** A page's text, which a reopen asks for only when the page itself is opened. */
  const text = (team: string) => event(1851, [['a', `30842:${ME}:page-of-${team}`], ['field', 'description'], ['h', team]], 1_000)
  const textOf = (page: SignedEvent) => ({ kinds: [1851], '#a': [page.tags[0][1]] })
  const mine = text('mine')
  const lost = text('lost')
  const open = text('open')
  const front = text('front')
  const relayNow = [mine, open, front, roster('mine', ME), roster('lost', 'b'.repeat(64)), roster('open'), roster('front'), about('lost', 'private'), about('open', 'public'), about('front', 'private')]
  const held = () => copyHolding([mine, lost, open, front].map(textOf), [mine, lost, open, front])
  const catchUp = () => createCopyCatchUp({ speaksNip77: () => true })

  it('drops a lost private team’s page text, which no question of the reopen covers, and keeps every page still readable', async () => {
    const copy = await held()
    const relay = fakeRelay(relayNow)

    const left = await catchUp().dropLostTeams(copy, { ...options(relay), member: ME })

    assert.deepEqual(left, { lost: ['lost'], again: false })
    assert.deepEqual(copy.held({ kinds: [1851] })?.map((e) => e.id).sort(), [mine, open, front].map((e) => e.id).sort())
  })

  it('drops a lost team’s listing and the reactions in it, which name no team, and keeps those of the person’s own', async () => {
    const listings = ['lost', 'mine'].map((team) => event(30890, [['d', team]], 1_000))
    const reactions = [lost, mine].map((to) => event(7, [['e', to.id]], 1_000))
    const everything = [lost, mine, ...listings, ...reactions]
    const copy = await copyHolding([{ kinds: [7, 1851, 30890] }], everything)
    const relay = fakeRelay([mine, listings[1], reactions[1], ...relayNow.filter((e) => e.kind >= 39000)])
    await catchUp().dropLostTeams(copy, { ...options(relay), member: ME })
    const left = new Set(copy.held({})?.map((e) => e.id))
    assert.deepEqual(everything.filter((e) => left.has(e.id)), [mine, listings[1], reactions[1]])
  })

  it('names a team another question had emptied before the refused comparison was made again', async () => {
    const copy = await copyHolding([textOf(lost)], [lost])
    const relay = fakeRelay(relayNow)
    const { dropLostTeams } = catchUp()
    const reconcile = async (...asked: Parameters<typeof relay.reconcile>): Promise<ReconcileOutcome> =>
      'ids' in asked[0] ? { ok: false, reason: 'refused', message: 'rate-limited: quota exceeded' } : relay.reconcile(...asked)
    assert.deepEqual(await dropLostTeams(copy, { ...options(relay), reconcile, member: ME }), { lost: [], again: true })
    copy.forget([lost.id])
    assert.deepEqual(await dropLostTeams(copy, { ...options(relay), member: ME }), { lost: ['lost'], again: false })
  })

  it('drops the text of a lost team the relay says nothing else about', async () => {
    const copy = await copyHolding([textOf(lost)], [lost])
    assert.deepEqual(await catchUp().dropLostTeams(copy, { ...options(fakeRelay([roster('lost', 'b'.repeat(64))])), member: ME }), { lost: ['lost'], again: false })
    assert.deepEqual(copy.held({ kinds: [1851] }) ?? [], [])
  })

  it('compares nothing by id for someone still in every team, or out of an open one only', async () => {
    const copy = await copyHolding([mine, open].map(textOf), [mine, open])
    const relay = fakeRelay(relayNow)

    assert.deepEqual(await catchUp().dropLostTeams(copy, { ...options(relay), member: ME }), { lost: [], again: false })
    assert.deepEqual(relay.reconciled.filter((filter) => 'ids' in filter), [])
  })

  it('drops nothing while the relay refuses to say who is in the teams, asks no more in its 5 s window, and drops once it answers', async (t) => {
    t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 })
    const copy = await held()
    const relay = fakeRelay(relayNow)
    const { dropLostTeams } = catchUp()
    const refused = mock.fn(async () => ({ ok: false, events: [], reason: 'rate-limited: quota exceeded' }))

    const whileRefused = () => dropLostTeams(copy, { ...options(relay), ask: refused, member: ME })
    assert.deepEqual(await whileRefused(), { lost: [], again: true })
    const asked = refused.mock.callCount()
    assert.deepEqual(await whileRefused(), { lost: [], again: true })
    assert.equal(refused.mock.callCount(), asked)
    assert.equal(copy.held({ kinds: [1851] })?.length, 4)

    t.mock.timers.tick(5_000)

    assert.deepEqual(await dropLostTeams(copy, { ...options(relay), member: ME }), { lost: ['lost'], again: false })
    assert.equal(copy.held({ kinds: [1851] })?.length, 3)
  })

  it('a refused comparison is waited out once, and one refused twice leaves the text for the next ask', async () => {
    const copy = await held()
    const relay = fakeRelay(relayNow)
    const { dropLostTeams } = catchUp()
    let refusals = 2
    const out: string[][] = []
    let hiddenBefore: number | undefined
    const reconcile = async (...asked: Parameters<typeof relay.reconcile>): Promise<ReconcileOutcome> => {
      if ('ids' in asked[0]) hiddenBefore ??= out.length
      return 'ids' in asked[0] && refusals-- > 0 ? { ok: false, reason: 'refused', message: 'rate-limited: quota exceeded' } : relay.reconcile(...asked)
    }

    assert.deepEqual(await dropLostTeams(copy, { ...options(relay), reconcile, member: ME }, (teams) => void out.push(teams)), { lost: [], again: true })
    // Refused to say which pages may be read, the relay has still said who is in the teams.
    assert.deepEqual(out.map((teams) => [...teams].sort()), [['front', 'lost']])
    // And the app heard it before the first comparison of their pages, which can be refused for a while.
    assert.equal(hiddenBefore, 1)
    refusals = 1
    assert.deepEqual(await dropLostTeams(copy, { ...options(relay), reconcile, member: ME }), { lost: ['lost'], again: false })
  })

  it('names the team whose pages left even when the relay refused to say about another', async () => {
    const many = Array.from({ length: 500 }, (_, i) => event(30842, [['d', `p${i}`], ['h', 'lost']], 1_000 + i))
    const other = text('other')
    const copy = await copyHolding([{ kinds: [30842], '#h': ['lost'] }, textOf(other)], [...many, other])
    const relay = fakeRelay([roster('lost'), roster('other'), about('lost', 'private'), about('other', 'private')])
    let compared = 0
    const reconcile = async (...asked: Parameters<typeof relay.reconcile>): Promise<ReconcileOutcome> =>
      'ids' in asked[0] && ++compared > 1 ? { ok: false, reason: 'refused', message: 'rate-limited: quota exceeded' } : relay.reconcile(...asked)

    assert.deepEqual(await catchUp().dropLostTeams(copy, { ...options(relay), reconcile, member: ME }), { lost: ['lost'], again: true })
  })

  it('a list that held a lost team’s pages is asked from the start again, so someone added back sees them all', async () => {
    const pages = ['mine', 'lost'].map((team) => event(30842, [['d', `page-${team}`], ['h', team]], 1_000))
    const both = { kinds: [30842], '#h': ['mine', 'lost'] }
    const copy = await copyHolding([both], pages)
    await catchUp().dropLostTeams(copy, { ...options(fakeRelay([pages[0], ...relayNow])), member: ME })

    const back = fakeRelay([...pages, roster('mine', ME), roster('lost', ME)])
    // `null`: the caller asks it whole, as on a first open, not only for what is newer than its last answer.
    assert.equal(await catchUp().catchUpFromCopy(copy, [both], { ...options(back), quickSince: () => 5_000, later: () => {}, member: ME }), null)
  })
})
