/**
 * Who `@` and `!@` offer in a comment box — one list of people in every app
 * (PEEKM-6; Miky, 20 October: "There is one set of people").
 *
 * The workspace's people are two relay facts: the relay's NIP-43 roster
 * (`kind:13534`, one `member` tag per admitted key) and each key's profile
 * (`kind:0`). `@` offers the roster's keys that have a named profile, agents
 * included (mentioning one is how you ask it something), never the viewer,
 * by name. A roster key with no named profile is left out: the roster also
 * lists keys that are not people (an app's manifest key), and a shortened key
 * is nobody a person can pick.
 *
 * Each app still reads the events its own way; this only maps them, so the
 * same events give the same list, in the same order, everywhere.
 *
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-conversation-is-one-shared-thing-and-only-its-colours-are-the-apps.md
 */
import { parseProfile } from '@estiva-app/protocol'

/** NIP-43's relay membership list. */
export const KIND_MEMBERSHIP_LIST = 13534

/** A named profile: what `@`'s row draws, and what a mention of the key reads as. */
export interface NamedProfile {
  pubkey: string
  name: string
  picture?: string
  /** NIP-24's `bot: true`, an agent's profile. Present only when true. */
  bot?: true
  /** The agent's owner, verified from its profile's NIP-OA tag (PEE-79). */
  owner?: string
}

type ProfileEvent = { kind: number; pubkey: string; created_at: number; content: string; id?: string; tags?: string[][] }

/**
 * The keys whose messages count as `me`'s own: the agents `me` owns, by the
 * verified NIP-OA tag on each agent's profile (PEE-79). Feed it to a judge's
 * `mine`. Empty without a viewer.
 *
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/an-agents-profile-says-whose-it-is.md
 */
export function ownAgentsOf(profiles: Iterable<{ pubkey: string; owner?: string }>, me: string | null | undefined): Set<string> {
  const out = new Set<string>()
  if (!me) return out
  for (const p of profiles) if (p.owner === me && p.pubkey !== me) out.add(p.pubkey)
  return out
}

/**
 * Who a key works for: the owner its profile names by its verified NIP-OA tag
 * (§6.5), or undefined. A file or place an agent creates has that person in it
 * from the same second, as its author (§11.8, THEJ-2).
 *
 * why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/an-agents-owner-is-a-member-of-the-files-their-agent-writes.md
 */
export type OwnerOf = (author: string) => string | undefined

/**
 * Whom a key stands for in a membership fold (§11.8): a person (or `undefined`,
 * read as the key itself), the person an agent works for, or `null` for nobody,
 * an agent whose profile names no person. Both {@link OwnerOf} and
 * `personOfFrom`'s `PersonOf` are one; `personOfFrom` also knows the ownerless.
 */
export type StandsFor = (key: string) => string | null | undefined

/** {@link OwnerOf} from profiles as {@link namedProfilesOf} or protocol's `parseProfile` read them: every agent's owner. */
export function ownersOf(profiles: Iterable<{ pubkey: string; owner?: string }>): OwnerOf {
  const owners = new Map<string, string>()
  for (const p of profiles) if (p.owner && p.owner !== p.pubkey) owners.set(p.pubkey, p.owner)
  return (author) => owners.get(author)
}

/** {@link OwnerOf} for one viewer: `me` owns each of `agents` ({@link ownAgentsOf}), and nobody else is known. */
export function ownerOfAgents(me: string | null | undefined, agents: ReadonlySet<string> | undefined): OwnerOf {
  return (author) => (me && author !== me && agents?.has(author) ? me : undefined)
}
type RosterEvent = { kind: number; created_at: number; tags: string[][]; id?: string }

/** Newer first; on the same second, the lowest id (NIP-01), so every app picks the same one whatever order its events came in. */
function newerFirst(a: { created_at: number; id?: string }, b: { created_at: number; id?: string }): number {
  return b.created_at - a.created_at || (a.id ?? '').localeCompare(b.id ?? '')
}

/**
 * Every named profile, newest `kind:0` per key, as protocol's `parseProfile`
 * reads one. Not narrowed to the roster: this answers "what is this key
 * called", which a mention of the viewer, or of someone who has left, still
 * needs answered.
 */
export function namedProfilesOf(events: readonly ProfileEvent[]): Map<string, NamedProfile> {
  const newest = new Map<string, ProfileEvent>()
  for (const e of events) {
    if (e.kind !== 0) continue
    const seen = newest.get(e.pubkey)
    if (!seen || newerFirst(e, seen) < 0) newest.set(e.pubkey, e)
  }
  const out = new Map<string, NamedProfile>()
  for (const [pubkey, event] of newest) {
    const { displayName, picture, bot, owner } = parseProfile(event)
    const name = displayName?.trim() ? displayName : undefined
    if (!name) continue
    out.set(pubkey, { pubkey, name, ...(picture ? { picture } : {}), ...(bot ? { bot } : {}), ...(owner ? { owner } : {}) })
  }
  return out
}

/** The newest roster's members, or `null` when the relay keeps no roster. */
export function rosterOf(events: readonly RosterEvent[]): Set<string> | null {
  const roster = events.filter((e) => e.kind === KIND_MEMBERSHIP_LIST).sort(newerFirst)[0]
  if (!roster) return null
  return new Set(roster.tags.filter((t) => (t[0] === 'member' || t[0] === 'p') && /^[0-9a-f]{64}$/.test(t[1] ?? '')).map((t) => t[1]))
}

/** By name, ignoring case and accents: "anna" sits beside "Anna", "Émile" beside "Emile". */
export function byName(a: { name: string }, b: { name: string }): number {
  return a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
}

/**
 * Whom `@` and `!@` offer: the named profiles on the roster, and each listed
 * person's own agent beside them, never the viewer, by name. With no roster (a
 * relay that keeps none), every named profile given.
 *
 * An agent is in the company through its person and has no entry of its own
 * on the roster (SPEC §2.1), yet mentioning it is how a person asks it
 * something: it is offered while the owner its profile's checked NIP-OA tag
 * names ({@link NamedProfile.owner}) is listed, and leaves with them.
 */
// why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-persons-agent-is-in-the-company-through-its-person-and-holds-no-workspace-role.md
export function mentionablePeople<P extends { pubkey: string; name: string; owner?: string }>(
  profiles: Iterable<P>,
  roster: ReadonlySet<string> | null,
  me: string | null | undefined,
): P[] {
  return [...profiles].filter((p) => p.pubkey !== me && p.name.trim() !== '' && (!roster || listedOrBesideListed(p, roster))).sort(byName)
}

/**
 * The roster with each listed person's own agent added: the keys `@` offers,
 * for an app that resolves names by key (Ship). `profiles` are the named
 * profiles read, as {@link namedProfilesOf} gives them.
 */
export function withAgentsOf(roster: ReadonlySet<string>, profiles: Iterable<{ pubkey: string; owner?: string }>): Set<string> {
  const out = new Set(roster)
  for (const p of profiles) if (listedOrBesideListed(p, roster)) out.add(p.pubkey)
  return out
}

function listedOrBesideListed(p: { pubkey: string; owner?: string }, roster: ReadonlySet<string>): boolean {
  return roster.has(p.pubkey) || (p.owner !== undefined && p.owner !== p.pubkey && roster.has(p.owner))
}
