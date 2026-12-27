/**
 * The service worker that opens an app from its own page kept on the device. An app's build writes it into `/sw.js`
 * (`keptPage`), so each release has a worker of its own: the browser asks for `/sw.js` after an open, installs a new one
 * in the background, and the next open is the new version's.
 *
 * A set is one version, whole: every file the build made, and the page last. A worker serves its own set only, and one
 * that could not store all of it never takes over, so a page is never opened without its files.
 *
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/an-app-keeps-its-own-page-on-the-device-so-it-opens-at-once.md
 */

/** What one build tells its worker. */
export interface KeptPageConfig {
  /** This set's name: from the page and its files, so two builds never share one. */
  set: string
  /** The version the page says it is (`<meta name="app-version">`). */
  version: string
  /** The oldest kept version allowed. A release that raises it reloads a tab just opened on a version before it, once. */
  oldest: number
  /** Every file of the build the page may ask for, now or later: `/assets/…`. */
  files: string[]
  /** Addresses that always go to the server: `/version.json`, `/signed-out.html`. */
  never: string[]
  /** How long since the last check for a new version before an open asks the server first. */
  staleMs: number
  /** How long an open that asks the server first waits for it. */
  waitMs: number
  /** How long after an open the check for a new version runs: the page draws and catches up first. */
  checkAfterMs: number
}

/** The parts of a worker's world used here; TypeScript cannot have `dom` and `webworker` in one build. */
export interface WorkerScope {
  location: { origin: string }
  caches: CacheStorage
  clients: { claim(): Promise<void>; get(id: string): Promise<{ url: string; navigate?(url: string): Promise<unknown> } | undefined> }
  registration: { update(): Promise<unknown>; unregister(): Promise<boolean> }
  skipWaiting(): Promise<void>
  fetch(input: Request | string, init?: RequestInit): Promise<Response>
  addEventListener(type: string, listener: (event: WorkerEvent) => void): void
}

export interface WorkerEvent {
  request: Request & { isReloadNavigation?: boolean }
  resultingClientId?: string
  waitUntil(work: Promise<unknown>): void
  respondWith(answer: Promise<Response>): void
}

/** Runs in the worker as written: it may use nothing from outside itself. */
export function runKeptPage(scope: WorkerScope, config: KeptPageConfig): void {
  const { caches } = scope
  const PREFIX = 'kept-page:'
  const NOTES = 'kept-page-notes'
  const PAGE = '/index.html'
  const OLDEST = '/kept-page-oldest'
  const mine = PREFIX + config.set

  const note = async (key: string, value: unknown): Promise<void> => (await caches.open(NOTES)).put(key, new Response(JSON.stringify(value)))
  const noted = async <T>(key: string): Promise<T | undefined> => (await (await caches.open(NOTES)).match(key))?.json() as Promise<T | undefined>

  /** A file by its hashed name is the same in every set, so one kept before is not downloaded again. */
  async function store(set: Cache, file: string): Promise<void> {
    const response = (await caches.match(file, { ignoreVary: true })) ?? (await scope.fetch(file))
    // A server may answer a missing file with the page.
    if (!response.ok || response.headers.get('content-type')?.includes('text/html')) throw new Error(`kept page: no ${file}`)
    await set.put(file, response)
  }

  async function storePage(set: Cache): Promise<void> {
    const response = await scope.fetch(PAGE, { cache: 'no-cache' })
    const html = await response.text()
    // A release landed between this worker's file and the page: the next check gets that release's own worker.
    if (!response.ok || !html.includes(`<meta name="app-version" content="${config.version}">`)) throw new Error('kept page: not this version')
    const headers = new Headers(response.headers)
    // The body is unpacked now.
    headers.delete('content-encoding')
    headers.delete('content-length')
    await set.put(PAGE, new Response(html, { headers }))
  }

  async function install(): Promise<void> {
    const set = await caches.open(mine)
    // The page is stored last, so a set that has it is whole.
    if (!(await set.match(PAGE))) {
      try {
        await Promise.all(config.files.map((file) => store(set, file)))
        await set.put(OLDEST, new Response(String(config.oldest)))
        await storePage(set)
      } catch (error) {
        await caches.delete(mine)
        throw error
      }
    }
    await note('/checked', Date.now())
    await scope.skipWaiting()
  }

  /** The set before stays: a tab still open on it may load a file later. Older ones go. */
  async function activate(): Promise<void> {
    const sets = (await caches.keys()).filter((name) => name.startsWith(PREFIX))
    const before = sets.slice(0, sets.indexOf(mine))
    const last = before.pop()
    await Promise.all(before.map((name) => caches.delete(name)))
    // The tab of the first visit was opened before there was a worker: its later files come from here too.
    await scope.clients.claim()
    const was = last ? await (await caches.open(last)).match(OLDEST) : undefined
    if (!was || Number(await was.text()) >= config.oldest) return
    // That version is not to be used: the tab just opened on it goes to this one. Tabs open longer are left alone.
    const opening = await noted<{ tab: string; at: number }>('/opening')
    if (!opening || Date.now() - opening.at > 60_000) return
    const tab = await scope.clients.get(opening.tab)
    // Never waited for: the navigation waits for this worker to be active.
    if (tab) void tab.navigate?.(tab.url)?.catch(() => undefined)
  }

  /** The page from the server, or nothing when it does not answer in time or with a page. */
  function fromServer(request: Request): Promise<Response | null> {
    const answer = scope.fetch(request).then(
      (response) => (response.ok && response.headers.get('content-type')?.includes('text/html') ? response : null),
      () => null,
    )
    return Promise.race([answer, new Promise<null>((resolve) => setTimeout(() => resolve(null), config.waitMs))])
  }

  async function check(): Promise<void> {
    await new Promise((resolve) => setTimeout(resolve, config.checkAfterMs))
    // Fails when the server does not answer: then this open was no check.
    await scope.registration.update()
    await note('/checked', Date.now())
  }

  async function openPage(event: WorkerEvent): Promise<Response> {
    const { request } = event
    try {
      const [page, checked] = await Promise.all([caches.open(mine).then((set) => set.match(PAGE)), noted<number>('/checked')])
      if (!page) return await scope.fetch(request)
      event.waitUntil(check().catch(() => undefined))
      // The cache mode only where a browser does not say it: with its cache switched off, every open looks like a reload.
      const reload = request.isReloadNavigation ?? request.cache === 'no-cache'
      if (reload || checked === undefined || Date.now() - checked > config.staleMs) {
        const fresh = await fromServer(request)
        if (fresh) return fresh
      }
      event.waitUntil(note('/opening', { tab: event.resultingClientId, at: Date.now() }).catch(() => undefined))
      return page
    } catch {
      return scope.fetch(request)
    }
  }

  async function openFile(request: Request): Promise<Response> {
    try {
      const kept = await caches.match(request, { ignoreVary: true })
      if (kept) return kept
    } catch {
      // Storage the browser refuses: the server has it.
    }
    return scope.fetch(request)
  }

  scope.addEventListener('install', (event) => event.waitUntil(install()))
  scope.addEventListener('activate', (event) => event.waitUntil(activate()))
  scope.addEventListener('fetch', (event) => {
    const { request } = event
    if (request.method !== 'GET') return
    const url = new URL(request.url)
    if (url.origin !== scope.location.origin || config.never.includes(url.pathname)) return
    if (request.mode === 'navigate') {
      // Only a tab: a frame, such as the one a sign-out clears an app in, goes to the server.
      if (request.destination === 'document') event.respondWith(openPage(event))
    } else if (url.pathname.startsWith('/assets/')) event.respondWith(openFile(request))
  })
}

/** Takes the kept page away for good. Runs in the worker as written, as above. */
export function removeKeptPage(scope: WorkerScope): void {
  scope.addEventListener('install', (event) => event.waitUntil(scope.skipWaiting()))
  scope.addEventListener('activate', (event) =>
    event.waitUntil(
      (async () => {
        for (const name of await scope.caches.keys()) if (name.startsWith('kept-page')) await scope.caches.delete(name)
        await scope.registration.unregister()
      })(),
    ),
  )
}
