/*
  A comment on a file that has since changed type (SPEC §6.15): any form's
  address names the file, so a comment on a To-do stays under the issue it
  became, and under the To-do again once it is turned back. The caller names
  the forms; a lone address reads exactly as before.
*/
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { SignedEvent } from '@estiva-app/protocol'
import { isAbout, isCommentOn, isCrossedCommentOn, referencesAddress, strengthOn, threadStrength } from '../dist/index.js'

const QA1 = 'c'.repeat(64)
const STRANGER = 'd'.repeat(64)
const ID = 'ad9513e6-773e-4912-a477-b00935132d85'
const TODO = `30852:${QA1}:${ID}`
const ISSUE = `30851:${QA1}:${ID}`
const FORMS = [ISSUE, TODO]

const comment = (root: string, extra: string[][] = []): SignedEvent => ({
  id: 'e'.repeat(64),
  pubkey: 'f'.repeat(64),
  created_at: 1_800_000_000,
  kind: 1111,
  content: 'Do this first.',
  sig: '',
  tags: [['A', root], ['K', root.split(':')[0]], ['P', QA1], ['O', ID], ['a', root], ['k', root.split(':')[0]], ['o', ID], ...extra],
})

describe('a comment made on a To-do, read once it is an issue', () => {
  it('is a comment on the issue when the reader names both forms', () => {
    const onTodo = comment(TODO)
    assert.equal(isCommentOn(onTodo, FORMS), true)
    assert.equal(isAbout(onTodo, FORMS), true)
    assert.equal(strengthOn(onTodo, FORMS), 'comment')
    assert.equal(threadStrength(onTodo, [], FORMS), 'comment')
    assert.equal(isCrossedCommentOn(onTodo, FORMS), false)
    assert.equal(referencesAddress(onTodo, FORMS), true)
  })

  it('and one made on the issue is under the To-do once it is turned back', () => {
    assert.equal(isCommentOn(comment(ISSUE), [TODO, ISSUE]), true)
  })

  it('a reader that names only the issue still drops it, as before: the caller decides what the file is', () => {
    const onTodo = comment(TODO)
    assert.equal(isCommentOn(onTodo, ISSUE), false)
    assert.equal(isCrossedCommentOn(onTodo, ISSUE), true)
  })

  it("a comment on another author's file with the same id is on neither form", () => {
    const elsewhere = comment(`30851:${STRANGER}:${ID}`)
    assert.equal(isCommentOn(elsewhere, FORMS), false)
    assert.equal(isCrossedCommentOn(elsewhere, FORMS), true)
    assert.equal(referencesAddress(elsewhere, FORMS), false)
  })
})
