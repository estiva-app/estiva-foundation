/**
 * `@estiva-app/platform` — the browser lifecycle two Estiva apps share.
 *
 * Not the wire: `@estiva-app/protocol` owns event construction, ids, signatures
 * and the two relay clients, and deliberately contains no fold. This package
 * sits above it and holds the things that are about *running in a tab* — the
 * one socket a tab should have, the credential read per connect, the network
 * coming back, when a tab re-reads and when the relay has asked it to wait
 * (PER-13), and (SHA-2) the PWA's manifest, service worker and update flow.
 *
 * ## The rule this package is here to keep
 *
 * ADR 0002 §10's four constraints, and the two that `liveTopics.ts` failed:
 * nothing here imports an app's data layer, store or config, and every
 * environment touch is an injected parameter rather than a module-level global.
 * That is why {@link browserOnlineSource} takes its window and
 * {@link createLiveClientHolder} hands the app a holder instead of keeping one.
 *
 * A module-level singleton is usually holding something it reached for rather
 * than received, and the two failures arrive together.
 */
export {
  STARVED_AFTER_MS,
  createInFlight,
  createPacer,
  type InFlight,
  type Pacer,
  type PacerOptions,
  type PacerTimers,
  type ReadLane,
  type TakeOptions,
} from './read-pacer.js'
export { loadAhead, type AheadLoader, type AheadLoaderOptions, type AheadOutcome, type AheadStep } from './ahead-loader.js'
export {
  MAX_FOLDERS_PER_SUBSCRIPTION,
  createLiveClient,
  createLiveClientHolder,
  type FolderWatch,
  type LiveClient,
  type LiveClientHolder,
  type LiveClientObservers,
  type LiveClientOptions,
} from './live-client.js'
export {
  createFolderActivity,
  type FolderActivity,
  type FolderListener,
} from './folder-activity.js'
export { assumeOnline, browserOnlineSource, type OnlineSource, type OnlineTarget } from './online.js'
export {
  RETRY_FIRST_MS,
  RETRY_MAX_MS,
  createRetryingRead,
  retryDelayMs,
  type RetryTimers,
  type RetryingRead,
  type RetryingReadOptions,
  type RetryingReadSnapshot,
} from './retrying-read.js'
export {
  DEFAULT_BACKOFF_MS,
  DEFAULT_CATCH_UP_MS,
  DEFAULT_MERGE_MS,
  MIN_BACKOFF_MS,
  createRefreshScheduler,
  createRelayBudget,
  isRateLimited,
  retryHintMs,
  type BudgetChannel,
  type FocusTarget,
  type RefreshHandle,
  type RefreshScheduler,
  type RefreshSchedulerOptions,
  type RefreshSubscription,
  type RelayBudget,
  type RelayBudgetOptions,
  type SchedulerClock,
  type VisibilityTarget,
} from './refresh.js'
export {
  CATCH_UP_QUOTA_WAIT_MS,
  CATCH_UP_SMALLEST_HELD,
  catchUp,
  relaySpeaksNip77,
  type CatchUpOptions,
  type CatchUpRelay,
  type CatchUpResult,
  type TimedOutcome,
} from './catch-up.js'
export {
  LIST_SMALLEST_HELD,
  MEMBERSHIP_KINDS,
  QUERY_ONLY,
  QUICK_MARGIN_SECS,
  answerFromCopy,
  byRelayOrder,
  createCopyCatchUp,
  isList,
  quickable,
  type CatchUpFromCopyOptions,
  type CatchUpRecord,
  type CatchUpTally,
  type CopyCatchUp,
  type CopyCatchUpAnswer,
  type CopyCatchUpSetup,
} from './copy-catch-up.js'
export {
  TIMES_HELD_CHARS,
  TIMES_HELD_MOST,
  createTimesCopy,
  type TimesCopy,
  type TimesCopyOptions,
  type TimesReads,
  type TimesStorage,
} from './times-copy.js'
export {
  CAUGHT_UP_MOST,
  CAUGHT_UP_WRITE_AFTER_MS,
  createCaughtUpAt,
  type CaughtUpAt,
  type CaughtUpAtOptions,
  type CaughtUpStorage,
  type CaughtUpTimers,
} from './caught-up-at.js'
export {
  EOSE_TIMEOUT_MS,
  LIVE_WAIT_MS,
  MAX_FILTERS_PER_REQ,
  MAX_REQS_IN_FLIGHT,
  MAX_COMPARISONS_IN_FLIGHT,
  RECONCILE_QUOTA_WAIT_MS,
  RECONCILE_WAIT_MS,
  SPILL_AFTER_MS,
  answerOf,
  createSocketReader,
  type LanedSocketReader,
  type QueryLane,
  type SocketFrameHooks,
  type SocketReadRecord,
  type SocketReader,
  type SocketReaderOptions,
  type SocketReaderPacing,
} from './socket-reader.js'
export {
  SNAPSHOT_MAX_EVENTS,
  SNAPSHOT_MAX_LISTED_FILES,
  SNAPSHOT_MAX_LISTS,
  SNAPSHOT_RELAY_MAX_LIMIT,
  SNAPSHOT_SAVE_AFTER_MS,
  SNAPSHOT_SEEN_REFRESH_MS,
  askClock,
  createEventSnapshot,
  indexedDbSnapshotStorage,
  matchesSnapshotFilter,
  memorySnapshotStorage,
  snapshotFilterKey,
  snapshotListKey,
  snapshotScope,
  snapshotDatabaseName,
  snapshotRecordFromRows,
  type StoredSnapshotBlock,
  type StoredSnapshotMeta,
  type EventSnapshot,
  type EventSnapshotOptions,
  type CopyHad,
  type HeardAt,
  type IdbFactoryLike,
  type SnapshotChange,
  type SnapshotFilter,
  type SnapshotRecord,
  type SnapshotStorage,
  type SnapshotTimers,
  type StoredSnapshotEvent,
} from './event-snapshot.js'
export {
  createDeviceCopy,
  DEVICE_COPY_CLEARING,
  DEVICE_COPY_READY_WAIT_MS,
  DEVICE_COPY_SIGNED_OUT,
  type DeviceCopy,
  type DeviceCopyOptions,
  type DeviceCopyPageRead,
  type DeviceCopyStep,
  type DeviceCopyTimers,
} from './device-copy.js'
export { createCopyRelay, NotInCopy } from './copy-relay.js'
export { isWholeListRead, ListReadRelay } from './list-read-relay.js'
export { copyFirst, type CopyFirst } from './copy-first.js'
export {
  COMPARE_AFTER_MS,
  createCopyReads,
  type CopyAsk,
  type CopyReadOptions,
  type CopyReads,
  type CopyReadsSetup,
  type PlainRead,
} from './copy-reads.js'
export { createSpeaksNip77, type SpeaksNip77Options } from './speaks-nip77.js'
export { allOrEach } from './copy-set.js'
export {
  createErrorReporter,
  createHeardFailures,
  FAILURE_REASONS,
  failureReasonOf,
  FAILURES,
  HEARD_FOR_MS,
  readFrames,
  scrubMessage,
  type ErrorEventTarget,
  type ErrorReportBody,
  type ErrorReporter,
  type ErrorReporterOptions,
  type Failure,
  type FailureReason,
  type FetchLike,
  type ReportAction,
  type ReportFrame,
  type ReportHow,
  type ReportStep,
} from './error-reports.js'
export {
  browserPage,
  createPageTimer,
  PLACEHOLDER_SELECTOR,
  type CarriedOpen,
  type OpenHow,
  type OpenReady,
  type OpenSteps,
  type PageTimer,
  type PageTimerOptions,
  type PageTimerTimers,
  type PageTimingBody,
  type TimedPage,
  type TimedWindow,
} from './page-timings.js'
export {
  kindsAsked,
  waitingOn,
  type RelayAsk,
  type RelayLane,
  type Waiting,
  type WaitDone,
} from './open-tally.js'
