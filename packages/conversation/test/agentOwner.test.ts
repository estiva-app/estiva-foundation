/*
  SPEC §11.8 — the person an agent works for is in what the agent creates (THEJ-2).
  why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/an-agents-owner-is-a-member-of-the-files-their-agent-writes.md
*/
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { SignedEvent } from '@estiva-app/protocol'
// A namespace import, so the cases that only pass an owner to functions that existed before fail on
// their assertions against the code before THEJ-2, not on a missing export.
import * as conv from '../dist/index.js'

const { buildMembershipChange, foldMemberships, followingOf, membersOf, membershipJudges, membershipOf, membershipQueries, namedProfilesOf, placeListing, streamTermsOf, HORIZON_SECONDS } = conv
const AGENT_FILES_HORIZON_SECONDS = 30 * 24 * 60 * 60

const MIKY = 'a'.repeat(64)
const CLAUDE = 'c'.repeat(64)
const KATERINA = 'b'.repeat(64)
const STRAY = 'd'.repeat(64)
const FOLDER = '85db5b59-9e49-4ea1-8e93-3d2a2d78c048'
const D = 'd68a8c78-5ec7-4652-b236-89ab57ac5b1e'
// An issue Claude filed: a Journal entry (30852) folds the same way, and needs a named type on every change.
const ENTRY = `30851:${CLAUDE}:${D}`
const TOPIC = `30840:${CLAUDE}:${D}`
const T0 = 1_700_000_000
const NOW = T0 + 10 * 86400

let seq = 0
const event = (partial: Partial<SignedEvent> & { kind: number }): SignedEvent => ({
  id: (++seq).toString(16).padStart(64, '0'),
  sig: '',
  pubkey: CLAUDE,
  created_at: T0 + seq,
  tags: [],
  content: '',
  ...partial,
})
const root = (address = ENTRY, by = CLAUDE, at = T0) => event({ kind: Number(address.split(':')[0]), pubkey: by, created_at: at, tags: [['d', D], ['h', FOLDER]] })
const comment = (by: string, at: number, on = ENTRY) => {
  const author = on.split(':')[1]
  return event({ kind: 1111, pubkey: by, created_at: at, tags: [['A', on], ['K', on.split(':')[0]], ['P', author], ['a', on], ['k', on.split(':')[0]], ['p', author], ['h', FOLDER]] })
}
const leave = (person: string, at: number, file = ENTRY) =>
  ({ ...event({ kind: 1851 }), ...buildMembershipChange(person, at * 1000, { file, folder: FOLDER, person, member: false }) }) as SignedEvent

// What `ownersOf` returns for Claude's profile naming Miky; written out so the fold cases need no new export.
const claudeIsMikys = (author: string) => (author === CLAUDE ? MIKY : undefined)
const noOwner = () => undefined
const ownersOf = (profiles: Iterable<{ pubkey: string; owner?: string }>) => conv.ownersOf(profiles)
const ownerOfAgents = (me: string | undefined, agents: ReadonlySet<string>) => conv.ownerOfAgents(me, agents)

describe('THEJ-2 — an agent\'s file has its owner in it', () => {
  it('the owner joins at the creation\'s second, as its author does', () => {
    const events = [root(), comment(KATERINA, T0 + 60)]
    assert.deepEqual(membershipOf(ENTRY, MIKY, events, claudeIsMikys), { member: true, since: T0 })
    // The agent itself is never a member (NOA-4): its person stands for it.
    assert.deepEqual([...membersOf(ENTRY, events, claudeIsMikys).keys()].sort(), [KATERINA, MIKY].sort())
  })

  it('an agent with no owner on its profile adds nobody', () => {
    const nobody = noOwner
    const events = [root(), comment(KATERINA, T0 + 60)]
    assert.equal(membershipOf(ENTRY, MIKY, events, nobody).member, false)
    assert.deepEqual([...membersOf(ENTRY, events, nobody).keys()].sort(), [CLAUDE, KATERINA].sort())
  })

  it('an owner tag nobody signed is no owner: the profile read adds nobody', () => {
    const profile = {
      kind: 0,
      pubkey: CLAUDE,
      created_at: T0,
      content: JSON.stringify({ name: 'Claude', bot: true }),
      tags: [['auth', MIKY, '', 'f'.repeat(128)]],
    }
    const owners = ownersOf(namedProfilesOf([profile]).values())
    assert.equal(owners(CLAUDE), undefined)
    assert.equal(membershipOf(ENTRY, MIKY, [root()], owners).member, false)
  })

  it('ownersOf names each agent\'s owner from its profile, and nobody for a profile without one', () => {
    const owners = ownersOf([{ pubkey: CLAUDE, owner: MIKY }, { pubkey: STRAY }])
    assert.equal(owners(CLAUDE), MIKY)
    assert.equal(owners(STRAY), undefined)
  })

  // Miky, 10 Dec 2026 (NOA-4): the agent's comment on someone else's file puts its owner in, and the agent never.
  it('a file someone else wrote gains the owner, not the agent, when the agent comments on it', () => {
    const katerinas = `30851:${KATERINA}:${D}`
    const events = [root(katerinas, KATERINA), comment(CLAUDE, T0 + 60, katerinas)]
    // An act before the release counts for membership, but turns nothing older than the release unread.
    assert.deepEqual(membershipOf(katerinas, MIKY, events, claudeIsMikys), { member: true, since: conv.AGENT_ACTS_COUNT_FROM, until: T0 + 60 + 30 * 86400 })
    assert.deepEqual([...membersOf(katerinas, events, claudeIsMikys).keys()].sort(), [KATERINA, MIKY].sort())
  })

  it('an owner who left stays out when the agent writes in it again', () => {
    const events = [root(), leave(MIKY, T0 + 100), comment(CLAUDE, T0 + 200), comment(KATERINA, T0 + 300)]
    assert.equal(membershipOf(ENTRY, MIKY, events, claudeIsMikys).member, false)
  })

  it('an owner who left stays out after the agent edits the file', () => {
    const edited = { ...root(ENTRY, CLAUDE, T0 + 500), id: 'e'.repeat(64) }
    const events = [edited, leave(MIKY, T0 + 100)]
    assert.equal(membershipOf(ENTRY, MIKY, events, claudeIsMikys).member, false)
  })

  it('the agent leaving its own file keeps its owner in', () => {
    const events = [root(), leave(CLAUDE, T0 + 100)]
    assert.equal(membershipOf(ENTRY, MIKY, events, claudeIsMikys).member, true)
  })
})

describe('THEJ-2 — the viewer\'s own read', () => {
  const agents = new Set([CLAUDE])

  it('finds what the viewer\'s agents wrote, what places or names them, and the comments on their files, within 30 days', () => {
    const filters = membershipQueries(MIKY, NOW, 1000, agents)
    const agentsSince = NOW - AGENT_FILES_HORIZON_SECONDS
    assert.deepEqual(filters.slice(3), [
      { kinds: [1851], '#p': [CLAUDE], since: agentsSince, limit: 1000 },
      { kinds: [1111, 9], authors: [CLAUDE], since: agentsSince, limit: 1000 },
      { kinds: [1111, 9], '#p': [CLAUDE], since: agentsSince, limit: 1000 },
      { kinds: [1111], '#P': [CLAUDE], since: agentsSince, limit: 1000 },
      { kinds: [1851], authors: [MIKY], '#p': [MIKY], limit: 1000 },
    ])
    assert.equal(filters[0].since, NOW - HORIZON_SECONDS)
  })

  it('asks nothing more of a viewer with no agents', () => {
    assert.equal(membershipQueries(MIKY, NOW, 1000).length, 3)
    assert.equal(membershipQueries(MIKY, NOW, 1000, new Set()).length, 3)
  })

  it('a comment on the agent\'s file makes it the viewer\'s, from the horizon\'s start', () => {
    const read = foldMemberships(MIKY, [comment(KATERINA, NOW - 60)], NOW, agents)
    assert.deepEqual(read.files.get(ENTRY), { member: true, since: NOW - HORIZON_SECONDS })
  })

  it('without the agents, the same comment makes nobody a member', () => {
    const read = foldMemberships(MIKY, [comment(KATERINA, NOW - 60)], NOW)
    assert.equal(read.files.get(ENTRY)?.member, false)
  })

  it('a leave of the viewer\'s among the read still takes them off', () => {
    const read = foldMemberships(MIKY, [comment(KATERINA, NOW - 120), leave(MIKY, NOW - 60)], NOW, agents)
    assert.equal(read.files.get(ENTRY)?.member, false)
  })

  it('a file of the viewer\'s agent with nothing read is still theirs, and judged', () => {
    const read = { files: new Map(), floor: NOW - HORIZON_SECONDS }
    assert.deepEqual(streamTermsOf(ENTRY, read, MIKY, new Set(), agents), { member: true, since: read.floor, muted: false })
    assert.equal(membershipJudges(ENTRY, read, MIKY, agents), true)
    assert.equal(streamTermsOf(ENTRY, read, MIKY, new Set()).member, false)
    assert.equal(membershipJudges(ENTRY, read, MIKY), false)
  })

  it('ownerOfAgents names the viewer for their own agents only', () => {
    const ownerOf = ownerOfAgents(MIKY, agents)
    assert.equal(ownerOf(CLAUDE), MIKY)
    assert.equal(ownerOf(STRAY), undefined)
    assert.equal(ownerOfAgents(undefined, agents)(CLAUDE), undefined)
  })
})

describe('THEJ-2 — a topic or space the agent created has its owner in it', () => {
  const place = { address: TOPIC, team: FOLDER }

  it('the owner is in it at Important, from its creation, as its author is', () => {
    const f = followingOf(place, MIKY, { events: [root(TOPIC)], ownerOf: claudeIsMikys })
    assert.deepEqual({ in: f.in, level: f.level, since: f.since, ways: f.ways }, { in: true, level: 'important', since: T0, ways: ['author'] })
  })

  it('without an owner, the agent\'s topic holds nobody else', () => {
    assert.equal(followingOf(place, MIKY, { events: [root(TOPIC)] }).in, false)
    assert.equal(followingOf(place, MIKY, { events: [root(TOPIC)], ownerOf: noOwner }).in, false)
  })

  it('the owner who left it is out', () => {
    const f = followingOf(place, MIKY, { events: [root(TOPIC), leave(MIKY, T0 + 100, TOPIC)], ownerOf: claudeIsMikys })
    assert.equal(f.in, false)
  })

  it('the place lists its owner, never the agent that made it', () => {
    const listed = placeListing(place, { events: [root(TOPIC)], ownerOf: claudeIsMikys }).map((l) => l.pubkey)
    assert.deepEqual(listed, [MIKY])
  })
})
