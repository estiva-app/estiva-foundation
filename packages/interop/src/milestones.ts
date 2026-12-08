/**
 * A project's milestones and an issue's milestone (TYPES.md `osnova.project`,
 * `osnova.issue`).
 *
 * A milestone is not a file. It is a few fields of its project, one set per
 * milestone, so two people adding, renaming or reordering different
 * milestones at once both keep their change:
 *
 * - `milestones:<id>` — `true` while it is on the project's list, `false` once removed;
 * - `milestone-name:<id>` — its name;
 * - `milestone-note:<id>` — a short plain-text note (§6.12), written only when there is one;
 * - `milestone-order:<id>` — its place, a §6.14 key, written only when it is moved or removed.
 *
 * Its order is §6.14's: placed milestones by key (equal keys by the lower id),
 * then the rest, oldest listed first (equal times by the lower id). A place
 * older than the newest `milestones:<id>` = `true` is ignored, so a milestone
 * removed and put back comes back last unless the put-back places it again.
 * Its number is its position, so a rename or a move rewrites no issue.
 *
 * An issue names the milestone it is in by id in its `milestone` field, or
 * holds the empty value. **It counts only while that id is on the issue's
 * current project's list**: a milestone removed, or an issue moved by an app
 * that does not know milestones, reads as none. An app that knows them clears
 * the issue's milestone in the same change as a move ({@link clearMilestoneOnMove}).
 *
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-milestone-is-a-property-of-its-project-and-an-issue-names-the-one-it-is-in.md
 */
import { changeTypeTags, type SignedEvent, type UnsignedEvent } from '@estiva-app/protocol'
import { byOrder } from '@estiva-app/conversation'
import { changedAt, combineChanges, conflictOf, type CurrentField, type FieldWrite, type FileFields } from './fields.js'
import { keyBetween, placesForMove } from './topicArrangement.js'
import type { ObjectChange, ObjectField } from './projection.js'

const KIND_CHANGE = 1851
const ADDRESS = /^(\d+):([0-9a-f]{64}):(.+)$/

const LISTED = 'milestones:'
const NAME = 'milestone-name:'
const NOTE = 'milestone-note:'
const ORDER = 'milestone-order:'

/** The issue's field naming the milestone it is in. */
export const ISSUE_MILESTONE_FIELD = 'milestone'
/** `milestones:<id>`: `true` while the milestone is on its project's list. */
export const milestoneListedField = (id: string): string => `${LISTED}${id}`
/** `milestone-name:<id>`. */
export const milestoneNameField = (id: string): string => `${NAME}${id}`
/** `milestone-note:<id>`. */
export const milestoneNoteField = (id: string): string => `${NOTE}${id}`
/** `milestone-order:<id>`. */
export const milestoneOrderField = (id: string): string => `${ORDER}${id}`

const ID_DIGITS = '0123456789abcdefghijklmnopqrstuvwxyz'
/**
 * A new milestone's id: 12 random characters `0-9a-z`, never a file's id.
 * A reader takes any non-empty id, byte for byte, so another writer's ids fold too.
 */
export function newMilestoneId(): string {
  // Web Crypto, in every browser and in Node since 19; this package's lib has no DOM types.
  const { crypto } = globalThis as unknown as { crypto: { getRandomValues: (bytes: Uint8Array) => Uint8Array } }
  // Each character from 6 random bits, a value of 36 or more drawn again: every digit equally likely.
  let id = ''
  while (id.length < 12) {
    for (const byte of crypto.getRandomValues(new Uint8Array(16))) {
      const six = byte & 0x3f
      if (six < ID_DIGITS.length && id.length < 12) id += ID_DIGITS.charAt(six)
    }
  }
  return id
}

/** One milestone of a project, as a reader works it out. */
export interface Milestone {
  id: string
  /** Its place in the plan, from 1, worked out from the order. */
  number: number
  name: string
  /** Its note; absent when it has none. */
  note?: string
  /** Its §6.14 place key, when it has one that counts. */
  order?: string
  /** `false` for a removed one, from {@link removedMilestonesOf}. */
  listed: boolean
  /** Each field's current change, or the project's first record: the next change's `prev`. */
  prev: { listed: string; name: string; note: string; order: string }
  /** When the newest of those changes was made, so the next one is stamped after it. */
  prevAt: number
}

/** `placesForMove`'s shape: the milestone by `file`. */
type Placeable = Milestone & { file: string }

const SKIP_KEY = /^[0-9A-Za-z]*[1-9A-Za-z]$/
const isPlace = (key: string | undefined): key is string => typeof key === 'string' && key.length <= 64 && SKIP_KEY.test(key)
const byBytes = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

function idsIn(project: FileFields): string[] {
  return Object.keys(project.fields)
    .filter((f) => f.startsWith(LISTED) && f.length > LISTED.length)
    .map((f) => f.slice(LISTED.length))
}

function readMilestone(project: FileFields, id: string): Milestone & { listedChange: CurrentField } {
  const f = project.fields
  const listedChange = f[milestoneListedField(id)]
  const name = f[milestoneNameField(id)]
  const note = f[milestoneNoteField(id)]
  const order = f[milestoneOrderField(id)]
  // §6.14: a place older than the newest listing is ignored; one in the same change counts.
  const key = order && listedChange.value === 'true' && byOrder(order.event, listedChange.event) >= 0 ? order.value : undefined
  const root = project.forms[0]?.id ?? project.root.id
  return {
    id,
    number: 0,
    name: name?.value ?? '',
    ...(note?.value ? { note: note.value } : {}),
    ...(isPlace(key) ? { order: key } : {}),
    listed: listedChange.value === 'true',
    prev: { listed: listedChange.id, name: name?.id ?? root, note: note?.id ?? root, order: order?.id ?? root },
    prevAt: Math.max(...[listedChange, name, note, order].filter((c): c is CurrentField => !!c).map((c) => c.at)),
    listedChange,
  }
}

/**
 * The project's milestones on its list, in its order, numbered from 1.
 * `project` is the project read by its fields (`listFiles`, `openFile`).
 */
export function milestonesOf(project: FileFields): Milestone[] {
  const all = idsIn(project).map((id) => readMilestone(project, id)).filter((m) => m.listed)
  const placed = all.filter((m) => m.order !== undefined).sort((a, b) => byBytes(a.order!, b.order!) || byBytes(a.id, b.id))
  const rest = all
    .filter((m) => m.order === undefined)
    .sort((a, b) => changedAt(a.listedChange.event) - changedAt(b.listedChange.event) || byBytes(a.id, b.id))
  return [...placed, ...rest].map(({ listedChange: _, ...m }, i) => ({ ...m, number: i + 1 }))
}

/** The project's removed milestones, for a Restore: `number` is 0. */
export function removedMilestonesOf(project: FileFields): Milestone[] {
  return idsIn(project)
    .map((id) => readMilestone(project, id))
    .filter((m) => m.listedChange.value === 'false')
    .map(({ listedChange: _, ...m }) => m)
}

/** The address of the project an issue sits under now: its `project` field, else its first record's `a` (TYPES.md). */
export function currentProjectOf(issue: FileFields): string {
  return issue.fields.project?.value ?? issue.forms[0]?.tags.find((t) => t[0] === 'a')?.[1] ?? ''
}

/**
 * The milestone an issue is in: its `milestone` field, only while `project`
 * is the project it sits under now and lists that id. Undefined for none, for
 * an id the project no longer lists, and for an id left by a move into
 * another project.
 */
export function issueMilestone(issue: FileFields, project: FileFields): Milestone | undefined {
  const id = issue.fields[ISSUE_MILESTONE_FIELD]?.value
  if (!id || currentProjectOf(issue) !== project.address) return undefined
  return milestonesOf(project).find((m) => m.id === id)
}

/** The project a change goes on: its fields as read, and the team its changes carry as `h` (TYPES.md). */
export interface MilestoneHolder {
  project: FileFields
  folder: string
}

function change(pubkey: string, createdAtMs: number, address: string, folder: string, field: string, value: string, prev: string, note: string): UnsignedEvent {
  const holder = ADDRESS.exec(address)
  if (!holder) throw new Error(`not a file address: ${JSON.stringify(address)}`)
  if (!folder) throw new Error('a change names the team of the file it is on')
  return {
    pubkey,
    created_at: Math.floor(createdAtMs / 1000),
    kind: KIND_CHANGE,
    tags: [
      ['a', address],
      ['O', holder[3]],
      ...changeTypeTags(address),
      ['field', field],
      ['value', value],
      ['h', folder],
      ['ts', String(createdAtMs)],
      ['prev', prev],
    ],
    content: note,
  }
}

function one(changes: UnsignedEvent[]): UnsignedEvent {
  if (changes.length === 1) return changes[0]
  const combined = combineChanges(changes)
  if (typeof combined === 'string') throw new Error(combined)
  return combined
}

const stamp = (createdAtMs: number, ...after: number[]) => Math.max(createdAtMs, ...after.map((t) => t + 1))
const projectStamp = (project: FileFields, createdAtMs: number) =>
  stamp(createdAtMs, ...Object.values(project.fields).map((c) => c.at), changedAt(project.root))

function cleanName(name: string): string {
  const clean = name.replace(/\s+/g, ' ').trim()
  if (!clean) throw new Error('a milestone has a name')
  return clean
}
const cleanNote = (note: string | undefined) => (note ?? '').replace(/\s+/g, ' ').trim()

function placed(milestones: readonly Milestone[]): Placeable[] {
  return milestones.map((m) => ({ ...m, file: m.id }))
}

/**
 * Add a milestone: one change of several fields (§6.2), its listing, its
 * name, its note when there is one, and — when `after` is given (`null`:
 * first) — its place, with the places of unplaced milestones above it.
 * Left out, it goes last and writes no place. `why` is the change's note,
 * which a change an agent signs MUST carry (SPEC §6.2), as for every planner here.
 */
export function planAddMilestone(
  pubkey: string,
  createdAtMs: number,
  args: MilestoneHolder & { name: string; note?: string; after?: string | null; id?: string; why?: string },
): { id: string; change: UnsignedEvent } {
  const id = args.id ?? newMilestoneId()
  const { project, folder } = args
  if (idsIn(project).includes(id)) throw new Error(`${id} is already a milestone of this project`)
  const root = project.forms[0]?.id ?? project.root.id
  const at = projectStamp(project, createdAtMs)
  const why = args.why ?? ''
  const changes = [
    change(pubkey, at, project.address, folder, milestoneListedField(id), 'true', root, why),
    change(pubkey, at, project.address, folder, milestoneNameField(id), cleanName(args.name), root, why),
  ]
  const note = cleanNote(args.note)
  if (note) changes.push(change(pubkey, at, project.address, folder, milestoneNoteField(id), note, root, why))
  if (args.after !== undefined) {
    const fresh: Placeable = { id, file: id, number: 0, name: '', listed: true, prev: { listed: root, name: root, note: root, order: root }, prevAt: at }
    const writes = placesForMove([...placed(milestonesOf(project)), fresh], id, args.after, "the project's milestones") ?? []
    for (const w of writes) changes.push(change(pubkey, at, project.address, folder, milestoneOrderField(w.file.id), w.key, w.file.prev.order, why))
  }
  return { id, change: one(changes) }
}

function find(project: FileFields, id: string, listed = true): Milestone {
  const m = (listed ? milestonesOf(project) : removedMilestonesOf(project)).find((x) => x.id === id)
  if (!m) throw new Error(`${id} is not ${listed ? 'on' : 'removed from'} the project's milestones`)
  return m
}

/** Rename a milestone: one `milestone-name:<id>` change. `null` when the name is the same. */
export function planRenameMilestone(pubkey: string, createdAtMs: number, args: MilestoneHolder & { id: string; name: string; why?: string }): UnsignedEvent | null {
  const m = find(args.project, args.id)
  const name = cleanName(args.name)
  if (name === m.name) return null
  return change(pubkey, stamp(createdAtMs, m.prevAt), args.project.address, args.folder, milestoneNameField(m.id), name, m.prev.name, args.why ?? '')
}

/** Set or clear a milestone's note: one `milestone-note:<id>` change. `null` when it is the same. */
export function planMilestoneNote(pubkey: string, createdAtMs: number, args: MilestoneHolder & { id: string; note: string; why?: string }): UnsignedEvent | null {
  const m = find(args.project, args.id)
  const note = cleanNote(args.note)
  if (note === (m.note ?? '')) return null
  return change(pubkey, stamp(createdAtMs, m.prevAt), args.project.address, args.folder, milestoneNoteField(m.id), note, m.prev.note, args.why ?? '')
}

/**
 * Move a milestone to just after `after` (`null`: first): its place, and
 * where it lands among unplaced milestones, theirs too, in one change.
 * `null` when it is already there.
 */
export function planMoveMilestone(pubkey: string, createdAtMs: number, args: MilestoneHolder & { id: string; after: string | null; why?: string }): UnsignedEvent | null {
  const list = placed(milestonesOf(args.project))
  const writes = placesForMove(list, args.id, args.after, "the project's milestones")
  if (!writes) return null
  const at = stamp(createdAtMs, ...writes.map((w) => w.file.prevAt))
  return one(writes.map((w) => change(pubkey, at, args.project.address, args.folder, milestoneOrderField(w.file.id), w.key, w.file.prev.order, args.why ?? '')))
}

/**
 * Remove a milestone: `milestones:<id>` = `false`. No issue is rewritten; its issues read as having none.
 *
 * A milestone never moved has no place: it sorts by when it was listed, so put back it would come last.
 * So a remove also writes its place, and the places of the unplaced milestones above it, in the same
 * change; {@link planRestoreMilestone} writes that place again, and an Undo, or a restore any time later,
 * puts it back where it was (ISSU-9).
 */
export function planRemoveMilestone(pubkey: string, createdAtMs: number, args: MilestoneHolder & { id: string; why?: string }): UnsignedEvent {
  const m = find(args.project, args.id)
  const list = milestonesOf(args.project)
  const at = list.findIndex((x) => x.id === m.id)
  const writes: { m: Milestone; key: string }[] = []
  if (m.order === undefined) {
    // Unplaced ones come after every placed one, so from the first unplaced down to this one each takes a key after the last.
    const first = list.findIndex((x) => x.order === undefined)
    let low = list[first - 1]?.order
    for (const x of list.slice(first, at + 1)) {
      low = keyBetween(low)
      writes.push({ m: x, key: low })
    }
  }
  const when = stamp(createdAtMs, m.prevAt, ...writes.map((w) => w.m.prevAt))
  const why = args.why ?? ''
  return one([
    change(pubkey, when, args.project.address, args.folder, milestoneListedField(m.id), 'false', m.prev.listed, why),
    ...writes.map((w) => change(pubkey, when, args.project.address, args.folder, milestoneOrderField(w.m.id), w.key, w.m.prev.order, why)),
  ])
}

/**
 * Put a removed milestone back: `milestones:<id>` = `true`, and, when it had
 * a place (every remove since ISSU-9 writes one), that place again in the same
 * change, so an Undo brings it back where it was. Its issues that were not placed elsewhere since are in it again.
 */
export function planRestoreMilestone(pubkey: string, createdAtMs: number, args: MilestoneHolder & { id: string; why?: string }): UnsignedEvent {
  const { project, folder } = args
  const m = find(project, args.id, false)
  const at = stamp(createdAtMs, m.prevAt)
  const why = args.why ?? ''
  const changes = [change(pubkey, at, project.address, folder, milestoneListedField(m.id), 'true', m.prev.listed, why)]
  const key = project.fields[milestoneOrderField(m.id)]?.value
  if (isPlace(key)) changes.push(change(pubkey, at, project.address, folder, milestoneOrderField(m.id), key, m.prev.order, why))
  return one(changes)
}

/**
 * Put an issue into a milestone of its project (`id`), or take it out (`''`):
 * one `milestone` change on the issue. `folder` is the issue's team. `null`
 * when it is already so. `project` is the project the issue sits under now,
 * and must list the id.
 */
export function planIssueMilestone(
  pubkey: string,
  createdAtMs: number,
  args: { issue: FileFields; folder: string; project: FileFields; id: string; why?: string },
): UnsignedEvent | null {
  if (currentProjectOf(args.issue) !== args.project.address) throw new Error(`the issue is not under ${args.project.address}`)
  if (args.id && !milestonesOf(args.project).some((m) => m.id === args.id)) throw new Error(`${args.id} is not on the issue's project's milestones`)
  const current = args.issue.fields[ISSUE_MILESTONE_FIELD]
  if ((current?.value ?? '') === args.id) return null
  // A field never changed starts its line at the file's first form (§6.15).
  const prev = current?.id ?? args.issue.forms[0]?.id ?? args.issue.root.id
  const at = stamp(createdAtMs, ...Object.values(args.issue.fields).map((c) => c.at), changedAt(args.issue.root))
  return change(pubkey, at, args.issue.address, args.folder, ISSUE_MILESTONE_FIELD, args.id, prev, args.why ?? '')
}

/**
 * The field to add to a change that moves `issue` into another project, or
 * makes a To-do an issue there with no milestone named: `milestone` emptied,
 * so the old project's milestone does not come back. Undefined when it holds
 * none. A convert that names a milestone of the new project sets that instead.
 */
export function clearMilestoneOnMove(issue: FileFields): FieldWrite | undefined {
  const current = issue.fields[ISSUE_MILESTONE_FIELD]
  if (!current?.value) return undefined
  return { field: ISSUE_MILESTONE_FIELD, value: '', prev: current.id }
}

/** What {@link writeMilestoneChange} is handed. */
export interface WriteMilestoneChangeArgs {
  /** The file as read now: the project, or the issue for {@link planIssueMilestone}. */
  file: FileFields
  /** Read the file again, after a refusal. */
  read: () => Promise<FileFields>
  /** The change on this reading of the file, or `null` when there is nothing left to do. */
  plan: (file: FileFields, createdAtMs: number) => UnsignedEvent | null
  sign: (event: UnsignedEvent) => Promise<SignedEvent>
  publish: (event: SignedEvent) => Promise<{ ok: boolean; reason?: string }>
  now?: () => number
  tries?: number
}

/**
 * Send one milestone change, and answer a `conflict:` by reading the file
 * again and planning the change again on what is there now, as §6.14 says for
 * places: never by sending the same places again.
 */
export async function writeMilestoneChange(args: WriteMilestoneChangeArgs): Promise<{ ok: true; event?: SignedEvent } | { ok: false; refused: string }> {
  const now = args.now ?? Date.now
  const tries = args.tries ?? 3
  let file = args.file
  let last = ''
  for (let attempt = 0; attempt < tries; attempt++) {
    let planned: UnsignedEvent | null
    try {
      planned = args.plan(file, now())
    } catch (error) {
      // Read again after a conflict, the milestone may be gone (someone removed it meanwhile): a refusal, not a throw.
      return { ok: false, refused: error instanceof Error ? error.message : String(error) }
    }
    if (!planned) return { ok: true }
    const signed = await args.sign(planned)
    const answer = await args.publish(signed)
    if (answer.ok) return { ok: true, event: signed }
    last = answer.reason ?? 'refused with no reason'
    const conflict = conflictOf(last)
    if (!conflict || conflict.kind === 'other') return { ok: false, refused: last }
    file = await args.read()
  }
  return { ok: false, refused: `still refused after ${tries} tries: ${last}` }
}

/**
 * A project's milestones, read from the shared read's answer for it
 * (`projectEvents` with `fields` and `changes`): what an app that folds its
 * workspace in one pass, as Ship does, holds instead of {@link FileFields}.
 * Orders, numbers and leaves out removed ones as {@link milestonesOf} does,
 * over the fields that fold counted: on well-formed changes the two agree. A
 * malformed change (a `set` with no value, a `ts` that is not plain digits)
 * is read by each fold's own rule, which differ today. `[]` for a project
 * with none, and for an object read without its changes.
 */
export function milestonesOfObject(object: {
  address?: string
  record?: SignedEvent
  fields?: Record<string, Pick<ObjectField, 'value' | 'id'>>
  changes?: readonly Pick<ObjectChange, 'event' | 'ms'>[]
}): Milestone[] {
  const fields = object.fields
  if (!fields || !object.record || !object.address || !Object.keys(fields).some((f) => f.startsWith(LISTED))) return []
  const byId = new Map((object.changes ?? []).map((change) => [change.event.id, change]))
  const current: Record<string, CurrentField> = {}
  for (const [name, field] of Object.entries(fields)) {
    if (!name.startsWith('milestone')) continue
    const change = byId.get(field.id)
    // A field whose change the read did not hand over cannot be ordered: left out rather than guessed.
    if (change) current[name] = { value: field.value, id: field.id, pubkey: change.event.pubkey, at: change.ms, event: change.event }
  }
  const root = object.record
  return milestonesOf({ root, address: object.address, forms: [root], fields: current, events: [root] })
}

/** One group of a project's plan: a milestone and its issues, or the issues in none. */
export interface PlanGroup<T> {
  /** Absent for the No milestone group, which is last. */
  milestone?: Milestone
  /** Open issues first in the order they were put in, closed ones after, in the same order. */
  issues: T[]
  /** How many of {@link issues} are closed: done or cancelled, as a milestone's ring counts them. */
  closed: number
  /** The first milestone with open work is the one being built; one whose issues are all closed is finished. */
  state?: 'building' | 'finished'
}

/** What {@link planOf} reads from each issue. */
export interface PlanIssue {
  /** The milestone id it is in on this project ({@link issueMilestone}'s id), or undefined for none. */
  milestone: string | undefined
  /** When it was put in that milestone, in ms: its `milestone` field's change. */
  since: number
  /** Done or cancelled. */
  closed: boolean
}

/**
 * A project's plan: each milestone in order with its issues, then the issues
 * in none under No milestone, last and only when it holds any. Inside a group,
 * open issues come first in the order they were put in, closed ones after
 * (Miky, shaping "Issues grouped by milestone in Ship"). The first milestone
 * with open work is being built; one whose issues are all closed is finished;
 * one with none is neither. Undefined for a project with no milestones, whose
 * issues list flat. An issue naming an id the plan does not list is in none.
 * Hand it the issues the app lists: an archived one is off the plan.
 */
export function planOf<T>(milestones: readonly Milestone[], issues: readonly T[], read: (issue: T) => PlanIssue): PlanGroup<T>[] | undefined {
  if (milestones.length === 0) return undefined
  type Held = { issue: T; at: PlanIssue }
  const into = new Map(milestones.map((milestone) => [milestone.id, [] as Held[]]))
  const none: Held[] = []
  for (const issue of issues) {
    const at = read(issue)
    const group = at.milestone ? into.get(at.milestone) : undefined
    ;(group ?? none).push({ issue, at })
  }
  const putIn = (a: Held, b: Held) => a.at.since - b.at.since
  const ordered = (held: Held[]) => {
    const open = held.filter((one) => !one.at.closed).sort(putIn)
    const closed = held.filter((one) => one.at.closed).sort(putIn)
    return { issues: [...open, ...closed].map((one) => one.issue), open: open.length, closed: closed.length }
  }
  let building = false
  const groups: PlanGroup<T>[] = milestones.map((milestone) => {
    const { issues: listed, open, closed } = ordered(into.get(milestone.id)!)
    const state = open > 0 && !building ? 'building' : listed.length > 0 && open === 0 ? 'finished' : undefined
    if (state === 'building') building = true
    return { milestone, issues: listed, closed, ...(state ? { state } : {}) }
  })
  if (none.length === 0) return groups
  const { issues: listed, closed } = ordered(none)
  return [...groups, { issues: listed, closed }]
}
