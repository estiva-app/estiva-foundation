// A highlight's statuses carry SPEC §7.4's other four stages (THE-29): a writer
// tags them and a reader reads each one back, never as no stage at all.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { stageTagFor, stageTagOf } from '../dist/index.js'

for (const stage of ['proposed', 'accepted', 'superseded', 'outdated']) {
  test(`a highlight marked with stage ${stage} reads back as ${stage}, and a writer tags it`, () => {
    const change = { tags: [['a', '30852:aa:h1'], ['set', 'status', stage, 'r'], ['stage', 'status', stage]] }
    assert.equal(stageTagOf(change, 'status'), stage)
    assert.deepEqual(stageTagFor('status', stage, [{ value: stage, stage }]), ['stage', 'status', stage])
  })
}
