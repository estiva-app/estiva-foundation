import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createSpeaksNip77 } from '../dist/index.js'

const RELAY = 'https://relay.test'
const compares = { supported_nips: [1, 77] }
const doesNot = { supported_nips: [1] }

/** One page load of an app on a device whose storage outlives it. */
const device = () => {
  const kept = new Map<string, string>()
  return (read: () => Promise<unknown>) =>
    createSpeaksNip77({
      relayUrl: () => RELAY,
      read,
      storageKey: 'app.relaySpeaksNip77',
      storage: () => ({ getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => void kept.set(key, value) }),
    })
}
const never = () => new Promise<unknown>(() => {})

test('a reopen does not wait for the relay’s document when it compared last time', async () => {
  const load = device()
  assert.equal(await load(async () => compares)(RELAY), true)
  assert.equal(await load(never)(RELAY), true)
})

test('a relay that stopped comparing is asked plainly from the page load after the one that heard it', async () => {
  const load = device()
  await load(async () => compares)(RELAY)
  await load(async () => doesNot)(RELAY)
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(await load(async () => doesNot)(RELAY), false)
})

test('a first open waits for the document, and another relay is asked plainly', async () => {
  const load = device()
  assert.equal(await load(async () => doesNot)(RELAY), false)
  assert.equal(await load(async () => compares)('https://other.test'), false)
})

test('a document that could not be read is read again by the next catch-up', async () => {
  let reads = 0
  const speaks = device()(async () => {
    reads += 1
    if (reads === 1) throw new Error('offline')
    return compares
  })
  assert.equal(await speaks(RELAY), false)
  assert.equal(await speaks(RELAY), true)
  assert.equal(reads, 2)
})
