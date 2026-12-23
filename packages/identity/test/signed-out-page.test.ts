import assert from 'node:assert/strict'
import { describe, it, mock } from 'node:test'
import { runSignedOutPage } from '../dist/index.js'

const base = 'https://id.example.com'
const page = (over: Partial<Parameters<typeof runSignedOutPage>[0]> = {}) => {
  const seen: string[] = []
  const run = runSignedOutPage({
    base,
    referrer: `${base}/`,
    clear: () => void seen.push('clear'),
    navigate: (url) => void seen.push(url),
    ...over,
  })
  return { seen, run }
}
const back = `${base}/logout/next`

describe('an app’s signed-out page', () => {
  it('clears, then sends the tab back to the identity service’s fixed address', async () => {
    const { seen, run } = page()
    assert.equal(await run, true)
    assert.deepEqual(seen, ['clear', back])
  })

  it('waits for the clear before it sends the tab on', async () => {
    let cleared = () => {}
    const { seen, run } = page({ clear: () => new Promise<void>((done) => (cleared = done)) })
    await Promise.resolve()
    assert.deepEqual(seen, [], 'still clearing')
    cleared()
    await run
    assert.deepEqual(seen, [back])
  })

  // Another site, another app, no sender, an address that only begins like the identity service's.
  for (const referrer of ['https://elsewhere.example', 'https://ship.example.com/', '', 'https://id.example.com.evil.test/', 'not an address'])
    it(`clears nothing when the tab came from ${referrer || 'nowhere it says'}, and still sends it back`, async () => {
      const { seen, run } = page({ referrer })
      assert.equal(await run, false)
      assert.deepEqual(seen, [back])
    })

  it('sends the tab back when the clear never ends', async () => {
    mock.timers.enable({ apis: ['setTimeout'] })
    try {
      const { seen, run } = page({ clear: () => new Promise<void>(() => {}) })
      mock.timers.tick(499)
      await Promise.resolve()
      assert.deepEqual(seen, [], 'still within its half second')
      mock.timers.tick(1)
      await run
      assert.deepEqual(seen, [back])
    } finally {
      mock.timers.reset()
    }
  })

  for (const [how, clear] of [
    ['throws', () => { throw new Error('blocked storage') }],
    ['is refused', () => Promise.reject(new Error('blocked storage'))],
  ] as const)
    it(`sends the tab back when the clear ${how}`, async () => {
      const { seen, run } = page({ clear })
      await run
      assert.deepEqual(seen, [back])
    })
})
