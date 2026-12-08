/*
  A project's milestones and an issue's milestone — TYPES.md `osnova.project`,
  `osnova.issue`; record a-milestone-is-a-property-of-its-project-and-an-issue-names-the-one-it-is-in.

  Each milestone is a few fields of its project (`milestones:<id>`,
  `milestone-name:<id>`, `milestone-note:<id>`, `milestone-order:<id>`), kept
  in SPEC §6.14's order. An issue names one by id in `milestone`, counted only
  while its current project lists it. Every test asserts the change that would
  reach the relay, then folds it back as a reader does.
*/
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import {
  changedAt,
  clearMilestoneOnMove,
  fieldsSetBy,
  filesOf,
  milestonesOfObject,
  planOf,
  issueMilestone,
  milestonesOf,
  newMilestoneId,
  planAddMilestone,
  planIssueMilestone,
  planMilestoneNote,
  planMoveMilestone,
  planRemoveMilestone,
  planRenameMilestone,
  planRestoreMilestone,
  writeMilestoneChange,
  type FileFields,
} from '../dist/index.js'
import type { SignedEvent, UnsignedEvent } from '@estiva-app/protocol'

const QA1 = 'a'.repeat(64)
const QA2 = 'b'.repeat(64)
const FOLDER = '7b32200c-e4c0-4216-b79a-8490fc05e0bd'
const MS = 1_787_142_018_561
const PROJECT_D = '3c9d1e2f-4a5b-4c6d-8e7f-901a2b3c4d5e'
const OTHER_D = '4d0e2f3a-5b6c-4d7e-8f90-a1b2c3d4e5f6'
const ISSUE_D = '5e1f3a4b-6c7d-4e8f-9a01-b2c3d4e5f607'

let seq = 0
function signed(event: UnsignedEvent): SignedEvent {
  seq += 1
  return { ...event, id: seq.toString(16).padStart(64, '0'), sig: '' }
}
const projectRoot = (d: string) =>
  signed({ pubkey: QA1, created_at: 1_787_000_000, kind: 30850, tags: [['d', d], ['name', 'Issues by milestone'], ['buzz-channel', FOLDER]], content: '' })
const tags = (e: { tags: string[][] }, name: string) => e.tags.filter((t) => t[0] === name)
const tag = (e: { tags: string[][] }, name: string) => tags(e, name)[0]?.[1]

/** The project as a reader folds the events so far. */
function fold(events: SignedEvent[], d = PROJECT_D): FileFields {
  const file = filesOf(events).find((f) => tag(f.root, 'd') === d)
  assert.ok(file, `no file ${d} in the events`)
  return file
}
const holder = (events: SignedEvent[]) => ({ project: fold(events), folder: FOLDER })
const plan = (events: SignedEvent[]) => milestonesOf(fold(events)).map((m) => `${m.number}. ${m.name}`)

describe('adding a milestone', () => {
  it('is one change setting its listing, name and note, each following the project record, with no o tag', () => {
    const root = projectRoot(PROJECT_D)
    const { id, change } = planAddMilestone(QA1, MS, { ...holder([root]), name: ' Plan  drawn ', note: 'Miky reads the plan.', id: 'm1aaaaaaaaaa', why: 'shaped 7 Dec' })
    assert.equal(id, 'm1aaaaaaaaaa')
    assert.equal(change.kind, 1851)
    assert.deepEqual(tags(change, 'set'), [
      ['set', 'milestones:m1aaaaaaaaaa', 'true', root.id],
      ['set', 'milestone-name:m1aaaaaaaaaa', 'Plan drawn', root.id],
      ['set', 'milestone-note:m1aaaaaaaaaa', 'Miky reads the plan.', root.id],
    ])
    assert.equal(tag(change, 'a'), `30850:${QA1}:${PROJECT_D}`)
    assert.equal(tag(change, 'O'), PROJECT_D)
    assert.equal(tag(change, 'K'), 'osnova.project')
    assert.equal(tag(change, 'h'), FOLDER)
    assert.equal(tags(change, 'o').length, 0, 'a milestone id is not a file id')
    assert.equal(change.content, 'shaped 7 Dec')
    const [m] = milestonesOf(fold([root, signed(change)]))
    assert.deepEqual([m.number, m.name, m.note, m.order], [1, 'Plan drawn', 'Miky reads the plan.', undefined])
  })

  it('writes no note and no place when it has no note and goes last', () => {
    const root = projectRoot(PROJECT_D)
    const { change } = planAddMilestone(QA1, MS, { ...holder([root]), name: 'Probe' })
    assert.deepEqual(tags(change, 'set').map((t) => t[1].split(':')[0]), ['milestones', 'milestone-name'])
  })

  it('first in the order places it before the unplaced ones in the same change', () => {
    const events = [projectRoot(PROJECT_D)]
    events.push(signed(planAddMilestone(QA1, MS, { ...holder(events), name: 'One', id: 'aaaaaaaaaaaa' }).change))
    events.push(signed(planAddMilestone(QA1, MS + 1000, { ...holder(events), name: 'Zero', id: 'zzzzzzzzzzzz', after: null }).change))
    assert.deepEqual(plan(events), ['1. Zero', '2. One'])
  })

  it('refuses an empty name', () => {
    assert.throws(() => planAddMilestone(QA1, MS, { ...holder([projectRoot(PROJECT_D)]), name: '   ' }), /has a name/)
  })

  it('makes a 12-character id that is not a file id', () => {
    assert.match(newMilestoneId(), /^[0-9a-z]{12}$/)
  })
})

describe('the order', () => {
  it('lists two milestones added by two people at once, oldest listed first, equal times by the lower id', () => {
    const root = projectRoot(PROJECT_D)
    const b = signed(planAddMilestone(QA2, MS, { ...holder([root]), name: 'QA-2 at once', id: 'bbbbbbbbbbbb' }).change)
    const a = signed(planAddMilestone(QA1, MS, { ...holder([root]), name: 'QA-1 at once', id: 'aaaaaaaaaaaa' }).change)
    assert.deepEqual(plan([root, b, a]), ['1. QA-1 at once', '2. QA-2 at once'])
    const later = signed(planAddMilestone(QA1, MS + 5000, { ...holder([root]), name: 'Later', id: '000000000000' }).change)
    assert.deepEqual(plan([root, later, b, a]), ['1. QA-1 at once', '2. QA-2 at once', '3. Later'])
  })

  it('moving one after an unplaced one places that one too, in one change', () => {
    const events = [projectRoot(PROJECT_D)]
    for (const [i, name] of ['One', 'Two', 'Three'].entries()) {
      events.push(signed(planAddMilestone(QA1, MS + i * 1000, { ...holder(events), name, id: `${i}`.repeat(12) }).change))
    }
    const move = planMoveMilestone(QA1, MS + 9000, { ...holder(events), id: '222222222222', after: '000000000000' })
    assert.ok(move)
    assert.deepEqual(tags(move, 'set').map((t) => t[1]), ['milestone-order:000000000000', 'milestone-order:222222222222'])
    events.push(signed(move))
    assert.deepEqual(plan(events), ['1. One', '2. Three', '3. Two'])
    assert.equal(planMoveMilestone(QA1, MS + 9500, { ...holder(events), id: '222222222222', after: '000000000000' }), null, 'already there')
  })
})

describe('renaming and noting', () => {
  it('each is one change following that field’s current change', () => {
    const events = [projectRoot(PROJECT_D)]
    const added = signed(planAddMilestone(QA1, MS, { ...holder(events), name: 'Old', id: 'cccccccccccc' }).change)
    events.push(added)
    const rename = planRenameMilestone(QA1, MS + 1000, { ...holder(events), id: 'cccccccccccc', name: 'New' })!
    assert.deepEqual([tag(rename, 'field'), tag(rename, 'value'), tag(rename, 'prev')], ['milestone-name:cccccccccccc', 'New', added.id])
    events.push(signed(rename))
    const note = planMilestoneNote(QA1, MS + 2000, { ...holder(events), id: 'cccccccccccc', note: 'A note' })!
    assert.deepEqual([tag(note, 'field'), tag(note, 'prev')], ['milestone-note:cccccccccccc', events[0].id])
    events.push(signed(note))
    assert.deepEqual(milestonesOf(fold(events)).map((m) => [m.name, m.note]), [['New', 'A note']])
    assert.equal(planRenameMilestone(QA1, MS + 3000, { ...holder(events), id: 'cccccccccccc', name: 'New' }), null)
  })
})

describe('removing and restoring', () => {
  it('removing rewrites no issue: its issues read as having none, and a restore brings them back in its old place', () => {
    const events = [projectRoot(PROJECT_D)]
    events.push(signed(planAddMilestone(QA1, MS, { ...holder(events), name: 'One', id: '111111111111' }).change))
    events.push(signed(planAddMilestone(QA1, MS + 1000, { ...holder(events), name: 'Two', id: '222222222222' }).change))
    events.push(signed(planMoveMilestone(QA1, MS + 2000, { ...holder(events), id: '222222222222', after: null })!))
    const issueRoot = signed({ pubkey: QA1, created_at: 1_787_000_001, kind: 30851, tags: [['d', ISSUE_D], ['title', 'An issue'], ['a', `30850:${QA1}:${PROJECT_D}`], ['h', FOLDER]], content: '' })
    const issueEvents = [issueRoot]
    const put = planIssueMilestone(QA1, MS + 3000, { issue: fold(issueEvents, ISSUE_D), folder: FOLDER, project: fold(events), id: '222222222222' })!
    assert.deepEqual([tag(put, 'field'), tag(put, 'value'), tag(put, 'prev'), tag(put, 'K')], ['milestone', '222222222222', issueRoot.id, 'osnova.issue'])
    issueEvents.push(signed(put))
    const issue = fold(issueEvents, ISSUE_D)
    assert.equal(issueMilestone(issue, fold(events))?.name, 'Two')

    const remove = planRemoveMilestone(QA1, MS + 4000, { ...holder(events), id: '222222222222' })
    assert.deepEqual([tag(remove, 'field'), tag(remove, 'value')], ['milestones:222222222222', 'false'])
    events.push(signed(remove))
    assert.deepEqual(plan(events), ['1. One'])
    assert.equal(issueMilestone(issue, fold(events)), undefined)

    const restore = planRestoreMilestone(QA1, MS + 5000, { ...holder(events), id: '222222222222' })
    assert.deepEqual(tags(restore, 'set').map((t) => [t[1], t[2]]), [['milestones:222222222222', 'true'], ['milestone-order:222222222222', tag(events[3], 'value')]])
    events.push(signed(restore))
    assert.deepEqual(plan(events), ['1. Two', '2. One'])
    assert.equal(issueMilestone(issue, fold(events))?.number, 1)
  })

  it('a milestone never moved, removed and put back, is in its old place again, whether it was first, between or after a moved one', () => {
    const events = [projectRoot(PROJECT_D)]
    for (const [i, name] of ['One', 'Two', 'Three', 'Four'].entries()) {
      events.push(signed(planAddMilestone(QA1, MS + i * 1000, { ...holder(events), name, id: `${i + 1}`.repeat(12) }).change))
    }
    const roundTrip = (id: string, at: number) => {
      events.push(signed(planRemoveMilestone(QA1, at, { ...holder(events), id })))
      events.push(signed(planRestoreMilestone(QA1, at + 1000, { ...holder(events), id })))
    }
    roundTrip('222222222222', MS + 10_000)
    assert.deepEqual(plan(events), ['1. One', '2. Two', '3. Three', '4. Four'])
    roundTrip('111111111111', MS + 20_000)
    assert.deepEqual(plan(events), ['1. One', '2. Two', '3. Three', '4. Four'])
    // One moved first, so the rest sort after it; the third of them still comes back third.
    events.push(signed(planMoveMilestone(QA1, MS + 30_000, { ...holder(events), id: '444444444444', after: null })!))
    assert.deepEqual(plan(events), ['1. Four', '2. One', '3. Two', '4. Three'])
    roundTrip('333333333333', MS + 40_000)
    assert.deepEqual(plan(events), ['1. Four', '2. One', '3. Two', '4. Three'])
    // A milestone added after it goes last, as every new one does.
    events.push(signed(planAddMilestone(QA1, MS + 50_000, { ...holder(events), name: 'Five', id: '555555555555' }).change))
    assert.deepEqual(plan(events).at(-1), '5. Five')
  })

  it('a place older than the milestone’s newest listing is ignored', () => {
    const events = [projectRoot(PROJECT_D)]
    events.push(signed(planAddMilestone(QA1, MS, { ...holder(events), name: 'One', id: '111111111111' }).change))
    events.push(signed(planAddMilestone(QA1, MS + 1000, { ...holder(events), name: 'Two', id: '222222222222' }).change))
    events.push(signed(planMoveMilestone(QA1, MS + 2000, { ...holder(events), id: '222222222222', after: null })!))
    events.push(signed(planRemoveMilestone(QA1, MS + 3000, { ...holder(events), id: '222222222222' })))
    // Another app lists it again without its place.
    const p = fold(events).fields['milestones:222222222222']
    events.push(signed({ pubkey: QA2, created_at: Math.floor((MS + 4000) / 1000), kind: 1851, tags: [['a', `30850:${QA1}:${PROJECT_D}`], ['O', PROJECT_D], ['K', 'osnova.project'], ['field', 'milestones:222222222222'], ['value', 'true'], ['h', FOLDER], ['ts', String(MS + 4000)], ['prev', p.id]], content: '' }))
    assert.deepEqual(plan(events), ['1. One', '2. Two'])
  })
})

describe("an issue's milestone", () => {
  const projectWith = (d: string, id: string) => {
    const events = [projectRoot(d)]
    events.push(signed(planAddMilestone(QA1, MS, { project: fold(events, d), folder: FOLDER, name: `In ${d.slice(0, 4)}`, id }).change))
    return fold(events, d)
  }
  const issueIn = (milestone: string, projectD = OTHER_D) => {
    const root = signed({ pubkey: QA1, created_at: 1_787_000_001, kind: 30851, tags: [['d', ISSUE_D], ['title', 'Moved'], ['a', `30850:${QA1}:${projectD}`], ['h', FOLDER]], content: '' })
    const set = signed({ pubkey: QA1, created_at: 1_787_000_002, kind: 1851, tags: [['a', `30851:${QA1}:${ISSUE_D}`], ['O', ISSUE_D], ['K', 'osnova.issue'], ['field', 'milestone'], ['value', milestone], ['h', FOLDER], ['ts', '1787000002000'], ['prev', root.id]], content: '' })
    return fold([root, set], ISSUE_D)
  }

  it('counts while the project it sits under lists it', () => {
    assert.equal(issueMilestone(issueIn('aaaaaaaaaaaa', PROJECT_D), projectWith(PROJECT_D, 'aaaaaaaaaaaa'))?.id, 'aaaaaaaaaaaa')
  })

  it('reads as none when it names a milestone of the project it left, as after a move by an app that does not know milestones', () => {
    // Now under OTHER_D, still naming PROJECT_D's milestone.
    const issue = issueIn('aaaaaaaaaaaa', OTHER_D)
    assert.equal(issueMilestone(issue, projectWith(PROJECT_D, 'aaaaaaaaaaaa')), undefined, 'not its project any more')
    assert.equal(issueMilestone(issue, projectWith(OTHER_D, 'bbbbbbbbbbbb')), undefined, 'its project does not list it')
  })

  it('is not put into a milestone its project does not list, nor planned against a project it is not under', () => {
    assert.throws(
      () => planIssueMilestone(QA1, MS, { issue: issueIn(''), folder: FOLDER, project: projectWith(OTHER_D, 'bbbbbbbbbbbb'), id: 'aaaaaaaaaaaa' }),
      /not on the issue's project's milestones/,
    )
    assert.throws(
      () => planIssueMilestone(QA1, MS, { issue: issueIn(''), folder: FOLDER, project: projectWith(PROJECT_D, 'aaaaaaaaaaaa'), id: 'aaaaaaaaaaaa' }),
      /not under/,
    )
  })

  it('a move clears it in the same change, following its current change', () => {
    const issue = issueIn('aaaaaaaaaaaa')
    assert.deepEqual(clearMilestoneOnMove(issue), { field: 'milestone', value: '', prev: issue.fields.milestone.id })
    assert.equal(clearMilestoneOnMove(issueIn('')), undefined)
  })
})

describe('writing', () => {
  it('a refused conflict is planned again on the project read again, never sent the same', async () => {
    const events = [projectRoot(PROJECT_D)]
    events.push(signed(planAddMilestone(QA1, MS, { ...holder(events), name: 'One', id: '111111111111' }).change))
    const stale = fold(events)
    // Someone renames it meanwhile.
    events.push(signed(planRenameMilestone(QA2, MS + 1000, { ...holder(events), id: '111111111111', name: 'Theirs' })!))
    const sent: SignedEvent[] = []
    const result = await writeMilestoneChange({
      file: stale,
      read: async () => fold(events),
      plan: (project, at) => planRenameMilestone(QA1, at, { project, folder: FOLDER, id: '111111111111', name: 'Mine' }),
      sign: async (e) => signed(e),
      publish: async (e) => {
        sent.push(e)
        const current = fold(events).fields['milestone-name:111111111111'].id
        return tag(e, 'prev') === current ? { ok: true } : { ok: false, reason: `conflict: milestone-name:111111111111 follows ${current}` }
      },
      now: () => MS + 2000,
    })
    assert.equal(result.ok, true)
    assert.equal(sent.length, 2)
    assert.equal(tag(sent[1], 'prev'), fold(events).fields['milestone-name:111111111111'].id)
  })

  it('a rename refused because someone removed the milestone meanwhile comes back as a refusal, not a throw', async () => {
    const events = [projectRoot(PROJECT_D)]
    events.push(signed(planAddMilestone(QA1, MS, { ...holder(events), name: 'One', id: '111111111111' }).change))
    const stale = fold(events)
    events.push(signed(planRemoveMilestone(QA2, MS + 1000, { ...holder(events), id: '111111111111' })))
    const sent: SignedEvent[] = []
    const result = await writeMilestoneChange({
      file: stale,
      read: async () => fold(events),
      plan: (project, at) => planRenameMilestone(QA1, at, { project, folder: FOLDER, id: '111111111111', name: 'Mine' }),
      sign: async (e) => signed(e),
      publish: async (e) => {
        sent.push(e)
        return { ok: false, reason: `conflict: milestones:111111111111 follows ${events.at(-1)!.id}` }
      },
      now: () => MS + 2000,
    })
    assert.deepEqual([result.ok, sent.length], [false, 1])
    assert.match(result.ok ? '' : result.refused, /not on the project's milestones/)
  })
})

/** The project as `projectEvents` hands it to an app that folds in one pass: its fields by change id, and every change it counted. */
function asObject(events: SignedEvent[]) {
  const file = fold(events)
  const fields = Object.fromEntries(Object.entries(file.fields).map(([name, f]) => [name, { value: f.value, id: f.id }]))
  const changes = events.filter((e) => e.kind === 1851).flatMap((event) => fieldsSetBy(event).map(() => ({ event, ms: changedAt(event) })))
  return { address: file.address, record: file.root, eventId: file.root.id, fields, changes }
}

describe("a project's milestones from a one-pass fold", () => {
  it('reads the same plan as the file read: order, a removed one gone, a restored one back in its place', () => {
    const events = [projectRoot(PROJECT_D)]
    for (const [i, name] of ['One', 'Two', 'Three'].entries()) {
      events.push(signed(planAddMilestone(QA1, MS + i * 1000, { ...holder(events), name, id: `${i + 1}`.repeat(12), ...(i === 0 ? { note: 'First.' } : {}) }).change))
    }
    events.push(signed(planMoveMilestone(QA1, MS + 4000, { ...holder(events), id: '333333333333', after: null })!))
    events.push(signed(planRemoveMilestone(QA1, MS + 5000, { ...holder(events), id: '222222222222' })))
    const read = (m: { id: string; number: number; name: string; note?: string }) => [m.number, m.name, m.note ?? '', m.id]
    assert.deepEqual(milestonesOfObject(asObject(events)).map(read), [
      [1, 'Three', '', '333333333333'],
      [2, 'One', 'First.', '111111111111'],
    ])
    events.push(signed(planRestoreMilestone(QA1, MS + 6000, { ...holder(events), id: '222222222222' })))
    assert.deepEqual(milestonesOfObject(asObject(events)).map(read), milestonesOf(fold(events)).map(read))
    assert.equal(milestonesOfObject(asObject(events)).length, 3)
  })

  it('a project with no milestones, or read without its changes, has none', () => {
    const root = projectRoot(PROJECT_D)
    assert.deepEqual(milestonesOfObject(asObject([root])), [])
    const events = [root, signed(planAddMilestone(QA1, MS, { ...holder([root]), name: 'One' }).change)]
    assert.equal(milestonesOfObject(asObject(events)).length, 1)
    assert.deepEqual(milestonesOfObject({ ...asObject(events), changes: undefined }), [])
  })
})

describe("a project's plan", () => {
  const milestones = (names: string[]) => names.map((name, i) => ({ id: `m${i + 1}`, number: i + 1, name, listed: true, prev: { listed: '', name: '', note: '', order: '' }, prevAt: 0 }))
  type Row = { ref: string; milestone?: string; since: number; closed?: boolean }
  const group = (rows: Row[], names = ['Shared package', 'CLI', 'Ship reads it']) =>
    planOf(milestones(names), rows, (row) => ({ milestone: row.milestone, since: row.since, closed: !!row.closed }))?.map((g) => ({
      group: g.milestone?.name ?? 'No milestone',
      state: g.state ?? '',
      closed: g.closed,
      issues: g.issues.map((r) => r.ref).join(' '),
    }))

  it('lists each milestone in order, open issues first in the order they were put in, closed after; No milestone last', () => {
    assert.deepEqual(
      group([
        { ref: 'I-5', milestone: 'm3', since: 50 },
        { ref: 'I-1', milestone: 'm1', since: 10, closed: true },
        { ref: 'I-4', milestone: 'm2', since: 40, closed: true },
        { ref: 'I-3', milestone: 'm2', since: 30 },
        { ref: 'I-2', milestone: 'm2', since: 20 },
        { ref: 'I-6', since: 0 },
        { ref: 'I-7', milestone: 'gone-from-the-list', since: 5 },
      ]),
      [
        { group: 'Shared package', state: 'finished', closed: 1, issues: 'I-1' },
        { group: 'CLI', state: 'building', closed: 1, issues: 'I-2 I-3 I-4' },
        { group: 'Ship reads it', state: '', closed: 0, issues: 'I-5' },
        { group: 'No milestone', state: '', closed: 0, issues: 'I-6 I-7' },
      ],
    )
  })

  it('an empty milestone is neither built nor finished, and is passed over for the one being built', () => {
    assert.deepEqual(group([{ ref: 'I-1', milestone: 'm2', since: 1 }]), [
      { group: 'Shared package', state: '', closed: 0, issues: '' },
      { group: 'CLI', state: 'building', closed: 0, issues: 'I-1' },
      { group: 'Ship reads it', state: '', closed: 0, issues: '' },
    ])
  })

  it('all finished marks none as being built, and no No milestone group when every issue is placed', () => {
    const plan = group([
      { ref: 'I-1', milestone: 'm1', since: 1, closed: true },
      { ref: 'I-2', milestone: 'm2', since: 2, closed: true },
    ], ['Shared package', 'CLI'])
    assert.deepEqual(plan?.map((g) => g.state), ['finished', 'finished'])
  })

  it('a project with no milestones has no plan: its issues list flat', () => {
    assert.equal(group([{ ref: 'I-1', since: 1 }], []), undefined)
  })
})
