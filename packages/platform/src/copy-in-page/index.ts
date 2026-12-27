/**
 * The page's own script that starts reading the device's copy as the page arrives, while the app's code is still
 * loading: that read is most of what is left of a reopen's wait (LEAFO-6). An app's build puts it first in the head;
 * `createDeviceCopy` takes the read up through `pageRead`, only for the person it belongs to.
 *
 * It reads the rows of this package's own copy (0.19 and later). Whatever goes wrong here, the app reads the copy itself.
 */

export interface CopyInPage {
  /** The copy's database, as `indexedDbSnapshotStorage` is given it. */
  database: string
  /** Where the copy's owner is noted, as `createDeviceCopy`'s `ownerKey`. */
  ownerKey: string
  /** Where the read waits for the app, on `window`. */
  name: string
}

/** Runs in the page as written: it may use nothing from outside itself. */
function readCopyInPage({ database, ownerKey, name }: CopyInPage): void {
  try {
    const owner = localStorage.getItem(ownerKey)
    // A person's scope is `<relay>|<key>`; anything else says nobody's copy is here to read.
    if (!owner?.includes('|')) return
    const read = new Promise((resolve, reject) => {
      const open = indexedDB.open(`${database}.2`, 1)
      // No copy yet: the app makes it.
      open.onupgradeneeded = () => open.transaction?.abort()
      open.onerror = () => reject(open.error)
      open.onsuccess = () => {
        const db = open.result
        const out: Record<string, unknown> = {}
        const tx = db.transaction(['blocks', 'meta'], 'readonly')
        const take = (key: string, asked: IDBRequest) => {
          asked.onsuccess = () => {
            out[key] = asked.result
          }
        }
        take('signOuts', tx.objectStore('meta').get('\u0000sign-outs'))
        take('meta', tx.objectStore('meta').get(owner))
        take('blocks', tx.objectStore('blocks').index('scope').getAll(owner))
        tx.oncomplete = () => {
          db.close()
          resolve(out)
        }
        tx.onabort = () => {
          db.close()
          reject(tx.error)
        }
      }
    })
    read.catch(() => undefined)
    Object.assign(window, { [name]: { scope: owner, read } })
  } catch {
    // Blocked storage: the app reads what it can.
  }
}

/** The script's text, for the app's build to write into its page. */
export const copyInPageScript = (names: CopyInPage): string => `(${readCopyInPage.toString()})(${JSON.stringify(names)})`
