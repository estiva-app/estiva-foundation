import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createDraftStore, draftKeys, forgetAllDrafts } from '../dist/index.js'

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

  it('lets the person out when the browser refuses storage', () => {
    const refused = { ...browser(), length: 1, key: () => { throw new Error('denied') } }
    assert.doesNotThrow(() => forgetAllDrafts(refused))
    assert.doesNotThrow(() => forgetAllDrafts(undefined))
  })
})
