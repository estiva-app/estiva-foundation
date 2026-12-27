/**
 * The error reporter, read at the wire: every assertion is on the request body
 * that would leave the browser, so text a person wrote that leaks anywhere on
 * the way fails here.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createErrorReporter, createHeardFailures, failureReasonOf, scrubMessage, type ErrorReporterOptions } from '../dist/index.js'

const ORIGIN = 'https://peek.estiva.app'
const PLANTED_MESSAGE = 'plantedmessage quarterly numbers'
const PLANTED_TITLE = 'plantedtitle board offsite'
const PLANTED_ADDRESS = 'plantedaddress-5a1c9e'

/** One turn of the event loop: the reporter reads the token before it sends. */
const flush = () => new Promise<void>((resolve) => setImmediate(resolve))

function harness(overrides: Partial<ErrorReporterOptions> = {}) {
  const requests: Array<{ url: string; headers: Record<string, string>; body: string }> = []
  const reporter = createErrorReporter({
    endpoint: 'https://id.estiva.app/report',
    release: 'ded93b9c',
    origin: ORIGIN,
    token: () => 'qa-1-token',
    screen: () => '/app/teams/:id',
    screens: ['/app/desk', '/app/dms', '/app/teams/:id'],
    now: () => 1_700_000_000_000,
    fetch: async (url, init) => {
      requests.push({ url, headers: init.headers, body: init.body })
      return {}
    },
    ...overrides,
  })
  return { reporter, requests }
}

/** A crash as Chrome words it, its stack's first line repeating the message. */
function chromeCrash(message: string, topLine = 1) {
  const error = new SyntaxError(message)
  error.stack = [
    `SyntaxError: ${message}`,
    `    at parseBody (${ORIGIN}/assets/index-Ab12.js:${topLine}:4567)`,
    `    at render (${ORIGIN}/app/teams/${PLANTED_ADDRESS}:3:9)`,
    `    at ${ORIGIN}/assets/vendor-Cd34.js:2:10`,
    '    at inject (chrome-extension://abcdef/content.js:1:1)',
  ].join('\n')
  return error
}

/** Text a decrypted message would hold, failing to parse as JSON in this runtime. */
function parseFailure(): Error {
  try {
    JSON.parse(PLANTED_MESSAGE)
  } catch (error) {
    return error as Error
  }
  throw new Error('JSON.parse accepted the planted text')
}

test('a crash is sent to Estiva ID with the sign-in, and nothing planted leaves the browser', async () => {
  const { reporter, requests } = harness()
  reporter.step({ screen: '/app/desk' })
  reporter.step({ action: 'sent-message' })
  reporter.report(chromeCrash(`Unexpected token 'p', "${PLANTED_MESSAGE}" is not valid JSON`), 'boundary')
  await flush()

  assert.equal(requests.length, 1)
  const [request] = requests
  assert.equal(request?.url, 'https://id.estiva.app/report')
  assert.equal(request?.headers.authorization, 'Bearer qa-1-token')
  for (const planted of ['plantedmessage', 'quarterly', 'plantedtitle', 'plantedaddress', 'chrome-extension']) {
    assert.ok(!request?.body.includes(planted), `${planted} left the browser`)
  }
  assert.deepEqual(JSON.parse(request?.body ?? ''), {
    release: 'ded93b9c',
    how: 'boundary',
    error: {
      type: 'SyntaxError',
      message: 'Unexpected token … is not valid JSON',
      frames: [
        { function: 'parseBody', file: `${ORIGIN}/assets/index-Ab12.js`, line: 1, column: 4567 },
        { file: '<other>' },
        { file: `${ORIGIN}/assets/vendor-Cd34.js`, line: 2, column: 10 },
        { file: '<other>' },
      ],
    },
    screen: '/app/teams/:id',
    trail: [
      { screen: '/app/desk', at: 1_700_000_000_000 },
      { action: 'sent-message', at: 1_700_000_000_000 },
    ],
  })
})

test("this runtime's own JSON parse error of a decrypted message sends none of its text", async () => {
  const { reporter, requests } = harness()
  reporter.report(parseFailure())
  await flush()
  assert.equal(requests.length, 1)
  assert.ok(!requests[0]?.body.includes('plantedmessage'))
  assert.ok(!requests[0]?.body.includes('quarterly'))
})

test('a stack as Firefox and Safari write it keeps the frames in our bundles', async () => {
  const { reporter, requests } = harness()
  const error = new TypeError(`can't access property "${PLANTED_TITLE}", e is undefined`)
  error.stack = [
    `render@${ORIGIN}/assets/index-Ab12.js:1:200`,
    `@${ORIGIN}/t/${PLANTED_ADDRESS}:1:1`,
  ].join('\n')
  reporter.report(error)
  await flush()
  const body = JSON.parse(requests[0]?.body ?? '')
  assert.equal(body.error.message, "can't access property …, e is undefined")
  assert.deepEqual(body.error.frames, [
    { function: 'render', file: `${ORIGIN}/assets/index-Ab12.js`, line: 1, column: 200 },
    { file: '<other>' },
  ])
})

test("frame-shaped lines in an error's own wording never leave as frames", async () => {
  const { reporter, requests } = harness()
  // A person's text, quoted whole by an error such as a regex one; Chrome repeats it atop the stack.
  const planted = [
    'Launch@https://peek.estiva.app/assets/plantedmessage.js:1:2',
    `    at Plantedtitle.board (${ORIGIN}/assets/quarterly.js:1:2)`,
  ].join('\n')
  const error = new Error(`Peek could not open ${planted}`)
  error.stack = [`Error: Peek could not open ${planted}`, `    at parseBody (${ORIGIN}/assets/index-Ab12.js:1:4567)`].join(
    '\n',
  )
  reporter.report(error)
  await flush()
  for (const word of ['plantedmessage', 'quarterly', 'Plantedtitle']) {
    assert.ok(!requests[0]?.body.includes(word), `${word} left the browser`)
  }
  assert.deepEqual(JSON.parse(requests[0]?.body ?? '').error.frames, [
    { function: 'parseBody', file: `${ORIGIN}/assets/index-Ab12.js`, line: 1, column: 4567 },
  ])
})

test('an opening that no longer matches the error, under a name with a space, still sends no line of it as a frame', async () => {
  const { reporter, requests } = harness()
  const error = new Error('Peek could not open')
  error.name = 'Peek Error'
  // The stack was taken before a library rewrote the wording.
  error.stack = [
    `Peek Error: Launch@${ORIGIN}/assets/plantedmessage.js:1:2`,
    `    at parseBody (${ORIGIN}/assets/index-Ab12.js:1:4567)`,
  ].join('\n')
  reporter.report(error)
  await flush()
  assert.ok(!requests[0]?.body.includes('plantedmessage'), 'plantedmessage left the browser')
  assert.deepEqual(JSON.parse(requests[0]?.body ?? '').error.frames, [
    { function: 'parseBody', file: `${ORIGIN}/assets/index-Ab12.js`, line: 1, column: 4567 },
  ])
})

test('a screen or a step outside the lists goes as <unknown> or not at all, and nothing else on it is sent', async () => {
  let current = `/app/teams/${PLANTED_ADDRESS}`
  const { reporter, requests } = harness({ screen: () => current })
  const fromRouter = { screen: '/app/dms', params: { id: PLANTED_ADDRESS }, pathname: `/app/dms/${PLANTED_ADDRESS}` }
  reporter.step(fromRouter)
  reporter.step({ screen: `/t/${PLANTED_TITLE}` })
  reporter.step({ action: PLANTED_MESSAGE } as unknown as { action: 'sent-message' })
  reporter.report(chromeCrash('x is not a function'))
  current = '/app/desk'
  reporter.report(chromeCrash('x is not a function', 2))
  await flush()
  assert.equal(JSON.parse(requests[1]?.body ?? '').screen, '/app/desk')
  const body = requests[0]?.body ?? ''
  assert.ok(!body.includes('planted'), 'planted text left the browser')
  const sent = JSON.parse(body)
  assert.equal(sent.screen, '<unknown>')
  assert.deepEqual(sent.trail, [
    { screen: '/app/dms', at: 1_700_000_000_000 },
    { screen: '<unknown>', at: 1_700_000_000_000 },
  ])
})

test('a 100 KB wording is cleaned without freezing the tab, whatever it is made of', () => {
  // Quadratic before: 449 ms at 30 KB. The bound leaves a wide margin for a loaded runner.
  for (const unit of ['a', 'a@', 'a.']) {
    const started = performance.now()
    scrubMessage(unit.repeat(100_000 / unit.length))
    assert.ok(performance.now() - started < 200, `${unit} took ${performance.now() - started} ms`)
  }
})

test('a wording far past the 200 sent is still cleaned whole, by its end', () => {
  const long = 'planted words a person wrote '.repeat(40)
  for (const [raw, expected] of [
    [`URL constructor: ${long} is not a valid URL.`, 'URL constructor: … is not a valid URL.'],
    [`Cannot convert ${long} to a number`, 'Cannot convert … to a number'],
    [`Topic "general" missing in "${long}"`, 'Topic …'],
    [`Cannot read "${long.slice(0, 500)} 5' tall ${long}"`, 'Cannot read …'],
  ]) {
    assert.equal(scrubMessage(raw), expected)
  }
})

test('a web or mail address is removed in the shapes the slower patterns caught', () => {
  for (const [raw, expected] of [
    ['Load failed -https://peek.estiva.app/t/planted-visit', 'Load failed <url>'],
    ['see .http://planted.example/x y', 'see <url>'],
    ['+ftp://planted/notes', '<url>'],
    ['mail planted@@example.com now', 'mail <address> now'],
    ['to planted@corp@example.com now', 'to <address> now'],
    ['Expected @ at line 3.', 'Expected @ at line 3.'],
  ]) {
    assert.equal(scrubMessage(raw), expected)
  }
})

test('the same crash 1,000 times in one tab sends one report', async () => {
  const { reporter, requests } = harness()
  for (let i = 0; i < 1000; i++) reporter.report(chromeCrash('x is not a function'))
  await flush()
  assert.equal(requests.length, 1)
})

test('a tab sends at most ten reports, however many kinds of error it hits', async () => {
  const { reporter, requests } = harness()
  for (let line = 1; line <= 25; line++) reporter.report(chromeCrash('x is not a function', line))
  await flush()
  assert.equal(requests.length, 10)
})

test('a failure the person was told about is sent by its name only, with its screen and trail', async () => {
  const { reporter, requests } = harness()
  reporter.step({ screen: '/app/dms' })
  reporter.failure('not-sent')
  await flush()
  assert.equal(requests.length, 1)
  const body = JSON.parse(requests[0]!.body)
  assert.deepEqual(body, {
    release: 'ded93b9c',
    how: 'failure',
    error: { type: 'Failure', message: 'not-sent', frames: [] },
    named: 'not-sent',
    screen: '/app/teams/:id',
    trail: [{ screen: '/app/dms', at: 1_700_000_000_000 }],
  })
})

test('a failure named outside the list, such as the message the person saw, is sent as unnamed', async () => {
  const { reporter, requests } = harness()
  reporter.failure(`Not sent in ${PLANTED_TITLE}` as never)
  await flush()
  assert.equal(requests.length, 1)
  assert.ok(!requests[0]!.body.includes(PLANTED_TITLE))
  assert.equal(JSON.parse(requests[0]!.body).named, 'unnamed')
})

test('a failure says why when the app’s requests heard a reason just before, and only a reason from the list', async () => {
  let clock = 1_700_000_000_000
  const heard = createHeardFailures({ now: () => clock })
  const { reporter, requests } = harness({ now: () => clock, reason: heard.recent })
  // The relay's own words, as a read throws them: the reason is read from them and they are not sent.
  heard.heard(failureReasonOf(new Error('query failed: rate-limited: quota exceeded; retry in 12s')))
  reporter.failure('not-loaded')
  await flush()
  assert.equal(requests.length, 1)
  const body = JSON.parse(requests[0]!.body)
  assert.equal(body.named, 'not-loaded')
  assert.equal(body.reason, 'told-to-wait')
  assert.ok(!requests[0]!.body.includes('quota'))

  // A reason the caller gives wins over what was heard; one outside the list is never sent.
  reporter.failure('not-saved', 'signed-out')
  reporter.failure('not-sent', `because of ${PLANTED_TITLE}` as never)
  await flush()
  assert.equal(JSON.parse(requests[1]!.body).reason, 'signed-out')
  assert.equal(JSON.parse(requests[2]!.body).reason, 'told-to-wait')
  assert.ok(!requests[2]!.body.includes(PLANTED_TITLE))
})

test('a failure shown long after the last failed request carries no reason, and a refusal never does', async () => {
  let clock = 1_700_000_000_000
  const heard = createHeardFailures({ now: () => clock })
  const { reporter, requests } = harness({ now: () => clock, reason: heard.recent })
  heard.heard('relay-busy')
  clock += 16_000
  reporter.failure('not-loaded')
  heard.heard('relay-busy')
  reporter.refused('archived')
  await flush()
  assert.equal(requests.length, 2)
  assert.ok(!('reason' in JSON.parse(requests[0]!.body)))
  assert.ok(!('reason' in JSON.parse(requests[1]!.body)))
})

test('the same failure on one screen is reported once per reason, so a second cause is not hidden by the first', async () => {
  const { reporter, requests } = harness()
  reporter.failure('not-loaded', 'told-to-wait')
  reporter.failure('not-loaded', 'told-to-wait')
  reporter.failure('not-loaded', 'signed-out')
  reporter.failure('not-loaded')
  await flush()
  assert.deepEqual(
    requests.map((request) => JSON.parse(request.body).reason),
    ['told-to-wait', 'signed-out', undefined],
  )
})

test('the reason of a failed request is read from what it threw or answered', () => {
  const named = (name: string, message: string, extra: object = {}) => Object.assign(new Error(message), { name }, extra)
  // Estiva ID answers 429 too (its limit on decrypting): never the relay's per-minute limit.
  assert.equal(failureReasonOf('{"error":"rate_limited"}', 429, 'id'), 'id-told-to-wait')
  assert.equal(failureReasonOf(undefined, 401, 'id'), 'signed-out')
  assert.equal(failureReasonOf(named('TypeError', 'Failed to fetch'), undefined, 'id'), 'not-reached')
  const cases: Array<[unknown, number | undefined, string]> = [
    [new Error('query failed: rate-limited: quota exceeded; retry in 8s'), undefined, 'told-to-wait'],
    ['{"error":"rate-limited: quota exceeded; retry in 29s"}', 429, 'told-to-wait'],
    // A 429 in nobody's words is not counted as the relay's limit.
    ['Too many requests', 429, 'other'],
    [named('RelayBusyError', 'the relay is busy, try again in a moment', { httpStatus: 503 }), undefined, 'relay-busy'],
    [undefined, 502, 'relay-busy'],
    [named('SignerTokenExpired', 'The signing token has expired'), undefined, 'signed-out'],
    [undefined, 401, 'signed-out'],
    // The relay's own 401s are about one request's authorization, never the sign-in (SHIP-M, 23 Nov).
    ['{"error":"NIP-98: replay detected"}', 401, 'not-reached'],
    [new Error('query failed: NIP-98: replay detected'), undefined, 'not-reached'],
    ['{"error":"NIP-98: auth event timestamp outside ±60s window"}', 401, 'other'],
    [named('SignRefused', 'Estiva ID refused to sign kind:27235 — rate_limited', { status: 429 }), undefined, 'id-told-to-wait'],
    [named('SignRefused', 'Estiva ID refused to sign kind:1 — not allowed', { status: 422 }), undefined, 'other'],
    [named('TypeError', 'Failed to fetch'), undefined, 'not-reached'],
    [named('AbortError', 'The operation was aborted.'), undefined, 'not-reached'],
    [new Error('query failed: restricted: not a member of this folder'), undefined, 'no-access'],
    [new Error('query failed: not a times answer'), undefined, 'other'],
    [named('TypeError', 'Cannot read properties of undefined'), undefined, 'other'],
  ]
  for (const [error, status, reason] of cases) {
    assert.equal(failureReasonOf(error, status), reason, `${error instanceof Error ? `${error.name}: ${error.message}` : error} (${status ?? 'no status'})`)
  }
})

test('a refused write is sent by its code, records the step, and a code of any other shape goes as uncoded', async () => {
  const { reporter, requests } = harness()
  reporter.refused('archived')
  reporter.refused(`invalid: ${PLANTED_MESSAGE}`)
  await flush()
  assert.equal(requests.length, 2)
  const [first, second] = requests.map((r) => JSON.parse(r.body))
  assert.equal(first.how, 'refused')
  assert.equal(first.named, 'archived')
  assert.deepEqual(first.trail, [{ action: 'write-refused', at: 1_700_000_000_000 }])
  assert.equal(second.named, 'uncoded')
  assert.ok(!requests[1]!.body.includes(PLANTED_MESSAGE))
})

test('the same failure on another screen of the same tab is a second report', async () => {
  let screen = '/app/dms'
  const { reporter, requests } = harness({ screen: () => screen })
  reporter.failure('not-saved')
  reporter.failure('not-saved')
  screen = '/app/teams/:id'
  reporter.failure('not-saved')
  await flush()
  assert.deepEqual(
    requests.map((r) => JSON.parse(r.body).screen),
    ['/app/dms', '/app/teams/:id'],
  )
})

test('refusals in a row are one step, so a crash after them still shows the screens before', async () => {
  const { reporter, requests } = harness()
  reporter.step({ screen: '/app/desk' })
  reporter.step({ screen: '/app/dms' })
  for (let i = 0; i < 30; i++) reporter.refused('busy')
  reporter.report(chromeCrash('x is not a function'))
  await flush()
  const crash = requests.map((r) => JSON.parse(r.body)).find((body) => body.how === 'error')
  assert.deepEqual(
    crash.trail.map((step: { screen?: string; action?: string }) => step.screen ?? step.action),
    ['/app/desk', '/app/dms', 'write-refused'],
  )
})

test('a relay answering busy 100 times in a minute sends one report', async () => {
  const { reporter, requests } = harness()
  for (let i = 0; i < 100; i++) reporter.refused('busy')
  await flush()
  assert.equal(requests.length, 1)
})

test('failures and refusals have their own ceiling, so they never use up the crash budget', async () => {
  const { reporter, requests } = harness()
  for (const what of ['not-sent', 'not-saved', 'not-moved', 'not-joined', 'not-left', 'not-added']) reporter.failure(what as never)
  for (const code of ['archived', 'busy', 'blocked', 'not-member', 'changed', 'http-500']) reporter.refused(code)
  reporter.report(chromeCrash('x is not a function'))
  await flush()
  const hows = requests.map((r) => JSON.parse(r.body).how)
  assert.equal(hows.filter((how) => how !== 'error').length, 10)
  assert.equal(hows.filter((how) => how === 'error').length, 1)
})

test('nothing is sent while signed out, a crash loop then asks for the sign-in rarely, and the same crash after sign-in still reports', async () => {
  let token: string | undefined
  let tokenReads = 0
  let clock = 1_700_000_000_000
  const { reporter, requests } = harness({
    token: () => {
      tokenReads++
      return token
    },
    now: () => clock,
  })
  for (let burst = 0; burst < 2; burst++) {
    for (let i = 0; i < 500; i++) reporter.report(chromeCrash('x is not a function'))
    await flush()
  }
  assert.equal(requests.length, 0)
  assert.equal(tokenReads, 1)

  token = 'qa-1-token'
  clock += 10_000
  reporter.report(chromeCrash('x is not a function'))
  await flush()
  assert.equal(requests.length, 1)
})

test('a rejection that is not an Error is reported by its kind alone, never its text', async () => {
  const { reporter, requests } = harness()
  reporter.report(PLANTED_MESSAGE, 'unhandled-rejection')
  reporter.report({ title: PLANTED_TITLE }, 'unhandled-rejection')
  await flush()
  assert.equal(requests.length, 2)
  assert.deepEqual(
    requests.map((r) => JSON.parse(r.body).error),
    [
      { type: 'NonError', message: '', frames: [] },
      { type: 'NonErrorObject', message: '', frames: [] },
    ],
  )
})

test("the window's unhandled errors and rejections are reported until it stops listening", async () => {
  const { reporter, requests } = harness()
  const listeners = new Map<string, (event: { error?: unknown; reason?: unknown }) => void>()
  const stop = reporter.listen({
    addEventListener: (type, listener) => listeners.set(type, listener),
    removeEventListener: (type) => listeners.delete(type),
  })
  listeners.get('error')?.({ error: chromeCrash('a is not a function') })
  listeners.get('unhandledrejection')?.({ reason: new RangeError('Invalid array length') })
  await flush()
  assert.deepEqual(
    requests.map((r) => [JSON.parse(r.body).how, JSON.parse(r.body).error.type]),
    [
      ['error', 'SyntaxError'],
      ['unhandled-rejection', 'RangeError'],
    ],
  )
  stop()
  assert.equal(listeners.size, 0)
})

/** A window that can be told to leave, stay or be replaced, with the reporter listening to it on a clock the test moves. */
function leavingWindow() {
  let clock = 1_700_000_000_000
  const { reporter, requests } = harness({ now: () => clock })
  const listeners = new Map<string, (event: { error?: unknown; reason?: unknown }) => void>()
  reporter.listen({
    addEventListener: (type, listener) => listeners.set(type, listener),
    removeEventListener: (type) => listeners.delete(type),
  })
  const fire = (type: string) => listeners.get(type)?.({})
  const sentNames = () => requests.map((r) => `${JSON.parse(r.body).how} ${JSON.parse(r.body).named ?? JSON.parse(r.body).error.type}`)
  return { reporter, fire, sentNames, advance: (ms: number) => (clock += ms) }
}

test('a page that is reloading or going elsewhere sends no failure for the reads it cut itself', async () => {
  for (const leaves of ['beforeunload', 'pagehide']) {
    const { reporter, fire, sentNames, advance } = leavingWindow()
    fire(leaves)
    advance(1)
    reporter.failure('not-loaded', 'not-reached')
    await flush()
    assert.deepEqual(sentNames(), [], `after ${leaves}`)
  }
})

test('a page that leaves still reports a crash and a refused write', async () => {
  const { reporter, fire, sentNames } = leavingWindow()
  fire('beforeunload')
  reporter.report(chromeCrash('a is not a function'))
  reporter.refused('rate-limited')
  await flush()
  assert.deepEqual(sentNames(), ['error SyntaxError', 'refused rate-limited'])
})

test('a page that stayed after all, or is still there ten seconds on, reports a real failure again', async () => {
  const back = leavingWindow()
  back.fire('pagehide')
  back.fire('pageshow')
  back.reporter.failure('not-loaded', 'not-reached')
  await flush()
  assert.deepEqual(back.sentNames(), ['failure not-loaded'], 'brought back by Back')

  // A mail link or a download says the page is leaving and never that it stayed.
  const download = leavingWindow()
  download.fire('beforeunload')
  download.advance(9_999)
  download.reporter.failure('not-loaded', 'not-reached')
  download.advance(1)
  download.reporter.failure('not-loaded', 'told-to-wait')
  await flush()
  assert.deepEqual(download.sentNames(), ['failure not-loaded'], 'the second, ten seconds after the leave that never came')
})

test('the trail keeps the last ten steps, and a screen opened twice in a row once', async () => {
  const { reporter, requests } = harness()
  reporter.step({ screen: '/app/desk' })
  reporter.step({ screen: '/app/desk' })
  for (let i = 0; i < 12; i++) reporter.step({ screen: i % 2 ? '/app/dms' : '/app/teams/:id' })
  reporter.report(chromeCrash('x is not a function'))
  await flush()
  const trail = JSON.parse(requests[0]?.body ?? '').trail
  assert.equal(trail.length, 10)
  assert.ok(!trail.some((step: { screen?: string }) => step.screen === '/app/desk'))
})

test('an error whose report could not go out is sent when it is told again, and a crash loop offline tries twice at most', async () => {
  let offline = true
  const tried: string[] = []
  const { reporter } = harness({
    fetch: async (_url: string, init: { body: string }) => {
      tried.push(offline ? 'failed' : JSON.parse(init.body).error.message)
      if (offline) throw new TypeError('Failed to fetch')
      return { ok: true, status: 200 }
    },
  })
  const crash = chromeCrash('x is not a function')
  reporter.report(crash)
  await flush()
  offline = false
  reporter.report(crash)
  reporter.report(crash)
  await flush()
  assert.deepEqual(tried, ['failed', 'x is not a function'])

  offline = true
  tried.length = 0
  const { reporter: looping } = harness({
    fetch: async () => {
      tried.push('failed')
      throw new TypeError('Failed to fetch')
    },
  })
  for (let i = 0; i < 20; i++) {
    looping.report(crash)
    await flush()
  }
  assert.equal(tried.length, 2)
})

test('a failed send is dropped and never throws into the page', async () => {
  const { reporter } = harness({
    fetch: async () => {
      throw new TypeError('Failed to fetch')
    },
  })
  assert.doesNotThrow(() => reporter.report(chromeCrash('x is not a function')))
  await flush()
})
