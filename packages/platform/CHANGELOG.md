# @estiva-app/platform

## 0.41.0 — 2026-12-30

- A comparison the relay refuses for the person's allowance is made again in the relay's next window, for up to 30 s,
  where a second refusal used to download the whole question: megabytes, just when the relay had said to hold back
  (LEAFO-7). Only for a read the screen already shows from the copy, on its first answer of a page load, and for the
  comparison in the background: a view with nothing drawn yet, a live change, and who is in which team are read plainly
  after the second refusal, as before. Every app that uses `createCopyReads` gets it unchanged.
- New: `CopyReadsSetup.outOfTeams(teams)`, the private teams whose roster no longer names the person, told before the
  relay has compared their pages, so an app stops drawing them at once. `CopyCatchUp.dropLostTeams` takes it as `out`.

## 0.40.0 — 2026-12-30

- A reopen drops what the copy holds of a private team the person is no longer in, whatever question brought it
  (LEAFO-7). A comparison drops only what the asked question covers, and nobody asks a lost team's page again: its text
  stayed on the device through every reopen, and its old link drew it for about 0.6 s (Leaf, production, 30 Dec). Now
  `createCopyReads` asks the rosters first, once a page load, and compares the rest by event id, so the relay says what
  goes; a team open to the whole company is left alone. An app that uses `createCopyReads` needs no change. New:
  `CopyReadsSetup.lostTeams(teams)`, for what else the app keeps of them; `CopyCatchUp.dropLostTeams`; and
  `EventSnapshot.forget(ids)`
  (why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/someone-you-remove-loses-access-at-once.md).
  An app that draws from the copy before the relay has answered still draws a lost page once, when it is the first thing
  opened since: holding it back is the app's choice.
- A roster that could not be read is read again by a question 5 s later, the relay's window, instead of counting as "not a
  member" until the page is loaded again.
- `createSpeaksNip77()`: whether the relay compares, remembered on the device, so a reopen does not wait for the relay's
  document (0.8–1.3 s). It is Ship's, moved here for Leaf.

## 0.39.0 — 2026-12-27

- New entry `@estiva-app/platform/kept-page`: an app keeps its own page and code on the device and opens from them, so a
  new tab does not wait for the server. `keptPage()` is a plugin for the app's Vite build, which writes `/sw.js` and the
  version into the page; `startKeptPage()` is called by the app. The first open after a release shows the version before
  it; Reload, and an open after a week without a check, ask the server first. Serve `/sw.js` as `no-store`. For Leaf
  (why: https://github.com/estiva-app/estiva-docs/blob/main/decisions/an-app-keeps-its-own-page-on-the-device-so-it-opens-at-once.md).
- New entry `@estiva-app/platform/copy-in-page`: `copyInPageScript(names)`, the script that starts reading the device's
  copy as the page arrives. It is what Ship's `index.html` has by hand, with the app's names passed in.
- The other entries are unchanged.

## 0.38.0 — 2026-12-23

- `saved-screen` carries a click on a card that is no link too, when the card says what it opens: `data-opens="<id>"`,
  the same on the live screen. For Peek's Screener messages, whose click Peek's own code carried over (LEAFO-5). A
  button inside such a card is still never pressed. An app that marks no card is unchanged.

## 0.37.0 — 2026-12-23

- `@estiva-app/platform/saved-screen` takes an app's own names, for Peek (LEAFO-5): `token` and `clearedFor`, where its
  sign-in keys are not `<app>.estiva-id.…`, and `same`, for addresses that open the same screen (`{ '/': '/app/desk' }`).
  Give `createSavedScreen` and `savedScreenScript` the same ones. An app that passes only its name is unchanged.

## 0.36.0 — 2026-12-23

- New entry `@estiva-app/platform/saved-screen`: a screen as it was last seen, shown the moment the page arrives and
  replaced by the live one once it has drawn. It is Ship's `screenPicture` with the app's name passed in, so Leaf
  (LEAFO-5) does not keep a third copy of what Ship and Peek each have. `savedScreenScript(app)` gives the script an
  app's build writes into `index.html`; both halves are made from one list of names, so they cannot drift.
- One rule is new for an app coming from Ship's: a placeholder inside a closed (`hidden`) section, which nobody sees,
  does not keep a screen from counting as drawn.
- The main entry is unchanged.

## 0.35.0 — 2026-12-23

- `TimesCopy.held(relayUrl, pubkey, filters)` gives the kept times rows as they are and asks the relay nothing, `null`
  when it cannot answer. For a list ordered by when its files changed, drawn before the relay answers (Leaf's Home,
  LEAFO-5). A list of named files is answered file by file, from whichever kept question last asked about each. With
  `{ partly: true }` a file nobody asked about, one made since the last visit, is left out and the rest are answered.
- `createCopyRelay(read, missed, times)` answers `queryTimes` from those rows when an app hands them over, and drops the
  pass when they cannot answer. An app that passes no `times` reads as before.

## 0.34.0 — 2026-12-23

- `copyHad` counts a question from when it is asked, not from its answer: a page still waiting for the relay, or refused,
  no longer reads as `all` because the lists beside it were held (LEAFO-11). An app that sends it wires
  `relay.onAsked = copy.noteAsked` (`ListReadRelay.onAsked`, `DeviceCopy.noteAsked`, both new).
- A list whose comparison the relay refused, asked again by joining a read already on its way, is kept with that read's
  time (`CopyCatchUpAnswer.askedAt`). It was kept as asked just now, so it could list a file a newer answer had left out.

## 0.33.0 — 2026-12-23

- A page load's timing can say how much of what the page asked for the copy had when it was opened (`copyHad`: `all`,
  `some` or `none`), and whether the copy has let data go to make room since it was started empty (`copyLetGo`).
  So a page that lost its saved data is told apart from a first visit and from a slow relay (LEAFO-11).
- To send them, an app makes its copy with `noteHeldAtOpen: true` and gives its timer
  `tally: { held: copy.heldAtOpen }`. What counts is what the page reads from the copy or keeps in it; a catch-up's
  own questions are not counted yet. Nothing changes for an app that does neither.

## 0.32.0 — 2026-12-23

The copy on the device remembers a list that names its files by `#d` file by file: each file's share of the last answer
that named it, in whatever set it was asked (Leaf opens instantly, LEAFO-11). It remembered each set before. The sets
change as the files do, so old ones piled up: 307 of the limit of 500 after 40 screens in Leaf. Past the limit the copy
let go of lists an earlier page still needed, without a word.

- A page opened first is still answered from the copy after a day of others.
- A rename or a deletion learnt in one set shows in every other set that names the file.
- `SNAPSHOT_MAX_LISTS` (500) now counts only lists that name no file. `SNAPSHOT_MAX_LISTED_FILES` (10,000, option
  `maxListedFiles`) bounds the files, the least recently answered forgotten first.
- An answer is remembered with when it was asked and when it arrived. One older than what the copy already heard of a
  file changes nothing; when two overlapped and only one lists the file, it is asked again. So an answer taken
  in late cannot bring back a deleted file.
- A catch-up settles a list from the events the relay compared (`caughtUp` takes them, and when it asked).
- A file whose first record has left the copy is asked for, never answered as "no such file".
- A copy stored by an earlier version is split as it is read; no app needs a new `version`.

An app passes the time through: `ListReadRelay.onAnswer` and `onWhole` now say when the question was asked
(`askedAt`, by `askClock`), and `DeviceCopy.keep` and `keepWholeList` take it. Left out, an answer counts as asked when it arrived.

## 0.31.1 — 2026-12-23

A file opened from the copy (`answersOpens`) comes with every change of it the copy holds, not only those in the last
answer to that question. A save comes back in another question's answer, so a reopened Ship drew a description just
written blank, or its old words, until the relay answered (LFB-38).

No caller changes.

## 0.31.0 — 2026-12-22

What Peek's code around its copy did that Ship's did not, so Peek uses this package's (Leaf opens instantly, 7b1eb4c8).
Each is off unless asked for:

- `createCopyReads().catchUp`: `catchUpFromCopy` for an app whose reads answer a refusal instead of throwing it, and
  have a lane. A read loaded ahead compares in the background until the person asks for it; the full comparison after a
  quick answer asks in the `ahead` lane.
- `firstOpen` on it and on `DeviceCopy.toCatchUp`: the open that first fills the copy catches up from it too, for a
  screen gone back to within one visit.
- `listStandsMs` and `writes`: one comparison of a file list stands that long for the same list held at the same
  versions, and never across a write from this tab (THE-19).
- `allOrEach`: a set read from the copy whole or, when the copy lacks a part, each item on its own (peek#488).
- `speaksNip77` and `changedLater` may be left out, and `reader` may have none to give.

For every app: when the socket is paused for longer than a catch-up waits, the comparison after a quick answer asks its
questions as they were put, as the first pass already did (THE-15), not as the wider ones it packs them into.

An answer that lands after a sign-out, or once another person's copy is open, is no longer kept or noted, and the later
comparison is not made. `createCopyReads` asks the copy for it: an app that passes its own `copy` adds
`DeviceCopy.isOpen` to it.

## 0.30.1 — 2026-12-22

`ListReadRelay` knows a `queryAll`'s pages by their question, not by their limit alone. A screen's own read asked at the
page size while anything paged was taken for one of those pages and downloaded whole instead of caught up from the copy:
since interop 0.146.4 that was Ship's sidebar, 1 MB on every reopened project and 0.55 MB on every topic (e52a0229).

No caller changes.

## 0.30.0 — 2026-12-21

The code each app wrote around its copy on the device is here, once, so Peek, Ship and Leaf use one version (Leaf opens
instantly, e52a0229). Moved from Ship, whose reopen it has run since SPD-4–6:

- `createDeviceCopy`: whose copy the device holds (a different person signing in wipes the last one's first, and a
  wipe that fails is tried again by the next page), the wipe at sign-out in this tab and the others
  (`followWipeElsewhere`), the copy read while the page boots (`readEarly`), every relay answer kept when the tab is
  idle, a screen answered from the copy alone, and the texts held from the last open. The database, the owner key, the
  version, what else goes with the copy (`forget`), whether a read of a file's text is answered from it
  (`answersOpens`) and the speed kit's marks are each app's.
- `createCopyRelay` and `NotInCopy`: the copy as a read-only `Relay`, refusing a pass it cannot answer whole.
- `ListReadRelay` and `isWholeListRead`: a list read asked in one request, every answer heard (`onAnswer`, `onWhole`),
  a reopen's reads caught up (`catchUp`).
- `createCopyReads`: a reopen's reads caught up from the copy, quick first and compared in full `compareAfterMs` later.
- `copyFirst`: one read asked of the copy once a page load.

Additive; no caller changes.

## 0.29.0 — 2026-12-18

A page-open timing also says how long the page **could not respond** (EVE-10; record
a-page-open-timing-also-carries-its-longest-freeze): `longestFreezeMs`, `longestFreezeAtMs` (from the open's start; left
out when there was none) and `frozenMs` (all of them together), each clipped to the open. `browserPage` reads them from
Chromium's long tasks; a browser that does not report those sends none of the three. Passed on only by an Estiva ID
whose list has the fields. Additive; no caller changes.

## 0.28.2 — 2026-12-18

A question about one file no longer walks every change the copy on the device holds (EVE-10). The copy compared its
indexes by gathering each of them, so a lookup by address also gathered every event of the kind; it now sizes them
first and gathers only the smallest. Answers are the same.

## 0.28.1 — 2026-12-18

An error whose report could not be sent (no network) is sent when the same error is reported again, once (PEEKS-26). It
used to count as sent.

## 0.28.0 — 2026-12-17

A page-open timing also says its **slowest relay request** (EVE-9; record
a-page-open-timing-also-carries-its-slowest-relay-request): `slowestRelayMs` (its wait inside the open),
`slowestRelayLane` (`web`, `live`, `catch-up`, `info`), `slowestRelayBeforeLive` and `slowestRelayKinds` (the event
kinds its filters name, at most 12, numbers only). `waitingOn('relay', ask?)` takes the request's `RelayAsk`; the tally
keeps only what the list allows. `kindsAsked(filters)` reads the kinds for an app's own requests. Sent only by an app
whose timer keeps a tally, and passed on only by an Estiva ID whose list has the fields (estiva-id#141). Additive; no
caller changes.

## 0.27.0 — 2026-12-09

**`LiveClient.watch(filters, listener)`**: hear what matches a filter, stored and live, on the tab's one connection,
for a read that is not by Folder (589dd295: the highlights marked from a page by `#o`, which may be filed in another
team, and their changes by `#O`). One REQ per call. Additive; no caller changes.

## 0.26.0 — 2026-12-08

A page-open timing can say where its wait went (EVE-1; record
a-page-open-timing-also-carries-where-its-wait-went-and-a-move-inside-the-app-sends-it-too).
`createPageTimer({ tally: { kept } })` keeps a tally of each open, a move
inside the app included, and sends beside the wait six steps that add up to
it — `spentSignInMs`, `spentCodeMs`, `spentCopyMs`, `spentIdMs`,
`spentRelayMs`, `spentWorkMs`, each moment in the first of them it belongs
to — the two counts `idAsks` and `relayAsks`, and on a page load `kept`.
Without `tally` nothing of it is kept or sent, so an app adopts it on its own
release. Requests are told about with the new `waitingOn('id' | 'relay')`,
which returns the function to call when the answer is in; the shared signer
(`@estiva-app/identity` 0.5.0) and the live relay (`@estiva-app/protocol`
0.76.0) already call it, through a global hook, so an app only adds its own
request paths. Only the time and the count are kept, never what was asked.

## 0.25.0

The refresh scheduler reads once when the relay's pause ends. A turn the pause
skipped is owed and runs a second after the pause is over (the relay rounds
its wait down), once per subscriber however many turns were skipped, in a
visible tab only. `subscribe` now returns a handle: call it to unsubscribe as
before, and call its `owe()` when a read of the subscriber's was refused on
quota outside the timer (a live update's re-read, a first read), to have it
asked again when the pause ends. Before, a skipped turn was dropped and the
page read on its next trigger: up to an interval late, and not at all where
the timer is off under a live socket. On 8 Dec an open Ship issue showed a
comment written during the wait only when the tab was focused, 100 s after the
wait ended (SHIPP-4).

## 0.24.0

A device copy past its cap forgets every question an event it trims had
answered, so a reopen asks the relay for it instead of answering it short
from the copy with nothing said missing. Before, a trimmed event's question
was answered without it. This lets an app keep its copy smaller than the
20,000 default: Miky's Ship copy had grown to 15,177 events (20 MB), and
reading and folding it at every open was most of a 3.5 s reload.

## 0.23.0

The page timer's `steps(ready)` is given the page's own clock when the page
was ready, and a step may name `last`, the relay's last answer before then. It
is sent as `lastMs`, like the other steps. A reload had its first answer at
1.6 s and was ready at 4.1 s, and the steps could not say whether those 2.5 s
were more relay rounds or work on the device. Decision record:
`a-page-open-timing-also-carries-the-relays-last-answer-before-the-screen-was-current`.

## 0.22.0

The page timer takes an optional `steps()`: when a page load had read its copy
on the device, first asked the relay and had the relay's first answer, each on
the page's own clock. They are sent beside the wait as `copyMs`, `askMs` and
`answerMs`, from the same start, only for the open the page loaded with, and
only when they fall inside the wait. A one-number timing could not say whether
a slow reopen lost its time on the device or at the relay. Decision record:
`a-page-open-timing-also-carries-when-the-copy-was-read-and-the-relay-asked-and-answered`.

## 0.21.0

A NIP-77 comparison waits for a slot among the comparisons, not among the
REQs. The socket reader kept at most 4 REQs and comparisons open together, for
the relay's send queue of events; a comparison sends fingerprints and ids, never
events. Sharing the 4, the comparison of a whole issue list, which the relay
took 1.4–4.3 s to answer for about 1,100 issues, held a slot through it, and the
small comparisons a reopened screen waits for went out three at a time behind
it: a Ship topic was whole at 3.5 s and 4.1 s. Comparisons now have their own
`MAX_COMPARISONS_IN_FLIGHT` (6; the relay keeps at most 8 open per
connection), beside `MAX_REQS_IN_FLIGHT` (4). `waiting()` also says what the
comparisons hold and wait for.

## 0.20.2

A whole answer in the copy stays whole after `queryAll`'s last page. The copy
remembers an answer by its filter without `since` and `until`, and an answer
for a window of time is not whole; so the one more page `queryAll` asks at the
oldest second it read, to confirm the end, marked the all-time answer it had
just completed as not whole, and the copy then refused that question. Ship's
Teams list asks the team rosters this way: in about half of reopens it waited
3.4–7.2 s for the relay, holding the whole screen back. A
time-bounded answer now leaves a whole answer whole unless it was cut by its
limit, which may have left events out.

## 0.20.1

The copy remembers a set of files read by their ids alone. Interop reads every
form a file may have had (§6.15) by `#d` with no `authors`, and a `limit` of
ids × forms; the copy judged that `limit` able to cut the answer and kept no
list for it, so the read was never answered from the copy, the whole set or
one file of it. Peek's Open work and Screener files waited for the relay on
every reopen: 7–9 s into Miky's Desk on 4 Dec, once the socket's first window
was spent (was 1.9 s on 3 Dec only while the relay answered within it). Such a
read is now bounded at one first record per kind and file. An answer that
fills that limit, which only two people's files under one id can do, is still
not remembered.

## 0.20.0

The error reporter sends no failure from a page that is leaving. `listen(window)`
now also watches `beforeunload` and `pagehide`; for ten seconds after either,
or until `pageshow` says the page stayed, `failure()` sends nothing. A reload or
a second open mid-load cancels the page's own reads, and it drew "Could not
load" for them in a moment nobody saw: Ship's own guard (SHI-68) stopped that
there on 23 Nov, and Peek and Leaf kept filing it (Sentry PEEK-9, LEAF-3;
PEE-86). The rule now lives here, for all three. Crashes and refused writes
are reported as before. `ErrorEventTarget` takes the three new event types; a
window already fits it.

## 0.19.2

After the relay refuses a read for the person's quota, the socket reader sends
again as soon as the relay's window starts again (`Pacer.relayRollsOver`). It
used to wait out the relay's pause and then a second wait, until the frames it
sent before the refusal aged out of its own window. Buzz meters a fixed window,
so those frames no longer count once it resets. With Peek's quota spent beside
it, Miky's Ship Topics reopen was whole at 11.0 s, about 3 s of it this wait
(SPD-7). The app's share of the window is unchanged. Nothing changes on the
wire except when a retry goes out.

## 0.19.1

A question the copy on the device answered with nothing is asked whole on a
reopen, never only for what is newer. An empty answer names no team, so no
roster was compared for it, and what it lacked may be old: an issue in a team
the person joined while the app was closed stayed "not available" until the
comparison after, about 20 s later (SPD-6 kickoff). Such a question costs what
it answers. Nothing changes on the wire.

## 0.19.0

The copy on the device reads back several times faster: Miky's Ship copy,
6,900 events in 9.4 MB, took 0.2–0.3 s to read as one row per event and
0.04–0.08 s as a few rows of text. Nothing changes on the wire.

- `indexedDbSnapshotStorage` keeps a scope's events in `SNAPSHOT_BLOCKS` (16)
  rows of JSON text, by the first hex digit of each id, and its lists as one
  string, in the database `snapshotDatabaseName(name)` (`<name>.2`). Every tab
  puts and removes an event in the same block, so no event is held twice.
- A copy kept in the old layout (`name`, one row per event) is moved into
  blocks on its first load and that database deleted: nobody's copy is
  dropped and nothing is downloaded again. A sign-out in any tab since the
  load began wins, and the old copy is not written back. A tab that finds the
  copy already moved by another reads that. `clear()` deletes the old database
  too, for a tab still on an older build. Reaching the old database is given
  up after a second, or as soon as it is blocked (a tab on an older build holds
  it open): the load goes on without it, never waits.
- Not covered here: a sign-out made in a tab still on a build before 0.19
  clears only the old database. Each app wipes its copy when it next opens
  with that person signed out (Ship already does; Peek from its 0.19 bump).
- `IdbFactoryLike.deleteDatabase` (optional), `snapshotRecordFromRows(meta,
  blocks)` for an app that reads the rows itself before its code has loaded
  (Ship's `index.html`), and the row types `StoredSnapshotMeta` and
  `StoredSnapshotBlock`.

## 0.18.0

A copy that answers a list read paged to its end, so Ship can draw every
screen from it (SPD-5). Nothing changes on the wire.

- `snapshot.keepWholeList(filter, events)`: a list read (`fields`) whose
  reader stepped `until` back until the list ended, every page's answer
  together. It is kept as the one answer to the list with no `limit` or
  `until`, however many first records it has; one page of the relay's whole
  limit may be cut, so the copy never takes a single page for the whole list.
  A file the next whole list leaves out (deleted) is gone from its answer.
  A page that came back short is still never taken for the whole list: the
  relay leaves deleted files out of a page.
- An open read (a list read with `text`) is kept under its own filter, for an
  app that asks it with `snapshot.held`. `answerFromCopy` still never answers
  one: Peek writes on the text it opens.

## 0.17.1

`TimesCopy.reload({ device })`: a new page load, as `CaughtUpAt.reload` makes
one, so an app's tests can sign out in one test and keep rows in the next
(SPD-3, Peek's sign-out test of its times copy).

## 0.17.0

The last two pieces of Peek's copy that were Peek's own, moved here so Ship
and Leaf can draw their lists of files from a copy (SPD-3). Nothing changes on
the wire.

- `answerFromCopy(snapshot, filters)`: what the copy says for a read, list
  reads (`fields`) answered by their last answer beside the plain reads asked
  with them, in the relay's order; `null` when the copy cannot say for one.
- `createTimesCopy({ storageKey, storage })`: the times read (`"fields":
  "times"`) kept on the device and caught up by what is new. Each app names its
  own key (Peek: `peek.timesCopy`), so each copy lasts as long as its own
  app's sign-in. `read(relayUrl, pubkey, filters, reads)` and `clear()`.
- Tests: the IndexedDB storage of remembered lists, across page loads,
  sign-out and a version change.

## 0.16.1

`failureReasonOf` no longer files the relay's own 401s as `signed-out`. A
relay refusal in its `NIP-98: …` words is about one request's authorization,
never the sign-in: a refused replay (a request resent after its connection
dropped) is `not-reached`, any other is `other`. Estiva ID's 401 and
`SignerTokenExpired` stay `signed-out`. Sentry filed SHIP-M, 23 Nov, as "the
sign-in had ended" when the relay had refused three resent reads.

## 0.16.0

Peek's reopen order and its socket reader, moved here so Ship and Leaf can
use what Peek has proven (4fdfb448). Nothing changes on the wire: the same
reads, comparisons and order, from code the app configures.

- `createSocketReader(options)`: reads over the tab's live socket, packed and
  paced, handed back for HTTP when the socket cannot answer; `reconcile` sends
  one NEG-OPEN. The app passes `pacing` (its share of the person's allowance),
  `frames` (its frame shaper), and `onRequest`, `onAnswered`, `onRead` for its
  meters. With `answerOf`, `QueryLane`, `SocketReader` and the relay's limits
  (`MAX_FILTERS_PER_REQ`, `EOSE_TIMEOUT_MS`, …).
- `createCopyCatchUp({ speaksNip77 })`: the catch-up from the copy, in the
  order of the record a-reopen-asks-what-is-new-first-and-compares-in-full-after
  — rosters compared in full first, other questions asked from their last
  whole answer less `QUICK_MARGIN_SECS`, full comparisons after. One per page
  load; `catchUps()` says what each read did.
- `createCaughtUpAt({ storageKey, storage })`: when each question last had a
  whole answer, kept on the device under the app's key once the copy holding
  it is saved, and wiped at sign-out.

## 0.15.1

A file list whose files changed since it was last asked catches up from the
lists it replaces, instead of being read again whole. Interop pools a set of
files into `#d` lists cut in arrival order, so one new or moved issue makes a
list the copy never answered; on Miky's reopen after an hour away (27 Nov)
that read 628 KB and 174 KB of issues the copy already held.

- `held()` of a list read the copy never answered (`"fields": "newest"` with
  `#d`) is what its remembered lists of the same shape (the same key but for
  `#d`) hold for the asked files: each first record it matches and each change
  those lists carried for one. `null` when none holds any of them, as before.
- `caughtUp()` remembers such a list from that set, less what the relay no
  longer lists, plus what it fetched.

## 0.15.0

A catch-up refused for the person's quota waits out the pause and compares
again, instead of asking the question whole (THE-15). The relay's quota is the
person's, spent by all their apps, and its pause is short (buzz counts it over
5 s); asking whole the moment it said to back off cost one of Miky's reopens
7 MB more on 26 Nov.

- `catchUp` reads a refused reconciliation's `rate-limited: … retry in Ns`
  and, when the stated wait (at least 1 s) is at most `quotaWaitMs` (default
  `CATCH_UP_QUOTA_WAIT_MS`, 5 s), waits it and compares that question once
  more. A refusal that names no wait, a longer one, or a second refusal asks
  the question whole, as before.
- `CatchUpOptions.sleep` for a test's clock.

## 0.14.0

A file list (SPEC §6.13, `"fields": "newest"`) catches up from the copy too
(THE-9). The copy remembers the ids of each list's last answer — its first
records, and the changes whose `a` names one of them — and `catchUp` tells the
relay those, downloading only what changed since: a reopen with nothing new
fetches none of the list again. Needs a relay whose NIP-77 takes `fields`
(buzz from estiva-app/buzz#74); one that refuses it gets the list asked plainly.

- `held(filter)` answers a list read with its last answer's events, and `null`
  for one never answered or whose `limit` could cut it. Only a `limit` at least
  the most first records the filter can match (interop's `authors`, one kind
  and `#d`) leaves a list catch-up-able.
- After a catch-up, a list's ids are what it held, less what the relay no
  longer lists, plus what it fetched. An id leaving a list leaves only that
  list: a replaced change or a deleted file stays held and readable by id.
- A plain answer to several filters is split per list: a first record to each
  list it matches, a change to the lists of the file its `a` names. An answer
  of the relay's whole page of first records (1,000) is not remembered.
- A list is never windowed or split by time: its `since` and `until` pick first
  records, and a change goes with its file. A list the relay calls too big is
  asked plainly.
- Stored with the copy (`SnapshotRecord.lists`), written only when a list
  changed; a save of events alone keeps the stored lists. At most
  `SNAPSHOT_MAX_LISTS` (500, option `maxLists`) are remembered, the least
  recently answered forgotten first. `snapshotListKey(filter)` is exported.
- Not covered: interop's team listing asks `#buzz-channel` beside `#h`, which
  neither the copy nor a catch-up takes; it is still asked plainly until
  interop finds a team's projects by §6.13's rule (a blocker in the project).

## 0.13.1

A windowed question (`limit`) caught up from a copy that holds more than its
window no longer answers older events the relay did not compare (THE-6 review).
When messages in the window were deleted, or a team in it was lost, older
held events below the window filled the gap, and those could be deleted or out
of reach too. Now only what the relay compared counts; a window left short is
asked again, as the code already intended.

## 0.13.0

The copy on the device can catch a question up with NIP-77 (THE-5). It
downloads only what it is missing and drops what is gone or can no longer be
read, where today it asks for everything again. Needs `@estiva-app/protocol`
0.70.0 for `LiveRelay.reconcile`.

- `catchUp(snapshot, filters, relay, options?)` catches each filter up and
  returns the answer asking again would give, with what it cost (`reconciled`,
  `asked`, `fetched`, `dropped`). For each filter it asks plainly instead when
  the relay does not speak NIP-77 or refuses, when the filter is one the copy
  cannot judge (`search`), when it holds fewer than `CATCH_UP_SMALLEST_HELD`
  events, or when a windowed (`limit`) question's window moved further than
  catching up saves. A question the relay calls too big is split by time. The
  relay side is `CatchUpRelay`: whether it speaks NIP-77
  (`relaySpeaksNip77(nip11)`), `reconcile`, and a plain `query`.
- `EventSnapshot.held(filter)` and `caughtUp(asked, reconciled, fetched,
  gone)` are the copy's two halves of a catch-up. A catch-up also marks every
  event the relay still returns as seen, so the events it never sends again
  are not the first to be trimmed.
- Fixed: a question with no `limit`, or with one past the relay's own 1,000
  (`relayMaxLimit`, `SNAPSHOT_RELAY_MAX_LIMIT`), was treated as answered in
  full. A copy holding more than 1,000 matches then dropped the older ones the
  relay had simply not sent.
- `SNAPSHOT_MAX_EVENTS` goes from 10,000 to 20,000. One open of Peek's Desk
  reads 9,000–12,000 events, so a copy capped at 10,000 dropped part of what
  every reopen reads, and a catch-up would have fetched that part again each
  time.

## 0.12.0

A failure report says why (Miky, 23 Nov). Sentry filed every "Could not load"
in an app under one error, so nine reports after the per-minute fixes could
not be told from the limit without reading two servers' logs; none was it.

- `FAILURE_REASONS` and `FailureReason`: `told-to-wait` (the relay's
  per-minute limit), `id-told-to-wait` (Estiva ID's own limit), `relay-busy`,
  `signed-out`, `not-reached`, `no-access`, `other`. Estiva ID keeps the same
  list and files each reason of a failure as its own error.
- `reporter.failure(what, reason?)`, and the reporter's `reason` option for a
  screen that holds only "it failed". The body's `reason` is sent only for a
  failure and only from the list; a failure nothing was heard for carries
  none and stays in the error it was in. Once per name and reason per screen.
- `failureReasonOf(error, status?, from?)` reads the reason from what a
  request threw or answered (its `name`, its status, the relay's prefix); the
  wording is never sent. `from: 'id'` is for Estiva ID's answers: its 429 is
  `id-told-to-wait`, never the relay's limit.
- `createHeardFailures()`: the app's transport calls `heard(reason)` on each
  failed request, and `recent()` is the latest one within `HEARD_FOR_MS`
  (15 s), for the `reason` option.

## 0.11.0

The page-open timer counts a new tab's sign-in pass, and Peek's saved picture
is a second number (Miky, 19 Nov).

- `pageTimer.leaving()`: call it just before the tab leaves for Estiva ID to
  sign in. The open still running goes on in the page the tab comes back to,
  from its own start, as the speed kit counts it; nothing is sent from the
  page that left. `browserPage(window)` keeps it in the tab's
  `sessionStorage`, taken once, and only if the next page starts within 10 s
  of leaving (a sign-in that asked for a passkey is not the wait we time).
- `picture: () => number | undefined`: when the page load drew a saved
  picture of the page first, the moment it showed on the page's clock. The
  load's timing then carries `pictureMs`, from the same start as `waitMs`;
  an open inside the app never does.

## 0.10.0

A page-open timer beside the error reporter: how long a person waited for a
page to open goes to Estiva ID's `POST /timing`, signed in, and on to Sentry
(record page-open-timings-go-to-sentry-named-by-the-person-built-from-an-allowed-list).

- `createPageTimer({ endpoint, release, token, screen, screens, page })` gives
  `loaded()` (call once at boot: a new tab or a reload, timed from the page's
  own start), `opened()` (call as the app navigates: a click, back or forward)
  and `stop()`. `browserPage(window)` is the `page` for a real tab.
- The wait ends when the last loading placeholder outside `aside` and `nav`
  went (`PLACEHOLDER_SELECTOR`, the speed kit recorder's own) and none came
  back for `quietMs` (1 s). An open with no placeholder by
  `noPlaceholderAfterMs` (5 s), or left before one showed, is sent as
  `ready: 'no-placeholder'`; one still loading after `giveUpAfterMs` (60 s) as
  `'gave-up'`.
- The body is `{ release, screen, how, waitMs, ready }` and nothing else;
  `how` is `new-tab`, `reload` or `in-app`. A screen off `screens` is
  `<unknown>`.
- An open the person leaves while it is still loading (another page, another
  tab) is sent as `ready: 'left'`, the wait until they left, counted apart
  (Miky, 19 Nov). Thrown away: an open in a tab hidden from the start, one
  hidden before anything drew, any while signed out, and one that fails to send.
- Its own allowance, `maxPerHour` (120) per tab, apart from the error
  reporter's. The page is watched only while an open runs.

## 0.9.0

A failure the app tells a person about, and a write the relay refuses, are
reported too (PROD-5), not only crashes.

- `reporter.failure(what)`: what failed, one of `FAILURES` (`not-sent`,
  `not-saved`, `not-moved`, `not-loaded`, `sign-in-failed`, …); a name off the
  list is sent as `unnamed`. The message the person saw is never sent: most
  name a title, a person or the relay's own sentence.
- `reporter.refused(code)`: the relay's refusal code as protocol's
  `refusalCodeOf` reads it (`archived`, `busy`, `http-500`); any other shape is
  sent as `uncoded`. Records a `write-refused` step.
- Both are sent once per name per screen per tab, with no wording and no frames, under
  their own ceiling (`maxHandledPerTab`, default 10) apart from crashes, so a
  relay that keeps refusing cannot use up the crash budget. A relay answering
  "busy" a hundred times sends one report.
- The body gains `named` and `how: 'failure' | 'refused'`; Estiva ID keeps the
  same list. `report(error, how)` takes only the crash kinds.

## 0.8.0

An error reporter every app shares (PROD-2): when a part of the page breaks, a
short report goes to Estiva ID's `POST /report`, signed in, and on to Sentry.

- `createErrorReporter({ endpoint, release, origin, token, screen, screens })`
  gives `report(error, how)`, `step({ screen } | { action })` and
  `listen(window)`. `screens` is the app's list of route patterns.
- A report is built from a fixed list: the kind of error, its wording with
  quoted text, unquoted input, addresses and long ids removed (`scrubMessage`),
  the stack frames in the app's own `/assets/` bundles (`readFrames`; any other
  frame keeps neither file nor name, and a line of the error's own wording is
  never read as a frame), the screen as one of `screens` (else `<unknown>`),
  the release, and the last ten steps, each rebuilt as a listed screen or one
  of our named actions. Anything thrown that is not an `Error` is reported by
  its kind alone.
- Each kind of error is sent once per tab, ten at most; nothing is sent while
  signed out, and a failed send never throws into the page.

## 0.7.1

A reaction or its taking back now reaches a Folder watch (COMM-4).

- `watchFolders` used to drop every event without an `h` tag. A `kind:7` and a
  `kind:5` carry none: the relay files them under their target's Folder and
  sends them only to a subscription naming it. A subscription naming one
  Folder now hands them to it. One naming several still drops them: nothing
  says which Folder, and handing one to each would make a wide watch (Ship's)
  re-read them all. Seen on production: a
  reaction QA-1 added in Peek reached an open Leaf tab's socket and never its
  comment column.

## 0.7.0

Loading what is opened next, without slowing a click (PEE-5, Peek opens
instantly). Additive.

- `createPacer` — Peek's socket pacer (OPT-2), moved here, with lanes. `click`
  is as before: newest first, a read waiting past `STARVED_AFTER_MS` first,
  spilling to HTTP when allowed. `ahead` takes only what a window leaves over —
  never while a click waits, never past `perWindow - reserve` (a quarter by
  default) — in the order asked, and over HTTP only when its own `spill`
  allows. `promote()` moves the waiting
  `ahead` reads into the click lane; `waiting()` counts both.
- `createInFlight(max, aheadMax)` — at most `max` REQs on the wire, at most
  `aheadMax` of them `ahead`; a freed slot goes to a waiting click first.
- `loadAhead(steps, { concurrency })` — an app's steps in order, `concurrency`
  (2) at a time, once; the first that throws stops it, `stop()` starts nothing
  more, and `done` says what loaded and why it stopped.

## 0.6.1

The copy writes only what changed (PEE-4, Peek opens instantly). A relay answer
used to mark every event it carried for writing, held already or not, so each
Peek page load re-wrote thousands of unchanged events. A reload during such a
write waited behind it: as QA-1, the copy took 2–6 s to be read and a topic
opened after a reload waited for the relay instead.

- An event the copy already holds, unchanged — same signature, content and kept
  plaintext — is written again only when its last-seen time is
  `SNAPSHOT_SEEN_REFRESH_MS` (an hour, `seenRefreshMs` to change it) old. In
  memory its last-seen time is always the newest, so this page drops the least
  recently seen past `maxEvents` as before; a copy read after a reload may be
  out by up to that hour.
- Measured on Peek's first-load probe as QA-1: after a reload, each save puts
  0–10 events instead of 800–2,400, and the copy is read in 0.2–0.3 s.

## 0.6.0

The copy answers a pooled list it has seen every value of (PEE-4, Peek opens
instantly). Additive; a copy written by 0.5 is read as before.

Apps pool a set into one list — `'#e': [the newest messages]`,
`'#a': [25 addresses]`, `authors: [everyone named]` — and the list changes
whenever the set does, so after a reload a read asked a list the relay never
saw, though it had answered every value in it. Such a filter is now answered
when, for one of its list fields, filters the same in every other field
(`limit` aside) were answered **whole** and their lists hold every value it
asks. Whole means not cut by its `limit` — under it, or past the most events
the filter can match (one version of each replaceable event per author, of each
addressable one per author and `d`, one event per id) — and asked with no
`since` or `until`: an answer from a cursor on says nothing about before it.

- `answer` and the corrections a relay answer makes look only at the held
  events of the filter's `ids`, else its `kinds`, not the whole copy: on a
  reload at Peek's Topics, about a hundred reads spent 64 ms scanning it.
- `SnapshotRecord.whole` and `SnapshotChange.whole`: the keys of filters whose
  last answer was whole. Both storages keep them; a record without them covers
  nothing until its filters are answered again.

## 0.5.0

A copy on the device a reload draws from (PEE-2, Peek opens instantly). Additive.

`createEventSnapshot` keeps one person's signed events from one relay —
never a folded view — and answers the same filters from them on the next
load, before the relay has. Every relay answer it takes in is also a
correction, since the relay has no sequence number to replay: what matches a
filter the relay just answered and is not in that answer is dropped (a
deletion, a lost Folder); a cut answer judges only the window it covers; a
`kind:5` drops what its own author signed; a replaceable event keeps its
newest. A filter it never saw answered is not answered (`null`), and `since`
and `until` are not part of a filter's key. It keeps the plaintext of a
person's own blob beside its event, so the same ciphertext is never
decrypted twice.

- `createEventSnapshot({ storage, scope, version, maxEvents?, saveAfterMs?, now?, timers? })`
  → `{ ready, answer(filters), absorb(filters, events), plaintextOf, keepPlaintext, size, flush, close, discard }`.
  An answer absorbed before `ready` is applied over the stored copy; a failed
  save is asked again; `close` writes what changed, `discard` (sign-out) does not.
  A `kind:5` drops `e` targets and `a` coordinates its own author signed.
  A plaintext is kept only beside the person's own replaceable event.
- `SnapshotStorage` — `load(scope)` → `{ epoch, record }`, `save(scope, change)`
  with `change.epoch`, `clear()`. `clear` counts a sign-out, and a save naming
  an older count writes nothing: a copy opened before a sign-out, in any tab,
  cannot write the person's data back after it.
  A copy written under another `version` is dropped unread; past `maxEvents`
  (10,000) the least recently seen go.
- `indexedDbSnapshotStorage(indexedDB, name?)` — the browser's storage, the
  factory passed in (the package compiles without `lib: dom`);
  `memorySnapshotStorage()` for tests and browsers without it; `clear()` is
  sign-out.
- `snapshotScope(relayUrl, pubkey)`, `snapshotFilterKey(filter)`,
  `matchesSnapshotFilter(filter, event)`.

## 0.4.0

One read a tab holds on to, and reads again when it fails (FOL-5). Additive.

`createRetryingRead` is Peek's FOL-42 `useFolders` without React or a relay:
a failure is read again on a backoff (5 s doubling to 60 s, or the relay's own
`retry in Ns` for a quota refusal), a failure never replaces a good answer, and
the answer is held past the component that asked. Ship's Folder listing read
once and turned one failure into an empty list for the session, which dropped
every project out of its team until a reload.

- `createRetryingRead<T>({ retryable?, firstRetryMs?, maxRetryMs?, freshMs?, now?, timers? })`
  → `{ snapshot, subscribe, ensure(load), reload(load), dispose, clear }`.
  Wrap it with `useSyncExternalStore(read.subscribe, read.snapshot)`. Retries
  run only while something is subscribed; `clear()` forgets the answer, and a
  read in flight across it writes nothing.
- `retryDelayMs(failures, error)`, `RETRY_FIRST_MS`, `RETRY_MAX_MS`.

## 0.3.1

Subscribers on one interval share one timer (PER-6). No API change.

0.3.0 started a `setInterval` per subscriber, at the moment it subscribed, so
three views on one page on the same 10 s woke at three unrelated phases — Ship's
project page read every ~3 s, and never inside the 1 s merge. Now there is one
timer per distinct `intervalMs`, and every subscriber on it wakes in the same
tick.

- A subscriber that joined less than half an interval ago sits out a tick: its
  caller has just done its own first read. Its first scheduled refresh comes
  between 0.5× and 1.5× the interval after subscribing, then on the shared beat.
- Different intervals still have separate timers, and separate phases.

## 0.3.0

When a tab re-reads, and when the relay has asked it to wait (PER-13). Additive.

Ship's `useRefresh` + `relayBudget` taken out of the app, so Peek can stop
firing every read twice per tab switch and stop retrying refused reads in a
herd. On 2026-09-23 one person's key reached 306 requests in a minute across
two Peek tabs and a Ship tab, against buzz's 300-per-pubkey window.

- `createRefreshScheduler({ document, window, budget })` — one `focus` and one
  `visibilitychange` listener per tab, fanned out to every subscriber. Two
  triggers inside `mergeMs` (default 1 s) are one read, per subscriber. The
  interval never runs in a hidden tab. Nothing runs while the budget is paused,
  and nothing is queued for when it ends.
- `createRelayBudget({ channel? })` — the pause the relay's `retry in N s`
  names. Extends, never shortens. `whenClear()` resolves once it has passed.
  Given a `BroadcastChannel`, a pause one tab learns holds in the app's others.
- `isRateLimited`, `retryHintMs`, `DEFAULT_BACKOFF_MS`, `MIN_BACKOFF_MS`,
  `DEFAULT_MERGE_MS`.

## 0.2.0

A Folder notification may carry the event that caused it (PER-8). Additive:
every existing listener keeps compiling and behaving as before.

- `watchFolders`' listener is called `(folder, event)`. The wide filter always
  had the event in hand and dropped it, so a reader that keeps what it has read
  — Peek's sidebar, which re-read 90 days of every Folder to learn about the one
  message the socket had just delivered — had nothing to apply and could only
  re-read, against a relay quota metered per HTTP request.
- `watchFolders` takes `since`, bounding what the REQ replays on subscribe and
  on every reconnect. Without it the relay replays up to its default limit,
  shared across every Folder in the filter.
- `FolderListener` is `(event?) => void` and `FolderActivity.notify` takes the
  event. A notification with nothing to carry — another app's record moved —
  still sends none, so a missing event means "re-read", never "nothing".

## 0.1.0

First release. The plumbing a second consumer of the live socket needs, taken
out of `peek-app/src/nostr/liveTopics.ts` and refactored to take its
environment injected rather than relocated — ADR 0002 §10 scores that file ❌
on constraint 1 and ❌ on constraint 2, so a `git mv` was never available.

- `createLiveClient` / `createLiveClientHolder` — one socket per tab, the
  credential read per connect, and the network coming back. The holder is a
  mechanism; the single module binding stays in the app.
- `watchFolders` — a whole workspace in one REQ per 128 Folders, reporting
  which Folder changed rather than what changed. This is the capability the
  second consumer forced: `createChannelSubscriptions` is one REQ per channel,
  which a 34-Folder workspace pays on every connect and reconnect against a
  budget that refuses the 51st unpaced REQ.
- `createFolderActivity` — from Peek's `foreignActivity.ts`, which was already
  written as a factory for this reason and came over unchanged in substance.
  Renamed because "foreign" was Peek's framing: a workspace reader watching its
  own Folders is in the same position mechanically.
- `browserOnlineSource` / `assumeOnline` — `navigator.onLine` and the two window
  events as an injected source, so nothing here touches a global at module
  scope and the suite runs with no DOM.

`liveProjection.ts` and `freshness.ts` stayed in Peek on purpose: the first is
Convex-shaped, the second is product voice.
