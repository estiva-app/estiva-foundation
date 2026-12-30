/**
 * Whether an app's relay compares (NIP-77), as its NIP-11 document said last, kept on the device by the relay's
 * address. Moved from Ship's `src/nostr/reopen.ts` (b716f91d) for Leaf (LEAFO-7).
 *
 * It says nothing of the person, so it stays at sign-out. A reopen takes it as it was and catches up at once, while the
 * document is read again behind it: waiting for that read held every catch-up back 0.8–1.3 s of Ship's reopen (6 Dec).
 * Should the relay have stopped comparing since, its comparisons are refused, each read is then asked plainly (the
 * catch-up's own fallback), and the next load waits for the new answer.
 */
import { relaySpeaksNip77 } from './catch-up.js'

export interface SpeaksNip77Options {
  /** The app's own relay. Any other is asked plainly. */
  relayUrl(): string | null | undefined
  /** The relay's NIP-11 document. */
  read(): Promise<unknown>
  /** Where the last answer is kept, under the app's own key. */
  storageKey: string
  storage(): { getItem(key: string): string | null; setItem(key: string, value: string): void } | null
}

/** `speaksNip77` for {@link createCopyCatchUp} and {@link createCopyReads}. */
export function createSpeaksNip77(options: SpeaksNip77Options): (relayUrl: string) => Promise<boolean> {
  let info: { relayUrl: string; speaks: Promise<boolean> } | undefined

  const said = (relayUrl: string): boolean => {
    try {
      return (JSON.parse(options.storage()?.getItem(options.storageKey) ?? '{}') as Record<string, unknown>)[relayUrl] === true
    } catch {
      return false
    }
  }
  const keep = (relayUrl: string, speaks: boolean): void => {
    try {
      options.storage()?.setItem(options.storageKey, JSON.stringify({ [relayUrl]: speaks }))
    } catch {
      // A full or refused storage only costs the next reopen the wait.
    }
  }

  return async (relayUrl) => {
    if (relayUrl !== options.relayUrl()) return false
    if (info?.relayUrl !== relayUrl) {
      // Read once a page load; a failed read is read again on the next catch-up.
      const asked = {
        relayUrl,
        speaks: Promise.resolve()
          .then(() => options.read())
          .then(
            (document) => {
              const speaks = relaySpeaksNip77(document)
              keep(relayUrl, speaks)
              return speaks
            },
            () => {
              if (info === asked) info = undefined
              return false
            },
          ),
      }
      info = asked
    }
    // Only a relay last seen comparing is trusted before it answers: one that did not is asked plainly until it says so.
    return said(relayUrl) || info!.speaks
  }
}
