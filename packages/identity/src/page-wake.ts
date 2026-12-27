/** When the page is worth trying again: shared by the client's renewals and the device signer (PEEKS-26). */

interface EventTargetLike {
  addEventListener(type: string, listener: () => void): void
  removeEventListener(type: string, listener: () => void): void
}
declare const document: (EventTargetLike & { visibilityState?: string }) | undefined
declare const window: EventTargetLike | undefined

declare const navigator: { onLine?: boolean } | undefined

/** Whether the browser believes it has a network; true where it does not say. */
export const online = (): boolean => typeof navigator === 'undefined' || navigator.onLine !== false

/** Whether somebody can see this page; true where the browser does not say. */
export const pageShown = (): boolean => typeof document === 'undefined' || document.visibilityState !== 'hidden'

/** A tab shown again, or the network back: the moments a throttled or failed renewal is owed. */
export function pageWake(wake: () => void): () => void {
  const doc = typeof document === 'undefined' ? undefined : document
  const win = typeof window === 'undefined' ? undefined : window
  const shown = () => {
    if (doc?.visibilityState === 'visible') wake()
  }
  doc?.addEventListener('visibilitychange', shown)
  win?.addEventListener('online', wake)
  return () => {
    doc?.removeEventListener('visibilitychange', shown)
    win?.removeEventListener('online', wake)
  }
}
