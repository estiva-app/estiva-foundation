/**
 * A highlight's source on its first record — SPEC §6.1, §13.6.1; TYPES `osnova.highlight`.
 * What goes on the wire, and what a reader takes back from a stranger's tags,
 * read as the relay checks them.
 */
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { highlightSourceOf, highlightSourceTags } from '../dist/index.js'

const PAGE = '43141b84-9a55-46f6-b85c-33d18d8a7c4b'
const OTHER = 'd2c1dda2-7d48-4c6e-a465-d3d9ab139c67'
const SAVE = '63b4ae0c5ac75a748c4602727a01e468b6abfa84dfddd1535b58ec20dc682dda'
const head = [['d', '7d42e43d-0000-4000-8000-000000000001'], ['k', 'osnova.highlight'], ['h', 'a78e60b1-a41f-48c9-bcb0-6ceacdee8c69']]

describe('a highlight source', () => {
  it('goes on the wire as o, part, quote and the marked save, and reads back the same', () => {
    const source = { file: PAGE, blocks: ['b1', 'b2'], quote: { start: 'kind of lost' }, pin: SAVE }
    const tags = highlightSourceTags(source)
    assert.deepEqual(tags, [
      ['o', PAGE],
      ['part', PAGE, 'b1', 'b2'],
      ['quote', 'kind of lost'],
      ['e', SAVE, '', 'marked'],
    ])
    assert.deepEqual(highlightSourceOf({ kind: 30852, tags: [...head, ...tags] }), source)
    // Whole blocks marked carry no quote.
    const whole = highlightSourceTags({ file: PAGE, blocks: ['b1'], pin: SAVE })
    assert.deepEqual(highlightSourceOf({ kind: 30852, tags: [...head, ...whole] }), { file: PAGE, blocks: ['b1'], pin: SAVE })
  })

  it('is read from no stranger tags the relay would refuse, and from no other type', () => {
    const ok = highlightSourceTags({ file: PAGE, blocks: ['b1'], pin: SAVE })
    const without = (name: string) => ok.filter((t) => t[0] !== name)
    const cases: Record<string, string[][]> = {
      'no o': without('o'),
      'o elsewhere': [['o', OTHER], ...without('o')],
      'two o': [['o', OTHER], ...ok],
      'two parts': [...ok, ['part', PAGE, 'b2']],
      'an address in part': [['o', PAGE], ['part', `30842:${'ab'.repeat(32)}:${PAGE}`, 'b1'], ['e', SAVE, '', 'marked']],
      'no pin': without('e'),
      'an e without its marker': [...without('e'), ['e', SAVE]],
      'two quotes': [...ok, ['quote', 'a'], ['quote', 'b']],
    }
    for (const [name, tags] of Object.entries(cases)) {
      assert.equal(highlightSourceOf({ kind: 30852, tags: [...head, ...tags] }), undefined, name)
    }
    assert.equal(highlightSourceOf({ kind: 30852, tags: [head[0], ['k', 'osnova.issue'], head[2], ...ok] }), undefined)
    // A page that names the type: the relay never checked its source.
    assert.equal(highlightSourceOf({ kind: 30842, tags: [...head, ...ok] }), undefined)
  })

  it('refuses to write a source the relay would refuse', () => {
    assert.throws(() => highlightSourceTags({ file: `30842:${'ab'.repeat(32)}:${PAGE}`, blocks: ['b1'], pin: SAVE }))
    assert.throws(() => highlightSourceTags({ file: PAGE, blocks: [], pin: SAVE }))
    assert.throws(() => highlightSourceTags({ file: PAGE, blocks: ['b1'], pin: 'not-an-id' }))
    // A run a reader would read otherwise: a duplicate, or an id no reader keeps.
    assert.throws(() => highlightSourceTags({ file: PAGE, blocks: ['b1', 'b1'], pin: SAVE }))
    assert.throws(() => highlightSourceTags({ file: PAGE, blocks: ['b1', 'x y'], pin: SAVE }))
  })
})
