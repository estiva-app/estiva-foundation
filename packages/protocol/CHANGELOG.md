# @estiva-app/protocol

Every entry answers the wire question explicitly, including when the answer is
nothing (ADR 0002 §4b). A change to the bytes an app publishes is a MAJOR — in
`0.x`, a MINOR — even when no TypeScript signature moved.

## 0.85.0 — 2026-12-27

**Wire bytes: an Artifact's saved body can hold less.** `sanitizeHtml` drops a
CSS value or `@`-rule condition (a `<style media>` included) holding `<`
anywhere, inside a comment or a string too, where it used to look only past
the comments. The kept stylesheet is written as it came, comments and all, so
a reader that put it in a page without `serializeHtml`'s escape could have had
it end its `<style>` early. A custom property whose name is not a plain name, and
a value, selector or condition ending in a backslash, are dropped too: each could
change how the CSS after it is read. The only `url()` that stays is a plain place in the page, `url(#id)`, and a
selector holding a `url(` or a `-->` is dropped, both for the same reason. An app that draws an Artifact takes this
version, since a reader runs the same check. Nothing else changes for a reader.

## 0.84.0 — 2026-12-18

**A write made while the relay restarts waits for it and goes through** (LFB-17; record a-busy-relay-says-it-is-busy:
"the same for a `502` from the proxy while the relay restarts"). A relay deploy takes 18–19 s from stopping to healthy,
and in a browser the proxy's `502` arrives as no answer at all ("Failed to fetch"): its error page carries no CORS
headers. On 10 Dec a document made on Leaf's Home in that window failed at once. Now, in an app that
asked to wait (`writeWaitMs`), a publish that gets no answer, or a busy one after the quiet retries, is sent again after
2, 4, then 8 s, jittered, for up to `RELAY_AWAY_WRITE_WAIT_MS` (30 s) from when it was made, holding the write
lane and telling `onWriteWaiting` as the rate-limit wait does. In such an app a team command (`kind:9000`–`9022`,
`kind:1852`), which the relay applies as it arrives, holds the lane from its first send, so one sent again never lands
after a later one. Still away at the end, the caller gets what it got
before: the network's own error thrown, or the busy answer, so a person whose device is offline hears so after half a
minute rather than at once. Only the publish waits: an action that reads first can still fail at its read. Any other
failure, and an app that did not ask to wait, is unchanged. New:
`gotNoAnswer(error)` (the browsers' "Failed to fetch" / "NetworkError …" / "Load failed", as platform's
`failureReasonOf` reads `not-reached`).

**Wire:** nothing changes. The same signed event is sent again; a copy that did land comes back `duplicate:`, which is
saved.

## 0.83.0 — 2026-12-17

**A read on the live connection tells the page's open tally what kind of request it is** (EVE-9; record
a-page-open-timing-also-carries-its-slowest-relay-request): a subscription says `live`, a catch-up `catch-up`, each
whether the socket was not live yet when it was asked, and the event kinds its filters name. Nothing else of a filter
is told. `waitingOn(kind, ask?)` and `filterKinds(filters)` in `open-wait.ts`; inert when no app keeps a tally.

**Wire:** nothing changes.

## 0.82.1 — 2026-12-16

**A signal Claude marks on a whole block that opens with a lead-in is titled by that lead-in alone** (CLAUD-7; Miky,
16 Dec: "Lead-in alone"). `<strong>Drop the role picker</strong>Everyone gets…` gave the title "Drop the role
pickerEveryone gets…", seen in Ship's signal lists; it is now "Drop the role picker". A lead-in is a heading, or a bold
run of two words or more that is not a label ending in a colon ("Note:"). Any other block keeps its own words as its
title. The block's text, its quote and its id are unchanged.

**Wire:** no shape changes. Only the words of a new signal's `title` differ; signals already saved keep theirs.

## 0.82.0 — 2026-12-15

**Wire bytes: new, for a new type; and a reader change.** An Artifact
(`osnova.artifact`, an AI-made page) keeps its text as an `estiva-html-1` body
(SPEC §13.7). New: `HTML_ALLOWLIST` (the list estiva-docs publishes as
`protocol/estiva-html-1.json`, printed by `scripts/emit-html-allowlist.mjs`),
`sanitizeHtml`, `sanitizeCss`, `htmlBlockDocument` (the body as §13.3 blocks,
so runs, comment anchors and signal sources read it), `htmlNodesFromDom` (a
browser's parsed nodes, for a reader), `serializeHtml`, and the save as data,
`planArtifactSave`: the body kept to the allowlist, every block given a
`data-block` id (kept from the stored copy, or matched by its words), the
maker's `data-signal` and `data-comment` turned into signals and comments
minus any a person already reviewed, and a page over 512,000 bytes refused.
`artifactRootEvent` writes its first record (`kind:30852`,
`["k","osnova.artifact"]`) and `artifactSignalMark` its signals' marks. A new
entry point, `@estiva-app/protocol/artifact-save`, parses a page with parse5
(the package's first non-crypto dependency, kept to that entry point: Miky,
2026-12-15), so an app that only reads never loads it.

**Reader change:** `toRenderTree(value, 'unknown')` now draws nothing, where it
drew the body as one paragraph: an Artifact's HTML would have shown as up to
512 KB of source in every app (SPEC §13.4, §13.5). The title and summary stand
in. Apps pick it up with this release, before any Artifact is written.

## 0.81.0 — 2026-12-11

**Wire bytes: changed, for writers that tell someone.** An event that tells a
person also carries the searchable word `["t", "told"]`, after its `p`: a
signal's `deleted` change made by `highlightChangeEvent` with `tell`, and an
agent's mark made by `markHighlightEvent` with `tell` (SPEC §6.1, §11.8; HIGH-9;
record a-change-that-tells-someone-carries-the-word-told). A reader finds what
tells it with one read, `toldFilter(me)` =
`{"kinds": [1851, 30852], "#p": [me], "#t": ["told"]}`, instead of every change
that names it (a Journal decider, an assignee). A delete or mark that tells
nobody, and a restore, carry neither; a restore given `tell` is refused. The read
only finds candidates, since anyone can write `p` and `t`: a reader shows a delete
only when it marked the signal, its agent did, or it wrote what it marks. New
exports: `TOLD_TAG`, `toldFilter`.

## 0.80.0 — 2026-12-10

**Wire bytes: new, for writers that pass it.** An agent's mark names whose file
it is on (SPEC §6.1, §11.8; HIGH-5). `markHighlightEvent` takes `tell`, one
public key, and writes it as the first record's one `p`: whoever made the file
(or the person the agent that made it works for), when that is not the agent's
own person. It tells them and places them on nothing (record
an-agents-mark-on-a-page-someone-else-made-names-them-and-places-them-on-nothing);
they read such marks with `"#p"`. Without `tell` the bytes are unchanged, so no
existing writer changes.

## 0.79.0 — 2026-12-09

**Wire bytes: new, for writers that call them.** Marking a passage, and a
highlight's changes (SPEC §6.1, §6.2, §11.8; HIGH-4). `markHighlightEvent(mark,
createdAtMs)` is a highlight's first record marked from a file: `d`, `k`, `h`
(the file's own team), its title, its word when it has one (none: not sorted
yet), and `o` plus `sources`; never a status or an `about`.
`highlightChangeEvent(change, createdAtMs)` is a change to one of its fields;
a `deleted` change may carry `p` for the people it tells (whoever marked it),
which places nobody on it (record
a-delete-names-the-people-it-tells-and-places-them-on-nothing). No existing
writer changes.

## 0.78.0 — 2026-12-09

**Wire bytes: none.** Reading a page's highlights (SPEC §6.1, 589dd295).
`resolvePassage(passage, value, format)` places a passage of blocks in the
file's current text with a comment anchor's states (§13.6): `resolved` with
its words, `reworded` (not gone), `detached` (cut). `markedByPerson(root,
sourcesSigners, isPerson)` is whether a person marked a highlight, adding a
passage counting as marking. `highlightStanding(gone, keptByPerson)` is what a
reader does with it: `standing` while any passage is left, else `kept` when a
person marked it or an app added it, else `gone` (drawn and listed by no
reader, back when a passage is).

## 0.77.0 — 2026-12-09

**Wire bytes: new, for a highlight with sources.** A highlight made from a
file holds its passages of that one file in its `sources` field (SPEC §6.1):
`highlightSourceTags({ file, passages })` writes `["o", <file d>]` and
`["set", "sources", <JSON list>]`, each passage a run of blocks with the save
it was read in (`{ blocks, pin, quote? }`) or a comment on the file
(`{ comment, quote? }`), `quote` being a comment's. `withPassage(current,
passage)` is the value a change writes to add one: the list only grows.
`passagesOf(value)` and `highlightSourceOf(root)` read them back exactly as the
relay checks them, and `undefined` for anything it would refuse;
`highlightsMarkedFromFilter(ids)` is a file's read for the highlights marked
from it. The relay stores the highlight only when everyone who reads it can
read the file (`restricted: source-readers`) and every passage is in it
(`invalid: bad-source`). Nothing already written changes.

## 0.76.0 — 2026-12-08

**Wire bytes: unchanged.** The live relay tells the page's open tally (in
`@estiva-app/platform` 0.26.0) how long each read waits: from the request
until the relay's stored answers end (EOSE), a final close or the
caller's close, and each NIP-77 comparison until it resolves. Live updates
after EOSE are not a wait. Inert unless an app keeps a tally; only the time is
told, never the filters (EVE-1).

## 0.75.0 — 2026-12-05

**Wire bytes: unchanged; how long a comparison is waited for changes.** A NIP-77
comparison the relay has not answered by its timeout, on a socket that has
brought any other frame since its wait began, is waited for again, up to
`RECONCILE_SLOW_MS` (20 s, new export) past the timeout, counted per round. A
socket that keeps bringing frames while the relay never answers this one ends
there (Ship's catch-up: 5 s + 20 s, then the plain ask as before); one that
brings nothing ends at the timeout, as before. The relay was building
a big set, not gone: Miky's issue list took it 1–5 s on 5 Dec, and giving up at
Ship's 5 s made Ship ask the whole list instead (5.9 MB, the screen whole at
19.8 s). A relay that sends nothing still ends it at the timeout, as before.

## 0.74.0 — 2026-12-05

**Wire bytes: unchanged.** A request the relay refuses because its NIP-98
authorization was stamped more than a minute from the relay's clock (`401
NIP-98: … event timestamp outside ±60s window`) is signed again, stamped now,
and sent once more, as a refused replay already is (one resend in all). The
stamp is taken before Estiva ID's `/sign` round trip, so a laptop asleep between
the stamp and the relay sent a stamp minutes old, and Leaf said "Could not
load" (LFB-18). New export: `isStaleSignatureRefusal`. A device clock itself a
minute out is still refused: the relay's time is not readable from a browser.

## 0.73.0 — 2026-12-01

**Wire bytes: unchanged; when they are sent changes, for an app that asks.** A
publish the relay refuses as `rate-limited:` (the per-minute quota's `429`, or
an `OK` with that prefix) can wait the time the relay names ("retry in 12s",
else five seconds), jittered, and send the same signed event again, until it is
taken, refused for another reason, or `writeWaitMs` has passed. Off unless an
app passes `writeWaitMs` (`RATE_LIMITED_WRITE_WAIT_MS`, 70 s: past the relay's
fixed minute); `onWriteWaiting(event, done)` tells it a write is waiting.
`onRefused` hears only the last answer, so a write that went through is not
reported. While a write waits, later publishes on the same `Relay` go after it,
in the order they were made: a member added past the limit and then removed
must not land as added. The refusal comes before the relay takes the event, and a copy that
did land answers `duplicate:`, which is saved. On 20 Nov an archive and a save
past the limit made Ship say "Not archived" and "Not saved" (SHI-69).
`isRateLimitedRefusal(result)` and `rateLimitHintMs(reason)` name the case.

## 0.72.1 — 2026-12-01

**Wire behaviour: unchanged.** A request the relay refuses as a replay (`401
{"error":"NIP-98: replay detected"}`) is signed again and sent once more,
quietly, through `retryWhileBusy`, so `Relay` and an app with its own transport
(Peek) both get it. Every request already carries its own nonce, so a refused
replay is a copy resent below the app after a dropped connection; on 23 Nov
three of them made a Ship topic page say "Could not load" (SHIP-M). A second
refusal is returned as it came. `isReplayRefusal(status, text)` names the case.

## 0.72.0 — 2026-11-30

**Wire: nothing written; a tag is now read** (PEE-79; SPEC §6.5). `parseProfile`
reports `owner` on a bot's profile whose NIP-OA `auth` tag (no conditions)
verifies against the agent's key, when handed the event's `pubkey` and `tags`.
`ownerOf(event)` is the check on its own. Estiva ID puts the tag there; apps
count a message by an agent you own as your own. Record:
`an-agents-profile-says-whose-it-is`.

## 0.71.0 — 2026-11-25

**Wire behaviour: unchanged unless asked.** `LiveRelay.reconcile` takes
`retryRateLimited: false`, as `subscribe` does: a `rate-limited:` `NEG-ERR`
then resolves `refused` at once instead of sending the `NEG-OPEN` again after
the wait. For a caller that paces its own frames and asks plainly instead
(Peek's catch-up, THE-6): retrying inside its read slot held a reopen's reads
up to a minute while the relay said to back off. The default still retries.

## 0.70.0 — 2026-11-25

**Wire behaviour: a client can now send NIP-77 `NEG-OPEN`, `NEG-MSG` and
`NEG-CLOSE`, and reads `NEG-MSG` and `NEG-ERR`.** (THE-5; record
a-copy-on-the-device-catches-up-with-nip-77.) Nothing is sent unless an app
calls `reconcile`; no event an app publishes changes.

- `LiveRelay.reconcile(filter, held, { timeoutMs? })`: tells the relay the ids
  and `created_at` the copy holds for one filter and resolves `{ ok: true,
  need, have }`: what the copy is missing and what it holds that the relay no
  longer returns to this person. It never uploads anything. It waits for the
  socket like `subscribe`, starts over after a reconnect, and asks again after
  a `rate-limited:` or busy refusal. Otherwise it resolves `{ ok: false,
  reason }` and never rejects. The reasons are `blocked` (with the relay's
  `max` when it names one, so the caller can split by time), `unsupported` (a
  NOTICE for the unknown verb), `refused`, or `timeout` after
  `RECONCILE_TIMEOUT_MS`.
- `Negentropy` and `NegentropySet`: protocol version 1 (`0x61`), what the
  relay's Rust `negentropy` 0.5 speaks. They are ported from nostr-tools'
  `nip77` (public domain), which exports no `./nip77` path. They add no new
  dependency; hashing uses `@noble/hashes`.
- `parseFrame` reads `NEG-MSG` and `NEG-ERR`.

## 0.69.0 — 2026-11-24

**Wire behaviour: a file of the four base types is always named by its id as
well as its address; the relay's old-way switches are no longer read.** (ALL-8;
SPEC §6.4, §6.13.) Every relay keeps projects, issues, pages and topics in
order, so there is nothing left to switch on.

- Removed: `relayFileReadsOf`'s `list`, `text`, `switched`, `inOrder` and
  `times` (it now answers `search` alone), `fileFieldsOf`, `projectFieldsOf`,
  `FileFieldsSwitch`, `ProjectFields`, `OptInStorage`, `fieldsOptedIn` and
  `typeFieldsOptedIn`. An app reads files by the list, open and times reads
  without asking.
- `fileIdFormOf(address)` and `embedTagsOf(set)` drop their `inOrder`
  argument: a file of a base type is named by its id (an `o` beside its `a`, a
  `part` and a listing by the id, a card by the id). A named file (`30852`) and
  anything else is still named by its address alone.
- Added: `IN_ORDER_TYPES`, the four base types the relay keeps in order.

## 0.68.0 — 2026-11-24

**Wire behaviour: nothing new written; a file with an odd id is no longer
built, and an odd id no longer reads as a file's id.** (LIN-2; SPEC §6.1,
record `a-files-id-is-a-random-uuid-the-same-rule-as-a-teams-id`.)

- `buildBareFile` and `buildDocument` throw for a `fileId` that is not a
  random (version 4) lowercase uuid, before any event exists. The relay has
  refused such a file as `invalid: bad-file-id:` since 24 Nov (relay 330cd4f),
  so a caller that passed one already had its save refused; now it learns
  before signing. Pass `crypto.randomUUID()`.
- `isFileId` and `fileIdOf` (and so `fileKeyOf`, `sameFile`, `fileIdFormOf`)
  take only a version 4 lowercase uuid as a file's id; a `d` of another uuid
  version is read as an address's `d`, as any other text is. On 24 Nov every
  live file and team on production had a v4 id, so no live read changes.
- The `bare-file` wire vector's `d` was re-recorded from `f1` to a v4 uuid,
  since the builder refuses `f1`; its shape and tag order are unchanged.

## 0.67.0 — 2026-11-21

**Wire behaviour: none new written; nothing new read.** Test code only
(`@estiva-app/protocol/testing`).

- `historyArb()` makes four more shapes of history, so a test that compares
  two reads of a project or an issue is judged on them (MOV-1):
  - a summary with line breaks, a tab, runs of spaces, space at either end, or
    nothing but space, on the first record and by a change;
  - a status from the file's own list (a project's is `planned`, `in_progress`,
    `completed`, `cancelled`; before, a project got an issue's words), a status
    nobody defined (`blocked`, `In Review`), and the other type's first word;
  - a status change that carries its stage, `["stage", "status", …]` last
    (§6.2): any of the four stages, whatever the list gives that status, or a
    word that is no stage;
  - a description, as marker text or as a block document with its
    `content-format`, set by a change, alone or with another field, or held by
    an older first record (§6.1: in a `description` tag or its content; a
    document's in its content only);
  - a project's key and lead and an issue's ref, on the first record and set
    by a change. A change that sets a lead names the person in `p` (§11.8).
- Some of these are shapes SPEC allows and no app has written yet (a status
  nobody defined, a stage word that is no stage); the file's header says which.
- A status is picked three times as often as any other field. The same seed
  gives different histories than 0.65: a test that pinned a counterexample by
  its seed and path replays another one.

## 0.66.0 — 2026-11-20

**Wire behaviour: nothing written by this package; it gains the rule its writers use. A change to a file says its file's type in `K` (SPEC §6.2).**

- Added: `changeTypeOf(address, named?)` and `changeTypeTags(address, named?)`:
  the type a `kind:1851` says for the file it changes, by name, and the `K`
  tag to spread after its `O`. The four base kinds give their own type; a
  `30852` is handed the `k` of its first record and is not built without it;
  a team's own address (`39000:`) and any kind that is no file's give none.
  Records a-change-says-the-type-of-its-file and
  the-relay-refuses-a-change-that-says-the-wrong-type.

## 0.65.2 — 2026-11-20

**Wire behaviour: none new written; nothing new read.**

- Fixed: a merged batch with an event two of its reads ask for (a handler
  carrying both `k` tags of two manifest reads) was asked again read by read,
  one request more than not merging at all. Ship's issue open on production
  spent 69 requests where 57 were measured (SHI-61). Its runs are now cut by
  position, taken only when exactly one cut fits and no run is longer than its
  filter's `limit`. An answer that still cannot be cut is asked again read by
  read, as before. A team's state (39000–39003) is never cut by position,
  since the relay narrows those per filter, as it does `#h`.

## 0.65.1 — 2026-11-20

**Wire behaviour: none new written; nothing new read.**

- Fixed: a merge window whose timer never fired held its reads, and every
  later one, for good. A test file putting its fake clock back while a read
  waited did it: Ship's CI timed out four reaction tests (SHI-61). A window
  more than a second past its time now goes out with the next read, which
  also sends a hidden tab's held reads when the browser has slowed its timers.

## 0.65.0 — 2026-11-20

**Wire behaviour: none new written; the same reads, fewer requests.** An app
that opts in sends plain reads asked together as one `/query` with several
filters, which the relay already answers; nothing an app publishes changes.

- Added: `RelayOptions.mergeReadsMs` and `MERGE_READS_MS` (25 ms). With it set,
  `query` holds a read whose every filter is plain (no `#h`, and one the
  relay's matches can tell apart) for that long, sends the reads that arrived
  meanwhile as one request of at most `MAX_FILTERS_PER_QUERY` filters, and
  hands each read its own events. An identical read still waiting is asked
  once; one already sent is never shared, so a read after a save sees it. A
  request refused as a wait (rate-limited, busy) or that never reached the
  relay fails each of its reads with that answer, so a caller's own wait-out
  sees the same error as before; any other refusal is asked again read by
  read, so only the refused read fails. Off by
  default: an open spent 74–110 of a person's 300 requests a minute, and
  merging cuts a Ship open by about 20% (SHI-61).

## 0.64.0 — 2026-11-20

**Wire behaviour: none new written; nothing new read.** Pages and topics get
the type names the switch is read by.

- Added: `DOCUMENT_TYPE` (`osnova.document`) and `TOPIC_TYPE`
  (`osnova.topic`) beside `PROJECT_TYPE` and `ISSUE_TYPE`, for
  `fileFieldsOf(reads, type, optedIn)` and `typeFieldsOptedIn(type, …)`. A tab
  on a team the relay already keeps pages or topics in order tries them with
  `?documentFields=on` or `?topicFields=on`, each apart from the others (ALL-3).
- The id forms (`fileIdFormOf`: a comment's `O`/`o`, a `part`, an `embed`, a
  team listing) already followed `inOrder` for every base type; rows now pin
  them for a page and a topic.

## 0.63.1 — 2026-11-20

**Wire behaviour: none new written; nothing new read.** Block ids read back
from text are matched more exactly.

- Fixed: of two blocks reading the same words, one marked differently (two
  list items "Q&A 2026", one in italics), editing the plain one as text handed
  its id to the other and gave it a new one, so a comment on either could move
  or come loose. Matching by identical text now tries the same text with the
  same marks first, then the same words. Found by the made-up documents on
  their first fresh seed on `main` (984713138).

## 0.63.0 — 2026-11-20

**Wire behaviour: none new written; nothing new read.** A block document read
back from text over its previous version now keeps the ids of the blocks inside
a list (and any block's children) that it kept before only for the list itself.

- Fixed: `markerTextToBlockDocument(text, previous)` and
  `descriptionTextToBlockDocument(text, previous)` gave every list item a new
  id, even in a list that did not change, so a comment anchored to an item came
  loose whenever the agent edited a description or text was pasted over it. A
  block that keeps an old block's id now lends its children the old children's
  ids by the same two passes (identical text, then same place). Found by the
  test below.
- `documentArb({ form })` makes up block documents: headings, lists nested up
  to three deep, checklists, callouts, tables, code, links on words, mentions,
  pictures and blocks from a later version, with marks on some words, and
  words people actually type (accents, emoji, a pipe, a box, a backslash).
  `form` is `message`, `description` or `editor`, each holding only what that
  form can carry. `documentShape(doc, { ids })` is a document as a person reads
  it, for comparing two. A test in this package checks every trip — through a
  message's text, a description's text, the editor, and the wire — on them;
  what text cannot carry is listed in `test/document-trips.md`.

## 0.62.1 — 2026-11-20

**Wire behaviour: none written; nothing new read.** Only `/testing` changes.

- `historyArb()` makes three more shapes of first record that are on the relay
  (estiva-ship's fixture holds one of each among 184): a record that names no
  team, one placed by `buzz-channel` alone (SPEC §7.3), and a project titled by
  `name` rather than `title` (REW-11); `buzz-channel` on projects only. Every
  repo's tests on it now try them. They found the list read folding no change
  to a record that names no team (fixed in interop 0.108.1) and Ship's own
  read deleting one (fixed in estiva-ship's TES-2 pull request, which follows).

## 0.62.0 — 2026-11-20

**Wire behaviour: none written; nothing new read.** Nothing an app publishes
changes; the main entry point is unchanged.

- A second entry point, `@estiva-app/protocol/testing`, for tests that try
  thousands of inputs: `historyArb()` makes up histories of projects, issues
  and documents (two versions of a first record, changes of one field or
  several, with and without a trusted `ts`, many in the same second, some from
  outside the file's team or about another file, members joining and leaving,
  comments), `deliveryArb(events)` hands them back in any order with some
  twice, and `runSettings(n)` reads `FC_SEED` and `FC_RUNS`. It needs
  `fast-check`, now an optional peer dependency; the main entry point never
  imports it. Shapes from estiva-ship `conformance/fold-fixture.json`.

## 0.61.0 — 2026-11-18

**Wire behaviour: none written; nothing new read** (PROD-5; record
a-refusal-starts-with-a-reason-code-every-app-reads). Nothing an app publishes
changes.

- `refusalCodeOf(result)`: a refused publish as a short code for an error
  report, never the relay's sentence: `busy`; the SPEC §3.3 reason code
  (`invalid: archived: …` → `archived`); else the NIP-01 prefix (`blocked`);
  else the bridge's one-word error, dashed (`relay-membership-required`); else
  `http-<status>`; else `uncoded`.
- `new Relay(url, signer, { onRefused })`: told every refused publish by that
  code (a duplicate is not a refusal). A throw in it never changes what the
  caller is told.

## 0.60.0 — 2026-11-18

**Wire behaviour: none written; nothing new read** (ISS-3; SPEC §6.1, §6.13;
records a-file-is-its-fields-each-kept-in-order-by-the-relay and
a-new-files-text-is-its-first-change). Nothing an app publishes changes.

- Each type switches on its own. `fileFieldsOf(reads, type, optedIn)` is
  `projectFieldsOf` for any type: on when the relay's `files.requires_prev`
  names the type, or for a tab that opted in, and only where the relay offers
  the list read with the opened text; `search` where `file_search.types`
  names it. `projectFieldsOf` is now `fileFieldsOf` for `PROJECT_TYPE` and
  answers as before. `ISSUE_TYPE` (`osnova.issue`) and the `FileFieldsSwitch`
  type with it; `ProjectFields` is that type.
- `typeFieldsOptedIn(type, search, storage)`: a tab's opt-in for one type.
  Projects keep `?fields=on`; another type is `?<name>Fields=on`
  (`?issueFields=on`), kept apart, so a tab can try issues on a team the
  relay fences for them while projects stay as they are.
- `mergeTexts` reads an empty base as a text with no blocks, whatever its
  format: two first texts written onto a new file's empty first record (§6.1,
  "Creating is two writes") merge block by block instead of asking about the
  whole text. Two marker texts onto an empty base still ask.

## 0.59.0 — 2026-11-16

**Wire behaviour: none written; one new read** (ALO-22; SPEC §6.13 "When files
changed, without the changes"; record
a-relay-may-answer-when-a-file-changed-without-the-change). Nothing an app
publishes changes. `Relay.queryTimes(filters)` and `timesOf({status, text})`
ask `/query` with `"fields": "times"` and read its answer, `{times: FileTimes[]}`:
per file picked, its address, team, first-record time, the file it sits under,
and each current change's id, time and the names of the fields it sets, never a
value. `relayFileReadsOf` gains `times` (NIP-11 `file_list.times`, with
`newest`); a consumer comparing the whole object sees the new key.
`parseQueryResponse` reads a times answer into `QueryResult.times`.

## 0.58.0 — 2026-11-13

**Wire behaviour: every reaction names whose message it reacts to** (ACT-6;
SPEC §6.6; record a-reaction-names-whose-message-it-reacts-to). A `kind:7`
from `buildReaction` now carries `["p", <target's author>]` after its `e`, as
its last `p` (NIP-25), so an app finds the reactions to a person's messages
with `{kinds:[7], "#p":[person]}`. The `p` is not a mention (§11.8). Old
reactions carry none and are not backfilled.

**Breaking:** `buildReaction`'s args take the message, not its id —
`{ target: { id, pubkey, tags }, emoji, relayKey? }` in place of
`{ targetEventId, emoji }` — so the name is always worked out one way. New:

- `effectiveAuthor(event, relayKey?)` — who wrote an event (SPEC §6.5): a
  relay-signed one is its `actor`'s, else its first `p`'s; any other is its
  signer's (mirrors Buzz `effective_message_author`). ACT-7's reader uses the
  same function, so writer and reader agree.
- `needsRelayKey(event)` — only an event with an `actor` or a `p` can be
  someone else's; read the key only then.
- `RELAY_KEY_FILTER` — `{kinds:[39000], limit:1}`: a team record's signer is
  the relay's key (NIP-11 does not carry it on production).

The `reaction` wire vector was given the new shape on purpose.

## 0.57.0 — 2026-11-11

**Wire: unchanged by default; an app can keep a one-shot read's refusal**
(ALO-13). `subscribe(…, { retryRateLimited: false })` hands a `rate-limited:`
close to `onClosed` at once, as before 0.56.0, instead of asking again after the
5–6 s wait. It is for a one-shot read that has somewhere else to ask: Peek's
socket reader moves a refused read to HTTP at once. Live watches keep the
default and are asked again. A busy close is asked again either way.

## 0.56.0 — 2026-11-11

**Wire: a live watch the relay refused as rate-limited is asked again** (ALO-13;
SPEC §2). Buzz closes a read past its per-person frame quota with
`CLOSED "rate-limited: quota exceeded; retry in 2s"` (NIP-01's prefix), which
two of one person's tabs opening within a second hit. The live client passed
it to `onClosed`, and an app that only logs that (Peek's Topics column and
conversation list) got no live updates in that tab until a reload. It now
re-sends the same `REQ` under the same id, quietly, as for a busy relay
(`error: relay busy`, unchanged): the same jittered backoff and the same cap of
four, after which `onClosed` hears the relay's reason, but each wait is at least
5–6 s, so the re-ask lands past buzz's 5 s window instead of being refused
again and spending frames the person's other reads and sends need. It decides by the `rate-limited:` prefix
alone and does not read the relay's `retry in <n>s` (SPEC §2: never by other
prose). An unsubscribe or a reconnect while it waits cancels the re-issue. A
MINOR, since the client now sends a `REQ` it did not before.

## 0.55.1 — 2026-11-06

**Wire: nothing** (ALO-16; SPEC §13.3). `textAsksOf` kept none of my changes
when I had deleted a block they changed: that block was not in mine to settle,
the second merge asked again, and the editor opened on their text alone, so
words I typed in another paragraph were gone. It now puts their block back
where theirs has it (under the same parent, after the nearest block before it
that mine holds), so the editor opens on their text with my other changes in
and the deleted block asking. When I deleted the block around it too (a quote,
a list item), that outer block comes back whole and asks instead (`blocks`
names it), so Use mine deletes all of it and leaves nothing empty. Their text
alone, with `sinceOpened`, stays only when mine holds a block from inside it
elsewhere.

## 0.55.0 — 2026-11-04

**Wire: nothing** (ALO-6; SPEC §13.3). `textAsksOf(base, theirs, mine, asks)`
moves here from Ship (`src/nostr/textAsks.ts`, there `documentAsksOf`), beside
`mergeTexts`, so Leaf and Peek open the same editor Ship does when a save
asks: their text with every change of mine that did not clash merged in, and
the asked blocks to choose between; their text alone, with `sinceOpened`, when
that cannot be built. It returns `TextAsks`, the shape `@estiva-app/ui/editor`'s
`DocumentAsks` takes. Here rather than in ui, whose runtime takes no protocol.
One fix on the way: a list (or quote) that asks for its own content, its
numbering say, now keeps my words in its items; Ship's copy put their whole
list in, so my item edits were gone if I kept theirs.

## 0.54.0 — 2026-11-04

**Wire: nothing** (ALO-6; SPEC §6.13). Ship's switch for projects moves here so
Leaf and Peek read it the same way: `projectFieldsOf(reads, optedIn)` is on
where the relay offers the list read and the opened text and either announces
it keeps `osnova.project` in order (`files.requires_prev`) or the tab opted in;
`fieldsOptedIn(search, sessionStorage)` reads that opt-in from `?fields=on|off`
and keeps it for the tab. `PROJECT_TYPE` and `ProjectFields` with them.

## 0.53.1 — 2026-11-04

**Wire: nothing.** `Relay.queryAll` keeps a batch's first page when no
discriminator splits it, by cutting the answer into each filter's run by
position (`created_at DESC, id ASC` within a run, runs in filter order) when
exactly one cut fits; the runs are then settled or seeded as before. Topics'
read of a person's part in the topics (interop's five filters, no Folder) was
sent batched and then once per filter again: on Miky's Leaf open, 62 requests
and 73.56 MB → 56 and 72.61 MB, the same events.

## 0.53.0 — 2026-11-04

**Wire: `buildResolution` writes `ts`** (ONE-2; SPEC §6.4, "Resolving a
thread"). A `kind:9101` now ends with `["ts", <ms>]` (§6.2), so a resolve and a
reopen in one second are told apart; the `resolution-resolved` and
`resolution-reopened` wire vectors were regenerated for it, and no other bytes
moved. Its docs say the fold is shared and normative, in
`@estiva-app/conversation`'s `resolutionOf`, and no longer the reading app's
policy.

## 0.52.0 — 2026-11-03

**Wire: join and leave a team, and a list entry's `space` role** (TEA-5; SPEC
§3.3).

- `buildJoinGroup` / `buildLeaveGroup` (new): `kind:9021` / `kind:9022` with
  the team's `h` only, signed by the person joining or leaving. `KIND` gains
  `NIP29_JOIN`, `NIP29_LEAVE` and `NIP29_REMOVE_USER`.
- `buildFolderCommand` takes `spaces`: the addresses whose entry carries the
  `space` role, as `[a|o, <address>, "", "space"]`. Each must be one of
  `addresses`, and only an `add`, `move` or `set` carries one; anything else
  throws before a round trip. Without `spaces` the bytes are unchanged.

## 0.51.0 — 2026-11-03

**Wire: a Folder command names a file's id by `o`, and behind the switch a card
names a file by its id** (ALO-4; SPEC §3.3, §6.4, §13.6.2; C43).

- `fileIdFormOf(inOrder, address)` (new): the file's id and type when the
  relay keeps its type in order (`RelayFileReads.inOrder`), the switch every
  writer asks before writing an id form. `BASE_TYPE_OF_KIND` (new) reads a
  base type's kind as its type.
- `buildFolderCommand` writes a value that is a file's id as `["o", <d>]`, an
  address as `["a", …]` as before.
- `embedTagsOf` and `buildEdit` take `inOrder`: a card for a file of a kept
  type is written by its id. Without it, as before.

## 0.50.0 — 2026-11-02

**Wire: nothing written changes. Reading: a `part` or an `embed` may name a
file by its id** (ALO-4; SPEC §13.6.1, §13.6.2, C46; record
[a-file-is-named-by-its-id-in-a-capital-and-small-tag](https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-file-is-named-by-its-id-in-a-capital-and-small-tag.md)).
Readers first: no app writes these forms until its type switches.

- `isFileId`, `fileIdOf`, `fileKeyOf`, `sameFile`: a file's id is a lowercase
  UUID, and a file's address and its id are one file. `FILE_KINDS`: the kinds
  whose `d` is a file's id (30840, 30842, 30850, 30851, 30852), the only ones
  the relay keeps an id unique across, so a lookup by id names them.
- `partsOf` reads a `part` whose value is a file's id, and keeps one part per
  file across its address and its id (the first). `partsNamedIn` gives a part
  by id the address the body names its file by, so an app resolves it as it
  does the link, and leaves out one whose file the body does not name.
- `embedsOf` and `embedTagsOf` read an `embed` by id, one per file. `cardsIn`,
  `lineDrawOf`, `defaultCardOf` and `withCard` count an address and an id of
  one file as one card: an `embed` by id draws under the address the body
  names (returned with that address as its value), `["embed", <id>, "none"]`
  removes the card the address drew, and a `part` by id keeps the card off.

## 0.49.0 — 2026-11-02

**Wire behaviour: a new Folder command, `op: move`** (TEA-3; SPEC §3.3;
record
[a-topic-always-has-a-team-and-moves-in-one-action](https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-topic-always-has-a-team-and-moves-in-one-action.md)).

- `buildFolderCommand` takes `op: 'move'` with `from`, the Folder the
  addresses leave; the `h` is the one they go to. Tag order h, op, from, a….
  The relay changes both lists in one write or neither. A move without
  `from`, a `from` on any other op, and a move to the Folder it leaves are
  refused, as the relay refuses them.
- Nothing an app already publishes changes. Only a relay that knows `move`
  (buzz `nfb-demo-kinds` from estiva-app/buzz#48) accepts one.

## 0.48.0 — 2026-11-02

**Wire behaviour: nothing an app publishes changes** (ALO-7; SPEC §6.13,
§13.3; record
[merging-two-changes-to-one-text-never-loses-words](https://github.com/estiva-app/estiva-docs/blob/main/decisions/merging-two-changes-to-one-text-never-loses-words.md)).

- New: `mergeTexts(base, theirs, mine)` and `mergeBlockDocuments`, §13.3's
  *Merging two changes to one text*, which every app merges by so two crossing
  saves give the same text whichever was refused. A block one side changed is
  taken; one both changed differently, or one deleted and the other edited,
  asks (`MergeAsk`, with both versions as plain text and as blocks), and then
  there is no merged text. A move takes their words at mine's place; a delete
  against a move deletes; both moving one block, theirs stands; both adding at
  one place keeps both, theirs first. A text that is not a block document is
  one block. Conformance C41 and C42 are its tests.
- New: `relayFileReadsOf(nip11)`, what a relay says about reading files —
  `file_list` (`list`, `text`), `files` (`switched`, `inOrder`) and
  `file_search` (`search`) — and `Relay.info()`, which reads the NIP-11
  document from the relay's own address, unauthenticated.
- `parseQueryResponse` reads a search's `{events, matches}` answer (it read
  `[]` before), and `Relay.queryWithMatches` returns the matches in rank
  order beside the events.

## 0.47.0 — 2026-10-30

**Wire behaviour: nothing an app publishes changes** (SPEC §13.6.1, "Five
states, and deleted is not not-permitted"; widget review, item 56). Telling a
deleted file from one the reader may not see, once for every app, so a card
can say "deleted" rather than "not available" as a part already can. New:
`absenceFilters(address)`, the read §13.6.1 asks for — `{kinds: [5], "#a":
[address]}`, and the same of the address's author alone, so other members'
deletions naming the address further along cannot fill the window and push
the author's own out (Ship's part read asked it so; Peek's asked only the
first). `readAbsence(address, query)` asks it through the app's own read and
answers `deleted` or `unreadable`; a failed read throws. `absenceOf` takes
`{ relayChecksOwner: false }` for a relay that does not apply §6.5's check,
where only the author's own deletions count. A value that is not an address
(an artifact's id) asks nothing and reads `unreadable`.

## 0.46.1 — 2026-10-28

**Wire behaviour: fewer asks of a busy or rate-limited relay; nothing an app
publishes changes** (APP-9; record
[a busy relay says it is busy](https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-busy-relay-says-it-is-busy.md),
"clients decide on the status code and the `error:` prefix").
A `503` whose error opens with a NIP-01 refusal prefix (`rate-limited:`,
`restricted:`, `auth-required:`, `blocked:`, `invalid:`, `pow:`, `duplicate:`,
`mute:`; not `error:`) is no longer busy: the relay labelled it, and the label
decides. The one it sends today, `rate-limited: shared admission unavailable`,
is its rate limiter's store failing; it is asked once and passed on in its own
words, so an app's longer rate-limit pause applies instead of quick re-asks
piling onto a limiter that is down. The quiet retries wait the answer's
`Retry-After` (the relay sends `5` with a busy `503`) plus a jitter, so clients
told the same five seconds do not return at the same instant, and never longer
than the three waits add up to: a busy relay asking for five seconds is asked
twice, not four times inside them, and one asking for longer than that is
asked once more at the end rather than given up on. Browsers read
`Retry-After` only once the relay exposes it in CORS; until then they wait the
plain jittered delays. New: `retryAfterMsOf(header)`, and `RelayAnswer`, whose
optional `retryAfterMs` an app with its own transport passes to
`retryWhileBusy`.

## 0.46.0 — 2026-10-28

**Wire behaviour: a busy relay is asked again; nothing an app publishes
changes** (SPEC §2; APP-9; record
[a busy relay says it is busy](https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-busy-relay-says-it-is-busy.md)).
When the relay cannot reach its database it now answers `503` with
`Retry-After` on HTTP and `CLOSED "error: relay busy"` on a read. `Relay`
asks again quietly, three times over about seven seconds (jittered), on a
`503` that is not `query timed out` and on a proxy's `502`; if the relay
stays busy, `query` throws a `RelayBusyError` and `publish` returns
`{ ok: false, reason: RELAY_BUSY_MESSAGE }`, both reading "the relay is busy,
try again in a moment". An app with its own transport gets the same quiet
retries from `retryWhileBusy(send)`, which `Relay` uses. `createLiveRelay` re-issues a subscription the relay
closed as busy, with backoff, up to four times before its `onClosed` hears
`RELAY_BUSY_CLOSED`; the count starts again after an `EOSE`. A read cut off
for running too long (`query timed out`) is still not asked again.

## 0.45.1 — 2026-10-28

**Wire behaviour: nothing changes** (APP-6). `Relay.queryAll` keeps a pooled
first page it used to throw away. When every filter of the batch is a plain
NIP-01 filter and every two ask disjoint values of some field, each event is
put in the run of the one filter it matches; a run that came back short is
settled, a full one pages on from where it ended. Before, a batch whose filters
named no Folder and shared a kind (a Folder listing's changes, in groups of ten
addresses) could not be split: its whole answer, 23.8 MB on production 27 Oct,
was discarded and every filter asked again. An event matching two filters still
leaves the batch unsplit, read the old way.

## 0.45.0 — 2026-10-27

**Wire behaviour: nothing changes** (PEEKM-7). `linksOnWordsOf(text)` reads
each link on words in one marker text, `[words](https://…)`, with where it
starts and ends, its words and its URL, by the same alternation `urlRunsIn`
and `valuesIn` read. conversation's composer used to repeat that pattern; it
now takes this one, so a box and a reader cannot disagree on which bracket
starts a link.

## 0.44.0 — 2026-10-26

**Wire behaviour: a re-listed file keeps every field; nothing else changes**
(SPEC §6.8, §13.3; 8de3e4b4). `imetaOf` now reads, and `imetaTag` writes back,
the rest of the relay's `imeta` allowlist: `blurhash`, `duration`, `bitrate`
and `image`, as the strings the tag held, and `fallback` as a list, since it is
the one key the relay lets repeat. Since an edit carries
every file the message keeps (§6.8, amended 2026-10-26), each writer re-lists
a message's files by reading them and writing them back, and before this an
edit of a file Buzz desktop sent (it writes `blurhash` and `duration`) dropped
both. `imetaFromAttrs`, and so `attachmentsInDocument`, stay at the eight the
editor's `attachment` block holds: a description is re-saved under whoever
saves it, so an attr the editor never wrote must not become their signed tag.
`fallback` is unchecked by the relay (any scheme, any host): carry it, never
draw it as a link or a source without checking. An `Imeta` read off a file without them
has the shape it had, with no new keys. A tag the app writes itself is
byte-for-byte unchanged; the order is `url m x size dim blurhash alt thumb
fallback duration bitrate image filename`. No message on production carried
any of the five on 2026-10-26 (0 of 153).

## 0.43.0 — 2026-10-26

**Wire behaviour: a description written from text changes; a message
unchanged** (SPEC §13.1, §13.3 "A description as text"; e0e3e907). A
description's text reads `[words](url)` as §13.1 has it: the words marked
`{"type":"link","attrs":{"href":url}}`, the shape the editors save a link on
words in (46 of 46 such runs on production, 2026-10-26). Before, it stayed
plain text, so a page the agent wrote, or a markdown paste into an editor that
spells blocks (a paste of paragraphs only does not reach this reader), stored
the brackets and the URL as words. The URL grammar is the one readers already
find links by (`http`, `https`, `mailto`, no space or `)`); a link in `code`,
any other scheme, a picture's `![alt](url)` and a URL with an unclosed `(`
stay text, and a `*` or `__` in a URL is never a marker. Words in backticks
inside a link are the link without `code`, which §13.1 lets combine with no
other mark. `blockDocumentToMarkerText(…, { description: true })` and
`tableToDescriptionText` print such a link back as `[words](url)`, so the text
reads back to the same document; a card's link (`embed`) still prints as its
URL, which §13.3 gives no spelling. `markersToInlineNodes` and
`inlineNodesToMarkers` take `{ links: true }` for this; without it, as in a
message, `[words](url)` stays text for its readers to find.

## 0.42.0 — 2026-10-20

**Wire behaviour: reading changed; writing unchanged** (SPEC §13.2; PEE-57;
Miky, 2026-10-20). A message's indented list item nests under the item above,
as a description's text already reads it (d98a5636): two spaces a level,
relative to the item above, a tab counting four. `toRenderTree(…, 'marker')`
gives such an item its `indent`, which `RichText` already draws, and
`markerTextToBlockDocument` without `description` gives it `attrs.indent`, so
an edit opens the list nested. Before, `  - b` under `- a` read as a line of
text that split the list in two. The writer has always spelled the indent
(`blockDocumentToMarkerText`), so nothing published changes; 0 of 1,017
messages on the relay carried one. A box, a callout and the `\` escape stay a
description's only.

## 0.41.0 — 2026-10-20

**Wire behaviour: reading changed; writing changed only for an editor that
opts in** (SPEC §13.3 "A reference's card", C22, C24; WBD-1; records
a-link-on-words-counts-toward-the-card, a-lone-links-chip-menu-offers-row-or-card,
every-app-edits-a-document-with-one-shared-editor). A block document now draws
its links by the line rule a message uses: `documentLineDrawOf(line, block)`
says, per line (`linesOf`), whether it is a sentence, a lone link's row, or —
when the link's mark carries `embed` `detailed` — its `card` in the row's
place. Every other `embed` value draws the row, and in a sentence any value
draws the chip only, so an old document that chose a card for a link in a
sentence stops drawing it (Miky, 15 Oct). A heading, a quote, a callout and a
table cell (`inTableCell`) are sentences; a checklist item is a line. A `link`
mark whose text is exactly its `href` is the bare URL in `isOnlyReferenceLine`
too (messages have no such mark, so they read as before); a link on words is a
sentence, and its `embed` draws nothing. `blockCards` is deprecated (Ship's and
Peek's readers still call it). `toEditorDocument(doc, { links: true })` keeps a
link on words as a `link` mark (`href`, the rest in `extra`) and
`fromEditorDocument` writes it back, `embed` included; without the option the
words stay and the link does not, as before — TipTap loads a document holding
a mark its schema lacks as empty, so only an editor with that mark opts in.
A `link` whose `href` is not `http`, `https`, `mailto` or `nostr` (§13.1,
`isAllowedHref`, tabs and spaces stripped as a URL parser does) is now no mark
for every reader and the editor, both ways: its words stay, as text, and a save
never writes it.

## 0.40.0 — 2026-10-17

**Wire behaviour: reading changed, nothing new written** (SPEC §13.6.2, C20,
C25, C26, C27; WBM-10; record a-link-on-words-counts-toward-the-card). A link
on words, `[these words](<app URL>)`, now names its file: `valuesIn` counts its
target, so `cardsIn` draws the card a message chose for it and `defaultCardOf`
gives it the default when it is the message's only file. Its words stay a link
(`linksAsReferences` and `lineDrawOf` unchanged), a URL in its words still
names nothing, and a web link that resolves to nothing still does not count.
A link on words whose words carry a mark (`[**words**](url)`, split across
runs) counts too, and a URL in such words now names nothing, as in plain words.
`[](url)` is not a link on words and names nothing. A block document's link run
counts its `href` whatever its words, code-styled words included. Old messages that chose a card on words draw it again (Miky, 17 Oct).

## 0.39.0 — 2026-10-16

**Wire behaviour: changed, on edits only** (SPEC §13.6.2; Widgets 2). An edit
now carries an `embed` layout this writer does not know as it was written
(`Embed.written`, from `embedsOf`), where 0.38.0 rewrote it as `compact`.
`defaultCardOf` loses the `embeds` option: a link taken out of a message and
put back gets its default card again, whichever ✕ removed it (Miky, 16 Oct).
Reading: `lineDrawOf`'s `row` and `nothing` carry `url` when the line is a URL,
so a reader that cannot read the file draws the URL, not an empty row. A URL
right after a letter outside the BMP (`𝑎https://…`) is stuck to that word, as
after any other Unicode letter or number.

## 0.38.0 — 2026-10-16

**Wire behaviour: changed — where a link sits decides how it draws in a
message** (SPEC §13.2, §13.6.2, C21, C26, C27; Widgets 2; record
where-a-link-sits-decides-how-it-draws). No new tag. Reading: a line that is
only a reference draws the file's row in place, and draws nothing when that
file has a card or a part under the message: `lineDrawOf` answers it per line
(`linesOf`), so Peek and Ship draw by one rule (`isOnlyReferenceLine` and
`isFolderValue` are its parts; a person or a Folder stays a chip).
Writing: `defaultCardOf` picks the one file that takes the default
`["embed", V, "detailed"]` at send or on an edit that names it first; the
file whose conversation the message is in does not count (Miky, 16 Oct), and
a value that already has an entry keeps it, so a ✕ after sending holds;
`withCard` sets one value in a folded set, for ✕ (`none`) or an edit's default;
`buildEdit` takes `embeds` and `mediaTags`, so an edit can carry the whole
set, written by `embedTagsOf` (normalised, once per value; a value that is not
an address or event id throws). Also exported: `valuesIn` (what a body names,
the count `cardsIn` uses) and `valueOfReference`, which Peek and Ship each
copied. **Changed:** a bare URL stuck to the end of a word (`seehttps://…`)
is no longer a link, in `urlRunsIn`, `linksAsReferences` and `cardsIn`, so it
names nothing and takes no `a`; and `cardsIn` now finds a URL by the same
rules `linksAsReferences` turns it by, run by run, so the target of a link on
words (`[the plan](https://…)`) names nothing and draws no card.

## 0.37.0 — 2026-10-15

**Wire behaviour: new — a comment can anchor to a run of blocks and the words
where its selection starts and ends** (SPEC §13.3 "A run of blocks", §13.6;
LEAF-7; record a-comment-remembers-where-its-selection-starts-and-ends). The
`block` tag lists every selected id, `["block", id1, …]`, read as a span (the
rule COM-2 decided for `part`); one id is today's tag unchanged. A new `quote`
tag carries the words: exact inside one block, the words at each end across
blocks or past 1,000 characters, and the text around them only when they
repeat. A selection of whole blocks carries none. New `selectionAnchorTags`
writes both; `resolveCommentAnchor` reads one into five states, the new one
`reworded` (the blocks are there, the words are not), which a reader must not
draw as `detached`. Also `blockRunTag`, `blockRunOf`, `readRunIds`,
`resolveBlockRun`, `quoteTag`, `quoteOf`. Nothing writes these yet; a reader on
`blockAnchorOf` still sees the run's first block, so Peek moves to
`resolveCommentAnchor` before any app writes a run.

## 0.36.0 — 2026-10-15

**Wire behaviour: none — the agent already published this; now an editor can
too** (SPEC §13.3 "A description as text", LEAF-10). New
`descriptionTextToBlockDocument(text, previous?)` reads a description's text
whole, as §13.3 has it: `markerTextToBlockDocument` with `{ description: true }`
plus a GFM pipe table as a `table` block, its ids carried from `previous`. And
`tableToDescriptionText(block)` prints a table back as GFM, or `undefined` for
a table §13.3 gives no spelling. Both moved here from the agent CLI (RIC-20,
estiva-agent#75), so the agent's `edit-issue` and an editor's markdown paste
read the same text the same way. One fix on the way: text that already held
the private-use character standing in for a table, spelling table 0's place,
became a second copy of that table; the stand-in is now a character the text
does not hold. A message's text is untouched: §13.2 has no table.

## 0.35.0 — 2026-10-14

**Wire behaviour: none for any app's editor; a description written as text can
now carry a nested list** (SPEC §13.3 "A description as text", d98a5636). With
`{ description: true }`, `markerTextToBlockDocument` reads an indented list item
as `attrs.indent` — relative to the item above, so two, three or four spaces
all mean one level under it, capped at `MAX_LIST_DEPTH` — and an indented item
of the other marker as an item of its list. `blockDocumentToMarkerText` escapes
a plain item whose text would read as a checklist box, and a plain quote whose
first line would read as a callout, with one more `\`, which reading takes off.
So the same text now publishes an indented item where 0.34.0 published a
paragraph, which is why this is a MINOR. A message's text, and an untagged
description's (§13.4), read exactly as before; `parseBodySegments` reads
indentation only with the new `{ indentedItems: true }`.

## 0.34.0 — 2026-10-14

**Wire behaviour: a new kind, `kind:30842`, the document** (SPEC, decided by
Miky 2026-10-14). The bare file's shape and tag order — `d`, `title`, `h`
(required; the relay refuses one without it), then `a` naming a parent of any
kind — under a kind an app owns through its `kind:31990`, as Ship owns an
issue. Leaf is the first owner. New `KIND.DOCUMENT` and `buildDocument`. Nothing
an app already publishes changes: a topic stays a `30840`, and no event
converts between the two.

## 0.33.0 — 2026-10-14

**Wire behaviour: a block document's reference mark may carry `attrs.embed`**,
the card its writer chose (Widgets, SPEC §13.3 "A reference's card"):
`compact` or `detailed`, with `none` written as no attribute. Nothing else
changes on the wire, and a reader on 0.32.0 draws the chip.

- `toRenderTree` puts it on the run as `embed` (`compact` | `detailed`), an
  unknown string read as `compact`. New `blockCards(block)` lists the cards to
  draw after one block, one per occurrence, in order; `cardLayout(raw)` reads
  one value.
- The editor translation carries `embed` onto the `reference` node, and any
  other key of the mark in the node's `extra`, and writes both back, so a save
  through an editor drops neither. An editor's `ReferenceNode` must declare
  `embed` and `extra` (`@estiva-app/ui/editor`), or ProseMirror drops them:
  take this release and that one together.
- `standaloneReference` is deprecated. A reference reads as its chip wherever
  it sits, in a description too.

**Wire behaviour: a URL in a block document can carry a card too.** It stays a
URL: plain text with no card, and with one a run whose text is the URL carries
`{"type":"link","attrs":{"href":<the URL>,"embed":…}}`. Never a URL rewritten
into a `nostr:` reference.

- `toRenderTree` reads a `link` mark onto the run as `href` (and `embed`), and no
  longer lets a mark it does not know into `marks`.
- `linksAsReferences` reads a block document's links as well: a plain URL, or a
  `link` run whose text is its `href`, becomes the reference it names, keeping
  its `embed`, so `blockCards` lists its card. A link on other words stays a link.
- The editor translation turns a `link` run whose text is its `href` into the
  `reference` node with `href` (a URL chip, `uri` empty until the editor
  resolves it) and writes it back as the same run; a URL chip with no card is
  plain text, merged with its neighbours — unless it came with a `link` mark
  (kept, so the bytes stay), or what follows would read as more of the URL (a
  word typed right after it, another URL chip), when a `link` mark keeps its
  end. An `embed` that is not a string rides through a save in `extra`, and
  `""` reads as no card, in the reader and the editor alike. A link on other words keeps its words
  and loses the link, as before.
- A `reference` or `link` mark whose `attrs` is not an object holding its
  string target (`uri`, `href`) is read as no mark, by `toRenderTree` and by
  the editor translation. A `reference` with `"attrs": null` used to throw
  for every reader of the document.
- New `referenceOfLink(url, resolveLink)` and `urlRunsIn(text)`, for an editor
  that turns an app's URLs into chips (`@estiva-app/ui/editor`'s `LinkChips`).

## 0.32.0 — 2026-10-13

**Wire behaviour: none.** A reader reads a message's links as references (OPT-18,
SPEC §13.6.2). New `linksAsReferences(blocks, resolveLink)` returns a message's
render tree with each bare app link that the caller's `LinkResolver` resolves (§7.7)
turned into a `reference` run for what it names. The run's text stays the URL.
A reader then draws it as that object's chip, the same as a `nostr:` reference.
These are left as they are: a link on words (`[words](url)`), a URL in code, and a link
nothing resolves. `cardsIn` names the same card for the tree before and after.
`standaloneReference` is now documented as for block documents only. In a
message, every reference is a chip and a card comes only from `embed`.

## 0.31.0 — 2026-10-13

**Wire behaviour: a message can ask for a reference's card** (OPT-16, SPEC
§13.6.2). New tag `["embed", <address or event id>, "compact" | "detailed" |
"none"]` on a `kind:9`, a `kind:1111` and their `40003` edits. `embedsOf` reads
it (first per value, an unknown layout as `compact`), `embedTag` writes it, and
`cardsIn` says which cards a message draws: the values its folded body still
names — by `nostr:` reference, or by an app link the caller's `LinkResolver`
resolves by §7.7 (without one, a link names nothing) — in body order, with a
`part` winning over an `embed`.
There is no `a`/`q` match, so an edit can give a card to a reference it added.
Nothing this package publishes changes: nothing writes `embed` yet, and a
reader on 0.30 ignores the tag and draws the reference as before.
`standaloneReference` is unchanged.

## 0.30.0 — 2026-10-13

**Wire behaviour: a block document can hold a checklist item and a callout**
(RIC-19, SPEC §13.3). Both are an attribute on a block that already exists, so a
reader on 0.29 still draws a plain list item and a plain quote with all their
text; its editor's save drops the attribute but no text and no id.

- A `listItem`'s `attrs.checked` is `true` or `false` on a checklist item —
  per item, on either list type, independent of `indent`. Absent, or any other
  value, is a plain item and never a reason to reject the document.
  `listItemChecked(item)` reads it; `toEditorDocument` drops a non-boolean one.
- A `blockquote`'s `attrs.tone` makes it a callout. `CALLOUT_TONES` are
  GitHub's alert names — `note`, `tip`, `important`, `warning`, `caution` (Miky,
  2026-10-13). `calloutTone(block)` reads it: not a string is a plain quote, and
  a string it does not know is a `note`; an editor keeps the string as written.
- `RenderBlock.checked` and `RenderBlock.tone`, from those two readers.
- `blockDocumentToMarkerText(doc, { description: true })` spells a checklist
  item `- [ ] ` / `- [x] ` and a callout as a quote whose first line is
  `[!WARNING]`; `markerTextToBlockDocument(text, previous, { description: true })`
  reads them back. Without the option nothing changes: a message stays §13.2's
  dialect, where `[x]` is text (Miky, 2026-10-13).

## 0.29.0 — 2026-10-12

**Wire behaviour: a block document can hold an indented list item** (MAN-13,
SPEC §13.3). An editor's save used to drop an item indented with Tab, text and
all; it now writes it.

- A list stays flat on the wire, and an indented `listItem` carries
  `attrs.indent` (a whole number, absent means 0). A reader on 0.28 still draws
  every item, level, and its editor's save drops the depth but no text and no id.
- `listItemDepths(items)` is how a reader must read it: anything but a whole
  number ≥ 0 is 0, and no item sits more than one level below the item before
  it, so the first is at 0 and the children of a deleted parent hang from the
  item above. None is deeper than `MAX_LIST_DEPTH` (8, SPEC's MUST; Miky,
  2026-10-12): a list one level deeper per item fits ~4,300 levels in 256 KiB
  and overflowed the stack on save.
- `toEditorDocument` nests indented items the way ProseMirror's Tab does, each
  inner list taking the outer list's type and no id; `fromEditorDocument` flattens
  them back, keeping every item's id. An inner list of the other type saves as
  the outer list's (Miky, 2026-10-12).
- `RenderBlock.indent` on a list item, from `listItemDepths`; a list's items stay
  its flat `children`.
- `blockDocumentToMarkerText` spells an indented item two spaces a level, each
  level numbered from 1. §13.2 has no nesting, so it reads back level.

## 0.28.1 — 2026-10-07

**Wire behaviour: no builder's bytes changed.** `absenceOf` was too trusting
(COM-2 security review).

- A `kind:5` now counts only when its signer is the address's author (NIP-09),
  or when it is the shape Buzz checks: no `e` tag, and the address is its first
  `a`. Buzz validates only the `e` targets, or only the first `a`, and stores
  every tag; a member could add somebody's address as an extra `a` and make a
  hidden object read "deleted". `deletions` items need `pubkey` again.

## 0.28.0 — 2026-10-07

**Wire behaviour: no builder's bytes changed; one tag is new and one is read
more narrowly** (COM-2, SPEC §13.6.1).

- New: a message points at one block of another object with
  `["part", <address>, <block id>]`. `partTag`, `partsOf` (one per address,
  first wins), `resolvePart` (five states: `resolved`, `unaddressable`,
  `detached`, `deleted`, `unreadable`) and `absenceOf`, which tells a deleted
  object from one you cannot read by a `kind:5` naming the address. The signer
  is not compared with the author: the relay accepts the author's owner too
  (§6.5), which no client can check. A part's block id must match
  `[A-Za-z0-9_-]{1,64}`; any other is dropped, because it ends up in a URL
  fragment and a selector.
- **Narrower:** `blockAnchorOf` returns `undefined` for an event whose `kind`
  is given and is not 1111. A `kind:9` has no `A` to say whose block it names;
  Ship read one against the page it was drawn on. Callers that pass only
  `{ tags }` behave as before.

## 0.27.0 — 2026-10-06

**Wire behaviour: no builder's bytes changed.** One builder removed (COM-3).

- **Breaking:** `buildComponent` and `KIND.COMPONENT` are gone. Kind 30841
  (NIP-FC Component) is retired: production never held one, no app published or
  read one, Estiva ID grants it to no app, and the relay refuses it. Never
  reallocate the number (KINDS.md).

## 0.26.2 — 2026-10-03

**Wire behaviour: unchanged.** One error message (MAN-17).

- `buildBareFile` without a channel now throws "a bare file must name the
  Folder it lives in (h)" — "Folder", never "team".

## 0.26.1 — 2026-10-01

**Wire behaviour: unchanged.** Same document shape; a different block keeps a
repeated id (MAN-10).

- **Fixed: Enter at the start of an anchored block moved its id to the new
  empty block.** Tiptap copies a split node's attrs to both halves, and
  `fromEditorDocument` kept a repeated id on the first in document order — the
  empty line above — so the comment anchored there (§13.6) pointed at nothing.
  A repeated id now stays on the first copy that holds text (a line break
  counts), and falls back to the first only when none does. A split in the
  middle or at the end keeps the id where it did; so does a pasted copy,
  unless the original has since been emptied, when the id follows the text.
- **Fixed: an ordinary block before an unknown block with the same id** kept
  it too, and the document went out with the id twice. An unknown block's id
  is now reserved wherever it sits, and the ordinary block is re-minted.

## 0.26.0 — 2026-09-30

**Wire behaviour: unchanged.** A block document's translation to and from an
editor, moved down from Ship so a second editor of one gets it (MAN-9).

- **New: `toEditorDocument` / `fromEditorDocument`** — a §13.3 document as
  ProseMirror's JSON and back, with every block id riding in
  `attrs.blockId`. An unknown block is parked as an `unknownBlock` atom
  carrying its source and its inline text, and handed back untouched; a
  duplicated id is re-minted on the way out; a `null` attribute is dropped.
  Ship's `src/lib/blockEditor.ts` (RIC-14) had the only copy, and Peek's
  editor for a declared prose field (`format: estiva-blocks-1`) needs the
  same one, or an edit there re-mints ids and detaches anchored comments.
- **New: `documentForEditing(value, format)`** — the document a stored value
  is edited as: parsed when tagged `blocks`, bridged from marker text
  otherwise, including a `blocks` value that does not parse.
- **New: `publishableFromEditor(doc)`** — what a save writes: the serialised
  document and `contentFormat: 'estiva-blocks-1'`, or `{ value: '' }` for an
  empty one.
- **New: `EDITOR_BLOCK_TYPES`, `UNKNOWN_BLOCK_NODE`, `REFERENCE_NODE`** — the
  node names the editor schema must supply; `@estiva-app/ui/editor` does.

## 0.25.0 — 2026-09-30

**Wire behaviour: unchanged.** One field read that was dropped before.

- **`Profile.bot`** (CON-5): `parseProfile` reports NIP-24's `bot: true`
  (present only when true; any other value is absent). SPEC §6.5, decided
  2026-09-29, offers Edit and Delete on a `bot: true` author's messages,
  because the viewer may be the agent's NIP-OA owner, and Peek reads its
  people through this parser. Estiva ID sets it on every agent's profile.

## 0.24.0 — 2026-09-29

**Wire behaviour: unchanged for every existing builder.** Two readers of a
block document, moved down from Ship so a second writer of one gets them.

- **New: `attachmentsInDocument(value, contentFormat?)`** (MAN-1) — every
  `attachment` block in a block document, depth-first, as the `imeta` set
  SPEC §13.3 requires the carrying event to hold. Empty unless
  `contentFormat` is `estiva-blocks-1`, and for a value that is not JSON.
  Ship's `src/nostr/attachments.ts` had the only copy; interop 0.36.0's prose
  writes need the same rule.
- **New: `imetaFromAttrs(attrs)`** — one block's `attrs` as an `Imeta`, or
  `undefined` when `url`, `m`, `x` or `size` is missing. The renderer's rule
  too: a block this declines to name is one not to draw as a file.

## 0.23.0 — 2026-09-24

**Wire behaviour: unchanged for every existing builder.** One new builder for
a kind Peek was already sending from its own hand-rolled copy.

- **New: `buildFolderCommand` (`kind:1852`), `KIND.FOLDER_COMMAND` and
  `type FolderOp`** (FOL-4). Tags `h`, `op`, one `a` per address in the order
  given, then an optional `name` — the shape buzz's `handle_folder_command`
  reads (`nfb-demo-kinds`; buzz `main` has no handler). Three of the four new
  wire vectors are **Peek's bytes**: rebuilt from its private `folderCommand`
  in `src/nostr/foreign.ts`, the only 1852 writer in the suite, with matching
  ids.
- **One deliberate difference from Peek's copy: the name is canonicalised**
  (`canonicalChannelName`), as `buildCreateChannel` and
  `buildEditChannelMetadata` already do. A Folder's state name shadows its
  channel's, so a name with a leading `#` or trailing space used to show one
  spelling in the listing and another on the channel. Plain names produce
  identical bytes; the `folderCommand-set-canonical-name` vector pins the
  difference.
- **Refused before a round trip:** an unknown `op` (the relay refuses rather
  than defaulting), an empty folder, an empty address, and a name that
  canonicalises to nothing.

## 0.22.0 — 2026-09-18

**Wire behaviour: unchanged for every kind that was already published.** One
new builder for a kind nothing in the suite had sent, and one constant for a
kind nothing in the suite may ever sign.

- **New: `buildDmHide` (`kind:41012`) and `KIND.DM_HIDE`.** One `h` naming the
  DM channel, empty content — mirroring `build_dm_hide`
  (`desktop/src-tauri/src/events.rs`), buzz's only builder for it. The relay
  sets the signer's own `hidden_at` on their membership row and nothing else:
  the DM, its participants and its history survive, and nobody else is told.
  The wire vector is this package's own computation, since the agent that
  wrote it holds no `41012` grant; Peek's DMS-6 live check publishes it as a
  signed-in person and reads the relay's echoed id.

- **New: `KIND.DM_VISIBILITY = 30622`, deliberately without a builder.** The
  relay's per-viewer hidden-DM snapshot: parameterized replaceable on
  `d` = viewer, one `h` per hidden channel, relay-signed and result-gated on
  its `p`. It is read with `{ kinds: [30622], '#p': [me], limit: 1 }` and
  never merged — the newest event is the whole set. An app that built one
  would be forging the relay's answer, and `ingest.rs` refuses it anyway.

- **Recorded on the constants, because it decides a client's design:** there
  is no unhide kind. `open_dm` clears the caller's `hidden_at` when the DM
  already exists, so a second `buildDmOpen` is the unhide; and a message
  arriving in a hidden DM does not resurface it.

## 0.21.0 — 2026-09-17

> **Corrected after publication (2026-09-17).** The entry below said a DM
> channel's uuid was *derived* from `compute_participant_hash`. It is not:
> `create_dm` mints `Uuid::new_v4()` and the hash is only the key the lookup
> resolves. Nothing in the package behaved on the wrong reading — it never
> tries to compute a uuid, it reads the one the relay answers with — so no
> code changed and 0.21.0 is not republished. Corrected because the wrong
> reading invites a client to compute a channel id offline, and the npm copy
> of this file still carries the old sentence until the next release.

**Wire behaviour: unchanged for every kind that was already published.** The
one new builder, `buildDmOpen`, emits a kind nothing in the suite had ever
sent; its bytes were checked against the relay before this was written, not
after (see below).

- **New: `buildDmOpen` (`kind:41010`) and `KIND.DM_OPEN`.** One `p` per *other*
  participant, no `h`, empty content — mirroring `build_dm_open`
  (`buzz-sdk/src/builders.rs:1544`). A DM channel's uuid is **minted by the
  relay** — randomly, and keyed by the participant set rather than computed
  from it — so unlike a topic the client cannot mint it, cannot pass one, and
  only learns it from the answer. `MAX_DM_OTHERS` (8) is enforced here so a
  tenth participant fails where a caller can say something about it.

- **`PublishResult.message`, and `commandPayload` to read it.** The relay's
  `message` was kept only on the `accepted:false` branch, where it becomes
  `reason`; on the accepted branch it was dropped. For an ordinary event that
  costs nothing, but a **command kind answers there** — `41010` replies
  `response:{"channel_id":…,"created":…}`, and that uuid exists nowhere else.
  Until now a caller could open a DM through `Relay.publish` and not learn what
  it had opened (found by DMS-2, `estiva-agent#47`).

- **`duplicate` is now set on the accepted branch too**, when the message says
  so. Measured against production on 2026-09-17: a *byte-identical* replay of a
  command event is answered `accepted:true`, `"duplicate: already processed"`,
  **and no payload** — `persist_command_event` keys on the event id, so the
  relay never re-runs the handler and has nothing to report. That is not a
  corner case: two clients opening the same DM in the same wall-clock second
  sign identical bytes. A caller that could not see `duplicate` there would read
  the missing payload as a command that simply answered nothing.

  Both duplicate shapes now report the same two fields, which is the point:
  `accepted:false` `"duplicate: channel already exists"` (a `9007` losing a
  race) and `accepted:true` `"duplicate: already processed"` (a command event
  replayed) mean the same thing to a caller.

## 0.20.0 — 2026-09-11

**Wire behaviour: the shape of `kind:30840` changes, and nothing already
published can disagree** — production held zero of them when the shape changed
(measured 2026-09-10), and no consumer called the old builder.

- **New: `buildBareFile`, replacing `buildFile`.** `kind:30840` is now the
  **bare file** — SPEC §6.7, decided in RFC 0.5 §10.7: a file no app owns,
  which a Peek topic now is. Tag order is normative: `d`, `title`, `h`, then at
  most one `a` naming the file it sits under, **of any kind**. `h` is required
  by the builder even though the relay only says SHOULD, for the reason issues
  already give: several apps write these and one forgetting it puts an
  unreachable object in the shared space. Content is a §13.3 block document or
  empty — not NIP-FC's component list, which blocks having ids (RIC-5) and
  attachments being blocks (RFC 0.6 §3) made redundant.
- **Deprecated: `buildComponent`.** Nothing publishes or reads a `30841`; kept
  until COM-3 decides whether the number is retired or repurposed.
- The `file` wire vector is re-recorded as `bare-file`, with the reason in its
  note. This is the one case where re-recording is right: the guard exists to
  catch an app's bytes *drifting*, and here no app had ever produced any.

## 0.19.0 — 2026-09-10

**Wire behaviour: the bytes an upload sends change.** `uploadBlob` now strips
an image's metadata before hashing it, so the blob's sha256 — and therefore the
`x` and `url` of the `imeta` that names it — differ from what the same file
would have produced in 0.18.0. Nothing already published can disagree, because
in 0.18.0 such an upload **failed**: the relay refused it. This turns a 422 into
a blob.

- **New: `canonicalizeImage`, and `uploadBlob` applies it by default.**

  Buzz refuses media carrying metadata, structurally — `validate_image_metadata_free`
  returns `MetadataForbidden` and the upload 422s with
  `media contains metadata or a non-canonical metadata channel`. Its video path
  names the piece that was missing: *"only the canonical primary stream produced
  by the client sanitizer is permitted."* There was no client sanitizer, in
  either app, so **an unmodified screenshot was refused every time** — capture
  tools write a `pHYs` and a `tEXt` software tag, and neither is on Buzz's
  rendering allowlist. `pHYs` is excluded deliberately; the relay's comment
  calls arbitrary values an identity channel.

  PNG: keeps the critical chunks and the eleven rendering ancillaries Buzz
  allows, plus a single Buzz snapshot-manifest `tEXt` — stripping that would
  leave a `.agent.png` that still looks like an image and silently no longer
  carries its manifest. JPEG: keeps a canonical JFIF `APP0` and a 12-byte Adobe
  `APP14`, drops `APP1`–`APP13` (EXIF lives in `APP1`), `APP15` and `COM`, and
  truncates trailing bytes after `EOI`, which is where a metadata editor leaves
  them.

  **Chunks are dropped, never re-encoded.** A canvas round trip is the obvious
  implementation and it does not work: the browser's encoder adds an ICC profile
  back, which the relay refuses identically. Dropping is also lossless — every
  chunk removed is ancillary by the format's own definition.

  GIF and WebP pass through untouched. Their metadata is not a droppable chunk
  (WebP records EXIF/ICC/XMP presence in `VP8X` flags that must stay consistent
  with the chunks; GIF hides it in extension blocks) and a wrong rewrite makes a
  corrupt image, which is worse than the refusal it replaces.

  `canonicalize: false` opts out for a caller sending something it does not want
  touched. It is not a way round a refusal — the relay's answer is the same.

## Backfill — 0.16.0 through 0.18.0

These three shipped without entries, which this file's own header forbids. The
omissions were mine. Recorded now rather than left as three published versions
whose wire question nobody answered. (`0.14.0` is still missing and is not mine
to reconstruct.)

## 0.18.0 — 2026-09-09

**Wire behaviour: unchanged in shape.** It adds a request an app did not make
before — `PUT /upload` — but nothing about a published event moves.

- **New: `uploadBlob`, `imetaFor`, `sha256Of`.** CON-12's write half. The
  upload must land before the message that names it: ingest runs
  `verify_imeta_blobs` and refuses a message whose blob it does not already
  hold, so a dangling attachment cannot be published at all. `imetaFor` exists
  because `m` and `x` must be the **relay's** answers about what it stored, not
  the client's guess from a file extension — `validate_imeta_tags` compares them
  and refuses with nothing to say which field was wrong.

## 0.17.0 — 2026-09-09

**Wire behaviour: unchanged.** Read-only; nothing is published.

- **New: `fetchBlob`, `sha256FromMediaUrl`.** Media GET is unconditionally
  authenticated — `get_blob` calls `authenticate_media_read` before it touches
  storage, and the `BUZZ_REQUIRE_MEDIA_GET_AUTH` flag that reads like an opt-in
  is inert — so an `<img src>` answers 401 and every reader has to sign a `get`
  authorization. Shared because both apps have the same problem with the same
  relay, and one trap is genuinely surprising: **a thumbnail authorizes against
  its parent hash**, since the relay splits `sha256_ext` on the first dot.

## 0.16.0 — 2026-09-08

**Wire behaviour: new.** Apps begin publishing an `imeta` tag on messages, and
signing a `kind:24242` that never existed here before.

- **New: `buildBlossomAuth`, `blossomAuthHeader`, `imetaTag`, `imetaOf`, `Imeta`.**
  A `kind:24242` Blossom authorization (BUD-01/BUD-11) and the NIP-92 tag that
  references a blob. Parsing lives here rather than in each app because the
  relay refuses a malformed tag, and a second parser is a second set of refusals
  to get wrong.

## 0.15.0 — 2026-09-07

**Wire behaviour: unchanged.** Nothing about what an app publishes moves, and
`queryAll`'s answer is element-for-element what it was. This is a change to how
many HTTP requests a read costs, and to nothing else.

- **New: `queryAll` asks for every filter's first page in one request.**

  Ship's workspace read was **39 requests and 1015 ms** warm, measured against
  production 2026-09-07 — and every one of those requests was a first page:
  nothing was paging at all. Buzz meters `POST /query` per *call*
  (`enforce_http_admission` runs before the filters are parsed) at 300 a minute
  per pubkey, shared across every app one person has open, so the request count
  was the entire cost.

  The same read is now **3 requests and 568 ms**, with the folded state
  byte-identical — 2,376,942 characters either way.

  Three measured facts make this a transport change rather than a semantic one:
  `limit` clamps **per filter** (10 filters at `limit: 5` returned 48 events,
  not 5); responses **concatenate rather than dedupe** (the same filter twice in
  one POST returned 236, not 118); and runs come back **grouped in filter
  order**, element-for-element identical to reading them singly. `queryAll`'s
  contract has always been that the answer is the serial concatenation — a
  batched response simply *is* that concatenation.

- **A filter is only settled by the batch when its own run can be identified.**

  Deciding "can this filter have more?" needs that filter's run length, and a
  flat response only yields it when the events can be attributed. Two exact
  discriminators, and between them they cover every batched read in the suite:
  distinct single `#h` values (the workspace read) and pairwise-disjoint `kinds`
  (the discovery pair). Anything else pages the old way, and a batch that could
  prove nothing is not even sent — a cold read of unattributable filters costs
  exactly what it did before.

  The bar is certainty rather than likelihood: a wrong attribution would
  under-count a run, call a clamped filter complete, and silently drop the rest
  of a Folder. That is SHA-8, which this read path exists to prevent.

- **New: `MAX_FILTERS_PER_QUERY`, and it is measured.** 128 accepted, 129
  refused with `too many explicit channels`, by binary search against production.
  The relay counts filter occurrences, not distinct Folders. Batches are chunked
  below it; a refused batch **fails the read** rather than being retried one
  filter at a time, because the likeliest reason for a refusal is the quota and
  the worst answer to that is thirty-six more requests.

- **New: `QueryAllOptions.batch`.** `false` restores the pre-0.15 shape, one
  request per filter.

## 0.13.0 — 2026-09-03

**Wire behaviour: unchanged.** Two readers over the resolved tree; nothing
about what an app publishes moves.

- **New: `standaloneReference` and `referencesIn` — where a reference belongs.**

  A reference that is the whole of a paragraph is somebody **attaching** an
  object. A reference inside a sentence is somebody **naming** one mid-thought,
  and cutting it out of the prose loses the sentence. Until now every app cut
  out every pointer, because a description had no structure to put a widget
  into; §13.3 gave it one.

  **The rule is here rather than in either app because two apps disagreeing
  about it makes the same body read differently in each** — SPEC §10's test.
  `stripNaddrs` applied separately by each consumer was never going to hold
  that line.

- **`referencesIn` reads the tree, not the string.** So a pointer quoted inside
  `` `code` `` is not counted: §13.1 makes code literal, and a pointer somebody
  quoted as an example is not one they are attaching. `findNaddrs` reads the
  raw text and cannot tell the difference — it stays, because widgets below the
  text are still driven from it, but this is the one to reach for when the
  question is what the *reader* sees.

  Control: letting any block count as standalone fails 1 test.

## 0.12.0 — 2026-09-03

**Wire behaviour: unchanged.** No builder, tag layout, id computation or
signature input moved. This adds a codec and a mark; nothing here changes what
an app publishes.

- **New: `encodeNpub` / `decodeNpub`.** NIP-19's simplest form and the one a
  mention needs — no TLV, just the 32 bytes bech32-encoded. `decodeNpub` is
  forgiving about a `nostr:` prefix and about case, for the same reason
  `decodeNaddr` is: what arrives was pasted by a person.

- **New: SPEC §13.1's `reference` mark is now parsed.** It was specified in
  §13.1 and implemented nowhere; a `nostr:` URI in a body was plain text. Now
  `parseInlineMarks` splits it into its own run carrying `reference`, the JSON
  encoding gets `{"type":"reference","attrs":{"uri":…}}`, and `RenderInline`
  carries it through to a consumer.

  **Why this matters, and it is not presentation.** A mention written as a
  display name needs the reader to hold the writer's directory, and message
  content is immutable — so a rename desynchronises the text from the `p` tags
  **permanently**. An `npub` needs nothing and survives a rename, because it
  never said the name.

  `text` stays the URI, which is what §13.1 requires a reader that cannot
  resolve one to show: "the URI's own label or its shortened form, never
  blank."

- **A reference inside `code` is not split.** Code content is literal (§13.1),
  and a URI somebody quoted as an example is not a link to follow. A reference
  inside *bold* keeps the bold, because the reference pass runs after the
  marker scan rather than instead of it.

- **New: `findNostrUris` and `NOSTR_URI_RE`** — every `nostr:` reference in a
  body, people included. Broader than `findNaddrs`, which answers "what objects
  does this embed" and drives widgets; this answers "what does this point at
  inline".

  Control: neutering the reference pass fails 5 tests.

## 0.11.0 — 2026-09-03

**Wire behaviour: unchanged.** No builder, tag layout, id computation or
signature input moved. This adds a reader for a tag SPEC §13.6 defines, and
nothing here writes one.

- **New: `anchors.ts` — a comment anchored to one block, SPEC §13.6.**
  `BLOCK_ANCHOR_TAG`, `blockAnchorOf`, `resolveBlockAnchor`, and the
  `BlockAnchor` union.

  **`resolveBlockAnchor` returns which of four states an anchor is in, rather
  than a block or `undefined`**, and that shape is the point. §13.6 requires a
  reader to distinguish *unanchored*, *resolved*, *unaddressable* and
  *detached*, because the pair that matters — detached and unanchored — render
  identically and mean opposite things: a remark about a paragraph somebody
  deleted, versus a remark about the whole object. A signature that lets a
  caller collapse them is a signature that invites the defect.

  Control: making `detached` return `unanchored` fails exactly the two tests
  written to catch it.

- **`unaddressable` is its own state, not a kind of detachment.** Marker text
  has no addressable sub-unit (§13.1), so an anchor against it never resolves
  and nothing was deleted. A reader saying "that paragraph is gone" about a
  marker-text description is wrong twice over.

- **A body that claims `blocks` and does not parse is `unaddressable`, not an
  exception.** It has no parts either, and a reader that throws renders nothing
  at all.

## 0.10.0 — 2026-09-02

**Wire behaviour: unchanged.** No builder, tag layout, id computation or
signature input moved. What this adds is the bridge that lets an app with a
*text* editor publish a **block document**, which is how a description acquires
addressable blocks before anybody builds a block editor.

- **New: `markerTextToBlockDocument` and `blockDocumentToMarkerText`.** Marker
  text in, a §13.3 document out, and back again.

  **`markerTextToBlockDocument` takes the previous document and carries its ids
  across**, and that is the entire point rather than a nicety. A description is
  replaced wholesale on every save; re-parsing into fresh blocks each time
  re-mints every id, and **every comment anchored to one detaches silently** —
  a detached comment renders exactly like one that was never anchored. The
  matching rule is written down in the module header: same type and identical
  text wherever it moved to, then same type at the same index, then a fresh id.

  Its limit is documented *and asserted*: a block moved **and** edited in one
  save matches neither pass and gets a new id. There is a test that fails if
  that ever silently changes, so the header cannot drift from the behaviour.

  Control: disabling the carry-forward fails 5 tests, including the corpus one.

- **An ordered list keeps the number its author wrote.** `BodySegment` of type
  `numbered` gains `start`, `RenderBlock` gains `start`, and a block document
  carries `attrs.start` — all absent when the list begins at 1.

  This is a **pre-existing rendering defect**, not something the bridge
  introduced. A body can hold two numbered runs split by a paragraph, the
  second written `2.` to continue the first; every renderer built on
  `parseBodySegments` has drawn it as `1.` since the dialect existed. One real
  body in the 152-body corpus does exactly this, and the round trip is what
  made it visible — renumbering somebody's list is a change to what they wrote,
  and it would have been written back to the relay permanently once a
  description is re-saved as blocks.

- **A NUL byte, removed from this package's own source.** `keyOf` used a
  literal `\x00` as its separator, which makes a file *binary* to the tools
  that read source: `grep` skips it and reports nothing, so a search for a
  symbol in that file comes back empty and looks like an answer. Ship's
  `fold.ts` carries a comment about this exact trap; this hit it anyway. It is
  an escape now.

## 0.9.0 — 2026-09-02

**Wire behaviour: unchanged.** Nothing about the bytes moved. One function and
two constants moved *between packages*, and `@estiva-app/interop` re-exports
them, so **no consumer of either package has to change anything.**

- **`contentFormatOf`, `CONTENT_FORMAT_TAG` and `BLOCK_DOCUMENT_FORMAT` move
  here from `@estiva-app/interop`.** They were defined there because the
  projection layer needed them first, and reading a tag off an event looked
  like a question about a slot.

  It is not — it is a question about an event, which is this package's subject.
  **Two folds outside the projection layer now need it**: Ship's and the
  agent's, which are one fold in two repositories held to a single recorded
  state by a conformance fixture. Making either depend on the projection layer
  to read a tag is the wrong direction, and a second copy of
  `'estiva-blocks-1'` is what this package exists to prevent.

- **`ContentFormat` is the name; `RenderFormat` is now an alias for it.** 0.8.0
  shipped `RenderFormat` and `interop` shipped `ContentFormat`, and they were
  the same three-value union declared twice — a duplicate introduced by 0.8.0
  and removed by this release. The old name still exports, so 0.8.0's consumers
  keep compiling.

- `interop` is unchanged in behaviour and re-exports all three names, with its
  147 tests passing untouched. `BODY_SLOT` stays in `interop`: a *slot* is that
  layer's subject, and this package has no opinion about which one carries a
  body.

## 0.8.0 — 2026-09-02

**Wire behaviour: unchanged.** No builder, tag layout, id computation or
signature input moved. This release adds a resolver, and a resolver reads what
somebody else published.

- **New: `render.ts` — one resolved tree, whichever model the body is in.**
  `toRenderTree(value, format)` and `renderTreeText`. Marker text and a block
  document both become the same `RenderBlock[]`, so a consumer writes one
  mapper instead of two, and a block document's ids survive into it while
  marker text correctly has none.

  **This is what SPEC §13.5's "safe by construction" means in practice.** The
  safety is not a component — it is that an app is never handed a string it has
  to interpret. Marks are decided, blocks are decided, and there is nothing
  left to parse, so an app that maps this tree *cannot* accidentally render
  markup. There is a corpus test asserting every character of output came from
  the input; making the resolver append four characters fails 4 tests.

- **A tree rather than a shared component, and not for the reason the ticket
  said.** RIC-6 justified it as "Ship is vanilla `h()` and Peek is React". That
  was true when the ticket was written and is no longer: Ship's UI is React +
  Vite and both apps already depend on `@estiva-app/ui`, so a shared component
  was available. It is still a tree, for a better reason — **how rich text
  looks is the consumer's**, which is RFC 0.4 §13.1's rule for projections and
  SPEC §10's line about sharing the wire and never the interpretation. A shared
  component would make Ship and Peek look alike by construction, which nobody
  asked for.

- **`'unknown'` is handled here rather than in each consumer.** A format
  declared after this code was written becomes one unmarked paragraph of the
  raw value, which §13.5 says is conformant. Leaving that to consumers is how
  one of them ends up guessing.

- **A mis-tagged body degrades instead of throwing.** A `'blocks'` value that
  is not a document renders as its own text. A reader that throws renders an
  empty field, and an empty field is indistinguishable from a description
  nobody wrote.

## 0.7.0 — 2026-09-02

**Wire behaviour: unchanged.** No builder, tag layout, id computation or
signature input moved. This release adds a second content model — the one SPEC
§13.3 specifies for a rich text field — and nothing yet publishes one.

- **New: `blocks.ts` — the rich text field, SPEC §13.3.** `parseBlockDocument`,
  `serializeBlockDocument`, `validateBlockDocument`, `newBlockId`,
  `assignMissingBlockIds`, `blockIds`, `findBlock`, `inlineTextOf`,
  `documentText`.

  **`assignMissingBlockIds` mints only what is missing**, and that is the whole
  point rather than an optimisation. An editor rebuilds its document on every
  keystroke; a rebuild that re-mints ids detaches every anchored comment on the
  next edit, and nothing reports it. A block id is what RFC 0.4 §6 anchoring
  binds to, so the function makes the safe path the easy one. There is a test
  that fails if it is changed to mint unconditionally.

- **New: the inline vocabulary's second serialisation** (§13.1) —
  `markersToInlineNodes`, `inlineNodesToMarkers`, `inlineNodesToText`. Held back
  from 0.6.0 on purpose: it had no consumer until the block model existed.

  Mark order in the JSON encoding is **deterministic**, because two encoders
  disagreeing about array order produce documents that differ byte-for-byte
  while meaning the same thing, and every equality check downstream — a diff, a
  dedupe, a cache key — is then wrong about it.

- **An unknown block type is not an error anywhere in this module.** §13.3
  requires a reader to draw its inline text and forbids dropping it silently,
  the same discipline §7.5 applies to widgets and for the same reason:
  consumers upgrade at different times. `validateBlockDocument` passes it,
  round-tripping preserves it whole, and `inlineTextOf` reads its text by shape
  rather than by name.

- **The `content-format` tag is deliberately NOT defined here.** §13.4's read
  rule is `contentFormatOf` in `@estiva-app/interop`, added in #26, because it
  is a question about an event and its slot rather than about a document.
  A second copy of `'estiva-blocks-1'` in this package is precisely the
  divergence this package exists to prevent, so `blocks.ts` never names it.

- **Tests: the claim §13 makes, checked rather than asserted.** The 152 real
  published bodies from 0.6.0 now go through both encodings, and no character
  changes its marks. Two controls were run against it — dropping `code` from
  the JSON encoding fails 4 tests, re-minting ids unconditionally fails 2.

## 0.6.0 — 2026-09-02

**Wire behaviour: unchanged.** No builder, tag layout, id computation or
signature input moved. This release adds a parser, and a parser reads bytes
somebody else already published.

**What it does change is what readers draw**, which is not the wire and is not
nothing: an app that upgrades starts rendering backtick spans in messages that
have been on the relay for weeks. Measured 2026-09-02, that is **200 of 548
published message bodies** — the most common construct in the corpus, more
common than bold, and until now rendered by nobody. Upgrading is visible to
users on history, not only on new messages.

- **New: `content.ts` — the message marker dialect, SPEC §13.2.** `parseInlineMarks`,
  `wrapInlineMarks`, `parseBodySegments` and `stripInlineFormatting`, moved out
  of Peek's `src/lib/textParsing.ts` rather than written fresh, so the behaviour
  that was already shipping is preserved by construction. Peek's own tests for
  them are ported verbatim into `test/content.test.ts` as the proof.

  Only the **mark** layer moved. Peek's mentions and bracket references resolve
  against its own directory and fixtures, and they stay there — a mention is
  RIC-2's, and dragging its regexes along would have imported one app's mock
  data into the shared package.

- **New in the dialect: `code` and fenced code** (SPEC §13.1, §13.2). A code
  span carries `code` and never combines with another mark, and its content is
  never parsed for further marks — so `` `**x**` `` is four literal characters
  and a name.

- **SPEC §13.2's rule 2 does not fence a backtick**, and the corpus is why.
  Rule 2 keeps `2*3*4` literal, which an asymmetric prose marker needs and a
  backtick does not — applying it anyway left `` `main`s `` unparsed, a code
  span followed by a plural or possessive. Eight such spans in six published
  messages. SPEC was amended to say so (estiva-docs#56) rather than the parser
  quietly disagreeing with it.

- **Fixed while extracting: `stripInlineFormatting` was not idempotent.** It
  removed the heading prefix before the quote prefix, so `> # Heading` — the
  shape every project brief in this workspace is written in — came back as
  `# Heading` and previews showed a stray `#`. Prefixes are now stripped until
  the line stops changing. **This bug was invisible to the tests it shipped
  with** and was found by running the function over 152 real published bodies.

- **New: `test/corpus-bodies.json`** — 152 real message bodies from production.
  A parser checked only against fixtures written beside it is checked against
  its own assumptions; both defects above came from this file and neither came
  from the unit tests.

## 0.5.0 — 2026-09-01

**Wire behaviour: unchanged.** No builder, tag layout, id computation or
signature input moved. `queryAll` returns the same events; it asks for them in
half as many requests.

- **A short page no longer always costs a confirming round trip.** `queryAll`
  spent two requests on every filter, including one holding three events, and
  on Ship's `loadAll` that doubling was **33 filters → 66 requests** against a
  relay that meters `POST /query` at 300 a minute.

  The confirmation existed for a real reason: a page shorter than the requested
  `limit` is ambiguous, because the relay clamps to `min(requested, ceiling)`
  and may have clamped at exactly that many. The ambiguity dissolves
  arithmetically rather than by trusting anyone — a clamp at `n` requires the
  ceiling to *equal* `n`, the ceiling is one constant for the relay, and the
  largest page it has already handed back is a lower bound on it. So
  `n < observedPageCeiling` rules the clamp out on evidence the relay itself
  produced.

  **Deliberately not NIP-11's `limitation.max_limit`.** That number is a claim,
  and a relay advertising more than it clamps to would make every page look
  short and the first one get mistaken for the whole set — the SHA-8 bug, back.
  Buzz currently advertises 1000 and clamps at 1000, so trusting it would work
  today; the source default in `nip11.rs` is 10000 against a `buzz-db` clamp of
  1000, so it has not always been true, and being right by luck is not a
  design. Substituting a trusted 1000 for the observed bound fails the SHA-8
  regression test outright, which is the control that settles it.

  Conservative before it has evidence: the first filter through a fresh `Relay`
  still confirms, and so does the **widest** filter on every read, since it
  ties its own bound. The floor is therefore one request per filter *plus one*.

  Measured on Ship's `loadAll` against production, published client versus this
  one: **66 requests → 35 cold, 34 warm — 48% fewer — 8.8 s → 0.9 s, and the
  fold compares equal event for event** (every project and issue address with
  its status, every change id, every conversation id).

- **This still does not fit a five-second poll.** 34 requests × 12 reads a
  minute is 408 against a 300 budget; at a ten-second poll it is 204 and fits.
  The remaining half is the caller's cadence, not this package's.

Additive with no signature change, but the request pattern a caller produces
changes, so a MINOR: ADR 0002 §4b puts the break on MINOR within `0.x`.

## 0.4.0 — 2026-09-01

**Wire behaviour: unchanged.** No builder, tag layout, id computation or
signature input moved. `queryAll` returns the same array it always did — see
below, that is the property the tests are about.

- **`queryAll` runs its filters concurrently**, bounded by the new
  `DEFAULT_QUERY_CONCURRENCY` (8) and overridable per call via
  `QueryAllOptions.concurrency`. `concurrency: 1` is the old serial read
  exactly.

  Filters handed to one call are independent; only the pages *inside* a filter
  are a cursor walk, and those stay sequential because page N+1's `until` is
  not known until page N has answered. Running the filters in sequence made a
  read cost the sum of every filter's latency. Measured on Ship's `loadAll`
  against production: **33 filters, 66 round trips, median 206 ms, 100% of wall
  clock spent inside `query` one request at a time.** The same read, same relay,
  same credentials, through this build: **9.0 s → 1.68 s, and the fold compares
  equal event for event** — every project and issue address with its status,
  every change id, every conversation id.

  The concurrency is deliberately not observable in the answer. Results are
  collected per filter and concatenated in filter order, and a failure reports
  the **lowest-indexed** filter's error rather than whichever request lost the
  race — so a broken read names the same filter twice running.

- **What this does not buy you: relay budget.** Buzz meters `POST /query`
  against `human_api_calls_per_min` — a fixed 60-second window, default 300,
  applied to every bridge call whatever tier the caller is. One Ship workspace
  read is 66 of those. Concurrency changes when a read spends its requests,
  never how many, so a poller that simply reads more often now spends the same
  allowance sooner. Documented at `DEFAULT_QUERY_CONCURRENCY` because it is the
  first thing a caller will get wrong.

Additive, and behaviour under a caller's existing call changes (requests now
overlap), so a MINOR: ADR 0002 §4b puts the break on MINOR within `0.x`.

## 0.3.0 — 2026-09-01

*Backfilled 2026-09-01. This release shipped without an entry, and so did 0.2.0
below — the file's own rule is that every release answers the wire question, and
twice it went unanswered. Recorded now from the release commits rather than left
as a gap.*

**Wire behaviour: unchanged.** NIP-19 is an encoding of a pointer, not of an
event; nothing an app publishes moved.

- **`nevent`** — `EventPointer`, `encodeNevent`, `decodeNevent`. An event that
  is not addressable had no reference form at all, so a plain `kind:9` message
  could be resolved by nothing. TLV type 0 carries the event id as 32 raw
  bytes, where `naddr` carries a UTF-8 `d`; that difference is the whole of the
  codec.

## 0.2.0 — 2026-08-28

*Backfilled 2026-09-01, from the release commit — see the note under 0.3.0.*

**Wire behaviour: unchanged.** A read-path fix; no published bytes moved.

- **`RELAY_PAGE_CEILING`, and `queryAll` pages instead of truncating.** Buzz
  clamps a REQ to its advertised NIP-11 `max_limit`, which halved from 10000 to
  1000, and NIP-01 has no truncation signal — so a caller asking for 2000 got
  1000 and no indication why. `limit: 2000` was a literal at four call sites
  across two apps and the agent, none of which could know when the relay changed
  it.

## 0.1.2 — 2026-08-27

**Wire behaviour: unchanged.** One constant added. No builder, tag layout, id
computation or signature input moved, and nothing an app already publishes
changes shape.

- **`KIND.APP_DATA = 30078`.** Two things in the suite need this number —
  NIP-RS read state (SPEC §11.6) and app-private user-owned storage (SPEC §12) —
  and a kind number is a fact about the relay rather than about an app, so the
  alternative was each of them defining it separately. Added when the second
  consumer appeared (CRO-11's stars migration) rather than speculatively.

  It carries the correction that made §12 possible: **the kind is not reserved
  for read state**, despite the relay naming its own constant `KIND_READ_STATE`.
  The NIP-RS handling is a narrow predicate — kind 30078, exactly one `d`
  matching `read-state:<32 lowercase hex>`, exactly one `["t","read-state"]` —
  and ingest performs no other `d`-tag validation. Anything outside it is an
  ordinary addressable event. A `d` beginning `read-state:` brings hard-deletion
  of superseded blobs with it, which app data must not acquire by accident, and
  the doc comment says so at the point of use.

Additive, so a PATCH: ADR 0002 §4b puts the break on MINOR within `0.x`.

## 0.1.1 — 2026-08-27

**Wire behaviour: unchanged.** Nothing in `src/` changed except the version
constant. The `dist/` a consumer receives is byte-identical to 0.1.0's apart from
that string, and no builder, tag layout, id computation or signature input moved.

**This release exists to exercise the release path, and that is the honest
description of it.** ADR 0002 §4c decided that releases publish through trusted
publishing (OIDC) with no npm credential in GitHub. 0.1.0 could not test that: a
package's first publish is necessarily manual, because a trusted publisher is
configured on a package that already exists. So until this tag, §4c was a
decision nobody had executed, and the trusted publisher was configured and
unexercised — the state in which a misconfiguration is cheapest to find and most
likely to be discovered at the worst moment instead.

What it carries, for completeness rather than as a reason to upgrade:

- **`npm run typecheck` worked in CI and failed on a fresh clone.** It was
  `tsc -p tsconfig.json --noEmit && tsc -p tsconfig.test.json`; the second pass
  typechecks `test/**/*.ts`, which import `../dist/index.js` on purpose because
  dist is what ships, so TypeScript resolves them to `dist/index.d.ts` — which
  does not exist until something builds. CI runs `build` first, so it was green.
  A fresh clone got eleven `TS2307`s that read as a broken package. Now
  `npm run build && tsc -p tsconfig.test.json`, which is one `tsc` invocation
  fewer, since the build already typechecks `src`.

**A consumer on `^0.1.0` needs to do nothing.** The range already admits this
version, neither changed file ships in the tarball's functional surface
(`tsconfig.test.json` is not in `files`, and `scripts` do not run for a
consumer), and the only observable difference is `PROTOCOL_VERSION`.

## 0.1.0 — 2026-08-27

First release. SHA-3.

**Wire behaviour: unchanged.** This is an extraction, not a change. The bytes are
pinned to what `peek-app/convex/nostr/` and `estiva-ship/lib/nostr/` were
producing before the package existed — `test/wire-vectors.json`, recorded from
those two trees at `98d284f` and `82e048b` — and all 12 event shapes both apps
implemented had byte-identical ids in both. Nothing in this release makes an app
publish a different event than it published yesterday.

Two things arrive here as the union of what the copies had, and neither changes
an existing app's output:

- **`buildMessage` takes `about`.** Peek's builder emitted `a` tags for
  cross-app routing; Ship's had no such parameter and could not emit one at all.
  Peek's shape ships. Omitting `about` produces byte-identical output to Ship's
  old builder — the `message-*` vectors pin both arms.
- **`KIND` is the union of both apps' constants.** A kind number is a fact about
  the relay, not about an app, and a subset is how an app ends up unable to
  *read* a kind its neighbour writes. Ship gains `NIP29_EDIT_METADATA`,
  `NIP29_DELETE_GROUP`, `ASSERTION`, `COMMENT` and `RELAY_AUTH` in its type
  surface; Peek gains `HIGHLIGHT`, `FILE` and `COMPONENT`. Nothing publishes
  anything new as a result.

One deliberate API reconciliation, called out because it is the one place a call
site had to change:

- **NIP-98 exports an unsigned builder plus a signer**, which was Peek's shape.
  Ship had a combined `buildAuthEvent(args & { secretKeyHex })`. The unsigned
  form is the one that works for an app holding no keys, and the combined form is
  `signEvent(buildUnsignedAuthEvent(args), secret)` — one line. The *tags* the
  two produced were already identical; the `nip98-auth-*` vectors pin that.

Also here, moved rather than written: the **relay socket client** (`createLiveRelay`,
PEE-5) and the **refcounted per-channel subscription manager**
(`createChannelSubscriptions`, PEE-6). Both were built inside `peek-app` because
Gate 2 had not happened when they were due, and both were Peek-only until now.
The only behavioural difference is that the REQ subscription id prefix is a
`subscriptionPrefix` option instead of the hardcoded `peek-`; it appears in the
relay's logs and nowhere else.

`Relay`'s second argument now accepts either the bare headers callback it took in
Ship or an options object (`{ headers, fetch }`), so the existing call sites bind
unchanged and a test can inject a transport.

### What this release does not include

The fold, and anything that interprets events. `foldFolder` stays in Ship,
`foldResolution` and the projection stay in Peek, and each app keeps its own
conformance fixture. See the README on the line this package does not cross.
