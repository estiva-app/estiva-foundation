/**
 * A mention in a file's text — SPEC §11.8 *A mention in a file's text*.
 *
 * A file's text (its root's content, or a prose field's value, §7.3) is not a
 * message: a save of it carries no `p` for the people it names (§13.1). What
 * adds a person is the membership change the writer signs when its save names
 * them and the version it edited from did not, the same Add a Members button
 * writes. A typo fix names nobody new, so it writes nothing, and a person who
 * left stays out. Being added shows no unread by itself.
 *
 * The writer compares the two versions it holds, the one it loaded and the one
 * it saves; nothing is kept between edits. Leaf, Ship, Peek's panel and the
 * agent's description writes all use {@link mentionAddsFor}.
 *
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-mention-in-a-files-text-adds-the-person-with-no-unread.md
 */
import {
  BLOCK_DOCUMENT_FORMAT,
  markersToInlineNodes,
  parseBlockDocument,
  type Block,
  type BlockDocument,
  type InlineTextNode,
  type UnsignedEvent,
} from '@estiva-app/protocol'
import { buildMembershipChange } from './membership.js'
import { MAX_MENTIONED_PEOPLE, peopleNamedInBody } from './strength.js'

/**
 * One version of a file's text: what goes in the event's content (or a
 * change's `value`), and its `content-format` tag. A block document may be
 * passed parsed. With no `format`, a string is §13.2 marker text.
 */
export interface FileText {
  content: string | BlockDocument
  format?: string
}

const isInlineRun = (content: unknown): content is InlineTextNode[] =>
  Array.isArray(content) && content.every((n) => typeof n === 'object' && n !== null && (n as { type?: unknown }).type === 'text')

/** A `reference` mark's `uri`, when the mark is well formed; somebody else's JSON may hold `"attrs": null`. */
function referenceUri(node: InlineTextNode): string | undefined {
  const attrs = (node.marks?.find((m) => m.type === 'reference') as { attrs?: unknown } | undefined)?.attrs
  const uri = attrs && typeof attrs === 'object' ? (attrs as { uri?: unknown }).uri : undefined
  return typeof uri === 'string' && uri !== '' ? uri : undefined
}

function namedInBlocks(blocks: readonly Block[], out: Set<string>): void {
  for (const block of blocks) {
    // A code block's text is code, not prose (§13.1): a key in it names nobody.
    if (block.type === 'codeBlock' || !Array.isArray(block.content)) continue
    if (!isInlineRun(block.content)) {
      namedInBlocks(block.content as Block[], out)
      continue
    }
    namedInRuns(block.content, out)
  }
}

/** Only a `reference` mark names a person (§13.1); a bare key in a run's text is text, as a reader draws it. */
function namedInRuns(nodes: readonly InlineTextNode[], out: Set<string>): void {
  for (const node of nodes) {
    if (node.marks?.some((m) => m.type === 'code')) continue
    const uri = referenceUri(node)
    if (uri) for (const person of peopleNamedInBody(uri)) out.add(person)
  }
}

/**
 * The people a version of a file's text names by `nostr:npub…`: a `reference`
 * mark in a block document (§13.3), or the URI itself in marker text (§13.2).
 * A bare key in a document's plain run, a run marked `code`, and a code block
 * name nobody.
 */
export function peopleNamedInText(text: FileText): Set<string> {
  const out = new Set<string>()
  let doc: BlockDocument | undefined
  if (typeof text.content !== 'string') doc = text.content
  else if (text.format === BLOCK_DOCUMENT_FORMAT) {
    try {
      doc = parseBlockDocument(text.content)
    } catch {
      // A tag that lies about its content: read the string as marker text, as a message is read.
    }
  }
  if (doc) namedInBlocks(doc.content, out)
  // Marker text through §13.2's own parse, so a key inside `code` stays code.
  else if (typeof text.content === 'string') namedInRuns(markersToInlineNodes(text.content), out)
  return out
}

/**
 * The people `saved` names and `editedFrom` did not, in the order `saved`
 * names them. `editedFrom` is `null` for a creation, which is edited from
 * nothing. Each named key is read through `personOf` first, so the answer is
 * people, not keys: an agent's key gives its person, and a person named in
 * either version by their own key or their agent's counts as named there.
 */
export function newlyNamedPeople(saved: FileText, editedFrom: FileText | null, personOf: PersonOf = (key) => key): string[] {
  const persons = (text: FileText) => {
    const out = new Set<string>()
    for (const key of peopleNamedInText(text)) {
      const person = personOf(key)
      if (person) out.add(person)
    }
    return out
  }
  const before = editedFrom ? persons(editedFrom) : new Set<string>()
  return [...persons(saved)].filter((person) => !before.has(person))
}

/**
 * Who a key named in a file's text stands for (§11.8): a person stands for
 * themselves, a person's own agent for its person, and a key that is nobody's
 * — an agent whose profile names no person, such as the relay's own — for
 * nobody (`null`).
 *
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/naming-a-persons-agent-places-its-person.md
 */
export type PersonOf = (key: string) => string | null

/**
 * {@link PersonOf} from profiles as `namedProfilesOf` or protocol's
 * `parseProfile` read them: every agent with a verified owner stands for that
 * owner, a `bot` with none for nobody. A key whose profile the writer does not
 * hold is read as a person; the relay refuses the Add if it is an agent.
 */
export function personOfFrom(profiles: Iterable<{ pubkey: string; bot?: boolean; owner?: string }>): PersonOf {
  const stands = new Map<string, string | null>()
  for (const p of profiles) {
    if (p.owner && p.owner !== p.pubkey) stands.set(p.pubkey, p.owner)
    else if (p.bot) stands.set(p.pubkey, null)
  }
  return (key) => (stands.has(key) ? (stands.get(key) as string | null) : key)
}

/**
 * The membership changes a save of a file's text writes beside itself
 * (§11.8): one Add (`member:<P>` = `true`) for each person `saved` names and
 * `editedFrom` did not, signed by `writer`, at most
 * {@link MAX_MENTIONED_PEOPLE}. None for the writer, whose own Add would be a
 * Join, and none when nobody is named anew — a typo fix writes nothing.
 *
 * Naming a person's agent adds its person and never the agent, and "anew" is
 * by person, so somebody who left stays out when the text swaps their name for
 * their agent's ({@link PersonOf}). Naming the writer's own agent adds nobody.
 * Without `personOf` every key is read as a person.
 *
 * The save itself carries no `p` for these people (§13.1). Publish each Add
 * with the save; an Add the relay refuses is the person not being told, and is
 * surfaced like any failed write (C9).
 */
export function mentionAddsFor(
  writer: string,
  createdAtMs: number,
  args: {
    file: string
    folder: string
    saved: FileText
    editedFrom: FileText | null
    /** A named-type file's type, the `k` of its first record (§6.2). */ type?: string
    /** Who each named key stands for; {@link personOfFrom} over the profiles the writer holds. */ personOf?: PersonOf
  },
): UnsignedEvent[] {
  return newlyNamedPeople(args.saved, args.editedFrom, args.personOf)
    .filter((person) => person !== writer)
    .slice(0, MAX_MENTIONED_PEOPLE)
    .map((person) => buildMembershipChange(writer, createdAtMs, { file: args.file, folder: args.folder, person, member: true, ...(args.type !== undefined ? { type: args.type } : {}) }))
}
