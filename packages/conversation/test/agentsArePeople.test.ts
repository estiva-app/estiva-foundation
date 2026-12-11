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
const RELEASE = Date.UTC(2026, 11, 12) / 1000 // the second the release starts counting it (Miky, 11 Dec 2026)
const T1 = RELEASE + 1000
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
    assert.deepEqual(membershipOf(ISSUE, MIKY, events, standsFor), { member: true, since: T1 + 60, until: T1 + 60 + 30 * 86400 })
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

  it('a reply reaches the person whose agent took part for 30 days after the agent\'s last comment, then only a name of them does', () => {
    const DAY = 86400
    const events = [root(), comment(CLAUDE, T1 + 50), comment(CLAUDE, T1 + 10 * DAY)]
    const membership = membershipOf(ISSUE, MIKY, events, standsFor)
    assert.equal(membership.member, true)
    const judge = { stream: ISSUE, me: MIKY, mine: new Set([CLAUDE]), ...membership }
    assert.equal(isUnread(comment(KATERINA, T1 + 39 * DAY), undefined, {}, judge), true)
    assert.equal(isUnread(comment(KATERINA, T1 + 41 * DAY), undefined, {}, judge), false)
    assert.equal(isUnread(comment(KATERINA, T1 + 41 * DAY, `${mention(MIKY)} still there?`), undefined, {}, judge), true)
    assert.deepEqual(keys(events), [KATERINA, MIKY].sort())
  })

  it('Peek\'s read tells the person the same 30 days: a reply after them lights nothing', () => {
    const DAY = 86400
    const now = T1 + 60 * DAY
    const agents = new Set([CLAUDE])
    const read = conv.foldMemberships(MIKY, [root(), comment(CLAUDE, T1 + 50)], now, agents)
    const terms = conv.streamTermsOf(ISSUE, read, MIKY, new Set(), agents)
    const frontier = { me: MIKY, mine: agents, merged: {}, nowSeconds: now, horizonSeconds: 90 * DAY }
    const lit = (at: number) => conv.streamHasUnread([{ id: `r${at}`, at, by: KATERINA, root: `r${at}` }], conv.fileContext(ISSUE)!, terms, frontier, () => false)
    assert.equal(lit(T1 + 29 * DAY), true)
    assert.equal(lit(T1 + 31 * DAY), false)
  })

  it('the person\'s own comment ends the 30-day bound: their file reaches them as any member\'s', () => {
    const events = [root(), comment(CLAUDE, T1 + 50), comment(MIKY, T1 + 60)]
    const judge = { stream: ISSUE, me: MIKY, mine: new Set([CLAUDE]), ...membershipOf(ISSUE, MIKY, events, standsFor) }
    assert.equal(isUnread(comment(KATERINA, T1 + 90 * 86400), undefined, {}, judge), true)
  })

  it('the agent naming itself in a comment never brings back its person who left', () => {
    const events = [root(), member(MIKY, T1 + 10, MIKY, true), member(MIKY, T1 + 20, MIKY, false), comment(CLAUDE, T1 + 60, `${mention(CLAUDE)} here, closing this`)]
    assert.equal(membershipOf(ISSUE, MIKY, events, standsFor).member, false)
  })

  it('the viewer\'s own read holds every leave of theirs, so an agent\'s comment past the horizon does not bring them back', () => {
    const filters = conv.membershipFilters(MIKY, T1 - 90 * 86400, [CLAUDE], T1 - 30 * 86400)
    assert.ok(filters.some((f: Record<string, unknown>) => JSON.stringify(f) === JSON.stringify({ kinds: [1851], authors: [MIKY], '#p': [MIKY] })))
    const oldLeave = member(MIKY, T1 - 200 * 86400, MIKY, false)
    const read = conv.foldMemberships(MIKY, [oldLeave, comment(CLAUDE, T1 + 60)], T1 + 100, new Set([CLAUDE]))
    assert.equal(read.files.get(ISSUE)?.member, false)
  })

  it('a Join of the viewer\'s own from before the horizon finds no file by itself: it only informs one found otherwise', () => {
    const OLD = `30851:${KATERINA}:${'f'.repeat(8)}-0000-4000-8000-000000000000`
    const oldJoin = member(MIKY, T1 - 200 * 86400, MIKY, true, OLD)
    const read = conv.foldMemberships(MIKY, [oldJoin, comment(CLAUDE, T1 + 60)], T1 + 100, new Set([CLAUDE]))
    assert.equal(read.files.has(OLD), false)
    // Found by the agent's comment, the old Join adds nothing: the person is in only through the agent, for 30 days.
    const found = conv.foldMemberships(MIKY, [member(MIKY, T1 - 200 * 86400, MIKY, true), comment(CLAUDE, T1 + 60)], T1 + 100, new Set([CLAUDE]))
    assert.equal(found.files.get(ISSUE)?.member, true)
    assert.notEqual(found.files.get(ISSUE)?.until, undefined)
  })

  it('an old leave of a file the viewer created holds, though nothing else found the file', () => {
    const OWN = `30851:${MIKY}:${D}`
    const join = member(MIKY, T1 - 200 * 86400, MIKY, true, OWN)
    const leave = member(MIKY, T1 - 150 * 86400, MIKY, false, OWN)
    const read = conv.foldMemberships(MIKY, [join, leave], T1 + 100, new Set([CLAUDE]))
    assert.equal(read.files.get(OWN)?.member, false)
  })

  it('the viewer\'s mentions hold a name of their own agent', () => {
    const asks = comment(KATERINA, T1 + 60, `${mention(CLAUDE)} can you check?`)
    assert.ok(conv.foldMemberships(MIKY, [asks], T1 + 100, new Set([CLAUDE])).mentioned.has(asks.id))
  })

  it('a bot whose profile names nobody is nobody: its comment makes no member', () => {
    const events = [root(), comment(RELAYBOT, T1 + 30)]
    assert.deepEqual(keys(events), [KATERINA])
  })

  it('before the release, an agent\'s act makes its person a member but turns nothing older than the release unread', () => {
    const before = RELEASE - 86400
    const events = [root(), comment(CLAUDE, before)]
    assert.deepEqual(membershipOf(ISSUE, MIKY, events, standsFor), { member: true, since: RELEASE, until: before + 30 * 86400 })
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
    const before = RELEASE - 60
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

  it('a reply in a conversation only the agent took part in reaches its person for 30 days after the agent\'s last message', () => {
    const DAY = 86400
    const started = event({ kind: 9, pubkey: CLAUDE, created_at: T1, tags: [['h', D]] })
    const reply = (at: number) => event({ kind: 9, pubkey: KATERINA, created_at: at, tags: [['h', D], ['e', started.id, '', 'reply']] })
    const soon = reply(T1 + 29 * DAY)
    const late = reply(T1 + 31 * DAY)
    const reasons = unreadReasons([started, soon, late], MIKY, { mine: new Set([CLAUDE]) })
    assert.equal(reasons.get(soon.id), 'reply-in-yours')
    assert.notEqual(reasons.get(late.id), 'reply-in-yours')
  })

  it('an Add of the agent made before its person left stays ended by that leave', () => {
    const before = T1 - 5000 // both before the release started counting it
    const events = [root(TOPIC), member(CLAUDE, before, KATERINA, true, TOPIC), member(MIKY, before + 100, MIKY, false, TOPIC)]
    assert.equal(followingOf(place, MIKY, { events, ownerOf: standsFor }).in, false)
  })

  it('the agent joining the place itself puts its person in, but never back after their leave', () => {
    const joined = [root(TOPIC), member(CLAUDE, T1 + 30, CLAUDE, true, TOPIC)]
    assert.equal(followingOf(place, MIKY, { events: joined, ownerOf: standsFor }).in, true)
    assert.deepEqual(placeListing(place, { events: joined, ownerOf: standsFor }).map((l) => l.pubkey).sort(), [KATERINA, MIKY].sort())
    const left = [root(TOPIC), member(KATERINA, T1 + 10, MIKY, true, TOPIC), member(MIKY, T1 + 20, MIKY, false, TOPIC), member(CLAUDE, T1 + 30, CLAUDE, true, TOPIC)]
    assert.equal(followingOf(place, MIKY, { events: left, ownerOf: standsFor }).in, false)
  })
})
