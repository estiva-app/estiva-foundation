/**
 * The script a page runs before the app has loaded reads the device's copy, and the app takes that read up (Leaf,
 * LEAFO-6; Ship since 2 Dec). The text an app's build writes is run here on a copy the package itself wrote, so a change
 * to how the copy is stored that the script does not follow fails here.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { SignedEvent } from '@estiva-app/protocol'
import { createCaughtUpAt, createDeviceCopy, indexedDbSnapshotStorage, memorySnapshotStorage, snapshotScope, type DeviceCopyPageRead, type IdbFactoryLike, type SnapshotStorage } from '../dist/index.js'
import { copyInPageScript } from '../dist/copy-in-page/index.js'
import { fakeIndexedDb } from './fake-indexeddb.ts'

const RELAY = 'https://relay.test'
const ME = 'a'.repeat(64)
const OWNER_KEY = 'app-device-copy-owner'
const NAMES = { database: 'app-device-copy', ownerKey: OWNER_KEY, name: '__appCopyEarly' }
const filter = { kinds: [30851], limit: 10 }
const issue = { id: '1'.repeat(64), pubkey: ME, kind: 30851, created_at: 1, tags: [['d', 'x']], content: '', sig: '2'.repeat(128) } as SignedEvent
const settle = async () => { for (let i = 0; i < 20; i++) await new Promise<void>((resolve) => setImmediate(resolve)) }

/** One device: what it stores for the page and for the copy. */
function device() {
  const page = new Map<string, string>()
  const idb = fakeIndexedDb()
  const localStorage = { getItem: (key: string) => page.get(key) ?? null, setItem: (key: string, value: string) => void page.set(key, value), removeItem: (key: string) => void page.delete(key) }
  let idle: (() => void)[] = []
  const copyOn = (storage: SnapshotStorage, pageRead?: DeviceCopyPageRead) => {
    const copy = createDeviceCopy({
      storage: () => storage,
      ownerStorage: () => localStorage,
      ownerKey: OWNER_KEY,
      version: 1,
      caughtUpAt: createCaughtUpAt({ storageKey: 'app.caughtUpAt', storage: () => localStorage }),
      forget: () => undefined,
      pageRead: () => pageRead,
      whenIdle: (run) => void idle.push(run),
      timers: { setTimeout: () => 0 },
    })
    copy.resetForTest(storage)
    return copy
  }
  /** What the script left on `window`. */
  const runScript = (indexedDB: unknown = idb) => {
    const window: Record<string, unknown> = {}
    new Function('window', 'localStorage', 'indexedDB', copyInPageScript(NAMES))(window, localStorage, indexedDB)
    return window[NAMES.name] as DeviceCopyPageRead | undefined
  }
  const drain = () => { const due = idle; idle = []; due.forEach((run) => run()) }
  return { page, idb, copyOn, runScript, drain, stored: () => indexedDbSnapshotStorage(idb as unknown as IdbFactoryLike, NAMES.database) }
}

async function keptOnDevice() {
  const it = device()
  const storage = it.stored()
  const copy = it.copyOn(storage)
  copy.open(RELAY, ME)
  await settle()
  copy.keep([filter], [issue])
  it.drain()
  copy.resetForTest(storage) // the page leaves, and what it kept is written
  await settle()
  return it
}

test('the app reads what the page had already read, though its own storage answers nothing', async () => {
  const it = await keptOnDevice()
  const pageRead = it.runScript()
  assert.equal(pageRead?.scope, snapshotScope(RELAY, ME))
  const copy = it.copyOn(memorySnapshotStorage(), pageRead)
  copy.readEarly()
  copy.open(RELAY, ME)
  await settle()
  assert.deepEqual(await copy.read([filter]), [issue])
})

test('on a device nobody is signed in on, the page reads nothing', async () => {
  const it = await keptOnDevice()
  it.page.set(OWNER_KEY, 'signed-out')
  assert.equal(it.runScript(), undefined)
})

test('where the browser refuses storage, the page goes on to the app', () => {
  const it = device()
  it.page.set(OWNER_KEY, snapshotScope(RELAY, ME))
  const refused = { open: () => { throw new Error('SecurityError') } }
  assert.doesNotThrow(() => it.runScript(refused))
})
