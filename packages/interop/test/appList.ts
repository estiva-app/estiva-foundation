/**
 * The workspace's list (`kind:13534`) a fake relay answers with, holding every manifest's signer as an added app: a
 * manifest counts only while its signer is on it (SPEC §2.1), so a test's manifests need one beside them. A test about
 * the rule itself writes its own list (added-apps.test.ts); one `events` already holds is left as it is.
 */
interface Held {
  id: string
  pubkey: string
  created_at: number
  kind: number
  tags: string[][]
  content: string
  sig?: string
}

const LIST = 13534
const MANIFEST = 31990

export const appList = (apps: readonly string[], created_at = 1) => ({
  id: 'l'.repeat(64),
  pubkey: 'e'.repeat(64),
  created_at,
  kind: LIST,
  tags: apps.map((key) => ['member', key, 'app', 'service']),
  content: '',
  sig: '',
})

/**
 * `events` with the list put among them: every signer of a manifest there is an app the workspace added. The same
 * array, and a list read off it each time, so an event a test adds later is served and its app counted.
 */
export function withAppList<E extends Held>(events: E[]): E[] {
  if (events.some((e) => e.kind === LIST)) return events
  const list = appList([])
  Object.defineProperty(list, 'tags', {
    enumerable: true,
    get: () => appList([...new Set(events.filter((e) => e.kind === MANIFEST).map((e) => e.pubkey))]).tags,
  })
  events.push(list as unknown as E)
  return events
}
