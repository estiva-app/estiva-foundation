/**
 * SPD-3 — the times read kept on the device and caught up by what is new, moved from Peek with its tests (THE-21).
 *
 * A relay in miniature: it answers the times read as SPEC §6.13 says (one row per first record the filter picks, each
 * field's current change, `member:<P>` left out) and a plain read by kinds, `#a`, `#d`, `authors` and `since`. A row
 * kept on the device and caught up must equal the row the relay answers in full at the same moment.
 */
import { beforeEach, describe, it, mock } from 'node:test'
import assert from 'node:assert/strict'
import type { FileTimes, SignedEvent } from '@estiva-app/protocol'
import { createTimesCopy, type TimesCopy, type TimesReads, type TimesStorage } from '../dist/index.js'

const KIND_CHANGE = 1851
const ME = 'a'.repeat(64)
const RELAY = 'wss://relay'
const TEAM = 'team-1'
const PROJECT = `30850:${ME}:p1`
const T0 = 1_790_000_000

let events: SignedEvent[] = []
let clock = T0
let seq = 0

const id = () => (seq++).toString(16).padStart(64, '0')
function file(kind: number, d: string, at: number, under = PROJECT, h = TEAM): SignedEvent {
  const event = { id: id(), pubkey: ME, created_at: at, kind, tags: [['d', d], ['h', h], ['a', under]], content: '', sig: '' }
  events.push(event)
  return event
}
function change(address: string, fields: string[], at: number, h = TEAM): SignedEvent {
  const event = { id: id(), pubkey: ME, created_at: at, kind: KIND_CHANGE, tags: [['a', address], ['h', h], ...fields.map((f) => ['set', f, 'x'])], content: '', sig: '' }
  events.push(event)
  return event
}
const address = (event: SignedEvent) => `${event.kind}:${event.pubkey}:${event.tags.find((t) => t[0] === 'd')![1]}`
const tag = (event: SignedEvent, name: string) => event.tags.filter((t) => t[0] === name).map((t) => t[1])

function matches(filter: Record<string, unknown>, event: SignedEvent): boolean {
  if (Array.isArray(filter.kinds) && !filter.kinds.includes(event.kind)) return false
  if (Array.isArray(filter.authors) && !filter.authors.includes(event.pubkey)) return false
  if (typeof filter.since === 'number' && event.created_at < filter.since) return false
  for (const name of ['a', 'd', 'h', 'A']) {
    const values = filter[`#${name}`]
    if (Array.isArray(values) && !tag(event, name).some((value) => values.includes(value))) return false
  }
  return true
}

function relayTimes(filters: Record<string, unknown>[]): FileTimes[] {
  const rows: FileTimes[] = []
  for (const filter of filters) {
    const { fields: _f, limit, ...picking } = filter
    const roots = events.filter((event) => event.kind !== KIND_CHANGE && matches(picking, event) && tag(event, 'a')[0] !== undefined)
    // The relay picks by the first `a` (§6.7): the file it sits under.
    const under = (picking['#a'] as string[] | undefined) ?? null
    const picked = roots.filter((root) => !under || under.includes(tag(root, 'a')[0]!)).sort((x, y) => y.created_at - x.created_at)
    for (const root of typeof limit === 'number' ? picked.slice(0, limit) : picked) {
      const a = address(root)
      const current = new Map<string, SignedEvent>()
      for (const c of events.filter((e) => e.kind === KIND_CHANGE && tag(e, 'a')[0] === a).sort((x, y) => x.created_at - y.created_at))
        for (const f of tag(c, 'set')) if (!f!.startsWith('member:')) current.set(f!, c)
      const byChange = new Map<string, { id: string; created_at: number; fields: string[] }>()
      for (const [f, c] of current) {
        const entry = byChange.get(c.id) ?? { id: c.id, created_at: c.created_at, fields: [] }
        entry.fields.push(f)
        byChange.set(c.id, entry)
      }
      rows.push({ a, created_at: root.created_at, h: tag(root, 'h')[0] ?? null, under: tag(root, 'a')[0], changes: [...byChange.values()] })
    }
  }
  return rows
}

/** A row's changes compared as sets: the order the relay lists them in says nothing. */
const shape = (rows: FileTimes[]) =>
  rows
    .map((row) => ({ ...row, changes: row.changes.map((c) => ({ ...c, fields: [...c.fields].sort() })).sort((x, y) => (x.id < y.id ? -1 : 1)) }))
    .sort((x, y) => (x.a < y.a ? -1 : 1))

type Answer = { ok: boolean; events: SignedEvent[] }
type Filters = Record<string, unknown>[]

let roster: string[] = [ME]
const rosterOf = (team: string, at: number, members: string[]): SignedEvent => ({
  id: id(),
  pubkey: 'f'.repeat(64),
  created_at: at,
  kind: 39002,
  tags: [['d', team], ...members.map((p) => ['p', p])],
  content: '',
  sig: '',
})
function reads() {
  const whole = mock.fn(async (filters: Filters): Promise<FileTimes[]> => relayTimes(filters))
  const plain = mock.fn(async (filters: Filters): Promise<Answer> => ({ ok: true, events: events.filter((e) => filters.some((f) => matches(f, e))) }))
  const rosters = mock.fn(async (teams: string[]): Promise<Answer> => ({ ok: true, events: teams.map((team) => rosterOf(team, T0, roster)) }))
  const out: TimesReads = { whole, plain, rosters, now: () => clock }
  return Object.assign(out, { whole, plain, rosters })
}

/** The browser's `localStorage`, as far as the copy uses it. */
function deviceStorage(): TimesStorage & { items: Map<string, string> } {
  const items = new Map<string, string>()
  return {
    items,
    getItem: (key) => items.get(key) ?? null,
    setItem: (key, value) => void items.set(key, value),
    removeItem: (key) => void items.delete(key),
  }
}

const UNDER = { fields: 'times', kinds: [30842, 30851], '#a': [PROJECT], limit: 1000 }

let device: ReturnType<typeof deviceStorage>
let copy: TimesCopy

/** A new page load: what this page kept in memory is gone, what the device kept is read again. */
function reload() {
  copy = createTimesCopy({ storageKey: 'peek.timesCopy', storage: () => device })
}

beforeEach(() => {
  events = []
  clock = T0
  seq = 0
  roster = [ME]
  device = deviceStorage()
  reload()
})

describe('the rows kept, for a screen drawn before the relay answers (LEAFO-5)', () => {
  it("hands back the last visit's rows after a reload, without what changed since", async () => {
    const issue = file(30851, 'i1', T0 - 500)
    change(address(issue), ['title'], T0 - 400)
    const kept = await copy.read(RELAY, ME, [UNDER], reads())
    change(address(issue), ['title'], T0 + 100)
    reload()
    assert.deepEqual(copy.held(RELAY, ME, [UNDER]), kept)
    assert.notDeepEqual(shape(relayTimes([UNDER])), shape(kept))
  })

  it('says it cannot answer when one of the questions was never kept, rather than giving the part it has', async () => {
    file(30851, 'i1', T0 - 500)
    await copy.read(RELAY, ME, [UNDER], reads())
    assert.equal(copy.held(RELAY, ME, [UNDER, { ...UNDER, kinds: [30850] }]), null)
  })

  it('answers nobody else, and nobody at all after a sign-out', async () => {
    file(30851, 'i1', T0 - 500)
    await copy.read(RELAY, ME, [UNDER], reads())
    assert.equal(copy.held(RELAY, 'b'.repeat(64), [UNDER]), null)
    copy.clear({ signOut: true })
    assert.equal(copy.held(RELAY, ME, [UNDER]), null)
    reload()
    assert.equal(copy.held(RELAY, ME, [UNDER]), null)
  })

  it('answers a list whose files changed since, each file from the newest question that named it', async () => {
    const issue = file(30851, 'i1', T0 - 500)
    file(30851, 'i2', T0 - 400)
    file(30851, 'i3', T0 - 300)
    const named = (...ds: string[]) => ({ fields: 'times', kinds: [30851], '#d': ds })
    await copy.read(RELAY, ME, [named('i1', 'i2')], reads())
    clock = T0 + 200
    change(address(issue), ['title'], T0 + 100)
    await copy.read(RELAY, ME, [named('i1', 'i3', 'gone')], reads())
    reload()
    assert.deepEqual(shape(copy.held(RELAY, ME, [named('i1', 'i2', 'i3', 'gone')]) ?? []), shape(relayTimes([named('i1', 'i2', 'i3')])))
    assert.equal(copy.held(RELAY, ME, [named('i1', 'i4')]), null)
    assert.equal(copy.held(RELAY, ME, [{ ...named('i1', 'i2', 'i3'), '#h': [TEAM] }]), null)
  })

  it('leaves out a file made since the last visit when asked for the part it has, and says so when it has none', async () => {
    file(30851, 'i1', T0 - 500)
    const named = (...ds: string[]) => ({ fields: 'times', kinds: [30851], '#d': ds })
    await copy.read(RELAY, ME, [named('i1')], reads())
    file(30851, 'i2', T0 + 100)
    reload()
    assert.deepEqual(
      copy.held(RELAY, ME, [named('i1', 'i2'), { ...UNDER, kinds: [30850] }], { partly: true })?.map((row) => row.a),
      [`30851:${ME}:i1`],
    )
    assert.equal(copy.held(RELAY, ME, [named('i2')], { partly: true }), null)
  })

  it('answers the files under a changed list of files, from the questions that asked about each', async () => {
    const other = PROJECT.replace(/[^:]+$/, 'other')
    file(30851, 'i1', T0 - 500)
    file(30851, 'i2', T0 - 400, other)
    await copy.read(RELAY, ME, [UNDER], reads())
    await copy.read(RELAY, ME, [{ ...UNDER, '#a': [other] }], reads())
    const both = { ...UNDER, '#a': [PROJECT, other], limit: 2000 }
    assert.deepEqual(shape(copy.held(RELAY, ME, [both]) ?? []), shape(relayTimes([both])))
  })

  it('gives a file that two questions name once', async () => {
    file(30851, 'i1', T0 - 500)
    const byName = { fields: 'times', kinds: [30851], '#d': ['i1'] }
    await copy.read(RELAY, ME, [UNDER, byName], reads())
    assert.equal(copy.held(RELAY, ME, [UNDER, byName])?.length, 1)
  })
})

describe('the times read on a reopen (THE-21)', () => {
  it('answers a question asked before without asking the times read again, the same as the relay would answer it now', async () => {
    const issue = file(30851, 'i1', T0 - 500)
    change(`30851:${ME}:i1`, ['title', 'status'], T0 - 400)
    file(30842, 'doc1', T0 - 300)
    const first = reads()
    await copy.read(RELAY, ME, [UNDER], first)
    assert.equal(first.whole.mock.callCount(), 1)

    // While the app was closed: a status change, a text-only edit, a new issue with a change, a member added.
    clock = T0 + 3_600
    change(address(issue), ['status'], T0 + 1_000)
    change(`30842:${ME}:doc1`, ['description'], T0 + 1_100)
    file(30851, 'i2', T0 + 1_200)
    change(`30851:${ME}:i2`, ['title', 'deleted'], T0 + 1_300)
    change(address(issue), [`member:${'b'.repeat(64)}`], T0 + 1_400)
    reload()
    const again = reads()
    const rows = await copy.read(RELAY, ME, [UNDER], again)

    assert.equal(again.whole.mock.callCount(), 0)
    assert.deepEqual(shape(rows), shape(relayTimes([UNDER])))
    // Only what is newer than the last whole answer, less the margin, went on the wire.
    for (const call of again.plain.mock.calls) for (const filter of call.arguments[0]) assert.equal(filter.since, T0 - 1_800)
  })

  it('keeps a field on its newest change when the quick read brings back older changes it already passed', async () => {
    const issue = file(30851, 'i1', T0 - 900)
    change(address(issue), ['status'], T0 - 600)
    change(address(issue), ['status', 'title'], T0 - 300)
    await copy.read(RELAY, ME, [UNDER], reads())
    clock = T0 + 60
    reload()
    const again = reads()
    const rows = await copy.read(RELAY, ME, [UNDER], again)
    assert.equal(again.whole.mock.callCount(), 0)
    assert.deepEqual(shape(rows), shape(relayTimes([UNDER])))
  })

  it('asks the times read in full when the roster of a held row’s team no longer names the person', async () => {
    file(30851, 'i1', T0 - 500)
    await copy.read(RELAY, ME, [UNDER], reads())
    roster = ['c'.repeat(64)]
    reload()
    const again = reads()
    await copy.read(RELAY, ME, [UNDER], again)
    assert.equal(again.whole.mock.callCount(), 1)
    assert.equal(again.plain.mock.callCount(), 0)
  })

  it('asks the times read in full when the team’s newest roster drops the person, though an older one still names them', async () => {
    file(30851, 'i1', T0 - 500)
    await copy.read(RELAY, ME, [UNDER], reads())
    reload()
    const again = reads()
    again.rosters.mock.mockImplementation(async () => ({ ok: true, events: [rosterOf(TEAM, T0 - 1_000, [ME]), rosterOf(TEAM, T0 + 100, ['c'.repeat(64)])] }))
    await copy.read(RELAY, ME, [UNDER], again)
    assert.equal(again.whole.mock.callCount(), 1)
    assert.equal(again.plain.mock.callCount(), 0)
  })

  it('asks in full again when the rows reach the filter’s limit, where the relay may have left some out', async () => {
    const small = { ...UNDER, limit: 2 }
    file(30851, 'i1', T0 - 500)
    await copy.read(RELAY, ME, [small], reads())
    clock = T0 + 60
    file(30851, 'i2', T0 + 10)
    reload()
    const again = reads()
    await copy.read(RELAY, ME, [small], again)
    assert.equal(again.whole.mock.callCount(), 1)
  })

  it('keeps both of two times reads on their way at once, the later answered first', async () => {
    file(30851, 'i1', T0 - 500)
    file(30840, 't1', T0 - 400, `30850:${ME}:p2`)
    const BY_D = { fields: 'times', kinds: [30840], '#d': ['t1'] }
    const first = reads()
    const answers: (() => void)[] = []
    first.whole.mock.mockImplementation(async (filters: Filters) => {
      await new Promise<void>((resolve) => answers.push(resolve))
      return relayTimes(filters)
    })
    const under = copy.read(RELAY, ME, [UNDER], first)
    const byD = copy.read(RELAY, ME, [BY_D], first)
    for (let i = 0; i < 50 && answers.length < 2; i++) await Promise.resolve()
    assert.equal(answers.length, 2)
    answers[1]!()
    await byD
    answers[0]!()
    await under

    reload()
    const again = reads()
    await copy.read(RELAY, ME, [UNDER], again)
    await copy.read(RELAY, ME, [BY_D], again)
    assert.equal(again.whole.mock.callCount(), 0)
  })

  it('keeps nothing after sign-out, so the next person’s reopen asks in full', async () => {
    file(30851, 'i1', T0 - 500)
    await copy.read(RELAY, ME, [UNDER], reads())
    copy.clear({ signOut: true })
    assert.equal(device.getItem('peek.timesCopy'), null)
    reload()
    const again = reads()
    await copy.read(RELAY, ME, [UNDER], again)
    assert.equal(again.whole.mock.callCount(), 1)
  })

  it('keeps rows again on the page load after a sign-out, and a fresh device starts with none', async () => {
    file(30851, 'i1', T0 - 500)
    copy.clear({ signOut: true })
    copy.reload()
    await copy.read(RELAY, ME, [UNDER], reads())
    assert.ok(device.getItem('peek.timesCopy')?.includes(`30851:${ME}:i1`))
    copy.reload({ device: true })
    assert.equal(device.getItem('peek.timesCopy'), null)
  })

  it('keeps nothing from a read still on its way when the copy is cleared for another person', async () => {
    file(30851, 'i1', T0 - 500)
    const first = reads()
    let answer!: () => void
    first.whole.mock.mockImplementation(async (filters: Filters) => {
      await new Promise<void>((resolve) => (answer = resolve))
      return relayTimes(filters)
    })
    const onItsWay = copy.read(RELAY, ME, [UNDER], first)
    for (let i = 0; i < 50 && !answer; i++) await Promise.resolve()
    copy.clear()
    answer()
    await onItsWay
    reload()
    const again = reads()
    await copy.read(RELAY, ME, [UNDER], again)
    assert.equal(again.whole.mock.callCount(), 1)
  })

  it('keeps each app’s rows under its own key: a question Peek kept is asked in full by an app with its own copy', async () => {
    file(30851, 'i1', T0 - 500)
    await copy.read(RELAY, ME, [UNDER], reads())
    const shipLoad = () => createTimesCopy({ storageKey: 'ship.timesCopy', storage: () => device })
    let ship = shipLoad()
    const asked = reads()
    await ship.read(RELAY, ME, [UNDER], asked)
    assert.equal(asked.whole.mock.callCount(), 1)
    // Ship's own rows answer Ship's next page load.
    ship = shipLoad()
    const shipAgain = reads()
    await ship.read(RELAY, ME, [UNDER], shipAgain)
    assert.equal(shipAgain.whole.mock.callCount(), 0)
    // And Ship's sign-out leaves Peek's rows: each copy lasts as long as its own app's sign-in.
    ship.clear({ signOut: true })
    reload()
    const peek = reads()
    await copy.read(RELAY, ME, [UNDER], peek)
    assert.equal(peek.whole.mock.callCount(), 0)
  })
})
