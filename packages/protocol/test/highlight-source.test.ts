// A highlight's sources on the wire (SPEC §6.1, TYPES `osnova.highlight`):
// what an app writes is what the relay accepts and every reader reads back.
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { highlightSourceOf, highlightSourceTags, highlightStanding, markedByPerson, passagesOf, resolvePassage, withPassage } from '../dist/index.js'

const PAGE = 'a78e60b1-0000-4000-8000-000000000002'
const SAVE = '63b4ae0c5ac75a748c4602727a01e468b6abfa84dfddd1535b58ec20dc682dda'
const NOTE = '1111ae0c5ac75a748c4602727a01e468b6abfa84dfddd1535b58ec20dc682dda'
const head = [['d', 'a78e60b1-0000-4000-8000-000000000001'], ['k', 'osnova.highlight'], ['h', 'a78e60b1-0000-4000-8000-0000000000ff']]

describe('a highlight with several sources', () => {
  it('goes on the wire as its file in o and its passages in one sources value, and reads back the same', () => {
    const sources = {
      file: PAGE,
      passages: [
        { blocks: ['b1', 'b2'], pin: SAVE, quote: { start: 'kind of lost', end: 'conversation' } },
        { comment: NOTE, quote: { start: 'agreed' } },
      ],
    }
    const tags = highlightSourceTags(sources)
    assert.deepEqual(tags, [
      ['o', PAGE],
      ['set', 'sources', JSON.stringify([
        { part: ['b1', 'b2'], pin: SAVE, quote: { start: 'kind of lost', end: 'conversation' } },
        { comment: NOTE, quote: { start: 'agreed' } },
      ])],
    ])
    assert.deepEqual(highlightSourceOf({ kind: 30852, tags: [...head, ...tags] }), sources)
  })

  it('adds a passage by writing the whole list again with it at the end', () => {
    const first = [{ blocks: ['b1'], pin: SAVE }]
    assert.deepEqual(passagesOf(withPassage(first, { comment: NOTE })), [...first, { comment: NOTE }])
  })

  it('is read from no value the relay would refuse, and from no other type or kind', () => {
    const ok = highlightSourceTags({ file: PAGE, passages: [{ blocks: ['b1'], pin: SAVE }] })
    const value = (v: unknown) => [['o', PAGE], ['set', 'sources', JSON.stringify(v)]]
    const cases: Record<string, string[][]> = {
      'no o': ok.filter((t) => t[0] !== 'o'),
      'two o': [['o', PAGE], ...ok],
      'not JSON': [['o', PAGE], ['set', 'sources', 'b1']],
      'no passages': value([]),
      'a part with no pin': value([{ part: ['b1'] }]),
      'a block id no reader keeps': value([{ part: ['x y'], pin: SAVE }]),
      'a comment and a part at once': value([{ comment: NOTE, part: ['b1'], pin: SAVE }]),
      'a stranger key': value([{ comment: NOTE, file: PAGE }]),
      'a quote as plain words': value([{ comment: NOTE, quote: 'agreed' }]),
      'the same block twice': value([{ part: ['b1', 'b1'], pin: SAVE }]),
      'a run of 65 blocks': value([{ part: Array.from({ length: 65 }, (_, i) => `b${i}`), pin: SAVE }]),
      // 501 characters outside the BMP: 1,002 UTF-16 units, as the relay counts.
      'a quote long in UTF-16': value([{ comment: NOTE, quote: { start: '😀'.repeat(501) } }]),
      'sources as field and value': [['o', PAGE], ['field', 'sources'], ['value', ok[1][2]]],
      'sources set twice': [...ok, ok[1]],
    }
    for (const [name, tags] of Object.entries(cases)) {
      assert.equal(highlightSourceOf({ kind: 30852, tags: [...head, ...tags] }), undefined, name)
    }
    assert.equal(highlightSourceOf({ kind: 30852, tags: [head[0], ['k', 'osnova.issue'], head[2], ...ok] }), undefined)
    // A page that names the type: the relay never checked its sources.
    assert.equal(highlightSourceOf({ kind: 30842, tags: [...head, ...ok] }), undefined)
  })

  it('refuses to write a passage the relay would refuse', () => {
    const write = (passages: unknown[]) => () => highlightSourceTags({ file: PAGE, passages: passages as never })
    assert.throws(write([]), /1 to 50 passages/)
    assert.throws(write([{ blocks: [], pin: SAVE }]), /valid, distinct ids/)
    assert.throws(write([{ blocks: ['b1', 'b1'], pin: SAVE }]), /valid, distinct ids/)
    assert.throws(write([{ blocks: ['b1'], pin: 'not-an-id' }]), /pins a save/)
    assert.throws(write([{ comment: 'x' }]), /names it by its event id/)
    assert.throws(write([{ comment: NOTE, quote: { start: '' } }]), /a comment's quote/)
    assert.throws(() => highlightSourceTags({ file: `30842:${'ab'.repeat(32)}:${PAGE}`, passages: [{ comment: NOTE }] }), /by id/)
  })
})

describe('a page draws the highlights marked from it', () => {
  const para = (id: string, text: string) => ({ type: 'paragraph', id, content: [{ type: 'text', text }] })
  const page = (...blocks: object[]) => JSON.stringify({ type: 'doc', content: blocks })
  const TEXT = page(para('b1', 'they are kind of lost in the conversation'), para('b2', 'then we keep notes out'))
  const said = { blocks: ['b1'], pin: SAVE, quote: { start: 'kind of lost' } }

  it('finds the quoted words in their block, and keeps the passage when its words were reworded', () => {
    const at = resolvePassage(said, TEXT, 'blocks')
    assert.equal(at?.state, 'resolved')
    assert.deepEqual(at?.state === 'resolved' ? at.words : undefined, { start: { block: 'b1', offset: 9 }, end: { block: 'b1', offset: 21 } })
    assert.equal(resolvePassage(said, page(para('b1', 'they seem lost'), para('b2', 'x')), 'blocks')?.state, 'reworded')
    assert.equal(resolvePassage({ blocks: ['b2'], pin: SAVE }, TEXT, 'blocks')?.state, 'resolved')
  })

  it('reads a passage whose blocks were all cut as detached, and a comment passage as not in the text', () => {
    assert.equal(resolvePassage(said, page(para('b2', 'then we keep notes out')), 'blocks')?.state, 'detached')
    assert.equal(resolvePassage({ comment: NOTE }, TEXT, 'blocks'), undefined)
  })

  it('stands while any passage is left, and with every one gone stays only when a person marked it', () => {
    assert.equal(highlightStanding([true, false], false), 'standing')
    assert.equal(highlightStanding([true, true], false), 'gone')
    assert.equal(highlightStanding([true], true), 'kept')
  })

  it('never takes away a highlight it read no passage of: one without sources keeps its own status', () => {
    assert.equal(highlightStanding([], false), 'standing')
  })

  it('counts a person who added a passage as marking it, and a bot or service key as nobody', () => {
    const BOT = 'b'.repeat(64)
    const PERSON = 'c'.repeat(64)
    const isPerson = (pk: string) => pk === PERSON
    assert.equal(markedByPerson({ pubkey: BOT }, [], isPerson), false)
    assert.equal(markedByPerson({ pubkey: BOT }, [BOT], isPerson), false)
    assert.equal(markedByPerson({ pubkey: BOT }, [PERSON], isPerson), true)
    assert.equal(markedByPerson({ pubkey: PERSON }, [], isPerson), true)
  })
})
