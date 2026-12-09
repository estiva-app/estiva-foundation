/**
 * Read state — SPEC §11, NIP-RS: per person, not per app.
 *
 * `kind:30078` blobs, NIP-44 encrypted to self, **one per installation**,
 * merged by taking the maximum timestamp per context. Reading a file in Ship
 * marks it read in Peek because both name it the same way (§11.1) and both
 * merge every slot.
 *
 * Ported from Peek's `readState.ts` and `readStateMerge.ts` and Ship's
 * `readState.ts`, which had diverged. Where they differed the SPEC decided:
 *
 * - **The cap is in bytes, not a count** (§11.6). `/nip44/encrypt` refuses a
 *   plaintext over 65,535 bytes, and on production a slot is refused at
 *   ~771 contexts, so Ship's 10,000-context cap could never fire. Eviction is
 *   deterministic to the tie, so a merge does not hand an evicted context back.
 * - **A slot whose coordinate carries another `client_id` is reported**, so
 *   the app can rotate rather than overwrite another installation on every
 *   write (Peek had it; Ship did not).
 * - **An unreachable relay is not "no slots"**, and our own slot existing but
 *   not decrypting is not "first run" (Ship had both apart; kept).
 *
 * Nothing here opens a socket or touches the browser: the relay read, the
 * signer, NIP-44 and storage are parameters.
 */
import type { SignedEvent, UnsignedEvent } from '@estiva-app/protocol'
import { FILE_ADDRESS as ADDRESS_RE, FOLDER_ID as UUID_RE, KIND_APP_DATA } from './kinds.js'
import { FILE_KINDS, fileIdFormOf, fileIdOf, isFileId } from '@estiva-app/protocol'
import type { QueryFn } from './decorations.js'

/** NIP-RS's own `t` tag. */
export const READ_STATE_TAG = 'read-state'

/** The `d`-tag prefix the relay's NIP-RS predicate keys on (§11.6). */
export const READ_STATE_D_PREFIX = 'read-state:'

/**
 * Limits from NIP-RS and the reference implementation (§11.6).
 * `MAX_CONTEXTS` binds only the merged view across slots: one blob meets
 * {@link MAX_CONTEXTS_BYTES} far sooner.
 */
export const MAX_CONTEXTS = 10_000
export const MAX_CONTEXT_ID_BYTES = 256
export const MAX_TIMESTAMP = 4_294_967_295
export const MAX_CLIENT_ID_BYTES = 64

/** The plaintext ceiling `/nip44/encrypt` enforces (SPEC §12.5), in bytes of UTF-8. */
export const MAX_BLOB_BYTES = 65_535

/**
 * The bytes the `contexts` map may occupy: the ceiling less the envelope, sized
 * at the **longest legal `client_id`**, so every installation holding the same
 * contexts evicts the same ones.
 */
export const MAX_CONTEXTS_BYTES =
  MAX_BLOB_BYTES - (JSON.stringify({ v: 1, client_id: 'x'.repeat(MAX_CLIENT_ID_BYTES), contexts: {} }).length - 2)

/** A horizon of 90 days: what both apps used. NIP-RS fixes none (§11.6). */
export const READ_STATE_HORIZON_DAYS = 90

/**
 * The thread rule's cut-over, unix seconds (§11.3, CON-34): a reply created
 * after it is read only by its thread's own marker, never by reading the
 * stream it sits in. A suite constant, stated in SPEC — every app must agree
 * on which replies predate it.
 *
 * 2026-10-05T19:00:00Z, chosen to fall after Peek and Ship both run this
 * version (0.6.0 shipped it as `MAX_TIMESTAMP`, the old stream term exactly).
 * Set once. A T0 before every app runs it relights replies read by their
 * stream in between; a later one only starts the rule later.
 */
export const THREAD_RULE_FROM = 1791226800

/**
 * The reserved context of the reply floor (§11.1, §11.6): every reply at or
 * before it counts as read. Raised, never lowered, when the byte cap drops a
 * `thread:` marker — to that marker's value — so a reply somebody read never
 * lights again; what it costs instead is the oldest replies nobody opened.
 */
export const REPLY_FLOOR_CONTEXT = 'reply-floor'

/**
 * The reserved context of the reactions floor (§11.1, §11.6, ACT-7): every
 * reaction to `P`'s message at or before it counts as seen. Raised, never
 * lowered, when a cap drops a `reactions:` key — to that key's value — as
 * {@link REPLY_FLOOR_CONTEXT} is for a `thread:` key, so a reaction somebody
 * saw never turns a place orange again.
 *
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-reaction-is-seen-once-in-its-conversation.md
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/reactions-seen-is-kept-under-reactions-and-opening-it-sees-it.md
 */
export const REACTIONS_FLOOR_CONTEXT = 'reactions-floor'

const REACTIONS_PREFIX = 'reactions:'

/**
 * Where "seen" is kept for the reactions to `P`'s messages in one conversation
 * (§11.1, ACT-7): `reactions:` + the stream's context — `reactions:file:<d>`,
 * `reactions:<file address>`, `reactions:<channel uuid>`. A reaction on a reply
 * counts in its root's stream. It has no parent (§11.3): no stream, thread or
 * floor marker reaches it, and it reaches none of them, so opening a file
 * clears none of its reactions and seeing them reads none of its messages.
 *
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-reaction-is-seen-once-in-its-conversation.md
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/reactions-seen-is-kept-under-reactions-and-opening-it-sees-it.md
 */
export function reactionsContext(context: string): string {
  return `${REACTIONS_PREFIX}${context}`
}

const isReactionsKey = (key: string) => key.startsWith(REACTIONS_PREFIX)

const HIGHLIGHTS_PREFIX = 'highlights:'
/** A highlight's word as TYPES.md spells one (`decision`, `update`, `insight`…, or a company's own). */
const HIGHLIGHT_WORD_RE = /^[a-z][a-z0-9-]{0,31}$/
/** The most words one list's first look writes a start for: a list shows a handful of words, never hundreds. */
export const MAX_FIRST_LOOK_WORDS = 8

/**
 * Where `P`'s first look at a list of highlights is kept (§11.1, THE-28): `highlights:<word>:file:<d>`, the time
 * `P` first opened a list of the highlights of that word about the file `<d>` — a project, an issue, a team
 * (`file:<channel uuid>`). A highlight of that word about it, created after that time, is new to `P` until `P`'s
 * marker for the highlight reaches its `created_at`. One per word (Miky, THE-28 kickoff), so opening the Journal
 * (Decisions and Updates) does not start the Insights.
 *
 * A start, not a frontier: written once, when no slot holds it, and never advanced; no stream marker reaches it and
 * it reaches none. Undefined for a word or an id that is not one.
 *
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-journal-entry-is-new-to-its-teams-readers-from-their-first-look.md
 */
export function highlightsStartContext(word: string, id: string | null | undefined): string | undefined {
  return HIGHLIGHT_WORD_RE.test(word) && id && isFileId(id) ? `${HIGHLIGHTS_PREFIX}${word}:${FILE_ID_PREFIX}${id}` : undefined
}

function isHighlightsStartKey(key: string): boolean {
  if (!key.startsWith(HIGHLIGHTS_PREFIX)) return false
  const rest = key.slice(HIGHLIGHTS_PREFIX.length)
  const colon = rest.indexOf(':')
  if (colon < 1) return false
  const file = rest.slice(colon + 1)
  return HIGHLIGHT_WORD_RE.test(rest.slice(0, colon)) && file.startsWith(FILE_ID_PREFIX) && isFileId(file.slice(FILE_ID_PREFIX.length))
}

/**
 * What to write when `P` opens a list of the highlights of `words` about the file `id` (§11.2): each start the merged
 * view lacks, at the clock, and each it holds copied as it is, so this slot keeps it past the horizon even when the
 * device that first wrote it goes unused (§11.6). Advancing takes the later, so a copy never moves a start.
 *
 * `words` is the list's own fixed set (the Journal: `decision`, `update`), never words read off the events: a writer
 * who made up hundreds would otherwise fill every reader's blob and evict their markers. Past {@link
 * MAX_FIRST_LOOK_WORDS}, the rest are left out.
 */
export function highlightsFirstLook(merged: Readonly<Record<string, number>>, words: readonly string[], id: string, nowMs: number): Record<string, number> {
  const updates: Record<string, number> = contextMap()
  for (const word of words.slice(0, MAX_FIRST_LOOK_WORDS)) {
    const key = highlightsStartContext(word, id)
    if (!key) continue
    updates[key] = has(merged, key) ? merged[key] : toContextSeconds(nowMs)
  }
  return updates
}

/**
 * Is a highlight new to `P` in the list of its word about the file `listId` (§11.1): created after `P`'s first look at
 * that list, and not yet opened (its file marker, §11.6, short of its `created_at`). Before any first look, nothing is.
 */
export function isNewHighlight(
  merged: Readonly<Record<string, number>>,
  highlight: { address: string; word: string; createdAt: number },
  listId: string,
): boolean {
  const key = highlightsStartContext(highlight.word, listId)
  const start = key && has(merged, key) ? merged[key] : undefined
  if (start === undefined || highlight.createdAt <= start) return false
  return (streamMarkerOf(merged, highlight.address) ?? 0) < highlight.createdAt
}

/**
 * Has `P` not yet opened a highlight drawn on the file it was marked from (§11.1, HIGH-4): `P`'s file marker for it
 * (§11.6) is short of its `created_at`. No first look is needed: a run that marks a page before `P` ever opened it
 * still leaves its marks new to `P` until opened (Miky, 9 Dec). Opening it writes the marker, which is private (§12.4).
 */
export function isUnopenedHighlight(merged: Readonly<Record<string, number>>, highlight: { address: string; createdAt: number }): boolean {
  return (streamMarkerOf(merged, highlight.address) ?? 0) < highlight.createdAt
}

const EVENT_ID_RE = /^[0-9a-f]{64}$/
const SLOT_ID_RE = /^[0-9a-f]{32}$/

/** Bytes of UTF-8 — counted here, since a package may not reach for `TextEncoder` (ADR 0002). */
function utf8(value: string): number {
  let bytes = 0
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : code < 0x10000 ? 3 : 4
  }
  return bytes
}

// ── Context identifiers — §11.1 ─────────────────────────────────────────────

/** A channel's context: the **bare** channel uuid. Undefined for anything else, never coerced. */
export function channelContext(channelUuid: string | null | undefined): string | undefined {
  if (!channelUuid) return undefined
  const value = channelUuid.toLowerCase()
  return UUID_RE.test(value) ? value : undefined
}

/** A file's context: its **bare** address, `d` verbatim (FOL-16). */
export function fileContext(address: string | null | undefined): string | undefined {
  if (!address || utf8(address) > MAX_CONTEXT_ID_BYTES) return undefined
  return ADDRESS_RE.test(address) ? address : undefined
}

/**
 * A file's context by its id: `file:<d>`, for a lowercase UUID (§11.1, *added
 * 2026-10-30*). Where a new read of a file is written once its comments name
 * it by id; {@link streamMarkerOf} reads it beside the address key.
 *
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-files-unread-state-is-keyed-file-and-its-id.md
 */
export function fileIdContext(id: string | null | undefined): string | undefined {
  return id && isFileId(id) ? `${FILE_ID_PREFIX}${id}` : undefined
}

const FILE_ID_PREFIX = 'file:'

/**
 * The markers a read of a file writes, for `advanceContexts`: under
 * `file:<d>` for a file of the four base types, every relay keeping them in
 * order, and under its address too, while an app that reads only the address
 * key remains (§11.6, *added 2026-11-02*); under its address alone for any
 * other file. Empty for anything that is not a file's address.
 *
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-files-unread-state-is-keyed-file-and-its-id.md
 */
export function fileReadMarkers(address: string, at: number): Record<string, number> {
  const byAddress = fileContext(address)
  if (byAddress === undefined) return {}
  const byId = fileIdContext(fileIdFormOf(address)?.id)
  return byId === undefined ? { [byAddress]: at } : { [byId]: at, [byAddress]: at }
}

/**
 * A stream's marker. For a file, the latest of its address key, its
 * `file:<d>` key (§11.1, §11.6, *added 2026-11-02*) and the address key of
 * every other form with that id (§6.15): any one is a marker, so a file whose
 * comments moved to its id, or that changed type, keeps what was read. A
 * `file:<d>` stream reads the same: its own key and every form's address key.
 * Only the kinds a file takes ({@link FILE_KINDS}) count, as stream or as
 * key. Any other stream, an address of another kind included, reads its own
 * key alone.
 *
 * `merged` is read as immutable: a new read is a new object, as
 * {@link mergeSlots} and every app's frontier give it.
 */
export function streamMarkerOf(merged: Readonly<Record<string, number>>, stream: string): number | undefined {
  const own = merged[stream]
  if (ADDRESS_RE.test(stream)) {
    const id = fileIdOf(stream)
    const byId = fileIdContext(id)
    if (byId === undefined) return own
    // Read by its id, a file's read under any form it has had counts (§6.15, ATO-4): the To-do it was before it became
    // this issue, read under the To-do's address, is the issue read. A stream of another kind reusing the id is no form.
    if (!FILE_KINDS.includes(Number(stream.slice(0, stream.indexOf(':'))))) return own
    return later(own, streamMarkerOf(merged, byId))
  }
  if (!stream.startsWith(FILE_ID_PREFIX)) return own
  return later(own, formMarkersById(merged).get(stream.slice(FILE_ID_PREFIX.length)))
}

const formIndexes = new WeakMap<object, Map<string, number>>()

/**
 * The latest marker held under any file form's address, by the file's id. Only the kinds a file takes
 * ({@link FILE_KINDS}) count, so an addressable event of another kind reusing an id never marks the file
 * read. Built once per merged map, which every caller treats as immutable (a new read is a new object),
 * so judging a list is a lookup per message, not a walk over every marker held.
 */
function formMarkersById(merged: Readonly<Record<string, number>>): Map<string, number> {
  let index = formIndexes.get(merged)
  if (index !== undefined) return index
  index = new Map()
  for (const key in merged) {
    if (!ADDRESS_RE.test(key) || !FILE_KINDS.includes(Number(key.slice(0, key.indexOf(':'))))) continue
    const id = fileIdOf(key)
    if (id !== undefined) index.set(id, later(index.get(id), merged[key]) as number)
  }
  formIndexes.set(merged, index)
  return index
}

/**
 * Until when the reactions to `P`'s messages in one conversation are seen
 * (§11.3, §11.6, ACT-7): the later of `reactions:<context>` over the stream's
 * contexts and the reactions floor. A file is named both ways — pass its
 * address and `file:<d>`; an address whose `d` is a file id reads
 * `reactions:file:<d>` as well. Nothing else reaches it: no stream, thread or
 * reply-floor marker. Unix seconds; 0 when nothing is held, which is earlier
 * than every reaction that counts.
 *
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-reaction-is-seen-once-in-its-conversation.md
 */
export function reactionsSeenOf(merged: Readonly<Record<string, number>>, streamContexts: readonly string[]): number {
  let out = merged[REACTIONS_FLOOR_CONTEXT] ?? 0
  const read = (context: string | undefined) => {
    const at = context === undefined ? undefined : merged[reactionsContext(context)]
    if (at !== undefined && at > out) out = at
  }
  for (const context of streamContexts) {
    read(context)
    if (ADDRESS_RE.test(context)) read(fileIdContext(fileIdOf(context)))
  }
  return out
}

/** `thread:<root-event-id>`, NIP-RS's own scheme. */
export function threadContext(rootEventId: string | null | undefined): string | undefined {
  if (!rootEventId) return undefined
  const value = rootEventId.toLowerCase()
  return EVENT_ID_RE.test(value) ? `thread:${value}` : undefined
}

/** `msg:<event-id>`, NIP-RS's own scheme. */
export function messageContext(eventId: string | null | undefined): string | undefined {
  if (!eventId) return undefined
  const value = eventId.toLowerCase()
  return EVENT_ID_RE.test(value) ? `msg:${value}` : undefined
}

/** Epoch ms → the unix **seconds** NIP-RS stores, clamped to its range. */
export function toContextSeconds(atMs: number): number {
  const seconds = Math.floor(atMs / 1000)
  if (!Number.isFinite(seconds) || seconds < 0) return 0
  return Math.min(seconds, MAX_TIMESTAMP)
}

/**
 * Is this a context id this code **writes and judges**: a channel uuid, a file
 * address, `file:<d>`, `thread:`/`msg:` with 64 lowercase hex, `reactions:`
 * before any of those, or one of the two floors. The reserved `folder:` is
 * refused until §11.5 specifies it.
 *
 * Only what an app writes must pass it ({@link advanceContexts}' updates).
 * What a blob already holds is carried by {@link isCarriedContextId}.
 */
export function isPublishableContextId(id: string): boolean {
  if (id === REPLY_FLOOR_CONTEXT || id === REACTIONS_FLOOR_CONTEXT) return true
  if (id.length === 0 || utf8(id) > MAX_CONTEXT_ID_BYTES) return false
  if (isHighlightsStartKey(id)) return true
  if (!isReactionsKey(id)) return isConversationContextId(id)
  // A reaction on a reply or a message counts in its root's stream, so there is no `reactions:thread:` or `reactions:msg:` (§11.1).
  const rest = id.slice(REACTIONS_PREFIX.length)
  return !rest.startsWith('thread:') && !rest.startsWith('msg:') && isConversationContextId(rest)
}

/** A context of one conversation's own marker (§11.1): not a floor, not a `reactions:` key. */
function isConversationContextId(id: string): boolean {
  if (id.startsWith('thread:')) return EVENT_ID_RE.test(id.slice('thread:'.length))
  if (id.startsWith('msg:')) return EVENT_ID_RE.test(id.slice('msg:'.length))
  // A key beginning `file:` whose remainder is not a lowercase UUID is not a file context (§11.1).
  if (id.startsWith(FILE_ID_PREFIX)) return isFileId(id.slice(FILE_ID_PREFIX.length))
  return UUID_RE.test(id) || ADDRESS_RE.test(id)
}

/**
 * Is this a key a blob **carries**, known or not (§11.1, ACT-7): any non-empty
 * string of at most {@link MAX_CONTEXT_ID_BYTES} bytes. A key this code does not
 * know — another app's, a later version's — is kept verbatim through
 * {@link parseReadStateBlob}, {@link mergeSlots}, {@link advanceContexts} and
 * {@link publishReadState}, and never judged: dropping it would erase what a
 * newer app wrote every time an older one republished its slot. Judging is
 * {@link isPublishableContextId}'s.
 */
export function isCarriedContextId(id: string): boolean {
  return typeof id === 'string' && id.length > 0 && id !== '__proto__' && utf8(id) <= MAX_CONTEXT_ID_BYTES
}

/** A blob's carried entries: every {@link isCarriedContextId} key with a valid timestamp. */
function carried(contexts: Readonly<Record<string, unknown>>): Record<string, number> {
  const out = contextMap()
  for (const [key, value] of Object.entries(contexts)) if (isCarriedContextId(key) && isTimestamp(value)) out[key] = value
  return out
}

/**
 * An empty context map. A carried key may be named like a member of `Object.prototype` (`constructor`, `toString`,
 * `valueOf`): it is an own property here, so every lookup of a key read from a blob checks {@link has}, never
 * `map[key] === undefined`. A non-enumerable `Symbol.toPrimitive` keeps the map printable (`String(map)`) when an own
 * `toString` or `valueOf` key shadows the prototype's; it is not a key, so nothing serialises or compares it.
 */
function contextMap(): Record<string, number> {
  return Object.defineProperty({}, Symbol.toPrimitive, { value: () => '[object Object]', enumerable: false })
}

/** Whether the map holds `key` itself, not by its prototype. */
const has = (map: Readonly<Record<string, number>>, key: string): boolean => Object.prototype.hasOwnProperty.call(map, key)

const isTimestamp = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= MAX_TIMESTAMP

// ── Slot identity ───────────────────────────────────────────────────────────

/** This installation's slot. */
export interface SlotIdentity {
  /** 32 lowercase hex; the `d` tag is `read-state:<slotId>`. */
  slotId: string
  /** A stable name for this installation, 1–64 characters. */
  clientId: string
}

/** The storage a slot lives in — `localStorage` in a browser. It may throw. */
export interface SlotStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
}

/** `n` cryptographically random bytes — `(n) => crypto.getRandomValues(new Uint8Array(n))`. */
export type RandomBytes = (n: number) => Uint8Array

const hexOf = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')

/** Where a slot lives and how a new one is minted. */
export interface SlotSource {
  storage: SlotStorage | undefined
  /** The app's own key (`estiva-peek:read-state-slot`, `ship.readstate.slot`), so it keeps the slot it has. */
  storageKey: string
  /** Names the app in a new `client_id`: `peek` → `peek-1a2b3c4d`. */
  clientPrefix: string
  random: RandomBytes
}

/**
 * This installation's slot, minted once and reused.
 *
 * Storage must survive a restart — a slot minted per session piles up past the
 * reference client's eight. A storage that throws degrades to an ephemeral
 * slot rather than failing the app.
 */
export function loadSlotIdentity(source: SlotSource): SlotIdentity {
  const { storage, storageKey, clientPrefix, random } = source
  // ASCII and short, so the `client_id` is under the byte limit the reload checks — a longer one would mint a new slot every load.
  if (!/^[a-z0-9-]{1,55}$/.test(clientPrefix)) throw new Error(`client prefix must be 1–55 of [a-z0-9-], got ${JSON.stringify(clientPrefix)}`)
  const fresh = (): SlotIdentity => ({ slotId: hexOf(random(16)), clientId: `${clientPrefix}-${hexOf(random(4))}` })
  if (!storage) return fresh()
  try {
    const raw = storage.getItem(storageKey)
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SlotIdentity>
      if (
        typeof parsed.slotId === 'string' &&
        SLOT_ID_RE.test(parsed.slotId) &&
        typeof parsed.clientId === 'string' &&
        parsed.clientId.length >= 1 &&
        utf8(parsed.clientId) <= MAX_CLIENT_ID_BYTES
      ) {
        return { slotId: parsed.slotId, clientId: parsed.clientId }
      }
    }
  } catch {
    // Unreadable: mint below.
  }
  const identity = fresh()
  try {
    storage.setItem(storageKey, JSON.stringify(identity))
  } catch {
    // Ephemeral slot.
  }
  return identity
}

/**
 * A new slot id with the same `client_id`, persisted. For one case: our
 * coordinate carries another installation's `client_id`, and writing to it
 * would overwrite theirs on every write.
 */
export function rotateSlotId(identity: SlotIdentity, source: Omit<SlotSource, 'clientPrefix'>): SlotIdentity {
  const { storage, storageKey, random } = source
  const rotated: SlotIdentity = { slotId: hexOf(random(16)), clientId: identity.clientId }
  try {
    storage?.setItem(storageKey, JSON.stringify(rotated))
  } catch {
    // Ephemeral.
  }
  return rotated
}

/** `read-state:<slot-id>`. */
export function readStateDTag(slotId: string): string {
  if (!SLOT_ID_RE.test(slotId)) throw new Error(`slot id must be 32 lowercase hex, got ${JSON.stringify(slotId)}`)
  return `${READ_STATE_D_PREFIX}${slotId}`
}

// ── The blob ────────────────────────────────────────────────────────────────

/** A decrypted NIP-RS blob. */
export interface ReadStateBlob {
  v: 1
  client_id: string
  /** Context id → unix seconds. */
  contexts: Record<string, number>
}

/**
 * Parse a decrypted blob, dropping entries it cannot trust and keeping the
 * rest. Undefined only when it is not a v1 blob at all — which the caller must
 * keep apart from an empty one, so as not to republish over it.
 */
export function parseReadStateBlob(plaintext: string | undefined): ReadStateBlob | undefined {
  if (!plaintext) return undefined
  let raw: unknown
  try {
    raw = JSON.parse(plaintext)
  } catch {
    return undefined
  }
  if (typeof raw !== 'object' || raw === null) return undefined
  const blob = raw as Partial<ReadStateBlob>
  if (blob.v !== 1) return undefined
  const clientId =
    typeof blob.client_id === 'string' && blob.client_id.length >= 1 && utf8(blob.client_id) <= MAX_CLIENT_ID_BYTES ? blob.client_id : ''
  const source = typeof blob.contexts === 'object' && blob.contexts !== null ? blob.contexts : {}
  // Every well-formed key is kept, known or not (§11.1): an unknown one is carried, never judged.
  return { v: 1, client_id: clientId, contexts: carried(source as Record<string, unknown>) }
}

/** Serialize for encryption, keys sorted, so an unchanged set is an unchanged string. */
export function serializeReadStateBlob(blob: ReadStateBlob): string {
  const contexts = contextMap()
  for (const key of Object.keys(blob.contexts).sort()) contexts[key] = blob.contexts[key]
  return JSON.stringify({ v: blob.v, client_id: blob.client_id, contexts })
}

/** A context map trimmed to the byte ceiling, and what that cost. */
export interface CappedContexts {
  contexts: Record<string, number>
  /** `JSON.stringify(contexts)` in bytes of UTF-8, braces included. */
  bytes: number
  /** What was dropped, newest first. Empty is the normal case. */
  evicted: string[]
}

const byNewestThenKey = (contexts: Readonly<Record<string, number>>) => (a: string, b: string) =>
  contexts[b] - contexts[a] || (a < b ? -1 : a > b ? 1 : 0)

/**
 * Trim a context map to the byte budget, newest marker first, ties by key.
 * Dropping the oldest marker costs one conversation looking unread; a blob
 * over the ceiling is refused whole and costs all of them. Deterministic and
 * idempotent, so a merge does not undo an eviction.
 */
export function capContextsToBytes(contexts: Readonly<Record<string, number>>, budget: number = MAX_CONTEXTS_BYTES): CappedContexts {
  const cost = (key: string, value: number) => utf8(JSON.stringify(key)) + 1 + String(value).length
  const keys = Object.keys(contexts).sort(byNewestThenKey(contexts))
  const kept = contextMap()
  let bytes = 2
  for (let i = 0; i < keys.length; i++) {
    const key = keys[i]
    const next = bytes + cost(key, contexts[key]) + (i === 0 ? 0 : 1)
    if (next > budget) return { contexts: kept, bytes, evicted: keys.slice(i) }
    kept[key] = contexts[key]
    bytes = next
  }
  return { contexts: kept, bytes, evicted: [] }
}

const isThreadKey = (key: string) => key.startsWith('thread:') && isPublishableContextId(key)

/**
 * The two floors (§11.6), and the keys each pays for when a cap drops them: the
 * reply floor for a `thread:` marker, the reactions floor for a `reactions:`
 * key. A key nobody knows pays for nothing: it is never judged, so dropping it
 * costs nothing that a floor would have to hold.
 */
export const FLOORS: readonly { context: string; pays: (key: string) => boolean }[] = [
  { context: REPLY_FLOOR_CONTEXT, pays: isThreadKey },
  { context: REACTIONS_FLOOR_CONTEXT, pays: (key) => isReactionsKey(key) && isPublishableContextId(key) },
]

const isFloor = (key: string) => key === REPLY_FLOOR_CONTEXT || key === REACTIONS_FLOOR_CONTEXT

/** A context map split into its floors and everything else. */
export function splitFloors(contexts: Readonly<Record<string, number>>): { floors: Record<string, number>; markers: Record<string, number> } {
  const floors = contextMap()
  const markers = contextMap()
  for (const [key, value] of Object.entries(contexts)) (isFloor(key) ? floors : markers)[key] = value
  return { floors, markers }
}

/**
 * {@link capContextsToBytes} for a read-state blob (§11.6): a floor is never
 * evicted, and dropping a `thread:` marker first raises the reply floor to its
 * value, dropping a `reactions:` key the reactions floor. Under the thread rule
 * a `thread:` marker is never made redundant by its stream, and a `reactions:`
 * key has no parent at all, so without the floors every eviction would light
 * what the person already read or saw. Deterministic and idempotent, like the
 * cap it wraps.
 */
export function capReadStateContexts(contexts: Readonly<Record<string, number>>, budget: number = MAX_CONTEXTS_BYTES): CappedContexts {
  const { floors: held, markers: rest } = splitFloors(contexts)
  // A floor's slot is set aside first, at the widest value it can hold, so raising it never overflows. Only the floors
  // held or needed are reserved, so a blob with no thread or reactions key evicted is capped as before.
  const needed = new Set(Object.keys(held))
  for (;;) {
    const reserve = [...needed].reduce((sum, floor) => sum + utf8(JSON.stringify(floor)) + 1 + String(MAX_TIMESTAMP).length + 1, 0)
    const capped = capContextsToBytes(rest, budget - reserve)
    const more = FLOORS.filter((f) => !needed.has(f.context) && capped.evicted.some(f.pays))
    if (more.length > 0) {
      for (const f of more) needed.add(f.context)
      continue
    }
    if (needed.size === 0) return capped
    const kept = Object.assign(contextMap(), capped.contexts)
    for (const f of FLOORS) {
      if (!needed.has(f.context)) continue
      kept[f.context] = capped.evicted.reduce((max, key) => (f.pays(key) && rest[key] > max ? rest[key] : max), held[f.context] ?? 0)
    }
    return { contexts: kept, bytes: utf8(JSON.stringify(kept)), evicted: capped.evicted }
  }
}

/**
 * Apply markers, taking the later of each (§11.4: never lower one), then cap.
 * Unpublishable ids and out-of-range timestamps among the updates are dropped,
 * and so is a floor: only the cap raises one (§11.6), so a stray value cannot
 * mark every reply read or every reaction seen. What `current` holds is
 * carried, a key this code does not know and the floors included (§11.1).
 */
export function advanceContexts(current: Readonly<Record<string, number>>, updates: Readonly<Record<string, number>>): CappedContexts {
  const next: Record<string, number> = carried(current)
  for (const [id, seconds] of Object.entries(updates)) {
    if (isFloor(id) || !isPublishableContextId(id) || !isTimestamp(seconds)) continue
    if (!has(next, id) || seconds > next[id]) next[id] = seconds
  }
  return capReadStateContexts(next)
}

// ── The event ───────────────────────────────────────────────────────────────

/**
 * The unsigned `kind:30078` for one slot: exactly one `d`, exactly one
 * `["t","read-state"]` (§11.6 — an event that misses the shape is stored as an
 * ordinary one and merged by nobody), and no `h`.
 */
export function buildReadStateEvent(pubkey: string, nowMs: number, slotId: string, ciphertext: string): UnsignedEvent {
  return {
    pubkey,
    created_at: Math.floor(nowMs / 1000),
    kind: KIND_APP_DATA,
    tags: [
      ['d', readStateDTag(slotId)],
      ['t', READ_STATE_TAG],
    ],
    content: ciphertext,
  }
}

/**
 * Every slot **this person** owns within the horizon. One pubkey and no list
 * variant: NIP-RS is not a read-receipt protocol.
 */
export function allSlotsFilter(pubkey: string, nowMs: number, horizonDays: number = READ_STATE_HORIZON_DAYS): Record<string, unknown> {
  const since = toContextSeconds(nowMs) - Math.round(horizonDays * 86_400)
  return { kinds: [KIND_APP_DATA], authors: [pubkey], '#t': [READ_STATE_TAG], since: Math.max(0, since) }
}

// ── Merge — §11.3, §11.4 ────────────────────────────────────────────────────

/** One slot as read from the relay. */
export interface SlotBlob {
  dTag: string
  eventId: string
  createdAt: number
  blob: ReadStateBlob
}

/** Every slot merged by the max rule, capped at {@link MAX_CONTEXTS} newest first, ties by key. */
export function mergeSlots(slots: readonly (Pick<SlotBlob, 'blob'> & { createdAt?: number })[]): Record<string, number> {
  const merged = contextMap()
  for (const { blob, createdAt } of slots) {
    // Every well-formed key, known or not, is carried (§11.1); only the known ones are ever judged.
    for (const [id, value] of Object.entries(carried(blob.contexts))) {
      // A floor is the value of a marker the cap dropped, so never later than the blob that holds it (§11.6).
      const seconds = isFloor(id) && createdAt !== undefined ? Math.min(value, createdAt) : value
      if (!has(merged, id) || seconds > merged[id]) merged[id] = seconds
    }
  }
  const { floors, markers: rest } = splitFloors(merged)
  const keys = Object.keys(rest)
  if (keys.length + Object.keys(floors).length <= MAX_CONTEXTS) return merged
  // Over the count cap, as over the byte cap: the floors stay, each paying for the keys it covers that are dropped.
  const sorted = keys.sort(byNewestThenKey(rest))
  // Room is kept for each floor held or needed, so the merged view is at most MAX_CONTEXTS keys, floors included.
  const needed = new Set(Object.keys(floors))
  let room = MAX_CONTEXTS - needed.size
  for (const f of FLOORS) {
    if (needed.has(f.context) || !sorted.slice(room - 1).some(f.pays)) continue
    needed.add(f.context)
    room -= 1
  }
  const kept = contextMap()
  for (const id of sorted.slice(0, room)) kept[id] = rest[id]
  const dropped = sorted.slice(room)
  for (const f of FLOORS) {
    if (!needed.has(f.context)) continue
    kept[f.context] = dropped.reduce((max, key) => (f.pays(key) && rest[key] > max ? rest[key] : max), floors[f.context] ?? 0)
  }
  return kept
}

/** Which slots are this installation's. */
export interface OwnSlotVerdict {
  /** Our newest slot by `client_id`. */
  mine: SlotBlob | undefined
  /** Older slots under our `client_id` — left by a rotation. */
  staleDuplicates: SlotBlob[]
  /** Our coordinate holds another installation's `client_id`: rotate before writing. */
  coordinateConflicted: boolean
}

export function classifyOwnSlots(slots: readonly SlotBlob[], identity: SlotIdentity): OwnSlotVerdict {
  const ownDTag = readStateDTag(identity.slotId)
  const [mine, ...staleDuplicates] = slots.filter((s) => s.blob.client_id === identity.clientId).sort((a, b) => b.createdAt - a.createdAt)
  const atOwn = slots.find((s) => s.dTag === ownDTag)
  return { mine, staleDuplicates, coordinateConflicted: atOwn !== undefined && atOwn.blob.client_id !== identity.clientId }
}

/**
 * The effective marker (§11.3). For a reply, `context` is `thread:<root>` and
 * `stream` the file address or channel uuid; the channel never reaches into a
 * file's stream — pass the file's address, not the channel, for a file's
 * thread.
 *
 * A thread is read by its own marker, by the reply floor, and by its stream
 * only up to {@link THREAD_RULE_FROM}: reading a stream reads its top-level
 * messages, and a reply after the cut-over waits for its thread to be opened
 * (CON-34). This is where Estiva parts from NIP-RS's frontier rule, which
 * lets the stream reach every reply. Any other context is the later of its
 * own marker and its stream's, as NIP-RS has it — so a reply's `msg:` is not
 * judged here: §11.3 makes it `max(msg, effective(thread))`, never the stream.
 *
 * `from` is the cut-over; anything but the default is for a test.
 */
export function effectiveReadAt(
  merged: Readonly<Record<string, number>>,
  context: string,
  stream?: string,
  from: number = THREAD_RULE_FROM,
): number | undefined {
  const own = merged[context]
  // A `reactions:` key has no parent (§11.3): no stream's marker reaches it, only the reactions floor.
  if (isReactionsKey(context)) return later(own, merged[REACTIONS_FLOOR_CONTEXT])
  const parent = stream === undefined ? undefined : streamMarkerOf(merged, stream)
  if (isThreadKey(context)) return threadReadAt({ thread: own, stream: parent, floor: merged[REPLY_FLOOR_CONTEXT] }, from)
  return later(own, parent)
}

/**
 * {@link effectiveReadAt} for a thread, from the three markers it is judged by
 * — for an app that holds markers one at a time rather than the merged map.
 * Unix seconds; absent is `undefined`.
 *
 * The floor alone is not a frontier: with neither a thread nor a stream marker
 * this is `undefined`, so the caller's rule for an absent marker still decides
 * (§11.6, §11.8), and {@link belowReplyFloor} adds what the floor reads. Taking
 * the floor as the marker there would light a reply the absent rule leaves
 * quiet.
 */
export function threadReadAt(
  markers: { thread: number | undefined; stream: number | undefined; floor: number | undefined },
  from: number = THREAD_RULE_FROM,
): number | undefined {
  const stream = markers.stream === undefined ? undefined : Math.min(markers.stream, from)
  const frontier = later(markers.thread, stream)
  return frontier === undefined ? undefined : later(frontier, markers.floor)
}

/** Whether the reply floor reads a reply created at `createdAt` (§11.6). A root is never read by it. */
export function belowReplyFloor(createdAt: number, floor: number | undefined): boolean {
  return floor !== undefined && createdAt <= floor
}

function later(a: number | undefined, b: number | undefined): number | undefined {
  if (a === undefined) return b
  if (b === undefined) return a
  return Math.max(a, b)
}

// ── The relay — injected ────────────────────────────────────────────────────

/** NIP-44 to self. Estiva apps hold no key, so this is a round trip to the identity service. */
export interface Nip44 {
  encrypt(plaintext: string): Promise<string>
  /**
   * `undefined` when it will never decrypt — a blob under a rotated key. A
   * throw when it was refused this time — a `429` from `/nip44/decrypt`, a
   * network failure — and asking again later may succeed.
   */
  decrypt(ciphertext: string): Promise<string | undefined>
}

/**
 * What {@link fetchReadState} remembers between calls, so a refresh decrypts
 * only the slots that changed. Caller-owned: one per tab, kept across
 * refreshes. It resets itself when the pubkey changes.
 *
 * Without it every refresh decrypts every slot, and `/nip44/decrypt` allows
 * 120 a minute per person per app: a person with 141 slots got 429 on most of
 * them, and each refused slot dropped out of the merge (Peek 23130326).
 */
export interface SlotCache {
  pubkey?: string
  /** d tag → the newest content that decrypted there, and the blob it held. */
  slots: Map<string, { content: string; slot: SlotBlob }>
  /** Contents that will never decrypt (`undefined`, or not a blob): not asked again. */
  undecryptable: Set<string>
  /** The call in progress. Calls sharing a cache run one after another, so two refreshes never decrypt the same change twice. */
  running?: Promise<unknown>
}

export function createSlotCache(): SlotCache {
  return { slots: new Map(), undecryptable: new Set() }
}

/** Read state as far as the relay can tell. */
export interface FetchedReadState {
  /** False when the relay could not be asked — not the same as "no slots". */
  reachable: boolean
  merged: Record<string, number>
  /**
   * False when a slot the relay holds is missing from `merged`: its decrypt
   * was refused and there is no earlier copy of it to stand in. Whatever was
   * read through that installation then looks unread, and becomes read again
   * at the next merge that decrypts it — so an app must not judge unread on
   * an incomplete merge, only keep what it had and read again soon (PEE-68).
   * A slot that will never decrypt (a rotated key) does not make a merge
   * incomplete: asking again changes nothing.
   */
  complete: boolean
  slots: SlotBlob[]
  /** This installation's own blob, when the relay holds one at our coordinate and it decrypted. */
  own?: ReadStateBlob
  /**
   * Our coordinate exists and would not decrypt — typically a `429` from
   * `/nip44/decrypt`. Publishing now would replace it with only this session's
   * markers, so an app must not.
   */
  ownUndecryptable: boolean
  /** Our coordinate holds another installation's blob: {@link rotateSlotId} before writing. */
  coordinateConflicted: boolean
}

/**
 * Fetch every slot within the horizon, decrypt what decrypts, merge.
 *
 * With a {@link SlotCache}, a slot whose content has not changed is not
 * decrypted again, and a slot whose decrypt is refused keeps the markers it
 * last decrypted to — the merge is grow-only, so an older blob of a slot is
 * never wrong, only behind. After the first refusal the rest of the round
 * asks nothing more: a burst that drew one 429 draws more, and every refused
 * decrypt spends quota the next publish's encrypt needs.
 */
export async function fetchReadState(
  query: QueryFn,
  pubkey: string,
  nip44: Pick<Nip44, 'decrypt'>,
  identity: SlotIdentity,
  nowMs: number,
  horizonDays: number = READ_STATE_HORIZON_DAYS,
  cache?: SlotCache,
): Promise<FetchedReadState> {
  if (!cache) return fetchReadStateOnce(query, pubkey, nip44, identity, nowMs, horizonDays)
  // One at a time per cache: an overlapping call would miss on the same
  // changed slot and decrypt it again, and prune from an older query.
  const run = (cache.running ?? Promise.resolve()).then(() => fetchReadStateOnce(query, pubkey, nip44, identity, nowMs, horizonDays, cache))
  cache.running = run.catch(() => undefined)
  return run
}

async function fetchReadStateOnce(
  query: QueryFn,
  pubkey: string,
  nip44: Pick<Nip44, 'decrypt'>,
  identity: SlotIdentity,
  nowMs: number,
  horizonDays: number,
  cache?: SlotCache,
): Promise<FetchedReadState> {
  let events: SignedEvent[]
  try {
    events = await query([allSlotsFilter(pubkey, nowMs, horizonDays)])
  } catch {
    return { reachable: false, merged: {}, complete: false, slots: [], ownUndecryptable: false, coordinateConflicted: false }
  }
  if (cache && cache.pubkey !== pubkey) {
    cache.pubkey = pubkey
    cache.slots.clear()
    cache.undecryptable.clear()
  }
  const ownDTag = readStateDTag(identity.slotId)
  const candidates: { event: SignedEvent; dTag: string }[] = []
  for (const event of events) {
    if (event.pubkey !== pubkey || event.kind !== KIND_APP_DATA) continue
    const dTag = event.tags.find((t) => t[0] === 'd')?.[1]
    if (dTag?.startsWith(READ_STATE_D_PREFIX)) candidates.push({ event, dTag })
  }
  // Our own slot first: it is the one whose refusal blocks publishing.
  candidates.sort((a, b) => Number(b.dTag === ownDTag) - Number(a.dTag === ownDTag))
  const slots: SlotBlob[] = []
  let ownUndecryptable = false
  let refused = false
  let complete = true
  for (const { event, dTag } of candidates) {
    const cached = cache?.slots.get(dTag)
    if (cached?.content === event.content) {
      slots.push(cached.slot)
      continue
    }
    if (cache?.undecryptable.has(event.content)) {
      if (dTag === ownDTag) ownUndecryptable = true
      continue
    }
    let plaintext: string | undefined
    if (!refused) {
      // One at a time on purpose: `/nip44/decrypt` answers 429 to a burst.
      try {
        plaintext = await nip44.decrypt(event.content)
      } catch {
        refused = true
      }
    }
    if (refused) {
      // Refused this time, not unreadable: the last blob we decrypted here
      // still counts. Our own coordinate stays unpublishable — what is there
      // now may hold markers that blob does not.
      if (dTag === ownDTag) ownUndecryptable = true
      if (cached) slots.push(cached.slot)
      else complete = false
      continue
    }
    const blob = parseReadStateBlob(plaintext)
    if (!blob) {
      // A slot that will not decrypt belongs to a rotated key: skipped.
      cache?.undecryptable.add(event.content)
      if (dTag === ownDTag) ownUndecryptable = true
      continue
    }
    const slot = { dTag, eventId: event.id, createdAt: event.created_at, blob }
    cache?.slots.set(dTag, { content: event.content, slot })
    slots.push(slot)
  }
  if (cache) {
    // Forget what the relay no longer holds, so the cache is bounded by the slots.
    const live = new Set(candidates.map((c) => c.dTag))
    const contents = new Set(candidates.map((c) => c.event.content))
    for (const dTag of cache.slots.keys()) if (!live.has(dTag)) cache.slots.delete(dTag)
    for (const content of cache.undecryptable) if (!contents.has(content)) cache.undecryptable.delete(content)
  }
  const atOwn = slots.find((s) => s.dTag === ownDTag)
  const coordinateConflicted = atOwn !== undefined && atOwn.blob.client_id !== identity.clientId
  return {
    reachable: true,
    merged: mergeSlots(slots),
    complete,
    slots,
    own: atOwn && !coordinateConflicted && !ownUndecryptable ? atOwn.blob : undefined,
    ownUndecryptable,
    coordinateConflicted,
  }
}

/** Encrypt, sign and publish this slot's whole blob. The caller has already capped `contexts`. */
export async function publishReadState(
  deps: {
    sign: (event: UnsignedEvent) => Promise<SignedEvent>
    publish: (event: SignedEvent) => Promise<{ ok: boolean; reason?: string }>
    nip44: Pick<Nip44, 'encrypt'>
  },
  pubkey: string,
  identity: SlotIdentity,
  contexts: Readonly<Record<string, number>>,
  nowMs: number,
  slot?: Readonly<Record<string, number>>,
): Promise<{ ok: boolean; reason?: string }> {
  // Filtered here as well: the blob is grow-only, and a map built outside `advanceContexts` must not put an id into
  // it, so the caller's markers go in as updates, through the gate. The floors go in as `current`, since
  // `advanceContexts` refuses one among the updates. What `slot` — this slot as read back — already holds is carried
  // verbatim, a key this code does not know included: another app or a later version wrote it, and republishing the
  // slot must not erase it (§11.1). A key that is in neither is never written.
  const { floors, markers } = splitFloors(contexts)
  const held = carried(slot ?? {})
  for (const [floor, at] of Object.entries(carried(floors))) held[floor] = has(held, floor) ? Math.max(at, held[floor]) : at
  const plaintext = serializeReadStateBlob({ v: 1, client_id: identity.clientId, contexts: advanceContexts(held, markers).contexts })
  if (utf8(plaintext) > MAX_BLOB_BYTES) return { ok: false, reason: `read state is ${utf8(plaintext)} bytes, over ${MAX_BLOB_BYTES}` }
  const ciphertext = await deps.nip44.encrypt(plaintext)
  const signed = await deps.sign(buildReadStateEvent(pubkey, nowMs, identity.slotId, ciphertext))
  const result = await deps.publish(signed)
  return { ok: result.ok, reason: result.reason }
}
