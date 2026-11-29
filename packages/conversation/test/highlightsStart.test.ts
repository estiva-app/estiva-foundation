// A person's first look at a list of highlights (§11.1 `highlights:<word>:file:<d>`, THE-28): written once, copied
// forward, never advanced, and what makes a highlight created after it new until it is opened.
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { advanceContexts, fileContext, highlightsFirstLook, isNewHighlight, parseReadStateBlob } from '../dist/index.js'

const PROJECT = '636ba7cd-9100-42cd-94c6-793eda3eb2fc'
const ISSUE = 'c85c9f3d-2d94-4929-8f3f-ff7fc20394fa'
const ENTRY = `30852:${'b'.repeat(64)}:f34cf3d3-64ea-4e97-ab1b-256f5cdedada`
const LOOK_MS = 1_795_900_000_000
const LOOK = LOOK_MS / 1000

describe('a first look at a list of highlights (§11.1)', () => {
  it('opening the Journal publishes a start for Decisions and for Updates at the clock, and for no other word', () => {
    const { contexts } = advanceContexts({}, highlightsFirstLook({}, ['decision', 'update'], PROJECT, LOOK_MS))
    assert.deepEqual(contexts, { [`highlights:decision:file:${PROJECT}`]: LOOK, [`highlights:update:file:${PROJECT}`]: LOOK })
  })

  it('a later look on another device copies the start another slot holds, and never moves it', () => {
    const merged = { [`highlights:decision:file:${PROJECT}`]: LOOK }
    const { contexts } = advanceContexts({}, highlightsFirstLook(merged, ['decision'], PROJECT, LOOK_MS + 86_400_000))
    assert.equal(contexts[`highlights:decision:file:${PROJECT}`], LOOK)
  })

  it('the start survives a blob round trip, so another app reads the same first look', () => {
    const { contexts } = advanceContexts({}, highlightsFirstLook({}, ['update'], ISSUE, LOOK_MS))
    const blob = JSON.stringify({ v: 1, contexts })
    assert.equal(parseReadStateBlob(blob)?.contexts[`highlights:update:file:${ISSUE}`], LOOK)
  })

  it('a key that names no word or no file id is never published', () => {
    const { contexts } = advanceContexts({}, { [`highlights:Decision:file:${PROJECT}`]: LOOK, 'highlights:decision:file:not-a-uuid': LOOK, [`highlights::file:${PROJECT}`]: LOOK })
    assert.deepEqual(contexts, {})
  })
})

describe('is a highlight new (§11.1)', () => {
  const start = { [`highlights:decision:file:${PROJECT}`]: LOOK }
  const entry = (createdAt: number, word = 'decision') => ({ address: ENTRY, word, createdAt })

  it('one created after the first look and never opened is new', () => {
    assert.equal(isNewHighlight(start, entry(LOOK + 60), PROJECT), true)
  })
  it('one created before the first look is not', () => {
    assert.equal(isNewHighlight(start, entry(LOOK - 60), PROJECT), false)
  })
  it('opening it, its file marker at or past its creation, makes it not new', () => {
    assert.equal(isNewHighlight({ ...start, [fileContext(ENTRY)!]: LOOK + 61 }, entry(LOOK + 60), PROJECT), false)
  })
  it('before any first look at that list nothing is new, and another word’s look does not count', () => {
    assert.equal(isNewHighlight({}, entry(LOOK + 60), PROJECT), false)
    assert.equal(isNewHighlight(start, entry(LOOK + 60, 'update'), PROJECT), false)
  })
  it('it is judged by the list it is drawn in: new on the project, not on an issue never looked at', () => {
    assert.equal(isNewHighlight(start, entry(LOOK + 60), ISSUE), false)
  })
})
