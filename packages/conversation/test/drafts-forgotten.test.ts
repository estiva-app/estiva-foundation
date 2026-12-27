import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createDraftStore, draftKeys, draftsBelongTo, forgetAllDrafts } from '../dist/index.js'

/** The browser's own storage, with the two parts a sweep needs. */
const browser = () => {
  const kept = new Map<string, string>()
  return {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
    key: (i: number) => [...kept.keys()][i] ?? null,
    get length() {
      return kept.size
    },
  }
}

describe('a sign-out and the words typed and never sent', () => {
  it('leaves no draft for the next person, in any conversation, and touches nothing else the app keeps', () => {
    const storage = browser()
    const drafts = createDraftStore(storage)
    const places = [draftKeys.container('topic-1'), draftKeys.container('topic-2'), draftKeys.thread('e'.repeat(64)), draftKeys.object('30851:p:d')]
    storage.setItem('peek.sidebarFolded', '1')
    for (const place of places) drafts.write(place, `half-written in ${place}`)

    forgetAllDrafts(storage)

    for (const place of places) assert.equal(drafts.read(place), undefined, place)
    assert.equal(storage.getItem('peek.sidebarFolded'), '1')
  })

  it('gives somebody else signing in none of the last person’s drafts, and the same person theirs back', () => {
    const storage = browser()
    const drafts = createDraftStore(storage)
    const place = draftKeys.container('topic-1')
    draftsBelongTo(storage, 'a'.repeat(64))
    drafts.write(place, 'half-written')

    draftsBelongTo(storage, 'a'.repeat(64))
    assert.equal(drafts.read(place), 'half-written', 'the same person, after a sign-in that ran out')

    draftsBelongTo(storage, 'b'.repeat(64))
    assert.equal(drafts.read(place), undefined, 'somebody else')
  })

  it('gives nobody the words an open tab writes back after a sign-out', () => {
    const storage = browser()
    const drafts = createDraftStore(storage)
    const place = draftKeys.container('topic-1')
    draftsBelongTo(storage, 'a'.repeat(64))
    forgetAllDrafts(storage)
    drafts.write(place, 'a refused send, written back')

    draftsBelongTo(storage, 'b'.repeat(64))
    assert.equal(drafts.read(place), undefined)
  })

  for (const [whose, copyOwner, kept] of [
    ['the person whose copy is here', `wss://relay|${'a'.repeat(64)}`, 'typed before this version'],
    ['nobody else', `wss://relay|${'b'.repeat(64)}`, undefined],
    ['nobody after a sign-out', 'signed-out', undefined],
  ] as const)
    it(`gives drafts that name nobody to ${whose}`, () => {
      const storage = browser()
      const drafts = createDraftStore(storage)
      drafts.write(draftKeys.container('topic-1'), 'typed before this version')
      draftsBelongTo(storage, 'a'.repeat(64), copyOwner)
      assert.equal(drafts.read(draftKeys.container('topic-1')), kept)
    })

  it('lets the person out when the browser refuses storage', () => {
    const refused = { ...browser(), length: 1, key: () => { throw new Error('denied') } }
    assert.doesNotThrow(() => forgetAllDrafts(refused))
    assert.doesNotThrow(() => forgetAllDrafts(undefined))
  })
})
