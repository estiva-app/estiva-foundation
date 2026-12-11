/**
 * Membership — SPEC §11.8: whose unread a file's conversation is.
 *
 * A person is told about a file's conversation when they are a **member** of
 * the file, and every app computes that the same way, from public events: the
 * file's root, the messages in its stream (§11.1) and its `kind:1851`
 * changes. A Folder's members are its channel roster, which is the relay's
 * and not folded here.
 *
 * | join | the event |
 * | --- | --- |
 * | created it | the root, ordered before every other event for the file |
 * | its author works for `P` | the root, by an agent whose profile names `P` as its owner (§6.5); ordered as the creation, and only the creation: nothing the agent writes later brings back an owner who left |
 * | took part | a message in the stream, by `P` |
 * | was mentioned | a message in the stream whose content names `P` (`nostr:npub…`) |
 * | was placed | a `kind:1851` on the file, not a membership field (`member:` or `follow:`), not `deleted`, not a list's entry or answer (`lists:`, `status:`) and not told (`["t","told"]`), with a non-empty `value`, carrying `["p", P]` |
 * | was added, or joined | a `kind:1851` setting `member:<P>` to `true`, by anyone |
 * | through their agent | any row above naming, or signed by, an agent whose profile names `P` as its owner (§6.5): the agent is never a member, its person is. Its own messages (and an old Add it signed itself) put `P` in only as `P`'s first step: never back after `P`'s leave, never moving *since*. Nothing through an agent before {@link AGENT_ACTS_COUNT_FROM} turns unread. An agent's own leave is about nobody |
 *
 * A **leave** is a `member:<P>` = `false` signed by `P`; one signed by anybody
 * else is ignored. Joins and leaves order as §6.3 orders changes, `P` is a
 * member when the last is a join, and a member **since** the earliest join
 * after the last leave.
 *
 * *Placed* is the `p` alone, so membership and the `#p` discovery query are
 * the same set. A placement written without one does not count (on production,
 * most assignee changes before 2026-10-01).
 *
 * Muting is private and separate (§11.8 *Muting is private*): see
 * {@link parseMutedBlob}.
 */
import { changeTypeTags, fileIdOf, type SignedEvent, type UnsignedEvent } from '@estiva-app/protocol'
import { FILE_ADDRESS as ADDRESS, FOLDER_ID, KIND_APP_DATA, KIND_CHANGE, KIND_COMMENT, KIND_MESSAGE } from './kinds.js'
import { byOrder } from './order.js'
import type { StandsFor } from './people.js'
import { AGENT_ACTS_COUNT_FROM, AGENT_REACHES_FOR_SECONDS, anchorsOf, isAbout, isCommentOn, peopleNamedInBody } from './strength.js'
import { groupThreads } from './threads.js'

export { KIND_CHANGE }

/** The field prefix of a membership change: `member:<pubkey>`. */
export const MEMBER_FIELD_PREFIX = 'member:'

/** The field prefix of a level on a place: `follow:<pubkey>` (§11.8 *Places and following*). */
export const FOLLOW_FIELD_PREFIX = 'follow:'

/**
 * Whether a field is a membership field, `member:<P>` or `follow:<P>` (§11.8).
 * Its `p` places nobody: a level is not a placement, and read as one it would
 * make whoever chose Important a member of every conversation on the place.
 */
export function isMembershipField(field: string | undefined): boolean {
  return !!field && (field.startsWith(MEMBER_FIELD_PREFIX) || field.startsWith(FOLLOW_FIELD_PREFIX))
}

/**
 * Whether a field is a list's entry or answer, `lists:<d>` or `status:<d>` (§6.14). Its `p` tells whoever marked the
 * signal it lists and places nobody (§11.8): read as a placement, it would make that person a member of the project or
 * topic that listed their signal.
 */
export function isListField(field: string | undefined): boolean {
  return !!field && (field.startsWith('lists:') || field.startsWith('status:'))
}

/** Whether a change carries the searchable word `["t", "told"]`: its `p` tells, and places nobody (§6.14, §11.8). */
const isTold = (change: Event) => change.tags.some((t) => t[0] === 't' && t[1] === 'told')

const PUBKEY = /^[0-9a-f]{64}$/

type Event = Pick<SignedEvent, 'id' | 'pubkey' | 'kind' | 'created_at' | 'tags' | 'content'>

/** A relay filter, as `QueryFn` takes one. */
type Filter = Record<string, unknown>

const tag = (event: Pick<SignedEvent, 'tags'>, name: string): string | undefined => event.tags.find((t) => t[0] === name)?.[1]

/** The membership field for a person: `member:<pubkey>`. */
export function memberField(pubkey: string): string {
  if (!PUBKEY.test(pubkey)) throw new Error(`not a lowercase hex pubkey: ${JSON.stringify(pubkey)}`)
  return `${MEMBER_FIELD_PREFIX}${pubkey}`
}

/** The person a `member:<pubkey>` field names, or undefined when it is not one. */
export function memberOfField(field: string | undefined): string | undefined {
  if (!field?.startsWith(MEMBER_FIELD_PREFIX)) return undefined
  const pubkey = field.slice(MEMBER_FIELD_PREFIX.length)
  return PUBKEY.test(pubkey) ? pubkey : undefined
}

/**
 * Does the message's content mention the person — a `nostr:npub…` in its body.
 * A `p` tag alone is not a mention for membership: the comment builders tag
 * the file's author and the parent's on every comment (§6.4), so a `p` would
 * re-join an author who left.
 */
export function mentions(event: Pick<SignedEvent, 'content'>, pubkey: string): boolean {
  return peopleNamedInBody(event.content).has(pubkey)
}

/** The address of an addressable event, `<kind>:<pubkey>:<d>`. */
function addressOf(event: Pick<SignedEvent, 'kind' | 'pubkey' | 'tags'>): string | undefined {
  if (event.kind < 30000 || event.kind > 39999) return undefined
  return `${event.kind}:${event.pubkey}:${tag(event, 'd') ?? ''}`
}

/**
 * The messages in a file's stream (§11.1): every root that is a comment on it,
 * and every reply in those threads. A `kind:1111` reply whose root the read
 * does not hold still counts when its `A` is the file — a reply copies its
 * thread's object. A `kind:9` never roots a file's stream (§6.4, CON-20).
 */
export function streamOf<E extends Event>(file: string, events: readonly E[]): E[] {
  const conversation = events.filter((e) => e.kind === KIND_COMMENT || e.kind === KIND_MESSAGE)
  const { roots, replies, missingRoots } = groupThreads(conversation)
  const missing = new Set(missingRoots)
  const out: E[] = []
  for (const root of roots) {
    if (!isCommentOn(root, file)) continue
    out.push(root, ...(replies[root.id] ?? []))
  }
  for (const id of missing) {
    for (const reply of replies[id] ?? []) if (reply.kind === KIND_COMMENT && isAbout(reply, file)) out.push(reply)
  }
  return out.sort(byOrder)
}

/** Whether a person is a member of a file, and since which second. */
export interface Membership {
  member: boolean
  /** Unix seconds: the `created_at` of the first join after the last leave. Undefined when not a member. */
  since?: number
  /**
   * Unix seconds after which a message no longer reaches the member by membership: set only when their one
   * part in the file is their agent's taking part, {@link AGENT_REACHES_FOR_SECONDS} after its last message
   * there. A name of them still reaches them; their own act clears it.
   */
  until?: number
}

const NOT_A_MEMBER: Membership = { member: false }

/**
 * `creation` is the root: it orders before everything else for the file, whichever version the reader holds.
 * `weak` is a join by the person's agent taking part: it never brings back a person who left, and never moves
 * *since*. `viaAgent` is a join that came through an agent's key (anything but the creation): nothing before
 * {@link AGENT_ACTS_COUNT_FROM} turns unread by it.
 */
type Step = { event: Event; join: boolean; creation?: boolean; weak?: boolean; viaAgent?: boolean }

/**
 * Every join and leave in a file's events, per person. `events` may hold
 * anything; only the file's root versions, its stream and its `kind:1851`
 * changes are read. Every key is read through `standsFor` first (§11.8): an
 * agent's key stands for the person its profile names, so the agent is never
 * a member and what it does counts for its person.
 */
function stepsOf(file: string, events: readonly Event[], standsFor?: StandsFor): Map<string, Step[]> {
  const steps = new Map<string, Step[]>()
  const personOf = (key: string): string | null => {
    const stands = standsFor?.(key)
    return stands === undefined ? key : stands
  }
  /** One step for whoever `key` stands for; `key` an agent's makes it a step through the agent. */
  const add = (key: string, event: Event, join: boolean, how: { creation?: boolean; weak?: boolean } = {}) => {
    const person = personOf(key)
    if (!person || !PUBKEY.test(person)) return
    const viaAgent = person !== key && !how.creation
    const list = steps.get(person) ?? []
    list.push({ event, join, creation: how.creation, weak: how.weak && person !== key, viaAgent })
    steps.set(person, list)
  }

  // A relay keeps only the latest version of an addressable event, so the root
  // the reader holds is usually the last edit. Its join is ordered first, so
  // an edit after a leave does not make the author a member again. An agent's
  // root is its person's creation (THEJ-2).
  const versions = events.filter((e) => addressOf(e) === file).sort(byOrder)
  if (versions[0]) add(versions[0].pubkey, versions[0], true, { creation: true })

  // A message by a person's agent puts its person in, but never back: only their own act undoes their own leave.
  // why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/an-agents-owner-is-a-member-of-the-files-their-agent-writes.md
  for (const message of streamOf(file, events)) {
    add(message.pubkey, message, true, { weak: true })
    // A name of the writer's own person (an agent naming itself, a person their own agent) is the writer taking part.
    const writer = personOf(message.pubkey)
    for (const named of peopleNamedInBody(message.content)) add(named, message, true, { weak: named !== writer && personOf(named) === writer })
  }

  const id = file.split(':').slice(2).join(':')
  for (const change of events) {
    if (change.kind !== KIND_CHANGE || !isChangeTo(change, file, id)) continue
    const sets = change.tags.filter((t) => t[0] === 'set' && typeof t[1] === 'string')
    if (sets.length) {
      // A several-field change never carries a `member:<P>` or `follow:<P>` (§11.8), so one is not
      // read here; the `p` it carries places people when any other field it sets has a value.
      // A list's entry or answer names whoever marked the signal it lists and places nobody (§6.14, §11.8).
      // A change carrying the told word places nobody, whatever else it sets: its `p` cannot be tied to one `set`.
      if (!isTold(change) && sets.some((t) => !isMembershipField(t[1]) && !isListField(t[1]) && t[2])) addNamed(change)
      continue
    }
    const field = tag(change, 'field')
    const value = tag(change, 'value')
    const member = memberOfField(field)
    if (member !== undefined) {
      // An old Add of an agent is an Add of its person; one the agent signed itself is its own taking part.
      // A leave counts only when its person signs it: an agent's own leave is about nobody.
      if (value === 'true') add(member, change, true, { weak: change.pubkey === member })
      else if (value === 'false' && change.pubkey === member && personOf(member) === member) add(member, change, false)
      continue
    }
    // A level (`follow:<P>`) is read by the places fold, not here. A change with an empty
    // value takes someone off (an unassign) and places nobody, whatever `p` it carries.
    if (isMembershipField(field) || !value) continue
    // A delete names the people it tells and places them on nothing (§11.8): its `p` is a line for them, never a join.
    // why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-delete-names-the-people-it-tells-and-places-them-on-nothing.md
    if (field === 'deleted') continue
    // An entry listing someone else's signal tells whoever marked it, and places them on nothing (§6.14, HIGH-8).
    // why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-change-that-tells-someone-carries-the-word-told.md
    if (isListField(field)) continue
    addNamed(change)
  }
  return steps

  function addNamed(change: Event) {
    for (const t of change.tags) if (t[0] === 'p' && typeof t[1] === 'string') add(t[1], change, true)
  }
}

/**
 * Whether a change is to the file: its first `a` names it, the one the relay
 * checks the change against, and any `O` is the file's id. A change with no
 * `a` is checked against nothing, so it is to no file; one whose `O` is not
 * its `a`'s file is about neither (§6.2).
 */
function isChangeTo(change: Pick<SignedEvent, 'tags'>, file: string, id: string): boolean {
  const O = tag(change, 'O')
  if (O !== undefined && O !== id) return false
  return tag(change, 'a') === file
}

function fold(steps: readonly Step[] | undefined): Membership {
  if (!steps || steps.length === 0) return NOT_A_MEMBER
  const ordered = [...steps].sort(
    (a, b) => Number(b.creation ?? false) - Number(a.creation ?? false) || byOrder(a.event, b.event) || Number(a.join) - Number(b.join),
  )
  // Since: the earliest second among the joins after the last leave — the creation's
  // held version can be a later edit than the author's first comment. A join through
  // an agent counts from its second, but for unread never before AGENT_ACTS_COUNT_FROM.
  // A weak join (the person's agent taking part) counts only as the person's first
  // step: after a leave it brings nobody back, and after a join it moves nothing.
  // A member only by weak joins is told until 30 days after the agent's last one (Miky, 11 Dec 2026).
  let member = false
  let stepped = false
  let since: number | undefined
  let weakOnly = false
  let lastWeak = 0
  for (const step of ordered) {
    const first = !stepped
    stepped = true
    if (!step.join) {
      member = false
      since = undefined
      weakOnly = false
      continue
    }
    if (step.weak && !first) {
      if (member && weakOnly) lastWeak = Math.max(lastWeak, step.event.created_at)
      continue
    }
    const at = step.viaAgent ? Math.max(step.event.created_at, AGENT_ACTS_COUNT_FROM) : step.event.created_at
    since = member && since !== undefined ? Math.min(since, at) : at
    member = true
    weakOnly = !!step.weak
    if (step.weak) lastWeak = step.event.created_at
  }
  if (!member) return NOT_A_MEMBER
  return weakOnly ? { member: true, since, until: lastWeak + AGENT_REACHES_FOR_SECONDS } : { member: true, since }
}

/**
 * One person's membership of one file (§11.8 *The fold*), from the file's own
 * events: its root, its stream and its changes. `standsFor` says whom each
 * key stands for: an agent its person, an ownerless bot nobody ({@link
 * personOfFrom}, {@link ownersOf}, {@link ownerOfAgents}). Without it every
 * key is read as a person, agents included, so a reader MUST give it the
 * profiles of the keys it folds.
 *
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/membership-replaces-following.md
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/an-agents-owner-is-a-member-of-the-files-their-agent-writes.md
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-persons-agent-is-with-them-wherever-they-are-and-is-never-a-member-beside-them.md
 */
export function membershipOf(file: string, person: string, events: readonly Event[], standsFor?: StandsFor): Membership {
  return fold(stepsOf(file, events, standsFor).get(person))
}

/** Every member of a file and since when, from the file's own events: people only, never an agent. People who left are absent. `standsFor` as {@link membershipOf}. */
export function membersOf(file: string, events: readonly Event[], standsFor?: StandsFor): Map<string, Membership> {
  const members = new Map<string, Membership>()
  for (const [person, steps] of stepsOf(file, events, standsFor)) {
    const membership = fold(steps)
    if (membership.member) members.set(person, membership)
  }
  return members
}

/**
 * The filters that find every file a person may be a member of (§11.8): the
 * changes that name them, what they wrote, and what mentions them. Each
 * candidate file is then read and folded with {@link membershipOf}. The files
 * they created are the app's own query; `since` bounds all three.
 *
 * With `agents`, the keys `person` owns ({@link ownAgentsOf}), each of the
 * three is run again with the agents in place of `person` — what they wrote,
 * the changes placing them, what names them — and a fourth finds the comments
 * on files those agents created (their `P`, §6.4), all bounded by
 * `agentsSince` (else `since`). They only find candidates: a bound that leaves
 * a file out loses its discovery, never the membership the fold gives.
 */
export function membershipFilters(person: string, since?: number, agents?: Iterable<string>, agentsSince?: number): Filter[] {
  if (!PUBKEY.test(person)) throw new Error(`not a lowercase hex pubkey: ${JSON.stringify(person)}`)
  const bound = since === undefined ? {} : { since }
  const own = [...(agents ?? [])].filter((k) => PUBKEY.test(k) && k !== person).sort()
  const agentsBound = agentsSince === undefined ? bound : { since: agentsSince }
  return [
    { kinds: [KIND_CHANGE], '#p': [person], ...bound },
    { kinds: [KIND_COMMENT, KIND_MESSAGE], authors: [person], ...bound },
    { kinds: [KIND_COMMENT, KIND_MESSAGE], '#p': [person], ...bound },
    ...(own.length
      ? [
          { kinds: [KIND_CHANGE], '#p': own, ...agentsBound },
          { kinds: [KIND_COMMENT, KIND_MESSAGE], authors: own, ...agentsBound },
          { kinds: [KIND_COMMENT, KIND_MESSAGE], '#p': own, ...agentsBound },
          { kinds: [KIND_COMMENT], '#P': own, ...agentsBound },
          // Every leave of the person's own, unbounded, so an agent's comment never reads as their first step on a
          // file they left before the horizon (75 KB for Miky on 11 Dec).
          { kinds: [KIND_CHANGE], authors: [person], '#p': [person] },
        ]
      : []),
  ]
}

/**
 * The files an event can make a person a member of: a change's `a`, a
 * comment's `A` (or every `a` when it has none). A `kind:9` names none — its
 * file, if any, is its root's, which the app resolves by reading the thread.
 */
export function candidateFilesOf(event: Pick<SignedEvent, 'kind' | 'tags'>): string[] {
  if (event.kind === KIND_CHANGE) {
    // A level says nothing about file membership: counted as a candidate, it would read as a word that the person is not a member.
    if (tag(event, 'field')?.startsWith(FOLLOW_FIELD_PREFIX)) return []
    return event.tags.filter((t) => t[0] === 'a' && ADDRESS.test(t[1] ?? '')).map((t) => t[1])
  }
  return anchorsOf(event).filter((a) => ADDRESS.test(a))
}

/**
 * A membership change (§11.8 *The membership change*): `true` adds a person,
 * by anyone; `false` is a leave and counts only when the person signs it
 * themselves. Tag order: `a`, `[O]`, `field`, `value`, `h`, `ts`, `p`.
 *
 * Sign one only when the person chose it — joining, leaving, or adding
 * somebody. Never to migrate a private follow (§11.8 *Following, retired*).
 *
 * `content` is the note an activity feed shows, as for every change: a change
 * with none renders as a blank line in Ship's feed. "Join", "Leave" or "Add"
 * by default.
 *
 * `prev` is the field's current change, for an Add after the person's leave
 * (§6.2, §11.8): it pins the Add after the leave whatever the two clocks say.
 * Use `buildPlaceAdd` for a topic, a space or a team's chat, which finds it.
 */
export function buildMembershipChange(
  pubkey: string,
  createdAtMs: number,
  args: { file: string; folder: string; person: string; member: boolean; note?: string; prev?: string; /** A named-type file's type, the `k` of its first record (§6.2). */ type?: string },
): UnsignedEvent {
  const note = args.note ?? (!args.member ? 'Leave' : args.person === pubkey ? 'Join' : 'Add')
  if (!ADDRESS.test(args.file)) throw new Error(`not a file address: ${JSON.stringify(args.file)}`)
  if (!FOLDER_ID.test(args.folder)) throw new Error(`not a team id (lowercase UUID v4): ${JSON.stringify(args.folder)}`)
  if (!Number.isSafeInteger(createdAtMs) || createdAtMs < 0) throw new Error(`not epoch milliseconds: ${createdAtMs}`)
  if (args.prev !== undefined && !/^[0-9a-f]{64}$/.test(args.prev)) throw new Error(`not an event id: ${JSON.stringify(args.prev)}`)
  return {
    pubkey,
    created_at: Math.floor(createdAtMs / 1000),
    kind: KIND_CHANGE,
    tags: [
      ['a', args.file],
      // The file the change is about, by its id (§6.2, §11.8): the same file, so additive for every reader.
      ...(fileIdOf(args.file) !== undefined ? [['O', fileIdOf(args.file)!]] : []),
      // Its file's type (§6.2); none on a team's own chat, which is not a file.
      ...changeTypeTags(args.file, args.type),
      ['field', memberField(args.person)],
      ['value', args.member ? 'true' : 'false'],
      ['h', args.folder],
      ['ts', String(createdAtMs)],
      ...(args.prev !== undefined ? [['prev', args.prev]] : []),
      ['p', args.person],
    ],
    content: note,
  }
}

// ── Muting: private, suite-wide (§11.8 *Muting is private*, §12) ────────────

/** The `d` of the person's mute list. */
export const MUTED_D_TAG = 'estiva:muted:v1'

/** The `t` every §12 app-private blob carries. */
export const APPDATA_TAG = 'estiva-appdata'

/** The decrypted mute list: file addresses and channel uuids. */
export interface MutedList {
  v: 1
  updatedAt: number
  keys: string[]
}

const isMuteKey = (key: unknown): key is string => typeof key === 'string' && (ADDRESS.test(key) || FOLDER_ID.test(key))

/** The mute list from its decrypted content, or undefined when it is not a v1 list. Unknown keys are dropped. */
export function parseMutedBlob(plaintext: string): MutedList | undefined {
  let value: unknown
  try {
    value = JSON.parse(plaintext)
  } catch {
    return undefined
  }
  if (!value || typeof value !== 'object') return undefined
  const { v, updatedAt, keys } = value as Record<string, unknown>
  if (v !== 1 || typeof updatedAt !== 'number' || !Number.isFinite(updatedAt) || !Array.isArray(keys)) return undefined
  return { v: 1, updatedAt, keys: [...new Set(keys.filter(isMuteKey))].sort() }
}

/** The plaintext to encrypt to self: keys de-duplicated and sorted, so equal lists are equal bytes. */
export function serializeMutedBlob(keys: Iterable<string>, updatedAt: number): string {
  return JSON.stringify({ v: 1, updatedAt, keys: [...new Set([...keys].filter(isMuteKey))].sort() })
}

/**
 * The unsigned `kind:30078` holding the encrypted mute list. Whole blob, last
 * write wins (§12.3): a writer reads the current list, changes it, and writes
 * all of it.
 */
export function buildMutedEvent(pubkey: string, createdAtMs: number, ciphertext: string): UnsignedEvent {
  return {
    pubkey,
    created_at: Math.floor(createdAtMs / 1000),
    kind: KIND_APP_DATA,
    tags: [
      ['d', MUTED_D_TAG],
      ['t', APPDATA_TAG],
    ],
    content: ciphertext,
  }
}

/** The filter for the person's mute list. */
export function mutedFilter(pubkey: string): Filter {
  return { kinds: [KIND_APP_DATA], authors: [pubkey], '#d': [MUTED_D_TAG], limit: 1 }
}

/**
 * The one migration from a retired `estiva:followed:v1` blob: its `muted`
 * keys, to merge into the mute list. Peek wrote `muted` as a map of key to
 * epoch ms, and for one day as a plain list; both read. Its followed `keys`
 * are **not** returned — the list was private, so nothing may publish them as
 * memberships — and a followed Folder is dropped, since the roster decides a
 * general stream.
 */
export function mutedFromFollowed(followedPlaintext: string): string[] {
  let value: unknown
  try {
    value = JSON.parse(followedPlaintext)
  } catch {
    return []
  }
  const muted = value && typeof value === 'object' ? (value as Record<string, unknown>).muted : undefined
  const keys = Array.isArray(muted) ? muted : muted && typeof muted === 'object' ? Object.keys(muted) : []
  return [...new Set(keys.filter(isMuteKey))].sort()
}
