/**
 * `@estiva-app/interop` — render and act on another app's objects.
 *
 * An app publishes a NIP-89 `kind:31990` manifest saying how its objects should
 * be projected: which slots matter, what its statuses mean, what another app
 * may do to them. This resolves that manifest and hands a consumer something it
 * can draw, **without the consumer knowing anything about the owning app**.
 *
 * The governing rule, and the reason the package is small:
 * **the owner defines the projection, the consumer decides how it looks.**
 * Nothing here returns layout, and nothing here should ever grow a rule about a
 * particular app.
 *
 * ## What is not here, deliberately
 *
 * **No fold.** Manifest semantics are normative; an app's interpretation of its
 * own records is not. `records` tells a consumer how to fold, and folding is the
 * consumer's business — see the Estiva SPEC §10 on why two apps are *supposed*
 * to be able to differ there.
 *
 * **No rendering.** Not a React dependency, not a component. Slots come back as
 * values with enough shape to draw, and every consumer draws them in its own
 * design language. A package that shipped a widget would be specifying the UI
 * of every app that installed it, which is the objection that rules out
 * iframes.
 */
export {
  resolveManifest,
  resolveReading,
  PLAIN_FILE_MANIFEST_ADDRESS,
  readAllManifests,
  fromAddedApps,
  ADDED_APPS_FILTER,
  resolveActingManifest,
  resolveForeignObject,
  resolveForeignObjects,
  prevOf,
  resolveForeignRoots,
  projectListedFiles,
  projectEvents,
  resolveParents,
  resolveForeignEvent,
  resolveFolderProject,
  resolveFolderContents,
  resolveDeletedFiles,
  listFolders,
  listFolderRecords,
  topLevelFolders,
  ARCHIVED_FIELD,
  SUMMARY_FIELD,
  isArchived,
  archivedAncestorOf,
  isClosedStatus,
  progressOf,
  progressOfStages,
  statusStageOf,
  stageTagOf,
  stageTagFor,
  type Stage,
  archiveImpact,
  type Archive,
  type ArchiveImpact,
  type ArchiveReadOptions,
  KIND_FOLDER_STATE,
  KIND_CHANNEL_METADATA,
  KIND_BARE_FILE,
  KIND_MESSAGE,
  MOVED_TO_TAG,
  BARE_FILE_MANIFEST_ADDRESS,
  KIND_NAMED_FILE,
  HIGHLIGHT_TYPE,
  HIGHLIGHT_MANIFEST_ADDRESS,
  ARTIFACT_TYPE,
  ARTIFACT_MANIFEST_ADDRESS,
  FOLDER_ACTIONS_ADDRESS,
  ASPECTS,
  type Aspect,
  commentKindsOf,
  conversationCountsOf,
  conversationsOf,
  type ConversationMessage,
  threadsOf,
  type Threads,
  CONVERSATION_LIMIT,
  buildActionEvent,
  buildActionEvents,
  type ActionEventArgs,
  pickWidget,
  widgetChainProblem,
  actionProblems,
  manifestActionProblems,
  folderOf,
  MIN_ACTION_DESCRIPTION,
  CLOSED_WIDGETS,
  contentFormatOf,
  BODY_SLOT,
  CONTENT_FORMAT_TAG,
  BLOCK_DOCUMENT_FORMAT,
  type ContentFormat,
  peopleViaRelay,
  createProjectionCache,
  createPeopleCache,
  MANIFEST_TTL_MS,
  PROFILE_HIT_TTL_MS,
  PROFILE_MISS_TTL_MS,
  type PeopleCache,
  type PeopleCacheOptions,
  type ProjectionCache,
  type ResolvedManifest,
  type QueryFn,
  withTimes,
  catchingUpLists,
  type PeopleFn,
  type People,
  type ForeignObject,
  type ObjectField,
  type ObjectChange,
  type ProjectEventsOptions,
  type FolderProject,
  type FolderContents,
  type FolderSummary,
  type FolderRecord,
  type ResolvedSlot,
  type ResolvedAction,
  type ShownOnlyField,
  type ResolvedOption,
  type ActionFormField,
  type ProseFormat,
  type ManifestAction,
  type ActionEffect,
  ACTION_EFFECTS,
  type UnsignedActionEvent,
} from './projection.js'
/** Which files an action is for (SPEC §7.3): the one test, for an app that reads a manifest itself. */
export { actionAppliesTo, type ActionTarget, type UnknownValue } from './actionForms.js'

/**
 * SPEC §6.7's nesting, drawn from one Folder listing: roots, children,
 * breadcrumbs and move targets, with cycles cut. No requests.
 */
export { nestingOf, type Nestable, type Nesting } from './nesting.js'
export { createLoadQuery, type LoadQueryOptions } from './loadQuery.js'

/**
 * The files `[` offers (PEE-21): resolved objects as rows, and typed text as
 * the search tier, both folded to the current title. conversation ranks them.
 */
export {
  fileCandidates,
  pickedFileUri,
  SHIP_ORIGIN,
  REFERENCE_FILE_TYPES,
  searchFileReferences,
  type FileCandidatesOptions,
  type SearchFileReferencesOptions,
} from './references.js'

/**
 * SPEC §3.3's Folder operations as unsigned events in publish order — create,
 * rename, archive, delete, place, unlist, move. Where a `kind:1852` is sent,
 * `hasState` comes from the caller, because one against a group with no state
 * empties it. No signing, no requests.
 */
export {
  planCreateFolder,
  planRenameFolder,
  planDeleteFolder,
  planPlaceFile,
  planUnlistFile,
  planMarkSpace,
  planMoveFile,
  planMoveFromFolders,
  readMoveRefusal,
  refusalCode,
  type MoveRefusalWhy,
  planArchiveFolder,
  listedBeneath,
  type FolderRef,
  type MovableFile,
  type MovePlan,
  type MoveFromFoldersPlan,
  type MoveRefusal,
} from './folders.js'

/**
 * SPEC §6.14: a topic's list of files from any Folder, one `kind:1851` entry
 * per file by its id. Plan an entry, read a topic's list, and ask which topics
 * list a file (`#o`); a file's own changes (`#O`) never hold an entry.
 */
export {
  planListInTopic,
  planRemoveFromTopic,
  type ListEntryArgs,
  topicsOfFile,
  listingsOfFile,
  topicList,
  topicLists,
  readTopics,
  addableTopics,
  topicConversations,
  type ReadTopic,
  type TopicsRead,
  type TopicConversation,
  topicsOfFileFilter,
  topicListFilter,
  listEntries,
  listsField,
  LISTED_FILE_KINDS,
  type ListHolder,
  type ListEntry,
  type FileTopic,
  type ListedFile,
  type ListReadOptions,
} from './topics.js'

/**
 * SPEC §6.14: a topic's files in the order and look someone gave them. Each
 * file's place (`order:<d>`) and look (`look:<d>`) are fields of their own on
 * the topic, so two people arranging at once both keep their change; plan a
 * move, a look or an Undo of Remove, and send it with `writeArrangement`.
 */
export {
  keyBetween,
  isPlaceKey,
  orderField,
  lookField,
  sortArranged,
  planMoveInTopic,
  planLookInTopic,
  planPutBackInTopic,
  writeArrangement,
  placesForMove,
  type FileLook,
  type FileArrangement,
  type ArrangedFile,
  type ArrangeHolder,
  type WriteArrangementArgs,
} from './topicArrangement.js'

/**
 * A project's milestones and an issue's milestone (TYPES.md): each milestone a
 * few fields of its project, an issue naming one by id, counted only while its
 * current project lists it. Read the plan with `milestonesOf`, plan each change
 * as one signed change, and send it with `writeMilestoneChange`. An app that
 * folds its workspace with `projectEvents` reads them with `milestonesOfObject`,
 * and every app groups a project's issues into its plan with `planOf`.
 */
export {
  milestonesOf,
  milestonesOfObject,
  planOf,
  type PlanGroup,
  type PlanIssue,
  removedMilestonesOf,
  issueMilestone,
  currentProjectOf,
  newMilestoneId,
  planAddMilestone,
  planRenameMilestone,
  planMilestoneNote,
  planMoveMilestone,
  planRemoveMilestone,
  planRestoreMilestone,
  planIssueMilestone,
  clearMilestoneOnMove,
  writeMilestoneChange,
  milestoneListedField,
  milestoneNameField,
  milestoneNoteField,
  milestoneOrderField,
  ISSUE_MILESTONE_FIELD,
  type Milestone,
  type MilestoneHolder,
  type WriteMilestoneChangeArgs,
} from './milestones.js'

/**
 * Your topics, newest activity first: the one rule every app orders topics by
 * (TOPI-10), read once for any set of topics and kept current live.
 */
export {
  readTopicActivity,
  watchTopicActivity,
  countsAsActivity,
  byActivity,
  activityTopics,
  type ActivityFile,
  type ActivityTopic,
  type TopicActivity,
  type ActivityWatch,
  type TimesFn,
} from './activity.js'

/**
 * Your topics alone, lean: the topics the viewer is in, not archived, muted or
 * a space, newest activity first — what a sidebar draws, in about ten
 * requests where {@link readTopics} and {@link readTopicActivity} take twenty.
 */
export { readYourTopics, type YourTopicsRead } from './yourTopics.js'

/**
 * A topic's All: the conversations of every file on its list, read in one go
 * and kept live, each file's events ready for the shared fold (SPEC §11.8).
 */
export {
  listedConversations,
  listedConversationsOf,
  watchListedConversations,
  LISTED_WATCH_REBUILD_MS,
  MAX_FILTERS_PER_REQ,
  type ListedConversation,
  type ListedConversations,
  type ListedWatch,
} from './listedConversations.js'

/** Whether a live watch must name teams on a relay: its NIP-11 `buzz-live-as-stored` (SPEC §5). */
export { namesTeamsOn, relayNamesTeams, LIVE_AS_STORED_EXTENSION } from './liveAsStored.js'

/**
 * A file as its fields, each kept in order by the relay (SPEC §6.2, §6.13):
 * the list and open reads, and the change writer that answers `conflict:`.
 */
export {
  TEXT_FIELD,
  changedAt,
  fieldsSetBy,
  filesOf,
  historyOf,
  listFiles,
  openFile,
  textOf,
  conflictOf,
  combineChanges,
  writeChange,
  writeChanges,
  DELETED_FIELD,
  setDeleted,
  createFile,
  finishCreating,
  type CurrentField,
  type FileChange,
  type FileFields,
  type Conflict,
  type FieldWrite,
  type WriteChangeArgs,
  type WriteChangesArgs,
  type WriteChangeResult,
  type WriteChangeFailure,
  type SetDeletedArgs,
  type CreateFileArgs,
  type CreateFileResult,
  readHistory,
} from './fields.js'
export { FORM_FIELD, formsIn, type Forms } from './forms.js'
export {
  KIND_SUGGESTION,
  answering,
  buildDecline,
  buildSuggestion,
  buildWithdrawal,
  buildUndoDecline,
  buildUndoAdd,
  listHeads,
  listAnswer,
  listedBy,
  signalFades,
  SIGNAL_FADE_MS,
  suggestionMarker,
  suggestionOf,
  suggestionRefusal,
  suggestionState,
  suggestionsFor,
  todoAnswer,
  todoPlaceOf,
  type SuggestedAnswer,
  type SuggestedFile,
  type SuggestedForm,
  type SuggestedSet,
  type Suggestion,
  type SuggestionContext,
  type SuggestionMarker,
  type SuggestionState,
  type TodoPlace,
} from './suggestions.js'

/**
 * What an app link names, and where a file is mentioned — once for every app
 * (SPEC §7.7, §13.1, §6.8; PEEKM-7). Each app passes its relay read; none
 * keeps a resolver of its own.
 */
export {
  linkReader,
  linkNamedByTags,
  linkTagsOf,
  linksIn,
  writtenOpenerOf,
  within,
  MAX_LINKS_ASKED,
  type LinkAnswer,
  type LinkReader,
  type LinkReaderOptions,
  type OwnPlace,
} from './links.js'
export {
  mentionedInFilter,
  mentionedInFilters,
  mentionedInOf,
  readMentionedIn,
  MENTIONED_IN_LIMIT,
  MAX_MENTIONED_IN_LINKS_ASKED,
  type MentionedIn,
} from './mentions.js'

/**
 * RFC 0.5 §7's URL grammar — how an object is named in an address bar, and how
 * a pasted link is matched back to one.
 *
 * Separate from the projection surface above because it answers a different
 * question: those resolve an object you already hold, these turn a string
 * somebody pasted into one you can hold.
 */
export {
  slugify,
  objectRef,
  identifierFromRef,
  eventIdFromRef,
  urlPatternsOf,
  matchObjectUrl,
  blockUrlOf,
  type UrlPattern,
  type MatchedObjectUrl,
} from './objectUrl.js'
/**
 * The writing half: a file's link, the same in every app (LIN-2). Every link
 * {@link filePathOf} writes reads back through {@link matchObjectUrl} as the
 * same file on every app's host.
 */
export { followManifests, MANIFESTS_MAX_AGE_MS, type FollowManifestsOptions, type ManifestFollower } from './followManifests.js'
export { fileLinkWordsOf, filePathOf, fileUrlOf, type FileLinkWords, type LinkManifest } from './fileLink.js'
