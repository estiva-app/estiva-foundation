/**
 * Which topics a team marks as its own, as this tab last read them: what `[`,
 * a link in the text and ⌘K draw with a #, where an initiative, the same kind
 * of file, keeps its own icon (PEE-119, PEE-127). One store for every app, so
 * none of the three can answer differently. Each app hands over what its own
 * reads say; how it reads the teams is the app's.
 *
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-space-is-the-teams-own-mark-on-a-topic-it-lists.md
 */
export interface KnownSpaces {
  /** Replaces the marks: each topic's address, or its `d` alone where a team's list names it so. The same marks again wake nobody. */
  know(next: ReadonlySet<string>): void
  /** Whether a team marks this file as one of its topics; `false` before anything is read. */
  has(address: string): boolean
  /** The marks, the same object until they change: a `useSyncExternalStore` snapshot. */
  snapshot(): ReadonlySet<string>
  /** Told when the marks change; returns the unsubscribe. */
  subscribe(listener: () => void): () => void
}

/** A tab's one {@link KnownSpaces}. Its functions need no `this`, so an app can hand them out by name. */
export function knownSpaces(): KnownSpaces {
  let spaces: ReadonlySet<string> = new Set()
  const listeners = new Set<() => void>()
  return {
    know(next) {
      if (next.size === spaces.size && [...next].every((one) => spaces.has(one))) return
      spaces = next
      for (const listener of listeners) listener()
    },
    has: (address) => spaces.has(address) || spaces.has(address.split(':').slice(2).join(':')),
    snapshot: () => spaces,
    subscribe(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
  }
}
