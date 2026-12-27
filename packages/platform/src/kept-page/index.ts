/**
 * An app keeps its own page and code on the device and opens from them, so a new tab does not wait for the server. The
 * first open after a release shows the version before it, and the next one the new. Reload, and an open after a week
 * without a check, ask the server first (Miky, 27 Dec 2026).
 *
 * Nothing of a person's is in it: it is the same page for everyone. Two halves: `keptPage` is a plugin for the app's
 * Vite build, and `startKeptPage` is called by the app.
 *
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/an-app-keeps-its-own-page-on-the-device-so-it-opens-at-once.md
 */
import { LEAVE_VERSION, removeKeptPage, runKeptPage, type KeptPageConfig } from './worker.js'

export interface KeptPageOptions {
  /** The version this build is, as `/version.json` says it. */
  version: string
  /**
   * The oldest kept version allowed, a whole number. Raise it by one in the release that must take everyone off the
   * versions before: a tab opened on one of them reloads into the release, whether or not that version's own code runs.
   */
  oldest: number
  /** Addresses that always go to the server, besides `/version.json` and `/sw.js`. */
  never?: string[]
  /** Take the kept page away for good. Leave it in every release after: a missing `/sw.js` removes nothing. */
  remove?: boolean
}

/** The shape of a Vite plugin, as far as this one uses it: the package does not depend on Vite. */
export interface KeptPagePlugin {
  name: string
  enforce: 'post'
  apply: 'build'
  transformIndexHtml(html: string, page: { filename: string }): { tag: string; attrs: Record<string, string>; injectTo: 'head' }[]
  generateBundle: {
    order: 'post'
    handler(this: { emitFile(file: { type: 'asset'; fileName: string; source: string }): unknown }, options: unknown, bundle: Record<string, BuiltFile>): Promise<void>
  }
}

export interface BuiltFile {
  type: 'chunk' | 'asset'
  fileName: string
  /** What is in an asset. */
  source?: string | Uint8Array
  /** What is in a chunk. */
  code?: string
}

const DAY = 24 * 60 * 60 * 1000

/** Short and stable, for a set's name. */
function hash(text: string): string {
  let h = 0x811c9dc5
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0
  return h.toString(16)
}

async function sha256(content: string | Uint8Array): Promise<string> {
  const bytes = typeof content === 'string' ? new TextEncoder().encode(content) : new Uint8Array(content)
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

/** The text of `/sw.js`. */
const keptPageWorker = (config: KeptPageConfig): string => `(${runKeptPage.toString()})(self, ${JSON.stringify(config)})\n`

/** The text of a `/sw.js` that takes the kept page away. */
const keptPageRemoval = (): string => `(${removeKeptPage.toString()})(self)\n`

/**
 * For the app's Vite build: writes `/sw.js`, and the version into the page, `<meta name="app-version">`, so a check can
 * ask a tab what it runs. Serve `/sw.js` as `no-store`: a cached one would hold a release back.
 */
export function keptPage({ version, oldest, never = [], remove = false }: KeptPageOptions): KeptPagePlugin {
  return {
    name: 'kept-page',
    enforce: 'post',
    apply: 'build',
    transformIndexHtml: (_html, { filename }) =>
      filename.endsWith('/index.html') ? [{ tag: 'meta', attrs: { name: 'app-version', content: version }, injectTo: 'head' }] : [],
    // After every other step of the build: Vite writes into a chunk late, and a sum of what it was before fits no file.
    generateBundle: {
      order: 'post',
      async handler(_options, bundle) {
        const built = Object.values(bundle)
        const page = built.find((file) => file.fileName === 'index.html')?.source
        if (typeof page !== 'string') throw new Error('kept page: the build has no index.html')
        if (!page.includes(`<meta name="app-version" content="${version}">`)) throw new Error('kept page: index.html does not say its version')
        const files: Record<string, string> = {}
        for (const { fileName, source, code } of built.sort((a, b) => (a.fileName < b.fileName ? -1 : 1))) {
          if (fileName.startsWith('assets/') && !fileName.endsWith('.map')) files[`/${fileName}`] = await sha256(code ?? source ?? '')
        }
        const config: KeptPageConfig = {
          set: `${version.slice(0, 12)}-${hash(page + JSON.stringify(files))}`,
          version,
          oldest,
          files,
          leave: LEAVE_VERSION,
          never: ['/version.json', '/sw.js', ...never],
          staleMs: 7 * DAY,
          waitMs: 1_000,
          checkAfterMs: 3_000,
        }
        this.emitFile({ type: 'asset', fileName: 'sw.js', source: remove ? keptPageRemoval() : keptPageWorker(config) })
      },
    },
  }
}

/** Start keeping the page, once this one has loaded and is idle. A browser that refuses opens from the server, as before. */
export function startKeptPage(): void {
  if (!('serviceWorker' in navigator)) return
  navigator.serviceWorker.addEventListener('message', ({ data, ports }) => {
    if (data !== LEAVE_VERSION) return
    ports[0]?.postMessage(true)
    location.reload()
  })
  const start = () => void navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch(() => undefined)
  const whenIdle = () => (typeof requestIdleCallback === 'function' ? requestIdleCallback(start, { timeout: 10_000 }) : setTimeout(start, 3_000))
  if (document.readyState === 'complete') whenIdle()
  else addEventListener('load', whenIdle, { once: true })
}
