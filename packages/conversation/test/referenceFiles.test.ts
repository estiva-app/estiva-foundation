/*
  The files half of `[`, the same in every app (PEE-126): every topic by its
  title, the # on a team's own, and the file you are in once its name is typed
  (PEE-118, PEE-119).
*/
import { afterEach, beforeEach, describe, it, mock } from 'node:test'
import assert from 'node:assert/strict'
import { FILE_TIER, fileReference, knownSpaces, referenceFiles, referenceSearch, type ReferenceCandidate } from '../dist/index.js'

const PK = 'a'.repeat(64)
const MINUTE = 60_000
const at = (d: string) => `30840:${PK}:${d}`
const topic = (d: string, title: string, tier: number = FILE_TIER.search): ReferenceCandidate => ({
  id: at(d),
  uri: fileReference(at(d)),
  type: 'topic',
  kind: 30840,
  title,
  caption: '',
  tier,
})

interface Read {
  rows: ReferenceCandidate[]
  /** When its rows are built; at once if not said. */
  built?: Promise<void>
}

/** An app's own holding of the topics: `answer` is what its next read gives, or the error it fails with. */
function heldTopics(answer: Read | Error) {
  const listeners = new Set<() => void>()
  const app = {
    answer,
    asked: 0,
    held: undefined as { read: Read; at: number } | undefined,
    land(read: Read | undefined) {
      app.held = read && { read, at: Date.now() }
      listeners.forEach((listener) => listener())
    },
    source: {
      now: () => app.held,
      ask(refused: (error: unknown) => void) {
        app.asked++
        if (app.answer instanceof Error) refused(app.answer)
        else app.land(app.answer)
      },
      rows: async (read: Read) => {
        await read.built
        return read.rows
      },
      subscribe(listener: () => void) {
        listeners.add(listener)
        return () => void listeners.delete(listener)
      },
    },
  }
  return app
}

const settle = async () => {
  for (let n = 0; n < 5; n++) await Promise.resolve()
}

function list(answer: Read | Error, found: ReferenceCandidate[] = []) {
  const app = heldTopics(answer)
  const spaces = knownSpaces()
  const search = referenceSearch({ search: async () => found, delayMs: 0 })
  const files = referenceFiles({ search, topics: app.source, spaces, ownKinds: [30840] })
  const titles = (typed: string) => files.ranked(typed).files.map((file) => file.title)
  /** Opens the list, lets its reads land, and closes it. */
  const openOnce = async () => {
    const close = files.subscribe(() => {})
    await settle()
    close()
  }
  return { app, spaces, files, titles, openOnce }
}

beforeEach(() => mock.timers.enable({ apis: ['Date', 'setTimeout'], now: 1_000_000 }))
afterEach(() => mock.timers.reset())

describe('every topic you can open', () => {
  it('is offered by its name once the list has opened, and only once something is typed', async () => {
    const { titles, openOnce, app } = list({ rows: [topic('bugs', 'Bugs')] })
    assert.equal(app.asked, 0)
    await openOnce()
    assert.deepEqual(titles('bug'), ['Bugs'])
    assert.deepEqual(titles(''), [])
  })

  it('is read again when the list opens five minutes later, not sooner, so one archived since is gone', async () => {
    const { titles, openOnce, app } = list({ rows: [topic('bugs', 'Bugs'), topic('old', 'Bugs of 2025')] })
    await openOnce()
    app.answer = { rows: [topic('bugs', 'Bugs')] }
    mock.timers.tick(4 * MINUTE)
    await openOnce()
    assert.equal(app.asked, 1)
    mock.timers.tick(MINUTE)
    await openOnce()
    assert.equal(app.asked, 2)
    assert.deepEqual(titles('bugs'), ['Bugs'])
  })

  it('is offered under the name search found, when it was renamed since the tab read it', async () => {
    const { files, titles } = list({ rows: [topic('bugs', 'Bugs')] }, [topic('bugs', 'Bugs and fixes')])
    files.subscribe(() => {})
    await settle()
    titles('bugs')
    mock.timers.tick(1)
    await settle()
    assert.deepEqual(titles('bugs'), ['Bugs and fixes'])
  })

  it('is offered no more once the relay says you are no longer a member, until a later read lands', async () => {
    const { titles, openOnce, app } = list({ rows: [topic('bugs', 'Bugs')] })
    await openOnce()
    app.answer = new Error('relay_membership_required')
    mock.timers.tick(5 * MINUTE)
    await openOnce()
    assert.deepEqual(titles('bug'), [])
    app.answer = { rows: [topic('bugs', 'Bugs')] }
    await openOnce()
    assert.deepEqual(titles('bug'), ['Bugs'])
  })

  it('stays on offer when a later read fails another way', async () => {
    const { titles, openOnce, app } = list({ rows: [topic('bugs', 'Bugs')] })
    await openOnce()
    app.answer = new Error('the server was not reached')
    mock.timers.tick(5 * MINUTE)
    await openOnce()
    assert.deepEqual(titles('bug'), ['Bugs'])
  })

  it('is offered no more once the app holds none', async () => {
    const { titles, files, app } = list({ rows: [topic('bugs', 'Bugs')] })
    files.subscribe(() => {})
    await settle()
    app.land(undefined)
    assert.deepEqual(titles('bug'), [])
  })

  it('is offered no more when access ended while the list was closed, before it opens again', async () => {
    const { titles, openOnce, app } = list({ rows: [topic('bugs', 'Bugs')] })
    await openOnce()
    app.land(undefined)
    assert.deepEqual(titles('bug'), [])
  })

  it('is never offered to the next person when its rows land after the first one left', async () => {
    const { titles, files } = list({ rows: [topic('bugs', 'Bugs')] })
    files.subscribe(() => {})
    files.reset()
    await settle()
    assert.deepEqual(titles('bug'), [])
  })

  it('is never offered to the next person while the rows of their own topics are still being built', async () => {
    const { app, files, titles, openOnce } = list({ rows: [topic('bugs', 'Bugs')] })
    await openOnce()
    assert.deepEqual(titles('bug'), ['Bugs'])
    files.reset()
    app.land({ rows: [topic('theirs', 'Bug bash')], built: new Promise(() => {}) })
    files.subscribe(() => {})
    await settle()
    assert.deepEqual(titles('bug'), [])
  })

  it('comes from the newest read, also when an older one’s rows are built after it', async () => {
    let buildOld = () => {}
    const { app, files, titles } = list({ rows: [topic('old', 'Bugs of 2025')], built: new Promise((done) => (buildOld = done)) })
    files.subscribe(() => {})
    app.land({ rows: [topic('bugs', 'Bugs')] })
    await settle()
    buildOld()
    await settle()
    assert.deepEqual(titles('bug'), ['Bugs'])
  })
})

describe("the # of a team's topic", () => {
  it('marks a topic a team lists as its own, by address or by id alone, and never an initiative', async () => {
    const { files, spaces, openOnce } = list({ rows: [topic('one', 'Plan one'), topic('two', 'Plan two'), topic('three', 'Plan three')] })
    await openOnce()
    spaces.know(new Set([at('one'), 'two']))
    assert.deepEqual(files.ranked('plan').files.map((file) => [file.title, !!file.space]).sort(), [
      ['Plan one', true],
      ['Plan three', false],
      ['Plan two', true],
    ])
  })

  it('draws the open list again when the marks land after it opened', () => {
    const { files, spaces } = list({ rows: [] })
    let draws = 0
    files.subscribe(() => void draws++)
    const before = draws
    spaces.know(new Set([at('one')]))
    spaces.know(new Set([at('one')]))
    assert.equal(draws, before + 1)
  })
})

describe('the file you are in', () => {
  it('is left out until its name is typed, and is a file like any other once you leave it', () => {
    const { files, titles } = list({ rows: [] })
    files.hold('folder', [topic('here', 'Launch', FILE_TIER.folder), topic('there', 'Notes', FILE_TIER.folder)])
    files.setOpenFile(at('here'))
    assert.deepEqual(titles(''), ['Notes'])
    assert.deepEqual(titles('  '), ['Notes'])
    assert.deepEqual(titles('lau'), ['Launch'])
    files.setOpenFile(null)
    assert.deepEqual(titles(''), ['Launch', 'Notes'])
  })
})
