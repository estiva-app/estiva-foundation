/**
 * What Peek's reopen needed of `createCopyReads` beyond Ship's (7b1eb4c8): reads that answer a refusal and have a
 * lane, a catch-up on the open that first fills the copy, a list comparison that stands for a few seconds, and a set
 * the copy holds only in part.
 */
import { test, beforeEach, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import type { SignedEvent } from '@estiva-app/protocol'
import {
  allOrEach,
  createCaughtUpAt,
  createCopyReads,
  createDeviceCopy,
  memorySnapshotStorage,
  type CopyCatchUp,
  type LanedSocketReader,
} from '../dist/index.js'

const RELAY = 'https://relay.test'
const ME = 'a'.repeat(64)
const SOMEONE = 'b'.repeat(64)
const issue: SignedEvent = {
  id: '1'.repeat(64),
  kind: 30851,
  pubkey: ME,
  created_at: 1_800_000_000,
  tags: [['d', 'private-issue']],
  content: '',
  sig: '0'.repeat(128),
}
const filter = { kinds: [30851], authors: [ME] }
const whole = { ok: true, events: [issue] }

const page = new Map<string, string>()
const pageStorage = {
  getItem: (key: string) => page.get(key) ?? null,
  setItem: (key: string, value: string) => void page.set(key, value),
  removeItem: (key: string) => void page.delete(key),
}
const memory = () => createCaughtUpAt({ storageKey: 'app.caughtUpAt', storage: () => pageStorage })
/** Lets every promise due by now settle. */
const settle = () => new Promise<void>((resolve) => setImmediate(resolve))

beforeEach(() => page.clear())

type Compared = { ok: true; need: string[]; have: string[] } | { ok: false; reason: 'refused'; message: string }
const same: Compared = { ok: true, need: [], have: [] }
const readerThat = (compare: (lane: string) => Compared, can = () => true) =>
  ({
    canReconcile: can,
    reconcile: async (_relay: string, _filter: object, _held: object, _me: string, options: { lane: string }) => compare(options.lane),
  }) as unknown as LanedSocketReader

/** Copy reads over an engine a test writes; the comparison after a quick answer waits in `later`, run by hand. */
function reads(engine: CopyCatchUp['catchUpFromCopy'], setup: Partial<Parameters<typeof createCopyReads>[0]> = {}) {
  const later: (() => void)[] = []
  const kept: SignedEvent[][] = []
  const held = { answer: () => [issue] } as never
  const made = createCopyReads({
    copy: { toCatchUp: async () => held, isOpen: () => true, keep: (_filters, events) => void kept.push(events) },
    catchUp: { catchUpFromCopy: engine, dropLostTeams: async () => ({ lost: [], again: false }) } as unknown as CopyCatchUp,
    caughtUpAt: memory(),
    reader: () => readerThat(() => same),
    me: () => ME,
    timers: { setTimeout: (run) => later.push(run) },
    ...setup,
  })
  return { made, later, kept }
}

test('the open that first fills the copy catches up from it only for an app that asks', async () => {
  const copy = createDeviceCopy({
    storage: () => memorySnapshotStorage(),
    ownerStorage: () => pageStorage,
    ownerKey: 'app-device-copy-owner',
    version: 1,
    caughtUpAt: memory(),
    timers: { setTimeout: () => 0 },
  })
  copy.open(RELAY, ME)
  await settle()
  assert.equal(await copy.toCatchUp(RELAY, ME), null)
  assert.ok(await copy.toCatchUp(RELAY, ME, { firstOpen: true }))
  assert.equal(await copy.toCatchUp(RELAY, SOMEONE, { firstOpen: true }), null)
  void copy.clear()
  assert.equal(await copy.toCatchUp(RELAY, ME, { firstOpen: true }), null)
})

test('a refusal is the catch-up’s answer, and what the read throws is thrown as it is', async () => {
  const { made } = reads(async (_copy, filters, options) => options.ask(filters))
  const refused = { ok: false, events: [], reason: 'rate-limited: quota exceeded' }
  assert.deepEqual(await made.catchUp(RELAY, [filter], async () => refused), refused)
  const gone = new Error('nobody to sign')
  await assert.rejects(
    made.catchUp(RELAY, [filter], async () => Promise.reject(gone)),
    (error) => error === gone,
  )
})

test('no socket reader, or one that cannot compare, and the read is asked as before', async () => {
  const engine: CopyCatchUp['catchUpFromCopy'] = async () => whole
  assert.equal(await reads(engine, { reader: () => null }).made.catchUp(RELAY, [filter], async () => whole), null)
  const paused = { reader: () => readerThat(() => same, () => false) }
  assert.equal(await reads(engine, paused).made.catchUp(RELAY, [filter], async () => whole), null)
})

test('the comparison after a quick answer runs in the ahead lane, once, whatever lane the read had', async () => {
  const lanes: string[] = []
  const { made, later } = reads(
    async (_copy, filters, options) => {
      await options.reconcile(filters[0], [])
      const answer = await options.ask(filters)
      if (options.quickSince) options.later?.(filters)
      return answer
    },
    { reader: () => readerThat((lane) => (lanes.push(`compare ${lane}`), same)) },
  )
  await made.catchUp(RELAY, [filter], async (_filters, lane) => (lanes.push(`ask ${lane}`), whole))
  assert.deepEqual(lanes, ['compare click', 'ask click'])
  assert.equal(later.length, 1)
  later[0]()
  await settle()
  assert.deepEqual(lanes.slice(2), ['compare ahead', 'ask ahead'])
  assert.equal(later.length, 1)
})

test('a socket that cannot compare when the later comparison is due: the questions are asked as put, and the answer kept', async () => {
  let can = true
  let engine = 0
  const { made, later, kept } = reads(
    async (_copy, filters, options) => {
      engine++
      options.later?.(filters)
      return whole
    },
    { reader: () => readerThat(() => same, () => can) },
  )
  const asked: unknown[] = []
  await made.catchUp(RELAY, [filter], async (filters, lane) => (asked.push([filters, lane]), whole))
  can = false
  later[0]()
  await settle()
  assert.equal(engine, 1)
  assert.deepEqual(asked, [[[filter], 'ahead']])
  assert.deepEqual(kept, [[issue]])
})

/** A real copy, open for ME, and an engine that keeps what it asked plainly, as the package's does. */
async function overCopy() {
  const caughtUpAt = memory()
  const copy = createDeviceCopy({
    storage: () => memorySnapshotStorage(),
    ownerStorage: () => pageStorage,
    ownerKey: 'app-device-copy-owner',
    version: 1,
    caughtUpAt,
    // Idle at once, so what is kept is in the copy by the time a test looks.
    timers: { setTimeout: (run) => (run(), 0) },
  })
  copy.open(RELAY, ME)
  await settle()
  const made = reads(
    async (_copy, filters, options) => {
      const answer = await options.ask(filters)
      options.keep(filters, answer.events, Date.now())
      if (options.quickSince) options.later?.(filters)
      return answer
    },
    { copy, caughtUpAt },
  )
  return { copy, caughtUpAt, ...made }
}

test('another person’s copy opened while a catch-up is on the wire: the answer is not kept in it, nor noted', async () => {
  const { copy, caughtUpAt, made } = await overCopy()
  let answer = (_: typeof whole) => {}
  const asked = made.catchUp(RELAY, [filter], () => new Promise((resolve) => (answer = resolve)), { firstOpen: true })
  await settle()
  copy.open(RELAY, SOMEONE)
  await settle()
  const noted = caughtUpAt.caughtUpNoted()
  answer(whole)
  await asked
  await settle()
  assert.equal(await copy.read([filter]), null)
  assert.equal(caughtUpAt.caughtUpNoted(), noted)
})

test('the same answer with the same person’s copy still open is kept', async () => {
  const { copy, made } = await overCopy()
  await made.catchUp(RELAY, [filter], async () => whole, { firstOpen: true })
  await settle()
  assert.deepEqual(await copy.read([filter]), [issue])
})

test('another person’s copy opened, or a sign-out, before the later comparison is due: nothing more is asked', async () => {
  for (const leave of ['switch', 'sign out']) {
    page.clear()
    const { copy, made, later } = await overCopy()
    let asked = 0
    await made.catchUp(RELAY, [filter], async () => (asked++, whole), { firstOpen: true })
    if (leave === 'switch') copy.open(RELAY, SOMEONE)
    else void copy.clear()
    later[0]()
    await settle()
    assert.equal(asked, 1, leave)
  }
})

test('another person’s copy opened while the later comparison asks: its answer is not kept there', async () => {
  let can = true
  let open = true
  let answer = (_: typeof whole) => {}
  const kept: SignedEvent[][] = []
  const held = { answer: () => [issue] } as never
  const { made, later } = reads(
    async (_copy, filters, options) => (options.later?.(filters), whole),
    {
      copy: { toCatchUp: async () => held, isOpen: () => open, keep: (_filters, events) => void kept.push(events) },
      reader: () => readerThat(() => same, () => can),
    },
  )
  await made.catchUp(RELAY, [filter], () => new Promise((resolve) => (answer = resolve)))
  can = false
  later[0]()
  await settle()
  open = false
  answer(whole)
  await settle()
  assert.deepEqual(kept, [])
})

test('one comparison of a file list stands for the same list at the same versions; not across a write, a lane or a refusal', async () => {
  let compared = 0
  const asked: (number | undefined)[] = []
  let writes = 0
  let outcome: Compared = same
  let lane: 'click' | 'ahead' = 'click'
  let question: Record<string, unknown> = { kinds: [30851], '#a': ['x', 'y'], fields: ['title'] }
  let held = [{ id: issue.id, created_at: 1 }]
  const { made } = reads(
    async (_copy, _filters, options) => {
      asked.push((await options.reconcile(question, held)).askedAt)
      return whole
    },
    { reader: () => readerThat(() => (compared++, outcome)), listStandsMs: 5_000, writes: () => writes },
  )
  const ask = () => made.catchUp(RELAY, [filter], async () => whole, { lane: () => lane })
  await Promise.all([ask(), ask()])
  question = { fields: ['title'], '#a': ['y', 'x'], kinds: [30851] }
  await ask()
  assert.equal(compared, 1)
  assert.ok(typeof asked[0] === 'number' && asked.every((when) => when === asked[0]), 'each says when the relay was asked')
  held = [{ id: issue.id, created_at: 2 }]
  await ask()
  assert.equal(compared, 2, 'the copy moved on')
  writes++
  await ask()
  assert.equal(compared, 3, 'a write from this tab')
  lane = 'ahead'
  await ask()
  assert.equal(compared, 4, 'another lane')
  outcome = { ok: false, reason: 'refused', message: '' }
  writes++
  await ask()
  await ask()
  assert.equal(compared, 6, 'a refusal is asked again')
  outcome = same
  question = { kinds: [30851] }
  await ask()
  await ask()
  assert.equal(compared, 8, 'only a file list')
})

test('by default every comparison is asked', async () => {
  let compared = 0
  const { made } = reads(
    async (_copy, _filters, options) => {
      await options.reconcile({ kinds: [30851], fields: ['title'] }, [])
      return whole
    },
    { reader: () => readerThat(() => (compared++, same)) },
  )
  await made.catchUp(RELAY, [filter], async () => whole)
  await made.catchUp(RELAY, [filter], async () => whole)
  assert.equal(compared, 2)
})

test('a set the copy holds in part answers each item it holds; a lone miss and any other error are thrown', async () => {
  const miss = new Error('not in the copy')
  const missed = (error: unknown) => error === miss
  const read = async (items: readonly string[]): Promise<Record<string, string>> => {
    if (items.includes('broken')) throw new Error('a bug')
    if (items.includes('lacked')) throw miss
    return Object.fromEntries(items.map((item) => [item, 'held']))
  }
  assert.deepEqual(await allOrEach(['a', 'b'], read, missed), { a: 'held', b: 'held' })
  assert.deepEqual(await allOrEach(['a', 'lacked', 'b'], read, missed), { a: 'held', b: 'held' })
  await assert.rejects(allOrEach(['lacked'], read, missed), missed)
  await assert.rejects(allOrEach(['a', 'broken'], read, missed), /a bug/)
})

test('the app is told once a page load of the teams the person is out of, and asked again only when the relay could not say, once its window has passed', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 })
  const said = [{ lost: ['one'], again: true }, { lost: ['two'], again: false }, { lost: ['never-asked'], again: false }]
  const told: string[][] = []
  const { made } = reads(async () => whole, {
    catchUp: { catchUpFromCopy: async () => whole, dropLostTeams: async () => said.shift()! } as unknown as CopyCatchUp,
    lostTeams: (teams) => void told.push(teams),
  })
  const read = async () => {
    await made.catchUp(RELAY, [filter], async () => whole)
    await settle()
  }
  await read()
  await read()
  assert.deepEqual(told, [['one']])
  t.mock.timers.tick(5_000)
  await read()
  t.mock.timers.tick(60_000)
  await read()
  assert.deepEqual(told, [['one'], ['two']])
})

/** An engine that compares as the catch-up does: a refusal for the allowance is compared once more, then asked whole. */
const comparing: CopyCatchUp['catchUpFromCopy'] = async (_copy, filters, options) => {
  let outcome = await options.reconcile(filter, [])
  if (!outcome.ok && /quota exceeded/.test(outcome.message)) outcome = await options.reconcile(filter, [])
  return outcome.ok ? whole : options.ask(filters)
}

/** Reads beside another app that keeps the relay refusing until `answersAt`; the clock moves only by the waits. */
function refusedReads(
  t: TestContext,
  copy: { answer(): unknown; isOpen(): boolean } = { answer: () => [issue], isOpen: () => true },
  engine: CopyCatchUp['catchUpFromCopy'] = comparing,
) {
  t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 })
  const relay = { answersAt: 0 }
  const held = { answer: copy.answer } as never
  const { made } = reads(engine, {
    copy: { toCatchUp: async () => held, isOpen: copy.isOpen, keep: () => {} },
    reader: () => readerThat(() => (Date.now() < relay.answersAt ? { ok: false, reason: 'refused', message: 'rate-limited: quota exceeded; retry in 2s' } : same)),
    timers: { setTimeout: (run, ms) => (t.mock.timers.tick(ms), run()) },
  })
  const read = async () => {
    const from = Date.now()
    let downloads = 0
    await made.catchUp(RELAY, [filter], async () => (downloads++, whole))
    // The comparison in the background, too.
    await settle()
    return { downloads, waited: Date.now() - from }
  }
  return { relay, read }
}

test('a read on screen from the copy waits for the relay’s next window instead of downloading the whole question', async (t) => {
  const { relay, read } = refusedReads(t)
  relay.answersAt = Date.now() + 12_000
  assert.deepEqual(await read(), { downloads: 0, waited: 12_000 })
})

test('refused for 30 s, a read is downloaded whole, once', async (t) => {
  const { relay, read } = refusedReads(t)
  relay.answersAt = Infinity
  assert.deepEqual(await read(), { downloads: 1, waited: 30_000 })
})

test('the comparison in the background after a quick answer waits out the refusals too, and downloads nothing', async (t) => {
  // On screen or not: a background comparison keeps nobody waiting.
  const copy = { answer: () => null, isOpen: () => true }
  const { relay, read } = refusedReads(t, copy, async (held, filters, options) => {
    if (!options.quickSince) return comparing(held, filters, options)
    options.later?.(filters)
    return whole
  })
  // Refused from the background comparison's start, 20 s after the quick answer, for 12 s.
  relay.answersAt = Date.now() + 32_000
  assert.deepEqual(await read(), { downloads: 0, waited: 32_000 })
})

test('a view with nothing on screen yet does not wait out the refusals', async (t) => {
  const { relay, read } = refusedReads(t, { answer: () => null, isOpen: () => true })
  relay.answersAt = Infinity
  assert.deepEqual(await read(), { downloads: 1, waited: 0 })
})

test('a question asked again on the same page, as when someone just commented, does not wait out the refusals', async (t) => {
  const { relay, read } = refusedReads(t)
  assert.deepEqual(await read(), { downloads: 0, waited: 0 })
  relay.answersAt = Infinity
  assert.deepEqual(await read(), { downloads: 1, waited: 0 })
})

test('signing out ends the wait', async (t) => {
  let signedOutAt = Infinity
  const { relay, read } = refusedReads(t, { answer: () => [issue], isOpen: () => Date.now() < signedOutAt })
  relay.answersAt = Infinity
  signedOutAt = Date.now() + 3_000
  assert.equal((await read()).waited, 3_000)
})

test('the app stops drawing a team before the relay has compared its pages, and draws again what it still returns', async () => {
  const told: string[][] = []
  let compared = () => {}
  const { made } = reads(async () => whole, {
    catchUp: {
      catchUpFromCopy: async () => whole,
      dropLostTeams: async (_held: unknown, _options: unknown, out: (teams: string[]) => void) => {
        out(['lost', 'named-on-a-page'])
        await new Promise<void>((done) => (compared = done))
        return { lost: ['lost'], again: false }
      },
    } as unknown as CopyCatchUp,
    outOfTeams: (teams) => void told.push(teams),
  })
  await made.catchUp(RELAY, [filter], async () => whole)
  await settle()
  assert.deepEqual(told, [['lost', 'named-on-a-page']])
  compared()
  await settle()
  assert.deepEqual(told, [['lost', 'named-on-a-page'], ['lost']])
})

test('who is in which team is read plainly after a refusal, not waited for, so a lost team is not drawn meanwhile', async () => {
  let compared = 0
  let downloads = 0
  const rosters = { kinds: [39002], '#d': ['one'] }
  const { made } = reads(async (_copy, filters, options) => ((await options.reconcile(rosters, [])).ok ? whole : options.ask(filters)), {
    reader: () => readerThat(() => (compared++, { ok: false, reason: 'refused', message: 'rate-limited: quota exceeded; retry in 2s' })),
    // A wait for the relay's next window would never end here.
    timers: { setTimeout: () => assert.fail('waited') },
  })
  assert.deepEqual(await made.catchUp(RELAY, [rosters], async () => (downloads++, whole)), whole)
  assert.deepEqual([compared, downloads], [1, 1])
})

test('a team hidden by a refused try is drawn again when the next try finds the person back in it', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 })
  const told: string[][] = []
  let tries = 0
  const { made } = reads(async () => whole, {
    catchUp: {
      catchUpFromCopy: async () => whole,
      dropLostTeams: async (_held: unknown, _options: unknown, tell: (teams: string[]) => void) => {
        if (++tries > 1) return { lost: [], again: false }
        tell(['back'])
        return { lost: [], again: true }
      },
    } as unknown as CopyCatchUp,
    outOfTeams: (teams) => void told.push(teams),
  })
  for (let read = 0; read < 2; read += 1) {
    await made.catchUp(RELAY, [filter], async () => whole)
    await settle()
    t.mock.timers.tick(5_000)
  }
  assert.deepEqual(told, [['back'], []])
})

test('a team already dropped stays undrawn when the rest is tried again', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_800_000_000_000 })
  const told: string[][] = []
  const tries = [{ out: ['one', 'two'], lost: ['one'], again: true }, { out: ['two'], lost: ['two'], again: false }]
  const { made } = reads(async () => whole, {
    catchUp: {
      catchUpFromCopy: async () => whole,
      dropLostTeams: async (_held: unknown, _options: unknown, tell: (teams: string[]) => void) => {
        const { out, ...result } = tries.shift()!
        tell(out)
        return result
      },
    } as unknown as CopyCatchUp,
    outOfTeams: (teams) => void told.push(teams),
  })
  for (let read = 0; read < 2; read += 1) {
    await made.catchUp(RELAY, [filter], async () => whole)
    await settle()
    t.mock.timers.tick(5_000)
  }
  assert.deepEqual(told, [['one', 'two'], ['one', 'two'], ['one', 'two']])
})

test('another copy opened in the same page load has its lost teams dropped too', async () => {
  const copies = [{ answer: () => [issue] }, { answer: () => [issue] }] as never[]
  let opened = 0
  const told: string[][] = []
  const { made } = reads(async () => whole, {
    copy: { toCatchUp: async () => copies[opened]!, isOpen: () => true, keep: () => {} },
    catchUp: { catchUpFromCopy: async () => whole, dropLostTeams: async (held: never) => ({ lost: [`lost-${copies.indexOf(held)}`], again: false }) } as unknown as CopyCatchUp,
    lostTeams: (teams) => void told.push(teams),
  })
  for (; opened < 2; opened += 1) {
    await made.catchUp(RELAY, [filter], async () => whole)
    await settle()
  }
  assert.deepEqual(told, [['lost-0'], ['lost-1']])
})

test('another person’s copy open by the time the teams are known: the app is told nothing', async () => {
  let open = true
  const told: string[][] = []
  const { made } = reads(async () => whole, {
    copy: { toCatchUp: async () => ({ answer: () => [issue] }) as never, isOpen: () => open, keep: () => {} },
    catchUp: { catchUpFromCopy: async () => whole, dropLostTeams: async () => ((open = false), { lost: ['lost-team'], again: false }) } as unknown as CopyCatchUp,
    lostTeams: (teams) => void told.push(teams),
  })
  await made.catchUp(RELAY, [filter], async () => whole)
  await settle()
  assert.deepEqual(told, [])
})
