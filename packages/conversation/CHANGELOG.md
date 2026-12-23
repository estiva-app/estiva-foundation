# @estiva-app/conversation

Every entry answers the **SPEC** question explicitly: which rule of SPEC §6 or
§9 changed how this package reads or writes, including when the answer is
none. A change to how an event is read is a MINOR in `0.x` even when no
signature moved, because two apps on different versions would then disagree
about a conversation.

## 0.68.0 — 2026-12-23

**SPEC: §6.4, *Replies* (SAPOCW-5).** An `e` that is not 64 hex names no
parent, so `parentOf` skips it, as the relay does: a message whose parent is
not an event id draws as its own message. Before, a parent named `constructor`
or `toString`, which the relay stores on a `kind:9`, made `groupThreads` and
`foldThreads` throw, and no conversation read with it was drawn. `parentOf`
also answers the id in lowercase: a reply naming its parent in capitals, which
the relay accepts, made a second thread with the same id, and an app keying
threads by id lost the replies of the first.

## 0.67.0 — 2026-12-23

**SPEC: none of §6 or §9 (PEE-126).** The files half of `[` is written once.
`referenceFiles({ search, topics, spaces, ownKinds })` holds the rows and says
what is offered: the order of the sources, every topic by its title (read
again when the list opens and they are five minutes old, none once the relay
says the reader is no longer a member), and the open file only once its name
is typed. `knownSpaces()` holds which topics a team marks as its own, for `[`,
links and ⌘K alike; a row of such a topic carries `space`, and the app draws
its #. Moved from Peek, Ship and Leaf, which each had a copy. How an event is
read or written is unchanged.

## 0.66.0 — 2026-12-23

**SPEC: none of §6 or §9 (LEAFO-12).** `forgetAllDrafts(storage)` forgets every
draft this browser keeps. A sign-out calls it, in the app it was pressed in and
on every other app's signed-out page. `draftsBelongTo(storage, pubkey)`, called
once somebody is signed in, forgets the drafts of anybody else. How an event is read or written is
unchanged.

## 0.65.0 — 2026-12-16

**SPEC: §6.1 *An app claims a named type by its name* (estiva-docs#630).** A
`ReferenceCandidate` may carry `namedType`, a named file's `k`
(`osnova.artifact`), so a `[` or ⌘K row draws an Artifact's own icon (the kit's
`thingKindOf(kind, namedType)`) where the kind number cannot tell it from a
signal. Read only: nothing written changes.

## 0.64.0 — 2026-12-11

**SPEC: §11.8 *was placed on it* and §6.14 (HIGH-8, estiva-docs#615).** A
list's entry or answer (`lists:<d>`, `status:<d>`, by `field` or by `set`)
places nobody: its `p` tells whoever marked the signal it lists. Read as a
placement, a told add would make that person a member of the project or topic
that listed their signal. `isListField` is exported. Apps take this before any
app writes such a `p`.

## 0.63.0 — 2026-12-11

**SPEC: §11.8, no rule changed (NOA-4).** `foldMemberships` reads the
viewer's own changes from before the horizon (the unbounded leg 0.62.0 added,
there so an old leave holds against an agent's later acts) only on a file
something else found. On their own they found every file the viewer ever
joined or was assigned, so a person with an agent saw recent comments on
files they had not touched in over 90 days light up, and a person without
one did not.

## 0.62.0 — 2026-12-11

**SPEC: §11.8, §6.5 (NOA-4).** A file's and a place's members are people:
every key the fold reads stands for its person first (`StandsFor`: an
agent's key for the person its profile names, an ownerless bot for nobody),
so `membersOf` and `placeListing` never return an agent. What an agent does
counts for its person: its comment or message (a join that never brings back
a person who left), a name of it in a message, a placement or assignment of
it, an old Add of it. An agent's own leave is about nobody. A name of your
own agent is a mention of you (`namesMe`; `StreamJudge.mine`, `PlaceJudge.mine`,
`UnreadReasonOptions.mine`), and your agents' messages put you in a place's
conversation. Nothing through an agent before `AGENT_ACTS_COUNT_FROM` turns
unread. `membershipFilters` runs its three legs again for the person's agents,
bounded by `agentsSince` (30 days), and reads the person's own changes to
themselves with no bound, so a leave older than the horizon still holds. A
person whose only part in a file is their agent's taking part gets
`Membership.until`, 30 days after the agent's last message there
(`AGENT_REACHES_FOR_SECONDS`): pass it into `StreamJudge.until` (and
`StreamTerms` carries it), and past it only a name of them lights. A place's
conversation only your agent took part in is bounded the same way. Pass
`personOfFrom(profiles)` (or `ownersOf`) built from every profile the app
reads: without it, every key is read as a person.

## 0.61.0 — 2026-12-10

**SPEC: none.** `ReferenceType` gains `'highlight'`: `[` and ⌘K can offer a
highlight as a file (HIGH-4). A consumer that switches over every type names
the new one.

## 0.60.0 — 2026-12-09

**SPEC: §11.8, a changed reading, nothing written differently.** A `Place`
takes an optional `front`: a private team's front, when the place is listed
there (an Everyone topic, SPEC §3). The front's list then says whether it is a
space and since when, and `placeFilters` reads that list; the roster stays the
team's. So a team's members, and someone outside who follows it, are in its
Everyone topics by the team's default as in its own spaces, and
`placeListing` names its members there (PRI-13; Miky, 9 Dec 2026: "Yes,
followers too"). Before, an Everyone topic read as a topic the team leads when
the caller passed the team, and reached nobody when it passed the front. A
caller that passes no `front` reads exactly as before.

## 0.59.0 — 2026-12-09

**SPEC: §11.8, a changed reading.** A `deleted` change places nobody, whatever
`p` it carries: a delete names the people it tells (whoever marked a
highlight), and naming them places them on nothing (record
a-delete-names-the-people-it-tells-and-places-them-on-nothing). Before, the
fold read its `p` as a placement, so someone who had left a highlight's
conversation would have been back in it after its delete. Found by /land's
security review of HIGH-4, before any app wrote such a delete.

**SPEC: §11.1, a new reading, nothing written differently.**
`isUnopenedHighlight(merged, {address, createdAt})`: a highlight drawn on the
file it was marked from is new to `P` until `P`'s file marker for it reaches
its `created_at`, with no first look needed (Miky, 9 Dec, HIGH-4). Opening it
writes the same private file marker as today.

## 0.58.0 — 2026-12-09

**SPEC: §11.8 *A mention in a file's text*, C28 — naming a person's agent adds
its person, never the agent** (Miky, 9 Dec, CLAU-7; record
naming-a-persons-agent-places-its-person):

- `mentionAddsFor(…, { personOf })` and `newlyNamedPeople(saved, editedFrom,
  personOf)`: each named key stands for a person — itself, an agent's owner,
  or nobody for an agent with no owner — and "named anew" compares people, so
  somebody who left stays out when the text swaps their name for their agent's.
  Naming the writer's own agent adds nobody. Without `personOf`, every key is
  read as a person, as before.
- `personOfFrom(profiles)`: that lookup from the profiles a writer holds
  (`namedProfilesOf`, `parseProfile`). A key whose profile it lacks is read as
  a person; the relay refuses the Add if it is an agent.

## 0.57.0 — 2026-12-08

**SPEC: §2.1 — a person's own agent has no entry of its own on the roster.**
`@` still offers it, beside its person (Miky, 8 Dec, CLAU-4):

- `mentionablePeople` offers a named profile whose owner, from its checked
  NIP-OA tag (`NamedProfile.owner`), is on the roster, as well as the roster's
  own keys. It leaves with its person; a tag the person never signed adds
  nothing.
- `withAgentsOf(roster, profiles)`: the roster's keys and those agents', for an
  app that resolves names by key (Ship).

## 0.56.0 — 2026-12-08

**SPEC: none — no rule of §6 or §9 changed; these are the words a person
reads.** A refused change that went too fast is no longer the same cause as a
busy server (Miky, 8 Dec: short words, two causes, never "relay"):

- `RefusalCause` gains `too-fast`: `rate-limited: quota exceeded`, a 429, an
  upload's concurrency limit. Its reason is "wait a moment, then try again".
- `busy` is now the server alone: `error: relay busy`, a 502 or 503,
  `rate-limited: shared admission unavailable` (the limiter's own store) and
  protocol's `RELAY_BUSY_MESSAGE`. Its reason is "server busy, try again in a
  moment". A refusal with only a status (`{ httpStatus: 429 }`, `{ status: 503 }`)
  is read by it.
- New: `refusalSentence(reason)`, a refusal as a whole sentence;
  `loadFailure(reason)`, what a page that never drew says (the server's own
  words never: anything but the limit, busy, sign-in or clock is
  `COULD_NOT_LOAD`, "Could not load. Try again in a moment."); `WAITING_LINE`,
  "Wait a moment…", for a page that waits and loads by itself.
- `uploadRefusal` says "Wait a moment, then try again" for a 429 and "Server
  busy, try again in a moment" for a 502 or 503.

An app that switched on `refusalCause(…) === 'busy'` for the limit now reads
`too-fast` too.

## 0.55.0 — 2026-12-02

**SPEC §11.1, §6.15: an address of a kind no file takes is no file's stream.**
`streamMarkerOf` reads a file's `file:<d>` key and its other forms' keys only
for a stream whose kind a file takes (`FILE_KINDS`). A stream of another kind
that reuses a file's id (a team, a long-form post) reads its own key alone, so
a read of the file never marks it read; before, it read `file:<d>` too. Its
doc now says what it reads, and that `merged` is read as immutable.

## 0.54.0 — 2026-12-02

**SPEC §6.15, §11.6: a file read under any form it has had is read** (ATO-4;
records a-file-converts-in-place-keeps-every-form-it-has-had-and-can-be-turned-back,
a-files-unread-state-is-keyed-file-and-its-id). `streamMarkerOf` on a file's
address whose `d` is a file id now reads it as `file:<d>` does: its own key,
`file:<d>`, and the address key of every other form with that id. A To-do read
before it became an issue counts for the issue, in every app that judges the
issue by its address. Writes are unchanged. Only the kinds a file takes
(`FILE_KINDS`) count, so an event of another kind reusing the id never marks
the file read, and the forms' markers are indexed once per merged map, so
judging a list is a lookup per message rather than a walk over every marker.

## 0.53.0 — 2026-12-02

**SPEC §6.15: a comment on any form of a file is about that file** (ATO-4;
record a-file-converts-in-place-keeps-every-form-it-has-had-and-can-be-turned-back).
`isAbout`, `isCommentOn`, `isCrossedCommentOn`, `referencesAddress`,
`strengthOn` and `threadStrength` take a file's addresses (`FileAddresses`:
one address, or every form it has had, current first) as well as one address.
A comment written on a To-do is a comment on the issue it became when the
reader names both forms; one rooted on another author's file with the same id
is still on neither. A lone address reads exactly as before, so a reader that
names only the issue still drops the To-do's comment: the caller decides what
the file is (interop's `formsIn`).

## 0.52.0 — 2026-12-01

**SPEC §11.8, §6.5: what your agent creates is yours too** (THEJ-2, record
an-agents-owner-is-a-member-of-the-files-their-agent-writes). The person an
agent's profile names as owner joins each file the agent created with its
creation, and is in each topic or space it opened at Important; only as the
creation, so nothing the agent writes later brings back an owner who left.
New: `OwnerOf`, `ownersOf(profiles)`, `ownerOfAgents(me, agents)`,
`AGENT_FILES_HORIZON_SECONDS`. Optional, so every call without them reads as
before: `membershipOf`/`membersOf(…, ownerOf)`, `PlaceFacts.ownerOf`
(`followingOf`, `placeListing`), `membershipFilters(…, agents, agentsSince)`,
`membershipQueries(…, limit, agents)` (a fourth filter, `#P` on the agents,
30 days), `foldMemberships(…, agents)`, `streamTermsOf(…, agents)`,
`membershipJudges(…, agents)`. The viewer's own read (`membershipQueries`,
`foldMemberships`, `streamTermsOf`, `membershipJudges`) takes the `mine` an
app already holds; who is in a file or place (`membersOf`, `placeListing`,
`followingOf` for someone else) takes `ownersOf(profiles)`, so every reader
lists the same people. Whether an agent writing in a file someone else made
puts its owner in it is not decided (the record leaves it open); today it does not.

## 0.51.0 — 2026-12-01

**SPEC §11.8: your own agent still reaches you when it names you** (PEE-79,
record your-own-agent-still-reaches-you-when-it-names-you-or-in-your-dm). A
message by a key in `mine` that names `me` lights as any mention does, in
`lightsIn` (so `unreadIn` and `streamHasUnread`), `unreadOnPlace` and
`unreadOnListedFile`; only one that does not name `me` counts as `me`'s own.
`mine` is not for a DM judge: an app leaves it out there, so your direct
messages with your agent light as any DM does. No signature changed.

## 0.50.0 — 2026-11-30

**SPEC §11.8: a message by an agent you own is your own** (PEE-79). `StreamJudge`,
`PlaceJudge` and `StreamFrontier` take `mine`, the keys whose messages count
as the viewer's, and `isUnread`, `isUnreadOnPlace` and `streamHasUnread` light
nothing for them. `ownAgentsOf(profiles, me)` builds it from `NamedProfile.owner`,
which `namedProfilesOf` now reads (protocol 0.72.0) when the events carry tags.
An app that passes no `mine` behaves as before. Record:
`an-agents-profile-says-whose-it-is`.

## 0.49.0 — 2026-11-29

- **SPEC §11.1, §11.2, §11.6 (a key added):** read state keeps a person's
  first look at a list of highlights, `highlights:<word>:file:<d>`: when they
  first opened a list of that word's highlights about the file `<d>` (THE-28).
  It is a start, not a frontier. It is written once, when no slot holds it, and
  copied into each slot that draws the list after that. No marker reaches it.
  `highlightsStartContext`, `highlightsFirstLook` (the updates a look writes)
  and `isNewHighlight` (created after the start and its file marker short of
  its creation) are new, and `isPublishableContextId` admits the key. An older
  app carries the key verbatim, as it carries any key it does not know.
  Records: a-journal-entry-is-new-to-its-teams-readers-from-their-first-look.

## 0.48.0 — 2026-11-27

- **SPEC §13.6.1 (no rule changed):** `urlNames` no longer reads Peek's old
  long link, `/topic/<kind>:<pubkey>:<d>` (LIN-8). The stored ones were
  rewritten to the short link, and no app reads the old shapes after that, so
  a message whose text holds only a long link keeps no card for that file. A
  short link `…/<slug>-<uuid>` names its file exactly as before.

## 0.47.0 — 2026-11-24

- **SPEC §6.4, §6.13 (no rule changed; the switch is gone):** a comment,
  reply or read marker on a file of the four base types always names the file
  by its id as well (`O`/`K`, `o`, `file:<d>`). `fileReadMarkers(address, at)`
  and `referenceTagsFor(body, own)` drop their `inOrder` argument, and the
  builders' `inOrder` option is gone. Needs `@estiva-app/protocol` 0.69.0.
- **SPEC §11.8:** `placeFilters(place, person, people)` takes `people`
  always: a place's changes are only those by a key with a profile.

## 0.46.0 — 2026-11-24

- **SPEC §11.8 (no rule changed; a narrower read of it):** `placeFilters`
  takes an optional `people`, every key with a profile (`kind:0`). Given, a
  place's changes are read as those naming one of them or the reader (`#a` +
  `#p`), the read record
  [a-membership-change-names-the-person-it-is-about](https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-membership-change-names-the-person-it-is-about.md)
  sets: every membership and level change, and none of the place's renames,
  listed files, looks or order. `followingOf` and `placeListing` answer the
  same from it. Without `people`, or with none that is a key, every change, as
  before. On production, as Miky, this read was part of the 258 old topic
  changes a cold Ship open read; interop 0.115.0 removes the rest (18d151fb).

## 0.45.0 — 2026-11-20

- **SPEC §6.2:** a membership change (`buildMembershipChange`, and so
  `buildPlaceAdd`, `switchWrites` and `mentionAddsFor`) and a level change
  (`buildLevelChange`) on a file say the file's type, `["K", <type>]` after
  `O`. One on a team's own chat (`39000:`) says none: a team is not a file.
  `buildMembershipChange` takes `type` for a named-type file. Nothing is read
  differently. Needs `@estiva-app/protocol` 0.66.0.

## 0.44.0 — 2026-11-20

- **SPEC §13.6.1:** `urlNames` reads a file's whole id when it has a colon in
  it, and recognises Peek's long link, `/topic/<kind>:<pubkey>:<d escaped>`, the
  one Peek writes for a file whose id a short link cannot carry. It cut the id
  at its first colon and knew only short links, so a message that showed such a
  file's block dropped the card while its text still linked the file. A link
  now names one whole identity, never a tail of one: a short link its whole
  trailing uuid, a long link its whole address. A `d` written as the tail of
  another file's link no longer keeps its card under that link. No file on
  production has such an id today (census of 20 Nov: every file's id is a
  lowercase uuid), so nothing drawn changes now. Found by the new test that
  makes up links (`test/link.property.test.mjs`, TES-4). Peek, Ship and Leaf
  get it with their next move to this version.

## 0.43.0 — 2026-11-20

- **SPEC §11.8:** `foldMemberships` keeps a file's whole id when it has a colon
  in it (a `d` may, by NIP-01). It cut the id at its first colon, so the root it
  adds for a file you created named another file, and you were not a member of
  your own file. Found by the new test that makes up inputs
  (`test/history.property.test.mjs`): members and memberships are the same in
  any order and with some events twice, a colon in an id changes nobody's
  membership, and merging or advancing read state gives the same markers in any
  order, twice is the same as once, and never moves a marker back.

## 0.42.0 — 2026-11-13

- **SPEC §11.1, §11.2:** a `reactions:` key never names a thread or a message
  (a reaction counts in its root's stream): an app cannot write
  `reactions:thread:…` or `reactions:msg:…`, and dropping one a blob carries
  raises no `reactions-floor`.
- **SPEC §11.1:** seeing a reaction to a comment on two files writes both
  files' `reactions:` keys, since the comment is in both streams;
  `reactionsSeenWrites` used to write only the first.

## 0.41.0 — 2026-11-13

**SPEC §6.6, §11.1, §11.3, §11.6, §11.8: a reaction to your message, seen once
in its conversation** (ACT-7; records a-reaction-names-whose-message-it-reacts-to,
a-reaction-is-seen-once-in-its-conversation; keys decided by Miky 13 Nov as
`reactions:` and `reactions-floor`). Needs `@estiva-app/protocol` 0.58.0
(`effectiveAuthor`).

- **Read state carries a key it does not know** (§11.1). `parseReadStateBlob`,
  `mergeSlots` and `advanceContexts` (its `current`) keep every key of at most
  256 bytes with a valid timestamp verbatim (`isCarriedContextId`), a key named
  like an `Object.prototype` member included, and never judge it. Until now
  they dropped it, so an app on an older version erased a newer app's keys each
  time it republished its slot. `publishReadState(…, nowMs, slot?)` carries
  what `slot` (this slot as read back) holds; the app's own map still goes
  through `isPublishableContextId`, so a reserved or unknown key is written
  only when the slot already held it. `createReadStateQueue` passes its slot.
  A malformed `file:`, `thread:` or `msg:` key is now carried too, and is
  still no marker.
- `reactionsContext(context)` → `reactions:<context>` (a channel uuid, a file
  address, `file:<d>`, `thread:`/`msg:`), publishable; and
  `REACTIONS_FLOOR_CONTEXT` (`reactions-floor`), kept as `reply-floor` is:
  refused among updates, raised by the byte cap and the merged count cap when
  they drop a `reactions:` key, and taken as at most its slot's `created_at`.
  A `reactions:` key has no parent (§11.3): no stream, thread or reply-floor
  marker reaches it, it reaches none of them, and nothing drops it as
  dominated; `effectiveReadAt` reads it with the reactions floor.
- `reactionsSeenOf(merged, contexts)`: the later of `reactions:<ctx>` over a
  stream's contexts (an address also reads `reactions:file:<d>`) and the floor.
- `REACTIONS_TO_ME_FROM` (2026-11-13T17:00Z), `reactionsToMeFilter(me, since?)`,
  `reactionTakeBackFilter(ids, since?)` (`null` for no ids),
  `keepReactionToMe(reaction, target, me, relayKey?, nowMs?)` (§6.6's four
  conditions, and not more than 60 s ahead of the clock) and
  `reactionsToMe(reactions, targetsById, me, { relayKey?, deletions?, nowMs? })`
  → `ReactionToMe[]`, newest first, one per person, message and emoji. A
  `kind:5` removes a reaction only when its author signed it, and a message
  only when its effective author did.
- `reactionStreamOf(target)`, `newReactionsIn(reactions, merged, judge)` and
  `reactionsSeenWrites(lines, nowMs?)` → `{ context, atMs }[]` for
  `markRead([context], atMs)` (newest shown reaction per conversation, under
  `file:<d>` for a file, never the clock and never past it). `whatLitPlace`, `whatLitListedFile`
  and `whatLitStream` take `{ reactions }` and list each as a `reaction` line,
  new or seen; `LitLine`'s reaction line now carries a `ReactionToMe`.

## 0.40.0 — 2026-11-13

**SPEC: none changed.** The same blob goes to the same coordinate; this moves
the queue that writes it out of Ship and Leaf, which each held a copy
(TOPIC-3).

- `createReadStateQueue(options)`: one per tab. `markRead(contexts, atMs)`
  debounces a whole-blob publish of this installation's slot; `flush()`,
  `installFlushOnHide(document)`, `identity()`, `state()` (what is known,
  pending and published, for a diagnostic), `reset()`. Before every write
  it reads its own coordinate back (so two tabs of one browser never drop each
  other's markers), skipping the decrypt when the content is the one it last
  saw or published. It does not publish while the slot is unreachable or
  refuses to decrypt, takes a new slot id when the coordinate holds another
  installation's blob or one that will never decrypt, drops a queue whose
  person signed out or changed, and backs off to a minute between failures.
  `onMarked` and `onAttempt` let an app draw a mark at once and keep a
  diagnostic.
- `watchDwell(contexts, newestAtMs, mark, document)`: marks what stayed on
  screen for `READ_DWELL_MS` (1.5 s) while the page is shown, never past the
  newest message drawn or the clock. `dwellKey` / `dwellContexts` give a React
  effect a stable key for the set.

## 0.39.0 — 2026-11-11

**SPEC §11.8: what lit a stream, new and seen** (ACT-4). Every app draws the same
list behind a place's dot: what is new, then what was about you and is seen now.

- `whatLitPlace(messages, merged, judge, options?)`, `whatLitListedFile(…)` and
  `whatLitStream(…)` (a DM with `{ dm: true }`, or a file you are a member of):
  every new line, then the seen ones, each part newest first by §6.3's
  ordering; each line `{ type: 'message', message, reason, seen }`. A line
  is unseen exactly when `unreadOnPlace`, `unreadOnListedFile` or `unreadIn`
  says the message is unread, so the list and the dot never disagree. Once
  seen, only a `mention` or a `reply-in-yours` stays (Miky, 11 Nov: a plain
  message you read is in its conversation). `limit` never cuts a new line: it
  keeps every new one, then the newest seen ones up to the limit.
  Judged by today's following.
- `mergeLitLines(lists, { limit? })`: several streams' lists as one, in the
  same order and limit — a place's list (its own stream and each file it
  lists) and a team's list (its places). A file listed in two places is one
  line, and a seen line never sits above a new one from another list.
- `LitLine` is a union that already names `{ type: 'reaction', reaction, seen }`
  for a reaction to your message (ACT-7); no reaction line is listed yet.
- `isUnread`, `isUnreadOnPlace` and `unreadOnListedFile` are split inside into
  whether a message lights the stream and whether it is seen, so the list and
  the dot share one rule.
- Which messages are unread is unchanged; nothing new is read or written.

## 0.38.0 — 2026-11-10

**SPEC §11.8: why a message is unread** (ACT-3). An app that explains a dot
names the same reason for the same message, at any level and in any app.

- `unreadReason(message, root, inConversationSince, me, options?)` and
  `unreadReasons(messages, me, options?)`: what an unread message is to `P`,
  first match wins: `mention` (it names `P`), `new-conversation` (it answers
  nothing), `reply-in-yours` (a reply in a conversation `P` is in, said after
  they came in, the lowercase `p` naming `P` included), `message` (anything
  else). With `{ dm: true }` a DM's message is only `mention` or `message`: a DM
  is one conversation, so nothing in it starts one. The level decides only
  whether a message lights, never its reason. The words are each app's.
- Nothing new is read or written; which messages are unread is unchanged.

## 0.37.0 — 2026-11-10

**SPEC §11.8: what names you on a file a place lists lights the place, at
Important too** (ACT-2; record
at-important-what-names-you-on-a-listed-file-lights-the-topic).

- `unreadOnListedFile(messages, merged, judge)`: the messages on a file a
  topic lists that light the topic. At either level, a mention of `P` and a
  reply in a conversation `P` is in (wrote its root or a reply, was mentioned
  there, or the reply's `p` names `P` as the author it answers). At All, on a
  directly listed file, every message since `P` chose All too. With `under`
  (a file one level under a listed one), only what names `P`. A new
  conversation naming nobody never lights at Important; a mute keeps only the
  mentions; nothing lights when `P` is not in the place or before `P`'s start
  on it. Each message answers to the file's own marker, or its thread's.
- Nothing new is written; `unreadOnPlace` is unchanged.

## 0.36.0 — 2026-11-09

**SPEC §13.6.2: a line that is only a link to the file a comment is on draws
nothing** (ONE-11; Miky, 2026-11-09).

- `placeLines` takes `ownFile`, the values naming the file the comment is on
  (its NIP-22 `A` address, its `O` id). A line that is only a link to it, a
  `nostr:` reference or an app URL, draws nothing, as a file whose card is
  under the message already does. A message left with no words draws them as
  before. Ship ended every issue comment with such a line (`\n\nnostr:naddr…`)
  and hid it on its own page, while Peek and Leaf drew it as a row; every
  comment already on the relay now reads the same in each app. A link to the
  file inside a sentence keeps its place.
- `ownFileOf(event)`: a comment's `A` and `O` values, none for a `kind:9`.
- `withoutOwnFileLines(body, ownFile)`: the words an edit box opens with, less
  each line that is only a `nostr:` reference to the comment's own file, so an
  edit made in any app drops Ship's old line, as an edit made in Ship did.

## 0.35.0 — 2026-11-06

**SPEC §6.5 and C51: a comment the read did not return is in its replies'
team only when every returned reply names the same `h`** (747a2ab3; SPEC
§6.4 *Replies*: the relay now files a reply only in its comment's team).

- `foldThreads`: a not-returned comment's team was the one most of its replies
  were filed in (none on a tie). It is now the team every reply names, and none
  when one disagrees, so replies filed from another team can never pick the
  team, and with it who may resolve the thread or whether it reads as deleted.
  Such a thread stays `missing` ("This comment can't be shown."), never
  `deleted`. On production every reply already agrees (2026-11-06: 713 of 713).
- `refusalReason`: the relay's new `invalid: reply parent not found in this
  team` (a reply sent under a comment deleted meanwhile) reads "this message
  was deleted, or you can no longer write here", not "something went wrong".
- `parentOf` / `isReply` (SPEC §6.4 *Replies*; Miky, 6 Nov): a `kind:1111`
  with an `a` equal to its `A` is a top-level comment whatever its `e` says,
  so NIP-22's own shape (adding `e` with the file's version id) lists as a
  comment, not a reply. `isReply` is now `parentOf(event) !== null`, the one
  test the relay uses too. On production no comment changes (2026-11-06: 0 of
  713 replies carry the file's `a`).

## 0.34.0 — 2026-11-06

**SPEC: §11.8 *Places and following*, as TEA-2 wrote it — nothing new on the
wire; every app now writes the switch and lists a place's people the same way**
(TEA-6).

- `placeListing` (new): who a topic, space or team chat lists, from public
  events alone (§11.8 *Who a place lists*): everyone who chose a level, everyone
  added or joined, its author, and on a chat or space the team's members at
  Important. Someone in it only through a team they follow is not named until
  they choose a level. All first, then Important, each by since; each with its
  ways in and who added them.
- `followingOf` now says `addedBy`: who signed the Add that put the person in,
  when it was not them.
- `buildPlaceAdd` / `addPrevOf` (new): an Add on a place names the person's own
  leave with `prev` when that is the field's current change (§6.2, §11.8), so
  it puts them back in whatever the adder's clock says. `buildMembershipChange`
  takes an optional `prev`, written after `ts`.
- `switchWrites` / `switchStateOf` / `withPlaceOff` / `placeOffId` (new): the
  switch. A level is a `follow:<P>`; Not following is a leave only when a level,
  a join, an Add or authorship holds, plus a private `off` entry when a team's
  default reaches the person, and nothing public when only the default does;
  back to the default is an empty `follow:<P>` and the `off` entry removed. A
  kept mute shows as Not following and is cleared by a level or the default.

## 0.33.0 — 2026-11-04

**SPEC: none — nothing read or written changes; this is the words a person
reads when a write is refused** (ONE-4; Miky, 4 Nov).

- `refusalReason` / `refusalCause` (new): any refusal — the relay's `invalid:`,
  `restricted:`, `rate-limited:` or `auth-required:` reason, an HTTP body, a
  builder's `content is N bytes, max M`, a network error, or an app's own
  `{ cause }` — comes to one plain reason, the same in every app: "it is too
  long", "this message was deleted, or you can no longer write here", "you can
  no longer write here", "this team is archived", "too many at once, try again
  in a moment", "your computer’s clock is wrong; set it and try again", "you are
  signed out; sign in again", and "something went wrong, try again" for
  anything else. The relay's own words are never one of them.
- `tooLarge` / `uploadLimit` / `UPLOAD_LIMITS` (new): the relay's size limits —
  a GIF 10 MB, another picture 50 MB, anything else 100 MB (Cloudflare refuses
  a larger body) — checked before a file uploads: "Too large: the most is 10
  MB".
- `uploadRefusal` (new): the line on a file's card when its upload is refused,
  from protocol's `upload failed: <status> <body>`: the limit the relay named,
  "This type of file can’t be added", "This file could not be read", "Too many
  at once, try again in a moment", "Sign in again", "You can no longer add
  files here" or "Could not upload, try again".

## 0.32.0 — 2026-11-04

**SPEC: §6.4's new "Resolving a thread", §6.5's three states of a top-level
message, and C51 — read differently; nothing written** (ONE-2; record
anyone-who-may-comment-resolves-or-reopens-a-thread-and-the-newest-counts).

- `foldThreads` (new): one shape for a message, a reply and a thread, folded
  from a conversation's events — its messages, and the edits, reactions,
  deletions and resolutions read by `#e` on them. A `Message` carries its
  author, time, folded body and edited mark, files, cards, parts, links, a
  comment's block run and quoted words, and its reactions by key. A `Thread`'s
  top-level message is `present`, `deleted` (its author's `kind:5` came back)
  or `missing` (only replies were read), and a deleted one keeps its replies
  and its last state and is not `resolvable`. A reply or reaction its author
  deleted is left out; a `kind:5` by anyone else hides nothing.
- `resolutionOf` (new): a thread's state is its newest `kind:9101` in §6.3's
  order (`ts`, then `created_at`, then the higher id), whoever wrote it. One
  filed outside the message's Folder, or with no `h`, changes nothing, and a
  `support` outside the thread is dropped. **Read differently:** a resolve and
  a reopen in one second now fold by `ts`, where `decorationsOf` sorted by
  `created_at` then id.
- `decorationsOf`: a resolution's target is its **first unmarked `e`** and no
  later one (it skipped to the first `e` naming a target). `Resolution` gains
  `orderMs` and `folder`; its last entry is no longer the state on its own.
- `placeLines`, `writtenUrlOf`, `urlNames` (moved in): the one line rule for a
  link alone on its line (§13.2, §13.6.2, C21), replacing Peek's and Ship's
  `messageLines.ts`, Leaf's `commentLines.ts` and Peek's `urlNames`. A row's
  `url` is the URL as written only when it names the row's own file.
- The conformance fixture folds real events read back off production, written
  by QA-1 and QA-2: a deleted comment with a reply, a resolve carried by a
  reply, a resolve and a reopen in one second, an edit and a comment on quoted
  words.

## 0.31.0 — 2026-11-04

**SPEC: §6.13's `matches` is read for `[`; nothing written** (ALO-5; record
search-finds-a-file-by-the-words-of-its-current-fields).

- A `ReferenceCandidate` may carry `matched`, the fields a relay's search found
  the typed words in, best first. `rankReferences` offers such a file though
  its title does not hold the words: after every title match, a summary or key
  match before a text-only one.
- A file offered from a nearer tier keeps what a search found it by and the
  words shown for it.

## 0.30.0 — 2026-11-04

**Wire: nothing written or read differently** (TEA-8; SPEC §3.2). A team is
called a team: `openingWords` names a `39000` "Team", `archivedLine` writes
the noun it is given in sentence case ("Unarchive the team"), and the
builders' refusals say team id.

## 0.29.0 — 2026-11-03

**Wire: nothing written or read differently** (TEA-5; SPEC §11.8).
`teamMembersOf(team, roster)` (new): everyone the team's current `kind:39002`
lists, each with when the team reached them (their last `9000`, `9021` or
`9007` since a `9001` or `9022`, else the roster's time), in the order they
joined. Read from the same roster facts `placeFilters` asks for, so a team's
people are the same in every app. Followers are never listed: which teams you
follow is yours alone.

## 0.28.0 — 2026-11-03

**SPEC: §11.8 *Places and following* — the shared fold for places, and a
level is never a placement** (TEA-4). Needs protocol 0.51.0.

- **Read differently, always (F2):** a `follow:<P>` change is a membership
  field, as `member:<P>` is. Its `p` places nobody, alone or in a `set`, so
  `membershipOf`, `membersOf` and `foldMemberships` no longer make whoever
  chose a level a member of every conversation on the place. Before this, a
  reader treated `follow:<P>` = `important` as an assignee-like placement.
- `followingOf` (new): whether a person is in a topic, a space or a team's
  chat, at All or Important, and since when, from ways in 1–4 (a level they
  chose, a join or an Add, authorship, a team's default), their own acts read
  in one order, an archived team holding nobody, and the private `off` list.
  `placeKindOf` and `placeFilters` (the reads it needs) beside it.
- `unreadOnPlace` / `isUnreadOnPlace` (new): what lights on a place — at
  Important a new conversation, a reply in a conversation the person is in
  and a mention; at All everything from the moment All was chosen (Miky,
  2026-11-03: choosing All never brings back older replies); a mute already
  kept still lights only mentions. A `member:` or `follow:` change filed in
  another Folder is ignored (§6.2).
- `buildLevelChange` and `followField` (new): the `follow:<P>` change, signed
  by `P` for `P`, value `all`, `important` or empty.
- `parseTeamsBlob`, `serializeTeamsBlob`, `buildTeamsEvent`, `teamsFilter`,
  `TEAMS_D_TAG` (new): the private `estiva:teams:v1` list.
- Nothing calls the new reads yet: apps keep today's dots until the
  following switch.

## 0.27.0 — 2026-11-03

**SPEC: §6.4 "A comment in both forms", §11.6 and §11.8 — behind the switch, a
file is written by its id** (ALO-4; C44). Needs protocol 0.51.0.

- `buildComment` and `buildReply` take `inOrder` (the relay's
  `files.requires_prev`, `RelayFileReads.inOrder`): on a file of a kept type a
  comment carries `A`, `K` kind, `P`, `O`, `K` type, `a`, `k` kind, `o`, `k`
  type, then `p`; a reply `A`, `K`, `P`, `O`, `K` type, then `e`, `k 1111`,
  `p`. Without it, as before.
- `fileReadMarkers` (new): the markers a read of a file writes, under
  `file:<d>` and its address once its type is kept in order, under its address
  alone before.
- **Wire, always:** `buildMembershipChange` carries `["O", <d>]` after its `a`
  when the file's `d` is an id (§6.2's SHOULD, as every change interop builds
  since 0.73.0). Additive: a reader that knows only `a` reads it as before.

## 0.26.0 — 2026-11-03

**SPEC: §6.4 "A comment in both forms", §6.2, §11.1 and §11.8 — a file named
by its id is read beside its address** (ALO-4; C44, C45). Nothing this
package writes changes; readers first, so every app reads these forms before
any app writes them. Needs protocol 0.50.0.

- **Comments.** A `kind:1111` whose root (its `A`, or its `a` when it has no
  `A`) and `O` name different files is about neither: `anchorsOf` and
  `anchorIdsOf` return nothing for it, so it lists under no file and is in no
  file's stream. `isCrossedComment` (new) says so. `isAbout` (new) says whether a
  comment or a reply is about a file by its `A`, or by its `O` where it has no
  `A`; `isCommentOn` and `streamOf` read it. `referencesAddress` counts an `o`
  or `O` with the file's id, and a crossed comment names no file, so
  `strengthOn` and `threadStrength` make it no mention either.
- **Read state.** A blob keeps a `file:<d>` key (a lowercase UUID; any other
  `file:` key is dropped). A file's marker is the later of its address key and
  its `file:<d>` key (`streamMarkerOf`, new), wherever `isUnread` and
  `effectiveReadAt` read a file's stream. `fileIdContext` writes the key.
- **Membership.** A change counts for a file when its first `a` names it, the
  one the relay checks it against, and any `O` it carries is the file's id. A
  change with no `a` (the relay checks it against nothing), one whose first
  `a` is another file, and one whose `O` names another file add nobody. A several-field change (`set`) places the people its `p` names when
  a field it sets has a value; it never carries a `member:<P>`.
- **An address and an id are one file only at the full address** (§6.4,
  2026-11-03). A comment is about its `A`, or its `a` when it has no `A`; its
  `O` decides only when it has neither. One with two `O`s or two `A`s, or
  whose root is not a file kind's address with the `O`'s id, is ignored. An
  `O` with a file's id under another author's address names that file
  nothing: not a comment, not a mention, not in its stream.

## 0.25.0 — 2026-11-03

**SPEC: none changed.** Peek's rule for a list row's dot moves here, so Ship
and Peek judge a topic's dot the same way (SHIPS-2). Each is Peek's code as it
ran, made pure: the read state and the muted list stay the app's to decrypt
and hand in.

- `streamHasUnread(messages, context, terms, frontier, isMentioned)`: §11.8's
  four conditions over bodiless messages (`StreamMessage`: id, at, by, root).
- `membershipQueries(pubkey, now)`, `foldMemberships(pubkey, events, now)`:
  the three filters bounded by the 90-day horizon (`HORIZON_SECONDS`,
  `MEMBERSHIP_LIMIT` per filter), folded per candidate file, a created file
  the viewer's from the horizon's start; the ids that name the viewer.
- `streamTermsOf(key, read, me, muted)`: member, since and muted for a file;
  a Folder's own stream has no members. `membershipJudges(key, read, me)`:
  whether the horizon has a word on the viewer there. `authorOfAddress`.

## 0.24.0 — 2026-10-30

Three of Katerina's calls from the widget review (30 October), once for
every app.

**`[` lists Files first, and finds a message by its own words** (item 19).
`referenceSectionsOf(ranked)` gives `rankReferences`' two sections in the
order every app draws them: Files, then Messages (CON-26's ranking had
Messages above Files, so typing a file's word picked a message instead).
`messageCandidate(message, tier, nameOf, { resolveLink })` builds a
message's row as Peek, Ship and Leaf each built their own: its reference,
its author, its opening words as the caption, and `messageWords(body,
nameOf)` to be found by — what its writer wrote, with no URL and no type
word for a file or message it names, so a message is no longer found by the
raw text of a link in it. Each app passed the raw body as `search`.

**A link in a message preview reads as what it names** (item 20).
`openingWords(body, nameOf, { resolveLink })` reads a bare app URL the app
has resolved (§7.7) as the reference it names, "Issue" or "Message", as its
chip would (§13.6.2, "A bare app link reads as a reference"), never as the
raw URL. One nothing claims, one not answered yet, one in code and one in a
link's words stay as written. Without `resolveLink` it reads as before.

**An edit box shows the message's card, with its ✕** (item 36). With the
message's folded `embed` set as `folded`, `boxLinksOf` and `boxReadOf` give
the edit box the card the message has, while the edit still names its file,
so it can be seen and taken off there; otherwise, as before, the default
for a file the edit names first. A value the set holds as `none` (✕ after
sending) gets no default again, even when its link is taken out and put
back: a card taken off stays off (SPEC §13.6.2 lets a writer give it one;
these apps no longer do). `embedsToEdit` follows: the message's own card
kept leaves the set as it was (`undefined`, where it carried the set with
that card `detailed`, which draws the same); ✕ on it sets it `none` — which
also fixes ✕ on a link put back whose card the set still carried, which
used to keep the card.

SPEC: none changed. Nothing is read differently; what an edit writes stays
within §13.6.2's "The default on an edit".

## 0.23.1 — 2026-10-30

**A word typed right after a chip is sent a space apart from it.** A chip
is written as its address: a URL chip as its URL, a person or a message as
its `nostr:` URI. A word typed straight after it, with no space, was written
onto that address (`…/p/<id>test`), which names nothing, so every app drew
it as a plain web link (Katerina, 2026-10-30). `composerText` now puts a space
between a chip and what follows it when that would read as more of the
address, by protocol's `continuesUrl` rule: anything but a space, a
sentence's closing punctuation before a space or the end, or a character an
address never holds (`<`, `>`, a quote or a backtick). Two chips side by
side get one too.

SPEC: none changed. The reader is as it was; what is written now reads back
as the chip that was in the box, by a reader of any version.

## 0.23.0 — 2026-10-29

**A merge that is missing a slot says so** (PEE-68). `fetchReadState`
returns `complete: false` when a slot's `/nip44/decrypt` was refused and the
cache holds no earlier copy of it — typically a new tab whose first round drew
a 429. That slot's markers are absent from `merged`, so what was read through
that installation looks unread until the next merge, and an app judging unread
on it shows items as new and then drops them. An app must not judge unread on
an incomplete merge: keep the frontier it had and read again soon. A refused
slot with an earlier copy, and a slot that will never decrypt, leave the merge
complete; an unreachable relay is `complete: false` as well as
`reachable: false`.

SPEC: none changed. §11's merge is unchanged; this reports when the merge
could not see every slot.

## 0.22.0 — 2026-10-28

**The line on an archived file, once for every app and the agent** (PEEKM-8;
record *a-file-is-archived-with-the-closest-archived-file-above-it*).
`archivedLine` moves here from `@estiva-app/ui`, which re-exports it, so the
agent's refusal prints the words Peek, Ship and Leaf show without a React
package. New: `options.in` names where to unarchive, for an app with no
Unarchive of its own ("Archived. Unarchive it in Peek to comment."), and
`options.to` says what waits ("…to edit.").

SPEC: none changed. It words §6.5's archive as read; nothing is read or
written differently.

## 0.21.0 — 2026-10-27

**Wire behaviour: nothing changes** (PEEKM-7). The composer reads `[words](url)`
by protocol's `linksOnWordsOf` instead of its own copy of the pattern; the
words and links it writes are byte for byte as before. Needs protocol 0.45.

## 0.20.0 — 2026-10-27

**Who `@` offers, and a comment's opening words, once for every app**
(PEEKM-6; record *a-conversation-is-one-shared-thing-and-only-its-colours-are-the-apps*).
`namedProfilesOf`, `rosterOf` and `mentionablePeople` map the relay's NIP-43
roster (`kind:13534`) and each key's `kind:0` into the people `@` and `!@`
offer: the roster's named profiles, agents included, never the viewer, by
name ignoring case and accents (`byName`). `openingWords` is a message's
caption on one line, as `[`'s row for a comment shows it: marks and line
prefixes gone, a link as its words, a person as `@Name`, and any other
reference by its type word ("Issue", "Message", "File") so it is never blank
(SPEC §13.1). Peek, Ship and Leaf each had their own copy, and Ship's and
Leaf's dropped a reference and kept a link's raw `[words](url)`.

SPEC: none changed. These read §13.1's references and NIP-43's roster as
before; they only move the reading into one place.

## 0.19.0 — 2026-10-27

**An edit with no files takes every file off** (SPEC §6.8 as amended in
estiva-docs#334; record *an-edit-is-the-whole-new-message*; 8de3e4b4). A
message's files are the `imeta` of its latest edit, and an edit listing none
leaves it with none; before, an edit with no `imeta` meant "unchanged" and the
latest edit carrying any won. `foldAttachments` drops a message whose latest
edit lists nothing, and `EditFold.attachments` is now always present — the
latest edit's set, empty for none. Cards (`embed`) keep their fold. Every
writer has listed a message's files on every edit since 27 Oct (Peek, Ship,
Leaf, estiva-agent), and the messages whose files this would have hidden were
re-saved first, so nothing on production changes but the ability to empty.

## 0.18.0 — 2026-10-20

**An edit opens a nested list nested** (SPEC §13.2; PEE-57; Miky,
2026-10-20). `composerDocument` reads a message's indented list item under the
item above, through protocol 0.42's reading, so editing a message with a
second-level item keeps it there and `composerText` writes the same text back.
It needs protocol 0.42.0 or later. What a send writes is unchanged.

## 0.17.0 — 2026-10-20

**A mention in a file's text adds the person** (WBD-2; record
*a-mention-in-a-files-text-adds-the-person-with-no-unread*).
`mentionAddsFor(writer, atMs, { file, folder, saved, editedFrom })` is the one
helper every writer of a page or a description uses: it returns the Add
(`member:<P>` = `true`, `buildMembershipChange`'s event) for each person the
saved text names by `nostr:npub` and the version it was edited from did not. A
creation passes `editedFrom: null`. A typo fix returns nothing, the writer is
never added, and a run in code or a code block names nobody.
`peopleNamedInText` reads a block document (a `reference` mark's `uri` only)
or marker text. Being added shows no unread: that belongs to a document's own
read state, shaped later.

Nothing in how a conversation is read changed, so an app on 0.16 reads
everything as before, and folds the Add as a join.

SPEC: §11.8 *A mention in a file's text*, *Being added is not unread by
itself*; §13.1 *A file's text is not a message*; §7.3 `format`; C28.

## 0.16.0 — 2026-10-19

**What a comment box shows under itself, for every app's box** (COMM-8; record
*a-link-on-words-counts-toward-the-card*). `boxReadOf(doc, context)` reads the
shared box's document as a send writes it and answers the one file that gets
its default card, the live `part` of each block link (one per file, at most
`MAX_PARTS`), and the URLs it names for the app's resolver to ask about.
`embedsToSend` / `embedsToEdit` / `withoutCard` / `namedBefore` are Peek's
`lib/boxCard.ts` rules, moved here so Leaf, and Ship on the shared box, write
the `embed` set as Peek does. One change from Peek's copy: a link to a block of
the file the conversation is on is its chip only and writes no `part` (Miky,
2026-10-19).

**A link on words is sent.** `composerText` writes words carrying a `link`
mark — a URL pasted over them in the box — as `[words](url)`; until now the
block bridge wrote the words and dropped the link. Words holding a bracket, or
in code, keep their words only. `composerDocument` opens `[words](url)` as the
words with a `link` mark, so an edit shows the link as it was drawn.

Takes `@estiva-app/protocol` ≥ 0.40.0, where a link on words names its file.

SPEC: §13.6.1, §13.6.2 — no rule changed; this package now writes what they
already say, as Peek and Ship do.

## 0.15.1 — 2026-10-19

**`-"…"` leaves a phrase out**, as the relay reads it (buzz#32).
`referenceMatch` drops a text that holds those whole words next to each other,
in order, so `remov -"short summary"` no longer finds *Remove Short summary…*
while `remov -"summary short"` still does. In 0.15.0 the `-` was dropped and
the phrase became one to find, the opposite. A `-"` whose quote has not closed
yet ends the query, so a phrase being typed to leave out never turns into
words to find, and a query of only `-"…"` matches nothing.

SPEC: §5.2 — no rule of §6 or §9 changed. §5.2's text does not name
`-"phrase"` or an unclosed `-"` yet; an estiva-docs follow-up adds both, and
until then buzz#32 and this package are where the rule is written down.

## 0.15.0 — 2026-10-19

**Search matches every typed word as the start of a word** (record
*search-matches-every-word-as-a-word-start*). `referenceMatch` now keeps a
text only when each typed word starts one of its words, in any order; `"…"`
needs those whole words next to each other, in order; `-word` drops a text with
a word starting that way; a quote with no closing partner is ignored; `or` and
`key:value` are ordinary words; punctuation at a typed word's ends is ignored.
A query that only leaves words out matches nothing. A match inside a word is
gone: "ssue" no longer finds "issue". A hit where every typed word is a whole
word now ranks above one where a word is only started, so "short" lists
*Remove Short summary* above *Shortcuts*: the scores are 8 the whole text, 7–5
whole words (its start, one run at a word start, every word somewhere) and 3–1
the same for word starts; only `> 0` was ever read outside this package.
`referenceSearch` no longer lets an empty answer for words that are only left
out (`-draft`), or for a query with a quote still open (`"x -y`), stop a longer
query.

SPEC: §5.2 changed — a relay matches every typed word as a word start on a REQ
and on `/query` alike, and a reader's check of a title uses the same rule, so
it never drops a hit the relay found.

## 0.14.0 — 2026-10-19

**A reply to a comment on part of a page copies that comment's place**
(COMM-5). `CommentRef.place` takes the comment's `block` and `quote` tags, and
`buildReply` writes them verbatim after its `p`, before its `h`; any other tag
handed to it, and any `block` or `quote` among the reply's own `tags`, is
dropped. `placeOf(comment)` reads a comment's place off its event. So a thread
keeps its place on the page when its comment is deleted, and an app holding
only a reply can place it (record *a-reply-on-a-page-keeps-its-threads-place*).
A caller that passes no `place` writes the reply as before.

SPEC: §13.6 changed — a reply now copies its top-level comment's `block` and
`quote` instead of carrying none; a reader places a thread by its comment's
anchor while it is readable, else by its earliest reply's.

## 0.13.0 — 2026-10-17

**What the shared comment box holds, as the message it writes, and back**
(COMM-2). `@estiva-app/ui/editor`'s `CommentBox` hands its app the editor's
document; `composerText(doc)` is the trimmed marker text a send writes and the
keys its urgent chips name, for `urgentTagsFor`. `composerDocument(text,
labels, urgent?)` opens an edit or a draft with its people and references as
chips again, and leaves as a `reference` whatever the app cannot name, or one
with marks or a card. `withoutNewUrgency` (an edit makes nobody newly urgent)
and `composerDraft(store, key, labels)` (a `DraftStore` in the box's terms)
come with them. Moved from Ship's `composerTriggers.tsx`, byte for byte in what
they write, so every app's box writes the same text.

SPEC: none changed how this package reads or writes; §13.1 is written as
before.

## 0.12.0 — 2026-10-16

**A `[` row carries the file's summary, and a Leaf page is a type `[` names**
(SUM-7). `ReferenceCandidate.summary` is a file's summary (SPEC §6.12), plain
text on one line, for the row's second line; absent when the file has none.
`ReferenceType` gains `'document'`, a Leaf page (`30842`), which `[` offers in
every app (Miky, 2026-10-16). Ranking is unchanged: the summary is not matched,
so search keeps to titles and refs.

SPEC: none changed how this package reads or writes; §6.12 is read by interop.

## 0.11.0 — 2026-10-13

**Cards fold like attachments** (OPT-16): `foldEmbeds(events)` is every
message's `embed` set, replaced by the latest edit carrying any, as
`foldAttachments` does for `imeta`. An edit with none leaves the set, and
`["embed", v, "none"]` removes a card. An edit that changes only the cards,
with a byte-identical body, is still not marked edited. Needs
`@estiva-app/protocol` 0.31.0 for `embedsOf`.

SPEC: §6.8 (an edit changes the body, the attachments and the cards) and
§13.6.2, with conformance row C20. Nothing this package writes changes.

## 0.10.0 — 2026-10-06

**Edit and Delete only on your own message** (SHI-29):
`offersEditAndDelete({ viewer, author })` is now viewer equals author, and
`authorIsBot` is gone. An agent's message no longer offers the controls to
every viewer: the relay accepts them only from the agent's NIP-OA owner, whom
no app can identify, so everybody else saw a control that always failed. An
unknown viewer is offered nothing.

SPEC: §6.5's 2026-09-29 rule and C14, amended 2026-10-06 — an app SHOULD NOT
offer Edit or Delete on a message the viewer did not write, an agent's
included. Nothing on the wire changes; the relay still adjudicates.

## 0.9.0 — 2026-10-06

**A restored draft keeps an urgent mention urgent** (CON-31): a draft now
keeps whom it names urgently beside its text — `write(key, text, urgent?)`
and `readDraft(key)` → `{ text, urgent? }`. The text cannot say it: an urgent
mention of somebody with a key is the same `nostr:npub…` as an ordinary one,
so a restored draft was sent without its `urgent` tag. `read` still returns
the text; a draft kept before this reads as text alone, and a malformed
`urgent` list costs the urgency, never the words.

SPEC: none. Drafts are local and never on the relay; the send writes §13.1's
existing `["urgent", <pubkey>]`, now also for a restored draft.

## 0.8.1 — 2026-10-06

**A sentence after an unmatched `[` stops asking the relay** (08d7f243):
once `referenceSearch` has an empty answer for a query, a longer query that
only adds whole words to it answers no hits without asking. Relay search is
every word with the last as a prefix, so it could not find anything. A failed
query is not an empty answer and never stops a longer one.

SPEC: none. Nothing is read or written differently; fewer searches are asked.

## 0.8.0 — 2026-10-06

**A refresh decrypts only the slots that changed** (Peek 23130326):
`fetchReadState` takes an optional caller-owned `SlotCache`
(`createSlotCache()`). A slot whose content is unchanged is not decrypted
again; one that will never decrypt is not asked again; one whose decrypt is
refused keeps the markers it last decrypted to. Our own slot is asked first,
and the first refusal ends the round's asking. `Nip44.decrypt` now means
something by how it fails: `undefined` for never, a throw for not this time.

SPEC: none. §11.3's merge is unchanged; an older blob of a slot is a subset
of what the slot now holds, so merging it is never wrong, only behind.

## 0.7.0 — 2026-10-05

**The thread rule takes effect** (CON-34): `THREAD_RULE_FROM` is `1791226800`
(2026-10-05T19:00:00Z), a second chosen to fall after Peek and Ship both run 0.7.0. A reply after it is read
only by opening its thread; one before it is still read by reading its
stream, so nothing read before the cut-over lights up again.

SPEC: §11.3's T0 is set to the same second. A minor, not the patch 0.6.0
planned: from T0 a reply is read differently, and two apps on 0.6 and 0.7
would disagree about it.

## 0.6.1 — 2026-10-05

**Typing an issue's ref after `[` finds it** (PEE-21; Miky asked for it on
CON-33). `rankReferences` scores a file on its `search` as well as its title,
the way it already scored a message on its text; interop 0.50.0 sets an
issue's `search` to its current ref. New: `refMatch`. A ref matches only from
its start, and only once what is typed has a digit or a hyphen, so `con` on
the way to "Conversation…" matches titles only (Miky, 2026-10-05). SPEC: none,
nothing read or written changed.

## 0.6.0 — 2026-10-05

**The thread rule** (CON-34, Miky 2026-10-03/05): a reply after the cut-over
is read only by opening its thread, never by reading the stream it sits in.

- `effectiveReadAt` for a `thread:` context is
  `max(merged[thread], merged["reply-floor"], min(merged[stream], THREAD_RULE_FROM))`;
  any other context keeps NIP-RS's `max(own, stream)`. `isUnread` and
  `unreadIn` judge by it; `threadReadAt` is the same rule from three loose
  markers, for an app that does not hold the merged map.
- `THREAD_RULE_FROM` ships as `MAX_TIMESTAMP`, which keeps the old stream
  term. A patch sets it to a date once Peek and Ship both run 0.6.
- The floor alone is not a frontier: with no thread or stream marker,
  `threadReadAt` is `undefined` and the absent-marker rule still decides;
  `belowReplyFloor` adds what the floor reads, and `isUnread` applies it.
- `REPLY_FLOOR_CONTEXT` (`"reply-floor"`) is a publishable context, merged by
  max. `advanceContexts` now caps through `capReadStateContexts`, which never
  evicts the floor and raises it to the newest `thread:` marker it drops, so
  no reply somebody read lights again. `capContextsToBytes` is unchanged for
  maps that are not read state.
- Only the cap raises the floor: `advanceContexts` refuses one among its
  updates. `mergeSlots` keeps it past the 10,000-context cap, raised by the
  `thread:` markers that cap drops, and takes a slot's floor as at most that
  slot's `created_at`.

SPEC: §11.1 (the floor's context), §11.3 (the rule and its divergence from
NIP-RS), §11.6 (eviction raises the floor). A MINOR: an app on 0.5 reads a
blob holding the floor without it, which is today's rule.

## 0.5.1 — 2026-10-03

**`[` never offers the file you are writing in** (PEE-21, Miky 2026-10-03):
its messages already lead Messages, and a widget pointing back at the page
you are on is no use. `rankReferences` takes `exclude`, the addresses no Files
tier offers. SPEC: none — nothing read or written changed.

## 0.5.0 — 2026-10-03

**What `[` offers, and in what order** (PEE-21, CON-26's ranking, Miky
2026-10-02/03). Needs protocol 0.24.0, unchanged.

- `rankReferences({messages, files, query, ownKinds?, caps?})` — two capped
  sections, Messages (this thread or file, then its parent) above Files (this
  Folder, then recently read, then search hits only once something is typed).
  Typed, a better title match beats a higher tier; an archived file goes after
  every other row of the same match, typed or not, and an open issue before a
  closed one; the app's own kinds break what ties are left. `REFERENCE_CAPS`
  is 4 and 6.
- `referenceMatch(text, query)` — 4 whole, 3 start, 2 word start, 1 anywhere.
- `fileReference(address)` — `nostr:naddr…` with no relay hint, the bytes a
  pasted link resolves to.
- `referenceSearch({search})` — the search tier per keystroke: debounced,
  cached, a failure answered as no hits for `retryMs` (5s) and then asked
  again, listeners told when an answer lands. `reset()` it when the signed-in
  person changes.

**SPEC:** none of §6 or §9 changes how this package reads or writes. A file
pick writes what a paste writes and earns `["a", <address>]` through
`referenceTagsFor`, as §13.1 already says; ranking is a client's choice.

## 0.4.0 — 2026-10-02

**A reference records which message it points at** (CON-25, Miky
2026-10-02). Needs protocol 0.24.0, unchanged.

- `quoteTagsFor(body, own?)` — `["q", <event id>]`, one per message the body
  references by `nostr:nevent…` or `nostr:note…`, deduplicated, leaving out
  `own`. A writer appends it to a `kind:9` or a `kind:1111` beside the `p`
  and `a` tags the body earns.
- `eventsNamedInBody` — the ids behind them.

**SPEC:** §13.1 gains the `q` rule (estiva-docs, CON-25): a `q` is an index
of what a message points at, never a reply, and a writer MUST NOT write one
for an event its body does not name. Reading is unchanged — nothing in this
package reads `q` yet.

## 0.3.0 — 2026-10-02

**What a composer's pick writes** (CON-27): SPEC §13.1, unchanged. Needs
protocol 0.24.0, unchanged.

- `mentionText` — a person as the body names them: `nostr:npub…`, or `@Name`
  (`!@Name` when urgent) for somebody with no key.
- `messageReference` — a message as `nostr:nevent…` with its kind and no
  relay hint.
- `urgentTagsFor` and `URGENT_TAG` — `["urgent", <pubkey>]`, one per urgent
  person the body names (CON-17), moved here from Peek.

The bytes are the ones Peek wrote; it takes them from here now, and
`@estiva-app/ui/editor`'s `@`, `!@` and `[` menus write through them. **SPEC:**
none changed — this is the writing half of §13.1 an app had to implement
itself.

## 0.2.0 — 2026-10-01

**Read state and membership** (CON-19): SPEC §11, and §11.8 as amended in
estiva-docs#201, #202 and the placement clarification of 2026-10-01. Needs
protocol 0.24.0, unchanged.

- **Membership** (`membership.ts`, §11.8): `membershipOf`, `membersOf`,
  `streamOf`, the discovery `membershipFilters` with `candidateFilesOf`, and
  `buildMembershipChange` (`kind:1851`, `member:<P>`, tags `a field value h ts
  p`). A placement counts by its `p` alone, and only with a non-empty `value`
  (an unassign places nobody). The creation orders before every other event
  for the file, so an edit does not re-join an author who left. The private mute list
  (`estiva:muted:v1`) and the one-time `mutedFromFollowed` migration, which
  never returns a follow.
- **Read state** (`readState.ts`, §11.1–§11.6): ported from Peek and Ship.
  Where the two differed: the cap is in **bytes** (Peek; Ship capped at
  10,000 contexts, which never binds), eviction and the merged cap are
  deterministic to the tie, a coordinate holding another installation's
  `client_id` is reported, and an unreachable relay and an undecryptable own
  slot are kept apart from "no slots" (Ship). Storage, randomness, the relay,
  the signer and NIP-44 are parameters. Peek's `containerContext` is
  `channelContext` here.
- **Unread** (`unread.ts`): `unreadIn` and `isUnread`, §11.8's four
  conditions over §11.3's effective marker.
- `peopleNamedInBody`, which `mentionTagsFor` now uses.

**SPEC:** §9 C17 (membership fold) and C18 (unread for a member) are
`test/membership.test.ts`. Nothing about how a conversation is read or
written in §6 changed.

## 0.1.0 — 2026-09-30

**First release** (CON-5). Extracted from Peek (`src/nostr/fileConversation.ts`,
`src/lib/drafts.ts`), Ship (`src/nostr/edits.ts`, `reactions.ts`,
`references.ts`, `attachments.ts`, the comment builders in `events.ts`,
`src/lib/drafts.ts`) and `@estiva-app/interop` 0.39 (`commentDecorationsOf`,
`editTargetOf`, `REACTION_HORIZON`, `isCommentOn`), lined up to the SPEC as
decided in estiva-docs#178. Needs protocol 0.24.0.

Where it reads differently from one of the copies it replaces — each row is
SPEC §6.9's table, and none changes anything that exists on production:

- **`ts` is trusted only when `floor(ts / 1000) == created_at`** (§6.2).
  Peek's edit fold and interop accepted ±1 s.
- **A `kind:9` is never a comment** (§6.4, CON-20), and **a reply is never a
  root**. Ship's `anchorIndex` and interop's `isCommentOn` read a `kind:9`'s
  unnamed `a` as a comment; interop's applied per event, so a reply carrying
  `a` would have listed twice.
- **A nested chat reply files under its `root`-marked `e`** (§6.4). Peek's
  channel read dropped it.
- **Reactions** (§6.6): target is the last 64-hex `e` (Ship and interop took
  the first), the emoji is untrimmed and empty is `+` (Ship trimmed and
  skipped empty), one per `(target, pubkey, emoji)` (Peek and interop counted
  every event), and a read at the relay's page ceiling is reported
  (`reactionEventsCut`).
- **The horizon** is the newest 100 by `created_at`, ties on the higher id —
  interop's rule; Ship broke ties by thread order.
- **Edit and Delete** are offered on the viewer's own message and on a
  `bot: true` author's (§6.5, `offersEditAndDelete`).
