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

/** A suggestion about a file (SPEC §6.16). */
export const KIND_SUGGESTION = 1853
/** The change every app writes (SPEC §6.2). */
const KIND_CHANGE = 1851
/** A statement about another event (SPEC §6.4); with `t` = `suggestion` it turns one down. */
const KIND_ASSERTION = 9101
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
    if (!t[1] || t.length < 3) return undefined
    const stage = stages.get(t[1])
    sets.push({ field: t[1], value: t[2], basedOn: t[3] ?? '', ...(stage ? { stage } : {}) })
  }
  const forms = tagsNamed(event, 'form')
  if (forms.length > 1 || (forms.length === 0 && sets.length === 0)) return undefined
  let form: SuggestedForm | undefined
  if (forms.length === 1) {
    if (!forms[0][1]) return undefined
    const made = tagsNamed(event, 'new')[0]
    const parent = tagValue(event, 'A')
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
    answer: { ...(sets.length ? { sets } : {}), ...(form ? { form } : {}) },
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

export type SuggestionState =
  | { state: 'withdrawn' }
  | { state: 'accepted'; by: string; at: number; change: string }
  | { state: 'declined'; by: string; at: number }
  | { state: 'replaced'; by: string }
  | { state: 'lapsed' }
  | { state: 'waiting' }

/** What a reader knows of the file when it asks what its suggestions read as. */
export interface SuggestionContext {
  /**
   * Everything the read returned beside the suggestions: the file's changes
   * (any form's, §6.15), `kind:9101`s, `kind:5`s and the other suggestions.
   * Events that say nothing about a suggestion are ignored.
   */
  events: readonly SignedEvent[]
  /** Each field's current change id on the file, `''` or absent for a field no change has set. */
  heads: ReadonlyMap<string, string>
  /** Whether the parent a convert names can no longer take it: deleted or archived. */
  parentGone?: (address: string) => boolean
}

/**
 * What a suggestion reads as: the first of withdrawn, accepted, declined,
 * replaced, lapsed, waiting that holds (§6.16). Only a waiting one is offered
 * for accept. An accepted one stays accepted whatever came after.
 */
export function suggestionState(suggestion: Suggestion, context: SuggestionContext): SuggestionState {
  const { events } = context
  const withdrawn = events.some(
    (e) => e.kind === KIND_DELETION && e.pubkey === suggestion.by && e.tags.some((t) => t[0] === 'e' && t[1] === suggestion.id),
  )
  if (withdrawn) return { state: 'withdrawn' }

  const marked = (marker: SuggestionMarker) =>
    events.filter(
      (e) =>
        e.kind === KIND_CHANGE &&
        tagValue(e, 'O') === suggestion.file.id &&
        tagValue(e, 'h') === suggestion.file.team &&
        e.tags.some((t) => t[0] === 'e' && t[1] === suggestion.id && t[3] === marker),
    )
  const earliest = (list: SignedEvent[]) => list.reduce<SignedEvent | undefined>((first, e) => (!first || later(first, e) ? e : first), undefined)

  const accept = earliest(marked('accepts'))
  if (accept) return { state: 'accepted', by: accept.pubkey, at: msOf(accept), change: accept.id }

  const declines = [
    ...marked('declines'),
    ...events.filter(
      (e) =>
        e.kind === KIND_ASSERTION &&
        tagValue(e, 'h') === suggestion.file.team &&
        tagValue(e, 't') === 'suggestion' &&
        tagValue(e, 'action') === 'declined' &&
        e.tags.find((t) => t[0] === 'e' && !t[3])?.[1] === suggestion.id,
    ),
  ]
  const decline = earliest(declines)
  if (decline) return { state: 'declined', by: decline.pubkey, at: msOf(decline) }

  const self = events.find((e) => e.id === suggestion.id)
  const newer = events.find(
    (e) =>
      e.kind === KIND_SUGGESTION &&
      e.id !== suggestion.id &&
      e.pubkey === suggestion.by &&
      tagValue(e, 'O') === suggestion.file.id &&
      tagValue(e, 'h') === suggestion.file.team &&
      suggestionOf(e) !== undefined &&
      (self ? later(e, self) : msOf(e) > suggestion.at || (msOf(e) === suggestion.at && e.id > suggestion.id)),
  )
  if (newer) return { state: 'replaced', by: newer.id }

  const head = (field: string) => context.heads.get(field) ?? ''
  const moved = (suggestion.answer.sets ?? []).some((s) => head(s.field) !== s.basedOn)
  const form = suggestion.answer.form
  const converted = form !== undefined && head(FORM_FIELD) !== form.basedOn
  const nowhere = form?.parent !== undefined && context.parentGone?.(form.parent) === true
  if (moved || converted || nowhere) return { state: 'lapsed' }
  return { state: 'waiting' }
}

/** The suggestions in a read about one file, newest first, each with what it reads as. Withdrawn and replaced ones are left out. */
export function suggestionsFor(
  file: { id: string; team: string },
  context: SuggestionContext,
): { suggestion: Suggestion; state: Exclude<SuggestionState, { state: 'withdrawn' | 'replaced' }> }[] {
  const out: { suggestion: Suggestion; state: Exclude<SuggestionState, { state: 'withdrawn' | 'replaced' }> }[] = []
  for (const event of context.events) {
    const suggestion = suggestionOf(event)
    if (!suggestion || suggestion.file.id !== file.id || suggestion.file.team !== file.team) continue
    const state = suggestionState(suggestion, context)
    if (state.state === 'withdrawn' || state.state === 'replaced') continue
    out.push({ suggestion, state })
  }
  return out.sort((a, b) => b.suggestion.at - a.suggestion.at || (a.suggestion.id < b.suggestion.id ? 1 : -1))
}

// ── A To-do's suggestion (TYPES.md, `osnova.highlight`) ─────────────────────

const ISSUE_TYPE = 'osnova.issue'
const PROJECT_TYPE = 'osnova.project'

/** Where a To-do would go: the answers its suggestion may propose (TYPES.md). */
export type TodoPlace =
  | { to: 'issue'; project: string }
  | { to: 'new-project'; title: string }
  | { to: 'keep' }
  | { to: 'turn-down' }

/** The answer for a To-do's place. `statusHead` and `formHead` are the To-do's current `status` and `form` changes, `''` for none. */
export function todoAnswer(place: TodoPlace, heads: { statusHead: string; formHead: string }): SuggestedAnswer {
  switch (place.to) {
    case 'issue':
      return { form: { type: ISSUE_TYPE, basedOn: heads.formHead, parent: place.project } }
    case 'new-project':
      return { form: { type: ISSUE_TYPE, basedOn: heads.formHead, newParent: { type: PROJECT_TYPE, title: place.title } } }
    case 'keep':
      return { sets: [{ field: 'status', value: 'open', basedOn: heads.statusHead, stage: 'accepted' }] }
    case 'turn-down':
      return { sets: [{ field: 'status', value: 'rejected', basedOn: heads.statusHead, stage: 'dropped' }] }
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
  if (!form && sets.length === 1 && sets[0].field === 'status') {
    if (sets[0].value === 'open' && sets[0].stage === 'accepted') return { to: 'keep' }
    if (sets[0].value === 'rejected' && sets[0].stage === 'dropped') return { to: 'turn-down' }
  }
  return undefined
}
