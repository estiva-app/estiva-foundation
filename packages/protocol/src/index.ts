/**
 * `@estiva-app/protocol` — the Estiva wire format, once.
 *
 * ## What is in here, and what is deliberately not
 *
 * **In:** the bytes. Event construction, the NIP-01 id preimage, NIP-19 `naddr`,
 * NIP-98 HTTP auth, Schnorr signing, and the two relay clients (the HTTP bridge
 * and the live socket). Everything whose correctness the *relay* judges.
 *
 * **Not in: the fold, or anything that interprets events.** How an app turns a
 * stream of events into current truth is where apps are supposed to differ —
 * `estiva-docs/decisions/0001` §8, and the README of this repo. Ship folds
 * issues, Peek folds conversations, and neither should inherit the other's
 * opinion. `foldFolder`, `foldResolution` and the projection all stay in their
 * apps, and each app's conformance fixture stays with it.
 *
 * That line is the one thing to hold when adding to this package. "Both apps
 * need it" is not the test; "the relay would notice if we disagreed" is.
 *
 * ## Why one implementation, when the suite's whole claim is independence
 *
 * SPEC §10 used to say the duplication *was* the architecture: three apps each
 * implementing NIP-01 serialization is what makes "apps sharing no code work on
 * the same data" a real statement. That argument was right about the *claim* and
 * wrong about the *mechanism*, and the third copy is what settled it.
 *
 * A second hand-written event-id hash is not a demonstration of independence, it
 * is a divergence the relay notices and we do not. It had already happened:
 * Peek's `buildMessage` emitted `a` tags and Ship's could not, so the same
 * logical message produced different bytes depending on which app sent it — and
 * nothing failed, because each copy was self-consistent. `diff -r` between two
 * vendored trees was the only thing holding the other two together, and it is a
 * check somebody has to remember to run.
 *
 * What makes the interop claim true is that the apps share **no interpretation
 * and no database** — which is still exactly the case. They now agree on the
 * wire format on purpose rather than by coincidence.
 *
 * ## A MAJOR here is a protocol event, not a TypeScript event
 *
 * A change to the bytes an app publishes — id computation, serialization order,
 * tag semantics, signature input — is a MAJOR even when the TypeScript signature
 * is identical (ADR 0002 §4b). Every release note answers the wire question
 * explicitly, including when the answer is "unchanged".
 */

/** Bumped by hand with the version in package.json — `test/version.test.ts`
 * pins the two together. It exists so "the upgrade reached the app" can be
 * checked by grepping a built bundle rather than by trusting a lockfile. */
export const PROTOCOL_VERSION = '0.84.0'

export {
  // types
  type NostrTag,
  type UnsignedEvent,
  type SignedEvent,
  type Authored,
  type Profile,
  type ThreadRef,
  type ChannelVisibility,
  type ChannelKind,
  type MemberRole,
  type FolderOp,
  type Label,
  type ResolutionAction,
  // constants
  KIND,
  MAX_EMOJI_CHARS,
  MAX_MESSAGE_BYTES,
  MAX_MENTIONS,
  MAX_DM_OTHERS,
  MAX_RATIONALE_BYTES,
  RELAY_AUTH_TOLERANCE_SECS,
  ASSERTION_SUBTYPE,
  // the id preimage and the pieces that feed it
  computeEventId,
  toNostrSeconds,
  canonicalChannelName,
  threadTags,
  addr,
  relayAuthUrl,
  // builders
  buildProfile,
  parseProfile,
  buildCreateChannel,
  buildDeleteChannel,
  buildEditChannelMetadata,
  buildFolderCommand,
  buildAddMember,
  buildJoinGroup,
  buildLeaveGroup,
  buildDmOpen,
  buildDmHide,
  buildReaction,
  effectiveAuthor,
  needsRelayKey,
  RELAY_KEY_FILTER,
  buildDeletion,
  buildEdit,
  buildMessage,
  buildResolution,
  buildBareFile,
  buildDocument,
  buildHighlight,
  buildUnsignedRelayAuthEvent,
} from './events.js'

export {
  type AddressPointer,
  type EventPointer,
  encodeNevent,
  decodeNevent,
  convertBits,
  bech32Encode,
  bech32Decode,
  encodeNaddr,
  decodeNaddr,
  pointerToAddress,
  addressToPointer,
  addrToNaddr,
  naddrToAddr,
  referenceToPointer,
  NADDR_RE,
  findNaddrs,
  stripNaddrs,
  encodeNpub,
  decodeNpub,
  NOSTR_URI_RE,
  findNostrUris,
} from './nip19.js'

export {
  type AuthEventArgs,
  TIMESTAMP_TOLERANCE_SECS,
  normalizeUrl,
  buildUnsignedAuthEvent,
  base64,
  authorizationHeaderFor,
  authorizationHeader,
} from './nip98.js'

export {
  type Signer,
  type SignerKind,
  publicKeyFromSecret,
  signEvent,
  secretKeySigner,
} from './sign.js'

export { ownerOf } from './owner.js'

export {
  type PublishResult,
  type QueryResult,
  type SearchMatch,
  type FileTimes,
  timesOf,
  type RelayFileReads,
  relayFileReadsOf,
  PROJECT_TYPE,
  ISSUE_TYPE,
  DOCUMENT_TYPE,
  TOPIC_TYPE,
  IN_ORDER_TYPES,
  type RelayHeaders,
  type RelayOptions,
  type FetchLike,
  type QueryAllOptions,
  parsePublishResponse,
  parseQueryResponse,
  commandPayload,
  RELAY_PAGE_CEILING,
  DEFAULT_QUERY_CONCURRENCY,
  MAX_FILTERS_PER_QUERY,
  MERGE_READS_MS,
  Relay,
  RELAY_BUSY_MESSAGE,
  RelayBusyError,
  isRelayBusyResponse,
  isReplayRefusal,
  isStaleSignatureRefusal,
  isRateLimitedRefusal,
  rateLimitHintMs,
  RATE_LIMITED_WRITE_WAIT_MS,
  RELAY_AWAY_WRITE_WAIT_MS,
  gotNoAnswer,
  refusalCodeOf,
  retryAfterMsOf,
  retryWhileBusy,
  type RelayAnswer,
} from './bridge.js'

export {
  type RelayState,
  type SocketLike,
  type RelayCredential,
  type LiveRelayOptions,
  type Subscription,
  type LiveRelay,
  type ReconcileOutcome,
  toWebSocketUrl,
  parseFrame,
  createLiveRelay,
  RELAY_BUSY_CLOSED,
  RECONCILE_TIMEOUT_MS,
  RECONCILE_SLOW_MS,
} from './live.js'
export { Negentropy, NegentropySet } from './negentropy.js'

export {
  type ChannelEventHandler,
  type ChannelSubscription,
  type ChannelSubscriptions,
  createChannelSubscriptions,
} from './subscriptions.js'

export {
  type InlineMark,
  type InlineMarkSpan,
  type BodySegment,
  type InlineMarkNode,
  type InlineTextNode,
  parseInlineMarks,
  wrapInlineMarks,
  parseBodySegments,
  stripInlineFormatting,
  markersToInlineNodes,
  inlineNodesToMarkers,
  inlineNodesToText,
} from './content.js'

export {
  type Block,
  type BlockDocument,
  type KnownBlockType,
  KNOWN_BLOCK_TYPES,
  BlockDocumentError,
  validateBlockDocument,
  parseBlockDocument,
  serializeBlockDocument,
  newBlockId,
  assignMissingBlockIds,
  blockIds,
  findBlock,
  listItemDepths,
  MAX_LIST_DEPTH,
  listItemChecked,
  CALLOUT_TONES,
  type CalloutTone,
  calloutTone,
  inlineTextOf,
  documentText,
} from './blocks.js'

export {
  type MergeText,
  type MergeAsk,
  type TextMerge,
  type BlockMerge,
  type TextAsks,
  mergeBlockDocuments,
  mergeTexts,
  textAsksOf,
} from './merge.js'

export {
  type RenderInline,
  type RenderBlock,
  type RenderFormat,
  type ContentFormat,
  CONTENT_FORMAT_TAG,
  BLOCK_DOCUMENT_FORMAT,
  contentFormatOf,
  toRenderTree,
  renderTreeText,
  standaloneReference,
  referencesIn,
  type BlockCard,
  blockCards,
  cardLayout,
} from './render.js'

export {
  markerTextToBlockDocument,
  blockDocumentToMarkerText,
  type DescriptionTextOptions,
} from './bridge-content.js'

export { descriptionTextToBlockDocument, tableToDescriptionText } from './description-text.js'

export {
  type EditorNode,
  type EditorDocument,
  EDITOR_BLOCK_TYPES,
  UNKNOWN_BLOCK_NODE,
  REFERENCE_NODE,
  documentForEditing,
  toEditorDocument,
  fromEditorDocument,
  publishableFromEditor,
} from './editor.js'

export {
  type AbsenceOptions,
  type BlockAnchor,
  type DeletionEvent,
  type Part,
  type PartPointer,
  type PartSource,
  BLOCK_ANCHOR_TAG,
  PART_TAG,
  absenceFilters,
  absenceOf,
  blockAnchorOf,
  partTag,
  partsOf,
  readAbsence,
  resolveBlockAnchor,
  resolvePart,
} from './anchors.js'
export { BASE_TYPE_OF_KIND, FILE_KINDS, changeTypeOf, changeTypeTags, fileIdFormOf, fileIdOf, fileKeyOf, isFileId, sameFile, type FileIdForm } from './fileId.js'
export {
  type CommentAnchor,
  type Quote,
  type TextPoint,
  MAX_RUN_ENTRIES_READ,
  MAX_RUN_IDS,
  QUOTE_CONTEXT_LENGTH,
  QUOTE_END_LENGTH,
  QUOTE_TAG,
  QUOTE_WHOLE_MAX,
  blockRunOf,
  blockRunTag,
  quoteOf,
  quoteTag,
  readRunIds,
  resolveBlockRun,
  resolveCommentAnchor,
  selectionAnchorTags,
} from './comment-anchor.js'
export {
  HIGHLIGHT_SOURCE_TYPE,
  MAX_PASSAGES,
  SOURCES_FIELD,
  highlightChangeEvent,
  highlightSourceOf,
  highlightSourceTags,
  highlightStanding,
  highlightsMarkedFromFilter,
  markHighlightEvent,
  markedByPerson,
  resolvePassage,
  passagesOf,
  sourcesValue,
  TOLD_TAG,
  toldFilter,
  withPassage,
  type HighlightChange,
  type HighlightSources,
  type MarkHighlight,
  type Passage,
} from './highlight-source.js'

export { HTML_FORMAT, HTML_ALLOWLIST, type HtmlAllowlist } from './html-allowlist.js'

export {
  type HtmlNode,
  type HtmlElement,
  type HtmlText,
  type HtmlHint,
  type HtmlRemoved,
  type SanitizeOptions,
  type SanitizedHtml,
  type DomLikeNode,
  BLOCK_ATTRIBUTE,
  SIGNAL_HINT,
  COMMENT_HINT,
  LOST_ATTRIBUTE,
  isHtmlBlock,
  sanitizeHtml,
  sanitizeCss,
  sanitizeCssDeclarations,
  htmlBlockDocument,
  htmlBlockText,
  htmlBlocks,
  serializeHtml,
  htmlNodesFromDom,
} from './html.js'

export {
  ARTIFACT_TYPE,
  MAX_EVENT_BYTES,
  type ArtifactPrior,
  type ArtifactSignal,
  type ArtifactComment,
  type ArtifactSavePlan,
  type ArtifactSaveInput,
  eventFits,
  planArtifactSave,
  artifactRootEvent,
  artifactSignalMark,
} from './artifact.js'
export {
  type DocumentLineDraw,
  type Embed,
  type EmbedLayout,
  type LineDraw,
  type LinkResolver,
  EMBED_TAG,
  cardsIn,
  partsNamedIn,
  defaultCardOf,
  documentLineDrawOf,
  documentLineDraws,
  embedTag,
  embedTagsOf,
  embedsOf,
  isFolderValue,
  isOnlyReferenceLine,
  lineDrawOf,
  linesOf,
  linksAsReferences,
  linksOnWordsOf,
  referenceOfLink,
  urlRunsIn,
  valueOfReference,
  valuesIn,
  withCard,
} from './embeds.js'
export {
  type BlossomVerb,
  type Imeta,
  BLOSSOM_AUTH_TTL_SECS,
  buildBlossomAuth,
  blossomAuthHeader,
  imetaTag,
  imetaOf,
  imetaFromAttrs,
  attachmentsInDocument,
  type BlobFetchLike,
  type BlobResponseLike,
  type FetchedBlob,
  sha256FromMediaUrl,
  fetchBlob,
  sha256Of,
  uploadBlob,
  imetaFor,
  canonicalizeImage,
  type UploadedBlob,
  type BlobUploadFetchLike,
} from './media.js'
