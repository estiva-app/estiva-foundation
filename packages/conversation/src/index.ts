/**
 * `@estiva-app/conversation` — the conversation rules of SPEC §6.2–§6.8, for
 * an app that would rather not implement them itself.
 *
 * **A convenience, never a requirement.** SPEC §9's C10–C16 are written so an
 * app can build conversations from the specification alone, and this
 * package's tests are those checks. If this package became the only place
 * that knows how commenting works, a defect in its fold would be a defect in
 * every app at once and invisible from all of them.
 *
 * It sits above `@estiva-app/protocol`, which carries no fold, and below the
 * apps: it imports no app's data layer, opens no socket, and takes every
 * environment touch — the relay read, the clock, storage — as a parameter.
 */
export const CONVERSATION_VERSION = '0.68.0'

export {
  KIND_MESSAGE,
  KIND_COMMENT,
  KIND_EDIT,
  KIND_REACTION,
  KIND_DELETION,
  KIND_ASSERTION,
  isConversationKind,
  isEventId,
} from './kinds.js'

export { trustedTs, orderingMs, byOrder } from './order.js'

export {
  namedInBody,
  isReply,
  anchorsOf,
  anchorIdsOf,
  isAbout,
  isCrossedComment,
  isCrossedCommentOn,
  isCommentOn,
  referencesAddress,
  strengthOn,
  threadStrength,
  referenceTagsFor,
  mentionTagsFor,
  peopleNamedInBody,
  namesMe,
  AGENT_ACTS_COUNT_FROM,
  AGENT_REACHES_FOR_SECONDS,
  MAX_MENTIONED_PEOPLE,
  type FileAddresses,
  type Strength,
} from './strength.js'

export { parentOf, groupThreads, type Threaded } from './threads.js'

export { editTargetOf, editsByTarget, foldEdits, foldAttachments, foldEmbeds, type EditFold } from './edits.js'

export {
  REACTION_HORIZON,
  REACTION_EMOJI,
  reactionTargetOf,
  reactionEmojiOf,
  reactionHorizon,
  reactionEventsOf,
  foldReactions,
  groupReactions,
  REACTIONS_TO_ME_FROM,
  reactionsToMeFilter,
  reactionTakeBackFilter,
  keepReactionToMe,
  reactionsToMe,
  type ReactionHorizon,
  type ReactionEvent,
  type Reaction,
  type ReactionToMe,
} from './reactions.js'

export { decorationsOf, type Decoration, type Decorations, type QueryFn } from './decorations.js'

export {
  resolutionOf,
  resolutionOfEvent,
  resolutionTargetOf,
  resolutionsByTarget,
  byResolutionOrder,
  type Resolution,
} from './resolution.js'

export { foldThreads, type Message, type Thread, type RootState } from './shape.js'

export { placeLines, ownFileOf, withoutOwnFileLines, writtenUrlOf, urlNames, ROW_BLOCK, type RowLine, type PlacedLines, type LineContext } from './lines.js'

export { buildComment, buildReply, offersEditAndDelete, placeOf, type CommentRef } from './builders.js'

export { eventsNamedInBody, mentionText, messageReference, quoteTagsFor, URGENT_TAG, urgentTagsFor } from './compose.js'

export {
  composerDocument,
  composerDraft,
  composerText,
  withoutNewUrgency,
  type ComposerDraft,
  type ComposerLabels,
  type ComposerText,
} from './composer.js'

export {
  MAX_PARTS,
  boxLinksOf,
  boxReadOf,
  embedsToEdit,
  embedsToSend,
  linkTargetOf,
  namedBefore,
  withoutCard,
  type BoxLinkContext,
  type BoxLinks,
} from './boxCard.js'

export {
  FILE_TIER,
  fileReference,
  MESSAGE_TIER,
  messageCandidate,
  rankReferences,
  REFERENCE_CAPS,
  referenceMatch,
  referenceSearch,
  referenceSectionsOf,
  refMatch,
  type RankedReferences,
  type RankedSection,
  type RankReferencesInput,
  type ReferableMessage,
  type ReferenceCandidate,
  type ReferenceSearch,
  type ReferenceSearchFn,
  type ReferenceSearchOptions,
  type ReferenceType,
} from './references.js'

export { knownSpaces, type KnownSpaces } from './knownSpaces.js'

export {
  referenceFiles,
  type RankedFilesOptions,
  type ReferenceFiles,
  type ReferenceFilesOptions,
  type ReferenceTopics,
} from './referenceFiles.js'

export {
  KIND_CHANGE,
  MEMBER_FIELD_PREFIX,
  FOLLOW_FIELD_PREFIX,
  isMembershipField,
  isListField,
  memberField,
  memberOfField,
  mentions,
  streamOf,
  membershipOf,
  membersOf,
  membershipFilters,
  candidateFilesOf,
  buildMembershipChange,
  MUTED_D_TAG,
  APPDATA_TAG,
  parseMutedBlob,
  serializeMutedBlob,
  buildMutedEvent,
  mutedFilter,
  mutedFromFollowed,
  type Membership,
  type MutedList,
} from './membership.js'

export {
  followingOf,
  teamMembersOf,
  placeKindOf,
  placeFilters,
  unreadOnPlace,
  unreadOnListedFile,
  unreadReason,
  unreadReasons,
  whatLitPlace,
  whatLitListedFile,
  whatLitStream,
  mergeLitLines,
  reactionStreamOf,
  newReactionsIn,
  reactionsSeenWrites,
  type ReactionJudge,
  type LitLine,
  type LitLineOptions,
  type UnreadReason,
  type UnreadReasonOptions,
  isUnreadOnPlace,
  followField,
  buildLevelChange,
  TEAMS_D_TAG,
  parseTeamsBlob,
  serializeTeamsBlob,
  buildTeamsEvent,
  teamsFilter,
  placeListing,
  buildPlaceAdd,
  placeOffId,
  switchStateOf,
  switchWrites,
  withPlaceOff,
  type Listed,
  type SwitchChoice,
  type SwitchState,
  type SwitchWrites,
  type Level,
  type PlaceKind,
  type Place,
  type PlaceFacts,
  type WayIn,
  type Following,
  type PlaceJudge,
  type TeamsList,
  type TeamMember,
} from './places.js'

export {
  READ_STATE_TAG,
  READ_STATE_D_PREFIX,
  MAX_CONTEXTS,
  MAX_CONTEXT_ID_BYTES,
  MAX_TIMESTAMP,
  MAX_CLIENT_ID_BYTES,
  MAX_BLOB_BYTES,
  MAX_CONTEXTS_BYTES,
  READ_STATE_HORIZON_DAYS,
  channelContext,
  fileContext,
  fileIdContext,
  fileReadMarkers,
  streamMarkerOf,
  threadContext,
  messageContext,
  toContextSeconds,
  isPublishableContextId,
  isCarriedContextId,
  REACTIONS_FLOOR_CONTEXT,
  reactionsContext,
  highlightsStartContext,
  highlightsFirstLook,
  isNewHighlight,
  isUnopenedHighlight,
  reactionsSeenOf,
  loadSlotIdentity,
  rotateSlotId,
  readStateDTag,
  parseReadStateBlob,
  serializeReadStateBlob,
  capContextsToBytes,
  capReadStateContexts,
  THREAD_RULE_FROM,
  REPLY_FLOOR_CONTEXT,
  advanceContexts,
  buildReadStateEvent,
  allSlotsFilter,
  mergeSlots,
  classifyOwnSlots,
  effectiveReadAt,
  threadReadAt,
  belowReplyFloor,
  fetchReadState,
  createSlotCache,
  publishReadState,
  type SlotCache,
  type SlotIdentity,
  type SlotStorage,
  type SlotSource,
  type RandomBytes,
  type ReadStateBlob,
  type CappedContexts,
  type SlotBlob,
  type OwnSlotVerdict,
  type Nip44,
  type FetchedReadState,
} from './readState.js'

export {
  createReadStateQueue,
  watchDwell,
  dwellKey,
  dwellContexts,
  READ_DWELL_MS,
  READ_STATE_PUBLISH_DEBOUNCE_MS,
  READ_STATE_MAX_RETRY_MS,
  type ReadStateQueue,
  type ReadStateQueueOptions,
  type ReadStateQueueState,
  type ReadStateAttempt,
  type VisibilitySource,
} from './readStateQueue.js'

export { unreadIn, isUnread, type StreamJudge } from './unread.js'

export {
  streamHasUnread,
  MEMBERSHIP_LIMIT,
  HORIZON_SECONDS,
  AGENT_FILES_HORIZON_SECONDS,
  membershipQueries,
  authorOfAddress,
  foldMemberships,
  streamTermsOf,
  membershipJudges,
  type StreamMessage,
  type StreamFrontier,
  type StreamTerms,
  type MembershipRead,
} from './streamUnread.js'

export { peopleNamedInText, newlyNamedPeople, mentionAddsFor, personOfFrom, type PersonOf, type FileText } from './textMentions.js'

export { KIND_MEMBERSHIP_LIST, namedProfilesOf, ownAgentsOf, ownersOf, ownerOfAgents, type OwnerOf, type StandsFor, rosterOf, byName, mentionablePeople, withAgentsOf, type NamedProfile } from './people.js'

export { messageWords, openingWords, referenceWord, type OpeningWordsOptions } from './openingWords.js'

export { archivedLine } from './archivedLine.js'

export {
  COULD_NOT_LOAD,
  loadFailure,
  refusalCause,
  refusalReason,
  refusalSentence,
  REFUSAL_REASONS,
  WAITING_LINE,
  tooLarge,
  uploadLimit,
  uploadRefusal,
  UPLOAD_LIMITS,
  type RefusalCause,
  type UploadCause,
} from './refusals.js'

export {
  createDraftStore,
  draftKeys,
  draftsBelongTo,
  forgetAllDrafts,
  type DraftSweepStorage,
  NO_DRAFTS,
  DRAFT_MAX_AGE_MS,
  DRAFT_MAX_CHARS,
  type Draft,
  type DraftStore,
  type DraftStorage,
} from './drafts.js'
