import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { isStartingOver, leaveSignOutNote, signOutNote, signOutNoteCookie, watchSignOutNote } from '../dist/index.js'

const ID = 'https://id.example.com'

describe('the note a sign-out leaves for the apps it could not reach', () => {
  it('is written where every app beside the identity service reads it', () => {
    const cookie = signOutNoteCookie(ID, 'peek.example.com', 1700)
    assert.match(cookie ?? '', /; Domain=example\.com$/)
    assert.equal(signOutNote(`other=1; ${cookie?.split(';')[0]}`), '1700')
  })

  it('reads as the same sign-out once the identity service has heard of it', () => {
    assert.equal(signOutNote('estiva_signed_out=1700.unheard'), signOutNote('estiva_signed_out=1700'))
  })

  it('is not written on another domain, a lookalike included, nor read when nobody signed out', () => {
    assert.equal(signOutNoteCookie(ID, 'app.elsewhere.test', 1700), null)
    assert.equal(signOutNoteCookie(ID, 'peek.notexample.com', 1700), null)
    assert.equal(signOutNote('not_estiva_signed_out=5; other=1'), null)
  })

  it('is one cookie with the identity service’s own, for an app on that same address too', () => {
    assert.match(signOutNoteCookie('https://work.example.com', 'work.example.com', 1700) ?? '', /; Domain=example\.com$/)
    assert.doesNotMatch(signOutNoteCookie('http://localhost:3000', 'localhost', 1700) ?? 'none', /Domain|none/)
  })
})

describe('a page that is open when somebody signs out', () => {
  function open(note: string | null) {
    const heard: Record<string, ((event: { persisted?: boolean; stopImmediatePropagation(): void }) => void)[]> = {}
    const page = { note, did: [] as string[], saved: false }
    watchSignOutNote(() => page.did.push('cleared'), {
      events: { addEventListener: (type, run) => void (heard[type] ??= []).push(run) },
      every: (run) => void (heard.tick = [run]),
      note: () => page.note,
      startOver: () => page.did.push('started over'),
    })
    const fire = (type: string, persisted = false) => {
      let stopped = false
      for (const run of heard[type] ?? []) run({ persisted, stopImmediatePropagation: () => (stopped = true) })
      return stopped
    }
    return { page, fire }
  }

  it('does nothing of the sort while nobody signs out', () => {
    const { page, fire } = open('1700')
    for (const wake of ['focus', 'visibilitychange', 'online', 'tick']) fire(wake)
    assert.deepEqual(page.did, [])
    assert.equal(fire('pagehide'), false)
    assert.equal(isStartingOver(), false)
  })

  for (const wake of ['focus', 'visibilitychange', 'online', 'tick']) {
    it(`clears and starts over at ${wake}, and saves nothing as it goes`, () => {
      const { page, fire } = open('1700')
      fire(wake)
      assert.deepEqual(page.did, [])
      page.note = '1800'
      fire(wake)
      assert.deepEqual(page.did, ['cleared', 'started over'])
      assert.equal(fire('pagehide'), true)
      assert.equal(isStartingOver(), true)
    })
  }

  it('leaves the page that signs out alone until the browser brings it back', () => {
    const { page, fire } = open(null)
    leaveSignOutNote('https://id.example.com')
    page.note = '1900'
    fire('focus')
    assert.deepEqual(page.did, [])
    fire('pageshow', true)
    assert.deepEqual(page.did, ['cleared', 'started over'])
  })
})
