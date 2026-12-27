/**
 * A read answered from the copy on the device once per page load, for a screen to draw while the relay's own read
 * runs (Ship's SPD-5, moved here for Leaf and Peek, e52a0229). It never replaces the relay's answer: a screen draws
 * `value()` only while its relay read has none. A read the copy cannot answer (`NotInCopy`, nobody signed in) leaves it
 * `undefined`, and the screen waits for the relay.
 *
 * A React screen reads it with `useSyncExternalStore(read.subscribe, read.value)`, after `read.ask()` in an effect.
 */
export interface CopyFirst<T> {
  ask(): void
  value(): T | undefined
  subscribe(listener: () => void): () => void
}

/** `read` from the copy, asked on the first `ask()` while `on()`: an app that keeps no copy never asks it. */
export function copyFirst<T>(read: () => Promise<T>, on: () => boolean = () => true): CopyFirst<T> {
  let value: T | undefined
  let asked = false
  const listeners = new Set<() => void>()
  return {
    ask() {
      if (asked || !on()) return
      asked = true
      void read().then(
        (answer) => {
          value = answer
          for (const listener of listeners) listener()
        },
        () => undefined,
      )
    },
    value: () => value,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}
