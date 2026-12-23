import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { signOutNote, signOutNoteCookie } from '../dist/index.js'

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
})
