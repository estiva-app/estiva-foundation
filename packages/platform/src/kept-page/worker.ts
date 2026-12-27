/**
 * The service worker that opens an app from its own page kept on the device. An app's build writes it into `/sw.js`
 * (`keptPage`), so each release has a worker of its own: the browser asks for `/sw.js` after an open, installs a new one
 * in the background, and the next open is the new version's.
 *
 * A set is one version, whole: every file the build made, and the page last. A worker opens its own set's page only, and
 * one that could not store all of it never takes over, so a page is never opened without its files.
 *
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/an-app-keeps-its-own-page-on-the-device-so-it-opens-at-once.md
 */

/** What one build tells its worker. */
export interface KeptPageConfig {
  /** This set's name: from the page and its files, so two builds never share one. */
  set: string
  /** The version the page says it is (`<meta name="app-version">`). */
  version: string
  /** {@link LEAVE_VERSION}: the worker's text may use nothing from outside itself. */
  leave: string
  /** The oldest kept version allowed. A release that raises it reloads a tab just opened on a version before it, once. */
  oldest: number
  /** Every file of the build the page may ask for, now or later (`/assets/…`), and the SHA-256 of what is in it. */
  files: Record<string, string>
  /** Addresses that always go to the server: `/version.json`, `/signed-out.html`. */
  never: string[]
  /** How long since the last check for a new version before an open asks the server first. */
  staleMs: number
  /** How long an open waits for the server when it asks it first, or for the device's own storage, before the other. */
  waitMs: number
  /** How long after an open the check for a new version runs: the page draws and catches up first. */
  checkAfterMs: number
}

/** A tab, as its worker sees it. */
export interface KeptTab {
  url: string
  postMessage(message: unknown, ports: MessagePort[]): void
  navigate?(url: string): Promise<unknown>
}

/** What a worker says to a tab that must leave its version. A tab whose code runs answers, and reloads itself. */
export const LEAVE_VERSION = 'kept-page:leave'

/** The parts of a worker's world used here; TypeScript cannot have `dom` and `webworker` in one build. */
export interface WorkerScope {
  location: { origin: string }
  caches: CacheStorage
  clients: { claim(): Promise<void>; get(id: string): Promise<KeptTab | undefined> }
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
  const OPENING = '/opening/'
  const mine = PREFIX + config.set

  const note = async (key: string, value: unknown): Promise<void> => (await caches.open(NOTES)).put(key, new Response(JSON.stringify(value)))
  const noted = async <T>(key: string): Promise<T | undefined> => (await (await caches.open(NOTES)).match(key))?.json() as Promise<T | undefined>
  const wait = (ms: number) => new Promise<null>((resolve) => setTimeout(() => resolve(null), ms))

  const isWhole = async (response: Response, hash: string): Promise<boolean> => {
    if (!response.ok) return false
    const sum = await crypto.subtle.digest('SHA-256', await response.clone().arrayBuffer())
    return [...new Uint8Array(sum)].map((byte) => byte.toString(16).padStart(2, '0')).join('') === hash
  }

  /**
   * A file by its hashed name is the same in every set, so one kept before is not downloaded again. What is in it is
   * checked: a file changed or damaged on the device must not follow a person into the release that mends it.
   */
  async function store(set: Cache, file: string, hash: string): Promise<void> {
    const kept = await caches.match(file, { ignoreVary: true })
    if (kept && (await isWhole(kept, hash))) return set.put(file, kept)
    for (const cache of ['default', 'reload'] as const) {
      const response = await scope.fetch(file, { cache })
      if (await isWhole(response, hash)) return set.put(file, response)
    }
    throw new Error(`kept page: no ${file}`)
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

  const sets = async (): Promise<string[]> => (await caches.keys()).filter((name) => name.startsWith(PREFIX))

  async function install(): Promise<void> {
    await closeWithdrawn()
    const set = await caches.open(mine)
    // The page is stored after every file, and the number last, so a set that has both is whole.
    if (!(await set.match(OLDEST)) || !(await set.match(PAGE))) {
      try {
        await Promise.all(Object.entries(config.files).map(([file, hash]) => store(set, file, hash)))
        await storePage(set)
        await set.put(OLDEST, new Response(String(config.oldest)))
      } catch (error) {
        await caches.delete(mine)
        throw error
      }
    }
    // Not noted, the next open only asks the server first.
    await note('/checked', Date.now()).catch(() => undefined)
    await scope.skipWaiting()
  }

  /**
   * Without its page, a version that is not to be used opens from the server. Before anything is stored: this release may
   * find no room, or the browser may be closed half way, and the worker before it then stays.
   */
  async function closeWithdrawn(): Promise<void> {
    for (const name of await sets()) {
      const set = await caches.open(name)
      const was = await set.match(OLDEST)
      if (was && Number(await was.text()) < config.oldest) await set.delete(PAGE)
    }
  }

  /**
   * The version before stays: a tab still open on it may load a file later. Older ones go, and any only half stored. One
   * after this may be a newer release that is being stored now, and is left alone.
   */
  async function activate(): Promise<void> {
    const kept = await sets()
    let last: string | undefined
    for (const name of kept.slice(0, Math.max(0, kept.indexOf(mine))).reverse()) {
      if (!last && (await (await caches.open(name)).match(OLDEST))) last = name
      else await caches.delete(name)
    }
    // The tab of the first visit was opened before there was a worker: its later files come from here too.
    await scope.clients.claim()
    // Tabs just opened on a version that is not to be used go to this one. Tabs open longer are left alone.
    for (const { tab, oldest } of await justOpened()) {
      // Never waited for: the navigation waits for this worker to be active.
      if (oldest < config.oldest) void moveOn(tab).catch(() => undefined)
    }
  }

  /** The tabs opened from the device in the last minute; what is noted of the others is dropped. */
  async function justOpened(): Promise<{ tab: string; at: number; oldest: number }[]> {
    const notes = await caches.open(NOTES)
    const tabs: { tab: string; at: number; oldest: number }[] = []
    for (const { url } of await notes.keys()) {
      const key = new URL(url).pathname
      if (!key.startsWith(OPENING)) continue
      const opened = await noted<{ tab: string; at: number; oldest: number }>(key)
      if (opened && Date.now() - opened.at <= 60_000) tabs.push(opened)
      else await notes.delete(key)
    }
    return tabs
  }

  /**
   * A tab whose code runs reloads itself, at the address it is on now. `tab.url` may be the one it was opened with,
   * such as a sign-in's return with a code that is spent, so only a tab that does not answer is sent there.
   */
  async function moveOn(id: string): Promise<void> {
    const tab = await scope.clients.get(id)
    if (!tab) return
    const { port1, port2 } = new MessageChannel()
    const answer = new Promise<true>((resolve) => (port1.onmessage = () => resolve(true)))
    tab.postMessage(config.leave, [port2])
    const answered = await Promise.race([answer, wait(config.waitMs)])
    port1.close()
    if (!answered) await tab.navigate?.(tab.url)
  }

  /** The page from the server, or nothing when it does not answer with one. */
  const fromServer = (request: Request): Promise<Response | null> =>
    scope.fetch(request).then(
      (response) => (response.ok && response.headers.get('content-type')?.includes('text/html') ? response : null),
      () => null,
    )

  /**
   * Only an answer that this version is still the server's counts as a check. A new one says so itself once it is stored:
   * a device that never manages to store it asks the server first after a week, as if it had not been checked.
   */
  async function check(): Promise<void> {
    await wait(config.checkAfterMs)
    await justOpened()
    const answer = await scope.fetch('/sw.js', { cache: 'no-store' })
    if (answer.ok && (await answer.text()).includes(JSON.stringify(config.set))) await note('/checked', Date.now())
    else await scope.registration.update()
  }

  async function openPage(event: WorkerEvent): Promise<Response> {
    const { request } = event
    event.waitUntil(check().catch(() => undefined))
    // Asked at most once, whoever asks.
    let answer: Promise<Response | null> | undefined
    const server = () => (answer ??= fromServer(request))
    const found = (page: Response | null | undefined) => page ?? Promise.reject(new Error('no page'))

    async function keptPage(): Promise<Response> {
      const [page, checked] = await Promise.all([caches.open(mine).then((set) => set.match(PAGE)), noted<number>('/checked')])
      const kept = await found(page)
      // The cache mode only where a browser does not say it: with its cache switched off, every open looks like a reload.
      const reload = request.isReloadNavigation ?? request.cache === 'no-cache'
      if (reload || checked === undefined || Date.now() - checked > config.staleMs) {
        const fresh = await Promise.race([server(), wait(config.waitMs)])
        if (fresh) return fresh
      }
      const tab = event.resultingClientId
      if (tab) event.waitUntil(note(OPENING + tab, { tab, at: Date.now(), oldest: config.oldest }).catch(() => undefined))
      return kept
    }

    const opening = keptPage()
    const opened = await Promise.race([opening.catch(() => null), wait(config.waitMs)])
    if (opened) return opened
    // Nothing kept, or storage that does not answer in time: the server is asked, and whichever has the page first is it.
    return Promise.any([opening, server().then(found)]).catch(() => scope.fetch(request))
  }

  /** This version's own file, or one a tab still open on the version before asks for. */
  async function openFile(request: Request): Promise<Response> {
    const kept = caches
      .open(mine)
      .then(async (set) => (await set.match(request, { ignoreVary: true })) ?? (await caches.match(request, { ignoreVary: true })))
      // Storage the browser refuses: the server has it.
      .catch(() => undefined)
    const read = await Promise.race([kept, wait(config.waitMs)])
    if (read) return read
    const answer = scope.fetch(request)
    if (read === undefined) return answer
    // Storage that does not answer: whichever has the file first now. The server may have only the newest version's.
    const found = (response: Response | undefined) => (response?.ok ? response : Promise.reject(new Error('no file')))
    return Promise.any([kept.then(found), answer.then(found)]).catch(() => answer)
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
