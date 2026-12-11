/*
  SPEC §11.8 — a file's and a place's members are people (NOA-4): what a person's agent does counts for its person,
  and the agent is never a member.
  why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-persons-agent-is-with-them-wherever-they-are-and-is-never-a-member-beside-them.md
  why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/naming-a-persons-agent-places-its-person.md
*/
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { encodeNpub, type SignedEvent } from '@estiva-app/protocol'
import * as conv from '../dist/index.js'

const { buildMembershipChange, followingOf, isUnread, membersOf, membershipOf, personOfFrom, placeListing, unreadReasons } = conv

const MIKY = 'a'.repeat(64)
const KATERINA = 'b'.repeat(64)
const CLAUDE = 'c'.repeat(64) // Miky's agent
const RELAYBOT = 'e'.repeat(64) // a bot whose profile names nobody
const FOLDER = '85db5b59-9e49-4ea1-8e93-3d2a2d78c048'
const D = 'd68a8c78-5ec7-4652-b236-89ab57ac5b1e'
const ISSUE = `30851:${KATERINA}:${D}` // Katerina's issue
const TOPIC = `30840:${KATERINA}:${D}`
// After the release: what an agent does tells its person from here on.
const T1 = (conv.AGENT_ACTS_COUNT_FROM as number) + 1000
const mention = (pubkey: string) => `nostr:${encodeNpub(pubkey)}`

// Whom each key stands for, as `personOfFrom` reads the profiles: Claude is Miky's, the bot is nobody's.
const standsFor = personOfFrom([
  { pubkey: CLAUDE, bot: true, owner: MIKY },
  { pubkey: RELAYBOT, bot: true },
  { pubkey: MIKY },
  { pubkey: KATERINA },
])

let seq = 0
const event = (partial: Partial<SignedEvent> & { kind: number }): SignedEvent => ({
  id: (++seq).toString(16).padStart(64, '0'),
  sig: '',
  pubkey: KATERINA,
  created_at: T1 + seq,
  tags: [],
  content: '',
  ...partial,
})
const root = (address = ISSUE) => event({ kind: Number(address.split(':')[0]), pubkey: KATERINA, created_at: T1, tags: [['d', D], ['h', FOLDER]] })
const comment = (by: string, at: number, content = '') =>
  event({ kind: 1111, pubkey: by, created_at: at, content, tags: [['A', ISSUE], ['K', '30851'], ['P', KATERINA], ['a', ISSUE], ['k', '30851'], ['p', KATERINA], ['h', FOLDER]] })
const member = (by: string, at: number, person: string, value: boolean, file = ISSUE) =>
  event({ ...buildMembershipChange(by, at * 1000, { file, folder: FOLDER, person, member: value }), created_at: at })
const assign = (by: string, at: number, person: string) =>
  event({ kind: 1851, pubkey: by, created_at: at, tags: [['a', ISSUE], ['field', 'assignee'], ['value', person], ['h', FOLDER], ['ts', String(at * 1000)], ['p', person]] })
const keys = (events: SignedEvent[]) => [...membersOf(ISSUE, events, standsFor).keys()].sort()

describe('NOA-4 — what an agent does places its person, never the agent', () => {
  it('the agent commenting on someone else\'s file puts its person in, from that comment', () => {
    const events = [root(), comment(CLAUDE, T1 + 60)]
    assert.deepEqual(keys(events), [KATERINA, MIKY].sort())
    assert.deepEqual(membershipOf(ISSUE, MIKY, events, standsFor), { member: true, since: T1 + 60 })
  })

  it('the agent\'s comment never brings back its person who left', () => {
    const events = [root(), member(MIKY, T1 + 10, MIKY, true), member(MIKY, T1 + 20, MIKY, false), comment(CLAUDE, T1 + 60)]
    assert.equal(membershipOf(ISSUE, MIKY, events, standsFor).member, false)
    assert.deepEqual(keys(events), [KATERINA])
  })

  it('its person is in from the agent\'s comment, not from their own later one', () => {
    const events = [root(), comment(MIKY, T1 + 100), comment(CLAUDE, T1 + 50)]
    assert.deepEqual(membershipOf(ISSUE, MIKY, events, standsFor), { member: true, since: T1 + 50 })
  })

  it('someone naming the agent places its person, and brings them back as naming them would', () => {
    const events = [root(), member(MIKY, T1 + 10, MIKY, true), member(MIKY, T1 + 20, MIKY, false), comment(KATERINA, T1 + 60, `${mention(CLAUDE)} can you check?`)]
    assert.deepEqual(membershipOf(ISSUE, MIKY, events, standsFor), { member: true, since: T1 + 60 })
    assert.deepEqual(keys(events), [KATERINA, MIKY].sort())
  })

  it('the agent naming its person on a file they left brings them back, as any mention does', () => {
    const events = [root(), member(MIKY, T1 + 10, MIKY, true), member(MIKY, T1 + 20, MIKY, false), comment(CLAUDE, T1 + 60, `${mention(MIKY)} OK to close?`)]
    assert.equal(membershipOf(ISSUE, MIKY, events, standsFor).member, true)
  })

  it('an issue assigned to the agent has its person among the members, and not the agent', () => {
    const events = [root(), assign(KATERINA, T1 + 30, CLAUDE)]
    assert.deepEqual(keys(events), [KATERINA, MIKY].sort())
  })

  it('an old Add of the agent by someone else adds its person', () => {
    const events = [root(), member(KATERINA, T1 + 30, CLAUDE, true)]
    assert.deepEqual(keys(events), [KATERINA, MIKY].sort())
  })

  it('the agent\'s own leave takes its person off nothing', () => {
    const events = [root(), member(KATERINA, T1 + 30, MIKY, true), member(CLAUDE, T1 + 40, CLAUDE, false)]
    assert.equal(membershipOf(ISSUE, MIKY, events, standsFor).member, true)
  })

  it('a bot whose profile names nobody is nobody: its comment makes no member', () => {
    const events = [root(), comment(RELAYBOT, T1 + 30)]
    assert.deepEqual(keys(events), [KATERINA])
  })

  it('before the release, an agent\'s act makes its person a member but turns nothing older than the release unread', () => {
    const before = (conv.AGENT_ACTS_COUNT_FROM as number) - 86400
    const events = [root(), comment(CLAUDE, before)]
    assert.deepEqual(membershipOf(ISSUE, MIKY, events, standsFor), { member: true, since: conv.AGENT_ACTS_COUNT_FROM })
  })
})

describe('NOA-4 — a name of your agent is a mention of you', () => {
  const judge = { stream: ISSUE, me: MIKY, mine: new Set([CLAUDE]), member: false, muted: true }
  const unread = (message: SignedEvent, j = judge) => isUnread(message, undefined, {}, j)

  it('is unread for its person even on a muted file they are not on', () => {
    assert.equal(unread(comment(KATERINA, T1, `${mention(CLAUDE)} can you check?`)), true)
    assert.equal(unread(comment(KATERINA, T1, 'can anyone check?')), false)
  })

  it('a message by the agent naming itself is no mention of its person', () => {
    assert.equal(unread(comment(CLAUDE, T1, `I am ${mention(CLAUDE)}`), { ...judge, member: true, muted: false }), false)
  })

  it('a name of the agent written before the release lights nothing', () => {
    const before = (conv.AGENT_ACTS_COUNT_FROM as number) - 60
    assert.equal(unread(comment(KATERINA, before, mention(CLAUDE))), false)
  })

  it('is a mention among a place\'s reasons', () => {
    const asks = comment(KATERINA, T1 + 10, `${mention(CLAUDE)} can you check?`)
    assert.equal(unreadReasons([asks], MIKY, { mine: new Set([CLAUDE]) }).get(asks.id), 'mention')
    assert.equal(unreadReasons([asks], MIKY).get(asks.id), 'new-conversation')
  })
})

describe('NOA-4 — a place lists people only', () => {
  const place = { address: TOPIC, team: FOLDER }

  it('an Add of the agent puts its person in the place, and the agent is no row', () => {
    const events = [root(TOPIC), member(KATERINA, T1 + 30, CLAUDE, true, TOPIC)]
    assert.equal(followingOf(place, MIKY, { events, ownerOf: standsFor }).in, true)
    assert.deepEqual(placeListing(place, { events, ownerOf: standsFor }).map((l) => l.pubkey).sort(), [KATERINA, MIKY].sort())
  })

  it('the agent joining the place itself puts nobody in', () => {
    const events = [root(TOPIC), member(CLAUDE, T1 + 30, CLAUDE, true, TOPIC)]
    assert.equal(followingOf(place, MIKY, { events, ownerOf: standsFor }).in, false)
    assert.deepEqual(placeListing(place, { events, ownerOf: standsFor }).map((l) => l.pubkey), [KATERINA])
  })
})
