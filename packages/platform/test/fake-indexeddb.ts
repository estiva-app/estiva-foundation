/**
 * The part of `window.indexedDB` a copy uses (`IdbFactoryLike`), kept in memory for tests: rows are structured-cloned
 * in and out as the browser does, every request answers on a later microtask, and a transaction completes once a turn
 * of the event loop passes with nothing left to answer — so a save that awaits its reads and then writes behaves as in
 * a browser. One factory is one device: a storage opened on it again, as on a reload, finds what was written.
 */
import type { IdbFactoryLike } from '../dist/index.js'

type Handler = ((this: unknown, ev: unknown) => unknown) | null
type Row = Record<string, unknown>

interface Store {
  keyPath: string | string[]
  rows: Map<string, Row>
  indexes: Map<string, string>
}

const keyOf = (value: unknown) => JSON.stringify(value)

export function fakeIndexedDb(): IdbFactoryLike & { databases: Map<string, Map<string, Store>> } {
  const databases = new Map<string, Map<string, Store>>()

  function database(stores: Map<string, Store>) {
    return {
      objectStoreNames: { contains: (name: string) => stores.has(name) },
      createObjectStore(name: string, options: { keyPath: string | string[] }) {
        const store: Store = { keyPath: options.keyPath, rows: new Map(), indexes: new Map() }
        stores.set(name, store)
        return { createIndex: (index: string, keyPath: string) => store.indexes.set(index, keyPath) } as never
      },
      transaction(names: string[], _mode: 'readonly' | 'readwrite') {
        let pending = 0
        let finished = false
        const tx = {
          oncomplete: null as Handler,
          onerror: null as Handler,
          onabort: null as Handler,
          error: null as unknown,
          objectStore(name: string) {
            if (!names.includes(name)) throw new Error(`${name} is not in this transaction`)
            const store = stores.get(name)!
            const ask = <T>(run: () => T) => {
              if (finished) throw new Error('TransactionInactiveError')
              pending += 1
              const req = { result: undefined as T, error: null as unknown, onsuccess: null as Handler, onerror: null as Handler }
              queueMicrotask(() => {
                req.result = run()
                pending -= 1
                req.onsuccess?.call(req, {})
                // Completes only once nothing more was asked in the turn that followed.
                setImmediate(() => {
                  if (pending || finished) return
                  finished = true
                  tx.oncomplete?.call(tx, {})
                })
              })
              return req
            }
            const keyFor = (row: Row) =>
              keyOf(Array.isArray(store.keyPath) ? store.keyPath.map((path) => row[path]) : row[store.keyPath])
            return {
              put: (value: unknown) => ask(() => void store.rows.set(keyFor(value as Row), structuredClone(value) as Row)),
              get: (key: unknown) => ask(() => structuredClone(store.rows.get(keyOf(key)))),
              delete: (key: unknown) => ask(() => void store.rows.delete(keyOf(key))),
              clear: () => ask(() => store.rows.clear()),
              index(index: string) {
                const path = store.indexes.get(index)!
                const matching = (query: unknown) => [...store.rows.entries()].filter(([, row]) => keyOf(row[path]) === keyOf(query))
                return {
                  getAll: (query: unknown) => ask(() => matching(query).map(([, row]) => structuredClone(row))),
                  getAllKeys: (query: unknown) => ask(() => matching(query).map(([key]) => JSON.parse(key) as unknown)),
                }
              },
              createIndex: () => undefined,
            }
          },
        }
        // A transaction nothing is asked of completes too.
        setImmediate(() => {
          if (pending || finished) return
          finished = true
          tx.oncomplete?.call(tx, {})
        })
        return tx
      },
      close: () => undefined,
    }
  }

  return {
    databases,
    open(name: string, _version: number) {
      const req = { result: undefined as never, error: null as unknown, onsuccess: null as Handler, onerror: null as Handler, onupgradeneeded: null as Handler }
      queueMicrotask(() => {
        const fresh = !databases.has(name)
        if (fresh) databases.set(name, new Map())
        req.result = database(databases.get(name)!) as never
        if (fresh) req.onupgradeneeded?.call(req, {})
        req.onsuccess?.call(req, {})
      })
      return req as never
    },
    deleteDatabase(name: string) {
      databases.delete(name)
    },
  }
}
