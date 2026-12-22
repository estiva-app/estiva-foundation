/**
 * The forms of an action this library reads (SPEC §7.3), checked in one place.
 *
 * A declaration is JSON, so each part's type is checked: what is not one of these forms has no form, and an action
 * with no form is neither offered nor built. The check never throws, so one malformed action costs its
 * manifest nothing but itself.
 *
 * | form | what it writes |
 * | --- | --- |
 * | `deletion` | the `deleted` change of a file, for an older listing that declares it as a `kind:5` |
 * | `creation` | a first record of a kind an app makes files of, or the protocol's own conversation in a team |
 * | `change` | a `kind:1851` on a file, setting one of its fields |
 * | `comment` | a NIP-22 `kind:1111` saying what the person typed |
 *
 * Decided in the order the builder branches in, so what is checked is what is built.
 */
import { FILE_KINDS } from '@estiva-app/protocol'
import type { ManifestAction } from './projection.js'

const KIND_DELETION = 5
const KIND_MESSAGE = 9
const KIND_COMMENT = 1111
const KIND_FILE_CHANGE = 1851
const KIND_NAMED_FILE = 30852
const KIND_TEAM = 39000

export type ActionForm = 'deletion' | 'creation' | 'change' | 'comment'

/** What of a manifest decides an action's form, beside the action. */
export interface FormContext {
  records?: unknown
  vocabularies?: unknown
}

/**
 * The kinds an action may create. Not a named type (`30852`): its first record is a `k` and its values in `set` tags
 * (SPEC §6.1), which no declaration can say yet.
 */
const CREATED_KINDS: readonly number[] = FILE_KINDS.filter((kind) => kind !== KIND_NAMED_FILE)

/**
 * A property's name is the tag it is written to (SPEC §7.3): two characters or more, so never a tag a relay indexes.
 * One whose `target` is `content` writes no tag, so its name is only its own.
 */
const PROPERTY_NAME = /^[A-Za-z][A-Za-z0-9._-]+$/

/** Tags the protocol, or a relay, gives a meaning on an event: never a property's. */
const PROTOCOL_TAGS: ReadonlySet<string> = new Set([
  'actor', 'auth', 'based', 'block', 'broadcast', 'buzz-channel', 'company', 'content-format', 'delegate', 'delegation', 'embed',
  'emoji', 'expiration', 'field', 'form', 'from', 'front', 'front-of', 'imeta', 'link-preview', 'member', 'message', 'of',
  'part', 'prev', 'private', 'proxy', 'quote', 'relay', 'role', 'service', 'set', 'stage', 'ts', 'ttl', 'urgent', 'value',
  'visibility', 'writers',
])

const objectOf = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined

/** A list of options under its own name, each with a value and a label to show; or none under that name. */
function vocabularyIsReadable(name: unknown, vocabularies: unknown): boolean {
  if (name === undefined) return true
  if (typeof name !== 'string') return false
  if (vocabularies !== undefined && !objectOf(vocabularies)) return false
  const all = objectOf(vocabularies)
  if (!all || !Object.hasOwn(all, name)) return !(name in {})
  const options = all[name]
  return Array.isArray(options) && options.every((one) => typeof objectOf(one)?.value === 'string' && typeof objectOf(one)?.label === 'string')
}

/** How an app orders its changes, when it says: a list of names. */
const orderIsReadable = (records: unknown): boolean => {
  const order = objectOf(records)?.order
  return order === undefined || (Array.isArray(order) && order.every((one) => typeof one === 'string'))
}

/** A file's change is written in the protocol's own tags (SPEC §6.2). An app that says nothing is refused by the builder, with its own words. */
function writesFileChanges(records: unknown): boolean {
  if (records === undefined) return true
  const rule = objectOf(records)
  return (
    !!rule &&
    rule.changeKind === KIND_FILE_CHANGE &&
    rule.targetTag === 'a' &&
    rule.fieldTag === 'field' &&
    rule.valueTag === 'value' &&
    orderIsReadable(records)
  )
}

/**
 * A field an app may name: not `form`, which says what type a file is (SPEC §6.15), and none with a `:`, which is how
 * the protocol names a field of its own, one per person, file or milestone (§6.14, §11.8, TYPES.md).
 */
const isAppField = (field: unknown): field is string => typeof field === 'string' && field !== '' && field !== 'form' && !field.includes(':')

/** A person is picked from the people, never from options a listing names (SPEC §7.3, `type: "pubkey"`). */
const personHasNoOptions = (input: Record<string, unknown>): boolean => input.type !== 'pubkey' || input.enum === undefined

function propertyIsReadable(name: string, declared: unknown, vocabularies: unknown): boolean {
  const spec = objectOf(declared)
  return (
    !!spec &&
    PROPERTY_NAME.test(name) &&
    (spec.target === 'content' || !PROTOCOL_TAGS.has(name.toLowerCase())) &&
    personHasNoOptions(spec) &&
    vocabularyIsReadable(spec.enum, vocabularies)
  )
}

/** The properties a form needs filled: names it declares, or none said. */
const requiredIsReadable = (required: unknown, properties: Record<string, unknown>): boolean =>
  required === undefined || (Array.isArray(required) && required.every((name) => typeof name === 'string' && Object.hasOwn(properties, name)))

/** The protocol's own "Start a conversation" in a team (SPEC §3.2), whoever's manifest holds it: one text, as typed. */
function startsAConversation(emits: Record<string, unknown>, properties: Record<string, unknown>, kind: number): boolean {
  const message = objectOf(properties.message)
  return (
    kind === KIND_TEAM &&
    emits.kind === KIND_MESSAGE &&
    emits.setTag === undefined &&
    emits.placement === undefined &&
    emits.listed === undefined &&
    Object.keys(properties).length === 1 &&
    message?.target === 'content' &&
    message.enum === undefined &&
    message.type !== 'pubkey'
  )
}

/** Which of the forms an action takes on a `kind`, or undefined when it takes none. */
export function actionFormOf(declared: unknown, kind: number, context: FormContext): ActionForm | undefined {
  const action = objectOf(declared)
  const emits = objectOf(action?.emits)
  if (!action || !emits || typeof action.id !== 'string' || typeof action.label !== 'string') return undefined
  if (action.description !== undefined && typeof action.description !== 'string') return undefined
  const input = action.input === undefined ? {} : objectOf(action.input)
  if (!input) return undefined
  const { records, vocabularies } = context

  if (emits.kind === KIND_DELETION && FILE_KINDS.includes(kind)) return writesFileChanges(records) ? 'deletion' : undefined

  if (input.type === 'object' && input.properties) {
    const properties = objectOf(input.properties)
    if (!properties || !requiredIsReadable(input.required, properties)) return undefined
    if (startsAConversation(emits, properties, kind)) return 'creation'
    const made =
      CREATED_KINDS.includes(emits.kind as number) &&
      (emits.setTag === undefined || emits.setTag === 'a') &&
      Object.entries(properties).every(([name, spec]) => propertyIsReadable(name, spec, vocabularies))
    return made ? 'creation' : undefined
  }

  if (!personHasNoOptions(input) || !vocabularyIsReadable(input.enum, vocabularies)) return undefined

  if (emits.field) {
    return emits.kind === KIND_FILE_CHANGE && FILE_KINDS.includes(kind) && isAppField(emits.field) && writesFileChanges(records) ? 'change' : undefined
  }

  // A comment is the person's own words, so it has no options to choose them from.
  return emits.kind === KIND_COMMENT && emits.scope === 'address' && input.enum === undefined && input.type !== 'pubkey' && orderIsReadable(records) ? 'comment' : undefined
}

/** The actions of a manifest that are at least shaped as one, so a reader may look at what each emits. */
export function readableActions(actions: unknown): ManifestAction[] {
  return Array.isArray(actions) ? actions.filter((one) => typeof objectOf(one)?.id === 'string' && !!objectOf(objectOf(one)?.emits)) : []
}
