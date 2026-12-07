/**
 * A suggested change — SPEC §6.16.
 *
 * Claude records a To-do and suggests where it goes; a person accepts with
 * their own change, gives another answer, or turns it down. The events here
 * are the ones each side puts on the wire.
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import * as interop from '../dist/index.js'

const { buildSuggestion, suggestionOf, suggestionState, suggestionsFor, answering, buildDecline, buildWithdrawal, suggestionRefusal, todoAnswer, todoPlaceOf } =
  interop

const CLAUDE = 'c'.repeat(64)
const MIKY = 'a'.repeat(64)
const LOOP = 'd'.repeat(64)
const TEAM = '7b32200c-e4c0-4216-b79a-8490fc05e0bd'
const OTHER_TEAM = '11111111-2222-4333-8444-555555555555'
const X = '0d92165a-0d5e-4b8c-9a51-3c2f6f0e7a11'
const TODO = `30852:${CLAUDE}:${X}`
const PROJECT = `30850:${MIKY}:4d01d41c-7f1e-4c55-8a0b-1b2c3d4e5f60`
const FILE = { address: TODO, id: X, type: 'osnova.highlight', team: TEAM }
const T0 = 1_800_000_000_000

let n = 0
/** Sign as the relay would hand it back: an id that orders by creation here. */
const signed = (event) => ({ ...event, id: String(++n).padStart(64, '0'), sig: 'f'.repeat(128) })
const suggest = (place, { by = CLAUDE, at = T0, reason = 'This project made the chip.', heads = { statusHead: '', formHead: '' } } = {}) =>
  signed(buildSuggestion({ pubkey: by, file: FILE, answer: todoAnswer(place, heads), reason, createdAtMs: at }))
/** A change to the To-do, as an app writes one. */
const change = (by, at, sets, extra = []) => ({
  pubkey: by,
  created_at: Math.floor(at / 1000),
  kind: 1851,
  content: '',
  tags: [['a', TODO], ['O', X], ['K', 'osnova.highlight'], ['h', TEAM], ['ts', String(at)], ...sets.map(([f, v, p]) => ['set', f, v, p]), ...extra],
})
const read = (event, events, heads = {}) =>
  suggestionState(suggestionOf(event), { events, heads: new Map(Object.entries(heads)) })

describe('a suggestion on the wire', () => {
  test('to make a To-do an issue it names the target type and the exact project, never a ready change', () => {
    const event = buildSuggestion({
      pubkey: CLAUDE,
      file: FILE,
      answer: todoAnswer({ to: 'issue', project: PROJECT }, { statusHead: '', formHead: '' }),
      reason: '  This project made the chip.  ',
      createdAtMs: T0,
    })
    assert.equal(event.kind, 1853)
    assert.equal(event.pubkey, CLAUDE)
    assert.equal(event.content, 'This project made the chip.')
    assert.deepEqual(event.tags, [
      ['a', TODO],
      ['O', X],
      ['K', 'osnova.highlight'],
      ['h', TEAM],
      ['ts', String(T0)],
      ['form', 'osnova.issue', ''],
      ['A', PROJECT],
      // It rests on the status too: answered another way, it lapses.
      ['based', 'status', ''],
    ])
    // No `set form <address>`: the address holds the accepting signer's key.
    assert.ok(!event.tags.some((t) => t[0] === 'set'))
  })

  test('to turn a To-do down it sets the status with its stage and the change it was based on', () => {
    const event = buildSuggestion({
      pubkey: CLAUDE,
      file: FILE,
      answer: todoAnswer({ to: 'turn-down' }, { statusHead: 'ab'.repeat(32), formHead: '' }),
      reason: 'Peek already does this.',
      createdAtMs: T0,
    })
    assert.deepEqual(event.tags.slice(5), [
      ['set', 'status', 'rejected', 'ab'.repeat(32)],
      ['stage', 'status', 'dropped'],
      ['based', 'form', ''],
    ])
  })

  test('a new follow-up project is named by its title, for whoever accepts to make', () => {
    const event = suggest({ to: 'new-project', title: ' Later carried ' })
    assert.deepEqual(event.tags.slice(5), [
      ['form', 'osnova.issue', ''],
      ['new', 'osnova.project', 'Later carried'],
      ['based', 'status', ''],
    ])
    assert.deepEqual(todoPlaceOf(suggestionOf(event).answer), { to: 'new-project', title: 'Later carried' })
  })

  test('one with no reason, or proposing nothing, is not built and not shown', () => {
    const base = { pubkey: CLAUDE, file: FILE, createdAtMs: T0 }
    assert.equal(typeof buildSuggestion({ ...base, answer: todoAnswer({ to: 'keep' }, { statusHead: '', formHead: '' }), reason: '  ' }), 'string')
    assert.equal(typeof buildSuggestion({ ...base, answer: {}, reason: 'Why' }), 'string')
    const stored = suggest({ to: 'keep' })
    assert.equal(suggestionOf({ ...stored, content: '' }), undefined)
    assert.equal(suggestionOf({ ...stored, tags: stored.tags.filter((t) => t[0] !== 'set') }), undefined)
    assert.equal(suggestionOf({ ...stored, tags: stored.tags.filter((t) => t[0] !== 'O') }), undefined)
  })

  test('a reader gets back the place, who suggested and why', () => {
    const stored = suggest({ to: 'issue', project: PROJECT }, { reason: 'It is about the chip.' })
    const s = suggestionOf(stored)
    assert.equal(s.by, CLAUDE)
    assert.equal(s.reason, 'It is about the chip.')
    assert.deepEqual(s.file, FILE)
    assert.deepEqual(todoPlaceOf(s.answer), { to: 'issue', project: PROJECT })
    assert.deepEqual(todoPlaceOf(suggestionOf(suggest({ to: 'keep' })).answer), { to: 'keep' })
    assert.deepEqual(todoPlaceOf(suggestionOf(suggest({ to: 'turn-down' })).answer), { to: 'turn-down' })
    // An answer this reader does not know has no place, so no accept is offered.
    assert.equal(todoPlaceOf({ sets: [{ field: 'assignee', value: MIKY, basedOn: '' }] }), undefined)
  })
})

describe('what a suggestion reads as', () => {
  test('left alone it waits', () => {
    const s = suggest({ to: 'turn-down' })
    assert.deepEqual(read(s, [s]), { state: 'waiting' })
  })

  test("a person's change that names it accepts it, signed by that person", () => {
    const s = suggest({ to: 'turn-down' })
    const accept = signed(answering(change(MIKY, T0 + 5000, [['status', 'rejected', '']], [['stage', 'status', 'dropped']]), s.id, 'accepts'))
    assert.deepEqual(accept.tags.at(-1), ['e', s.id, '', 'accepts'])
    assert.equal(accept.pubkey, MIKY)
    assert.deepEqual(read(s, [s, accept], { status: accept.id }), { state: 'accepted', by: MIKY, at: T0 + 5000, change: accept.id })
  })

  test('accepted stays accepted when the file is changed again afterwards', () => {
    const s = suggest({ to: 'turn-down' })
    const accept = signed(answering(change(MIKY, T0 + 5000, [['status', 'rejected', '']]), s.id, 'accepts'))
    const back = signed(change(MIKY, T0 + 9000, [['status', 'proposed', accept.id]]))
    assert.equal(read(s, [s, accept, back], { status: back.id }).state, 'accepted')
  })

  test('another answer that names it declines it, and a turn-down on its own does too', () => {
    const s = suggest({ to: 'turn-down' })
    const other = signed(answering(change(MIKY, T0 + 5000, [['status', 'open', '']]), s.id, 'declines'))
    assert.deepEqual(read(s, [s, other], { status: other.id }), { state: 'declined', by: MIKY, at: T0 + 5000 })

    const outdated = suggest({ to: 'keep' }, { by: LOOP })
    const no = signed(buildDecline({ pubkey: MIKY, suggestion: suggestionOf(outdated), note: 'Still true.', createdAtMs: T0 + 7000 }))
    assert.equal(no.kind, 9101)
    assert.deepEqual(no.tags, [['h', TEAM], ['e', outdated.id], ['t', 'suggestion'], ['action', 'declined'], ['ts', String(T0 + 7000)]])
    assert.equal(no.content, 'Still true.')
    // Nothing about the file changed, and it is no longer offered.
    assert.deepEqual(read(outdated, [outdated, no]), { state: 'declined', by: MIKY, at: T0 + 7000 })
  })

  test('a marker on another file, a decline filed in another team and a thread resolution change nothing', () => {
    const s = suggest({ to: 'turn-down' })
    const elsewhere = signed(answering({ ...change(MIKY, T0 + 5000, [['status', 'rejected', '']]), tags: [['a', PROJECT], ['O', 'another'], ['h', TEAM]] }, s.id, 'accepts'))
    const no = buildDecline({ pubkey: MIKY, suggestion: suggestionOf(s), createdAtMs: T0 + 6000 })
    const otherTeam = signed({ ...no, tags: no.tags.map((t) => (t[0] === 'h' ? ['h', OTHER_TEAM] : t)) })
    const resolved = signed({ ...no, tags: no.tags.map((t) => (t[0] === 't' ? ['t', 'resolution'] : t[0] === 'action' ? ['action', 'resolved'] : t)) })
    const bare = signed({ ...change(MIKY, T0 + 6500, [['title', 'New words', '']]), tags: [...change(MIKY, T0 + 6500, [['title', 'New words', '']]).tags, ['e', s.id]] })
    assert.deepEqual(read(s, [s, elsewhere, otherTeam, resolved, bare], { title: bare.id }), { state: 'waiting' })
  })

  test('it lapses when the field it would set has changed since, and not when another field has', () => {
    const s = suggest({ to: 'turn-down' })
    const reworded = signed(change(MIKY, T0 + 3000, [['title', 'Sharper words', '']]))
    assert.deepEqual(read(s, [s, reworded], { title: reworded.id }), { state: 'waiting' })
    const answered = signed(change(MIKY, T0 + 4000, [['status', 'open', '']]))
    assert.deepEqual(read(s, [s, reworded, answered], { title: reworded.id, status: answered.id }), { state: 'lapsed' })
  })

  test('a suggested convert lapses once the file has converted, or its project is gone', () => {
    const s = suggest({ to: 'issue', project: PROJECT })
    assert.deepEqual(read(s, [s]), { state: 'waiting' })
    assert.deepEqual(read(s, [s], { form: 'ee'.repeat(32) }), { state: 'lapsed' })
    const gone = suggestionState(suggestionOf(s), { events: [s], heads: new Map(), parentGone: (a) => a === PROJECT })
    assert.deepEqual(gone, { state: 'lapsed' })
  })

  test('a suggestion into a milestone carries it beside the convert, and reads back as that place', () => {
    const s = suggest({ to: 'issue', project: PROJECT, milestone: 'm3' }, { heads: { statusHead: '', formHead: '', milestoneHead: 'bb'.repeat(32) } })
    assert.deepEqual(
      s.tags.filter((t) => ['set', 'form', 'A', 'based'].includes(t[0])),
      [['set', 'milestone', 'm3', 'bb'.repeat(32)], ['form', 'osnova.issue', ''], ['A', PROJECT], ['based', 'status', '']],
    )
    assert.deepEqual(todoPlaceOf(suggestionOf(s).answer), { to: 'issue', project: PROJECT, milestone: 'm3' })
    // Known only as a whole: another field beside the convert, or a milestone with a new project, is not this answer.
    const form = { type: 'osnova.issue', basedOn: '', parent: PROJECT }
    assert.equal(todoPlaceOf({ form, sets: [{ field: 'assignee', value: MIKY, basedOn: '' }] }), undefined)
    assert.equal(todoPlaceOf({ form: { type: 'osnova.issue', basedOn: '', newParent: { type: 'osnova.project', title: 'Next' } }, sets: [{ field: 'milestone', value: 'm3', basedOn: '' }] }), undefined)
  })

  test('a suggestion into a milestone waits while the project lists it, lapses while it does not, and comes back when it is restored', () => {
    const s = suggest({ to: 'issue', project: PROJECT, milestone: 'm3' })
    let listed = true
    const context = { events: [s], heads: new Map(), parentLacks: (a, field, value) => a === PROJECT && field === 'milestone' && !(listed && value === 'm3') }
    assert.deepEqual(suggestionState(suggestionOf(s), context), { state: 'waiting' })
    listed = false
    assert.deepEqual(suggestionState(suggestionOf(s), context), { state: 'lapsed', because: 'parent-lacks' })
    // Answered another way while the milestone is off the list: over for good, so no reason that says it comes back.
    assert.deepEqual(suggestionState(suggestionOf(s), { ...context, heads: new Map([['form', 'cc'.repeat(32)]]) }), { state: 'lapsed' })
    listed = true
    assert.deepEqual(suggestionState(suggestionOf(s), context), { state: 'waiting' })
  })

  test('a convert into the milestone accepts it; a convert into the project with no milestone does not', () => {
    const s = suggest({ to: 'issue', project: PROJECT, milestone: 'm3' })
    const into = (milestone) => signed(answering(change(MIKY, T0 + 5000, [['form', `30851:${MIKY}:issue`, ''], ['project', PROJECT, ''], ['milestone', milestone, '']]), s.id, 'accepts'))
    const bare = into('')
    assert.notEqual(read(s, [s, bare], { form: bare.id, milestone: bare.id }).state, 'accepted')
    const right = into('m3')
    assert.equal(read(s, [s, right], { form: right.id, milestone: right.id }).state, 'accepted')
  })

  test("the signer's newer suggestion replaces the older one, another signer's waits beside it, and a withdrawn one is gone", () => {
    const first = suggest({ to: 'keep' }, { at: T0 })
    const second = suggest({ to: 'turn-down' }, { at: T0 + 1000 })
    const loops = suggest({ to: 'keep' }, { by: LOOP, at: T0 + 2000, reason: 'No file has three forms yet.' })
    const events = [first, second, loops]
    assert.deepEqual(read(first, events), { state: 'replaced', by: second.id })
    assert.deepEqual(read(second, events), { state: 'waiting' })
    assert.deepEqual(read(loops, events), { state: 'waiting' })

    const listed = suggestionsFor({ id: X, team: TEAM }, { events, heads: new Map() })
    assert.deepEqual(listed.map((l) => [l.suggestion.by, l.state.state]), [[LOOP, 'waiting'], [CLAUDE, 'waiting']])

    const withdrawal = signed(buildWithdrawal({ pubkey: LOOP, suggestion: suggestionOf(loops), createdAtMs: T0 + 3000 }))
    // A deletion says nothing about a suggestion: the relay refuses one, and a reader ignores one.
    const deletion = signed({ pubkey: CLAUDE, created_at: T0 / 1000 + 3, kind: 5, content: '', tags: [['e', second.id]] })
    const after = suggestionsFor({ id: X, team: TEAM }, { events: [...events, withdrawal, deletion], heads: new Map() })
    assert.deepEqual(after.map((l) => l.suggestion.by), [CLAUDE])
  })
})

describe('who answered, and what still stands', () => {
  test('a marker on a change that does not make the suggested change accepts nothing', () => {
    const s = suggest({ to: 'turn-down' })
    const reworded = signed(answering(change(MIKY, T0 + 5000, [['summary', 'One word', '']]), s.id, 'accepts'))
    assert.deepEqual(read(s, [s, reworded], { summary: reworded.id }), { state: 'waiting' })
    // Nor does one that sets the field to another value: that is another answer, and the suggestion lapses.
    const kept = signed(answering(change(MIKY, T0 + 6000, [['status', 'open', '']]), s.id, 'accepts'))
    assert.deepEqual(read(s, [s, kept], { status: kept.id }), { state: 'lapsed' })
    // A convert is accepted by the change that sets the form.
    const toIssue = suggest({ to: 'issue', project: PROJECT })
    const converted = signed(answering(change(MIKY, T0 + 7000, [['form', `30851:${MIKY}:${X}`, '']]), toIssue.id, 'accepts'))
    assert.equal(read(toIssue, [toIssue, converted], { form: converted.id }).state, 'accepted')
  })

  test("an answer from someone the company's rule does not let answer says nothing", () => {
    const s = suggest({ to: 'turn-down' }, { by: MIKY })
    const onlyPeople = (pubkey) => pubkey !== CLAUDE && pubkey !== LOOP
    const agentNo = signed(buildDecline({ pubkey: LOOP, suggestion: suggestionOf(s), createdAtMs: T0 + 2000 }))
    const agentYes = signed(answering(change(CLAUDE, T0 + 3000, [['status', 'rejected', '']]), s.id, 'accepts'))
    const weighed = (events, heads = {}) =>
      suggestionState(suggestionOf(s), { events, heads: new Map(Object.entries(heads)), mayAnswer: onlyPeople })
    assert.deepEqual(weighed([s, agentNo]), { state: 'waiting' })
    // The agent's change still moved the status, so the suggestion lapses; it is not "accepted by Claude".
    assert.deepEqual(weighed([s, agentNo, agentYes], { status: agentYes.id }), { state: 'lapsed' })
    // Without a rule, every signer's answer counts.
    assert.equal(read(s, [s, agentNo]).state, 'declined')
  })

  test('its signer takes a waiting suggestion back with a signed statement; an answered one stays answered', () => {
    const s = suggest({ to: 'keep' })
    const back = signed(buildWithdrawal({ pubkey: CLAUDE, suggestion: suggestionOf(s), createdAtMs: T0 + 4000 }))
    assert.equal(back.kind, 9101)
    assert.deepEqual(back.tags, [['h', TEAM], ['e', s.id], ['t', 'suggestion'], ['action', 'withdrawn'], ['ts', String(T0 + 4000)]])
    assert.deepEqual(read(s, [s, back]), { state: 'withdrawn' })
    assert.deepEqual(suggestionsFor({ id: X, team: TEAM }, { events: [s, back], heads: new Map() }), [])
    // Nobody else takes it back.
    assert.equal(typeof buildWithdrawal({ pubkey: MIKY, suggestion: suggestionOf(s), createdAtMs: T0 }), 'string')
    const notTheirs = signed({ ...back, pubkey: MIKY })
    assert.deepEqual(read(s, [s, notTheirs]), { state: 'waiting' })
    // Miky said no first: it still reads turned down, by him.
    const no = signed(buildDecline({ pubkey: MIKY, suggestion: suggestionOf(s), createdAtMs: T0 + 3000 }))
    assert.deepEqual(read(s, [s, no, back]), { state: 'declined', by: MIKY, at: T0 + 3000 })
  })

  test('a different answer through the other field lapses it, with no marker from the app that wrote it', () => {
    const toIssue = suggest({ to: 'issue', project: PROJECT })
    const notDoing = signed(change(MIKY, T0 + 3000, [['status', 'rejected', '']]))
    assert.deepEqual(read(toIssue, [toIssue, notDoing], { status: notDoing.id }), { state: 'lapsed' })
    const turnDown = suggest({ to: 'turn-down' })
    assert.deepEqual(read(turnDown, [turnDown], { form: 'ee'.repeat(32) }), { state: 'lapsed' })
  })

  test("a field no change has set reads the same whether its base is written '' or as the first record", () => {
    const FIRST = '1f'.repeat(32)
    const written = suggest({ to: 'turn-down' })
    const at = (heads) => suggestionState(suggestionOf(written), { events: [written], heads: new Map(Object.entries(heads)), first: FIRST })
    assert.deepEqual(at({ status: FIRST, title: FIRST }), { state: 'waiting' })
    const fromFieldRead = suggest({ to: 'turn-down' }, { heads: { statusHead: FIRST, formHead: FIRST } })
    assert.deepEqual(suggestionState(suggestionOf(fromFieldRead), { events: [fromFieldRead], heads: new Map(), first: FIRST }), { state: 'waiting' })
  })

  test('a deleted file shows no suggestion, and a reader shows nothing the writer refuses to build', () => {
    const s = suggest({ to: 'keep' })
    assert.deepEqual(suggestionsFor({ id: X, team: TEAM }, { events: [s], heads: new Map(), deleted: true }), [])
    const toIssue = suggest({ to: 'issue', project: PROJECT })
    assert.equal(suggestionOf({ ...toIssue, tags: [...toIssue.tags, ['new', 'osnova.project', 'Later carried']] }), undefined)
    assert.equal(suggestionOf({ ...s, tags: [...s.tags, ['set', 'status', 'rejected', '']] }), undefined)
    assert.equal(suggestionOf({ ...s, tags: [...s.tags, ['set', 'form', `30851:${MIKY}:${X}`, '']] }), undefined)
  })

  test("the relay's refusal reaches a person in plain words", () => {
    assert.equal(suggestionRefusal(`conflict: form follows ${'ab'.repeat(32)}`), 'It was made into something else since, so nothing was suggested.')
    assert.equal(suggestionRefusal('invalid: the file is deleted; nothing is suggested about it'), 'It was deleted, so nothing was suggested.')
    assert.equal(suggestionRefusal("invalid: the file's first record is not on this relay"), "It can't be found, or you can't see it any more.")
    assert.equal(suggestionRefusal('rate-limited: slow down'), 'rate-limited: slow down')
  })
})
