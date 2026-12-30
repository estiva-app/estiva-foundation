/**
 * `createDeviceCopy` and what is built on it — the code around an app's copy on the device, one version for Peek,
 * Ship and Leaf (e52a0229): every answer kept for the person signed in, nothing outliving their sign-in, a screen
 * answered from the copy alone.
 */
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { secretKeySigner, type SignedEvent } from '@estiva-app/protocol'
import {
  copyFirst,
  createCaughtUpAt,
  createCopyReads,
  createCopyRelay,
  createDeviceCopy,
  DEVICE_COPY_CLEARING,
  DEVICE_COPY_SIGNED_OUT,
  ListReadRelay,
  memorySnapshotStorage,
  NotInCopy,
  snapshotScope,
  type CopyCatchUp,
  type DeviceCopyPageRead,
  type LanedSocketReader,
  type SnapshotStorage,
} from '../dist/index.js'

const RELAY = 'https://relay.test'
const ME = 'a'.repeat(64)
const SOMEONE = 'b'.repeat(64)
const OWNER_KEY = 'app-device-copy-owner'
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

/** The page's localStorage: where the device remembers whose copy it holds. */
const page = new Map<string, string>()
const pageStorage = {
  getItem: (key: string) => page.get(key) ?? null,
  setItem: (key: string, value: string) => void page.set(key, value),
  removeItem: (key: string) => void page.delete(key),
}
/** Idle slots the copy asked for, run by {@link idle}. */
let idleQueue: (() => void)[] = []
const idle = () => {
  const due = idleQueue
  idleQueue = []
  for (const run of due) run()
}
/** Lets every promise due by now settle. */
const settle = () => new Promise<void>((resolve) => setImmediate(resolve))

let forgotten: { signOut: boolean }[] = []
let pageRead: DeviceCopyPageRead | undefined
let marks: string[] = []

function app(options: { answersOpens?: boolean; noteHeldAtOpen?: boolean } = {}) {
  const caughtUpAt = createCaughtUpAt({ storageKey: 'app.caughtUpAt', storage: () => pageStorage })
  return createDeviceCopy({
    storage: () => memorySnapshotStorage(),
    ownerStorage: () => pageStorage,
    ownerKey: OWNER_KEY,
    version: 1,
    caughtUpAt,
    forget: (why) => void forgotten.push(why),
    answersOpens: options.answersOpens,
    noteHeldAtOpen: options.noteHeldAtOpen,
    pageRead: () => pageRead,
    dropPageRead: () => void (pageRead = undefined),
    mark: (step) => void marks.push(step),
    whenIdle: (run) => void idleQueue.push(run),
    // A read waits for the stored copy only: its own wait never ends in a test.
    timers: { setTimeout: () => 0 },
  })
}

/** Keep `events` for `filters` and write them to `storage`, as a page that then reloads. */
async function keptBy(copy: ReturnType<typeof app>, storage: SnapshotStorage, pubkey = ME, events = [issue], filters: Record<string, unknown>[] = [filter]) {
  copy.resetForTest(storage)
  copy.open(RELAY, pubkey)
  await settle()
  copy.keep(filters, events)
  idle()
  copy.resetForTest(storage) // a reload: the copy is written as the page leaves
  await settle()
  // The first open on a device that knew no owner wiped what it held: from here on, only what the test does.
  forgotten = []
}

beforeEach(() => {
  page.clear()
  idleQueue = []
  forgotten = []
  pageRead = undefined
  marks = []
})

test('keeps what the relay answered, and a new page signed in as the same person reads it', async () => {
  const copy = app()
  const storage = memorySnapshotStorage()
  await keptBy(copy, storage)
  assert.equal(storage.records.size, 1)
  copy.open(RELAY, ME)
  assert.deepEqual(await copy.read([filter]), [issue])
})

test('a different person signing in wipes the previous person’s copy before reading theirs, and what else names them', async () => {
  const copy = app()
  const storage = memorySnapshotStorage()
  await keptBy(copy, storage)
  copy.open(RELAY, SOMEONE)
  assert.equal(await copy.read([filter]), null)
  assert.equal(storage.records.size, 0)
  assert.deepEqual(forgotten, [{ signOut: false }])
  assert.equal(page.get(OWNER_KEY), snapshotScope(RELAY, SOMEONE))
})

test('the same person signing in again keeps their copy and forgets nothing', async () => {
  const copy = app()
  const storage = memorySnapshotStorage()
  await keptBy(copy, storage)
  copy.open(RELAY, ME)
  await settle()
  assert.equal(storage.records.size, 1)
  assert.deepEqual(forgotten, [])
})

test('a wipe for a different person that fails leaves the device marked as clearing, and the next page wipes again', async () => {
  const copy = app()
  const storage = memorySnapshotStorage()
  await keptBy(copy, storage)
  copy.resetForTest({ ...storage, clear: () => Promise.reject(new Error('quota')) })
  copy.open(RELAY, SOMEONE)
  await settle()
  assert.equal(page.get(OWNER_KEY), DEVICE_COPY_CLEARING)
  assert.equal(storage.records.size, 1)

  copy.resetForTest(storage)
  copy.open(RELAY, SOMEONE)
  await settle()
  assert.equal(storage.records.size, 0)
})

test('a sign-out whose wipe never finished is wiped by the next page, even for the same person', async () => {
  const copy = app()
  const storage = memorySnapshotStorage()
  await keptBy(copy, storage)
  page.set(OWNER_KEY, DEVICE_COPY_SIGNED_OUT)
  copy.open(RELAY, ME)
  assert.equal(await copy.read([filter]), null)
  assert.equal(storage.records.size, 0)
})

test('a page with nobody signed in keeps nothing', async () => {
  const copy = app()
  const storage = memorySnapshotStorage()
  copy.resetForTest(storage)
  copy.keep([filter], [issue])
  idle()
  copy.resetForTest(storage)
  await settle()
  assert.equal(storage.records.size, 0)
})

test('signing out empties it, forgets what else names the person, and an answer arriving afterwards is not kept', async () => {
  const copy = app()
  const storage = memorySnapshotStorage()
  await keptBy(copy, storage)
  copy.open(RELAY, ME)
  await copy.clear()
  copy.keep([filter], [issue])
  copy.open(RELAY, ME)
  idle()
  copy.resetForTest(storage)
  await settle()
  assert.equal(storage.records.size, 0)
  assert.equal(page.get(OWNER_KEY), DEVICE_COPY_SIGNED_OUT)
  assert.deepEqual(forgotten, [{ signOut: true }])
})

test('an answer waiting for an idle moment when the sign-out comes is dropped, not saved after the wipe', async () => {
  const copy = app()
  const storage = memorySnapshotStorage()
  copy.resetForTest(storage)
  copy.open(RELAY, ME)
  await settle()
  copy.keep([filter], [issue])
  await copy.clear()
  idle()
  await settle()
  assert.equal(storage.records.size, 0)
})

test('another tab signing out: this tab wipes too and stops keeping; any other write to the page’s storage leaves it', async () => {
  const copy = app()
  const storage = memorySnapshotStorage()
  await keptBy(copy, storage)
  copy.open(RELAY, ME)
  copy.followWipeElsewhere({ key: OWNER_KEY, newValue: 'someone-else-scope' })
  copy.followWipeElsewhere({ key: 'app.token', newValue: DEVICE_COPY_SIGNED_OUT })
  assert.equal(copy.leaving(), false)
  assert.deepEqual(await copy.read([filter]), [issue])

  copy.followWipeElsewhere({ key: OWNER_KEY, newValue: DEVICE_COPY_SIGNED_OUT })
  await settle()
  copy.keep([filter], [issue])
  idle()
  assert.equal(storage.records.size, 0)
  assert.equal(await copy.read([filter]), null)
})

test('opened signed out after a sign-out that may not have finished, the storage is cleared again', async () => {
  const copy = app()
  const storage = memorySnapshotStorage()
  await keptBy(copy, storage)
  copy.wipeIfSignedOut()
  await settle()
  assert.equal(storage.records.size, 1, 'negative control: a device whose owner is a person keeps the copy')
  page.set(OWNER_KEY, DEVICE_COPY_SIGNED_OUT)
  copy.wipeIfSignedOut()
  await settle()
  assert.equal(storage.records.size, 0)
})

test('the page-open timing is told how much of the page the copy had: none on a first visit, all on a reopen, some when a file is new', async () => {
  const copy = app({ noteHeldAtOpen: true })
  const storage = memorySnapshotStorage()
  copy.resetForTest(storage)
  copy.open(RELAY, ME)
  await settle()
  const [plan, roadmap] = ['plan', 'roadmap'].map((d, i) => ({ ...issue, id: String(i + 2).repeat(64), kind: 30850, tags: [['d', d]] }))
  const files = (...names: string[]) => ({ kinds: [30850], authors: [ME], '#d': names, limit: names.length, fields: 'newest' })
  copy.keep([filter], [issue])
  copy.keep([files('plan')], [plan!])
  idle()
  // Asked again within the visit: learnt since the page opened, so still not what the copy had.
  copy.keep([files('plan')], [plan!])
  assert.deepEqual(copy.heldAtOpen(), { had: 'none', letGo: false })

  const reopen = async () => {
    copy.resetForTest(storage)
    await settle()
    copy.open(RELAY, ME)
    await settle()
  }
  await reopen()
  await copy.read([filter])
  copy.keep([files('plan')], [plan!])
  assert.deepEqual(copy.heldAtOpen(), { had: 'all', letGo: false })
  copy.keep([files('roadmap')], [roadmap!])
  assert.deepEqual(copy.heldAtOpen(), { had: 'all', letGo: false }, 'what is asked once the page was ready is not its own')
  await reopen()
  copy.keep([files('plan', 'pricing')], [plan!])
  assert.deepEqual(copy.heldAtOpen(), { had: 'some', letGo: false })
  void copy.clear()
  assert.equal(copy.heldAtOpen(), undefined)
})

test('a listing read page by page counts as what the copy had only when the copy kept it', async () => {
  const copy = app({ noteHeldAtOpen: true })
  const storage = memorySnapshotStorage()
  const all = { kinds: [30850], fields: 'newest' }
  const plan = { ...issue, id: '2'.repeat(64), kind: 30850, tags: [['d', 'plan']] }
  const read = () => {
    copy.keep([{ ...all, limit: 1000 }], [plan])
    copy.keepWholeList({ ...all, limit: 1000 }, [plan])
  }
  copy.resetForTest(storage)
  for (const had of ['none', 'all']) {
    copy.open(RELAY, ME)
    await settle()
    read()
    assert.equal(copy.heldAtOpen()?.had, had)
    idle()
    copy.resetForTest(storage)
    await settle()
  }
})

test('a page still waiting for the relay counts in what the copy had, beside the lists it was answered', async () => {
  const copy = app({ noteHeldAtOpen: true })
  const storage = memorySnapshotStorage()
  const sidebar = { kinds: [30850], fields: 'newest' }
  copy.resetForTest(storage)
  copy.open(RELAY, ME)
  await settle()
  copy.keep([sidebar], [])
  idle()

  for (const page of [{ kinds: [30851], '#d': ['one'], fields: 'newest' }, { kinds: [30851], fields: 'newest' }]) {
    copy.resetForTest(storage)
    await settle()
    copy.open(RELAY, ME)
    await settle()
    const never = { fetch: () => new Promise<never>(() => {}) }
    const relay = new ListReadRelay(RELAY, secretKeySigner('1'.repeat(64)), never as unknown as ConstructorParameters<typeof ListReadRelay>[2])
    relay.onAsked = copy.noteAsked
    copy.keep([sidebar], [])
    void relay.queryAll([page])
    await settle()
    assert.equal(copy.heldAtOpen()?.had, 'some')
  }
})

test('the page-open timing is told nothing was kept on a first open, something on the reopen, and nothing once a sign-out began', async () => {
  const copy = app()
  const storage = memorySnapshotStorage()
  copy.resetForTest(storage)
  assert.equal(copy.keptAtOpen(), undefined)
  copy.open(RELAY, ME)
  await settle()
  assert.equal(copy.keptAtOpen(), false)
  assert.equal(copy.wasKept(), false)
  assert.equal(await copy.toCatchUp(RELAY, ME), null, 'a first open reads from the relay as before')
  copy.keep([filter], [issue])
  idle()
  copy.resetForTest(storage)
  await settle()

  copy.open(RELAY, ME)
  await settle()
  assert.equal(copy.keptAtOpen(), true)
  assert.equal(copy.wasKept(), true)
  assert.notEqual(await copy.toCatchUp(RELAY, ME), null)
  assert.equal(await copy.toCatchUp(RELAY, SOMEONE), null, 'never another person’s copy')
  void copy.clear()
  assert.equal(copy.keptAtOpen(), undefined)
  assert.deepEqual(marks.slice(0, 2), ['open', 'loaded'])
})

test('a read of a file’s text is answered by its last answer only for an app that asks for it', async () => {
  const opened = { kinds: [30851], authors: [ME], '#d': ['private-issue'], fields: 'newest', text: true }
  for (const answersOpens of [true, false]) {
    const copy = app({ answersOpens })
    const storage = memorySnapshotStorage()
    await keptBy(copy, storage, ME, [issue], [opened])
    copy.open(RELAY, ME)
    assert.deepEqual(await copy.read([opened]), answersOpens ? [issue] : null)
  }
})

test('a file saved since it was last opened is read from the copy with the change that saved it, not as it was then (LFB-38)', async () => {
  const address = `30851:${ME}:private-issue`
  const saved = (id: string, at: number, a = address) =>
    ({ id: id.repeat(64), pubkey: ME, kind: 1851, created_at: at, tags: [['a', a], ['field', 'description'], ['value', '']], content: '', sig: '' }) as unknown as SignedEvent
  const opened = { kinds: [30851], authors: [ME], '#d': ['private-issue'], fields: 'newest', text: true }
  const copy = app({ answersOpens: true })
  const storage = memorySnapshotStorage()
  copy.resetForTest(storage)
  copy.open(RELAY, ME)
  await settle()
  const before = saved('b', 100)
  copy.keep([opened], [issue, before])
  // The save comes back in the team's re-read, a question that is not the file's own; another file's comes with it.
  const after = saved('c', 200)
  copy.keep([{ kinds: [1851], '#h': ['team'], since: 150 }], [after, saved('d', 210, `30851:${ME}:another`)])
  idle()
  copy.resetForTest(storage)
  await settle()

  copy.open(RELAY, ME)
  const ids = (await copy.read([opened]))?.map((event) => event.id).sort()
  assert.deepEqual(ids, [issue.id, before.id, after.id].sort())
})

test('a list paged to its end answers the same list from the copy whole', async () => {
  const list = { kinds: [30851], authors: [ME], fields: 'newest' }
  const copy = app()
  const storage = memorySnapshotStorage()
  copy.resetForTest(storage)
  copy.open(RELAY, ME)
  await settle()
  assert.equal(await copy.read([list]), null)
  copy.keepWholeList(list, [issue])
  idle()
  assert.deepEqual(await copy.read([list]), [issue])
})

test('the person’s own plaintexts are held with the copy and gone at sign-out', async () => {
  const copy = app()
  copy.resetForTest(memorySnapshotStorage())
  const blob = { ...issue, kind: 30078, content: 'ciphertext' }
  copy.open(RELAY, ME)
  await settle()
  copy.keep([{ kinds: [30078], authors: [ME] }], [blob])
  idle()
  copy.keepPlaintext('ciphertext', 'the text')
  assert.equal(copy.plaintextOf('ciphertext'), 'the text')
  await copy.clear()
  assert.equal(copy.plaintextOf('ciphertext'), undefined)
})

/** What a page's own script reads for `pubkey` before the app loads: the rows a page that kept `issue` wrote. */
async function bootRead(copy: ReturnType<typeof app>, pubkey: string): Promise<DeviceCopyPageRead> {
  const kept = memorySnapshotStorage()
  await keptBy(copy, kept)
  const scope = snapshotScope(RELAY, ME)
  const { events, lists, ...rest } = kept.records.get(scope)!
  const meta = { scope, ...rest, listsText: JSON.stringify(lists ?? {}) }
  const blocks = [{ scope, n: 0, text: JSON.stringify(events) }]
  copy.resetForTest(memorySnapshotStorage()) // a reload, its own storage empty: only the boot read holds the copy
  return { scope: snapshotScope(RELAY, pubkey), read: Promise.resolve({ meta, blocks }) as DeviceCopyPageRead['read'] }
}

test('the copy read while the page boots answers the reopen for the person signing in again, and leaves the page', async () => {
  const copy = app()
  pageRead = await bootRead(copy, ME)
  copy.readEarly()
  assert.equal(pageRead, undefined)
  copy.open(RELAY, ME)
  assert.deepEqual(await copy.read([filter]), [issue])
})

test('a boot read is never handed to anyone else: not read for the owner, or the owner is not who signs in', async () => {
  const copy = app()
  pageRead = await bootRead(copy, SOMEONE)
  copy.readEarly()
  copy.open(RELAY, ME)
  assert.equal(await copy.read([filter]), null)

  pageRead = await bootRead(copy, ME)
  copy.readEarly()
  copy.open(RELAY, SOMEONE)
  assert.equal(await copy.read([filter]), null)

  pageRead = await bootRead(copy, ME)
  copy.readEarly()
  page.set(OWNER_KEY, snapshotScope(RELAY, SOMEONE)) // another tab signed in as somebody else meanwhile
  copy.open(RELAY, SOMEONE)
  assert.equal(await copy.read([filter]), null)
})

test('the copy as a relay answers what it holds, and refuses the rest whole, noting what it missed', async () => {
  const copy = app()
  const storage = memorySnapshotStorage()
  await keptBy(copy, storage)
  copy.open(RELAY, ME)
  const missed: Record<string, unknown>[][] = []
  const relay = createCopyRelay((filters) => copy.read(filters), missed)
  assert.deepEqual(await relay.query([filter]), [issue])
  const other = { kinds: [30850], authors: [ME] }
  await assert.rejects(relay.query([filter, other]), NotInCopy)
  assert.deepEqual(missed, [[filter, other]])
  await assert.rejects(relay.publish(issue as never))
})

test('the copy as a relay answers a times read from the rows the app keeps, and refuses one it does not hold', async () => {
  const row = { a: `30851:${ME}:i1`, created_at: 1, h: null, changes: [] }
  const asked = { fields: 'times', kinds: [30851], '#d': ['i1'] }
  const missed: Record<string, unknown>[][] = []
  const relay = createCopyRelay(async () => null, missed, (filters) => (filters[0] === asked ? [row] : null))
  assert.deepEqual(await relay.queryTimes([asked]), [row])
  const other = { ...asked, '#d': ['i2'] }
  await assert.rejects(relay.queryTimes([other]), NotInCopy)
  assert.deepEqual(missed, [[other]])
  // An app that keeps no times rows hears nothing, as before.
  assert.deepEqual(await createCopyRelay(async () => null).queryTimes([asked]), [])
})

test('an app’s relay keeps every answer it is given and every list it paged to its end, never part of a list', async () => {
  const copy = app()
  copy.resetForTest(memorySnapshotStorage())
  copy.open(RELAY, ME)
  await settle()
  const relay = new ListReadRelay(RELAY, secretKeySigner('11'.repeat(32), 'local'), {
    fetch: async () => ({ status: 200, text: async () => JSON.stringify([issue]) }),
  })
  relay.onAnswer = (filters, events) => copy.keep(filters, events)
  relay.onWhole = (filter, events) => copy.keepWholeList(filter, events)
  const list = { kinds: [30851], authors: [ME], fields: 'newest' }

  assert.deepEqual(await relay.query([filter]), [issue])
  assert.deepEqual(await relay.queryAll([{ ...list, until: issue.created_at + 60 }]), [issue])
  idle()
  assert.deepEqual(await copy.read([filter]), [issue])
  assert.equal(await copy.read([list]), null, 'a list paged from an `until` is only its older part')

  assert.deepEqual(await relay.queryAll([list]), [issue])
  idle()
  assert.deepEqual(await copy.read([list]), [issue])
})

test('a screen’s read is caught up while another read pages at the same limit, and only that read’s own pages go plainly', async () => {
  const windowed = { kinds: [1851], '#h': ['team'], since: 1 }
  const change = (n: number): SignedEvent => ({ ...issue, id: n.toString(16).padStart(64, '0'), kind: 1851, created_at: 5_000 - n, tags: [['h', 'team']] })
  // A first page as long as its limit, so the read asks for a second one, from its oldest event on.
  const firstPage = Array.from({ length: 1_000 }, (_, n) => change(n))
  let release!: () => void
  const held = new Promise<void>((resolve) => (release = resolve))
  const posted: Record<string, unknown>[][] = []
  const relay = new ListReadRelay(RELAY, secretKeySigner('11'.repeat(32), 'local'), {
    fetch: async (_url, init) => {
      const filters = JSON.parse(String(init?.body)) as Record<string, unknown>[]
      posted.push(filters)
      await held
      return { status: 200, text: async () => JSON.stringify('until' in filters[0] ? [change(1_000)] : firstPage) }
    },
  })
  const caughtUp: Record<string, unknown>[][] = []
  relay.catchUp = async (filters) => (caughtUp.push(filters), [issue])

  const paging = relay.queryAll([windowed])
  await settle()
  // Ship's sidebar asks its topics' latest activity at the relay's own page size (interop 0.146.4).
  const activity = [{ kinds: [1111, 9], '#A': ['30840:a:b'], limit: 1_000 }]
  const answer = await Promise.race([relay.query(activity), settle().then(() => 'asked the relay in full')])
  release()

  assert.deepEqual(answer, [issue])
  assert.equal((await paging).length, 1_001)
  assert.deepEqual(caughtUp, [activity])
  assert.deepEqual(posted, [[{ ...windowed, limit: 1_000 }], [{ ...windowed, limit: 1_000, until: 4_001 }]])
})

test('a read is asked once from the copy, and never by an app that keeps no copy', async () => {
  let asked = 0
  const read = async () => ++asked
  const kept = copyFirst(read)
  const heard: (number | undefined)[] = []
  kept.subscribe(() => heard.push(kept.value()))
  kept.ask()
  kept.ask()
  await settle()
  assert.equal(asked, 1)
  assert.deepEqual(heard, [1])

  const none = copyFirst(read, () => false)
  none.ask()
  await settle()
  assert.equal(asked, 1)
  assert.equal(none.value(), undefined)
})

test('a reopen’s read is asked as before with nobody signed in, an empty copy, or a relay that cannot compare', async () => {
  const caughtUpAt = createCaughtUpAt({ storageKey: 'app.caughtUpAt', storage: () => pageStorage })
  let caughtUp = 0
  const catchUp = { catchUpFromCopy: async () => (caughtUp++, { ok: true, events: [issue] }), dropLostTeams: async () => ({ lost: [], again: false }) } as unknown as CopyCatchUp
  const reader = { canReconcile: () => true, reconcile: async () => ({}) } as unknown as LanedSocketReader
  const held = { answer: () => [] } as never
  const setup = (me: string | null, copyHeld: unknown, speaks: boolean) =>
    createCopyReads({
      copy: { toCatchUp: async () => copyHeld as never, isOpen: () => true, keep: () => {} },
      catchUp,
      caughtUpAt,
      reader: () => reader,
      me: () => me,
      speaksNip77: () => speaks,
      changedLater: () => {},
      timers: { setTimeout: () => 0 },
    })
  const plain = async () => [issue]
  assert.equal(await setup(null, held, true).catchUpFromCopy(RELAY, [filter], plain), null)
  assert.equal(await setup(ME, null, true).catchUpFromCopy(RELAY, [filter], plain), null)
  assert.equal(await setup(ME, held, false).catchUpFromCopy(RELAY, [filter], plain), null)
  assert.equal(caughtUp, 0)
  assert.deepEqual(await setup(ME, held, true).catchUpFromCopy(RELAY, [filter], plain), [issue])
  assert.equal(caughtUp, 1)
})
