/**
 * SHI-13 — what one reference costs to keep live.
 *
 * A consumer that re-resolves on a timer pays the whole resolve every tick.
 * Measured on Ship against production: **four requests per reference per tick**,
 * identical on the second resolve, against a relay that meters reads at 300 a
 * minute. Two of the four were NIP-89 discovery, which answers the same thing
 * until an app republishes; the other two were the object and its children,
 * and the second only waited on the first for a value it already had.
 *
 * These tests count round trips. That is the unusual part and the point: the
 * behaviour was already correct, so a suite that only checked the output would
 * have passed before and after and measured nothing.
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolveForeignObject, resolveManifest, createProjectionCache, MANIFEST_TTL_MS } from '../dist/index.js'
import { withListRead } from './list-read.mjs'
import { withAppList } from './appList.ts'

const AUTHOR = 'a'.repeat(64)
const KIND = 30850
const CHILD = 30851
const FOLDER = '7b32200c-e4c0-4216-b79a-8490fc05e0bd'

let seq = 0
const event = (partial) => ({
  id: String(++seq).padStart(64, '0'),
  sig: '',
  pubkey: AUTHOR,
  created_at: 1_700_000_000 + seq,
  tags: [],
  content: '',
  ...partial,
})

/** The fake relay, plus a count of how many times it was asked. */
function countingRelay(given) {
  const events = withAppList(given)
  const calls = []
  const answer = withListRead(matching(events), events)
  const query = async (filters) => {
    calls.push(filters)
    return answer(filters)
  }
  return { query, calls, get count() { return calls.length } }
}

function matching(events) {
  return async (filters) =>
    events.filter((e) =>
      filters.some((f) => {
        if (f.ids && !f.ids.includes(e.id)) return false
        if (f.kinds && !f.kinds.includes(e.kind)) return false
        if (f.authors && !f.authors.includes(e.pubkey)) return false
        for (const [key, want] of Object.entries(f)) {
          if (!key.startsWith('#')) continue
          const held = e.tags.filter((t) => t[0] === key.slice(1)).map((t) => t[1])
          if (!want.some((v) => held.includes(v))) return false
        }
        return true
      }),
    )
}

const manifest = event({
  kind: 31990,
  tags: [['d', 'some-app'], ['k', String(KIND)], ['k', String(CHILD)]],
  content: JSON.stringify({
    name: 'Some app',
    projections: {
      [KIND]: {
        widget: 'card',
        slots: {
          title: { tag: 'title' },
          list: { children: { kind: CHILD, via: 'a', limit: 200 } },
        },
      },
      [CHILD]: { widget: 'row', slots: { title: { tag: 'title' } } },
    },
  }),
})

const ADDRESS = `${KIND}:${AUTHOR}:p1`
const object = event({ kind: KIND, tags: [['d', 'p1'], ['title', 'Payment integration'], ['h', FOLDER]] })
const child = event({ kind: CHILD, tags: [['d', 'i1'], ['title', 'A ticket'], ['a', ADDRESS]] })

// Another author's recommendation for another kind, as a relay in use holds (production held one, 24 Nov): an empty
// recommendation sweep is not believed whole (THE-4), so a world with none asks by author.
const elsewhere = event({ kind: 31989, pubkey: 'd'.repeat(64), tags: [['d', '40001'], ['a', `31990:${'d'.repeat(64)}:other-app`]] })
const world = () => countingRelay([manifest, object, child, elsewhere])

/*
  One file, read the one way (§6.13): its comments and its children's first
  records in one plain request, the file itself by the open read beside it (a
  relay takes no request mixing list reads with plain ones), and then its
  children's current fields by the list read, once their first records are in.
*/
const OBJECT_READS = 3

test('the children no longer cost a round trip of their own', async () => {
  const relay = world()
  const found = await resolveForeignObject(ADDRESS, relay.query)

  assert.equal(found.children.length, 1, 'the list still resolves')
  assert.equal(found.children[0].slots.title.value, 'A ticket')
  // Two for NIP-89 discovery, the object's own, and — since MAN-8 — one sweep
  // of every manifest for what other apps create on this kind. The sweep is
  // sent beside the object's read, so it adds a request and not a wait; with a
  // cache it is paid once per kind, like the other two.
  assert.equal(relay.count, 3 + OBJECT_READS, `expected ${3 + OBJECT_READS} round trips, got ${relay.count}`)
})

test('with the manifest memoised, a refresh is the object\'s own reads alone', async () => {
  const relay = world()
  const cache = createProjectionCache()

  await resolveForeignObject(ADDRESS, relay.query, undefined, 0, cache)
  const cold = relay.count
  await resolveForeignObject(ADDRESS, relay.query, undefined, 0, cache)
  const warm = relay.count - cold

  // With a cache, discovery is two sweeps (THE-4): every manifest, which answers
  // the claim and the creators alike, and every recommendation.
  assert.equal(cold, 2 + OBJECT_READS)
  assert.equal(warm, OBJECT_READS, `a refresh must be the object's reads alone, was ${warm}`)
})

test('the refresh still sees a change — it is the object that is re-read, not the cache', async () => {
  /*
    The whole hazard of caching here. PRO-10's finding was that resolving once
    made the widget a screenshot with a timestamp nobody can see; a cache that
    held the object would put that back.
  */
  const events = [manifest, object, child]
  const relay = countingRelay(events)
  const cache = createProjectionCache()

  const before = await resolveForeignObject(ADDRESS, relay.query, undefined, 0, cache)
  assert.equal(before.children.length, 1)

  events.push(event({ kind: CHILD, tags: [['d', 'i2'], ['title', 'Filed since'], ['a', ADDRESS]] }))
  const after = await resolveForeignObject(ADDRESS, relay.query, undefined, 0, cache)

  assert.equal(after.children.length, 2, 'a child added since the last resolve must appear')
  assert.equal(after.children[1].slots.title.value, 'Filed since')
})

test('no cache is exactly the old behaviour, twice over', async () => {
  const relay = world()
  await resolveForeignObject(ADDRESS, relay.query)
  await resolveForeignObject(ADDRESS, relay.query)
  assert.equal(relay.count, 2 * (3 + OBJECT_READS), 'without a cache nothing is remembered between resolves')
})

test('a manifest is not believed for ever', async () => {
  const relay = world()
  const cache = createProjectionCache(0)
  await resolveForeignObject(ADDRESS, relay.query, undefined, 0, cache)
  const cold = relay.count
  await resolveForeignObject(ADDRESS, relay.query, undefined, 0, cache)
  assert.equal(relay.count - cold, 3 + OBJECT_READS, 'a zero TTL must re-ask, or the TTL is decoration')
  assert.ok(MANIFEST_TTL_MS > 0)
})

test('clear() forgets, so republishing a manifest is recoverable without a reload', async () => {
  const relay = world()
  const cache = createProjectionCache()
  await resolveForeignObject(ADDRESS, relay.query, undefined, 0, cache)
  cache.clear()
  const before = relay.count
  await resolveForeignObject(ADDRESS, relay.query, undefined, 0, cache)
  assert.equal(relay.count - before, 2 + OBJECT_READS, 'after clear(), discovery runs again')
})

test('a kind nothing claims is memoised too, so the expensive miss is paid once', async () => {
  // The failing lookup costs the same two round trips as a hit and is just as
  // stable. Caching only successes leaves the worst case at full price for ever.
  const relay = world()
  const cache = createProjectionCache()
  assert.equal(await resolveForeignObject(`39999:${AUTHOR}:x`, relay.query, undefined, 0, cache), null)
  const cold = relay.count
  assert.equal(await resolveForeignObject(`39999:${AUTHOR}:x`, relay.query, undefined, 0, cache), null)
  assert.equal(relay.count - cold, 0, 'a miss must not be re-asked on every tick')
})

test('children are matched on the filter, not on kind — they can share one', async () => {
  /*
    Peek's Topic declared `kind:9` messages as its children and `kind:9` as its
    comment kind. Merging the two filters into one request puts both under one
    number in the response, and only the tag tells them apart. An event can
    honestly be both, and was returned to both result sets when these were two
    queries. Kinds no app owns by specification stand in for the two Peek gave
    up when Folders and messages were built in.
  */
  const TOPIC = 30871
  const MSG = 1311
  const topicManifest = event({
    kind: 31990,
    tags: [['d', 'peek'], ['k', String(TOPIC)], ['k', String(MSG)]],
    content: JSON.stringify({
      name: 'Peek',
      // How a comment kind is really declared — on the `comment` action's
      // `emits`, which is what `commentKindsOf` reads. A `comments` key would
      // have been quietly ignored and left the default 1111 in place.
      actions: [{ id: 'comment', emits: { kind: MSG } }],
      projections: {
        [TOPIC]: {
          widget: 'card',
          // `match: 'identifier'` is how Peek really declares it: a Topic's `d`
          // *is* its channel uuid, and that is what a message's `h` holds.
          slots: { title: { tag: 'name' }, list: { children: { kind: MSG, via: 'h', limit: 50, match: 'identifier' } } },
        },
        [MSG]: { widget: ['message', 'row'], slots: { title: { field: 'content' } } },
      },
    }),
  })
  const topicAddr = `${TOPIC}:${AUTHOR}:${FOLDER}`
  const topic = event({ kind: TOPIC, tags: [['d', FOLDER], ['name', 'A topic']] })
  // In the Folder (a child) *and* addressed to the topic (a comment) — both.
  const both = event({ kind: MSG, tags: [['h', FOLDER], ['a', topicAddr]], content: 'hello' })
  // In the Folder only: a child, never a comment.
  const childOnly = event({ kind: MSG, tags: [['h', FOLDER]], content: 'just a message' })

  const relay = countingRelay([topicManifest, topic, both, childOnly])
  const found = await resolveForeignObject(topicAddr, relay.query)

  assert.equal(found.children.length, 2, 'both messages are children, by their `h` tag')
  assert.equal(found.comments.length, 1, 'only the one carrying `a` is a comment')
  assert.equal(found.comments[0].body, 'hello')
})

test('a second `a` tag still counts — the relay matches any of them, so this must too', async () => {
  /*
    Re-applying a filter's predicate to a merged response is only equivalent if
    it is applied the way the relay applies it. `#a` matches when ANY `a` tag
    holds the value, and reading just the first would drop a comment that
    happens to reference something else before its parent.
  */
  const other = `${KIND}:${AUTHOR}:elsewhere`
  const commentWithTwo = event({
    kind: 1111,
    tags: [['a', other], ['a', ADDRESS]],
    content: 'mentions another object first',
  })
  const relay = countingRelay([manifest, object, child, commentWithTwo])

  const found = await resolveForeignObject(ADDRESS, relay.query)

  assert.equal(found.comments.length, 1, 'the comment must not be lost to tag order')
  assert.equal(found.comments[0].body, 'mentions another object first')
})

/*
  PER-8 — a burst. Peek's Screener resolves every followed file at once
  (`Promise.all`), every minute, so all of them meet the same cold entry
  together. The memo above only helps a resolve that starts after another has
  finished; these count what a burst costs.
*/
const discovery = (calls) =>
  calls.filter((filters) => filters.some((f) => f.kinds?.includes(31989) || f.kinds?.includes(31990))).length

test('a burst of cold resolves shares one discovery instead of paying it once each', async () => {
  const relay = world()
  const cache = createProjectionCache()
  await Promise.all(Array.from({ length: 20 }, () => resolveForeignObject(ADDRESS, relay.query, undefined, 0, cache)))

  // Two discovery reads (THE-4): the sweep of every recommendation, and the sweep
  // of every manifest, which answers the claim and the creators alike.
  assert.equal(discovery(relay.calls), 2, `discovery must run once for the burst, ran ${discovery(relay.calls) / 2} times`)
  assert.equal(relay.count, 2 + 20 * OBJECT_READS, 'two for discovery, then each object\'s own')
})

test('a failed discovery is shared by the burst and not remembered', async () => {
  const relay = world()
  let refuse = true
  const query = async (filters) => {
    if (refuse && filters.some((f) => f.kinds?.includes(31989) || f.kinds?.includes(31990))) {
      relay.calls.push(filters)
      throw new Error('rate-limited: quota exceeded; retry in 8s')
    }
    return relay.query(filters)
  }
  const cache = createProjectionCache()
  const burst = await Promise.allSettled(
    Array.from({ length: 10 }, () => resolveForeignObject(ADDRESS, query, undefined, 0, cache)),
  )
  assert.ok(burst.every((outcome) => outcome.status === 'rejected'), 'every asker sees the failure')
  // The recommendation and the claim, asked together (APP-3) — once for the burst.
  assert.equal(discovery(relay.calls), 2, 'one refused discovery for the whole burst, not ten')

  refuse = false
  const found = await resolveForeignObject(ADDRESS, query, undefined, 0, cache)
  assert.equal(found.slots.title.value, 'Payment integration', 'the next resolve asks afresh')
})

test('clear() during a read keeps that read from writing its answer back', async () => {
  const relay = world()
  let release
  const gate = new Promise((resolve) => (release = resolve))
  const query = async (filters) => {
    if (filters.some((f) => f.kinds?.includes(31989))) await gate
    return relay.query(filters)
  }
  const cache = createProjectionCache()
  const first = resolveForeignObject(ADDRESS, query, undefined, 0, cache)
  await new Promise((resolve) => setTimeout(resolve, 0))
  cache.clear() // a manifest was republished while the read was out
  release()
  await first

  const before = relay.count
  await resolveForeignObject(ADDRESS, relay.query, undefined, 0, cache)
  // The recommendation, read across the clear(), is asked again. The manifest sweep the
  // creators asked after the clear() is believed: it was read since the republish.
  assert.equal(relay.count - before, 1 + OBJECT_READS, 'what was read before clear() must not be believed after it')
})

test('a cache without share keeps the old behaviour: look up, read, remember', async () => {
  const relay = world()
  const entries = new Map()
  const handWritten = {
    clear: () => entries.clear(),
    lookup: (key) => (entries.has(key) ? { value: entries.get(key) } : undefined),
    remember: (key, value) => void entries.set(key, value),
  }
  await resolveForeignObject(ADDRESS, relay.query, undefined, 0, handWritten)
  const cold = relay.count
  await resolveForeignObject(ADDRESS, relay.query, undefined, 0, handWritten)
  assert.equal(cold, 2 + OBJECT_READS)
  assert.equal(relay.count - cold, OBJECT_READS)
})

/*
  APP-3 — discovery is one wait, not two. A Leaf page opened by its link read
  the author's recommendation, then the `#k` claim, and only then itself: two
  round trips, ~0.5 s on production 28 Oct. The claim is now asked beside the
  recommendation, and a recommended manifest the claim already holds is not
  read a second time.
*/
const APP = 'b'.repeat(64)
const POINTER = { kind: KIND, pubkey: AUTHOR, identifier: 'p1', relays: [] }
const claimsKind = (filters) => filters.some((f) => f.kinds?.includes(31990) && f['#k']?.includes(String(KIND)))
const appManifest = (d, tags) =>
  event({
    kind: 31990,
    pubkey: APP,
    tags: [['d', d], ...tags],
    content: JSON.stringify({ name: d, projections: { [KIND]: { widget: 'card', slots: { title: { tag: 'title' } } } } }),
  })
const recommending = (d) => event({ kind: 31989, tags: [['d', String(KIND)], ['a', `31990:${APP}:${d}`]] })

test('the claim is asked while the recommendation is still out', async () => {
  const relay = world()
  let release
  const gate = new Promise((resolve) => (release = resolve))
  const query = async (filters) => {
    if (filters.some((f) => f.kinds?.includes(31989))) await gate
    return relay.query(filters)
  }
  const resolving = resolveManifest(POINTER, query)
  assert.ok(relay.calls.some(claimsKind), 'the #k claim must not wait for the recommendation to answer')
  release()
  assert.equal((await resolving).address, `31990:${AUTHOR}:some-app`)
})

test('a recommended manifest the claim already holds is not read again', async () => {
  const chosen = appManifest('chosen', [['k', String(KIND)]])
  const relay = countingRelay([manifest, chosen, recommending('chosen'), appManifest('newer', [['k', String(KIND)]])])
  const resolved = await resolveManifest(POINTER, relay.query)

  assert.equal(resolved.address, `31990:${APP}:chosen`, 'the recommendation still wins over the newest claim')
  assert.equal(resolved.viaRecommendation, true)
  assert.equal(relay.count, 2, `the recommendation and the claim, nothing else; got ${relay.count}`)
})

test('a refused claim does not cost a resolve the recommendation answers', async () => {
  const relay = countingRelay([manifest, appManifest('chosen', [['k', String(KIND)]]), recommending('chosen')])
  const query = async (filters) => {
    if (claimsKind(filters)) throw new Error('rate-limited: quota exceeded; retry in 8s')
    return relay.query(filters)
  }
  const resolved = await resolveManifest(POINTER, query)
  assert.equal(resolved.address, `31990:${APP}:chosen`, 'the recommended manifest is read by its address instead')
})

test('a recommended manifest that does not claim the kind is still read by its address', async () => {
  const relay = countingRelay([manifest, appManifest('chosen', []), recommending('chosen')])
  const resolved = await resolveManifest(POINTER, relay.query)

  assert.equal(resolved.address, `31990:${APP}:chosen`)
  assert.equal(resolved.viaRecommendation, true)
  assert.equal(relay.count, 3)
})

/*
  THE-4 — every manifest, asked once. One Desk reopen as Miky asked the full
  manifest sweep five times and each app's `#k` claim once per author whose
  files were on screen: about 20 questions for four manifests (24 Nov). With a
  cache, the sweep and the recommendations are read once and answer the rest.
*/
const sweeps = (calls, kind) => calls.filter((filters) => filters.some((f) => f.kinds?.includes(kind) && !f['#k'] && !f.authors)).length
const OTHER = 'c'.repeat(64)

test('two authors\' files of one kind ask the manifests once between them, and resolve as they did alone', async () => {
  const events = [manifest, appManifest('chosen', [['k', String(KIND)]]), recommending('chosen')]
  const relay = countingRelay(events)
  const cache = createProjectionCache()
  const [mine, theirs] = await Promise.all([
    resolveManifest(POINTER, relay.query, cache),
    resolveManifest({ ...POINTER, pubkey: OTHER }, relay.query, cache),
  ])

  assert.equal(relay.count, 2, `one sweep of manifests and one of recommendations, got ${relay.count}: ${JSON.stringify(relay.calls)}`)
  // As a resolve with no cache answers each: the author's recommendation, and the newest claim for the other.
  assert.equal(mine.address, (await resolveManifest(POINTER, countingRelay(events).query)).address)
  assert.equal(mine.viaRecommendation, true)
  assert.equal(theirs.address, (await resolveManifest({ ...POINTER, pubkey: OTHER }, countingRelay(events).query)).address)
  assert.equal(theirs.viaRecommendation, false)
})

test('a sweep that comes back full is not taken for every manifest: the claim is asked by kind', async () => {
  const filler = Array.from({ length: 100 }, (_, i) => appManifest(`filler-${i}`, [['k', '40001']]))
  const relay = countingRelay([...filler, manifest])
  const cache = createProjectionCache()
  const resolved = await resolveManifest(POINTER, relay.query, cache)

  assert.ok(resolved, 'the kind still resolves')
  assert.ok(relay.calls.some(claimsKind), 'a sweep at its limit may have left the claim out, so it is asked')
})

test('an app published after the sweep was read is found for its kind at once, not when the sweep is read again', async () => {
  // A new app shipped while a tab is open: its files would show as nothing known for the cache's life (an hour in Peek).
  const events = [manifest, object]
  const relay = countingRelay(events)
  const cache = createProjectionCache()
  assert.ok(await resolveManifest(POINTER, relay.query, cache))
  events.push(
    event({
      kind: 31990,
      pubkey: APP,
      tags: [['d', 'meetings'], ['k', '40001']],
      content: JSON.stringify({ name: 'Meetings', projections: { 40001: { widget: 'card', slots: { title: { tag: 'title' } } } } }),
    }),
  )
  const resolved = await resolveManifest({ kind: 40001, pubkey: AUTHOR, identifier: 'm1', relays: [] }, relay.query, cache)

  assert.equal(resolved?.address, `31990:${APP}:meetings`)
})

test('a kind no manifest claims is asked for once, not once per author whose file is of it', async () => {
  const relay = countingRelay([manifest, object])
  const cache = createProjectionCache()
  for (const pubkey of [AUTHOR, OTHER, 'e'.repeat(64)]) {
    assert.equal(await resolveManifest({ kind: 40002, pubkey, identifier: 'x', relays: [] }, relay.query, cache), null)
  }

  const asked = relay.calls.filter((filters) => filters.some((f) => f['#k']?.includes('40002'))).length
  assert.equal(asked, 1, `the kind is asked once, got ${asked}`)
})

test('a sweep that answers no manifest is asked again, not believed for the session', async () => {
  const relay = countingRelay([object])
  const cache = createProjectionCache()
  assert.equal(await resolveManifest(POINTER, relay.query, cache), null)
  assert.equal(await resolveManifest({ ...POINTER, pubkey: OTHER }, relay.query, cache), null)

  assert.equal(sweeps(relay.calls, 31990), 2, 'an empty sweep is not remembered')
})

test('a recommendation sweep that answers nothing is not taken for "no recommendation": the author is asked', async () => {
  // A relay still starting answers the sweep empty; believed, the newest claim — which any member may publish —
  // would win over the author's own choice for the cache's whole life.
  const chosen = appManifest('chosen', [['k', String(KIND)]])
  const newer = appManifest('newer', [['k', String(KIND)]])
  const relay = countingRelay([manifest, chosen, newer, recommending('chosen')])
  const query = async (filters) => (filters.some((f) => f.kinds?.includes(31989) && !f.authors) ? [] : relay.query(filters))
  const resolved = await resolveManifest(POINTER, query, createProjectionCache())

  assert.equal(resolved.address, `31990:${APP}:chosen`, 'the author\'s recommendation still wins')
})
