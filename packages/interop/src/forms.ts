/**
 * A file across the forms it has had — SPEC §6.15.
 *
 * A convert keeps a file's id and gives it another first record, a *form*, of
 * another type; the `form` field names the one that is current. Every change
 * and comment stays signed on the form that was current when it was written,
 * so a change's `a` may name an earlier form. A reader groups a file by its
 * id, takes the current form from the `form` field, and counts every change
 * of every form toward that one file. Readers never map values between types:
 * the convert wrote them.
 *
 * A file with one form reads exactly as before: its address is its file.
 *
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-file-converts-in-place-keeps-every-form-it-has-had-and-can-be-turned-back.md
 */
import { FILE_KINDS, fileIdOf, type SignedEvent } from '@estiva-app/protocol'

/** The field whose value is the address of a file's current form (§6.15). */
export const FORM_FIELD = 'form'

/** The change event every Estiva app writes (SPEC §6.2). */
const KIND_CHANGE = 1851

const tagValue = (event: { tags: string[][] }, name: string) => event.tags.find((t) => t[0] === name)?.[1]

/** When a change happened, in ms, by §6.3's order. */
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

/** Earlier as a first record: `created_at`, then the lower id. */
const earlier = (a: SignedEvent, b: SignedEvent) => a.created_at < b.created_at || (a.created_at === b.created_at && a.id < b.id)

/** The file's id in an address of a file kind (§6.1); any other record with that `d` is no form of it. */
function formIdOf(address: string): string | undefined {
  return FILE_KINDS.includes(Number(address.split(':', 1)[0])) ? fileIdOf(address) : undefined
}

/** A file's key: its id and team, since every form carries both (§6.15); a file with no team, or no id, is its address. */
function keyOf(id: string | undefined, team: string | undefined, address: string): string {
  return id !== undefined && team ? `${id}\u0000${team}` : address
}

/** What a set of events says of the files they hold, form by form. */
export interface Forms {
  /**
   * The address a first record is drawn as: its file's current form when it
   * is any of its forms; `undefined` when its file's current form is not
   * among the events (the file is another type now).
   */
  fileOf(address: string): string | undefined
  /** Every form of the file at `address` that the events hold, its first form first. */
  formsOf(address: string): SignedEvent[]
  /**
   * The address of the file a change counts toward: its `a` when that is a
   * file the events hold, else the current form of the file holding the id
   * its `a` names, in its team. `undefined` when the events hold neither.
   */
  targetOf(change: SignedEvent, a?: string): string | undefined
}

/**
 * The forms of each file in `roots` (one first record per address, as the
 * caller collapsed them), and which is current, from the newest `form` change
 * among `events`. A file whose newest `form` change names a form the events
 * do not hold is drawn as nothing: it is that other type now, and a reader
 * that wants it reads the file by its id (`#d` across the file kinds).
 */
export function formsIn(roots: ReadonlyMap<string, SignedEvent>, events: readonly SignedEvent[]): Forms {
  const groups = new Map<string, { forms: SignedEvent[]; addresses: string[]; current?: string; formChange?: SignedEvent }>()
  const keyOfRoot = new Map<string, string>()
  for (const [address, root] of roots) {
    const key = keyOf(formIdOf(address), tagValue(root, 'h'), address)
    keyOfRoot.set(address, key)
    const group = groups.get(key)
    if (group) {
      group.forms.push(root)
      group.addresses.push(address)
    } else groups.set(key, { forms: [root], addresses: [address] })
  }
  // The newest `form` change of each file the roots hold, by the file's id and team.
  for (const event of events) {
    if (event.kind !== KIND_CHANGE) continue
    const form = event.tags.find((t) => t[0] === 'set' && t[1] === FORM_FIELD)
    if (!form || typeof form[2] !== 'string') continue
    const a = tagValue(event, 'a') ?? ''
    const id = formIdOf(a)
    const O = tagValue(event, 'O')
    if (id === undefined || (O !== undefined && O !== id)) continue
    const group = groups.get(keyOf(id, tagValue(event, 'h'), a))
    if (group && (!group.formChange || later(event, group.formChange))) group.formChange = event
  }
  for (const group of groups.values()) {
    const order = group.forms.map((root, i) => ({ root, address: group.addresses[i] })).sort((x, y) => (earlier(x.root, y.root) ? -1 : 1))
    group.forms = order.map((o) => o.root)
    group.addresses = order.map((o) => o.address)
    const named = group.formChange?.tags.find((t) => t[0] === 'set' && t[1] === FORM_FIELD)?.[2]
    // No `form` change: the first form. One naming a form held here: that one. Else: not here.
    group.current = named === undefined || named === '' ? group.addresses[0] : group.addresses.includes(named) ? named : undefined
  }
  const groupOfAddress = (address: string) => {
    const key = keyOfRoot.get(address)
    return key === undefined ? undefined : groups.get(key)
  }
  return {
    fileOf(address) {
      return groupOfAddress(address)?.current
    },
    formsOf(address) {
      return groupOfAddress(address)?.forms ?? []
    },
    targetOf(change, a = tagValue(change, 'a')) {
      if (a === undefined) return undefined
      const held = groupOfAddress(a)
      if (held) return held.current
      const id = formIdOf(a)
      if (id === undefined) return undefined
      // The relay takes a change only on a first record it holds (§6.2), so an
      // `a` with the file's id names one of its forms, here or not.
      return groups.get(keyOf(id, tagValue(change, 'h'), a))?.current
    },
  }
}
