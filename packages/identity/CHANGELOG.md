# @estiva-app/identity

## 0.15.0 — 2026-12-23

- An app on its sign-in screen goes back by itself once the person it was open for is signed in again on this browser, after one tap in any app (PEEKS-32; SPEC §4.4). Pass `client.comeBack(() => returnTo)` to `deviceKeys().checkWhileSignedOut(back)` on that screen, except for a reason a sign-in cannot clear (`isRecoverable`). It asks the signer who is signed in when the screen appears, when the tab is looked at again, and when the signer says unasked that somebody signed in (`{ result: "signed_in" }` with no id, SPEC §4.3). It leaves with `prompt=none`, for that person only, and not again after a return that failed until there is a new sign-in or a click. Without the argument nothing changes.
- `createEstivaId`: whom the app was open for is kept under `<keyPrefix>.openFor` once the sign-in ends (`clearSession`, a refused renewal). `beginSignOut` removes it, and `<keyPrefix>.returnAs` in the per-tab store. An app that clears its storage for a sign-out elsewhere must remove both too, so that nothing of the person stays and the app then waits for a click.
- `completeSignIn` throws `SignedInAsSomeoneElse`, and keeps nothing, when an automatic return finds another person signed in. It carries `returnTo`: show the ordinary sign-in screen there, not a failure.
- `deviceSigner`: `connect()` and `onSignedIn`.

## 0.14.1 — 2026-12-23

- `deviceSigner`, `deviceFirst` and `deviceKeys`: an encrypt or decrypt is one request to the signer, not two (PEEKS-22). Who is signed in is asked once per page and shared with signing, as SPEC §4.3 says; each encrypt and decrypt then names the app's own pubkey as the peer. An account switched in another tab is still signed out: the signer refuses a peer that is not its person (`peer_not_allowed`), and `encryptToSelf` and `decryptFromSelf` called with a pubkey report that as `DeviceSignerSignedOut`. Without a pubkey they ask who is signed in each time, as before.

## 0.14.0 — 2026-12-23

- `runSignedOutPage`: an app's own signed-out page, which the identity service sends the tab through at a sign-out, so a sign-out anywhere clears what this app keeps in the browser, open or closed (LEAFO-12; SPEC §4.4). It clears only when the identity service sent the tab, holds the tab for at most half a second (`SIGNED_OUT_PAGE_LIMIT_MS`), and always sends it back to `/logout/next`. The page carries `<meta name="signed-out-page" content="1">` (`SIGNED_OUT_PAGE_MARKER`), which the identity service reads before it sends the tab there.
- `leaveSignOutNote`, `signOutNote`: a cookie on the domain the identity service shares with its apps, so an app a sign-out could not reach (it did not answer, or there was no network) learns of it as it opens and clears before it draws.
- `watchSignOutNote`: the same for a page that is already open, or that the browser brings back; it clears and starts over within five seconds. An app that asks "Leave site?" checks `isStartingOver` first.

## 0.13.1 — 2026-12-18

- `deviceSigner`: "Try again" pressed while an older request still waits on a signer page that does not answer is signed once Estiva ID is back (PEEKS-26). It failed with the older request: requests shared the older one's check of who is signed in, and the new request was never given a page loaded after it was asked. Now a request made after a silence makes its own check, and one still silent when the loaded page has had its 15 s is sent to a new page. Each request still fails in its own time when nothing answers.
- `deviceFirst`: each encrypt and decrypt compares the signer's person with the app's sign-in, from the answer it already asks for; the separate check before the first one is gone. `encryptToSelf` and `decryptFromSelf` take the pubkey to compare with as an optional second argument.

## 0.13.0 — 2026-12-18

- `deviceKeys`: `signerSilent()`, true while a request has met silence and is being asked again; `subscribe` hears each change. An app still loading says "Wait a moment…" on it (PEEKS-26). `deviceSigner` gains `onSilent` for the same.
- `deviceKeys`: the two `onSignerReport` errors have their own names, `DeviceSignerSilent` and `SigningThroughEstivaId`: built on one line, the second was dropped as a repeat of the first. A silence is told when it happens, if the browser is online, and again, as the same error, when the signer next answers. With `@estiva-app/platform` 0.28.1, whose reporter sends an error again when its first report could not go out, a laptop that woke with no network still reports it.
- `SignerNoAnswer` from a silent signer reads "Estiva ID did not answer. Try again.", for the screens that show an error's own words.

## 0.12.0 — 2026-12-18

- `deviceFirst` and `deviceKeys`: a signer that stays silent on an address it answers for fails the request with `SignerNoAnswer`, which the app shows as a failed load, and the page keeps asking the device (PEEKS-26; SPEC §4.3: silence is unreachable, never absent). Estiva ID's `/sign` and `/nip44/*` are asked only on an address the app's own list says the signer does not answer (a preview, a local build) and on `not_on_device`. A request that names no person, on a page whose sign-in has ended meanwhile, is refused as signed out (`SignedOutOfEstivaId`) where the signer answers.
- `deviceSigner` and `frameTransport`: a request with no answer after 5 s (30 s if the signer has answered on this page) loads the signer's page again, in a new frame, and is sent again under a new id; it fails if the new page is silent too, 15 s after it loaded (`DEVICE_RETRY_MS`). The network or the tab coming back while a request has met silence, and the first request after a failure, ask a new page at once. A page holding a request that waits on the passkey tap is never loaded again. `DeviceSignerTransport.reload` is optional; without it silence is final at the first deadline, as before.
- `deviceKeys`: `onSignerReport(error)`, once per page per reason, for the app's error reports: `device signer did not answer`, or `signing through Estiva ID: key not on devices`. The reason only, never the key, the content or who. `deviceFirst` gains `onNoAnswer` for the same.

## 0.11.0 — 2026-12-17

- `deviceSigner` and `deviceKeys`: `onSignedOut` is also called when the signer says **unasked** that the person is no longer signed in to Estiva ID on this browser — `{ error: "not_signed_in" }` with no id, sent when the signer's own check (the tab back in view, coming online, every few minutes) finds the sign-in gone (SPEC §4.3; 8f51dd07). An app with nothing to ask the signer, Leaf back in view, now shows its sign-in screen at once instead of at its next read. `frameTransport` passes a message without an id from the frame; any other such message is ignored. `onSignedOut` may be called more than once, and beside requests refused the same way: keep it idempotent.

## 0.10.0 — 2026-12-17

- `deviceFirst` and `deviceKeys`: the signer's "not signed in" (or another person's key) is now `SignedOutOfEstivaId` when signing and `Nip44SignedOut` when encrypting or decrypting, told apart with `signedOutOfEstivaId(error)`, and `onSignedOut` is called on each such answer. Both still carry the old names (`SignerTokenExpired`, `Nip44Refused` 401), so code that reads them as an ended sign-in keeps doing so. An app ends its sign-in on them **without renewing its token**: the token renews fine, because a refresh token lives with the sign-in on the server and not with the browser's cookie, so renewing and asking again only meets the same answer (SPEC §4.3; 77d13eb4).

## 0.9.0 — 2026-12-14

- `deviceKeys`: what an app needs to sign and decrypt on the person's device, moved here from Peek so Ship and Leaf use the same (PEEKS-7). It makes the signer when first needed (only on a registered app's own address), keeps the Continue card's address while a request waits on the key (`lockedUrl`, `subscribe`), takes it away once the key answers, tells Safari's tap-in-the-app's-frame (`keyOpensInFrame`, `tapFrameUrl`), wipes Safari's frame copy on the sign-in screen (`checkWhileSignedOut`), and reports a key that answered here and was then lost, once per page (`onLost`, `forgetKeyAnswered` on sign-out).

## 0.8.0 — 2026-12-12

- `deviceSigner`: `onUnlocked`, called once every request that met a locked key has its answer, so an app takes the Continue card away then and not when any other request settles (PEEKS-6).
- `deviceSigner`: a request's 5 s deadline counts from when the signer's page has loaded (`DeviceSignerTransport.ready`, set by `frameTransport`; at most 20 s), so a slow first load on a phone no longer sends the whole page to Estiva ID. A signer that has answered on the page gets 30 s (`DEVICE_STALL_MS`), as it may be checking the sign-in first.

## 0.7.0 — 2026-12-11

- `deviceFirst`: sign, encrypt and decrypt on the person's device, and ask Estiva ID (`/sign`, `/nip44/*`) where the device cannot (`not_on_device`, no answer). Device refusals arrive as the `SignRefused`, `SignerTokenExpired` and `Nip44Refused` errors an app already classifies on (PEEKS-6).

## 0.6.0 — 2026-12-11

**`deviceSigner`**: sign and decrypt with the person's own key by asking the
signer on their device, Estiva ID's `/signer` page in a hidden frame
(`frameTransport`), in Nostr's remote-signer words (NIP-46 method names over
browser messages). The app never receives the key (deabcb2d).

- "Locked" (NIP-46's `auth_url`) calls `onLocked` with the Continue card's
  address; the request is answered once the key opens.
- `DeviceSignerNotOnDevice` and `DeviceSignerNoAnswer`: keep asking Estiva ID
  (`estivaIdSigner`). `DeviceSignerSignedOut`: sign in again.
- `asSigner(pubkey)` compares the signer's pubkey with the app's own sign-in
  once, and a signed event's author every time.
- Refusals are `DeviceSignerRefused` with `/sign`'s reason (`kind_not_allowed`, …).

No app uses it yet: Peek is first.

## 0.5.0 — 2026-12-08

`signViaEstivaId` tells the page's open tally (in `@estiva-app/platform`
0.26.0) how long each signature waits on Estiva ID — its retry and the pause
before it included, counted as one request — so a page-open
timing can say how long it waited on Estiva ID. Inert unless an app keeps a
tally; only the time is told, never the event (EVE-1).

## 0.4.0 — 2026-12-05

**Breaking for a caller that reads a 502, 503 or 504 from `/sign` as a
`SignRefused`**: those are now a `SignerNoAnswer`. A sign request Estiva ID does
not answer no longer leaves the write hanging (EST-7).

- **`signViaEstivaId` waits at most `SIGN_ANSWER_MS` (15 s)**, then aborts the
  request and throws `SignerNoAnswer`. A 502, 503 or 504 throws it too. It is
  neither a `SignRefused` nor a `SignerTokenExpired`, so an app can word it as
  "could not reach Estiva ID, try again" and no renewal is spent on it.
- **`estivaIdSigner` tries once more, quietly, after no answer** (Miky, 5 Dec
  2026: every app retries once before telling the person). It is safe: the app
  publishes only a signature it received, and the same event signed again has
  the same id. An app's own retry loop should not retry a `SignerNoAnswer`
  again, or it multiplies the wait (2 × 15 s per try).

## 0.3.0 — 2026-10-17

**Breaking only for an exhaustive `switch` over `BootAction`**, which gains
`renew`; a caller that does not pass `canRenew` never sees it. Coming back to an
app renews its sign-in in place (AUT-3).

- **`/token` is called in the standard OAuth form** (RFC 6749): form-encoded,
  snake_case, for both the code and the refresh grant. Estiva ID has accepted it
  since the SPEC §4.4 ticket and drops its own JSON format once Peek, Ship and
  Leaf run this release (record `sign-in-is-plain-oauth`).
- **`renew()`** says what a renewal came to: `renewed`, `refused` (any 4xx: the
  sign-in is over, the session is cleared), `unreachable` (no answer or a 5xx:
  nothing is cleared) or `none`. `refreshAccessToken()` is unchanged on top of it.
- **`decideBoot` renews before it leaves.** With `canRenew: true` (a refresh
  token is stored), an expired token gets `{ do: 'renew' }` instead of the trip
  to `/authorize?prompt=none` or, mid-session, the passkey prompt.
  `decideAfterRenewal(outcome, observation)` then says what follows: enter; on a
  refusal the passkey on the page at once (SPEC §4.4); on no answer, enter
  with what the device holds while `scheduleRenewal` keeps trying (Miky,
  17 Oct: an app opened before its wifi shows the person their workspace,
  not an error).
- **`scheduleRenewal` renews when the tab is shown again or the network comes
  back**, if the token is due within a minute: a background tab's timer is
  throttled or frozen and used to leave the tab holding a dead token. New
  `onWake` config, defaulting to `visibilitychange` and `online`.
- **A renewal the network swallowed retries** (15 s, doubling to 5 min, and at
  once on a wake) and no longer calls `onEnded`; only a refusal does.

## 0.2.3 — 2026-10-13

**Additive.** A caller that passes `storage` behaves exactly as before, apart
from renewal now being locked across tabs.

- **Renewal is locked across tabs (PEE-3).** A session in `localStorage` is read
  by every tab, and every tab's renewal timer fires for the same expiry; the
  per-page guard from 0.2.0 does not see the other tabs. Estiva ID revokes the
  whole refresh chain when one refresh token is presented twice, so two open
  tabs could sign the person out of everything. Ship and Leaf have shared their
  session since they adopted the package and were exposed to this.

  `refreshAccessToken` now runs under `lock` (new, optional; the Web Locks API
  by default, unguarded where there is none). A tab that waited for the lock and
  finds a different refresh token stored takes that token instead of calling
  `/token`. A `scheduleRenewal` timer that fires after another tab renewed
  re-arms from the shared token's expiry rather than renewing again.

- **`storage` is optional, and defaults to `localStorage`; `pendingStore` then
  defaults to `sessionStorage`.** Every app keeps its session the same way:
  shared by its tabs, the in-flight PKCE values per tab. Peek moves to it with
  PEE-3. Passing `storage` alone still uses it for both.

## 0.2.2 — 2026-09-08

**Additive.** `token` gains a function form; a string behaves exactly as before,
so `^0.2.0` consumers need no change.

- **`estivaIdSigner`'s `token` may now be `() => string | undefined`**, read per
  signature instead of captured once.

  Found while adopting `scheduleRenewal` in Ship, which builds its signer at
  module scope (`web/src/api/store.ts`) and passed the token as a string. A
  schedule replaces the *stored* token before it expires; a signer holding a
  string keeps presenting the old one, pays a `401` on the next signature, and
  its retry spends a **second** grant to reach a token the app already had. Two
  rotations per expiry — and the renewal the schedule exists to make invisible is
  not invisible at all. Adopting the schedule without this would have been
  decorative on the write path.

  A string stays supported deliberately: a script that obtains one token and
  exits has nothing to read from, and making those write `() => t` would be
  noise. With a reader, a renewal from anywhere is picked up without the signer
  being told — including one written by another tab into shared storage.

  A reader returning `undefined` is treated as {@link SignerTokenExpired} and
  `/sign` is never called: signed out mid-session is not a signing failure, and
  asking the service to judge an absent token is a round trip whose answer is
  already known.

- **Corrected a claim this package inherited and spread.** The `renew` doc said
  access tokens "live ten minutes rather than an hour". Measured against
  production on 2026-09-08, a token has ~3600s: `expires_in_sec` read 3544 on a
  live session and 3554 immediately after a renewal. The sentence came from
  Ship's own comment and I carried it here when `POST /sign` moved in, so it was
  about to be the shared layer's version of a wrong fact. No behaviour depended
  on it — `expires_in` is read from the response and never assumed.

3 new tests, 80 to 83.

## 0.2.1 — 2026-09-08

**Additive.** `SignRefused` is new; nothing that catches `Error` or reads a
message changes.

- **A `/sign` refusal that is not an expiry now throws `SignRefused`, carrying
  the HTTP `status`.** A `401` still throws `SignerTokenExpired`, which is the
  one refusal a new token fixes.

  The status belongs on the error because **consumers classify on it and a
  message is not an API.** Found while wiring Peek as the third consumer:
  `reasonForSignFailure` maps `/sign` failures into the auth shell's reason
  vocabulary by regexing `POST /sign failed: (\d{3})` out of the message Peek's
  own copy threw. `403` is `identity_inactive` — an administrator has to restore
  the identity — while a `422` policy refusal is not, and neither is a `502`.

  Swapping in this package's differently worded message would have collapsed
  every one of those into a single reason. **Nothing would have failed**: Peek's
  tests pass literal strings rather than real errors, so the regex kept matching
  in the test suite while matching nothing in production. That is the shape worth
  recording — the test and the code agreed with each other and both stopped
  describing the app.

## 0.2.0 — 2026-09-07

**MINOR because it adds a peer dependency**, which is a break for a consumer
that does not already have `@estiva-app/protocol` — ADR 0002 §4b puts the break
on MINOR within `0.x`. Both consumers already have it, and per §5 both had an
open upgrade PR before this published.

**`POST /sign` lives here now.** SHA-3 left `estivaIdSigner` behind in the apps
deliberately — "it knows about Estiva ID, which is this ticket" — and SHA-4's
handoff comment called it "the one thing left duplicated between ship and
estiva-agent, byte-identical, and it is yours to remove". This is that.

- **New: `signViaEstivaId(unsigned, { base, token, expectedPubkey })`** — one
  round trip. What Peek uses, because Peek signs per request with a token it
  reads fresh each time.

- **New: `estivaIdSigner({ base, pubkey, token, renew })`** — a `Signer` over the
  same round trip, holding a live bearer and renewing once on a `401`. What Ship
  uses, because Ship builds one signer at module scope for the life of the page.
  Neither shape can be expressed as the other without one of them getting worse,
  so both are here over one implementation.

- **`SignerTokenExpired`** travels with them: "obtain a new token" and "this
  event was refused" call for different things from the caller, and the status
  code is the only thing that separates them.

### The guard the three copies had already drifted on

`/sign` **signs as the token's subject regardless of what it is handed.** So a
token that belongs to somebody else does not produce an error — it produces
**HTTP 200 carrying a valid event authored by that other person**, and the
symptom arrives much later as a comment attributed to a colleague, with nothing
in any log tying it back.

SHA-4's Traps section says both apps must keep the `expectedPubkey` guard. **Only
Peek's did.** Ship's `estivaIdSigner` — the signer every issue, comment, status
change and assignment in Ship goes through — never had a pubkey comparison at
all. That is precisely the drift three copies of one call produce, and the app
that could least afford it was the one missing it.

Here the guard is not optional on the `estivaIdSigner` path: it is supplied from
the `pubkey` the signer was built with, whether or not the caller thought about
it. Two tests cover it and a control asserts a wrong-author refusal does **not**
trigger a renewal — spending a single-use refresh token on an error a new token
cannot fix is how one bad signature becomes a revoked chain.

### What stayed in the apps, and why

`localSigner` (a per-browser anonymous key) and `nip07Signer` (a browser
extension) are still duplicated between `ship` and `estiva-agent`, held by
`scripts/conformance.test.ts`. Neither knows anything about Estiva ID, which is
the line this package draws, so neither moved. Worth its own ticket rather than
a quiet widening of this one.

### The seam property still holds

`@estiva-app/protocol` is a **peer** dependency, following `@estiva-app/interop`.
Nothing here calls a protocol function — only its types are used — so the
complete list of imports in the shipped JavaScript is still `./client.js`,
`./shell.js` and now `./signer.js`. Only the `.d.ts` names protocol.

## 0.1.3 — 2026-09-07

**Fixes a dead end reported from production.** No API change; `expiresAt` is now
derived differently, so a consumer needs no code change to get the fix.

`expires_in` is a **duration**, so acting on it means adding it to the local
clock. The service decides with the token's own `exp` claim, against **its**
clock. Those two answers agree only for as long as the clocks do.

When they diverge in the unsafe direction — a browser clock ahead of the
service, which is what a machine waking from a night's sleep readily produces —
the app holds a token it believes is live and every server refuses. And it does
not merely retry badly, it cannot recover at all:

- `POST /sign` answers `401 Invalid token: "exp" claim timestamp check failed`.
- `validToken()` keeps returning that same token, because by its own arithmetic
  the token is fine.
- So every caller that asks gets the dead token again — including the one Convex
  asks — and nothing ever renews.
- Peek's shell then sees a live token plus an unauthenticated verdict and calls
  it `token_rejected`, whose copy says a configuration problem that signing in
  again will not fix. It was an expiry, and signing in again was exactly what
  fixed it. Clearing site data was the only way out.

**Both bounds are now computed and the earlier wins.** `exp` is what the service
will actually check, so it is the one that matters; `expires_in` is kept because
it covers a token with no readable `exp`, and a clock running *behind* the
service's, where `exp` alone would be the more generous of the two. The 30s
hold-back applies to whichever wins.

Reading the claim is not verification — that is the resource server's job and it
holds the key. This reads one number out of a payload the app already has, so
that "is this token still good" is answered by the same fact the service will
answer it with. A payload that will not parse yields no bound and the token is
still held: a token this cannot read is still a token.

5 new tests, 59 to 64, including two controls that the `expires_in` fallback is
untouched. Reverting the clamp fails exactly the two tests that depend on it.


## 0.1.2 — 2026-09-07

**No wire behaviour, no break.** `scheduleRenewal` is new and the guard on
`refreshAccessToken` only prevents a call that should never have been made, so a
consumer on `^0.1.0` needs no change — ADR 0002 §4b puts the break on MINOR
within `0.x`.

Two of SHA-4's five "hard-won behaviour that must survive" items did not, in
fact, survive — and both for the same reason. They lived in
`peek-app/src/auth/useEstivaIdAuth.ts`, the `ConvexProviderWithAuth` adapter,
which is deliberately the one file kept *out* of this package. So Peek kept them
and Ship, the second consumer whose entire purpose was to catch exactly this,
silently did not get them. Wiring a second consumer proves a package is not
shaped like the first app; it does not prove the first app handed everything
over.

- **`refreshAccessToken` now coalesces concurrent callers.** A refresh token is
  single-use and Estiva ID reads a replay as theft, revoking the whole chain — so
  two renewals in the air at once do not waste a round trip, they sign somebody
  out of everything. Two callers is not hypothetical: Ship signs the NIP-98 auth
  event and the content event as separate `POST /sign` calls, and a token that
  expires between them answers `401` to both, each of which renews.

  Peek has had this since PEEK-108 as a `refreshing` ref in its hook. Ship has
  never had it. It belongs here, where every caller of every consumer gets it
  without having thought about it. Coalescing, not caching: the promise is
  dropped the moment it settles, and a test asserts the *next* expiry renews
  again — a guard that held the promise forever would pass the first test and be
  a worse bug than the one it fixed.

- **`scheduleRenewal(handlers)` renews before expiry rather than reacting to
  it.** `tokenFrom` has always stored an expiry 30 seconds early; nothing in the
  package acted on it. Reacting to expiry means somebody's next action is what
  discovers the session ended. Renewing early means they notice nothing, which
  is the whole point of PEEK-108.

  The timer is injected (`setTimer`/`clearTimer`) for the same reason `fetch` and
  `navigate` are: "we scheduled it" and "we did nothing" are otherwise the same
  observation. The handle type never reaches the published `.d.ts` — it is
  `number` in a browser and an object in Node, and naming either fails
  `check-identity.yml`, correctly.

  **Known limitation, documented here rather than rediscovered per app:** a
  `setTimeout` is throttled in a background tab — to once a minute in Chrome and
  Safari, and frozen outright after five minutes hidden — so a backgrounded tab
  can miss its window. It degrades safely, because the refresh token long
  outlives the access token: a late renewal is still a renewal, and anything that
  beats the timer takes the existing `401`-and-retry path. The guard above is
  what stops the two racing.

## 0.1.1 — 2026-08-28

**No wire behaviour**, and no break: `pendingStore` is optional and defaults to
`storage`, so a consumer on `^0.1.0` needs no change. Additive, so a PATCH —
ADR 0002 §4b puts the break on MINOR within `0.x`.

- **`pendingStore`**, a second storage seam. Wiring Ship — the second consumer —
  found that the package assumed **one** store because it was extracted from
  Peek, which uses one. Ship uses two, with different lifetimes on purpose: its
  *session* lives in `localStorage` so it outlives a tab, and its *in-flight PKCE
  credentials* live in `sessionStorage` because the flow starts and ends in one
  tab, which is also why the silent-attempt guard belongs there.

  This is the exact "a library pulled from one app comes out shaped like that
  app" failure SHA-4 names, found by the mechanism SHA-4 prescribes for finding
  it. The ticket said wiring Ship was the point rather than a formality; it was
  right, and this is what it caught.

  `clearSession` now spans both stores — the token from `storage`, the shell
  reason from `pendingStore` — while still leaving the verifier, state and
  returnTo alone. PEEK-167's separation had to survive the split, or the split
  would have reintroduced the bug the separation exists to prevent. A test
  asserts exactly that, and a control asserts the single-store default still
  behaves as Peek expects, so none of it can pass on a package that quietly
  ignores the new parameter.

## 0.1.0 — 2026-08-27

First release. SHA-4, extracted during REW-2.

**No wire behaviour.** This package publishes no events. It obtains and holds a
token; `@estiva-app/protocol` is what turns intent into bytes.

The PKCE flow, token storage and validity, silent renewal, sign-out, the returnTo
and shell-reason vocabulary, and the auth-shell state machine. Extracted from
Peek, which was ahead of Ship: Ship had no shell-reason vocabulary at all, so
this is an upgrade for Ship rather than a port of it.

### What is deliberately not here

- **Any app's data layer.** Peek's `useEstivaIdAuth.ts` — the
  `ConvexProviderWithAuth` adapter — stays in Peek. If it were here, Ship and
  every future app would inherit a Convex dependency to work around. Ship needing
  no adapter at all is the test that the line held, and CI enforces it.
- **The shell's rendering.** A full-page surface each app will want its own of.
  Shared is the state machine and the reason vocabulary, which is where the
  expensive mistakes live — and keeping components out also keeps this package
  clear of `@estiva-app/ui`, whose entry would trigger ADR 0002 §2's rule about
  folding `ui` back into the foundation repo.

### Five behaviours that are each an incident, not a nicety

Every one is covered by a test that travelled with the code:

- **`clearSession` must not touch a sign-in in flight (PEEK-167).** The verifier,
  state and returnTo belong to an authorization request currently in the air.
  Clearing them on somebody else's schedule destroys a sign-in that is still
  happening, and the failure surfaces as an `exchange_failed` for a code that was
  never presented to `/token` — so the identity service has no record of it.
- **The silent guard is marked synchronously with those writes**, not next to the
  navigation. `codeChallenge` awaits a digest in between, and that window is long
  enough for a second boot to decide to probe as well.
- **`token_rejected` never reads as "session expired".** Telling somebody their
  session expired when their token was refused for a configuration fault sends
  them to re-authenticate against a wall.
- **Refresh tokens are single-use and a replay is treated as theft.** The stored
  token is cleared when the grant is *refused*, and deliberately not when the
  network is merely unreachable — a flaky connection must not sign somebody out.
- **Clearing the local token is not signing out (PEEK-122).** The
  `estiva_id_session` cookie on the identity origin survives it, so the next
  silent probe puts the person straight back in. Real sign-out navigates to
  `/logout`.

### A prediction this package falsified

The expectation on record, from having just done `@estiva-app/protocol`, was that
identity could not follow ADR 0002 §4a as cleanly — that being browser-shaped
throughout, it would need `lib: dom` and a looser rule.

It did not need either. Details in the README; the short version is that a browser
API an app must inject is also a browser API a test can observe.
