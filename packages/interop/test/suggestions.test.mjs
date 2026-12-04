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

const { buildSuggestion, suggestionOf, suggestionState, suggestionsFor, answering, buildDecline, todoAnswer, todoPlaceOf } = interop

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
    ])
  })

  test('a new follow-up project is named by its title, for whoever accepts to make', () => {
    const event = suggest({ to: 'new-project', title: ' Later carried ' })
    assert.deepEqual(event.tags.slice(5), [
      ['form', 'osnova.issue', ''],
      ['new', 'osnova.project', 'Later carried'],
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

    const withdrawal = signed({ pubkey: LOOP, created_at: T0 / 1000 + 3, kind: 5, content: '', tags: [['e', loops.id]] })
    const notTheirs = signed({ pubkey: MIKY, created_at: T0 / 1000 + 3, kind: 5, content: '', tags: [['e', second.id]] })
    const after = suggestionsFor({ id: X, team: TEAM }, { events: [...events, withdrawal, notTheirs], heads: new Map() })
    assert.deepEqual(after.map((l) => l.suggestion.by), [CLAUDE])
  })
})
