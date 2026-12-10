/**
 * A suggested change — SPEC §6.16.
 *
 * A suggestion is its signer's own statement that a file should change, and
 * why: a `kind:1853` about the file, never a field of it. It carries the
 * answer it proposes, never a ready change, because the change a person's
 * accept signs is only known at that moment (a convert names the accepting
 * signer, a ref is the next number, each `prev` is the field's current
 * change). A person accepts with their own change, which names the suggestion
 * with a marked `e`; a no is a marked `e` on the change that gives another
 * answer, or a `kind:9101` when the file itself does not change.
 *
 * Everything here is pure: it builds unsigned events and reads signed ones.
 * Who may accept is each company's rule (TYPES.md), so nothing here signs.
 *
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-suggestion-is-a-signed-statement-beside-the-item-and-an-accept-is-one-change-that-names-it.md
 */
import type { SignedEvent, UnsignedEvent } from '@estiva-app/protocol'
import { ISSUE_MILESTONE_FIELD } from './milestones.js'

/** A suggestion about a file (SPEC §6.16). */
export const KIND_SUGGESTION = 1853
/** The change every app writes (SPEC §6.2). */
const KIND_CHANGE = 1851
/** A statement about another event (SPEC §6.4); with `t` = `suggestion` it turns one down. */
const KIND_ASSERTION = 9101
/** A deletion (§6.5): its signer's `kind:5` of their own no undoes it (§6.16). */
const KIND_DELETION = 5
/** The field whose value is a file's current form (§6.15). */
const FORM_FIELD = 'form'

export type SuggestionMarker = 'accepts' | 'declines'

/** One field the suggestion would set. `basedOn` is the change that field followed when it was written, `''` for none. */
export interface SuggestedSet {
  field: string
  value: string
  basedOn: string
  /** What the value means, for a staged field such as a status (§7.4). */
  stage?: string
}

/** A convert the suggestion proposes (§6.15), by the target type's name. */
export interface SuggestedForm {
  type: string
  /** The file's current `form` change when it was written, `''` for a file never converted. */
  basedOn: string
  /** The parent the converted file goes under, by its full address: never "the one it is about now". */
  parent?: string
  /** In place of `parent`: one that does not exist yet, made by whoever accepts. */
  newParent?: { type: string; title: string }
}

/** What should become true. At least one `set` or a `form`. */
export interface SuggestedAnswer {
  sets?: readonly SuggestedSet[]
  form?: SuggestedForm
  /**
   * Fields the answer does not set but rests on: the suggestion lapses when
   * one has changed since. A To-do's place rests on both its status and its
   * form, so an answer through the other one retires the suggestion even when
   * the app that wrote it added no marker.
   */
  alsoBasedOn?: readonly { field: string; basedOn: string }[]
}

/** The file a suggestion is about, named as a change names it (§6.2). */
export interface SuggestedFile {
  /** Its current form's address. */
  address: string
  id: string
  /** Its type by name, such as `osnova.highlight`. */
  type: string
  team: string
}

export interface Suggestion {
  id: string
  /** Who suggests. */
  by: string
  /** When, in ms, by §6.3's order. */
  at: number
  file: SuggestedFile
  answer: SuggestedAnswer
  reason: string
}

const LISTS = 'lists:'
/** The ids a set of answers would list on the file (§6.14). */
const listedIn = (sets: readonly SuggestedSet[]) => sets.filter((s) => s.field.startsWith(LISTS) && s.field.length > LISTS.length).map((s) => s.field.slice(LISTS.length))

/**
 * The answer that a file add another to its list, such as a project adding a
 * signal (SPEC §6.14, §6.16, *added 2026-12-10*). `basedOn` is the current
 * `lists:<d>` change on the file, `''` for none.
 */
export function listAnswer(listed: string, basedOn = ''): SuggestedAnswer {
  return { sets: [{ field: `${LISTS}${listed}`, value: 'true', basedOn }] }
}

/** The file a suggestion would list, when that is its whole answer: the signal a project is offered. */
export function listedBy(suggestion: Suggestion): string | undefined {
  const { sets = [], form } = suggestion.answer
  if (form || sets.length !== 1 || sets[0].value !== 'true') return undefined
  return listedIn(sets)[0]
}

const tagsNamed = (event: { tags: string[][] }, name: string) => event.tags.filter((t) => t[0] === name)
const tagValue = (event: { tags: string[][] }, name: string) => event.tags.find((t) => t[0] === name)?.[1]

/** When an event happened, in ms, by §6.3's order. */
function msOf(event: SignedEvent): number {
  const ts = Number(tagValue(event, 'ts'))
  return Number.isFinite(ts) && Math.floor(ts / 1000) === event.created_at ? ts : event.created_at * 1000
}

/** Later by §6.3: time, then `created_at`, then id. */
function later(a: SignedEvent, b: SignedEvent): boolean {
  const at = msOf(a) - msOf(b)
  if (at !== 0) return at > 0
  if (a.created_at !== b.created_at) return a.created_at > b.created_at
  return a.id > b.id
}

/**
 * The unsigned `kind:1853` for a suggestion, or the reason it cannot be one.
 * The signer signs it as any event; the relay checks it against its file as
 * it checks a change.
 */
export function buildSuggestion(input: {
  pubkey: string
  file: SuggestedFile
  answer: SuggestedAnswer
  reason: string
  createdAtMs: number
}): UnsignedEvent | string {
  const { file, answer } = input
  const reason = input.reason.trim()
  if (!reason) return 'A suggestion says why.'
  const sets = answer.sets ?? []
  if (sets.length === 0 && !answer.form) return 'A suggestion proposes at least one change.'
  if (new Set(sets.map((s) => s.field)).size !== sets.length) return 'A suggestion names a field once.'
  if (sets.some((s) => s.field === FORM_FIELD)) return 'A convert is suggested by its target type, not by a form address.'
  const form = answer.form
  if (form?.parent && form.newParent) return 'A convert goes under one parent.'
  if (form?.newParent && !form.newParent.title.trim()) return 'A new parent has a title.'
  const also = answer.alsoBasedOn ?? []
  const named = new Set([...sets.map((s) => s.field), ...(form ? [FORM_FIELD] : [])])
  if (also.some((b) => named.has(b.field)) || new Set(also.map((b) => b.field)).size !== also.length)
    return 'A field the answer rests on is named once, and is not one it sets.'
  const tags: string[][] = [
    ['a', file.address],
    ['O', file.id],
    ['K', file.type],
    ['h', file.team],
    ['ts', String(input.createdAtMs)],
  ]
  for (const set of sets) tags.push(['set', set.field, set.value, set.basedOn])
  if (form) {
    tags.push(['form', form.type, form.basedOn])
    if (form.parent) tags.push(['A', form.parent])
    if (form.newParent) tags.push(['new', form.newParent.type, form.newParent.title.trim()])
  }
  for (const set of sets) if (set.stage) tags.push(['stage', set.field, set.stage])
  for (const b of also) tags.push(['based', b.field, b.basedOn])
  // A suggestion that the file list another carries its `o`, as the entry would (§6.14, §6.16).
  for (const d of listedIn(sets)) tags.push(['o', d])
  return { pubkey: input.pubkey, created_at: Math.floor(input.createdAtMs / 1000), kind: KIND_SUGGESTION, tags, content: reason }
}

/** A stored `kind:1853` as a suggestion, or `undefined` when it is not one a reader shows (§6.16). */
export function suggestionOf(event: SignedEvent): Suggestion | undefined {
  if (event.kind !== KIND_SUGGESTION) return undefined
  const address = tagValue(event, 'a')
  const id = tagValue(event, 'O')
  const type = tagValue(event, 'K')
  const team = tagValue(event, 'h')
  const reason = event.content.trim()
  if (!address || !id || !type || !team || !reason) return undefined
  const stages = new Map(tagsNamed(event, 'stage').map((t) => [t[1], t[2]] as const))
  const sets: SuggestedSet[] = []
  for (const t of tagsNamed(event, 'set')) {
    // What the writer refuses to build, a reader does not show: a field named
    // twice, or a convert spelled as a `form` address.
    if (!t[1] || t.length < 3 || t[1] === FORM_FIELD || sets.some((s) => s.field === t[1])) return undefined
    const stage = stages.get(t[1])
    sets.push({ field: t[1], value: t[2], basedOn: t[3] ?? '', ...(stage ? { stage } : {}) })
  }
  const forms = tagsNamed(event, 'form')
  if (forms.length > 1 || (forms.length === 0 && sets.length === 0)) return undefined
  // A `lists:<d>` answer without its `o` is not one, as an entry without it is not (§6.14).
  const os = new Set(tagsNamed(event, 'o').map((t) => t[1]))
  if (listedIn(sets).some((d) => !os.has(d))) return undefined
  const alsoBasedOn = tagsNamed(event, 'based')
    .filter((t) => t[1])
    .map((t) => ({ field: t[1], basedOn: t[2] ?? '' }))
  let form: SuggestedForm | undefined
  if (forms.length === 1) {
    if (!forms[0][1]) return undefined
    const made = tagsNamed(event, 'new')[0]
    const parent = tagValue(event, 'A')
    // One parent: an existing one or a new one, never both.
    if (made && parent) return undefined
    form = {
      type: forms[0][1],
      basedOn: forms[0][2] ?? '',
      ...(made?.[1] && made[2] ? { newParent: { type: made[1], title: made[2] } } : parent ? { parent } : {}),
    }
  }
  return {
    id: event.id,
    by: event.pubkey,
    at: msOf(event),
    file: { address, id, type, team },
    answer: { ...(sets.length ? { sets } : {}), ...(form ? { form } : {}), ...(alsoBasedOn.length ? { alsoBasedOn } : {}) },
    reason,
  }
}

/** The tag a change carries, after its other tags, to accept or decline a suggestion about its file (§6.2, §6.16). */
export function suggestionMarker(suggestionId: string, marker: SuggestionMarker): string[] {
  return ['e', suggestionId, '', marker]
}

/** `change` with the marker for `suggestionId` added last. A change answers a suggestion once. */
export function answering(change: UnsignedEvent, suggestionId: string, marker: SuggestionMarker): UnsignedEvent {
  const others = change.tags.filter((t) => !(t[0] === 'e' && t[1] === suggestionId && (t[3] === 'accepts' || t[3] === 'declines')))
  return { ...change, tags: [...others, suggestionMarker(suggestionId, marker)] }
}

/** The unsigned `kind:9101` that turns a suggestion down when the file itself does not change (§6.16). */
export function buildDecline(input: { pubkey: string; suggestion: Suggestion; note?: string; createdAtMs: number }): UnsignedEvent {
  return {
    pubkey: input.pubkey,
    created_at: Math.floor(input.createdAtMs / 1000),
    kind: KIND_ASSERTION,
    tags: [
      ['h', input.suggestion.file.team],
      ['e', input.suggestion.id],
      ['t', 'suggestion'],
      ['action', 'declined'],
      ['ts', String(input.createdAtMs)],
    ],
    content: input.note?.trim() ?? '',
  }
}

/**
 * The unsigned `kind:9101` by which a suggestion's own signer takes it back
 * (§6.16). A suggestion is never deleted: the relay refuses a `kind:5` naming
 * one, so what a person answered still names something.
 */
export function buildWithdrawal(input: { pubkey: string; suggestion: Suggestion; createdAtMs: number }): UnsignedEvent | string {
  if (input.pubkey !== input.suggestion.by) return 'Only whoever suggested it takes a suggestion back.'
  return {
    pubkey: input.pubkey,
    created_at: Math.floor(input.createdAtMs / 1000),
    kind: KIND_ASSERTION,
    tags: [
      ['h', input.suggestion.file.team],
      ['e', input.suggestion.id],
      ['t', 'suggestion'],
      ['action', 'withdrawn'],
      ['ts', String(input.createdAtMs)],
    ],
    content: '',
  }
}

/**
 * The relay's refusal of a suggestion in words a person reads, for `ship` and
 * an app's own message. A reason it does not know is returned as it came.
 */
export function suggestionRefusal(reason: string): string {
  if (/^conflict: form follows\b/.test(reason)) return 'It was made into something else since, so nothing was suggested.'
  if (/the file is deleted/.test(reason)) return 'It was deleted, so nothing was suggested.'
  if (/first record is not on this relay/.test(reason)) return "It can't be found, or you can't see it any more."
  return reason
}

export type SuggestionState =
  | { state: 'accepted'; by: string; at: number; change: string }
  | { state: 'declined'; by: string; at: number }
  | { state: 'withdrawn' }
  | { state: 'replaced'; by: string }
  /**
   * `because: 'parent-lacks'` when the only reason is that the convert's parent does not offer a value it sets
   * (a milestone off the project's list): it waits again once the parent offers it (§6.16).
   */
  | { state: 'lapsed'; because?: 'parent-lacks' }
  | { state: 'waiting' }

/** What a reader knows of the file when it asks what its suggestions read as. */
export interface SuggestionContext {
  /**
   * Everything the read returned beside the suggestions: the file's changes
   * (any form's, §6.15), `kind:9101`s, `kind:5`s and the other suggestions.
   * Events that say nothing about a suggestion are ignored.
   */
  events: readonly SignedEvent[]
  /**
   * Each field's current change id on the file. A field no change has set is
   * absent, `''`, or at the file's first record (`first`): all three read as
   * "none", as a suggestion's `based on` of `''` does.
   */
  heads: ReadonlyMap<string, string>
  /** The id of the file's first record, which a field read names for a field no change has set. */
  first?: string
  /** The file is deleted: none of its suggestions is shown. */
  deleted?: boolean
  /**
   * Whether the parent a convert names cannot take it: deleted, archived, or
   * not in the suggestion's team (a convert never changes the team).
   */
  parentGone?: (address: string) => boolean
  /**
   * Whether the parent a convert names does not offer a value the suggestion
   * would set beside it, for a field its type defines by that parent (TYPES.md:
   * an issue's `milestone` is one of its project's `milestones:<id>` = `true`).
   * Such a suggestion reads lapsed only while the parent lacks it (§6.16).
   */
  parentLacks?: (address: string, field: string, value: string) => boolean
  /**
   * The company's rule for who may answer a suggestion, by accepting or by
   * saying no (TYPES.md): an answer signed by anyone else says nothing. Left
   * out, every signer's answer counts. In Osnova's workspace only a person
   * answers; an agent takes back only its own.
   */
  mayAnswer?: (pubkey: string) => boolean
}

/** The fields a change sets, each with its value: one `field` and `value`, or `set`s (§6.2). */
function fieldsSetIn(change: SignedEvent): Map<string, string> {
  const out = new Map<string, string>()
  const field = tagValue(change, 'field')
  if (field) out.set(field, tagValue(change, 'value') ?? '')
  for (const t of tagsNamed(change, 'set')) if (t[1]) out.set(t[1], t[2] ?? '')
  return out
}

/**
 * What a suggestion reads as: the first of accepted, declined, withdrawn,
 * replaced, lapsed, waiting that holds (§6.16). Only a waiting one is offered
 * for accept. An accepted one stays accepted whatever came after, and an
 * answered one stays answered when its signer takes it back.
 */
export function suggestionState(suggestion: Suggestion, context: SuggestionContext): SuggestionState {
  const { events } = context
  const mayAnswer = (e: SignedEvent) => context.mayAnswer?.(e.pubkey) ?? true

  /** Ids a `kind:5` in the read deletes, by their own signer: an undone no (§6.16, *added 2026-12-10*). */
  const undone = new Set(
    events.filter((e) => e.kind === KIND_DELETION).flatMap((e) => tagsNamed(e, 'e').map((t) => `${e.pubkey}:${t[1]}`)),
  )
  // An add that only lists a file, undone by its signer with a change that names it, was never an answer (§6.16,
  // Miky 2026-12-10): the history keeps both changes.
  const undoneAdds = listedBy(suggestion) !== undefined ? undoneChanges(events) : new Set<string>()
  const marked = (marker: SuggestionMarker) =>
    events.filter(
      (e) =>
        e.kind === KIND_CHANGE &&
        tagValue(e, 'O') === suggestion.file.id &&
        tagValue(e, 'h') === suggestion.file.team &&
        mayAnswer(e) &&
        !undoneAdds.has(`${e.pubkey}:${e.id}`) &&
        e.tags.some((t) => t[0] === 'e' && t[1] === suggestion.id && t[3] === marker),
    )
  /** A `9101` about this suggestion, filed in its team, with that action, not deleted by its signer. */
  const stated = (action: string) =>
    events.filter(
      (e) =>
        e.kind === KIND_ASSERTION &&
        // Only a no is undone so (§6.16); a withdrawal is a statement, never a deletion.
        !(action === 'declined' && undone.has(`${e.pubkey}:${e.id}`)) &&
        tagValue(e, 'h') === suggestion.file.team &&
        tagValue(e, 't') === 'suggestion' &&
        tagValue(e, 'action') === action &&
        e.tags.find((t) => t[0] === 'e' && !t[3])?.[1] === suggestion.id,
    )
  const earliest = (list: SignedEvent[]) => list.reduce<SignedEvent | undefined>((first, e) => (!first || later(first, e) ? e : first), undefined)

  // An accept is the change itself: a marker on a change that does not make
  // the suggested change says nothing, so nothing reads accepted while the
  // file never moved.
  const { sets = [], form, alsoBasedOn = [] } = suggestion.answer
  const makesIt = (change: SignedEvent) => {
    const set = fieldsSetIn(change)
    return sets.every((s) => set.get(s.field) === s.value) && (!form || set.has(FORM_FIELD))
  }
  const accept = earliest(marked('accepts').filter(makesIt))
  if (accept) return { state: 'accepted', by: accept.pubkey, at: msOf(accept), change: accept.id }

  const decline = earliest([...marked('declines'), ...stated('declined').filter(mayAnswer)])
  if (decline) return { state: 'declined', by: decline.pubkey, at: msOf(decline) }

  if (stated('withdrawn').some((e) => e.pubkey === suggestion.by)) return { state: 'withdrawn' }

  const self = events.find((e) => e.id === suggestion.id)
  // Replaced only by a newer one about the same fields (§6.16, per field since 2026-12-10): a project offered two
  // signals by one writer keeps both.
  const fieldsOf = (s: Suggestion) =>
    new Set([...(s.answer.sets ?? []).map((x) => x.field), ...(s.answer.alsoBasedOn ?? []).map((x) => x.field), ...(s.answer.form ? [FORM_FIELD] : [])])
  const mine = fieldsOf(suggestion)
  const overlaps = (e: SignedEvent) => {
    const other = suggestionOf(e)
    return other !== undefined && [...fieldsOf(other)].some((f) => mine.has(f))
  }
  const newer = events.find(
    (e) =>
      e.kind === KIND_SUGGESTION &&
      e.id !== suggestion.id &&
      e.pubkey === suggestion.by &&
      tagValue(e, 'O') === suggestion.file.id &&
      tagValue(e, 'h') === suggestion.file.team &&
      overlaps(e) &&
      (self ? later(e, self) : msOf(e) > suggestion.at || (msOf(e) === suggestion.at && e.id > suggestion.id)),
  )
  if (newer) return { state: 'replaced', by: newer.id }

  const none = (id: string) => (id === context.first ? '' : id)
  const head = (field: string) => none(context.heads.get(field) ?? '')
  const moved = [...sets, ...alsoBasedOn].some((s) => head(s.field) !== none(s.basedOn))
  const converted = form !== undefined && head(FORM_FIELD) !== none(form.basedOn)
  const parent = form?.parent
  const nowhere = parent !== undefined && context.parentGone?.(parent) === true
  const lacking = parent !== undefined && sets.some((s) => context.parentLacks?.(parent, s.field, s.value) === true)
  if (moved || converted || nowhere) return { state: 'lapsed' }
  if (lacking) return { state: 'lapsed', because: 'parent-lacks' }
  return { state: 'waiting' }
}

/** The suggestions in a read about one file, newest first, each with what it reads as. Withdrawn and replaced ones are left out. */
export function suggestionsFor(
  file: { id: string; team: string },
  context: SuggestionContext,
): { suggestion: Suggestion; state: Exclude<SuggestionState, { state: 'withdrawn' | 'replaced' }> }[] {
  const out: { suggestion: Suggestion; state: Exclude<SuggestionState, { state: 'withdrawn' | 'replaced' }> }[] = []
  if (context.deleted) return out
  for (const event of context.events) {
    const suggestion = suggestionOf(event)
    if (!suggestion || suggestion.file.id !== file.id || suggestion.file.team !== file.team) continue
    const state = suggestionState(suggestion, context)
    if (state.state === 'withdrawn' || state.state === 'replaced') continue
    out.push({ suggestion, state })
  }
  return out.sort((a, b) => b.suggestion.at - a.suggestion.at || (a.suggestion.id < b.suggestion.id ? 1 : -1))
}

/**
 * The unsigned `kind:5` that undoes a no: whoever turned the suggestion down
 * deletes their own `9101`, and the suggestion reads as if it were never
 * declined (§6.16, *added 2026-12-10*).
 */
export function buildUndoDecline(input: { pubkey: string; decline: { id: string; pubkey: string }; team: string; createdAtMs: number }): UnsignedEvent | string {
  if (input.decline.pubkey !== input.pubkey) return 'Only whoever said no can undo it.'
  return {
    pubkey: input.pubkey,
    created_at: Math.floor(input.createdAtMs / 1000),
    kind: KIND_DELETION,
    tags: [
      ['e', input.decline.id],
      ['k', String(KIND_ASSERTION)],
      ['h', input.team],
    ],
    content: '',
  }
}

const UNDOES = 'undoes'
/** `<signer>:<id>` of each change undone by a later change of its own signer, on the same field, naming it `undoes`. */
function undoneChanges(events: readonly SignedEvent[]): Set<string> {
  const byId = new Map(events.filter((e) => e.kind === KIND_CHANGE).map((e) => [e.id, e]))
  const out = new Set<string>()
  for (const e of byId.values()) {
    for (const t of tagsNamed(e, 'e')) {
      const target = t[3] === UNDOES ? byId.get(t[1]) : undefined
      if (target && target.pubkey === e.pubkey && tagValue(target, 'field') === tagValue(e, 'field') && msOf(e) >= msOf(target)) out.add(`${target.pubkey}:${target.id}`)
    }
  }
  return out
}

/**
 * The change that undoes an add: whoever listed the file takes it off again with a change that follows their entry and
 * names it `undoes` (§6.16, Miky 2026-12-10). The history keeps both; a reader reads the suggestion as waiting and the
 * list as it was before the add (`listHeads`).
 */
export function buildUndoAdd(input: { pubkey: string; add: SignedEvent; createdAtMs: number }): UnsignedEvent | string {
  if (input.add.pubkey !== input.pubkey) return 'Only whoever added it can undo it.'
  if (!tagValue(input.add, 'field')?.startsWith(LISTS) || tagValue(input.add, 'value') !== 'true') return 'Only an add to a list can be undone.'
  const drop = new Set(['value', 'ts', 'prev', 'e'])
  return {
    pubkey: input.pubkey,
    created_at: Math.floor(input.createdAtMs / 1000),
    kind: KIND_CHANGE,
    tags: [
      ...input.add.tags.filter((t) => !drop.has(t[0])),
      ['value', 'false'],
      ['ts', String(input.createdAtMs)],
      ['prev', input.add.id],
      ['e', input.add.id, '', UNDOES],
    ],
    content: '',
  }
}

/**
 * A list's current entry per `lists:<d>` field, an add and the change undoing it left out as if neither were made
 * (§6.14, §6.16): what a suggestion that the file list another is `based` on.
 */
export function listHeads(entries: readonly SignedEvent[]): Map<string, string> {
  const undone = undoneChanges(entries)
  const undoes = new Set(entries.filter((e) => e.tags.some((t) => t[0] === 'e' && t[3] === UNDOES && undone.has(`${e.pubkey}:${t[1]}`))).map((e) => e.id))
  const best = new Map<string, SignedEvent>()
  for (const e of entries) {
    const field = tagValue(e, 'field')
    if (e.kind !== KIND_CHANGE || !field?.startsWith(LISTS) || undoes.has(e.id) || undone.has(`${e.pubkey}:${e.id}`)) continue
    const was = best.get(field)
    if (!was || later(e, was)) best.set(field, e)
  }
  return new Map([...best].map(([field, e]) => [field, e.id]))
}

// ── A signal that fades for agents (§6.1) ───────────────────────────────────

/** 30 days: a signal no person marked or touched for this long fades for agents (§6.1). */
export const SIGNAL_FADE_MS = 30 * 24 * 60 * 60 * 1000

/**
 * Whether a signal fades for an agent reading it as context, now (§6.1, *added 2026-12-10*): one with sources that
 * no person marked, and that no person touched (a `1851` or `1111` on it, signed by a person) in 30 days. A person's
 * entry listing it on a file the reader can read (an app's add, §6.14) keeps it for as long as it stands, as a
 * person's mark does. `isPerson` tells a person's key from an agent's. Ask it only of a signal with sources (a mark
 * on a page): a written entry without any, such as a Journal Decision, never fades, and this does not check.
 */
export function signalFades(input: {
  /** Who marked it: its first record's signer. */
  markedBy: string
  /** When it was marked, in ms. */
  markedAt: number
  /** The changes and comments on it that the read returned. */
  touches: readonly SignedEvent[]
  /** Whether a person's add of it stands on a file this reader can read. */
  added: boolean
  isPerson: (pubkey: string) => boolean
  now: number
}): boolean {
  if (input.isPerson(input.markedBy) || input.added) return false
  const last = input.touches
    .filter((e) => (e.kind === KIND_CHANGE || e.kind === 1111) && input.isPerson(e.pubkey))
    .reduce((at, e) => Math.max(at, msOf(e)), input.markedAt)
  return input.now - last > SIGNAL_FADE_MS
}

// ── A To-do's suggestion (TYPES.md, `osnova.highlight`) ─────────────────────

const ISSUE_TYPE = 'osnova.issue'
const PROJECT_TYPE = 'osnova.project'

/** Where a To-do would go: the answers its suggestion may propose (TYPES.md). */
export type TodoPlace =
  /** `milestone`, when given, is the id of one of that project's milestones (TYPES.md, *added 2026-12-07*). */
  | { to: 'issue'; project: string; milestone?: string }
  | { to: 'new-project'; title: string }
  | { to: 'keep' }
  | { to: 'turn-down' }

/**
 * The answer for a To-do's place. `statusHead`, `formHead` and `milestoneHead` are the To-do's current `status`,
 * `form` and `milestone` changes, `''` for none; a To-do that was an issue once still has a `milestone` change.
 */
export function todoAnswer(place: TodoPlace, heads: { statusHead: string; formHead: string; milestoneHead?: string }): SuggestedAnswer {
  switch (place.to) {
    // Each place rests on both the status and the form, so whichever a person
    // answers through, the suggestion they passed over lapses.
    case 'issue':
      return {
        ...(place.milestone ? { sets: [{ field: ISSUE_MILESTONE_FIELD, value: place.milestone, basedOn: heads.milestoneHead ?? '' }] } : {}),
        form: { type: ISSUE_TYPE, basedOn: heads.formHead, parent: place.project },
        alsoBasedOn: [{ field: 'status', basedOn: heads.statusHead }],
      }
    case 'new-project':
      return {
        form: { type: ISSUE_TYPE, basedOn: heads.formHead, newParent: { type: PROJECT_TYPE, title: place.title } },
        alsoBasedOn: [{ field: 'status', basedOn: heads.statusHead }],
      }
    case 'keep':
      return {
        sets: [{ field: 'status', value: 'open', basedOn: heads.statusHead, stage: 'accepted' }],
        alsoBasedOn: [{ field: FORM_FIELD, basedOn: heads.formHead }],
      }
    case 'turn-down':
      return {
        sets: [{ field: 'status', value: 'rejected', basedOn: heads.statusHead, stage: 'dropped' }],
        alsoBasedOn: [{ field: FORM_FIELD, basedOn: heads.formHead }],
      }
  }
}

/** The place a To-do's suggestion proposes, or `undefined` for an answer this reader does not know: shown by its reason alone, with no accept. */
export function todoPlaceOf(answer: SuggestedAnswer): TodoPlace | undefined {
  const sets = answer.sets ?? []
  const form = answer.form
  if (form && sets.length === 0 && form.type === ISSUE_TYPE) {
    if (form.newParent?.type === PROJECT_TYPE) return { to: 'new-project', title: form.newParent.title }
    if (form.parent?.startsWith('30850:')) return { to: 'issue', project: form.parent }
    return undefined
  }
  // Into one of the project's milestones: the convert into an existing project and one `milestone` set beside it,
  // never with a new project, which has none. Any other tag beside them makes it an answer this reader does not know.
  if (form && sets.length === 1 && form.type === ISSUE_TYPE && !form.newParent && form.parent?.startsWith('30850:')) {
    const [set] = sets
    if (set.field === ISSUE_MILESTONE_FIELD && set.value && !set.stage) return { to: 'issue', project: form.parent, milestone: set.value }
    return undefined
  }
  if (!form && sets.length === 1 && sets[0].field === 'status') {
    if (sets[0].value === 'open' && sets[0].stage === 'accepted') return { to: 'keep' }
    if (sets[0].value === 'rejected' && sets[0].stage === 'dropped') return { to: 'turn-down' }
  }
  return undefined
}
