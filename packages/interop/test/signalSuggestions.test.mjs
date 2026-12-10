/**
 * A project offered signals — SPEC §6.14, §6.16, §6.1 (HIGH-6).
 *
 * Ship's finder (an agent) suggests that a project list a signal; a person
 * adds it (the list entry, with the accepts marker) or says no, and may undo
 * the no. A Claude signal nobody touched in 30 days fades for agents.
 */
import { describe, test } from 'node:test'
import assert from 'node:assert/strict'
import * as interop from '../dist/index.js'

const { buildSuggestion, suggestionOf, suggestionsFor, answering, buildDecline, buildUndoDecline, buildUndoAdd, listHeads, listAnswer, listedBy, signalFades, SIGNAL_FADE_MS } = interop

const CLAUDE = 'c'.repeat(64)
const MIKY = 'a'.repeat(64)
const KATERINA = 'b'.repeat(64)
const TEAM = '7b32200c-e4c0-4216-b79a-8490fc05e0bd'
const P = '4d01d41c-7f1e-4c55-8a0b-1b2c3d4e5f60'
const PROJECT = { address: `30850:${MIKY}:${P}`, id: P, type: 'osnova.project', team: TEAM }
const S1 = '0d92165a-0d5e-4b8c-9a51-3c2f6f0e7a11'
const S2 = '1e03276b-1e6f-4c9d-8b62-4d3a7a1f8b22'
const T0 = 1_800_000_000_000

let n = 0
const signed = (event) => ({ ...event, id: String(++n).padStart(64, '0'), sig: 'f'.repeat(128) })
const offer = (signal, at = T0, reason = 'Decision: private notes stay private') =>
  signed(buildSuggestion({ pubkey: CLAUDE, file: PROJECT, answer: listAnswer(signal), reason, createdAtMs: at }))
/** A person's entry listing the signal on the project (§6.14). */
const entry = (by, signal, at, value = 'true') => ({
  pubkey: by,
  created_at: Math.floor(at / 1000),
  kind: 1851,
  content: '',
  tags: [['a', PROJECT.address], ['O', P], ['h', TEAM], ['ts', String(at)], ['field', `lists:${signal}`], ['value', value], ['o', signal]],
})
const states = (events) =>
  Object.fromEntries(suggestionsFor(PROJECT, { events, heads: new Map() }).map((s) => [listedBy(s.suggestion), s.state.state]))

describe('a project offered a signal', () => {
  test('the suggestion is about the project, proposes listing the signal and carries its o', () => {
    const s = offer(S1)
    assert.deepEqual(
      s.tags.filter((t) => ['a', 'O', 'K', 'h', 'set', 'o'].includes(t[0])),
      [['a', PROJECT.address], ['O', P], ['K', 'osnova.project'], ['h', TEAM], ['set', `lists:${S1}`, 'true', ''], ['o', S1]],
    )
    assert.equal(s.kind, 1853)
    assert.equal(listedBy(suggestionOf(s)), S1)
  })

  test('one without the o its answer lists is not shown', () => {
    const s = offer(S1)
    assert.equal(suggestionOf({ ...s, tags: s.tags.filter((t) => t[0] !== 'o') }), undefined)
  })

  test('two signals offered to one project by the same finder both wait: replaced is per field', () => {
    const events = [offer(S1, T0), offer(S2, T0 + 1000)]
    assert.deepEqual(states(events), { [S1]: 'waiting', [S2]: 'waiting' })
  })

  test('offering the same signal again replaces the older offer', () => {
    const events = [offer(S1, T0), offer(S1, T0 + 1000)]
    assert.equal(suggestionsFor(PROJECT, { events, heads: new Map() }).length, 1)
  })

  test("Add is the person's entry with the accepts marker, and the suggestion reads accepted by them", () => {
    const s = offer(S1)
    const add = signed(answering(entry(MIKY, S1, T0 + 5000), s.id, 'accepts'))
    assert.deepEqual(add.tags.at(-1), ['e', s.id, '', 'accepts'])
    const [read] = suggestionsFor(PROJECT, { events: [s, add], heads: new Map([[`lists:${S1}`, add.id]]) })
    assert.deepEqual([read.state.state, read.state.by], ['accepted', MIKY])
  })

  test("Undo after Add is a change taking it off that names the add: the suggestion waits again and the list reads as before; anyone else's does not", () => {
    const s = offer(S1)
    const add = signed(answering(entry(MIKY, S1, T0 + 5000), s.id, 'accepts'))
    const undo = signed(buildUndoAdd({ pubkey: MIKY, add, createdAtMs: T0 + 6000 }))
    assert.equal(undo.kind, 1851)
    assert.deepEqual(undo.tags.filter((t) => ['field', 'value', 'prev', 'e', 'o'].includes(t[0])), [['field', `lists:${S1}`], ['o', S1], ['value', 'false'], ['prev', add.id], ['e', add.id, '', 'undoes']])
    const heads = listHeads([add, undo])
    assert.equal(heads.size, 0, 'the list reads as if neither change was made')
    const [read] = suggestionsFor(PROJECT, { events: [s, add, undo], heads })
    assert.equal(read.state.state, 'waiting')
    const theirs = signed({ ...undo, pubkey: KATERINA })
    assert.equal(suggestionsFor(PROJECT, { events: [s, add, theirs], heads: listHeads([add, theirs]) })[0].state.state, 'accepted')
    assert.equal(typeof buildUndoAdd({ pubkey: KATERINA, add, createdAtMs: T0 }), 'string')
  })

  test('✕ declines it for this project; Undo, a kind:5 of that no by its signer, makes it wait again', () => {
    const s = offer(S1)
    const no = signed(buildDecline({ pubkey: KATERINA, suggestion: suggestionOf(s), createdAtMs: T0 + 5000 }))
    assert.equal(states([s, no])[S1], 'declined')
    const undo = signed(buildUndoDecline({ pubkey: KATERINA, decline: no, team: TEAM, createdAtMs: T0 + 6000 }))
    assert.deepEqual(undo.tags, [['e', no.id], ['k', '9101'], ['h', TEAM]])
    assert.equal(undo.kind, 5)
    assert.equal(states([s, no, undo])[S1], 'waiting')
  })

  test("someone else's kind:5 does not undo a no, and nobody builds one for another's no", () => {
    const s = offer(S1)
    const no = signed(buildDecline({ pubkey: KATERINA, suggestion: suggestionOf(s), createdAtMs: T0 + 5000 }))
    const theirs = signed({ pubkey: MIKY, created_at: Math.floor((T0 + 6000) / 1000), kind: 5, tags: [['e', no.id]], content: '' })
    assert.equal(states([s, no, theirs])[S1], 'declined')
    assert.equal(typeof buildUndoDecline({ pubkey: MIKY, decline: no, team: TEAM, createdAtMs: T0 }), 'string')
  })

  test('a withdrawal stays withdrawn when its writer deletes it: only a no is undone', () => {
    const s = offer(S1)
    const back = signed({ pubkey: CLAUDE, created_at: Math.floor((T0 + 5000) / 1000), kind: 9101, content: '', tags: [['h', TEAM], ['e', s.id], ['t', 'suggestion'], ['action', 'withdrawn']] })
    const del = signed({ pubkey: CLAUDE, created_at: Math.floor((T0 + 6000) / 1000), kind: 5, tags: [['e', back.id]], content: '' })
    assert.equal(states([s, back, del])[S1], undefined)
  })
})

describe('a signal fades for agents (§6.1)', () => {
  const isPerson = (k) => k !== CLAUDE
  const comment = (by, at) => signed({ pubkey: by, created_at: Math.floor(at / 1000), kind: 1111, content: 'x', tags: [] })
  const base = { markedBy: CLAUDE, markedAt: T0, touches: [], added: false, isPerson }

  test("Claude's signal nobody touched fades after 30 days, not before", () => {
    assert.equal(signalFades({ ...base, now: T0 + SIGNAL_FADE_MS - 1 }), false)
    assert.equal(signalFades({ ...base, now: T0 + SIGNAL_FADE_MS + 1 }), true)
  })

  test("a person's comment restarts the 30 days; an agent's does not", () => {
    const now = T0 + SIGNAL_FADE_MS + 10 * 86_400_000
    assert.equal(signalFades({ ...base, touches: [comment(MIKY, T0 + 20 * 86_400_000)], now }), false)
    assert.equal(signalFades({ ...base, touches: [comment(CLAUDE, T0 + 20 * 86_400_000)], now }), true)
  })

  test('one a person marked, or one a person added to a project the reader can read, never fades', () => {
    const now = T0 + 10 * SIGNAL_FADE_MS
    assert.equal(signalFades({ ...base, markedBy: KATERINA, now }), false)
    assert.equal(signalFades({ ...base, added: true, now }), false)
  })
})
