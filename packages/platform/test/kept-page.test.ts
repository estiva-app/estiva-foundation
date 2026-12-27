/**
 * An app opens from its own page kept on the device (Leaf, 27 Dec 2026). The text of `/sw.js` an app's build writes is
 * run here in a small stand-in for a browser: its caches, its rule for replacing a worker, and a server that serves one
 * release at a time. What a real browser does with it was walked in Chrome over five releases of Leaf.
 */
import { afterEach, beforeEach, describe, it, mock } from 'node:test'
import assert from 'node:assert/strict'
import { keptPage, type BuiltFile } from '../dist/kept-page/index.js'

const ORIGIN = 'https://leaf.test'
const DAY = 24 * 60 * 60 * 1000

interface Release {
  version: string
  files: Map<string, string>
}

/** One build of an app: its page, two files that change with it, and one that does not. */
function build(version: string, { oldest = 1, remove = false } = {}): Release {
  const plugin = keptPage({ version, oldest, never: ['/signed-out.html'], remove })
  const [meta] = plugin.transformIndexHtml('', { filename: '/index.html' })
  const page = `<html><head><meta name="${meta!.attrs.name}" content="${meta!.attrs.content}"></head></html>`
  const files = new Map([['/index.html', page], [`/assets/main-${version}.js`, 'main'], [`/assets/later-${version}.js`, 'later'], ['/assets/same.js', 'same'], ['/assets/same.js.map', 'map'], ['/signed-out.html', 'out'], ['/version.json', version]])
  const bundle = Object.fromEntries([...files].map(([name, source]) => [name, { type: 'asset', fileName: name.slice(1), source } as BuiltFile]))
  plugin.generateBundle.call({ emitFile: ({ fileName, source }) => files.set(`/${fileName}`, source) }, {}, bundle)
  return { version, files }
}

type Listener = (event: object) => void

class Browser {
  server!: Release
  /** The server takes the question and never answers. */
  silent = false
  /** The server answers every question with an error page. */
  down = false
  asked: string[] = []
  stores = new Map<string, Map<string, Response>>()
  tabs = new Map<string, { url: string; shows: string; reloads: number }>()
  private worker: { text: string; on: Record<string, Listener> } | null = null
  private ids = 0

  private caches = {
    open: async (name: string) => {
      if (!this.stores.has(name)) this.stores.set(name, new Map())
      const store = this.stores.get(name)!
      return { match: async (key: string) => store.get(key)?.clone(), put: async (key: string, value: Response) => void store.set(key, value) }
    },
    keys: async () => [...this.stores.keys()],
    delete: async (name: string) => this.stores.delete(name),
    match: async (asked: string | { url: string }) => {
      const key = typeof asked === 'string' ? asked : new URL(asked.url).pathname
      for (const store of this.stores.values()) if (store.has(key)) return store.get(key)!.clone()
    },
  }

  /** The server, as nginx has it: an address that is no file is the page, except under /assets. */
  private fetch = async (asked: string | { url: string }): Promise<Response> => {
    const path = new URL(typeof asked === 'string' ? asked : asked.url, ORIGIN).pathname
    this.asked.push(path)
    if (this.silent) return new Promise(() => undefined)
    if (this.down) return new Response('<h1>Bad gateway</h1>', { status: 502, headers: { 'content-type': 'text/html' } })
    const source = this.server.files.get(path)
    if (source === undefined && path.startsWith('/assets/')) return new Response('404', { status: 404, headers: { 'content-type': 'text/html' } })
    const html = source === undefined || path.endsWith('.html')
    return new Response(source ?? this.server.files.get('/index.html'), { headers: { 'content-type': html ? 'text/html' : 'text/javascript' } })
  }

  private async fire(on: Record<string, Listener>, type: string): Promise<void> {
    const work: Promise<unknown>[] = []
    on[type]?.({ waitUntil: (p: Promise<unknown>) => work.push(p) })
    await Promise.all(work)
  }

  /** As a browser does after an open: a changed `/sw.js` is installed, and takes over only when that worked. */
  update = async (): Promise<void> => {
    const answer = await this.fetch('/sw.js')
    if (!answer.ok) throw new TypeError('the server did not answer with a worker')
    const text = await answer.text()
    if (text === this.worker?.text) return
    const on: Record<string, Listener> = {}
    const scope = {
      location: { origin: ORIGIN },
      caches: this.caches,
      fetch: this.fetch,
      skipWaiting: async () => undefined,
      registration: { update: this.update, unregister: async () => ((this.worker = null), true) },
      clients: { claim: async () => undefined, get: async (id: string) => this.client(id) },
      addEventListener: (type: string, listener: Listener) => (on[type] = listener),
    }
    new Function('self', text)(scope)
    try {
      await this.fire(on, 'install')
    } catch {
      return
    }
    this.worker = { text, on }
    await this.fire(on, 'activate')
  }

  private client(id: string) {
    const tab = this.tabs.get(id)
    if (!tab) return undefined
    return { url: tab.url, navigate: async () => { tab.reloads++; tab.shows = await this.load(tab.url, id, false) } }
  }

  private async answer(request: object, id?: string): Promise<Response> {
    let answer: Promise<Response> | undefined
    this.worker?.on.fetch?.({ request, resultingClientId: id, waitUntil: () => undefined, respondWith: (p: Promise<Response>) => (answer = p) })
    return answer ?? this.fetch(request as { url: string })
  }

  private async load(url: string, id: string, reload: boolean): Promise<string> {
    const response = await this.answer({ url, method: 'GET', mode: 'navigate', destination: 'document', cache: 'default', isReloadNavigation: reload }, id)
    return /content="([^"]+)"/.exec(await response.text())?.[1] ?? 'not the app'
  }

  /** A tab, and the version of the app it shows. */
  async open(path = '/document/x'): Promise<{ id: string; shows: () => string; reloads: () => number }> {
    const id = `tab-${++this.ids}`
    const tab = { url: ORIGIN + path, shows: '', reloads: 0 }
    this.tabs.set(id, tab)
    tab.shows = await this.load(tab.url, id, false)
    return { id, shows: () => tab.shows, reloads: () => tab.reloads }
  }

  reload = (path = '/document/x') => this.load(ORIGIN + path, 'reloaded', true)
  file = async (path: string) => (await this.answer({ url: ORIGIN + path, method: 'GET', mode: 'cors', destination: 'script' })).status
  frame = async (path: string) => { this.asked = []; await this.answer({ url: ORIGIN + path, method: 'GET', mode: 'navigate', destination: 'iframe' }); return this.asked }
  sets = () => [...this.stores.keys()].filter((name) => name.startsWith('kept-page:')).map((name) => name.split(':')[1]!.split('-')[0])
}

/** Every waiting step runs, whatever it waits for, except a timer. */
const settle = async () => { for (let i = 0; i < 50; i++) await Promise.resolve(); await new Promise((r) => setImmediate(r)) }

describe('an app opened from its page kept on the device', () => {
  let browser: Browser
  beforeEach(async () => {
    mock.timers.enable({ apis: ['setTimeout', 'Date'], now: Date.UTC(2026, 11, 27) })
    browser = new Browser()
    browser.server = build('one')
    await browser.open()
    await browser.update()
    browser.asked = []
  })
  afterEach(() => mock.timers.reset())

  it('opens a new tab at any address without asking the server, with all its files', async () => {
    assert.equal((await browser.open('/topic/y')).shows(), 'one')
    assert.equal(await browser.file('/assets/later-one.js'), 200)
    assert.deepEqual(browser.asked, [])
  })

  it('shows the version before on the first open after a release, and the new one on the next', async () => {
    browser.server = build('two')
    assert.equal((await browser.open()).shows(), 'one')
    await browser.update()
    assert.equal((await browser.open()).shows(), 'two')
  })

  it('lets a tab still open on the version before load a file it needs later, and drops the version before that', async () => {
    browser.server = build('two')
    await browser.update()
    assert.equal(await browser.file('/assets/later-one.js'), 200)
    browser.server = build('three')
    await browser.update()
    assert.deepEqual(browser.sets(), ['two', 'three'])
  })

  it('downloads only what changed in a release', async () => {
    browser.server = build('two')
    await browser.update()
    assert.ok(browser.asked.includes('/assets/main-two.js'))
    assert.ok(!browser.asked.includes('/assets/same.js'))
    assert.ok(!browser.asked.some((path) => path.endsWith('.map')))
  })

  it('stays on the version before when a release has a file missing, and keeps nothing of it', async () => {
    browser.server = build('two')
    browser.server.files.delete('/assets/later-two.js')
    await browser.update()
    assert.equal((await browser.open()).shows(), 'one')
    assert.deepEqual(browser.sets(), ['one'])
  })

  it('stays on the version before when the page is already the release after', async () => {
    browser.server = build('two')
    browser.server.files.set('/index.html', build('three').files.get('/index.html')!)
    await browser.update()
    assert.equal((await browser.open()).shows(), 'one')
    assert.deepEqual(browser.sets(), ['one'])
  })

  it('shows a release at once on Reload', async () => {
    browser.server = build('two')
    assert.equal(await browser.reload(), 'two')
  })

  it('opens the kept page on Reload when the server has not answered in a second', async () => {
    browser.silent = true
    let shown = ''
    void browser.reload().then((version) => (shown = version))
    await settle()
    mock.timers.tick(999)
    await settle()
    assert.equal(shown, '')
    mock.timers.tick(1)
    await settle()
    assert.equal(shown, 'one')
  })

  it('opens the kept page on Reload when the server answers with an error', async () => {
    browser.down = true
    assert.equal(await browser.reload(), 'one')
  })

  it('asks the server first after a week without a check, and not a day before', async () => {
    browser.server = build('two')
    mock.timers.tick(6 * DAY)
    assert.equal((await browser.open()).shows(), 'one')
    mock.timers.tick(DAY + 1)
    assert.equal((await browser.open()).shows(), 'two')
  })

  it('counts an open as a check only when the server answered', async () => {
    mock.timers.tick(6 * DAY)
    await browser.open()
    await settle()
    mock.timers.tick(3_000)
    await settle()
    mock.timers.tick(2 * DAY)
    browser.server = build('two')
    browser.down = true
    // Eight days after the first check and two after the second: opened from the device, though this check fails.
    assert.equal((await browser.open()).shows(), 'one')
    await settle()
    mock.timers.tick(3_000)
    await settle()
    browser.down = false
    mock.timers.tick(5 * DAY)
    assert.equal((await browser.open()).shows(), 'two')
  })

  it('takes a tab just opened on a version no longer allowed to the release, once, and leaves older tabs alone', async () => {
    const old = await browser.open()
    mock.timers.tick(2 * 60_000)
    const opened = await browser.open()
    await settle()
    browser.server = build('two', { oldest: 2 })
    await browser.update()
    await settle()
    assert.deepEqual([opened.shows(), opened.reloads()], ['two', 1])
    assert.deepEqual([old.shows(), old.reloads()], ['one', 0])
  })

  it('does not reload a tab for an ordinary release', async () => {
    const opened = await browser.open()
    await settle()
    browser.server = build('two')
    await browser.update()
    await settle()
    assert.equal(opened.reloads(), 0)
  })

  it('leaves the sign-out page, the version and a frame to the server', async () => {
    assert.equal((await browser.open('/signed-out.html')).shows(), 'not the app')
    await browser.file('/version.json')
    assert.deepEqual(browser.asked, ['/signed-out.html', '/version.json'])
    assert.deepEqual(await browser.frame('/document/x'), ['/document/x'])
  })

  it('goes back to the server for good when a release takes the kept page away', async () => {
    browser.server = build('two', { remove: true })
    await browser.update()
    assert.deepEqual([...browser.stores.keys()], [])
    browser.asked = []
    assert.equal((await browser.open()).shows(), 'two')
    assert.deepEqual(browser.asked, ['/document/x'])
  })
})
