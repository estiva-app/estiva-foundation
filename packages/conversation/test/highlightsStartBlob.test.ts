// The §11.1 key `highlights:<word>:file:<d>` in a slot's blob (THE-28): one written by any app is published and read
// back, and one that names no word or no file id never is. Only the blob's own API, so it runs on any version.
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { advanceContexts, parseReadStateBlob } from '../dist/index.js'

const PROJECT = '636ba7cd-9100-42cd-94c6-793eda3eb2fc'
const ISSUE = 'c85c9f3d-2d94-4929-8f3f-ff7fc20394fa'
const LOOK = 1_795_900_000

describe('a highlights start in the blob (§11.1)', () => {
  it('is published and survives a round trip, so another app reads the same first look', () => {
    const { contexts } = advanceContexts({}, { [`highlights:update:file:${ISSUE}`]: LOOK })
    const blob = JSON.stringify({ v: 1, contexts })
    assert.equal(parseReadStateBlob(blob)?.contexts[`highlights:update:file:${ISSUE}`], LOOK)
  })

  it('a key that names no word or no file id is never published', () => {
    const { contexts } = advanceContexts({}, { [`highlights:Decision:file:${PROJECT}`]: LOOK, 'highlights:decision:file:not-a-uuid': LOOK, [`highlights::file:${PROJECT}`]: LOOK })
    assert.deepEqual(contexts, {})
  })
})
