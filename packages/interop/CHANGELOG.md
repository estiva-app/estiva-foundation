# @estiva-app/interop

Every entry answers the **manifest** question explicitly, including when the
answer is nothing (ADR 0002 §4b). A change to what a manifest may declare, or to
how a declaration is read, is a MAJOR — in `0.x`, a MINOR — even when no
TypeScript signature moved. A consumer upgrading must be able to tell whether
manifests already published still mean what they meant.

## 0.154.0 — 2026-12-30

**An open app follows a changed manifest** (SPEC §2.1, §7; ANE-4). What an app held of the workspace's apps was believed
for as long as its cache kept it, an hour in Peek, and its links' answers until a reload.

- **Added**: `followManifests`, one per tab. It keeps one request open for `kind:31990`, the workspace's list
  (`kind:13534`) and an app's deletion of its own manifest, reads the manifests again when one says the apps may have
  changed, empties the caches it is given, hands them the new manifests, and says so once. A person joining redraws
  nothing. A failed read, or one without the list, keeps what is held and is tried again. While the relay does not keep
  the request open, it reads every five minutes.
- **Added**: `LinkReader.askAgain(manifests)`: links are read by these from now on. Only a link they read differently is
  asked again, a few at a time, keeping its answer until the new one lands; none left is an answer, and a removed app's
  host is forgotten. A hand-written `LinkReader` needs the method.
- **Manifest**: nothing new to declare. An app that takes its manifest back should tag the deletion `["k","31990"]`.

## 0.153.0 — 2026-12-27

**A link of an app whose shape names no kind is read** (SPEC §7.7; ANE-3). `linkReader` asked the relay for such a link's id
under every kind, which a relay may refuse, as ours does, so the link stayed plain in every app.

- **Changed**: a shape that names no kind is asked under the kinds its own manifest handles (its `k`; a type named by a word
  is a `30852`), as the SPEC says. When another matching shape names a kind, both are asked, so two apps claiming one path
  leave the link plain. `linkReader` never sends a read that names no kind.
- **Changed**: `fileLinkWordsOf` gives a kind no word when another app declares that word with no kind and does not handle
  the kind: a link on that app's host would not find the file, so it is written `/o/<naddr>` (§7.7 rule 1).
- **Added**: `UrlPattern.handles`, which `urlPatternsOf` fills on such a shape, and `MatchedObjectUrl.asks`, the kinds to
  ask when `kind` and `kinds` are absent. A shape that names a kind matches as before.
- **Manifest**: nothing new to declare. A published shape without a kind now works where it did not.

## 0.152.0 — 2026-12-27

**Every file takes comments, whether or not its app offers them** (SPEC §6.4, §7.3; ANE-2). A comment is the protocol's
own object, written the same on every file, so an app that forgot to declare one, or left it out, no longer takes it away.

- **Changed**: `ForeignObject.actions` of a file always holds one action with the id `comment`: the app's own when it
  declares a usable one for that file, the built-in one otherwise. Teams and messages are as before. So does a file read
  in another's list, also when the app drawing the list does not own the file. It costs no read. An archived file has it
  too, as before: the app draws no comment box there (SPEC §6.5). An Artifact, whose built-in reading declares no action,
  has it now, so an app that looks for the action before it draws a comment box draws one on an Artifact.
- **Changed**: `buildActionEvent(s)` with `actionId: 'comment'` builds the comment on any file, with whichever manifest
  it is given.
- **Changed**: on a file, an action with the id `comment` that is not a comment is no longer offered, another app's
  creation included: that id is asked for by it.
- **Changed**: `commentKindsOf` always holds `1111`, first, and takes no kind from an action that is not a comment. An app
  that declared only another kind had its file's newer comments left unread.

Manifests: what one declares means what it meant. Leaving the comment out no longer means a file takes none; nothing
else did, and no manifest published in production on this date gave the id to another action.

## 0.151.1 — 2026-12-27

**Opening many files at once asks the relay a few questions, not one or more per file** (SAPOCW-9). No manifest change:
every published manifest means what it meant.

- **Fixed**: `resolveForeignObjects` asks for the comments and children of the whole set in questions naming a hundred
  files each. One question per file made the relay run a statement per file, four at a time: 1,200 files took 12
  requests of 3.5 to 6.4 s, and now take one of 0.65 s. Every object is what it was, each with its own newest 200.

## 0.151.0 — 2026-12-23

**What can be done to a file of an app's own type comes from that type's own app** (SPEC §7.3; ANE-1). `appliesTo` holds
the name the manifest opens a file by: a type's name for a `30852`, a kind's number for anything else. An app with two
types used to have to say `"30852"`, and each type was then offered the other's actions; an action naming its type was
offered on nothing.

- **Changed**: `appliesTo: "30852"` matches no file; name the type. `"osnova.issue"` matches nothing, as before.
- **Changed**: an unknown `input.type`, such as `"date"`, or an `enum` whose vocabulary the manifest does not carry, is no
  longer offered as a text box, and is refused when built. A creation leaves such a property out, and is not offered
  when it is required.
- **Changed**: a `30852` of an app's own type reads every `set` of its first record as that field's first value, with
  its stage, except `description` and the protocol's own fields. It read only `title` and `summary`, so a customer made
  at "Lead" showed no stage. A shared type (`osnova.*`) reads what it read.
- **Changed**: `buildActionEvent(s)` on a `30852` needs `type`, the file's own, for everything but a comment. A caller
  that passes none can still comment, as before.
- **Changed**: the built-in actions on a signal, and on a file no added app opens, name the file's type and no longer
  `"30852"`. An app that compares `appliesTo` with a kind itself finds none of them: ask `actionAppliesTo` instead.
- **Changed**: of two actions with one `id`, only the first is offered, as only the first was ever built.
- **New**: `ForeignObject.shownOnly`, the fields an app says can be changed and this library can only show;
  `resolveActingManifest`'s fifth argument, the file's type; `actionAppliesTo`, the one test of `appliesTo`;
  `manifestActionProblems`, which checks a whole manifest, a repeated `id` and a misspelt type included.
- **`actionProblems`** no longer calls a type's name wrong, and names a value no consumer offers.

Manifests: one that names kinds other than `30852` and uses `"string"`, `"pubkey"` and its own vocabularies means what it
meant. Every action published in production on this date does, and is offered and built as before.

## 0.150.0 — 2026-12-23

**A file no added app opens is read plainly, not dropped** (SPEC §7.11; fb6e45f8). When the workspace's list of apps was
heard and none on it describes a file's type, every reader here now answers the file with its title, summary, type,
parent and conversation, `unclaimed: true`, no `openUrl` and no action but `comment`. It used to answer `null`, and
the file fell out of every list when its app was removed. The type is the protocol's word for a project, an issue and a
document, and the last part of the name for a named type (`acme.purchase-order` is a "purchase order"). No other app's
creation is offered on such a file. A file that describes another type (`of`) is on no list and reads when linked.

- **Changed**: `resolveForeignObject(s)`, `resolveForeignEvent`, `resolveForeignRoots`, `resolveFolderContents`,
  `projectListedFiles`, `resolveParents`, `conversationsOf` and `threadsOf` answer for such a file. A caller that took
  `null` to mean "no app opens it" checks `unclaimed`. `resolveActingManifest` answers with the plain reading, whose
  one action is the comment.
- **Unchanged**: `resolveManifest` is `null` when no added app describes the type. A list of apps not heard, and a
  refused read, are still not an answer and not remembered.
- **New**: `resolveReading` (how a file is drawn: its app's manifest, or plainly), `PLAIN_FILE_MANIFEST_ADDRESS`,
  `LinkReader.knownIn(tags)` and `linkNamedByTags` (a link no added app's shapes read, by its host or its type word, names
  the file its message recorded).

Manifests: a published one means what it meant. A type with none, or only a removed app's, is no longer a file a reader
drops.

## 0.149.0 — 2026-12-23

**`readYourTopics` also says which topics are a team's** (PEE-127): `spaces`, the address of every topic a team marks as
one of its own, whether or not the viewer is in it. It always read every team's list and kept only the viewer's topics
from it, so Ship and Leaf could not tell a link to a team's topic from one to an initiative. No request is added.

Manifests: nothing changes.

## 0.148.1 — 2026-12-23

**`readYourTopics` leaves out a deleted topic**, as `readTopics` always did (PEE-125). A topic the list read does not
answer is deleted (§6.5), but the lean read read it again by its changes and handed it back marked `deleted`, which
neither Ship nor Leaf looks at: their sidebars listed initiatives that were gone, up to three of the five in one account.
It is now left out, one request fewer when you have a deleted one. A restored topic comes back.

Manifests: nothing changes.

## 0.148.0 — 2026-12-23

**A manifest counts only while its signer is an app the workspace added** (SPEC §2.1). The relay refuses a stranger's
manifest but keeps a removed app's, and every read here believed whatever was stored: the newest claim on a topic won, so
a removed app could take over the name and link of another app's files. Each read of a `kind:31990` now asks for the
workspace's list (`kind:13534`) in the same request, one more filter and no more requests, and leaves out a manifest
whose signer is not on it as `app`: the sweep, the question by kind, a recommended app's address, `seedManifests` and
`linkReader`'s own read. An answer that held no list counts no manifest and is not remembered, so the next read asks
again. A page a removed app's manifests may have filled is asked once more, by the added apps' keys, so however many it
left behind hide nobody's. A `kind:31989` that names an address of any other kind is no longer followed.

New: `fromAddedApps(events)` and `ADDED_APPS_FILTER`, for a consumer that reads manifests itself. A consumer that hands
`linkReader` its own `manifests` must keep to the rule itself.

Manifests: one from a key the workspace's list does not hold as `app` is no longer read at all. What a counted manifest
declares means what it meant. **A test's fake relay must answer the list**, or every manifest in it stops counting.

## 0.147.0 — 2026-12-22

**An action is offered and built only in one of the forms the README lists**: a change to a file's field, a comment, a
new file, or a file's delete, beside a team's built-in ones. `resolveForeignObject` and its siblings leave out any other,
`buildActionEvent(s)` answers it with a sentence, and `actionProblems` names it to whoever publishes the manifest. One
action that cannot be read no longer costs its manifest the others.

Manifests: a declaration is now read by the README's table, "The forms an action takes". Every action Ship and Leaf
publish today, and every built-in, reads and writes as before; an action in no form of the table is left out.

## 0.146.4 — 2026-12-21

**A topic list's activity is asked in a few wide filters, not one per topic and two per listed file.**
`readTopicActivity` asked each target's newest event with its own filter: 1,114 filters for the agent's 142 topics and
96 listed files, one relay statement each, 7 s for the first request. A tick's one-value filters now go through
`newestPerValue` (0.146.3), grouped by their limit: 19 filters, the slowest request 1.2 s, the whole read 8.6 s → 3.1 s,
measured on production as the agent, with the same activity for every topic. Each target still gets its own newest
page, so a busy topic hides no quiet one; a page further back and the files under a listed one are sent as before,
beside them. A tick may now be two or three requests where it was one.

Manifests: no change to what a manifest may declare or how a declaration is read.

## 0.146.3 — 2026-12-21

**Many files' conversations are asked in a few wide filters, not one or two per file.** `conversationsOf` sent each file
its own `#a` filter and, with `replies`, its own `#A` filter; `listedConversationsOf` two or three per file. The relay
runs one database statement per filter, four at a time, so 64 files asked as 128 filters took 1.1 s at Miky's size, the
same files as 2 filters 0.2 s, and six such reads at once 4.4–5.7 s (21 Dec). Each now asks up to 100 files in one
filter per tag and kind set. What each file gets is unchanged: `conversationsOf` keeps every file's own newest
`CONVERSATION_LIMIT`, paging a filled filter from its oldest second down and dropping a file from the next page once it
has them, so a busy file starves none of the others; a second holding a whole page is asked file by file, so a burst of
messages in one second never ends the read for the other files; a file's `repliesSince` is applied to it alone, though
the files share a filter. `listedConversationsOf` keeps each file's own newest 1,000 by `A`, `O` and its older kinds, as
its filter per file did, and `commentsCut` still says when a file filled its share.
Manifests: nothing changes in what a manifest may declare or how it is read.

## 0.146.2 — 2026-12-18

**Converted files, and files of one named type, are read together** (PEE-109). `resolveForeignObjects` read every file
that changed type (an issue made from a To-do, §6.15), and every `30852` that is not a signal, again on its own, two to
three requests each: a Desk naming 37 such issues sent about 100 requests, against a relay allowance of 40 per window,
and every other read waited behind them. Each now costs one more batch for the whole set. What each file resolves to is
the same.

**Manifest:** nothing a manifest declares changes, nor how a declaration is read.

## 0.146.1 — 2026-12-18

**Reading many files costs files plus events, not files times events** (EVE-10). The reads that build many files from
one pooled answer walked all of it again for each file: cards and their children (`resolveForeignObjects`), lists
(`resolveForeignRoots`), parents (`resolveParents`), a team's files (`resolveFolderContents`), the conversations of
listed files (`listedConversationsOf`) and the per-file split of a list read (`createLoadQuery`). On a reopen of Peek's
Desk the cards alone held the page for seconds, and every answer waiting behind it. Each file now looks up its events
in one index per answer (`src/answerIndex.ts`). What the reads answer is the same. `test/growth.test.mjs` counts the
work at two sizes, so a walk per file fails there.

**Manifest:** nothing a manifest declares changes, nor how a declaration is read.

## 0.146.0 — 2026-12-16

**A card read draws an Artifact as an Artifact** (CLAUD-7). `resolveForeignRoots`, the read behind cards, `[` and
search rows, chose every `30852`'s reading by its kind alone, so an Artifact read as a signal: noun "signal", opened by
the signal's app (Peek), and a type nobody claims was drawn as a signal too. It now reads each `30852`'s type from the
first record the list read already returns, as `projectListedFiles` does: an Artifact gets its built-in reading,
noun "artifact", `namedType`, and opens in the document app; a type nobody claims is not drawn. No read is added for
an Artifact or a signal; a file of an outside type costs one cached claim read per type and author, and a claim that
cannot be read leaves only that type's files undrawn.

**Manifest:** nothing a manifest declares changes; how a `30852` is read on a card now follows SPEC §6.1, as the full
read already did.

## 0.145.0 — 2026-12-16

**An Artifact is read built in, like a signal, and opens in the document app** (SPEC §6.1; Miky, 16 Dec, on the
brief "Who opens an Artifact"). `osnova.artifact` is a shared type no app claims: every app reads it with a built-in
projection (title, summary, its page as `body`; noun `artifact`), and it opens in the app that declares the
`document` aspect (Leaf), the reader of last resort. A listing claiming `osnova.artifact` changes nothing.
`ARTIFACT_TYPE` and `ARTIFACT_MANIFEST_ADDRESS` are exported.

**Manifest: an outside company's type is claimed by its name** (SPEC §6.1, "An app claims a named type by its
name"; record an-app-names-the-types-it-opens-in-its-own-listing). A `kind:31990` with `["k", "<type>"]` and a
projection under `"<type>"` opens the `30852` files of that type: `resolveManifest(pointer, query, cache, type)`
answers it (a recommendation for the type first, then the newest claim), its projection also under `"30852"`, its
records the protocol's own change rule (a claim never redefines how a type folds), and `namedType` set. A `k` that is
a kind number is no type. Manifests already published mean what they meant: a claim of `"30852"` by number is still
not read, and a signal still reads as built in.

- `resolveForeignObject`, `resolveForeignEvent`, `resolveForeignObjects` and `projectListedFiles` draw an Artifact,
  and a `30852` of a claimed type with its claimant (its name, noun, `openUrl`); one of a type nobody claims stays
  `null`, as before. Only such a file pays a second read, by its address.
- `resolveFolderContents` lists an Artifact and a `30852` whose type an app claims; a signal stays out unless
  `kinds` names `30852`, as before.
- A named type's first values are its title and summary (`set` tags), a signal's its title, word and sources.
- `ForeignObject.namedType`: a `30852`'s `k`, for a list, a row or an icon.
- `searchFileReferences`' `byFields.types`: the named types a search of `30852` asks for, in its own `#k` filter
  (SPEC §6.13); default signals only. An Artifact found this way is offered as a `document`, its caption "Artifact".

## 0.144.0 — 2026-12-11

**Manifest: nothing changes in what a manifest may declare or how it is read.**
`listingsOfFile(query, file, kinds)` is "where is this signal used" (SPEC §6.14,
HIGH-8): `topicsOfFile`'s read and fold, keeping the lists of the given kinds (a
project `30850`, an issue `30851`). `topicsOfFile` is now that read with topics
only. Both read the lists' roots as the list read (§6.13), so a deleted topic,
project or issue lists nothing (§6.5, §6.14); before, a topic deleted by a
`deleted` change still showed the files it had listed.

## 0.143.0 — 2026-12-10

**Manifest: nothing changes in what a manifest may declare or how it is read.**
A team a person's agent archived stays archived (85a28cac, SPEC §3.2 `archived`,
§3.3; record the-relay-reads-whose-agent-a-key-is-from-its-current-profile). A
team's archive or restore now counts from a person's own agent whose person is
one of the team's listed owners or admins and is on the relay-signed roster, the
agent's owner read from its newest profile (§6.5). An agent's own owner or admin
row counts for nothing, and a team whose only owner rows are agents has no owner,
so the workspace's owners and admins look after it (their agents do not).
`listFolders` and `resolveFolderContents` read the profiles of a team's archive
authors and listed owners and admins in one more request, only when the team, or
a team it lists, has an archive change.

## 0.142.0 — 2026-12-10

**Manifest: nothing changes in what a manifest may declare or how it is read.**
Undo after Add (HIGH-6, SPEC §6.16; Miky 2026-12-10): `buildUndoAdd` builds the
change that takes the file off again and names the add `undoes` (the history
keeps both; record a-file-keeps-every-change-for-good). `suggestionState` reads a
suggestion that only lists a file as waiting again once its accepting change is
undone so by its signer, and `listHeads` gives the list's current entries with
such a pair left out, for the suggestion's `based`.

## 0.141.0 — 2026-12-10

**Manifest: nothing changes in what a manifest may declare or how it is read.**
A project offered signals (HIGH-6, SPEC §6.14, §6.16, §6.1):

- `listAnswer(d)` builds the answer that a file list another, and
  `buildSuggestion` adds its `o`; `suggestionOf` refuses a `lists:` answer
  without it. `listedBy(suggestion)` names the file it would list.
- *Replaced* is per field: a newer suggestion by the same signer about the same
  file replaces an older one only when they share a field (or both convert),
  so a project offered two signals keeps both. To-do suggestions are unchanged:
  theirs all rest on `status` and `form`.
- An undone no: `buildUndoDecline` is the `kind:5` of one's own `9101`, and a
  no deleted by its signer no longer declines.
- `signalFades` and `SIGNAL_FADE_MS`: a signal no person marked or touched in
  30 days fades for agents; a person's add on a file the reader can read keeps
  it.

## 0.140.0 — 2026-12-10

**Manifest: what a manifest may declare is unchanged; the built-in reading of
`osnova.highlight` is now named `Signal`, its noun is `signal`, and its
`comment` and `set-highlight-status` descriptions say signal.** What every app
called a highlight is called a signal (record
what-every-app-called-a-highlight-is-called-a-signal). A row, a `[` or ⌘K
caption and a Desk line for one with no word, or a word the reader does not
know, now read "Signal" where they read "Highlight". Its words ("decision",
"to-do") are unchanged. Nothing on the wire changes: the type stays
`osnova.highlight`, the built-in's address stays `spec:6.1/osnova.highlight`,
the action ids stay, and the reference type `[` gives it stays `highlight`.

## 0.139.0 — 2026-12-10

**Manifest: nothing changes.** `[` and ⌘K offer a highlight (kind 30852 —
a Decision, a To-do, a passage marked in a page) as a file of type
`highlight`, its row captioned with its word ("Decision", "To-do"), when the
app's `byFields` names kind 30852: only the relay's search of current fields
finds one, since that kind holds every named type and the relay indexes only
highlights. The title search never asks for kind 30852 (HIGH-4, Miky
2026-12-10). Needs `@estiva-app/conversation` 0.61.0 for the new type.

## 0.138.0 — 2026-12-09

**Manifest: how a declaration is read changes back for one slot.** A highlight
marked from a file shows its "Decided by" again, and is offered the decider
action again; it still resolves with no `status` and no `about`, and is still
offered no status action. Who decided is a fact about the words marked, which
every app reads (record
every-app-reads-an-items-category-severity-blocker-decider-and-wait-and-each-company-names-their-values),
and the two-sides record takes away only the status. 0.137.0 hid it without
that call being made (HIGH-4 /land).

## 0.137.0 — 2026-12-09

**Manifest: how a declaration is read changes for one case.** A highlight
marked from a file (its `sources` field holds a passage) resolves with no
`status`, no `about` and no "Decided by" slot, whatever changes say, and is offered no status
or decider action: it is never shown as Proposed and never offers Accept (SPEC §6.1;
record a-highlight-is-made-on-one-side-and-used-on-the-other; HIGH-4). A
Journal entry, which has no sources, reads as before. `sources` is now read as
a highlight's first value beside its title and word.

## 0.136.0 — 2026-12-08

**Manifest: no change.** Nothing a manifest may declare, or how one is read,
moved.

- **A member of a private team reads both its lists** (PRI-6).
  `resolveFolderContents` draws the team's own list and then its front's for a
  member, each file once; someone outside still reads only the front's. SPEC
  §3.1 "list".
- **A private team names its front.** `FolderSummary.front` (from
  `listFolders`, `listFolderRecords` and `resolveFolderContents`) is the open
  group the relay paired with it: an app starting something the whole company
  reads writes it there, and a file whose `scopedTo` is the front is one
  everyone reads.

## 0.135.0 — 2026-12-08

**Manifest: no change.** Nothing a manifest may declare, or how one is read,
moved.

- **A milestone removed and put back is in its old place again** (ISSU-9).
  A milestone never moved has no place and sorts by when it was listed, so
  `planRestoreMilestone` put it back last. `planRemoveMilestone` now writes
  its place, and the places of the unplaced milestones above it, in the same
  change as the removal (the same `milestone-order:<id>` fields a move
  writes); a restore writes that place again. Removing an unplaced milestone
  is now one change of several fields (`set` tags) instead of one field.
  Older readers read the same plan.

## 0.134.0 — 2026-12-07

**Manifest: no change.** Nothing a manifest may declare, or how one is read,
moved.

- **A To-do's suggestion can name a milestone** (ISSU-6; TYPES.md, "A
  suggestion may name a milestone"). `TodoPlace`'s `issue` takes an optional
  `milestone` id; `todoAnswer` writes it as a `set` of `milestone` beside the
  convert, based on the To-do's `milestoneHead`, and `todoPlaceOf` reads it
  back. An answer is known only as a whole (SPEC §6.16): any other `set`
  beside a convert, or a milestone with a new project, reads as unknown. Older
  readers already showed such a suggestion with no accept.
- **`SuggestionContext.parentLacks(address, field, value)`**: a suggestion
  whose convert's parent does not offer a value it sets reads `lapsed` while
  that holds, with `because: 'parent-lacks'` when that is the only reason, and
  waits again once the parent offers it (a milestone restored).

## 0.133.0 — 2026-12-07

**Manifest: a declaration reads differently in a private team.** A creation
whose action says `placement: "buzz-channel"` is placed with `h` when the
team is private (`folderPrivate: true` in `buildActionEvents`): a
`buzz-channel` record is stored for the whole workspace, and the relay refuses
one naming a private team (SPEC §7.3, `other-room`). Everywhere else it means
what it meant. (PRI-2, a private team is two rooms.)

- `listFolders` and `listFolderRecords` never return a private team's front
  (a `39000` carrying `front-of`) as a team. Its listing makes the team it
  names one for a reader who cannot read the team's own listing, so somebody
  outside still finds the private team, with its name and lock (SPEC §3).
- `filePathOf` and `fileUrlOf` take `{ inside: true }`, and `blockUrlOf` an
  `inside` on its target, for a file whose `h` is a private team, and then
  write no slug, whatever title is passed: a link is pasted where people
  outside the team read it (SPEC §7.7).
- `resolveFolderContents` reads one team the same way: a front's id opens the
  team it names, and a reader outside gets the front's listing as the team's.
  A `front-of` is honoured only when the named team's `39000` points back with
  `front`.

## 0.132.0 — 2026-12-07

**Manifest: no change.** A project's plan, read the same way in every app
(ISSU-3, Ship's Issues tab by milestone).

- `planOf(milestones, issues, read)` groups a project's issues into its plan:
  each milestone in order, open issues first in the order they were put in
  and closed ones after, then the issues in none under No milestone, last and
  only when it holds any. The first milestone with open work is `building`;
  one whose issues are all closed is `finished`. Undefined for a project with
  no milestones, whose issues list flat.
- `milestonesOfObject(object)` reads a project's milestones from
  `projectEvents`' answer (with `fields` and `changes`), as `milestonesOf`
  reads them from a file read, for an app that folds its workspace in one
  pass.

## 0.131.0 — 2026-12-07

**Manifest: no change.** A project's milestones and an issue's milestone
(TYPES.md `osnova.project`, `osnova.issue`; record
a-milestone-is-a-property-of-its-project-and-an-issue-names-the-one-it-is-in).
A milestone is not a file: each is a few fields of its project,
`milestones:<id>` (`true` on the list, `false` removed), `milestone-name:<id>`,
`milestone-note:<id>` and `milestone-order:<id>`, so two people changing
different milestones at once both keep their change. An issue names one by id
in `milestone`.

- `milestonesOf(project)` lists them in SPEC §6.14's order and numbers them:
  placed by key, then the rest oldest listed first, equal times by the lower
  id; a place older than the newest listing is ignored.
- `issueMilestone(issue, milestones)` counts an issue's milestone only while
  its current project lists it, so a removed milestone, or one left on an
  issue another app moved, reads as none.
- `planAddMilestone`, `planRenameMilestone`, `planMilestoneNote`,
  `planMoveMilestone`, `planRemoveMilestone`, `planRestoreMilestone` and
  `planIssueMilestone` each plan one signed change; an add sets its listing,
  name, note and place in one, and a restore puts its place back with it.
  `writeMilestoneChange` sends one and plans it again after a `conflict:`.
  `clearMilestoneOnMove(issue)` is the field a move into another project adds.
- `placesForMove`, the §6.14 place planner `planMoveInTopic` uses, is exported
  for any list kept in that order.

Checked on production 7 Dec, as QA-1 and QA-2 on the QA team: the relay took
each change, the list read returns them, and Ship and Peek draw the project and
issue as before.

## 0.130.3 — 2026-12-06

**Manifest: no change.** A converted file read without its text asks no text
for any form (SPD-15). `resolveForeignObjects` with `withoutText` reads a file
that changed type again as its current form through `resolveForeignObject`,
whose open read always asked for the text. The copy on the device never
answers a read asking for text, so such a row waited for the relay: on Miky's
Peek Desk a comment under a To-do reached the Screener 13 s into every reopen,
the other rows by 1.6 s. The single form now honours `withoutText` as the
pooled one does: it asks no text and reads the text as unread
(`prevs.description` `''`).

## 0.130.2 — 2026-12-05

**Manifest: no change.** A load query leaves no refusal unhandled
(c8260d1f, Sentry LEAF-H). When a batched read failed, a smaller read of what
a larger one held, and a read joined to one in flight whose own request was
refused first, each rejected with nobody listening: up to 24 unhandled
rejections per Leaf Home open on production with the network dropping for a
second. Each caller still hears the failure from its own request.

## 0.130.1 — 2026-12-05

**Manifest: no change.** A To-do (a highlight whose `word` is `todo`) is named
by its word, as the other words are: its noun is `to-do`, so a row reads
"To-do: …" where it read "Highlight: …" (SCO-4). Its statuses already read
through the type's vocabulary: a kept one is Open, a kept one done is
Resolved (TYPES `osnova.highlight`). No answers are offered on a To-do here:
answering one is the app's own (Ship's Scope to decide).

## 0.130.0 — 2026-12-04

**Manifest: no change.** A suggested change (SPEC §6.16): `buildSuggestion`
builds the `kind:1853` one side writes about a file, with the answer it
proposes and the reason; `suggestionOf` reads one back; `answering` adds the
`accepts` or `declines` marker to a person's own change; `buildDecline` is the
`kind:9101` that turns one down when the file does not change;
`buildWithdrawal` is the `kind:9101` by which its own signer takes one back (a
suggestion is never deleted); `suggestionState` and `suggestionsFor` say what
each reads as (accepted, declined, lapsed, waiting; withdrawn and replaced
ones are left out). An accept counts only on a change that makes the
suggested change, and an answer only from a signer the caller's `mayAnswer`
lets answer: who may accept or say no is each company's rule. `todoAnswer` and
`todoPlaceOf` are the answers a To-do's suggestion may propose (TYPES.md);
each rests on both the To-do's status and its form, so a different answer
lapses it with no marker. `suggestionRefusal` puts the relay's refusal in
words a person reads. Nothing here signs or reads the relay. No app writes a
suggestion until the relay takes the kind.

## 0.129.0 — 2026-12-02

**Manifest: no change.** `projectEvents`, the bulk read, now sets `forms` on a
converted file as `openFile` does: every form's address, its current one
first (§6.15, ATO-4). Before, a converted file projected in bulk carried no
`forms`, so a reader keeping its conversation by `forms ?? address` dropped
what was said on the To-do it had been. A form of a kind no manifest projects
(a To-do beside the issue it became) is grouped with the file and is still no
object. As in the open read, a first record counts as a form only once a
`form` change names it or leaves it (§6.15): a To-do written with an issue's id
and never converted is no form of it. A remembered object is built again when
its forms change.

## 0.128.0 — 2026-12-02

**Manifest: no change.** A `ForeignObject` resolved as a converted file carries
`forms`: every form's address, its current one (`address`) first (§6.15,
ATO-4). An app that keeps a comment by its file's address (Peek's conversation,
Leaf's comments) passes them to `@estiva-app/conversation`'s `isCommentOn` /
`isAbout`, which take a list since 0.53.0, and so keeps what was said on the
To-do an issue was converted from. Absent for a file that never converted.

## 0.127.0 — 2026-12-02

**Manifest: no change to what a manifest may declare or how it is read. A link
to a converted file opens what it is now, with every form's conversation**
(ATO-4; SPEC §6.15 "Reading a converted file"). Needs
`@estiva-app/conversation` 0.53.0, whose rules take a file's forms.

- `resolveForeignObject` and `resolveForeignObjects` open a file by the
  address of any form it has had as its current form: the To-do's `/o/` link
  draws the issue it became, and turned back, the issue's link draws the
  To-do. Its comments are read on every form (`#a` on each) and its changes
  folded across them, so a comment made on the To-do is under the issue and
  the convert's own title and status show. A file that never converted reads
  as before, in the same one read; a converted one is read a second time, as
  its current form.
- The open read asks for a file's id across the kinds a form can be (`#d`
  alone, as `openFile` does), not one kind and author, so its answer says
  whether the file converted. A project's is unchanged.
- Not yet: link paths whose word no manifest declares (`linkReader`),
  `addressesOfIds`, topic lists (`resolveIds`), Folder contents and
  `conversationsOf` still drop an id held by two forms, and a mention of one
  form (`mentionedInOf`, an object's mention rows) is not yet a mention of the
  others. A To-do's only link is
  `/o/<naddr>`, which these do not read.

## 0.126.0 — 2026-12-02

**Manifest: no change to what a manifest may declare or how it is read. A file
that converted reads as one file, its current form** (ATO-3; SPEC §6.15; record
a-file-converts-in-place-keeps-every-form-it-has-had-and-can-be-turned-back).

- `filesOf`, `listFiles`, `historyOf` and `projectEvents` group a file by its
  id and team, not its address: every form it has had is one file, drawn as the
  form its newest `form` change names (its first form when none does), and a
  change written on any of its forms counts toward it. The convert itself, which
  is written on the form it leaves, sets the new form's title and status.
- A file whose current form is not in the answer is not drawn: asked for a
  To-do by `#d` and kind `30852`, a file that is an issue now answers nothing.
- `FileFields.forms` lists the forms the answer held, first form first.
  `FileChange.form` is the form a line was written on; `address` is the file as
  it is now. A convert is the line whose `field` is `form`.
- `openFile` takes any form's address, reads `#d` across the kinds a form can
  be (a project's alone for a project), and opens the file as it is now.
- `readHistory(query, file)`: a file's whole history by its id, from any of
  its addresses: `#d` for its forms, `#O` for its changes, and `#a` on each
  form for a change written before changes carried `O`. A file with one form
  costs the one read it did.
- `formsIn`, `FORM_FIELD` and `Forms` are exported for a reader with its own fold.
- A file that never converted reads exactly as before.
- Not yet: conversations, link resolvers, topic lists and Folder contents still
  name a file by its address (ATO-4).

## 0.125.0 — 2026-11-30

**Manifest: no change to what a manifest may declare or how it is read. The
built-in highlight reading declares two more actions** (THE-26; record
a-journal-entrys-decider-becomes-a-member-of-it-as-an-assignee-does).

- A highlight resolves with **Status** (`set-highlight-status`, a `select` of
  Proposed, Accepted and Rejected) on a Decision or an Update, and **Decided
  by** (`set-decider`, a `pubkey`) on a Decision. A consumer that draws an
  issue's Assign draws these the same way, so the person a decision names can
  turn it down or say who really decided wherever it opens.
- A highlight at a status no answer offers (Superseded) lists only that status:
  moving it back also clears what replaced it, which Ship's Undo writes.
- Each status in `highlightStatuses` carries its TYPES.md stage, so a change
  built from the action says it (`["stage", "status", "dropped"]` for Rejected).
- Building either needs `type: 'osnova.highlight'`, as any change on a `30852`
  does; `set-decider` adds the decider's `p`, which makes them a member.

## 0.124.0 — 2026-11-30

**Manifest: no change to what a manifest declares or how it is read. An app's
`/o/<naddr>` link names its file** (THEJ-1; SPEC §7.7 rule 3).

- `linkReader` reads `https://<a declared app host>/o/<naddr>` as the file the
  `naddr` encodes, and `?thread=<id>` on it as that comment. It is the link
  every app writes for a file whose type has no word, such as every highlight.
  So a Journal entry's link pasted in a message draws as the entry and earns
  its `a` tag. Before, it stayed a plain link. A named file's link is read with
  no relay read.
- A base type's link (an issue, a project, a page, a document), which also
  earns the bare-id `o` tag, names its file only when the naddr's author is the
  one author holding that id, the same check a word's link gets. Otherwise
  the `a` and the `o` would name different files.
- An `naddr` that is not a file (a team, a channel) names nothing, with or
  without a `?thread=`. A host no app declares is not read, as before.

## 0.123.0 — 2026-11-30

**Manifest: a manifest claiming `kind:30852` is no longer read for a highlight,
and the `highlight` aspect is new.** Every app shows a highlight, as it shows a
conversation (THEJ-1; SPEC §6.1, §7.8; record
[every-app-shows-a-highlight-as-it-shows-a-conversation](https://github.com/estiva-app/estiva-docs/blob/main/decisions/every-app-shows-a-highlight-as-it-shows-a-conversation.md)).

- `resolveForeignObject(s)` draw a `30852` whose `k` is `osnova.highlight`
  with a built-in reading, from TYPES.md's fields: title, status (TYPES.md's
  defaults), details, and `word` and `about` as slots. Its noun is its
  word (`decision`, `update`…), and a word the reader does not know reads as
  `highlight`. Its meta says "Decided by" only of a decision, and "Written by"
  always. Any other named type still resolves to `null`, by address, in a batch
  and by event id (`resolveForeignEvent`).
- `ForeignObject.about` is the address of the file a highlight is about, when
  the reader can read that file (one more read per resolve, for all of them).
- A first record's title and word seed a highlight's fields until a change sets
  them (SPEC §6.1, TYPES.md); no other first value is read, so a first record
  cannot name a decider, status or about.
- Meta values drawn as a person are only ever 64-hex keys.
- It opens in the newest app declaring the `highlight` aspect, else in the one
  declaring `conversation`, as a bare file does. `ASPECTS` gains `highlight`.
- `resolveFolderContents` lists no highlight, even one a team's list names.
- New exports: `KIND_NAMED_FILE`, `HIGHLIGHT_TYPE`, `HIGHLIGHT_MANIFEST_ADDRESS`.

## 0.122.0 — 2026-11-29

**Manifest: no change to what a manifest declares or how it is read. A
highlight's fields go in one change, and its stages are read** (THE-29).

- `writeChanges` sends several fields of a named-type file (`kind:30852`) as
  one change, as for the four base types: the file says its type by the `K`
  its one-field changes carry. A change with no `K` on a named file is still
  refused. Probed on production on 29 Nov: the relay took a highlight's
  `about`, `decider` and `status` whole, and refused the whole change when one
  field's `prev` was stale.
- `Stage` is the eight of SPEC §7.4: `proposed`, `accepted`, `superseded` and
  `outdated` join `open`, `started`, `done` and `dropped`, so a highlight's
  `["stage", "status", "accepted"]` is read rather than dropped. Progress and
  counts over a project's issues are unchanged: they still count only `done`
  and leave out `dropped`.

## 0.121.0 — 2026-11-27

**Manifest: no change to what a manifest declares or how it is read. Links: a
ref is SPEC §7.2's `<slug>-<d>` and nothing looser** (LIN-8).
`identifierFromRef` reads the trailing uuid only when it is the whole ref or
follows the slug's `-`. Before, any trailing uuid counted, so Peek's old long
link `/topic/<kind>:<pubkey>:<d>` still named its file through the short-link
reader; no app reads that link any more, and it now names nothing. A link any
app writes (`filePathOf`, `objectRef`) reads back exactly as before.

## 0.120.0 — 2026-11-25

**Manifest: no change to what a manifest declares or how it is read. Wire: a
Folder with no state finds its projects by SPEC §6.13's rule, under a query
that catches lists up** (THE-11). Projects are stored workspace-wide and placed
by `buzz-channel`, which is not a tag a Nostr filter asks for: a socket `REQ`
ignores it (production answered 500 unrelated files, 575 KB, per Folder, on
Miky's reopen of 25 Nov) and a catch-up refuses it. Such a Folder's projects
are now the workspace project list read's (`{"fields": "newest", "kinds":
[30850]}`) whose `buzz-channel` names it.

- **`QueryFn` may carry `catchesUpLists: true`**, and
  `catchingUpLists(query)` marks one (keeping its `times`). Mark only a query
  that catches a list read up from a copy (`@estiva-app/platform` ≥ 0.14.0
  over a socket that speaks NIP-77): the list read is about 430 KB once (139
  projects, QA-1, 25 Nov) and about 40 bytes after.
- **`createLoadQuery` keeps the mark and holds that list read for the load**,
  so every Folder of one load asks it once.
- **A query without the mark asks `#buzz-channel` on `/query` as before**, a
  few KB a Folder, rather than the whole list on every open, until its app
  keeps a copy.
- **`resolveDeletedFiles` reads projects' first records** (`{"kinds":
  [30850]}`) under a marked query, not the list read, which leaves a deleted
  file out.
- **The list read is one relay page on a cold open** (1,000 first records;
  139 projects today); a catch-up compares the whole set, so past 1,000
  projects a team's listing is complete from the first reopen on.

## 0.119.0 — 2026-11-25

**Manifest: no change to what a manifest declares or how it is read. Wire: a
file the list read leaves out (deleted, or not this reader's) is no longer read
by every change it ever had** (`kind:1851` by `#a`, up to 500). It is read as
SPEC §6.5 finds a deleted file: the times read (`"fields": "times"`) by `#d`,
then its first record and each field's current change by `ids`. One the times
read does not answer is not the reader's, and nothing more is read for it.
This was the last old-way read in the shared code: a parent's archive walk
(`archivedWith`, `markTopicsArchivedWith`), `resolveParents`, and opening a
deleted file (`resolveForeignObject(s)`, `resolveDeletedFiles`).

- **`QueryFn` may carry `times`**, the times read as the same reader, and
  `withTimes(query, times)` makes one. An app attaches it where it builds its
  query. `createLoadQuery` keeps it; `readYourTopics` uses its own `times`
  when the query has none.
- **A query without `times` reads such a file as one it cannot read**: a
  deleted parent ends the archive walk, and a deleted file opens as
  unreachable rather than "deleted by …". Attach `times` to keep both.
- Measured as Miky on Weekly Plans in Leaf (25 Nov): two deleted QA files
  above a page cost an 8 KB every-change read; the deleted project alone is
  5.7 KB that way and 3.3 KB by its current changes.

## 0.118.1 — 2026-11-24

**Manifest: no change to what a manifest declares or how it is read. Wire:
a kind no manifest in the cached sweep claims is asked for by `#k` again, as
before 0.118.0.** An app published while a cache holds the sweep (an hour in
Peek) is found the first time one of its files is resolved, not when the sweep
is next read (THE-4 review).

## 0.118.0 — 2026-11-24

**Manifest: no change to what a manifest declares or how it is read. Wire:
with a `ProjectionCache`, every manifest (`kind:31990`) and every
recommendation (`kind:31989`) is asked once per cache, in one sweep each, and
the rest is answered from them.** (THE-4.)

- A Desk reopen as Miky asked the full manifest sweep five times (the bare
  file's opener under two keys, the creators, every Folder read by
  containment, Peek's URL shapes) and each app's `#k` claim once per author
  whose files were on screen: about 20 questions for four manifests.
- `resolveManifest`, `seedManifests`, the opener, the creators,
  `resolveFolderProject` and a Folder read by containment take the claim and
  the recommendation from the cached sweeps while each came back short of its
  limit (100 each). A sweep at its limit is not taken for all of them: the
  question by kind or author is asked, as before.
- A sweep that answers nothing is neither remembered nor believed whole: an
  empty recommendation sweep would otherwise hand every kind to the newest
  claim for the cache's life.
- New: `readAllManifests(query, cache?)`, the sweep itself, for a consumer
  that reads every manifest (Peek's link shapes).
- Without a cache, every reader asks as before. `resolveFolderProject` and a
  Folder read by containment now sweep up to 100 manifests, where they asked
  for 20 and 50.

## 0.117.0 — 2026-11-24

**Manifest: a Delete declared as a `deleted` field change is a plain change
(`true` deletes, empty restores); a `kind:5` Delete on a file of a base type is
built as that change. Wire: every file of a base type is read the one way — the
list read for lists, the open read to open, the times read for activity — and
named by its id.** (ALL-8; SPEC §6.4, §6.13.) Needs `@estiva-app/protocol`
0.69.0 and `@estiva-app/conversation` 0.47.0.

- Removed the old-way options: `listRead`, `openRead` and `parentsListRead`
  on `resolveForeignObject(s)`, `resolveForeignRoots`, `resolveParents`,
  `resolveFolderContents`, `resolveDeletedFiles`, `listFolders`, `readTopics`,
  `readYourTopics` and `topicList`; `inOrder` on `writeChanges`, the folder
  commands, `linkReader().tagsFor` and `linkTagsOf`; `isSwitchRefusal`,
  `prevsAfterSwitch` (open the file and use `prevOf`) and `writeChange`'s
  `base`.
- An older listing's `kind:5` Delete is built as the `deleted` change on every
  file kind, a named file's (`30852`) included: pass its `prev`, and for a
  named file its `type`, or the build refuses.
- `readTopicActivity` and `readYourTopics` take `times` always: activity comes
  from the times read.
- A file the list read leaves out (deleted, or not this reader's) is still read
  by its changes where a caller needs to say it was deleted or where it sat.
- A file's links, listings, folder commands and parts name it by its id beside
  its address.
- Fixed: the children of a file whose app declares no change records were
  dropped when its list was read.

## 0.116.0 — 2026-11-24

**Manifest: nothing new declared; `urls` and `k` are now also read to write a
file's link. Wire: none — no reads of its own.** (LIN-2.) Needs
`@estiva-app/protocol` 0.68.0.

- `fileLinkWordsOf(manifests)`, `filePathOf(address, words, title?)` and
  `fileUrlOf(address, words, origin, title?)` write a file's link the same way
  for every app: `/<word>/<slug>-<d>`; `/o/<naddr>` when the kind has no word
  (always for a `30852`); `null` for a kind that is not a file's or a `d` that
  is not a random (version 4) lowercase uuid, which no file can have.
- The word is the kind's owner's (SPEC §7.7 rule 1), the owner being the one
  SPEC picks for the kind's noun: the newest manifest whose `k` claims the kind
  and projects it (§6.11), and for a topic (`30840`) the newest manifest
  declaring the `conversation` aspect with an `naddr` `web` template (§7.8).
  The author's `kind:31989` is not read for it. Another manifest's word for the
  kind is ignored; a word that would not read back through `matchObjectUrl` as
  the same file and kind on every declared host (another manifest declares it
  for a different kind) gives `/o/<naddr>` instead.
- Every link it writes reads back as the same file: tried on 2,000 made-up ids,
  titles, hosts and stranger manifests a rule (`test/link.property.test.mjs`),
  the property tests Peek ran on its own copy.

## 0.115.0 — 2026-11-24

**Manifest: nothing new declared or read. Wire: reads only — a topic's own changes are no longer read whole to order topics (18d151fb).**

- `readTopicActivity` with `times` learns each topic's own changes from the
  times read (SPEC §6.13), as it already did a listed file's: every current
  change but a `lists:` one is judged by its field names. A `lists:` change
  counts only when it puts a file on, so those alone are read by id; a removal
  newer than what already counts is followed to the change it names as `prev`,
  back to the entry that put the file on (a removal written before the topic
  was kept in order, with no `prev`, reads the topic's changes before it a
  page at a time). Topics come in the same order. Without `times`, nothing
  changes.
- `topicList` and `readTopics` with the list read ask again about a skipped
  list entry (a newest change with the wrong `o`) only up to that change
  (`until`): the list read already answered what is newer.

## 0.114.0 — 2026-11-23

**Manifest: nothing new declared or read. Wire: a read only — a card's children are read by the list read where their kind is opened (ALL-10).**

- `resolveForeignObject` and `resolveForeignObjects` with `openRead` naming
  the children's kind read each child (a page's sub-pages, a project's issues,
  a topic's files under a bare file) as its first record and each field's
  current change (SPEC §6.13), never every change it ever had. A child that
  read leaves out — deleted, or not the reader's — is not drawn, as a list
  hides a deleted file (§6.5). Without `openRead` for that kind, nothing
  changes. On production, as Miky, a cold Peek open asked for every change of
  each sub-page and of 85 topics' and pages' children this way: 24 MB.

## 0.113.0 — 2026-11-23

**Manifest: nothing new declared or read. Wire: a read only — `readTopics` can read the topics themselves by the list read (ALL-6).**

- `readTopics(query, me, { topicsListRead: true })` reads each topic as its
  first record and each field's current change (SPEC §6.13), where topics are
  kept in order, instead of every change each topic ever had. A topic's text
  is not read; the Topics page and Add to topic draw none. Without the option,
  nothing changes. On production, a cold Ship open as QA-1 asked for every
  change of each of 84 topics this way.

## 0.112.0 — 2026-11-23

**Manifest: nothing new declared or read. Wire: nothing. The bulk read is close to twice as fast, and can hand back the changes it counted (0dcf212c, for MOV-3).**

- `projectEvents` gives the same objects from the same events in a little
  over half the time, measured on a workspace of 1,350 files and 11,657
  changes read for the first time. It walks each event's tags once (it walked a change
  four or five times: for its target, its Folder, its `O`, its fields, its
  time), reads a file's archive from the same pass as its fields, and works
  out what a manifest says of a kind once per read, not once per file.
- New options, all off unless asked for:
  - `bare` leaves out `naddr`, `openUrl` and `actions` (`[]`), for a reader
    that lists its own app's files and acts on them itself.
  - `fields` gives each object `fields` (each field's current change: value,
    id, who, when, format, stage) and `record` (its first record as signed).
  - `remember` hands back the same frozen object for a file whose record,
    changes and manifest are the very ones read last time, so a live update
    folds one file and not the workspace.
  - `changes` gives each object `changes`: one `ObjectChange` per field a
    counted change set (the event, field, value, its time in ms by §6.3, its
    format, its stage, the Folder it was signed in, the file its `O` names), in
    the order the events were handed in. Left out, as the fold leaves them
    out: a change signed in another Folder than the file's, one whose `O`
    names another file, a partial one, and a summary or a delete on a file
    that names no Folder. An app that lists what happened to its files reads
    them here and does not walk every change a second time.
- Nothing a caller reads changed. An object's keys may come in another order
  than before; a test that compares one as JSON text, not by its fields, sees it.

## 0.111.0 — 2026-11-21

**Manifest: nothing new declared or read. Wire: nothing. A file's history, and what each field's value means, from the shared read (MOV-2).**

- `historyOf(events)` gives every change to the files the events hold, oldest
  first (SPEC §6.3), one `FileChange` per field a change sets: the file, the
  change's id, who made it, when, the field, its value as stored, its format,
  its stage and its note. The same answer in any order of delivery and when a
  change arrives twice. It lists what `filesOf` counts and nothing else: not a
  change signed in another team than the file's, one whose `O` names another
  file, a summary or a delete on a file that names no team, or a change to a
  file whose record is not among the events (Miky, 21 Nov, on the issue). It
  reads nothing: a caller that wants all of a file's history asks for all of
  its changes, which opening a file still never does.
- `CurrentField` (from `filesOf`, `listFiles`, `openFile`) gains `stage`: what
  the value means when the change that set it says.
- A slot read through a vocabulary gains `stored`, the value as stored
  (`in_progress`) beside its label (`value`, "In Progress"). It is a new key
  on those slots: an app that copies a slot and replaces only `value` (an
  optimistic status change) must set `stored` too, and a whole-slot comparison
  in a test sees it.

## 0.110.0 — 2026-11-20

**Manifest: nothing new declared or read. Wire: every change this package builds for a file now says the file's type, `["K", <type>]` after its `O` (SPEC §6.2), so an app can ask for a person's changes to some types with `#K`.**

- `buildActionEvent`/`buildActionEvents` (and so `writeChange`), a topic's
  list entries (`planListInTopic`, `planRemoveFromTopic`) and its arrangement
  (`planMoveInTopic`, `planLookInTopic`, `planPutBackInTopic`) write the tag;
  `combineChanges` carries it from the one-field changes into the several-field
  form, after `O`, and refuses changes that say different types.
- A change to a named-type file (`kind:30852`) takes its type in the new
  `ActionEventArgs.type`, and is refused as a string without it: the relay
  refuses a change that says the wrong type.
- `planArchiveFolder`'s change is on a team's own address and says no type.
- Needs `@estiva-app/protocol` 0.66.0.

## 0.109.0 — 2026-11-20

**Manifest: an older listing's `kind:5` Delete on a file the relay keeps in order is read as SPEC §7.3 says: it writes the file's `deleted` change. Wire: a topic's list entries can name the change they follow.**

- `planListInTopic`, `planRemoveFromTopic` (`ListEntryArgs`) and `planPutBackInTopic` (`listsPrev`) take the change an entry follows and write it as `prev` after `ts`, where `order:` and `look:` carry theirs. Where the relay keeps topics in order (`fileFieldsOf(reads, TOPIC_TYPE, …)`) an app passes it and sends through `writeChange`, which follows a stale one again; elsewhere it leaves it out and the entry is written as before. Two people adding different files never clash: each file is its own field (§6.14). A listed file's arrangement carries its entry's id as `prev.lists`; for a file not on the list, `prevsAfterSwitch(query, topic, [listsField(file)])` answers it, or the topic's first record (ALL-3).
- `buildActionEvent(s)`: a Delete declared as `kind:5` on a file whose type is in `inOrder` (the built-in topic manifest's Delete; Leaf's) is built as that file's `deleted` change, `true`, after the `prev` passed, and takes the file off no team's list, so a restore (`setDeleted`) brings back exactly what was there (record every-file-type-is-kept-in-order-and-a-delete-only-marks-the-file). Without a `prev` it is refused before anything is sent. Where the type is not kept in order it is the NIP-09 request and the team commands, as before. A Delete declared as the `deleted` field (Ship's) is unchanged.

## 0.108.1 — 2026-11-20

**Manifest: nothing new. Wire: nothing new written; the shared read keeps an archive on a file whose id has a colon in it, and the list read folds a record that names no team as SPEC §6.2 says.**

- `filesOf` dropped every change to a first record that names no team, so such a file (a bare record published before its `h` was required) listed its first title in Leaf and the agent while Ship and `projectEvents` showed it renamed. It now folds them as §6.2 says and `projectEvents` does, except a summary (§6.12) and a delete (§6.5), which need a team. Found when protocol 0.62.1's history maker began making such records.
- `projectEvents` (and every read through `archiveOf`) cut a file's address at the colon in its id, so an `archived` change naming the file in `O` (SPEC §6.2) was taken for a change about another file and dropped: the file read as live in Peek, Leaf and the agent while Ship and the list read showed it archived. Found by Ship's new comparison of its own read with this one (TES-2); `test/history.property.test.mjs` now checks the list read and the shared read agree on every field of such a file too. Today's apps mint plain UUIDs, so no file on the relay is known to have hit it.

## 0.108.0 — 2026-11-20

**Manifest: nothing new. Wire: nothing new written; the list read takes the same version of a first record as the shared read.**

- `filesOf`, holding two versions of one first record written in the same second, now keeps the lower id (SPEC §6.3, NIP-01), as `projectEvents` already did. It kept whichever arrived first, so the same events in another order listed a different title, and the list read and the shared read could name the same file differently. Found by the new test that makes up thousands of histories (`test/history.property.test.mjs`): any order, some delivered twice, gives the same files, and both reads give the same title, status, summary, assignee, parent, archived and deleted.

## 0.107.0 — 2026-11-19

**Manifest: nothing new. Wire: nothing new written; a Folder read can ask the list read for some file kinds only** (ISS-6).

- `resolveFolderContents`'s `listReadKinds`, with `listRead`, names the file kinds read by the list read; the rest are read whole, their current text included, as without it. Every file kind when absent, as before. For an app that opens its own files from this answer and only lists the others: Leaf reads its pages whole and projects and issues by the list read. Without it, a Leaf page opened from the tree lost its text (the list read leaves it unread), and with no list read at all a cold Leaf open read 48 MB of old project changes as Miky. A kind left out is read as on `main`, every change of it: Leaf's pages still are, until they open from their own text read.
- why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/opening-a-file-reads-its-current-text-not-its-history.md

## 0.106.0 — 2026-11-18

**Manifest: nothing new. Wire: interop writes nothing unless an app calls the new helpers, which write as SPEC §6.1 and §6.5 say; one new read in the topic order, of moves only** (ISS-3). Needs protocol 0.60.0.

- `createFile(args)` creates a file of any type with its text as its first change (§6.1): the first record, carrying no text, then the text as its own one-field change whose `prev` is the first record's id, then any other first value (a status, an assignee) in a change with no text — one change where the relay keeps the type in order, one per field before. A first record carrying text is refused before anything is sent. When the text or a later value does not land, the answer says the file exists (`created: true`) and which field is missing; `finishCreating(args, root)` sends what is missing again, never the first record. A text that landed meanwhile, the creator's or someone's, is merged onto with an empty base, so no words are lost.
- `setDeleted({ deleted, prev, … })` deletes a file of any type by its `deleted` field, or restores it by emptying it (§6.5), after the change it follows; never a `kind:5`. `DELETED_FIELD` with it.
- `isSwitchRefusal` recognises the relay's `requires-prev` code (`invalid: requires-prev: an issue change names the change it follows in prev; …`) as well as the uncoded project words it already read.
- `readTopicActivity` with the times read places an issue under the project it is in now (§6.7, "A `#via` read cannot see a move"): the times read's `under` names the project it was filed in, so an issue moved since counts for the topic listing its new project, and for none when it moved to no project. Reads added: the changes naming a listed project in `A` (one per move), the current `project` change of an issue whose times show one, and the times of an issue moved in. The plain read, for a relay without times, is unchanged.
- why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-new-files-text-is-its-first-change.md
- why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-file-is-its-fields-each-kept-in-order-by-the-relay.md

## 0.105.0 — 2026-11-18

**Manifest: nothing new. Wire: nothing new is written or read by interop itself** (EAC-5).

- A resolved action's `options` (a `select`, and a form field's vocabulary) now carry each entry's `stage` when it is one of the four, as the new exported `ResolvedOption` type. An app that builds its own change from a card's choice (Leaf) passes them to `stageTagFor`, so its change says what the status means exactly as `buildActionEvent` would. A stage outside the four is left off, as everywhere else.
- why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-companys-statuses-are-its-own-layer-of-a-types-properties.md

## 0.104.0 — 2026-11-17

**Manifest: nothing new. Wire: a creating action that sets a staged property now writes its `stage` on the root, last, as SPEC §7.3 says; a change writes the same `stage` it has since 0.73.0** (EAC-4).

- `stageTagFor(field, value, options)` exports the write half of the stage rule, for an app that builds its own changes (Ship): `["stage", <field>, <stage>]`, the stage of the option the writer offered, to append last (SPEC §6.2, §7.3). None for a cleared value, an id not among the options, or a stage outside the four, so a writer never guesses what a status means. `buildActionEvent` now uses it, so both writers keep one rule.
- why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-companys-statuses-are-its-own-layer-of-a-types-properties.md

## 0.102.1 — 2026-11-17

**Manifest: nothing new. Wire: nothing new is written or read** (EAC-2).

- Every read interop splits into chunks (`resolveForeignRoots` with `children` among them) takes each event the relay sends once. The relay answers each filter on its own, so a file asked for itself and as its parent's child came back twice: it was that parent's child twice, and counted twice in its `progress`. Leaf's document asks for a project and one of its issues in one read, and its card read 1/4 where Ship reads 1/3.

## 0.103.0 — 2026-11-17

**Manifest: nothing new. Wire: nothing new is written or read** (EAC-3).

- `stageTagOf(event, field)`, `statusStageOf(kind, value, written?)` and `progressOfStages(stages)` export the stage rule a resolved `status` slot and `progressOf` already use, for an app that folds its own changes (Ship, the agent): the winning change's stage, then the base type's directory stage, then the words. They give exactly what the card gives for the same events.
- why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-companys-statuses-are-its-own-layer-of-a-types-properties.md

## 0.102.0 — 2026-11-17

**Manifest: a status vocabulary's `stage` is no longer read for a change with no stage, for any kind: a project's or an issue's counts by its base type's directory stage, any other kind's by its words (SPEC §7.4). A manifest's stages still decide whether a field is staged, so whether a change's own `stage` counts. Wire: nothing new is written; the `stage` tag of SPEC §6.2 is read** (EAC-2).

- A status counts by the stage on the change that set it, `["stage", "status", <stage>]` (or on a root that sets it), then, for `osnova.project` and `osnova.issue`, the stage TYPES.md gives that id, then the words. A stage naming another field, outside the four, or on a change older than the winning one counts for nothing. The `status` slot carries it as `ResolvedSlot.stage`.
- A card with children carries `progress`: done over every child not dropped, as Ship counts (`progressOf`, exported). A cancelled issue is out of both numbers, so a finished project reads full in every app (Miky, 17 Nov). `resolveFolderProject`'s `doneCount` and `openCount` count the same way: a dropped ticket is in neither, an unknown one is open.
- `isClosedStatus` reads the slot's stage, so `[` sorts a status no listing names by what its change says.
- A value outside a slot's vocabulary is shown by its id in `neutral`, not `muted`, which draws as cancelled (Katerina, 30 Oct).
- why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-companys-statuses-are-its-own-layer-of-a-types-properties.md

## 0.101.1 — 2026-11-16

**Manifest: nothing new. Wire: nothing new is written; reads ask less** (ALO-22).

- `readYourTopics` with `listRead` reads the current fields of only the topics that could be the viewer's, after the round that says so (whether they are in a topic does not depend on its fields), not of every topic in the workspace. On Miky's workspace, the 25 of 64 topics he is in: about 0.07 MB less on every cold open that draws Ship's or Leaf's sidebar, for one more round trip. The answer is the same.

## 0.101.0 — 2026-11-16

**Manifest: nothing new. Wire: nothing new is written; reads ask less** (APP-11).

- `createLoadQuery` answers a list read by address (`fields: "newest"`, `#d`, a `limit` with room for every file named) from what the same load already asked: several Folders listing the same files read each once. On Miky's Desk the Folders read ahead asked 548 files 1,548 times, 2.4 MB a Folder.
- `resolveForeignObjects` takes `withoutText` beside `openRead`: the open read leaves out the text, and each opened file's `prevs.description` reads as unread (`''`), as a list read's does. For a list that never draws what a file says (Peek's Screener, 3.5 MB on Miky's Desk).

## 0.100.0 — 2026-11-16

**Manifest: nothing new. Wire: nothing new is written; where the relay advertises `file_list.times`, the topic order asks the times read instead of whole changes and roots** (ALO-22).

- `readTopicActivity(query, topics, { times })` and `readYourTopics(…, { times })`: with the relay's times read (SPEC §6.13, `"fields": "times"`; `Relay.queryTimes`, or `timesOf` over an app's own post), a listed file's changes and the files under it, at every depth, are learnt as times; only comments are read as events. The same rule decides, so the order is the same. Without `times`, nothing changes.
- Needs `@estiva-app/protocol` 0.59.0 (`FileTimes`).
- why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-relay-may-answer-when-a-file-changed-without-the-change.md

## 0.99.0 — 2026-11-10

**Manifest: nothing new. Wire: nothing new is written; one more filter in requests already made** (TEA-10).

- `FolderSummary.admins` (who may rename and archive a team) holds, on a team
  whose relay-signed `kind:39001` lists no `owner`, the workspace's owners and
  admins as well: the `member` tags with role `owner` or `admin` on the
  relay's roster (`kind:13534`), counted only when the key that signed the
  team's `kind:39000` signed it. A team's archive counts from them too, in
  `listFolders`, `listFolderRecords`, `resolveFolderContents` and for a nested
  team in a Folder's contents (SPEC §3.2;
  record a-team-with-no-owner-is-looked-after-by-the-workspaces-admins).
  A team with an owner is unchanged.
- The roster is read in the same request as the teams' own records
  (`{ kinds: [13534], limit: 1 }`); no round trip is added.

## 0.98.0 — 2026-11-10

**Manifest: nothing new. Wire: nothing new is written; `children` reads a file's declared list by the list read** (TOPI-8).

- `resolveForeignRoots(…, { listRead: true, children: true })`: each listed
  file whose app declares a `list` comes back with the files under it, one
  level down, as `resolveForeignObjects` gives them — but by the list read
  (§6.13): the children's first records and current changes in the same
  request as the files', never their text or change history, and a child moved
  in found by its move. Archived children are dropped. Ship's topic page reads
  its documents' pages this way.

- `ForeignObject.changedBy`: who made the change `changedAt` names — the
  author of the newest folded field's winning change, or the root's author when
  nothing changed it after. For a row that says "Katerina, 2h ago" (Ship's
  topic page draws each document's last edit with it).

## 0.97.0 — 2026-11-10

**Manifest: nothing new. Wire: nothing new is read or written** (ACT-2).

- `TopicActivity.parents`: each file the read or the live watch found under a
  listed one, by address, with the file it sits directly under (its one `a`,
  §6.7). An app tells a listed project's issue from a page two levels down,
  for what names you on a file one level under a listed one
  (record at-important-what-names-you-on-a-listed-file-lights-the-topic).
- `TopicActivity.comments` also holds the comments on each file one level
  under a listed one (a listed project's issue, a listed page's page), from
  the probes the read already made and from the live watch; two levels under
  holds none. No request is added. `onComment` is called for them too.

## 0.96.0 — 2026-11-10

**Manifest: nothing new. Wire: nothing new is written; fewer requests read the same** (ALO-17).

- `readYourTopics(query, me, { decrypt, listRead?, spaces?, fileKinds?, cache?, nowSeconds? })`:
  the viewer's topics alone, newest activity first — `{ me, topics, at, muted }`,
  the same topics, lists, archives and order as `readTopics`, the filter every
  app applies (in it, not archived its own or with a parent, not muted, not a
  space unless `spaces`) and `readTopicActivity` over what is left. Each topic's
  title, archive and parent come from the list read of every topic; only the
  changes naming the viewer are read, not their whole part; only their topics'
  listed ids, and their parents by the list read with the parents' manifests
  asked in one request. No `openUrl` (no opener sweep), and with the list read
  no text. Without `listRead` the topics are read plain, as `readTopics` reads
  them. On a workspace of 53 topics, 12 the viewer's: 7 requests.
- `readTopicActivity` asks one request a tick: the next level of files under
  the listed ones, the first page of each file the level before found, and
  every target still open — where the files under them were walked level by
  level before any of theirs was read, beside the rest. Its filters name no
  team, so they are no longer split at 128 a request. Each target's page is
  what its filter alone is answered, so an event one filter matches never
  lands on another's page and pushes it past events it had not read. The
  answer is otherwise the same: three requests where the test topics took
  five, and three where 152 targets took eight.
- `readTopics` reads as before, its second round now in helpers it shares
  with `readYourTopics`.

## 0.95.0 — 2026-11-10

**Manifest: nothing new. Wire: nothing new is written; a refusal's reason code is read** (TEA-9; record a-refusal-starts-with-a-reason-code-every-app-reads).

- `refusalCode(reason)`: the reason code a refusal carries after its NIP-01
  prefix (`invalid: not-home: …` → `not-home`), or `undefined` when it carries
  none, as from a server that predates the codes (SPEC §3.3).
- `readMoveRefusal` reads the code before the words. Its `why` gains
  `not-home` (a topic no team lists goes only to its home), `leaves-by-moving`
  (a topic leaves a team only by a move) and `unexplained` (a code this reader
  does not know: say only that nothing moved, never "try again"). A refusal
  with no code is read by its words as before. `MoveRefusalWhy` names the set;
  a consumer with a map over `why` adds the three.

## 0.94.0 — 2026-11-10

**Manifest: nothing new. Wire: two new fields on a topic, `order:<d>` and `look:<d>`, written only by the new planners; a topic's list is read by the list read where the relay offers it** (TOPI-5; record each-file-on-a-topic-keeps-its-own-place-and-look).

- `ListedFile` now carries the file's arrangement (SPEC §6.14): `order`
  (its place, a key; absent when it has none that counts), `look` (`row` or
  `card`; absent: draw the manifest's widget), and `prev` / `prevAt`, what
  its next `order:` or `look:` change follows. `topicList`, `topicLists` and
  `readTopics` return each topic's files **in the topic's order**: placed by
  key, byte-wise, equal keys by the lower id, then the rest oldest listed
  first. A place older than the file's newest listing is ignored.
- `keyBetween`, `isPlaceKey`, `sortArranged`: the key a place is kept in,
  `0-9A-Za-z`, never ending in `0`.
- `planMoveInTopic` (to just after a file, or first), `planLookInTopic` and
  `planPutBackInTopic` (Undo of Remove: back on the list, then back in its
  place, its look kept). A drop among files nobody placed places those above
  it too, in one change of several fields, taken whole or refused whole.
  Every `order:` change names its `prev`: the field's newest change on the
  relay, one a reader skips included.
- `writeArrangement`: sends one, and on `conflict:` reads the topic again
  and plans again; it never re-sends a place it added for someone else's file.
- `ListReadOptions.listRead` (and `readTopics` when `parentsListRead` is
  set): read a topic's list by `{"fields":"newest","kinds":[30840],"#d":[…]}`,
  at most three changes per file however often its files move, with one more
  read for a file whose newest change a reader skips. Without it, the `#O`
  read as before, which grows with each move.
- `topicsOfFile` pages its `#o` read: it also returns each move of the file.
- Upgrading: a `ListedFile` an app builds itself needs `prev` and `prevAt`.
  An app that sorted a topic's files itself should keep the order it is given.

## 0.93.0 — 2026-11-09

**Manifest: nothing new. Wire: nothing new; no request added, nothing written** (TOPI-3).

- `TopicActivity.comments: Map<string, SignedEvent[]>`: for each file a topic
  lists directly (not a file under one), the comments about it that
  `readTopicActivity` already fetched to time its topics, oldest first, on it
  as the fold reads it (its root `A`, or its `O` with no root; never a
  crossed tag). Every listed file has an entry, empty when none was read.
  The read asks the relay exactly what it asked before (same requests, each
  comment filter still one page), so a file holds its newest comment or few.
- `watchTopicActivity(…, { onComment?(file, event) })`: a new comment about a
  listed file is appended to `activity.comments` in place and said, whether
  or not it raises a topic's time; one heard twice is kept and said once. The
  watch opens the same filters as before. Peek lights a topic's dot for a
  new comment on a file it lists, at All, with no read of its own.
- Upgrading: a `TopicActivity` an app builds itself (not from
  `readTopicActivity`) needs `comments: new Map()`.

## 0.92.0 — 2026-11-09

**Manifest: nothing new. Wire: a change refused for naming no `prev` is written again with one; nothing else changes** (ALO-8).

- `isSwitchRefusal(reason)`: the relay refused a change that names no change
  it follows, on a type it keeps in order (§6.13, `invalid: a project change
  names the change it follows in prev`): it made the switch after this tab
  read its NIP-11. Matched on the words after `invalid:`, so a relay that adds
  what to do after them still matches.
- `prevsAfterSwitch(query, file, fields)`: each field's `prev` for writing the
  change again: its current change, or the first record's id for a field
  never changed, in one open of the file (with its text when the text is
  among them). A `member:<P>` field gets none: the relay asks none of it. An
  app reads NIP-11 again, switches, and writes the change again with these
  through `writeChange` / `writeChanges`, once, so a tab left open across the
  switch saves with nothing shown to the person (Miky, 9 Nov).
- `writeChange({ base })`: for the text, the text the writer read when it
  cannot name the change it came from. Where `prev`'s text differs, mine is
  merged onto it by §13.3 before anything is sent (or it asks, with nothing
  saved), so an old tab's text never writes over words saved since it read
  the file. Every text written again after the switch passes it.

## 0.91.0 — 2026-11-09

**Manifest: nothing new. Wire: the live watches' REQs name no team on a relay that says it delivers by file; nothing written** (TOPI-12, SPEC §5).

- `relayNamesTeams(relay)`: from the relay's NIP-11 (`Relay.info()`, read
  once per relay object), whether a live watch must name teams: false only
  when it lists `buzz-live-as-stored`, as ours has since 9 Nov; true for any
  other relay, or one that does not answer. `namesTeamsOn(info)` is the same
  rule on a document already read; `LIVE_AS_STORED_EXTENSION` the name.
- `watchListedConversations` and `watchTopicActivity` take
  `namesTeams: relayNamesTeams(relay)`, a promise: the watch opens once it
  settles (`since` covers the wait) and asks by file alone on such a relay,
  one set of filters instead of one per 128 teams. Without it they name
  teams, as before (record a-request-kept-open-hears-what-asking-again-would-return:
  an app stops naming teams only on a relay that says so).
- Upgrading: pass `namesTeams: relayNamesTeams(httpRelay)` to stop naming
  teams on our relay.

## 0.90.0 — 2026-11-09

**Manifest: nothing new. Wire: reads only, nothing written; existing events read the existing way** (TOPI-10).

- `readTopicActivity(query, topics)`: each topic's newest activity, the one
  rule Peek, Ship and Leaf order topics by (Miky, 6 Nov: "where anything
  moved"). A message in the topic's conversation; a change to the topic
  except tidying it (`order:`, `look:`, a file taken off); a change
  to, comment on or new file under any file it lists, any depth (a project's
  issues, a document's pages; the newest 500 under each parent). Never a
  rename (`title`, on any file; Miky, 9 Nov), `member:`/`follow:` or read
  state. An event counts only on the file the fold reads it on, never by a
  tag alone: a change by its first `a`, its `O`, and its file's own team in
  `h`; a comment by its root, never a crossed one; a new file by its one
  `a` (security review: anybody may tag any file). Each
  time capped at the reader's clock. Takes any set of topics, so an Explore
  page orders every topic the reader can open the same way
  (`activityTopics(read.topics)` from `readTopics`).
- `watchTopicActivity(relay, activity, onActivity)`: keeps it current live,
  in one REQ, naming the teams as `watchListedConversations` does; a new
  issue in a listed project is heard and listened to from then on.
- `countsAsActivity(event, topic)` and `byActivity(at)`: the rule event by
  event, and the order.
- Cost, measured 9 Nov on production as the agent: 2.0 MB in 7 requests,
  about 2 s, for Miky's 22 topics and for all 47 alike. Most of it is a
  file's newest text save (whole text) and the roots of issues under listed
  projects.

## 0.89.0 — 2026-11-09

**Manifest: nothing new. Wire: reads only, nothing written; `readTopics` can walk archived parents by the list read** (SPEC §6.13, ALO-15).

- `readTopics` takes `{ parentsListRead: true }`: the parents it walks to see whether
  a topic is archived with one (a topic's project) are read as their first
  record and their fields' current changes, never every change by `#a`, with
  0.88.0's fallback for one the list read leaves out. The topics themselves are
  read as before, their text included (`listRead` stays free for when they
  switch). Pass it as soon as NIP-11 advertises `file_list.newest`.
- `resolveForeignRoots` gains `parentsListRead`: with `archivedWith`, only the
  parents walked for an archive go by the list read.
- Without either option every read is as before.

## 0.88.0 — 2026-11-06

**Manifest: nothing new. Wire: reads only, nothing written; the list read (SPEC §6.13) now also answers parents and archived parents** (ALO-15).

- `resolveParents` takes `{ listRead: true }`: a file of the relay's file
  kinds is read as its first record and its fields' current changes, its move
  among them, never every change by `#a`. One the list read leaves out
  (deleted, or not this reader's) is read as before.
- Archived with a parent (`archivedWith`): `ArchiveReadOptions` gains
  `listRead`. Each ancestor of any file kind with it (and with
  `resolveForeignRoots`' and `resolveFolderContents`' `listRead`), or of a kind
  in `openRead`, is read by the list read too, with the same fallback. Pass it
  as soon as NIP-11 advertises `file_list.newest` (record
  a-relay-advertises-the-list-read-apart-from-the-switch). A deleted archived
  parent still archives its child.
- Without either option every read is as before.
- Peek and Leaf pass these where they already open projects by their fields,
  so a page stops reading every change of the projects it draws as parents.

## 0.87.0 — 2026-11-06

**Manifest: nothing new. Wire: reads only, nothing written; the reads are the ones 0.86.0 made** (SPEC §11.8 *Places and following*, *What is unread on a place*).

- `readTopics`: whose a topic is now comes from conversation's shared fold,
  `followingOf`, over the topic's root and the changes naming the viewer:
  made it, chose a level, joined or was added since their last leave. Writing
  in a topic is no longer one (record writing-in-a-place-never-follows-it), so
  a topic someone only commented in moves from their "Your topics" to the
  others. Each `ReadTopic` carries that `following` (level, since, ways,
  `addedBy`); `yours` is `following.in`. A space's team default is not read
  here: Ship's Topics draws no space.
- `TopicsRead` gains `mentionedIn` (the topics where a message inside the
  horizon names the viewer) and `inConversations` (each conversation the viewer
  wrote in or was named in, by root id, with the second they first did).
- `topicConversations`: the dot and `fresh` are §11.8's place rule
  (`isUnreadOnPlace`) at the viewer's level: at Important a new conversation,
  or a reply in one they are in; at All every message since they chose All; a
  mention at any level and on a topic they are not in. Replies are read for
  the open topics they are in or are named in, from the reply floor or the
  thread rule's cut-over.
- Needs `@estiva-app/conversation` 0.34.0.

## 0.86.0 — 2026-11-06

**Manifest: nothing new; an owner's `emits.alsoRead` is read as before. Wire: reads and a live REQ, nothing written** (SPEC §11.8, §6.4, §6.6).

- `listedConversations(query, topic)` / `listedConversationsOf(query, listed)`:
  the conversations of every file a topic lists, each file's events ready for
  `foldThreads` — comments and replies by `#A` and `#O` (both, always), an
  owner's older comment kinds by `#a`, then one `#e` read for edits, resolve and
  reopen, deletions, older-kind replies, and reactions on each file's newest
  100 messages, the cut reported per file. Nothing under a listed file: a listed
  project's issues are not read. A listed id the reader cannot resolve is left
  out. Two requests for a topic's files, whatever their number.
- `watchListedConversations(relay, read, onEvent)`: the same files, live, each
  new event handed to its file once. One REQ, asked again from the newest second
  seen when a new message or reaction adds an id to listen for — never from past
  the reader's own clock, so an event dated ahead cannot make the watch deaf. Until our relay
  delivers a team's event live to a subscription by file alone, each filter
  also names the files' teams (`namesTeams`, on by default).
- `MAX_FILTERS_PER_REQ` (10): our relay answers a REQ of more filters with a
  NOTICE only, so the watch never sends one.
- `ListedFile.folder`: a listed file's team, from its root.

## 0.85.0 — 2026-11-04

**Manifest: nothing. Wire: a read, nothing written** (ALO-6; SPEC §6.5, §6.13).

- `[` and the launcher no longer offer a deleted file: `fileCandidates` and
  `searchFileReferences` leave out a file whose newest `deleted` change is
  `true`, as the list read already did. Restored, it is offered again.
- `resolveDeletedFiles(folder, query, people?, cache?, { listRead })`: the
  deleted files a Folder lists, each with its `deleted`, for an Archive's
  Deleted filter. With `listRead`, the Folder's files are listed by their
  fields in one request and only the ones it leaves out are read whole.
- `planMoveFile` and `planMoveFromFolders` take `inOrder`, as `planPlaceFile`
  does: a moved (or placed) file of a type the relay keeps in order is named by
  its id (`o`), its space role kept. `moved` still lists addresses.

## 0.84.0 — 2026-11-04

**Manifest: nothing. Wire: a new read, nothing written** (ALO-6; SPEC §6.13
"Opening a file reads its current text too", §6.2, §6.5; record
opening-a-file-reads-its-current-text-not-its-history). Pairs with protocol
0.54.0.

- `resolveForeignObject` and `resolveForeignObjects` take `openRead`: the file
  kinds to open by the relay's open read (`"fields": "newest"`, `"text": true`,
  `#d`), one read per author and kind, apart from the plain reads. Such a file
  is its first record, each field's current change and its current text, and
  none of its changes is read by `#a`. One the open read does not answer
  (deleted, or not the reader's) is read as before. Pass it only where NIP-11's
  `file_list` says `text`, and only for the kinds the app has switched; without
  it nothing changes.
- A `ForeignObject` carries `prevs`, each changed field's current change id,
  and `prevOf(object, field)` answers the `prev` a change to that field names:
  that id, or the first record's for a field never changed (§6.2).
- A `ForeignObject` carries `deleted: { by, at }` when its newest `deleted`
  change is `true` (§6.5), and the people lookup names who deleted it. Before
  this a deleted file resolved as a live one.

## 0.83.0 — 2026-11-04

**Manifest: nothing. Wire: a new read, nothing written** (ALO-5; SPEC §6.13;
record search-finds-a-file-by-the-words-of-its-current-fields). Pairs with
conversation 0.31.0.

- `searchFileReferences` takes `byFields: { kinds, query }`: the kinds the relay
  finds by the words of their current fields (NIP-11 `file_search.types`), and a
  read that keeps the answer's `matches` (protocol's `Relay.queryWithMatches`).
  Those kinds are asked for by the list read with `search`, one page of 20, and
  are found by their summary, key and text as well as their title; each row
  carries `matched`, and a file found only by its text has the words around the
  match as its second line. Nothing of their history is read, and the title
  search no longer asks for those kinds. Without `byFields`, nothing changes.
- `resolveForeignRoots` takes `listRead`: where the relay offers the list read,
  a file of the relay's file kinds is read as its first record and its fields'
  current changes instead of its root and up to 500 changes. No text, and a
  deleted file is absent. Other kinds are read as before.
- `projectListedFiles(events, query, cache)` folds a list read's answer through
  its apps' manifests.

## 0.82.0 — 2026-11-04

**Manifest: the built-in team's noun. Wire: nothing** (TEA-8; SPEC §3.2;
record a-team-is-the-folder-and-is-called-a-team). Pairs with conversation
0.30.0.

- A `39000` resolves with `noun: "team"`, no longer `"folder"`, and the
  built-in manifest's `name` is `Team`. A consumer labelling by the noun says
  team from this release; one still on 0.81.0 says folder until it updates.
  Nothing on the relay changes: the noun was never published.
- Every description an agent or a launcher reads says team where it said
  Folder: the built-in `create-file` and `start-a-conversation`, the bare
  file's `comment`, `rename`, `summarize` and `move`, and the builders'
  refusals.

## 0.81.0 — 2026-11-03

**Manifest: nothing. Wire: a space's mark, and keeping it on a move** (TEA-5;
SPEC §3.3). Needs protocol 0.52.0.

- `planMarkSpace` (new): one `kind:1852 add` naming the topic in the team,
  with the `space` role to mark it and without it to unmark it. Only the
  team's members may send it; the relay checks.
- `planMoveFile` and `planMoveFromFolders` take `keepSpace`: the mover ticked
  "Keep it a space in <team>", so the target's entry for the moved topic
  carries the role. Files moved beneath it never do. Without it, a move writes
  what it wrote before, and the space's mark stays behind with its old team.

## 0.80.0 — 2026-11-03

**Manifest: nothing. Wire: nothing written; reads narrower where asked**
(ALO-5; SPEC §6.13). `listFolders` and `resolveFolderContents` take
`listRead`, for a relay whose NIP-11 advertises `file_list`: each listed file
is read as its first record and its fields' current changes (`"fields":
"newest"`, beside the `#d` read already made), and none of its changes by `#a`.
Which files are archived, and so which record channels are archived with them,
is answered from those. A Folder's contents fold from them the same way,
without the text, so a slot drawing a file's `description` is empty; a deleted
file is left out. Nested Folders and each Folder's own archive are read as
before. Off by default: on a relay without the list read, the same request
would come back with no changes at all. Ship's cold load read 25.7 MB of
project changes on 29 Oct, here and in its own load.

## 0.79.0 — 2026-11-03

**Manifest: nothing. Wire: nothing written or read differently** (SHIPS-3;
SPEC §11.3, §11.8). `topicConversations` gives each topic `fresh`: how many of
its conversations have something new for the viewer, each thread (a root and
its replies) judged alone by `streamHasUnread`, the rule the dot uses, so
`unread` is `fresh > 0`. Ship's Topics says "2 new" where Peek's Topics shows
the dot. Read from what the call already holds; no request added.

## 0.78.0 — 2026-11-03

**Manifest: nothing. Wire: nothing written; one read added** (SHIPS-3; SPEC
§3.3, C37). `readTopics` gives each topic `space`: a team's relay-signed list
(`kind:30890`) marks its entry with the role `space`, as
`["a", <address>, "", "space"]` or `["o", <d>, "", "space"]`. A relay hint in
the third place, or a role it does not know, leaves the topic a plain listing;
so does a second list naming it without the role (a move that failed halfway),
and an id two topics hold marks neither (C31).
The lists naming the topics are read in the same round as their lists, by `#a`
and `#o`, so `readTopics` stays three rounds. Ship's Topics draws no space.


**Manifest: nothing. Wire: behind the switch, a file is written by its id, and
a change may set several fields** (ALO-4; SPEC §3.3, §6.2, §6.4, §13.1,
§13.6.1; C37, C43, C44, C47). Every id form is written only for a type in the
relay's `files.requires_prev` (`relayFileReadsOf(info).inOrder`, passed as
`inOrder`); without it, every byte written is as in 0.76.0. Needs protocol
0.51.0 and conversation 0.27.0.

- **`set`.** `combineChanges` makes one change setting several fields of one
  file from `buildActionEvent`'s one-field changes (each with its `prev`):
  `a`, `O`, `h`, `ts`, one `["set", field, value, prev]` per field, the text's
  `content-format`, then each staged field's `stage`. `writeChanges` writes
  it and answers `conflict:` for every field at once: a field someone set
  since is set again after theirs, the text merges by blocks, a block both
  changed asks and nothing is saved, and the change is sent again whole. It
  takes `inOrder` and sends nothing for a type the relay does not keep in
  order: a reader before 0.76.0 folds nothing from a `set`.
- **Comments.** `buildActionEvent` (`comment`) takes `inOrder`: a comment on a
  file of a kept type carries `O` and its type's `K` after `P`, and a
  top-level one `o` and the type's `k` after its `k`; a reply carries the
  `O` pair before its `e`. Its own file by id is never a link `o` or `part`.
- **Listings.** `planPlaceFile`, `planUnlistFile` and `buildActionEvents`
  (a listed creation or deletion) take `inOrder` and name the file by `o`.
- **Links.** `linkTagsOf` and `LinkReader.tagsFor` take `inOrder`: an address
  of a kept type earns an `o` after its `a` (a send and an edit), and a
  `part` names it by its id.
- **Chips.** `fileCandidates` takes `inOrder`: a project picked from `[` goes
  in as `https://ship.estiva.app/project/<d>` from every app, with no title
  (`pickedFileUri` and `SHIP_ORIGIN`, new; `projectOrigin` overrides the host).
  Anything else stays `nostr:naddr…`.

## 0.76.0 — 2026-11-03

**Manifest: nothing. Wire: nothing written changes. Reading: a file named by
its id, and a change setting several fields** (ALO-4; SPEC §3.3, §6.2, §6.4,
C37, C43, C44, C47). Readers first: no app writes these forms until its type
switches. Needs protocol 0.50.0 and conversation 0.26.0.

- **Folder listings by id.** A Folder state's `o` entry lists the file whose
  one file kind (protocol's `FILE_KINDS`) and author hold that `d`; an event
  of any other kind holding it is never asked, and an `o` that is not a
  lowercase UUID lists nothing. A file listed by its address and by its id is
  one entry, at the first. `resolveFolderContents` and `listFolders`'
  record-channel placement resolve the ids in one read, made only when a
  state has an `o` entry. `FolderSummary.ids` (and `FolderRef.ids`) holds the
  files listed by id; `listsFile` (new) asks whether a Folder lists a file in
  either form, and `planMoveFromFolders` and the archive check read it.
  `listedEntriesOf` (new) reads a state's entries.
- **`set`.** The fold (`projectEvents`, `resolveFolderContents`, every
  object read) applies each `["set", field, value, prev]` at its change's time;
  an `archived` set archives. A change whose `O` is not its file's id folds
  nothing into it.
- **Comments and mentions.** `conversationsOf`, `planObject` and
  `resolveForeignObject` drop a comment whose `A` and `O` disagree (through
  conversation 0.26.0). `readMentionedIn` also asks `#o` with the file's id
  (`mentionedInFilters`, new: one more filter in the same request), and a
  message pointing at the file by `o` alone lists under it. A crossed comment
  lists under no file's Mentioned in, whatever its words link.
- **One listing entry per file, at its full address** (§3.3, 2026-11-03).
  `listedEntriesOf` takes the addresses ids resolved to (required): an `a`
  and an `o` fold only when the `a` is that address, so one with the id and
  another kind or author is drawn beside the file, never in its place.
  `listFolders` resolves nothing and folds nothing: a Folder's `addresses`
  and `ids` keep both forms, and `listsFile` reads either. A comment whose
  `O` has a file's id under another author's address is not in that file's
  Mentioned in (`isCrossedCommentOn`, conversation 0.26.0).

## 0.75.0 — 2026-11-03

**Manifest: nothing. Wire: nothing new; reads only** (SHIPS-2). Needs
conversation 0.25.0.

- `readTopics(query, me)`: every topic the viewer can read, once — each
  with its list, its Folder, its archive (its own, or with its parent) and
  whether it is the viewer's (§11.8 over the horizon, else over all history,
  as Peek's Topics says). Three rounds whatever the number of topics.
- `addableTopics(read, folders)`: what Add to topic offers — open topics in
  the viewer's Folders, theirs first, each A–Z.
- `topicConversations(read, query, { merged, muted })`: each topic's
  conversations (thread roots, as Peek's badge counts) and Peek's dot, on the
  viewer's open topics only. Replies are read only for those, from the
  reply floor or the thread rule's cut-over.
- `resolveForeignRoots(…, { archivedWith })` marks a file archived with its
  parent; `conversationsOf(…, { repliesSince })` bounds or skips each file's
  replies.

## 0.74.1 — 2026-11-03

**Manifest: nothing. Wire: nothing.** `readMoveRefusal` reads the relay's
"not a channel member", its refusal of a mover who is not a member of the
team a move enters, as `not-a-member`. It was a plain `refused`, so an app
told the person to try again, which can never succeed (TEA-3).

## 0.74.0 — 2026-11-02

**Manifest: nothing. Wire: a move is one `kind:1852 op: move` per source,
not an add and a remove** (TEA-3; SPEC §3.3; record
[a-topic-always-has-a-team-and-moves-in-one-action](https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-topic-always-has-a-team-and-moves-in-one-action.md)).
Needs protocol 0.49.0 and a relay that knows `move`.

- `planMoveFile` returns one event, the `move` in the target naming the
  source in `from`. The relay changes both lists or neither, so a topic is
  never on no list between the two halves.
- **Breaking:** `planMoveFromFolders` returns `{ ok: true, events, moved }`,
  like `planMoveFile`, in place of `add` and `removes`. `events` holds one
  `move` per source that lists part of the set, each naming what that source
  lists, or one `add` when no source lists any of it. Publish them in order
  and stop at the first refusal: each changes both its lists or neither, so
  what landed stands, and moving again finishes it. Callers that published
  `add` then each `removes[i].event` publish `events` in order instead.
- A topic no team lists is placed only at home: in the team its `h` names,
  or in the Company team. Anywhere else `planMoveFromFolders` refuses with
  `target-is-not-home`, and the relay refuses it too.
- `FolderSummary.company` (and `FolderRef.company`): the relay marks the
  Company team with `["company"]` on its `kind:39000` (§3.4).
- `readMoveRefusal(events, index, reason)`: what a refused command means
  (`team-archived`, `not-a-member`, `changed-meanwhile` or `refused`),
  whether anything moved, and which sources still list the file, so an app
  says it in its own words rather than showing the relay's.

## 0.73.0 — 2026-11-02

**Manifest: nothing. Wire: every change now names its file in `O`, and a
change can name the one it follows** (ALO-7; SPEC §6.2, §6.13, §13.3; records
[a-file-is-its-fields-each-kept-in-order-by-the-relay](https://github.com/estiva-app/estiva-docs/blob/main/decisions/a-file-is-its-fields-each-kept-in-order-by-the-relay.md),
[opening-a-file-reads-its-current-text-not-its-history](https://github.com/estiva-app/estiva-docs/blob/main/decisions/opening-a-file-reads-its-current-text-not-its-history.md),
[merging-two-changes-to-one-text-never-loses-words](https://github.com/estiva-app/estiva-docs/blob/main/decisions/merging-two-changes-to-one-text-never-loses-words.md)).

- `buildActionEvent`'s change writes `["O", <d>]` after `a` (and
  `planArchiveFolder` the same), takes `prev` (written after `ts`; refused on
  anything that is not a change, or that is not an event id), and writes
  `["stage", <field>, <stage>]` last when the chosen option of an `enum`
  carries one of the four stages. The relay only checks that `O` is the `a`'s
  `d`, so a change to any kind takes it.
- New: `listFiles` and `openFile`, the relay's list read (`"fields": "newest"`)
  and its opening read (`"text": true` beside `#d`), folded by `filesOf` into
  each file's current change per field, whose id is the field's next `prev`. A
  list never carries the text. For a relay whose NIP-11 advertises `file_list`
  (`relayFileReadsOf`, protocol 0.48.0); `text` only where it says so.
- New: `writeChange`, the change writer that answers `conflict:` as §6.2 says.
  A field set again after a stale `prev` follows the current change and
  stands; a text merges by §13.3 (`mergeTexts`) onto the current one and says
  whose it merged onto, or sends nothing and returns the blocks that ask and
  theirs; a change stamped before its `prev` goes 1 ms after it; `invalid:` is
  never sent again; four tries, then the relay's last answer.
- Needs `@estiva-app/protocol` 0.48.0.

Checked on production as QA-1 and QA-2 (2026-11-02): a text change to another
block merged onto QA-1's and kept both people's words; one to the same block
asked and left QA-1's text current; a status set from an older copy stood, with
both in its history; a writer whose clock was two minutes behind was stamped
1 ms after its `prev` and accepted.

## 0.72.0 — 2026-11-02

**Manifest: nothing.** Many topics' lists in one go, for Peek's Topics screen
(TOP-4). New API only; `topicList` answers as before.

- `topicLists(query, topicAddresses)` returns a `Map` from every address asked
  to its listed files, by `topicList`'s rules, in three reads whatever the
  number of topics: the roots, every topic's changes (`#O`, at most 20 topics
  per filter) and one batched `#d` resolve. One `topicList` per topic is three
  reads each, and at Miky's 32 topics the relay answered "rate-limited: quota
  exceeded" (2 Nov). A topic that lists nothing, or that the reader cannot
  read, maps to `[]`.
- `topicList` is now `topicLists` of one topic.

## 0.71.0 — 2026-10-30

**Manifest: nothing.** A topic keeps a list of files from any Folder, and any
app can ask which topics list a file (SPEC §6.14; record
a-topic-keeps-its-own-list-of-files). New API only; every read that existed is
unchanged.

- `planListInTopic` and `planRemoveFromTopic` write one `kind:1851` entry on
  the topic: `a`, `O` (the topic's `d`), `field` `lists:<d>`, `value`
  `true`/`false`, `h` (the topic's Folder), `ts`, `["o", <d>]`. No `p`: a
  listing adds nobody to the file.
- `topicsOfFile(query, d)` asks `{kinds:[1851], "#o":[d]}` and returns the
  topics whose newest entry lists the file, each with its root; an entry filed
  outside its topic's Folder, on a topic the reader cannot read, or on any
  other type is left out. `topicList(query, topicAddress)` reads the topic's
  root for its Folder and returns its listed
  files, in no promised order, each id resolved over `LISTED_FILE_KINDS` (or
  `fileKinds`), never a Folder's `39000`; an id held by two files or by none
  resolves to `null`, not drawn and not counted.
- `listEntries` is the fold both use: newest per topic and file, listed only
  by exactly `true`; an entry is skipped when none of its `o` is the field's
  `<d>`, its `O` is not its `a`'s `d`, it lists the topic itself, or it names
  no Folder. `topicsOfFileFilter`, `topicListFilter` and `listsField` are the
  filters and the field name.

## 0.70.2 — 2026-10-30

**Manifest: nothing.** A reader may ask for a file's archived children too
(PEE-58); every read that does not ask is unchanged.

- `resolveForeignObject` and `resolveForeignObjects` take `archivedChildren`
  (`ArchiveReadOptions`): a `list` keeps a child archived itself, with its own
  `archived`, where it was left out — what `resolveFolderContents`'
  `includeArchived` is for a Folder. For an archive view: an archived issue of
  a live project is listed by no Folder, so no Folder read could find it, and
  Peek's Archive drew it nowhere. A child the app hides (`hiddenWhen`) because
  it is archived, as Ship's issues are, counts as archived, the rule the Folder
  listing already reads; one hidden for any other reason is still left out.
  No new request: the children's changes are read either way.

## 0.70.1 — 2026-10-28

**Manifest: nothing.** The same manifests answer; discovery is one wait
instead of two (APP-3).

- `resolveManifest` asks the `#k` claim beside the author's `kind:31989`
  recommendation, not after it, and takes a recommended manifest from the claim
  when the claim holds it. A Leaf page opened by its link waited ~0.5 s on the
  two in turn before its own read (production, 28 Oct). The recommendation
  still wins; a recommended manifest that does not claim the kind is still
  read by its address, a third request where it used to be the second.

## 0.70.0 — 2026-10-28

**Manifest: nothing.** One load reads each change once when it also reads a
whole kind (APP-6).

- `createLoadQuery` counts a filter naming only kinds (`{ kinds: [1851] }`,
  with or without a `limit`) as it counts one naming values: when it came back
  whole, a later filter of one of its kinds, by any one tag, is answered from
  it, and one asked while it is in flight waits for it. The agent's workspace
  read every change whole and the Folder listing beside it read the same
  changes again by `#a`: 41 MB, then 26 MB more, on production 28 Oct.
- `createLoadQuery(query, { paged: true })` is for a query that pages every
  filter to its end, as `Relay.queryAll` does: every answer counts whatever its
  size. Counting the page never counted a read longer than one page, which every
  workspace read is. Without it, a whole-kind read counts only when it states
  a `limit` and came back short of it, since a relay may give a filter with no
  limit a smaller page. A one-page query's reads by value count as before.

## 0.69.1 — 2026-10-27

**Manifest: nothing.** A security fix in reading Mentioned in (PEEKM-7's
review); no manifest declaration or tag changes meaning.

- `readMentionedIn` asks about at most `MAX_MENTIONED_IN_LINKS_ASKED` (64)
  links a read, newest messages first; one left over stays unanswered, so a
  message pointing at the file keeps its row, and a later read asks the next
  ones. Before, it asked about every link in up to 200 candidates at once, one
  relay query each: one comment of hundreds of app links made every viewer of
  the file fire that many and draw 429s.
- `mentionedInOf` and `readMentionedIn` read only a message's first
  `MAX_LINKS_ASKED` (24) links, the ones a sender asks about before it tags. A
  link past them names nothing and keeps no row, even one the reader already
  knows.

## 0.69.0 — 2026-10-27

**Wire behaviour: a comment built from a manifest carries the `a`, `q` and
`part` tags its caller hands it; an edit says what the message links now**
(PEEKM-7; SPEC §6.8, §13.1; record *an-edit-says-what-the-message-links-now*).

- `linkReader({ query, manifests? })`: what an app link names (§7.7), once for
  every app. Peek, Ship, Leaf and the agent each kept a copy; now each passes
  its relay read. `ask`, `known` (a `LinkResolver`), `knownBlock`, `answered`,
  `changed`/`version` for drawing again as answers land, `opener` (https only,
  on a host an app declares, for every app; was Leaf's rule), and `tagsFor`,
  which asks, waits at most 5 s, and returns the tags `linkTagsOf` gives. One
  author for a `d` as before, and now only addressable kinds are asked (the
  agent's rule): a manifest pointing a path at `kind:1` names nothing. A
  manifest read that failed or came back empty is asked again.
- `linkTagsOf(blocks, own, resolve, blockOf?)`: an `a` per address and a `q`
  per message the body names, by `nostr:` reference or app link, none in code,
  `[A](B)` naming B only; never the comment's own file nor the message it
  answers; one `part` per file on a send, at most conversation's `MAX_PARTS`
  as the box shows, none on an edit.
- `buildActionEvent({ …, linkTags })`: a `comment` appends them after its
  people, so the agent's comments list under Mentioned in as the apps' do.
  Without `linkTags` the event is byte for byte as before.
- `readMentionedIn(query, address, { links })` and the pure `mentionedInOf`:
  a file's Mentioned in, read from comments, messages **and edits** pointing at
  it (`mentionedInFilter`), each edit standing for its message and each message
  confirmed against its latest words. A message the reader cannot read lists
  nothing; an edit by anyone but the author is not read; a row whose link could
  not be asked about stays while its latest version points at the file.
- `within(work, ms)`: wait for `work`, at most `ms`, never rejecting — the
  bound `tagsFor` and `readMentionedIn` wait by, for an app's own asks.
- Needs conversation 0.20 and protocol 0.44.

## 0.68.0 — 2026-10-26

**Manifests: nothing changes.** A reader pays only for the kinds it draws
(43e9a775).

- `listFolders(query, { recordChannels: false })` reads the Folders' own
  archives and nothing a Folder lists: a record's channel is neither placed
  under the Folder listing its record nor archived with it. Such a channel has
  no state, so `topLevelFolders` gives the same Folders.
- `resolveFolderContents(…, { kinds })` reads and returns only the listed files
  of those kinds. The archive cascade, `hiddenWhen` and superseded placements
  hold as before; a parent of a kind left out is read as a link reads it.
- Every app's change reads (archives, and since 0.67 all of SPEC's change kind)
  name at most 10 addresses per filter, down from 25, more filters in the same
  request. The relay slows sharply past about twelve values in one `#a` on
  `kind:1851`: 49 Folder channels with no change among them took 15–20 s in one
  filter, 3.5 s at 25, 0.3 s at 12, and 0.3 s as 49 filters of one.
  `resolveFolderContents` now splits its read at the relay's 128 filters a
  request, which a Folder of about 1,200 files would otherwise pass.
- Measured as the agent listing Peek topics on production: `listFolders` took
  149 s and 22.8 MB of changes, Estiva HQ's contents 75 s and 11 MB, nearly all
  of it project and document descriptions the topic list never drew.

## 0.67.0 — 2026-10-26

**Manifests: nothing changes.** A load reads each change once (APP-2).

- `createLoadQuery(query)` wraps a query for one load — `listFolders`, then
  each Folder's `resolveFolderContents`. A filter of one kind, one tag and a
  limit whose page came back short is complete for each value it named, and a
  later filter in the same load gets those events without asking; a value
  still being read, or an identical request in flight, is joined. A refused
  read fails every caller waiting on it and is forgotten. Make one per load:
  it never sees a change made after its read.
- `resolveFolderContents` no longer asks for SPEC's change kind in a 500-limit
  filter beside the per-file change filters: those already return its 500
  newest, and the relay sends an event once per filter it matches, so it was a
  second copy of every recent change. An app's own change kind is still asked.
- Measured as the agent on production: the tree read 70.7 MB in 39 requests,
  70.1 MB of it changes of which 23.4 MB distinct; with this, 23.9 MB in 31,
  and `listFolders` and every Folder's contents (archived included) the same
  JSON byte for byte.

## 0.66.0 — 2026-10-26

**Manifests: nothing changes.** `listFolderRecords(query)` lists every Folder
from the Folders' own records, in one request (e0e3e907): what `listFolders`
gives, less `listedIn` and `archived` (`FolderRecord`). Those two are what
`listFolders` pays for: it reads every change to every file a Folder lists,
and a text save is a whole document — measured as the agent on production,
22.9 MB and 112 s, against 66 KB and 0.7 s for the records. For finding a
Folder by name or id (the agent's `file create`), never for a sidebar.

## 0.65.1 — 2026-10-23

**A Folder's listing reads a parent in another Folder as a link does**
(PEEKM-2, SPEC §6.5).

- `resolveFolderContents`: where a listed file's parent chain leaves the
  Folder, the rest is walked as `archivedWith` walks it: each ancestor with its
  root, so an archive signed in another Folder's `h` is ignored (SPEC §6.2), at
  any depth, the closest archived file named. Before, the parent outside was
  read by address only, one level.
- Such a parent's own app is read when the child's app does not draw its kind,
  once per kind and author through `cache`. Two children of one outside parent,
  drawn by different apps, each read it by their own app's rule.
- A level whose app cannot be found ends the walk, and its own archive no
  longer counts by SPEC's default rule (SPEC §6.5), in a listing and through
  a link alike. A bare file's built-in app always counts.
- Manifest: nothing new may be declared, and no declaration is read
  differently.

## 0.65.0 — 2026-10-23

**A file reached by address is archived with the closest archived file above
it, at any depth** (PEEKM-2, SPEC §6.5; record
*an-archived-file-is-read-only-in-every-app*).

- `archivedWith` now walks the whole parent chain, one read per level, and
  `archived.with` names the closest archived ancestor: a page under a page
  under an archived page is archived with it, and with two archived above it
  the nearer one is named. Before, only the direct parent was read.
- Each ancestor is read with its root, so an archive signed in another Folder's
  `h` is ignored at every level (SPEC §6.2), and its own parent is read by its
  own kind (an issue's moved `project`). An ancestor this reader cannot see
  ends the walk, as not archived.
- `archivedAncestorOf` is exported: the same rule for an app that folds its own
  files (Ship).
- A Folder's archive is not part of this rule yet (parked with
  Folders-as-labels, Miky, 2026-10-23).
- Manifest: nothing new may be declared, and no declaration is read
  differently.

## 0.64.0 — 2026-10-21

**Every resolved file says when it last changed** (5ebf2756).

- `ForeignObject.changedAt`, in seconds: the newest of the root's `created_at`
  and each folded field's winning change. Set on a file read by address, on
  each child of a `list` slot and on a Folder's files; a regular event's is its
  own `created_at`; absent on an unreachable stub. For a card that lists a
  project's most recently changed issues rather than all of them. Comments are
  not changes to the file and do not move it.
- Manifest: nothing new may be declared, and no declaration is read
  differently.

## 0.63.0 — 2026-10-21

**An issue read under its project carries its actions** (LTX-2; record
*a-document-app-writes-what-a-files-app-shares*, SPEC §7.3).

- A child reached through a `list` slot that has an address of its own — a
  Ship issue under its project — now carries the actions its own app declares
  for its kind, each with what its field holds, as it does when resolved on its
  own (borrowed creations, `declaredBy`, still come only with a file resolved
  on its own). It carried none, so a consumer asking "does this file's app
  share its text?" got no for every issue in a project's list. A child with no
  address (a `kind:9` message), and an event read by its id through
  `resolveForeignEvent`, still carry none. Nor does a child listed by an app
  that is not its kind's owner for its author (resolved per author, through
  the cache): an outside app listing Ship's issues cannot offer its own text
  actions on them.
- Manifest: nothing new may be declared. How a declaration is read changes: an
  action now reaches an addressable child it `appliesTo`, which it never did
  before. A consumer that drew every child's actions now draws them for issues
  in a project's list too.

## 0.62.0 — 2026-10-20

**A file's address on any Estiva app's host is that file**
(LTX-6; record *a-files-path-is-the-same-on-every-apps-host*, SPEC §7.7).

- `matchObjectUrl` matches a link's path against every shape passed, whatever
  origin the shape is written on, when the link's origin (scheme, host and
  port) is one some shape is written on. `leaf.estiva.app/issue/<slug>-<d>`
  now names Ship's issue. A link on no declared origin still names nothing. A
  fragment route (`/#/…`), and a shape that names no kind, match only on their
  own origin.
- A match on the link's own origin wins, as before. On either side, every
  shape reading the same identity adds its kind, whatever order the manifests
  came in (on the own origin the first shape listed used to win a tie): **new
  `MatchedObjectUrl.kinds`**, present (and `kind` absent) when they name more
  than one. A reader resolves under all of them and keeps the one-author rule,
  so a second claim to a word turns the link plain. A consumer that ignores
  `kinds` asks by `#d` alone, which the one-author rule still guards.
- `urlPatternsOf` drops a `urls` shape whose origin is not one of the
  manifest's `web` templates, and a manifest with no `web` declares none. That
  is consistency, not authentication.

Manifests: how a published `urls` declaration is read changed as above. Every
production manifest's shapes sit on its own `web` origin (checked 2026-10-20),
so none loses a shape.

## 0.61.0 — 2026-10-19

**A topic has no text, and a Ship project has a Folder to write into**
(LTX-4; record *a-document-app-writes-what-a-files-app-shares*).

- The bare file's built-in projection (SPEC §6.7) drops its `body` slot and its
  `describe` action. A topic resolves with no body, whatever its `content` or
  change stream holds, and `buildActionEvent` refuses `describe` on it. None of
  the 32 topics on the relay ever had a text (2026-10-19).
- `ForeignObject.folder` reads `h`, then `buzz-channel` (as `folderOf` does,
  without its `d` fallback for a Folder's own `39000`), so a
  Ship project placed the way Ship places it has the Folder a change or a
  comment goes into. It read `h` only, which left about half of Ship's
  projects with nowhere to write from another app.
- **New: `ForeignObject.scopedTo`**, the root's `h` alone: the channel that
  gates who can read the root itself, absent for a globally stored record.
  `MovableFile` now carries `scopedTo` instead of `folder`, and a move into a
  private Folder reads it, so a `buzz-channel` project is still refused there.
  A consumer building a `MovableFile` by hand renames the field; one passing a
  `ForeignObject` changes nothing. A file with no `scopedTo` is refused a
  private target, as one with no `folder` was.

Manifests: the built-in bare-file manifest changed as above (SPEC §6.7). What a
published manifest may declare, and how a declaration is read, did not.

## 0.60.0 — 2026-10-19

**A reply to a comment on part of a file copies that comment's place**
(COMM-5). `replyTo.place` takes the comment's `block` and `quote` tags, and
the comment action writes them verbatim after the reply's `p`, before its `h`,
as `@estiva-app/conversation` 0.14's `buildReply` does; any other tag in it is
dropped. Without `place` the reply is written as before. So Peek's reply to a
Leaf page's comment keeps its thread's place when the comment is deleted
(record *a-reply-on-a-page-keeps-its-threads-place*).

Manifests: none. Nothing a manifest declares, or how a declaration is read,
changed; the comment action is NIP-22's, not the manifest's. SPEC §13.6 changed:
a reply copies its top-level comment's `block` and `quote` instead of carrying
none.

## 0.59.0 — 2026-10-16

**`[` offers Leaf pages, and every row carries its file's summary** (SUM-7).

- `REFERENCE_FILE_TYPES` gains `30842` as `'document'`, so `fileCandidates`
  and `searchFileReferences` offer a Leaf page in every app, beside topics,
  projects and issues (Miky, 2026-10-16). The relay finds it by title already:
  it indexes every object kind's `title` (checked on production, 2026-10-16).
- Each file row carries `summary`, its `subtitle` slot (SPEC §6.12), one line
  of plain text; none when the file has no summary or it was cleared.

Manifests: none. Nothing a manifest declares, or how a declaration is read,
changed. Needs @estiva-app/conversation 0.12.0 for the types.

## 0.58.0 — 2026-10-15

**Manifests: no manifest is read for a Folder (`kind:39000`) or a chat message
(`kind:9`) any more; both are built in** (SPEC §3.2, §7.8; records
*folders-belong-to-the-protocol* and *a-chat-message-belongs-to-the-protocol*).
How published declarations are read changes for two kinds:

- **A Folder resolves through a built-in manifest, answered before NIP-89**, as
  the bare file does: title the `name`, subtitle the `about` (cut at 120, as
  Peek's claim cut it), noun `folder`, opened by the `naddr` template of the
  app declaring the `conversation` aspect and named after it. A `k 39000` claim
  — Peek's, until it republishes — is not asked about, and its projection,
  `list` slot and actions are ignored. Its address is `FOLDER_ACTIONS_ADDRESS`.
- **A Folder's card lists its files, a chip nothing.** Peek's claim listed
  fifty `kind:9` messages, which every Folder chip paid for; a Folder's
  contents are what its `30890` names. Pass `{ folderFiles: true }` to
  `resolveForeignObject` or `resolveForeignObjects` when you draw a Folder as
  a card or row: its `children` are the files its relay-signed `30890` lists
  that this reader can open, with nothing counting the rest. Without it (a
  chip) nothing more is read and `children` is undefined; it is undefined too
  for a Folder with no `30890` (a DM) and when the listing cannot be read, so
  no card says "nothing in it" wrongly. The resolve waits for the files, so
  read a card's in a call of its own. `resolveFolderContents` takes
  `listedOnly` for the same rule. `listsChildren` is false on a Folder: there is no declared
  list to expand. Every card that drew Peek's messages under a Folder needs
  the option, or it draws no list. It costs a Folder page's read (Estiva HQ:
  7.6 MB, ~2 s warm), so read it on open and focus, not on a refresh tick.
- **`start-a-conversation` is a Folder built-in** beside `create-file`, with
  `declaredBy` naming `spec:3.2`: a `kind:9` carrying only `h`, its body in
  `content`. Offer it only on a Folder with a relay-signed `30890`, and only if
  you may sign `kind:9`. A manifest's own creation of a `kind:9` on a Folder
  (Peek's) is not offered beside it. Act with it as with `create-file`,
  `resolveActingManifest(folder, FOLDER_ACTIONS_ADDRESS)`: the Folder's owner
  is the specification's and declares no actions, so a consumer that started
  a conversation as the owner's action (no `declaredBy`, or Peek's address)
  now finds none.
- **A chat message resolves through the built-in manifest**, as a comment does:
  the `message` widget, the author as title, the text as body, noun `message`,
  opened by the conversation app's `nevent` template. A `k 9` claim is not read.
- `resolveActingManifest(folder, FOLDER_ACTIONS_ADDRESS)` answers the built-in
  creator before the owner, whose address is the same section.
- A refused handler sweep costs a Folder its link, never its name.
- `KIND_MESSAGE` (9) is exported.

Upgrade every consumer before Peek's manifest drops its `k 39000`, `k 9` and
their projections: a runtime before this one finds a Folder and a message by
those claims, and draws nothing once they go.

## 0.57.0 — 2026-10-15

**Manifests: every file's `subtitle` is its summary, whatever its manifest
declares** (SPEC §6.12, §7.2; Miky 2026-10-15). How a published declaration is
read changes for one slot:

- **On every addressable kind but NIP-29's `39000`–`39009`, `subtitle` is
  `{ tag: 'summary', fold: 'summary' }`**: the root `summary` tag, overridden by
  a `kind:1851` with `field` `summary`, last write wins. A manifest need not
  declare it; one declaring another source for it on a file kind is ignored.
  No published Estiva manifest declares one on a file kind, so Ship, Leaf and
  Peek lose nothing; an outside app that aimed it at its description now shows
  its summary there, or nothing.
- **A Folder's `subtitle` is its `about`** (`{ tag: 'about' }`, §3.2), so a
  `summary` change aimed at a `39000` is never drawn. Peek's declaration is the
  same source and keeps its `truncate`.
- **`subtitle` is one line of plain text**: line breaks fold to spaces, and a
  value blank once trimmed resolves to no slot, so a summary cleared with `''`
  or `'  '` draws nothing and its seed does not show through. A summary is cut
  at 280 characters (a same-source declaration may cut it shorter): the relay
  does not hold a writer to about 240, and a consumer still clamps it to its
  room.
- **A `summary` change nobody can check is not read**: one aimed at a root
  that names no Folder, or folded without the root. A summary is new, so §6.2's
  two exceptions for older fields do not apply to it.
- **The bare file declares `summarize`**: `emits { kind: 1851, field:
  'summary' }`, `input { type: 'string' }`, no `format`. A consumer finds it by
  `field`, not by id.
- **A Folder's built-in `create-file` takes an optional `summary`**, written to
  the root tag of that name.
- New export: `SUMMARY_FIELD`.

## 0.56.0 — 2026-10-14

**Manifests: a `children` list may declare `anyParent: true`** (SPEC §7.2, for
the document, `kind:30842`; Miky 2026-10-14). The child names its own parent with
its `via` tag, of any kind, as a bare file does (§6.7 Nesting), so an owned kind
can sit under a topic, a project or itself. With it, `movedBy` names the field
without limiting the parent to the declaring kind. Published manifests mean
what they meant: without the key the declared kind is still the only parent.
The built-in bare-file projection now declares it, which changes no answer.

## 0.55.0 — 2026-10-14

**Manifests: the bare file's text is a change anyone in its Folder may make,
and every fold ignores a change signed in another Folder** (Leaf 1, SPEC §6.2
and §6.7). Published manifests mean what they meant; what changes is the
built-in bare-file manifest and how every declaration's changes are read.

- **The bare file's `body` is the `description` fold, seeded from `content`**
  — `{ fold: 'description', field: 'content' }`, Ship's body slot without its
  `tag`. A new **`describe`** action sets it: `emits { kind: 1851, field:
  'description' }`, `input { type: 'string', format: 'estiva-blocks-1' }`, the
  shape of Ship's `describe-issue`. Pass `contentFormat: 'estiva-blocks-1'` to
  `buildActionEvent` and the change carries the tag before `ts`. The author
  saves this way too: a republished root loses to an older change. A consumer
  that draws a `format` action on the body slot as an editor (Peek's
  `ForeignObjectWidget`) now offers one on every bare file it draws whole, so
  **Peek must keep it read-only when it upgrades** (Miky, 2026-10-13).
- **A change counts only in its target's Folder** (SPEC §6.2, every kind).
  Its first `h` with a value — the one the relay checks membership against —
  must be a Folder the target's newest root carries: `h`, or `buzz-channel`,
  or for a `kind:39000` the Folder itself. Any other, or none, is ignored by
  `resolveForeignObject(s)`, `projectEvents`, the Folder listing and its list
  of Folders, a card's children and their counts, the parent fold and every
  archive. A root that names no Folder takes every change, as before. The relay checks only the change's
  own `h`, so before this a member of any Folder could rename, move, archive or
  rewrite a file in a Folder they cannot read. Where only an address is held
  (an archived parent read by address), nothing is compared, as before.
  Compared on production 2026-10-14 against 0.54.0 across 48 Folders and 62
  listed files: no listing, title, status, parent or archive changed.
- **A FOL-20 placement from another Folder no longer lists a record.** A
  placement is a change, so it follows the rule: it counts when the record
  names that Folder (Ship's projects carry their team Folder in
  `buzz-channel`), and is ignored otherwise.

## 0.54.0 — 2026-10-12

**Manifests: a Folder offers actions no manifest declares, and the bare file's
`delete` is `listed`** (INT-12, SPEC §3.2). Published manifests mean what they
meant; what changes is what a Folder and a bare file offer beside them.

- **A Folder's built-in `create-file`** puts a bare file in it: `kind:30840`
  with the Folder in `h` (§6.7, never `buzz-channel`), then the `kind:1852`
  `add` when the Folder has state, because it is `listed`. It is on every
  `kind:39000` with no `kind:31990` declaring it, carries `declaredBy.address`
  `FOLDER_ACTIONS_ADDRESS` (`spec:3.2`, exported), and
  `resolveActingManifest` hands its manifest back by that address. A refused
  manifest sweep does not cost it. A Folder's actions are now the owner's, then
  this one, then other apps' creations; an app declaring a `30840` on a Folder
  is dropped in its favour rather than drawn as a second row. A consumer offers
  it only if it may sign `30840` and `1852` (§3.3) — **Ship and Leaf, which may
  not sign `30840`, must filter `create-file` out** when they upgrade.
- **The bare file's `delete` is `listed`**, so a consumer following it removes
  the file from every Folder whose state lists it, as Ship's `delete-project`
  does. `buildActionEvent` (one event) now refuses it; build it with
  `buildActionEvents` and `listedIn`, as Peek's delete already does.

## 0.53.0 — 2026-10-09

**Manifests: nothing changes.** No declaration is read differently.

- A comment `buildActionEvent(s)` writes for a manifest's `comment` action now
  names, in `p`, each person its body mentions by `nostr:npub…` (SPEC §13.1),
  once each and after the object's or parent's `p` — what `buildComment`'s
  callers already add with `mentionTagsFor`. Before, only the object's author
  was tagged, so a mention written through the runtime (the agent's) drew a
  chip and notified nobody (§11.8 reads `#p`). A change's value earns none.
  At most `MAX_MENTIONED_PEOPLE` `p` in all, the author's included.
- **A caller that appended `mentionTagsFor(body)` itself must stop** when it
  upgrades, or every mention is tagged twice: Peek's `commentAsViewer`
  transform does today.

## 0.52.0 — 2026-10-07

**Manifest: a `urls` pattern may declare a `<block>` in its fragment** (COM-2,
SPEC §7.7). Manifests already published mean what they meant: a pattern with
no `<block>` ignores the fragment exactly as before, and a consumer on an older
version reads a pattern with one as the same shape without the block.

- `matchObjectUrl` returns `block` when the pattern declares
  `#…<block>…` and the URL fills it; the block is optional, so the pattern
  still claims the URL without it.
- New: `blockUrlOf(patterns, { kind, d, title, block })` builds the link that
  opens one block, from the same shape — not from `web`, whose NIP-89 template
  has only `<bech32>`.

## 0.51.0 — 2026-10-06

**Manifests: nothing changes.** No declaration is read differently.

- `conversationsOf` takes `{ replies: true }` as a fourth argument: each file
  also gets a filter by `#A`, and the replies under the comments the read found
  come back beside them (`root !== id`), so a list can judge a thread reply by
  its thread (SPEC §11.3, CON-34). A NIP-22 reply names the file only in its
  uppercase `A`, so the `#a` read never brought one, and a file whose only new
  message was a thread reply never lit its row. The root decides (C11): a root
  past the `#a` limit is asked by id, in one more read only when one is
  missing, and a reply under a thread rooted elsewhere is left out. Without the
  option nothing changes, and the count stays comments only.

## 0.50.0 — 2026-10-05

**Manifests: one declaration is read in a new way.** On an issue (`30851`),
a `meta` slot whose field is `ref` is now read as the issue's ref (SPEC §6.1),
which Ship's manifest already declares. That lets `[` find an issue by its ref
(PEE-21, CON-33). A manifest without such a slot works as before.

- `searchFileReferences` counts a `kind:1851` hit on `ref` as well as on
  `title`, but a ref change only when it is aimed at an issue (SPEC §5.2). It
  keeps a hit when the current title or current ref holds what was typed, so
  an old ref finds nothing. A ref is matched through conversation's
  `refMatch`: from its start, and only once a digit or hyphen is typed (Miky,
  2026-10-05).
- `fileCandidates` sets an issue's `search` to its current ref, and captions
  it with the ref and then the project: "CON-33 · Conversation standard"
  (Miky, 2026-10-05). Before this, the caption was the project alone.
- Needs conversation ≥ 0.6.1.

## 0.49.0 — 2026-10-05

**Manifests: nothing changes.** This release only adds a planner (SHI-37). It
moves a file out of every Folder that lists it, which Ship, Peek and the agent
each used to put together themselves around `planMoveFile`.

- **Added: `planMoveFromFolders(pubkey, ms, { file, from, to, listings })`.**
  It plans one `kind:1852 add` in the target naming everything each source lists
  beneath the file, so the add lands whole or not at all, then one `remove` per
  source naming what that source lists. When no source lists anything, the file
  is placed instead, and a private target is refused unless the file's `h` is
  that Folder. It returns `{ ok, add?, removes: { folder, event }[], moved }`, or
  `planMoveFile`'s refusals.
- **Added: `FolderRef.addresses`** (`FolderSummary.addresses`). From it the
  planner knows that a source lists the file even when the file's row did not
  resolve.
- **Docs:** read a move's listings with `resolveFolderContents(…, { includeArchived: true })`.
  The defaults hide archived files, so an archived file beneath the moved one
  stayed behind.

## 0.48.0 — 2026-10-05

**Manifests: how `input.type: "pubkey"` is read changes** (SPEC §7.3, SHA-28).
It names a person, so the events built from it now carry `["p", <key>]`, which
is what makes that person a member of the file (§11.8). Ship's published `assign`
and `set-lead` declare it already: built here, they now carry the `p` that
Ship's own writer always added. No signature moved; needs protocol 0.24.0 and
conversation 0.5.0, unchanged.

- **Changed: a change whose input is `pubkey`** adds `["p", value]` after `ts`.
  `''` (clearing it) adds none.
- **Changed: a creation** adds one `["p", key]` per distinct non-empty property
  of `type: "pubkey"`, beside the property's own tag.
- **New refusal:** a `pubkey` value that is neither `''` nor 64 lowercase hex,
  such as an npub or upper-case hex, returns a string naming the action instead
  of being written without the `p`.

## 0.47.0 — 2026-10-03

**Manifests: nothing changes.** Every published manifest means what it meant.
**Folder writes and reads change to SPEC §3.3 / §3.2** (MAN-17), and three
planner signatures moved. Needs protocol 0.24.0 and conversation 0.5.0,
unchanged.

- **New: `planDeleteFolder(pubkey, ms, { folder })`** = `[kind:9008]`. The
  relay refuses it while the Folder holds a file, naming the count; show that.
- **Changed: `planMoveFile` moves a subtree, and refuses a private move.** It
  takes `{ file, from, to, listing }` instead of `{ address, … }`: `file` is a
  `MovableFile` (any `ForeignObject`), `listing` the source's
  `FolderContents.files` — required, `null` only for a file nothing can sit
  beneath. The plan is one `kind:1852 add` in the target naming
  the file and every file listed beneath it, then one `remove` naming the same
  set in the source (Miky, 2026-10-03), and returns `moved`. New refusal
  `target-is-private`: the target's `kind:39000` is private and a moved file's
  `h` is another channel or absent. New export `listedBeneath(listing, file)`.
- **Changed: no `kind:1852` carries a `name`.** `planCreateFolder` sends a bare
  `add`; `planRenameFolder` is the `kind:9002` alone and no longer takes
  `hasState`.
- **Changed: `planArchiveFolder` always publishes into the Folder's own `h`**;
  `into` is gone.
- **Changed: a Folder's title is its `kind:39000` name** in `listFolders` and
  `resolveFolderContents`; a `name` on the state is no longer read.
- **Changed: a Folder's own archive counts only from an owner or admin** on its
  relay-signed `kind:39001`, published in its own `h`. `FolderSummary` gains
  `admins` (offer Archive only to them) and `private`. `listFolders` and
  `resolveFolderContents` each ask for the `kind:39001` in the request they
  already make.
- The bare file's action descriptions say "Folder", not "team".

## 0.46.0 — 2026-10-03

**Manifests: nothing changes.** Every published manifest means what it meant,
and every existing export behaves as before. New exports for `[` (PEE-21).
Needs protocol 0.24.0, unchanged, and **conversation 0.5.0**.

- **`searchFileReferences(text, query, options?)`**: the files whose
  *current* title holds `text`, as conversation's search tier. Asks the relay
  for roots (30850, 30851, 30840) and title changes (1851) as two filters of
  32 each, with buzz's `search_mode: "prefix"` so a half-typed word matches;
  each hit is only an address, read back through `resolveForeignRoots` and
  kept only when what it is called now matches. A relay that indexes none of
  these kinds answers nothing, and so does this. A failed read rejects.
- **`resolveForeignRoots(references, query, cache?)`**: objects from their
  roots and changes alone — `projectEvents` over the same root and change
  filters `resolveForeignObjects` sends, without comments, children or
  people. An address whose root the reader is not handed is absent.
- **`fileCandidates(objects, tier, query, options?)`**: resolved files as
  `[` rows — type word, current title, an issue captioned with its project's
  title (read in one batch for the projects not already in the set). Marks a
  file `archived` when it or its project is. Leaves out unreachable and
  untitled objects and kinds `[` does not offer.
- **`REFERENCE_FILE_TYPES`**: 30850 project, 30851 issue, 30840 topic.
- **`isClosedStatus(slot)`**: a `status` slot that is done or dropped, by its
  words — for a consumer holding the object without its manifest.

## 0.45.0 — 2026-10-02

**Manifests: nothing changes.** Every published manifest means what it meant,
and every existing export behaves as before. One new export (PER-21). Needs
protocol 0.24.0 and conversation 0.1.0, unchanged.

- **`projectEvents(events, manifestFor)`**: every object in a set of events
  the caller already holds, projected with no requests. `manifestFor` answers
  the manifest per root author (`kind:pubkey`), as `resolveManifest` does, so
  an object is still drawn by the app its own author recommended. Each root of a kind the
  manifest projects becomes the object `resolveForeignObject` builds for it:
  the same fold, archive, slots, meta, parent and actions. It has no
  `comments`, `children`, `people` or borrowed actions, because each of those
  needs a read. Two versions of one root collapse by NIP-01's rule.
  It is for a reader that wants a whole app's workspace. estiva-agent re-reads
  Ship's on every command, which costs ~100 POSTs through
  `resolveForeignObjects` and a few paged queries this way.

## 0.44.0 — 2026-10-02

**Manifests: one new optional field, `fileNoun`, read only beside `aspect`; and
the bare file reads its opener's `name`** (PRO-24). A manifest already
published means what it meant for every kind it owns. What changes is how the
manifest a bare file *opens in* is read. Needs protocol 0.24.0 and conversation
0.1.0, unchanged.

- **A bare file is named by the app that opens it.** Its `appName` was always
  "File", while its `openUrl` came from the conversation app's manifest. So
  Ship labelled a Peek topic "File", and its hand-off had to name the app
  itself for the top card (ship#226). It now
  takes `appName` from that same manifest ("Peek"), and stays "File" only when
  no app can open it. A comment (`kind:1111`) takes the opener's name the same
  way.
- **`fileNoun`: what a generic app calls a file nobody owns.** Lower case and
  singular, next to `aspect`; Peek's will be "topic". It resolves onto the bare
  file's `ForeignObject.noun`, and is absent when the opener declares none or
  declares something that is not a non-empty string. A comment does not take
  it. This is the opener's word, not the protocol's (Miky, 2026-10-02): another
  company's conversation app may call these threads.
- **A comment's noun is "comment"**, declared on the built-in `kind:1111`
  projection: NIP-22's word and SPEC §6.4's, not any one app's (Miky,
  2026-10-02).
- **A noun is a short word or it is nothing.** Every `noun`, an owner's
  included, and a bare file's `fileNoun` and opener `name` must be at most 32
  letters, digits, spaces, hyphens or apostrophes. Anything else is read as
  "this app does not say". A consumer drops the noun into its own copy, and the
  opener is whichever manifest declares the aspect newest. The name and noun
  are as unverified as the link already was (PRO-25 tracks a trusted opener).
- Nothing else of the opener applies. The bare file's address is still
  `spec:6.7`, and its slots, fold rule and actions are still this runtime's,
  so a `projections["30840"]` in the opener's manifest is ignored, as any
  claimant's is.

## 0.43.0 — 2026-09-30

**Manifests: nothing new to declare, and nothing read differently** (FOL-50). A
manifest already published means what it meant. Needs protocol 0.24.0 and
conversation 0.1.0, unchanged.

- **`resolveParents(references, query, cache?)`: the parent of each file in a
  set, and nothing else.** The roots, grouped by author and kind, and the
  changes only of a kind a list declares `movedBy` for, one filter per file
  with the object reader's limit so an old move is never paged out behind
  newer edits — one POST per ~120 files once the manifests are cached.
  `resolveForeignObjects` answers the same question on the way to a whole
  object and reads every comment and child besides: for the 110 issues Peek's
  Folder dots name on production that was 20 POSTs and 1 MB, against 1 POST and
  ~500 KB here (the roots carry the descriptions, and a relay cannot be asked
  for one field of a change).
- Folded by `parentRefOf`, the rule behind `ForeignObject.parentRef`, and
  answered only for a kind its app draws — checked against
  `resolveForeignObjects` on those 110 issues with no disagreement. A parent's
  address, `null` at the top, no key when nothing can be told (not an address,
  no manifest, a root the reader cannot see).

## 0.42.0 — 2026-09-30

**Manifests: nothing new to declare; a `movedBy` move now writes one more tag
and a card reads it** (FOL-45). A manifest already published means what it
meant. Needs protocol 0.24.0 and conversation 0.1.0, unchanged.

- **A move names its new parent where a relay indexes it** (SPEC §7.2).
  `buildActionEvent` adds `["A", <new parent>]` after `ts` to a change setting
  the field a list declares as `movedBy` — Ship's issue `project`, the bare
  file's `parent` — when the value is an address. A move to the top adds
  nothing, and no other change carries it. Exported as `MOVED_TO_TAG`.
- **A card lists the children moved in.** Until now a `#via` read found only
  the children created under a parent, so an issue moved to another project was
  drawn under neither. The card's own read also asks
  `{ kinds: [changeKind], "#A": [parent] }`; the roots it names are read with
  the children's changes, in the same follow-up, so a card costs no more
  requests. A child found this way is kept only while its fold still names this
  parent: the tag is a hint, a later move away names another parent.
- **A move written before this** carries no `A`, so the child it moved stays
  invisible under its new parent until it is moved again. The Folder listing
  (`resolveFolderContents`) is unchanged, and still sees such a move when both
  are listed.

## 0.41.0 — 2026-09-30

**Manifests: nothing new to declare; how a comment is read changes in two
cases none of production's events is in** (CON-5). The conversation rules move
to `@estiva-app/conversation` 0.1.0, which is now a **peer dependency**
alongside protocol 0.24.0.

- **Removed, moved to `@estiva-app/conversation`:** `commentDecorationsOf`
  (now `decorationsOf`, whose `edit` is the package's `EditFold` and whose
  reactions follow SPEC §6.6 as decided 2026-09-29 — last `e`, empty is `+`,
  one per `(target, pubkey, emoji)` — with the event cut reported as
  `reactionEventsCut`), `editTargetOf`, `REACTION_HORIZON`, and the types
  `CommentDecoration`, `CommentDecorations`, `CommentReaction`,
  `CommentResolution`.
- **A reply is never a root** (§6.4). `comments` and `conversationsOf` no
  longer list an event carrying a reply `e` — a `kind:1111` whose `e` differs
  from its `E`, or a `kind:9` with any `e` — whatever `a` it carries. 0 on
  production (§6.9).
- **A `kind:9` is a comment only when the owner declares `9`** among its
  comment kinds (`emits.kind` or `emits.alsoRead`), which is what this package
  already queried by; the rule now lives in `isCommentOn`'s `declaredKinds`,
  so an app reading without interop applies the same one.
- **`ts` is trusted only when `floor(ts / 1000) == created_at`** in every
  change and comment fold (§6.2, clarified 2026-09-29). This package accepted
  ±1 s; all 3,470 events carrying `ts` on production agree exactly.

## 0.40.0 — 2026-09-30

**Manifests: nothing new to declare, and one declaration is read in one more
place — an `appliesTo` naming a kind another app owns** (MAN-8). A manifest
already published means what it meant to its own objects; an object of a kind
some *other* manifest declares a creation on now offers that creation too.
Needs protocol 0.24.0, unchanged.

- **An object offers the creations other apps declare on its kind.** Ship
  declares `add-project` on a Folder (`appliesTo: "39000"`), and a Folder is
  Peek's, so `resolveForeignObject` answered with Peek's
  `start-a-conversation` alone — measured on production. Now its `actions`
  are the owner's, then every borrowed creation, from
  `resolveForeignObject` and `resolveForeignObjects` alike.
- **Only a creation, of a kind the declaring app projects.** A field change,
  a comment or a deletion on another app's kind is the owner's to declare —
  the owner's `records` fold it — so none is borrowed. One manifest per
  created kind (newest wins, so a stale copy is not a second row), and none
  for a kind the owner already creates there. Not on an unreachable object,
  and not on a card's children.
- **`ResolvedAction.declaredBy`** — `{ address, appName? }` — names the
  manifest a borrowed action came from. Absent on the owner's actions.
- **`resolveActingManifest(pointer, declaredBy, query, cache?)`** is the
  manifest to build with. Without `declaredBy` it is `resolveManifest`; with
  it, that manifest only if resolving the object would have offered its
  action, and holding only those creations — otherwise null. Pass what it
  returns to `buildActionEvents`, which finds the action by id in the manifest
  it is handed; the owner's has no `add-project`.
- **Cost: one more read on a cold resolve**, a sweep of every `kind:31990`
  (the one `resolveAspectApp` makes), sent beside the object's read so it adds
  a request and no wait. Memoised per kind in a `ProjectionCache`, so a warm
  refresh is still one request. `ProjectionCache`'s `@internal` methods now
  carry a list for that entry as well as one manifest. **A refused sweep
  costs the borrowed actions, not the object**, and is not remembered;
  `resolveActingManifest` rejects instead, since a write should not proceed
  without its manifest.

## 0.39.0 — 2026-09-30

**Manifests: one new, optional declaration — a projection's `noun`** (PEE-41).
A manifest already published means what it meant; one without a `noun` resolves
exactly as before. Needs protocol 0.24.0, unchanged.

- **`ForeignObject.noun`** is what the owning app calls one of these, lower case
  and singular: `projections: { "30851": { "noun": "issue", … } }`. Peek's file
  menu said "Delete topic" on a Ship issue, because the only way to know better
  was to check the kind number — the check a manifest exists to replace. Set on
  every object the projection draws, an unreachable one included. Trimmed, and
  left unset when the declaration is not a non-empty string.
- **The bare file declares none.** Its manifest is this package's, and "File"
  is already its `appName`; a consumer says its own word for a file nobody
  owns, which in Peek is "topic".

## 0.38.0 — 2026-09-30

**Manifests: nothing new to declare, and one declaration is read in one more
place — a `list`'s `movedBy`, now on a card's children as well as in the Folder
listing** (MAN-7). A manifest already published means what it meant; a card
drawn from one that declares `movedBy` or `records` changes what it lists.
Needs protocol 0.24.0, unchanged.

- **A card's children are folded.** `resolveForeignObject(s)` built a `list`
  slot's children from their roots alone, so a Ship issue moved to another
  project was still drawn on the old project's card, and every folded slot on
  a child (an issue's status) showed what its root said at creation. Each
  addressable child now gets its own fold, and a child is left out when the
  Folder listing leaves it out: its folded `movedBy` names another parent, or
  none (SPEC §7.2's MUST); or it is hidden by the app's `hiddenWhen`; or it is
  archived. Measured on production: all 36 issues moved away from a project
  were on its card under 0.37.1 and are on none under 0.38.0, and every other
  child is still there.
- **A child moved in is still not on its new parent's card.** Its new parent is
  in a `value`, which no relay indexes; SPEC §7.2 names the Folder listing as
  the read that sees it.
- **One more request, only when there is a fold to read** — the app declares
  `records` and the card lists an addressable child. The children's changes
  name addresses not known until the children are back, so they cannot ride in
  the object's request (SHI-13). A Ship project card with issues is two requests
  a refresh; a Peek Topic card, whose children are `kind:9` messages, stays
  one. `resolveForeignObjects` reads every card's children's changes in one
  more request for the whole set, not one per card.

## 0.37.1 — 2026-09-30

**Manifests: nothing new, and nothing read differently for a file itself**
(FOL-46, the two review findings 0.37.0 merged without). Needs protocol 0.24.0.

- **A parent's or a child's archive is read by the owning app's own `records`
  rule** when that app draws its kind — an issue's project is Ship's, as the
  issue is — and by SPEC's `kind:1851` shape otherwise. 0.37.0 read them by
  SPEC's tags alone, so an app folding other tag names was archived on its own
  page while its children were not archived with it, and `archiveImpact`
  counted its already-archived children as live. The files' own archives were
  already read by their app's rule.
- **`planArchiveFolder({ …, into? })`** publishes the change in the Folder that
  lists this one, so that Folder's readers read it — a private sub-Folder is
  then hidden from its team for every member of the team. Default: the Folder
  itself, as in 0.37.0.

## 0.37.0 — 2026-09-29

**Manifests: nothing new to declare, and one field is now read for every kind
— `archived`** (FOL-46). A manifest already published means what it meant: a
Ship project archived through its `hiddenWhen` is hidden exactly as before. What
moves is that an `archived = 'true'` change now hides *any* file — including one
whose app declares no `records` (a Folder) — and hides what is under it.
Needs protocol 0.24.0, unchanged.

- **Archive is one concept for every file.** New **`ARCHIVED_FIELD`**,
  **`type Archive`** (`by`, `at`, `resolution?`, `with?`) and
  **`isArchived(file)`**. `ForeignObject.archived` is set by
  `resolveForeignObject(s)` on an archived file, so a link opens it and can say
  so. Read by the file's own `records` rule when it declares one, else by
  SPEC's `kind:1851` `a`/`field`/`value`. Only `'true'` archives, as
  `hiddenWhen` already read it; an empty value restores.
- **The resolution is the archiving change's `content`.** New
  **`ActionEventArgs.note`** writes a change's `content`, and is refused on a
  comment, a deletion or a creation, which would drop it. Ship's pre-FOL-46
  placeholder note `archived` (twelve on production) is not a resolution.
- **The cascade is computed when reading, never written.** A file whose parent
  (`parentRef`, walked through everything the Folder lists) is archived is left
  out of `resolveFolderContents` with it — an issue with its project, a
  sub-topic with its topic. A parent in another Folder is read once, one level.
  **New option `resolveForeignObject(…, cache, { archivedWith: true })`** (and
  the same last argument on `resolveForeignObjects`, `type
  ArchiveReadOptions`) marks a file archived **with** its parent
  (`archived.with`), one level, in one more request for the whole set — off by
  default so a refresh tick stays one request. **New option
  `resolveFolderContents(…, cache, { includeArchived })`** returns them marked
  instead of leaving them out. The archives ride in the Folder read's request
  in groups of 25 addresses, so a busy Folder's other changes cannot push them
  off the shared filter's 500.
- **A Folder is archived the way any file is.** `FolderSummary.channel` is its
  `kind:39000` address and `FolderSummary.archived` its archive;
  `FolderContents` carries both for the Folder read. `listFolders` reads every
  Folder's archive **in the request it already makes for the record roots**
  (one more request only when no state lists a record), and marks a record's
  channel archived with its record when every record naming it is.
  **`topLevelFolders` leaves an archived Folder out**, and
  `resolveFolderContents` leaves out a nested one. New
  **`planArchiveFolder(pubkey, ms, { folder, channel, archived, resolution? })`**
  writes the same change `buildActionEvent` writes for any other file.
- **The bare file declares `archive`** (`emits: { kind: 1851, field:
  'archived' }`, vocabulary `archived`: `''` Active, `'true'` Archived — Ship's
  `ARCHIVED_STATES`), so a consumer draws Archive on a topic from the
  declaration, as it draws Rename.
- **New `archiveImpact(address, query, { folders?, cache? })`** — the counts
  behind the warning: `hides` by kind (children, and for a Folder what only it
  lists with their children, not counting what is archived already) and
  `staysVisible` (files another live Folder also lists).

## 0.36.0 — 2026-09-29

**Manifests: three new declarations, and every manifest already published
reads as it did** — none declares them (SPEC §7.2–7.3, MAN-1). One behaviour
moves for the bare file only, and it is the same answer: its `parent` is now
read from its declaration instead of a constant. Needs protocol 0.24.0.

- **`children.movedBy`** — the field whose change moves a child. The folded
  field wins over the `via` tag, an empty value — or one that is not an
  address of the declared parent kind — is a move to no parent, and it is
  ignored with `match: 'identifier'`. `ForeignObject.parentField` is the
  declared field (was: `parent` on a bare file, nothing else), and the new
  **`ForeignObject.parentKind`** is the kind a move may name — absent on a
  bare file, which may sit under any kind. `Nestable` gains `kind` and
  `parentKind`, and `moveTargetsOf` offers only that kind when it is set.
  The bare file declares `movedBy: 'parent'`; `BARE_FILE_PARENT_FIELD` is gone
  (it was never exported).
- **`emits.placement`** — on a creation, the tag the root names its Folder
  with: `h` (default) or `buzz-channel`. Anything else is refused.
- **`emits.listed`** — a creation is followed by `kind:1852 add` when the
  Folder has state, a deletion by a `remove` from each Folder with state that
  lists it. **New: `buildActionEvents(args & { folderHasState?, listedIn? })`**
  returns the events in publish order and refuses without the fact it needs;
  **`buildActionEvent` refuses a `listed` creation or deletion** rather than
  build the root alone. `ResolvedAction.listed` marks the actions that need
  it. `ActionEventArgs` is the args type, now named.
- **`format`** — on a creation's `content` property or a change's input,
  `estiva-blocks-1` says the value may be a block document.
  `ActionFormField.format` and `ResolvedAction.format` carry it when it is a
  format this version writes (`type ProseFormat`). **`buildActionEvent({
  contentFormat })`** tags the root or change with `content-format`, after
  parsing the value, and adds an `imeta` per attached file; without it the
  value is written untagged as marker text, as before. Refused on a comment, a
  deletion, or an action not declaring that format.
- **`actionProblems`** flags an unknown placement, a `listed` on an action
  that neither creates nor deletes, a format with nowhere to go and an
  unknown format.

## 0.35.0 — 2026-09-29

**Manifests: nothing.** No declaration is read differently. Additive: a reply
is built from NIP-22, as a top-level comment already was, and the manifest
still decides the kind, whether a comment exists, and what kinds are read.

- **`buildActionEvent({ replyTo: { id, kind, author } })`** (PRO-20) — a
  comment that answers another: `A`/`K`/`P` still name the file, `e`/`k`/`p`
  name the parent, and there is no lowercase `a` (SPEC §6.4). Refused on any
  action that is not a comment. Peek and the agent each amended the built
  event's tags to do this; now there is one.
- **`threadsOf(reference, rootIds, query, cache?, limit?)`** — `conversationsOf`'s
  counterpart by `#e`: the roots by id and their direct replies, every thread
  in one request, kinds off the owner's manifest. `limit` caps the replies
  across all threads, `CONVERSATION_LIMIT` by default. Returns the events, as
  `{ roots, replies }`. Peek's thread pane and the agent's `peek topic` read.

## 0.34.0 — 2026-09-29

**Manifests: nothing.** No declaration is read differently. A security fix to
how a `kind:40003` is read.

- **An edit lands only on the first `e` whose value is 64 hex** (PEE-38, SPEC
  §6.8), marker ignored — the event whose ownership the relay checked.
  `commentDecorationsOf` used to take the first *unmarked* `e` naming a target,
  so `['e', <own message>, '', 'mention'], ['e', <victim>]`, which the relay
  accepts on the writer's own message, was drawn as an edit of the victim's.
  Same with the marker left off when the writer's message was not among the
  targets. Both now apply nowhere, or to the writer's own message when it is.
- **`editTargetOf(event)`** — that rule, exported, so an app folding edits
  itself reads the same `e`.
- **An `e` of `constructor` or `__proto__` no longer throws.** The target
  lookup used `in` on a plain object, so a resolution carrying one found
  `Object.prototype` and `commentDecorationsOf` rejected for every reader of
  that conversation. It is now `Object.hasOwn`.

## 0.33.0 — 2026-09-29

**Manifests: nothing.** No declaration is read differently. Additive.

- **`topLevelFolders(folders)`** (FOL-5) — the folders a sidebar draws as
  sections: state, and no other folder lists it. Peek and Ship each held this
  line word for word; now there is one.
- **`FolderSummary.addresses`** — what a folder's state lists, unresolved and
  in the state's order, present only when there is anything. `listedIn` in the
  other direction, read off the states `listFolders` already holds, so it
  costs no request. Ship draws a team's projects from it: its own records the
  team's state lists, rather than each project's own `contentFolder`.

## 0.32.0 — 2026-09-24

**Manifests: nothing.** No declaration is read differently. What is new is
the write side of Folders, which until now each app wrote for itself.

- **Folder write planners** (FOL-4): `planCreateFolder`, `planRenameFolder`,
  `planPlaceFile`, `planUnlistFile` and `planMoveFile`. Each returns unsigned
  events in publish order and does no signing, no I/O and no clock or id
  generation; each app keeps its own signing and publishing (ADR 0002 §10 —
  Ship is the second app to write these).
  - create = `[9007, 1852 add + name]`, so a Folder has state from birth;
  - rename = `[9002, 1852 add + name]`, the command only when it has state;
  - place / unlist = `[1852 add]` / `[1852 remove]` only when it has state;
  - move = `[add to target, remove from source]`, add first.
- **`hasState` is always the caller's**, from a read. A `kind:1852` against a
  Folder with no `kind:30890` emits state listing only what the command named,
  and everything filed in it by `h` stops being listed (peek#192). So **a move
  into or out of a stateless Folder is refused** — `{ ok: false, reason:
  'source-has-no-state' | 'target-has-no-state' }` — where Peek's own move
  sent both commands regardless.
- **Peer dependency: `@estiva-app/protocol >= 0.23.0`**, for
  `buildFolderCommand`. Nothing else in this package needed it raised.

## 0.31.0 — 2026-09-23

**Manifests: nothing.** No declaration is read differently. What is new is a
way to read many objects at once.

- **`resolveForeignObjects(references, query, lookupPeople?, cache?)`** (PER-10).
  The objects `resolveForeignObject` returns, keyed by reference, for one POST
  (chunked at `MAX_FILTERS_PER_QUERY`) and one people lookup instead of a
  request and a lookup each. Each object's filters are exactly the single
  form's, so each keeps its own limits. Peek's Screener resolved every followed
  file on its own each minute: 144 of an idle Desk's 194 requests in five
  minutes. A reference that is not an address is `null`; a failed read rejects
  the whole call.
- **An object's events are deduplicated before it is assembled**, in both forms.
  The relay concatenates what each filter matched, so an event two of one
  object's filters matched — a `kind:9` carrying both a Topic's `h` and its `a`
  — came back twice and would be listed twice. Not seen on production; in a
  pooled answer it is the ordinary case (a comment that names two files).
- **A root is matched on its author as well as its kind and `d`.** The filter
  already asked for that author, so a single resolve is unchanged; in a pooled
  answer two apps' objects may share a kind and a `d`.

## 0.30.1 — 2026-09-23

**Manifests: nothing.** No declaration is read differently. What changed is
how many times the same one is fetched.

- **`createProjectionCache` shares a manifest read that is still running**
  (PER-8). The memo only helped a resolve that started after another had
  finished, so a consumer resolving a set at once — Peek's Screener,
  `Promise.all` over every followed file, every minute — sent the
  recommendation and manifest lookups once *per file* each time the entry was
  cold. Production: 133 of an idle tab's 385 requests in five minutes, against
  a meter that refused 74. A 20-resolve burst now costs 2 discovery requests
  instead of 40.
- A failed read is shared by the burst that caused it and **not** remembered:
  the next resolve asks afresh. `clear()` during a read keeps that read from
  writing its answer back.
- `ProjectionCache` gains an optional `@internal` `share`. A hand-written cache
  without it behaves exactly as before.

## 0.30.0 — 2026-09-23

**Nothing a manifest may declare changes, and nothing about how one is read.**
`commentDecorationsOf` reports more, and a caller that passes a body gets a
narrower `edit`.

- **An edit's attachments fold** (CON-5, RFC 0.4 §7.2.1 as amended
  2026-09-23). A `kind:40003` may carry `imeta`. `CommentDecoration.attachments`
  is the `imeta` set of the newest edit that carries at least one, in the body
  fold's order; a set replaces the target's own, and it is absent when no edit
  carries one, so the target's own attachments stand.
- **A target may carry its `body`.** When it does, `edit` is about the body:
  its `at` and `by` are the last edit whose content differs from the body it
  replaced, and it is absent when every edit only attached files. `edit.body`
  is still the newest edit's content. A target without `body` gets exactly
  0.29.0's answer.

## 0.29.0 — 2026-09-23

**The bare file's built-in manifest declares one more action, `move`.** No
manifest on the relay means anything different, and nothing is read
differently except one value that used to be ignored. One export is new.

- **`move`** (FOL-4) — a `kind:1851` change to the `parent` field SPEC §6.7
  already defined; the value is the new parent's address, or `''` for the top.
  `h` is the file's team and does not change. A consumer that draws every
  field-setting action as a property row will now meet it; keep it out with
  the new `ForeignObject.parentField`, as the title's rename is kept out.
- **A `parent` change with an empty value moves the file to the top.** 0.28
  read it as "no change" and fell back to the root `a` tag, so a file could be
  moved under another but never out again.
- **`nestingOf(files)`** — roots, children, breadcrumb, move targets, drawn
  from one team listing with no requests. A file on a cycle is drawn at the
  top; a parent outside the listing is not drawn.

## 0.28.1 — 2026-09-22

**Nothing a manifest may declare changes, and nothing about how one is read.**
`listFolders` fails where 0.28.0 did not.

- **A refused record read throws** (FOL-42). 0.28.0 caught a refusal of its
  second request and returned the listing without the channels it places.
  Measured on production the same day: a page load that hit it left a
  project's channel unplaced for the whole session and the team's dot dark,
  and a listing missing placements is indistinguishable from a correct one, so
  nothing could retry. It now rejects exactly as a refusal of the Folder read
  always has; keeping the last good listing and retrying is the caller's.

## 0.28.0 — 2026-09-22

**Nothing a manifest may declare changes, and nothing about how one is read.**
One result is wider: `listFolders` places more channels, and costs one more
request when any state lists a record.

- **A record's own channel is listed wherever the record is** (FOL-42). A
  state lists a Ship project by address, and the project's conversation lives
  in the channel its `buzz-channel` — or, on about half of production's
  projects, its `h` — names. No state lists that channel, so `listFolders`
  reported it placed nowhere, and Peek's team dot, which folds a channel's
  unread verdict into its `listedIn`, had nowhere to fold a comment on a
  project. `listFolders` now reads the records the states list — one request,
  grouped by kind and author — and places each one's `folderOf` channel in
  every container that lists the record. Not placed: the container itself (a
  file published into its Folder carries that Folder's `h`), and a channel
  with state of its own, which is a Folder that states place — so no section
  leaves anybody's sidebar. If the record read is refused the listing is what
  0.27.0 returned rather than an error. Measured on production: 21 channels
  placed, the six top-level Folders unchanged.

## 0.27.0 — 2026-09-21

**What a manifest may declare changes, in one place: a `urls` pattern may carry
its placeholder in the query string.** Every manifest already published means
what it meant — every declared shape has its placeholder in the path, and a
path-only shape is read exactly as before, query ignored. And one thing is
read differently: a `kind:1111` event now resolves.

- **`?thread=<id>` is a shape** (FOL-38). Peek opens a thread as
  `/topic/<slug>-<d>?thread=<id>`, and the link is about the comment, not the
  topic. `matchObjectUrl` reads a placeholder out of a pattern's query, and
  when it does, that is the identity and the path's is the container, returned
  as `within`. A pattern with no query placeholder still ignores the query — a
  tracker's `?utm_…` never broke a link and still does not — and when two
  patterns claim one URL, the one whose query the URL satisfies wins whatever
  order the manifest declared them in, so the topic shape and the thread shape
  are two `urls` tags.
- **A comment resolves through the built-in manifest** — the one that draws
  the bare file, and for the same reason: every app writes `kind:1111` and
  none claims it with a `k` tag, so `resolveForeignEvent` on a comment found
  no manifest and answered null. It now draws as a `message` — the author as
  the title, the text as the body — named `File`, and opens in the app that
  declares the `conversation` aspect, by that app's `nevent` template.
  `resolveAspectApp`'s memo is keyed by entity as well as aspect, so a file
  and a comment in it never share the wrong link.

## 0.26.0 — 2026-09-21

**Nothing a manifest may declare changes, and nothing about how one is read.**
What the comment kinds a manifest declares are *read for* changes: every
manifest already published means what it meant, and `resolveForeignObject`
costs exactly what it did, but two results are narrower.

- **A mention is not a comment** (CON-15). `resolveForeignObject`'s
  `comments`, `conversationsOf` and `conversationCountsOf` used to hand the
  raw `#a` union, and the `a` tag is the index of every reference — so a
  widget said "3" beside an issue with one comment and two mentions, the
  merged list SPEC §6.4 says an app MUST NOT present. They now keep only
  what §6.4 calls a comment, per kind: a `kind:1111` whose uppercase `A` is
  the address (one with no `A` reads its `a` as the root), and any other
  comment kind — a `kind:9` — whose `a` is the address and whose body does
  not name it by `naddr`. Excluded: a `1111` rooted on another file that
  names this one, and a topic message whose `a` indexes a `[`-menu
  reference. Kept: a pre-REW-10 `kind:9` comment, which is not replaceable.
  Peek's `isCommentOn` (CON-14) and Ship's `anchorIndex` (CON-13) already
  applied this to the events they read themselves; the widget count and the
  read-only `comments` list now agree with them. `commentDecorationsOf` is
  untouched — a reaction on a comment is about the comment. Not done here:
  returning the mentions beside the comments so a read-only viewer could
  draw *Mentioned in* without a second read.

## 0.25.0 — 2026-09-19

**What a manifest may declare changes, in one place: an action whose
`emits.kind` is `5` is a deletion.** Every manifest already published means
what it meant — none declares one — and every declaration is read as before,
except that such an action, which 0.24.0 skipped as neither change nor comment
nor creation, now resolves.

- **A deletion is a fourth action shape** (FOL-33). It resolves with
  `control: 'confirm'` — a new member of `ResolvedAction.control`, so a
  consumer that switches on it and falls through to a text input must not draw
  one for it — and `buildActionEvent` builds NIP-09's `kind:5` naming the
  object's address (`a`, plus `k`), which is the branch on which the relay
  checks the actor against the address's author. Offer it to everyone and
  report the relay's answer; a client cannot evaluate the agent-owner half of
  the rule (SPEC §6.5).
- **The bare file's built-in manifest declares `rename` and `delete`** beside
  `comment`. `rename` is a `kind:1851` change to `title`, which the title slot
  already folded — so anyone in the team may, and every reader sees it — rather
  than a re-publish of the `30840`, which only its author could sign and which
  from anyone else is a different address, not a refusal. A consumer that draws
  every field-setting action as an input now gets a "Rename" box under a bare
  file's card; its `field` is the one `slots.title.field` names, so a consumer
  that treats the title as a heading rather than a property row can tell.

## 0.24.0 — 2026-09-18

**Nothing a manifest may declare changes, and nothing about how one is read.**
One function and its types are added; every manifest already published means
what it meant, and `resolveForeignObject` costs exactly what it did.

- **A comment's edits, reactions and resolutions** (SHA-27, for FOL-31).
  `commentDecorationsOf(targets, query)` reads, by `#e` and in one request,
  what has been done to a set of comment ids: the newest `kind:40003` as
  `edit` (CON-8), every `kind:7` as `reactions` for the newest
  `REACTION_HORIZON` (100) targets with `reactionTargetsOmitted` reported
  (SPEC §6.6, CON-1), and every `kind:9101` `t=resolution` as `resolutions`
  oldest first (PEEK-128). A second round trip by construction — an edit
  names the comment, not the file — so it is a function a conversation view
  calls with the ids it has, and a widget that draws no comments never pays
  for it.

## 0.23.0 — 2026-09-14

**Nothing a manifest may declare changes, and nothing about how one is read.**
One field is added to a return type; every manifest already published means
what it meant.

- **`listFolders` says which folders another folder lists as files** (FOL-22).
  `FolderSummary.listedIn`, present only when non-empty: the ids of the folders
  whose `kind:30890` state carries an `a` naming this folder's `kind:39000`.
  Read off the states the call already fetches, so it costs no query. A
  channel is addressable (RFC 0.4 §5.2), and Peek's topics are placed in their
  teams exactly this way; a sidebar filters on it to draw the five teams and
  not, beside them, the twenty-five topics inside them.

## 0.22.0 — 2026-09-14

**Nothing a manifest may declare changes. How a `records` declaration is read
does**, in one place: a change event of the declared `changeKind` now also
says where a file is listed. Every manifest already published means what it
meant; a consumer upgrading sees more files in some folders, never fewer.

- **A folder lists the files placed in it, as well as the files whose `h` it
  is** (FOL-20). `resolveFolderContents`, for a folder with no state: a change
  carried in the folder (`h`), naming a target through the app's `targetTag`,
  **whose value is the folder's own id**, places the target here. That is the
  statement Ship announces into a Folder when a project is linked to it — the
  only thing an append-only record can say once its `h` is fixed — and it is
  what lets five team Folders list fourteen projects none of which was
  re-created. `resolveFolderProject` has read the same statement since PEEK-24;
  this is the listing's half.
- **Current, or absent.** A placement holds only while the target's own fold
  still agrees with it: the field the statement set, folded from every change
  against the address, must still equal this folder. A project linked to a
  second team drops out of the first, whose statement an append-only stream
  cannot retract. An ordinary edit that strayed into a Folder — the relay
  accepts those — places nothing, because its value is not the folder.
- **No extra round trip.** The change filter rides in the containment
  request, and the change kinds come off the handler sweep it already made.
  Ordering is newest-first by whichever event put the file here, so a
  placement sorts by when it was made.
- A folder *with* state is unchanged: its `a` list is the model.

## 0.21.0 — 2026-09-13

**Nothing a manifest may declare changes, and nothing about how one is read.**
Every manifest already published means what it meant.

- **`conversationsOf` — what each file's conversation holds, one round trip
  for all of them** (FOL-16). The read `conversationCountsOf` was already
  making, returned instead of reduced: per file, each message's `id`, `at`,
  `by` and thread `root`, oldest first, as `ConversationMessage[]`. A list can
  judge unread per file from exactly this — SPEC §11.1 keys a file's read state
  on its address, and the messages' own `a` tag names it — with no second read.
  Read state is not this package's business, so no marker is known here; the
  consumer brings the rule. `conversationCountsOf` is now its length, so the
  badge and the dot can never disagree.

## 0.20.0 — 2026-09-12

**One field a manifest may now declare, and one kind whose link now comes
from it.** Every manifest already published means what it meant: none declares
the field, and the only reader of it is the bare file's opener.

- **`aspect` — a generic app says which aspect of every file it renders**
  (RFC 0.5 §10.7, the one protocol change that section asks for). `conversation`
  or `document`; `ASPECTS` and `Aspect` are exported. A specialized app — one
  that owns kinds — leaves it out, and nothing about how its objects resolve
  has changed.
- **A bare file's `openUrl` is the conversation app's `web` template with the
  file's own `naddr`** (FOL-17). The bare file has no owner and so had no
  template to take, which left a topic under a Ship project drawn as a card
  that was not a link. `resolveManifest` for `kind:30840` now also finds the
  manifest declaring `aspect: "conversation"` and carries its template as
  `ResolvedManifest.webTemplate`; the projection is still the built-in one
  and still cannot be overridden by any `kind:31990`. Newest wins among
  several, as the `#k` fallback does; SPEC §6.7's author recommendation for
  `30840` remains unread until a second conversation app exists.
- **That costs one round trip where it cost none**: a sweep of every
  `kind:31990`, the same one a folder read by containment already makes.
  Memoised in `ProjectionCache` under one key for every bare file, and a batch
  read (`resolveFolderContents`, `conversationCountsOf`) makes it once for all
  the bare files it holds however many authors they have — cache or no cache.
  The projection itself still consults nothing: with no manifest on the relay
  a bare file resolves as before, and simply has nowhere to open.

## 0.19.0 — 2026-09-11

**One kind is now read without any manifest, and one declaration is now
ignored.** Everything else published means what it meant.

- **`kind:30840` — the bare file — resolves from a manifest built into this
  package** (SPEC §6.7, RFC 0.5 §10.7). Title from the `title` tag with a
  `title` fold over it, body from `content`, comments `kind:1111` at its
  address, changes `kind:1851` under the same rule Ship declares, widget
  `card`, and a `list` of bare files beneath it. `resolveManifest` answers
  before the cache and before the network — zero round trips — and
  `ResolvedManifest.address` is `spec:6.7` rather than an event address,
  deliberately not shaped like one. `KIND_BARE_FILE` and
  `BARE_FILE_MANIFEST_ADDRESS` are exported.
- **A `kind:31990` that lists `30840` is ignored, recommendation or not.** No
  app may own the bare file: NIP-89 ownership is keyed by kind, and an owner of
  this kind would own every subject nobody has built an app for. A test pins
  that a greedy manifest with a recommendation pointing at it changes nothing.
- **`parentRef` for a bare file is its own `a` tag, whatever the parent's
  kind**, with a `parent` change event winning over the root tag — the way an
  issue's `project` field works. Every other kind's `parentRef` still comes
  from the *parent's* declared `list` slot; both directions are needed, and
  this one is FOL-4's generic parent link brought forward because a topic under
  a project is the first thing FOL-3 does.
- **A folder read by containment asks for `30840` by name.** The kind list
  used to be derived from published manifests alone, which would have made a
  team's topics the one thing its own folder view did not show.

## Backfill — 0.17.0 and 0.18.0

Shipped without entries here. **0.17.0 (2026-09-10)**: `listsChildren` on a
`ForeignObject`, true only where the owning app both declares a child list and
draws the child kind; `MAX_LIST_DEPTH` stays 1. **0.18.0 (2026-09-10)**:
`parentRef` on a `ForeignObject`, the address in the child's `via` tag matched
on the parent kind's prefix, set whether or not the parent is in the same
listing (estiva-foundation#58, #59). No manifest already published was read
differently by either.

## 0.16.0 — 2026-09-08

**No manifest changes meaning, and nothing already published is read
differently.** Nothing new may be declared: this is a rule about an event the
*relay* signs, so no producer writes it, reads it or can opt out of it. A
manifest published yesterday means exactly what it meant.

`folderOf` resolves a NIP-29 `kind:39000` to its own `d`. Measured on
production 2026-09-08: **0 of 40 channel records carry `h` or `buzz-channel`,
and 40 of 40 carry `d`** — so every write aimed at a topic was refused for
having nowhere to go, and Peek could declare no action on one (INT-9).

**This is the case 0.13.0 added as vocabulary and 0.14.0 withdrew.** The
withdrawal was right and is not being reversed: `records.folder: "identifier"`
asked every future producer to read a field whose only instance RFC 0.5 §1
retires. What went unnoticed is that it took a working feature with it, four
days after PRO-18 concluded a conversation had become declarable — because
nothing had declared the field yet, so nothing broke visibly.

So the same fact arrives as protocol instead, which is the distinction 0.14.0
was actually about. A `kind:39000` is relay-signed group metadata whose `d` *is*
the channel id: buzz's `NOSTR.md` §"Group metadata" states it,
`channel_info_from_event` reads it, and the relay's `h_grammar` is the same
uuid. That is the same standing `h` and `buzz-channel` already have here.

Two things keep it from growing into the rule it replaced:

- **`kind:39000` and nothing else.** Not "any addressable kind" — that would
  hand every `30000`–`39999` record its own `d` as a Folder and land a
  consumer's write in a channel that may not exist. A container-shaped
  addressable kind that is not the relay's still answers `null`, and a test
  holds it.
- **It is last in the chain, so it decays into dead code.** FOL-3 gives a topic
  an `h`; from that day the first clause answers and this one is unreachable.
  A shape a model change retires should stop firing, not start lying — the
  test named for FOL-3 pins the order that makes it a no-op.

`KIND_CHANNEL_METADATA` is exported for the same reason `KIND_FOLDER_STATE` is:
a bare `39000` at a call site reads as an app's kind rather than the relay's.

**`buildActionEvent` no longer needs a fold rule to build a creation.** Its
first line refused any app declaring no `records`, which gated creations and
comments on a rule only a *change* uses — the change tags are the only place it
is read. PRO-12 settled this on the read side (*"SPEC mandates `records`; the
runtime correctly stopped requiring it"*) and the write side never followed.

Found against production, and findable nowhere else: every fixture in this
package's suite declares a fold rule. Peek declares none deliberately — a
topic's name is a tag the relay wrote and a message is immutable — so its
first action came back "That app does not say how its records are written",
which is true, irrelevant, and impossible to act on. A change still refuses,
and still names the rule it is missing.

**What this does not unblock.** A container-*creating* action — Ship's
`add-project`, Peek's `create-topic` — still cannot be declared. Those need a
Folder that does not exist yet, which is FOL-2, and PRO-18's steer stands: wait
for the folder model rather than invent a shape it contradicts.

## 0.15.0 — 2026-09-08

**No manifest changes meaning, and nothing already published is read
differently.** This adds a reader. Every declaration it consumes — `projections`
for which kinds are files, `records` for the fold and for `hiddenWhen`, `widget`
for the fallback chain — is one manifests already carry, read in a new place.

The folder read model RFC 0.4 §4 and §5 specify: given a folder id, list what is
in it **across apps**, resolving each file through the manifest of whoever owns
it. Both reference apps consume this, so it belongs here rather than in either.

- **`resolveFolderContents(folder, query, lookupPeople?, cache?)`** returns the
  folder's identity and its files as ordinary `ForeignObject`s — the same shape
  an `naddr` in a message resolves to, carrying the same slots, actions and link
  back into the owning app.
- **`listFolders(query)`** is the sidebar's half: every folder this identity can
  see, named. It asks by kind rather than by walking anything, which is §4.2's
  own post-mortem on REW-11 — discovering children only through their parent
  loses them when the parent goes.
- **`KIND_FOLDER_STATE`** is `30890`, allocated by RFC 0.4 §12.1. Relay-signed,
  addressable and **global**: §4.2 shows three of the four properties a folder
  needs are impossible if its state carries an `h`.

**A topic and a project are peers because §5.2 made them peers**, not because
anything here special-cases either. A channel turned out to be addressable — the
relay emits a `kind:39000` per channel whose `d` is the channel uuid — so one
tag type, `a`, names every file, and a folder listing a topic beside a project
needs no second mechanism.

**Two rules in here are product decisions rather than mechanism**, and both are
worth reading before changing:

- **A file the reader cannot see is absent, not "unavailable".** A deliberate
  divergence from upstream NIP-MP, whose fold requires the opposite for public
  repositories. The count is the disclosure: a folder rendering three rows and
  two placeholders has told an outsider how much they are missing. Nothing in
  the return value counts what was dropped, and a test asserts that.
- **A file is anything addressable.** A `kind:9` message carries no `d`, so it
  is conversation rather than contents. That is the whole discriminator, and it
  needs no kind numbers.

**A folder with no state event still lists**, by containment — `h`, plus
`buzz-channel` for a record published globally, which on production today is
nine of nineteen projects. Kept because both wire shapes coexist permanently: no
migration is available, and a reader that understood only folder state would
show every folder on production as empty. It is an approximation and says so
(`source: 'channel'`), because containment by `h` **cannot list a topic** — under
`h` the topic is the container rather than something inside it.

Measured against production reading three folders through one cache: 24, 25 and
9 files cost 5, 5 and 4 round trips warm. Flat in the number of files, linear in
the number of apps.

**0.13.0 and 0.14.0 have no entries here.** Both were published; neither
updated this file. Not reconstructed here, because their commit messages are
detailed and the person who made them should say what they meant.

## 0.12.0 — 2026-09-04

**No manifest changes meaning, and nothing is read differently.** This adds a
producer-side check; it declares nothing new and alters no resolution.

`ManifestAction.description` said *"nothing reads this yet, and that is
expected."* Something does now — Peek's launcher selects an action from a
conversation by matching on that prose, across every manifest it can resolve.
Which makes a description written for a screen not merely unused but an action a
caller never picks, with no error anywhere: `resolveManifest` accepts it, every
consumer renders it, and it is quietly never chosen.

- **`actionProblems`** returns the sentences a producer needs before signing —
  a description that restates its label, one short enough to be a caption, an
  absent `effect` (read as *unknown* in both directions), a misspelt one
  (dropped, so a typo is invisible). Empty when the action is fine.
- **`MIN_ACTION_DESCRIPTION`** is the threshold, exported because it is a proxy
  rather than a truth and a producer may reasonably want to see it.

The division of labour is `widgetChainProblem`'s, stated there: a consumer stays
safe against a declaration it did not expect, *and* the unusable declaration
should not be signed. **Advisory, never fatal** — nothing in resolution calls
it, and a test asserts that, because a consumer refusing to render an app over
its prose is the objection that rules out iframes wearing a different hat.

Lifted from Ship, which has enforced these three rules privately since PRO-5.
Nothing was wrong with the rules; they protected one manifest.

## 0.11.0 — 2026-09-04

**A second identity shape: an event id, for an object that has no `d`.** No
existing manifest changes meaning; a pattern declaring `<id>` instead of `<d>`
is new, and `MatchedObjectUrl` gains `by` so a consumer knows which query to
make.

RFC 0.5 §7.6 recorded a message as *addressed by `nevent`, outside this
grammar*. PEE-17 needed a link to one, and following that literally would have
put bech32 in a URL — which §7.3 argues against on two grounds that apply to
`nevent` exactly as they do to `naddr`: a slice of it is checksum bytes rather
than the identity, and relay hints are part of the encoding, so one object has
more than one spelling.

**A raw event id has neither problem**, and resolves with `{ids: ["<id>"]}` —
one query, no index, the same property §7.2 chose the bare uuid for. So the rule
generalises rather than gaining an exception: the identity goes in the path,
unencoded, and everything before it is decoration.

- **`eventIdFromRef`** reads a 64-character id off a ref's tail.
- **`MatchedObjectUrl.by`** is `'d'` or `'id'` — the difference between
  `{"#d": […]}` and `{ids: […]}`.
- **The pattern decides which**, by carrying `<id>` or `<d>`. Not sniffed from
  the value: a uuid and a 64-hex string are distinguishable today, and a
  consumer relying on that would be inferring an app's addressing model from a
  character class.

Exactly 64 hex is required. A shorter run is a truncated id, which resolves to
nothing or — worse — to something nobody intended.

## 0.10.1 — 2026-09-03

**`matchObjectUrl` matched no fragment route at all.** The parser's path capture
stopped at the `#`, so `https://ship.estiva.app/#/issue/<uuid>` reduced to no
segments and matched nothing — including patterns declaring exactly that shape.

That is not a corner. Ship served fragment routes until SHI-16 and declares them
still, so that links already sitting in other people's messages resolve rather
than rendering as plain text for ever. A consumer on 0.10.0 would have silently
failed every one of them.

Found by a production probe before any consumer was built on it, which is the
argument for probing the mechanism rather than the fixture.

- Path and fragment segments are concatenated rather than swapped, because an
  app may be served under a sub-path *and* use a fragment — Ship's own dev URL
  is `localhost:5190/ship/#/…`, where both halves carry meaning.
- A fragment route and a path route stay distinct shapes. Collapsing them would
  let a pattern for `/issue/<slug>-<d>` claim `/#/issue/<d>`, and an app that
  means different things by the two would resolve the wrong object.

## 0.10.0 — 2026-09-03

**RFC 0.5 §7's URL grammar, which was accepted with amendments today.** No
existing manifest changes meaning; this adds a shape an app MAY declare and the
matching a consumer needs to read it.

### Added

- **`slugify`, `objectRef`, `identifierFromRef`** — `<type>/<slug>-<d>`, built
  and read. **Moved from Peek** (`src/lib/objectUrl.ts`, PEE-14) rather than
  rewritten, with its cases, because an extraction that changes behaviour while
  every test still passes is the thing to guard against.

  Here rather than in each app because §7.1's argument is that the URL one app
  puts in the address bar must be resolvable by another — SPEC §10's test for
  something the protocol owns. Two implementations would disagree about what a
  slug may contain, and the disagreement shows up as a link that resolves only
  in the app that wrote it. Ship was about to grow the second copy (SHI-16).

- **`urlPatternsOf`, `matchObjectUrl`, `UrlPattern`, `MatchedObjectUrl`** —
  §7.5's inbound half: given a pasted link and the shapes apps publish, recover
  which object it names. A URL no pattern claims returns `null`, which is the
  honest outcome — it is a link, and nothing should claim otherwise.

### The amendment this implements

§7.2 said a consumer MUST ignore *everything* before the final uuid, which
contradicted the paragraph above it and, read literally, resolves
`evil.example.com/issue/<uuid>` as a Ship issue. **The host and the `<type>`
segment select the app and the kind; only the slug is decoration**, and
`matchObjectUrl` enforces that. It is the difference between a resolver and a
gadget for rendering an attacker's chosen object inside your app.

### One thing §7.5 leaves open, decided here

A bare pattern tells a consumer *which app*, not which kind: `/issue/` means
`30851` only to the app serving it. So `urls` MAY carry the kind as a third tag
element. When it does not, a consumer falls back to the kinds that manifest
declares it handles — sound because no `d` is reused under two kinds, measured
across all 280 production records at §7's acceptance.

## 0.9.1 — 2026-09-03

**No behaviour change. The README was wrong, and this is the release that fixes
the page people are told to start from** (PRO-9).

- **§2's example did not compile, and its copy-paste path published an error
  message.** It called `buildActionEvent({ object, actionId, value })`, which is
  not the signature: the function takes the manifest, the kind, the address, the
  object's author, the folder, the signer's pubkey and a clock, because this
  package reaches for none of them. And it returns `UnsignedActionEvent | string`
  where **the string is the refusal** — the example signed and published the
  result without checking, so a reader following it would have put the words
  "This app does not offer …" on the relay.

- **The content model was undocumented.** `ResolvedSlot.format` shipped in 0.7.0
  and a body cannot be rendered safely without it: §13 forbids reading either
  content model as the other, and the page said nothing about which one you
  have. Now a table of the three values, `toRenderTree`, and the rule that the
  format is decided by the declaration and never by looking at the body.

- **Object-creating actions were undocumented** — `control: 'form'`, `fields`,
  `createsUnder`, and passing an object plus a `newId`, all shipped in 0.6.0.
  With the producer's side too, since `required` is a list of names on `input`
  rather than a flag on each property, which is the sort of thing a page is for.

### Added

- **`test/readme.test.ts` — the README, executed.** Every assertion is a claim
  the page makes in prose, and it lives in `test/` so `npm run typecheck`
  compiles it against the real declarations. The published example, pasted in
  verbatim, fails that pass with `TS2353: 'object' does not exist in type`.

  The page's examples had been run once, in a scratch project, when the package
  was first published. That is a snapshot; this is a check.

## 0.9.0 — 2026-09-02

**Behaviour unchanged, and no export moved.** `contentFormatOf`,
`CONTENT_FORMAT_TAG`, `BLOCK_DOCUMENT_FORMAT` and `ContentFormat` are now
**re-exported from `@estiva-app/protocol`** rather than defined here. Same
names, same values, same results; the 147 tests are untouched and pass.

They were defined here because this layer needed them first — a slot has to
tell a consumer which model its value is in. Reading a tag off an event is a
question about the event rather than the slot, and two folds outside this layer
now need it: Ship's and the agent's, one fold in two repositories held to a
single recorded state. Making either depend on the projection layer to read a
tag is the wrong direction.

**The peer floor moves to `>=0.9.0`**, which is not cosmetic: with an older
protocol these re-exports do not exist and this package would fail at import.

`BODY_SLOT` stays here. A slot is this layer's subject.

## 0.8.0 — 2026-09-02

**Manifest behaviour: a `body` slot now always reports a format, whichever
source it came from.** 0.7.0 reported one only for `{field: "content"}` and for
a folded change, on the reasoning that *a tag is a scalar and never a body*.

**That was false, and false in the common case.** Ship writes a project's
description to a root `description` tag and leaves `content` empty on purpose,
so a reader holding only tags has it without fetching content (`events.ts`).
Found by resolving production rather than by re-reading the rule: 11 of 15
projects resolve a body and **2 of them reported `format: undefined`**, because
nobody had ever changed their description and it lives in the tag.

A consumer seeing `undefined` cannot tell which model it has, and §13 forbids
guessing — so those two were exactly the objects the format exists for.

The rule is now the slot, not the source:

| the value came from | format |
| --- | --- |
| a change event | what that change declared, else `marker` |
| a root tag, or the root's `content` | `contentFormatOf(root)` — both are the same event, and §13.4's tag describes that event's body wherever it keeps it |
| a `default` | `marker`; a literal in the manifest is plain text by construction |

So **`slots.body` always carries a format and a consumer never needs its own
`?? 'marker'`**, which is the whole reason the default lives in this package.

Unchanged: `{field: "content"}` reports a format whatever slot it was declared
into, which keeps the truncation guard reachable for the
`{"subtitle": {"field": "content", "truncate": 120}}` mis-declaration. And
everything that is not a body still reports nothing — `undefined` means *not a
body*, not *marker*. A `title` on a block-document event still reports nothing,
and a folded `lead` is a pubkey rather than prose.

## 0.7.0 — 2026-09-02

**Manifest behaviour: a `body` slot now reports which content model it is
written in, and a structured value is no longer truncated.** No manifest changes
shape. A manifest that already declares `{"body": {"field": "content"}}` starts
resolving with a `format`; one that declares `truncate` on a value whose event
says it is a block document stops having it applied.

PRO-2 held the `body` slot open because "structured content" had no specified
format. RIC-1 decided it (SPEC §13): messages are marker text, rich text fields
are JSON block documents, and the two share an inline vocabulary and nothing
else. §13 forbids reading either as the other, so a consumer needs to be told
which one it has — and that is what a `ResolvedSlot` now carries.

- **`ResolvedSlot.format`** — `'marker' | 'blocks' | 'unknown'`, and **absent
  when the value is not a body at all**. Absent is not the same as `'marker'`: a
  folded `status` arrives through the same `value` tag a folded description
  does, so nothing in the data distinguishes them and only the slot they were
  declared into does.

  `'unknown'` exists so a consumer can decline. A format specified after this
  runtime was written must not be parsed as either model, and §13.5 makes
  rendering it as plain text conformant.

- **`contentFormatOf(event)`, `CONTENT_FORMAT_TAG`, `BLOCK_DOCUMENT_FORMAT`,
  `BODY_SLOT`** are exported. The default lives here rather than in each
  consumer for the reason `CLOSED_WIDGETS` does: two copies of *absent means
  marker* disagree the first time a third format exists, and the disagreement
  shows up as one app rendering JSON at a person.

- **The format is read from the event the value came from**, never from the
  object's root — SPEC §13.4. A description created as marker text and later
  edited into blocks is a root with no tag and a change with one, and the fold
  takes the change's value, tag and all.

- **A `fold` may now be seeded from `content`, not only from a tag** —
  `{"fold": "description", "field": "content"}`. §7.2 rule 2 already allowed a
  fold seeded from a tag, for the reason that tag-alone goes stale and
  fold-alone loses the creation value. A body lives in `content`, so the same
  argument reaches there, and until now neither of Ship's descriptions could be
  declared at all: an issue's is `fields.description?.value ?? event.content`,
  and a project's puts a `description` tag between the two. The chain is fold,
  then tag, then content.

  Found by trying to declare the slot rather than by reading the spec. The two
  expressible declarations were both wrong in the way §7.2 rule 1 warns about:
  `{field: "content"}` renders the creation value for ever, and
  `{fold: "description"}` renders blank for every object nobody has edited —
  most of them — and blank reads as "that app is broken" (PEE-10).

- **`truncate` is refused on a structured value.** PRO-8 established that
  truncating structure produces output that is wrong and cannot tell that it is
  wrong; it was enforced by a comment in Ship's manifest and a type only Ship
  had. Any manifest could publish `{"field": "content", "truncate": 120}`, and
  the consumer would have sliced a JSON document. Marker text is still
  truncated — a cut `**bold` is visibly cut.

**Absence of a declaration stays a declaration, permanently.** 731 published
bodies carry no `content-format` tag and none of them can be given one: roots
are replaceable by their author alone, messages and changes not at all, and
REW-11 established that rewriting stamps a `created_at` the relay will not
backdate. Untagged means marker text for good, not during a window.

## 0.6.0 — 2026-09-01

**Manifest behaviour: an object-creating action is now offered instead of
skipped.** No manifest changes shape; one that already declares
`input.type: "object"` starts being rendered, which is the point (RFC 0.4
§13.4).

- **`resolveActions` no longer drops them.** It used to say why: *"an action
  that creates a whole new object needs a form and a parent, so it is skipped
  rather than drawn as a control that cannot work."* True until something drew
  one — and the consequence was that a manifest could describe the single most
  useful cross-app action and no app could offer it. Ship has declared
  `add-issue` with a real schema the whole time.

  They resolve with `control: 'form'`, `fields` (each with any vocabulary
  already looked up, the same service `options` performs for a `select`), and
  **`createsUnder`** — the other half of "needs a form *and a parent*". A
  consumer drawing only the properties would publish an orphan.

- **`buildActionEvent` takes `{ property: value }`** for those actions, and a
  `newId` for the object being created.

  `newId` is supplied rather than generated: ADR 0002 §10 constraint 2 — the
  runtime reaches for nothing and is handed everything — and it makes the built
  event a pure function of its inputs. It is **required** for a kind in NIP-01's
  parameterized-replaceable range, because an object published without a `d` has
  no address at all: nothing can reference it, comment on it, or act on it.

**The rule that makes construction possible, previously implicit: a property's
name is the tag its value is written to.** It held for Ship by a coincidence of
naming — `add-issue` declares `{ title }` and a Ship issue carries
`["title", …]` — and nothing said so, while RFC 0.4 §13.4 asserts the existing
declaration is already sufficient for a consumer to try. Stated now at the point
of use.

Its limit, recorded rather than designed around: **nothing can target an event's
`content`.** Ship's issue description lives there and is therefore not creatable
from another app, which is why `add-issue` declares only a title.

**Every refusal names what was allowed** — an undeclared field, a required one
left empty, a value outside a declared vocabulary, and a scalar handed to a form
or the reverse. That is a requirement rather than a nicety: the owning app
cannot enforce any of it, so a consumer that guesses is the one putting junk in
a shared record, and one told only "invalid" cannot do better next time.

Verified against production, through Ship's live manifest: resolved as a form,
built, published, **and Ship's own fold shows an ordinary issue** — right title,
default status, right parent. The fixture was deleted afterwards.

Additive, so a MINOR by the rule ADR 0002 §4b sets for `0.x`.

## 0.5.0 — 2026-09-01

**Manifest behaviour: two optional fields an action may now declare.** Nothing
already published means anything different, and a manifest that declares neither
resolves exactly as before.

- **`ManifestAction.description`** — prose aimed at a machine, distinct from
  `label`, which is a button caption (RFC 0.4 §13.4). "Change status" tells a
  person which control to press and tells a caller choosing *between* actions
  nothing.

- **`ManifestAction.effect`** — `safe` | `writes` | `destructive`, whether
  invoking without confirmation is acceptable. Exported as `ActionEffect` and
  `ACTION_EFFECTS` so no consumer has to spell the set out.

Both are carried onto `ResolvedAction`. **Nothing reads them yet, and that is
expected** — they are here because adding a field costs a line and adding one
after several apps have published manifests is a migration across every one of
them, and a manifest is republished by its owner alone. The same argument
`emits.alsoRead` makes one level down.

**An unrecognised `effect` is dropped rather than carried**, which is the only
part of this that is a decision rather than a declaration. Every way of reading
`"nuke"` is a claim nobody made; absent already means *unknown, be careful*, and
leaving an uninterpretable value in place would let a consumer's
`effect !== 'destructive'` answer **true** about an action whose own manifest was
trying to warn it. Forward compatibility falls out of the same rule: a consumer
that does not know a future `reversible` treats it as unknown rather than as
permission.

That is the one field `parseManifest` sanitises, and deliberately the only one.
A manifest is another app's declaration and this layer renders what it is given
— a field this version does not recognise is a newer app, not a broken one.
`effect` is the exception because misreading it is *unsafe* rather than merely
wrong.

Additive, so a MINOR by the rule ADR 0002 §4b sets for `0.x`.

## 0.4.0 — 2026-09-01

**Manifest behaviour: unchanged.** Nothing a manifest may declare moved. What
moves is a cache that had been living in one app.

- **`createPeopleCache()`** — the foreign-profile cache, with its batching and
  its two TTLs, lifted out of Peek.

  It was written there for PEE-3, and the shape is the interesting part.
  `PROFILE_HIT_TTL_MS` is ten minutes because names change rarely;
  `PROFILE_MISS_TTL_MS` is one, because **a miss is somebody who has not
  finished setting up their identity — precisely the person whose name is about
  to arrive.** Cached as long as a hit, they render as `nostr:<8 chars>` until a
  full reload, and a consumer that re-reads on a timer looks like its refresh is
  broken.

  Ship needed the same behaviour, and a second consumer is what moves something
  out of one app rather than duplicating it. Without it Ship re-read `kind:0`
  for every author of every child on every tick: a referenced Peek topic with 50
  messages cost **2 requests a tick where a Ship object cost 1** — the cross-app
  case PRO-7 exists for being the dearest rather than the cheapest.

  **Store and lookup have different lifetimes**, which is why this is a cache
  with `through(fromRelay)` rather than a wrapped function. A consumer builds
  its query per call — Peek's carries the viewer's token — while the profiles it
  finds are public and worth keeping across all of them. `viaRelay(query)` is
  the common case. Caller-owned, like `createProjectionCache`; Peek's original
  was a module-level `Map`, which worked but meant every test needed a reset
  hook to undo the previous one.

  Peek's seven cases travel with it, converted from vitest **by hand** — a regex
  pass over an earlier suite produced assertions with no `assert` in them, which
  read fine and test nothing — and five more pin the store's lifetime, which the
  original could not express.

Additive, so a MINOR by the rule ADR 0002 §4b sets for `0.x`.

## 0.3.0 — 2026-09-01

**Manifest behaviour: unchanged.** Nothing a manifest may declare moved, and
nothing already published means anything different. What changes is how many
round trips reading one costs.

- **`createProjectionCache()`**, passed as the last argument to
  `resolveForeignObject`, `resolveForeignEvent` and `resolveFolderProject`.
  Omitting it is exactly the old behaviour.

  A consumer that re-resolves on a timer paid the whole resolve every tick, and
  **two of the four round trips were NIP-89 discovery** — the author's
  `kind:31989` recommendation, then the `kind:31990` manifest. Those answer the
  same thing until an app republishes. Memoised per kind and author with a
  five-minute TTL; a negative answer is cached too, because "no app claims this
  kind" costs the same two round trips and is just as stable.

  **Owned by the caller.** A module-level cache would be invisible global state
  shared by every consumer in a process, impossible to scope to a screen and
  awkward to reset in a test.

  Deliberately only the manifest. The object, its changes, its comments and its
  children are what a refresh exists to notice — caching those is how a live
  widget becomes a screenshot, which is the defect PRO-10 was filed for.

- **A `list` slot no longer costs a round trip of its own.** The child filter is
  built from the manifest and the *pointer*, and an addressable event's `d` is
  `pointer.identifier` by definition — it is what the root filter matches on. So
  the second query never needed to wait for the first, and the children now ride
  in the same request.

  The two together: **10 requests a tick to 3** for three references on one Ship
  issue, measured against production — one per reference — rendering identically
  (title, kind, comment count, child count, widget). A comment posted between
  ticks appeared on the next one-request resolve, so the widget is still live.

- **Comments and children are now matched on their filter's own criteria**, not
  on kind. This is load-bearing rather than tidying: Peek's Topic declares
  `kind:9` messages as children *and* `kind:9` as its comment kind, so merging
  the two filters into one request puts both under one number and only the tag
  separates them. Matching on kind alone would have made every message in a
  Folder a comment on its own Topic. The predicate uses **any** matching tag,
  as a relay's `#a` does — an event may carry several, and reading only the
  first would silently drop a comment that references something else before its
  parent.

Additive, with a changed request pattern, so a MINOR: ADR 0002 §4b puts the
break on MINOR within `0.x`.

## 0.2.0 — 2026-09-01

**Manifest behaviour: unchanged for addressable objects.** What changes is that
objects which have *no address* can now be resolved at all.

- **`resolveForeignEvent(reference, query)`** — resolve one event by id, from an
  `nevent1…` or a bare 64-hex id.

  The counterpart to `resolveForeignObject`, and PRO-11's reason to exist: a
  `kind:9` message carries no `d`, so `(kind, pubkey, d)` cannot be built for it
  and every resolver keyed on an address is blind to it. Measured on production
  during PRO-6.

  It is deliberately thinner. A regular event is immutable and has no folded
  state, so there is no `records` rule to apply and no change events to fetch;
  it cannot be the target of an `a` tag, so it has no comments addressed to it
  and **no actions**. That last absence is the model being honest rather than a
  gap — a change names its target by address, and there is nothing here to name.

  Two round trips, and the order depends on the reference. A manifest is found
  by kind; an `nevent` *may* carry its kind, and a bare id — which is what a
  pasted `e` tag gives you — does not, so the event is read first to learn what
  it is. Both arrive in practice.

- **`<bech32>` in a `web` template is substituted with whichever form the object
  has.** NIP-89 says nothing about which NIP-19 entity a template is handed;
  Ship's declares `naddr` because every Ship object is addressable. Substituting
  the form the object *actually has* is what lets one template serve both, and
  what stops a message linking to nothing.

- **`peerDependencies` rise to `@estiva-app/protocol >=0.3.0`**, which is where
  `decodeNevent` lives. Unlike 0.1.0's `>=0.2.0`, this range is justified by
  something the package uses — that one was a fact about the workspace and this
  is a fact about the code.

## 0.1.2 — 2026-08-31

**Manifest behaviour: unchanged.** A build fix; 0.1.1 was tagged and never
published, so this is the first release carrying its peer-range change.

- **`prebuild` builds `@estiva-app/protocol` first.** This package resolves that
  one's *types* through its `dist/`, which does not exist in a fresh checkout
  until it has been built — so `npm run build -w packages/interop`, which is
  exactly what the release workflow runs, failed with four TS2307s that read as
  if this package were broken.

  **It is the first foundation package that depends on another one.** protocol,
  identity and hello have no workspace siblings, so every release before this
  was independent and the workflow never had to care.

  Building every package instead would not have fixed it: `npm run build
  --workspaces` runs alphabetically, and `interop` sorts before `protocol`.
  Measured rather than assumed — that was the first fix attempted and it failed
  the same way. The dependency belongs in the package that has it.

## 0.1.1 — 2026-08-31 (tagged, never published)

**Manifest behaviour: unchanged.** No resolution, declaration or export moved.

- **`peerDependencies` relaxed to `@estiva-app/protocol >=0.1.2`**, from
  `>=0.2.0`.

  The stricter range was not justified by anything this package uses. It was
  chosen because the foundation repo happened to sit at 0.2.0 when the package
  was written — a fact about the workspace, not about the dependency.

  Found the way these things are found: **the second consumer tried to install
  it.** Peek is on `protocol@0.1.2` and `npm install` refused with `ERESOLVE`,
  which would have forced an unrelated protocol upgrade to adopt this package.
  Verified rather than assumed before relaxing — all four symbols this package
  imports (`encodeNaddr`, `pointerToAddress`, `referenceToPointer`,
  `parseProfile`) are exported by 0.1.2, and 0.2.0's change was to `Relay`'s
  paging, which this package does not use because it takes a `QueryFn` instead
  of a client.

  This is SHA-7's lesson one level up. The package shipped with one consumer
  that happened to be on the newer protocol, so nothing exercised the floor of
  the range until somebody else installed it.

## 0.1.0 — 2026-08-31

First publish. Extracted from `peek-app/interop/`, which was extracted from
`peek-app/convex/nostr/projection.ts` (PRO-1) — a path that said Convex about a
file whose own header said it knew nothing about the app it rendered.

**Manifest behaviour: unchanged from what is live.** Peek and Ship have been
publishing and reading these manifests on production throughout; this packages
the reader without altering what it reads.

What it resolves:

- **`resolveManifest`** — find the app that handles a kind, preferring the
  object author's own `kind:31989` recommendation over a guess.
- **`resolveForeignObject`** — an `naddr` or `kind:pubkey:d` to slots, meta,
  actions, comments, children and people. Reports `unreachable` when the
  manifest resolved and the object did not, because the relay answers
  "forbidden" and "empty" identically.
- **`resolveFolderProject`** — the container a Folder holds, and its children.
- **`buildActionEvent`** — the unsigned event a declared action emits.
- **`pickWidget` / `widgetChainProblem` / `CLOSED_WIDGETS`** — the fallback
  chain, from both sides. A consumer walks it; a producer is stopped from
  publishing one that ends nowhere.

**Not here, and not by omission:** no fold, no rendering, no relay client. See
the README's last section for why each is excluded.

### Why it is 0.1.0 and not 1.0.0

Two consumers have exercised it — Peek since it was written, Ship since PRO-7 —
and the second one changed the API on contact: `ForeignObject.widget` was typed
`string` while the wire carried a chain, which no amount of use by the first
consumer had revealed. **A third consumer will do it again.** The version says
so.
