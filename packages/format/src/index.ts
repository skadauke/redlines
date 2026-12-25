export type * from './types.ts';
export { EditError } from './errors.ts';
export { CROSS_REFERENCE, dialectOfName } from './dialect.ts';
export type { MarkdownDialect } from './dialect.ts';
export type { EditErrorCode } from './errors.ts';
export {
  closerRange,
  continuationPrefix,
  frontMatterEnd,
  holdsPrefix,
  itemUnderText,
  openerRange,
  prefixLength,
} from './blocks.ts';
export { deletedBlocks, deletedTable, wholeBlocksOf } from './deleted-blocks.ts';
export type { WholeBlock } from './deleted-blocks.ts';
export type {
  DeletedBlock,
  DeletedBlockKind,
  DeletedBlocksContext,
  DeletedCell,
  DeletedPiece,
} from './deleted-blocks.ts';
export { htmlBlockStart, readBlocks } from './block-read.ts';
export type { BlockRead } from './block-read.ts';
export { idsIn, isId, newId } from './ids.ts';
export { decodePayload, encodePayload } from './payload.ts';
export { plainPayload } from './changes.ts';
export { describePictureChange, pictureOf } from './picture-change.ts';
export { embeddedPictures, hideEmbedded, lighten, standInOf, withoutEmbedded } from './embedded.ts';
export type { EmbeddedPicture, LightDocument } from './embedded.ts';
export type { Picture } from './picture-change.ts';
export { loneInlineTag, opensUnderBlock, parse, parseStats } from './parse.ts';
export type { Change as ParseChange } from './scan.ts';
export { applyChanges, eolOf } from './changes.ts';
export {
  UNTRUSTED_NOTE,
  commentOnQuote,
  describeEdits,
  suggestReplace,
  suggestReplaceAsOne,
  uniqueMatch,
  warningNotes,
} from './agent.ts';
export { agentWorkOf } from './agent-work.ts';
export {
  addComment,
  attachThread,
  deleteReply,
  deleteThread,
  editComment,
  reopen,
  reply,
  resolve,
} from './comments.ts';
export { addHighlight } from './highlights.ts';
export {
  accept,
  acceptAll,
  changesIn,
  acceptMarks,
  canReject,
  rejectReason,
  isDecidable,
  reject,
  rejectAll,
  rejectMarks,
} from './decide.ts';
export { suggestionOf, suggestions } from './suggestion.ts';
export {
  formatChange,
  INSIDE as TYPE_INSIDE,
  LIST_PENDING,
  QUOTE_PENDING,
  NUMBERED_CHILD as OUTDENT_NUMBERED_CHILD,
  QUOTE_BLOCKS as TYPE_QUOTE_BLOCKS,
  QUOTE_PARAGRAPHS as TYPE_QUOTE_PARAGRAPHS,
  TAKES_IN,
} from './format-blocks.ts';
export { THEIRS_FIRST } from './takes-in.ts';
export { parseFormatOps } from './format-ops.ts';
export { THEIRS_TAKEN_IN } from './takes-in.ts';
export { ALERT_LINE, GITHUB_TYPES, calloutWord, typeOfWord } from './callout.ts';
export { SHORTCODE_SOURCE, shortcodeAt, startsEmoji } from './shortcode.ts';
export type {
  AlignedColumn,
  BlockType,
  FormatOp,
  InlineFormat,
  ParsedFormatOp,
} from './format-ops.ts';
export {
  CODE_LINK,
  CODE_PICTURE,
  drainAnchorNotices,
  fineFormat,
  trackedFormat,
  trackedFormatRanges,
  untrackedFormat,
  untrackedWhat,
} from './formatting.ts';
export { serializeLedger, setLedger, UNREADABLE_LEDGER } from './ledger-write.ts';
export type { SetLedgerOptions } from './ledger-write.ts';
export {
  applyLedgerOp,
  applyLedgerOps,
  emptyLedgerMap,
  ledgerEntries,
  ledgerMapOf,
  ledgerOfMap,
  ledgerOps,
  setLedgerEntries,
  writeLedger,
} from './ledger-map.ts';
export type { LedgerMap, LedgerOp, LedgerSettings } from './ledger-map.ts';
export { applyLog, applyLogEntry, ledgerState } from './ledger-log.ts';
export type {
  Decision,
  DroppedDecision,
  LedgerState,
  LogBody,
  LogEntry,
  Outcome,
} from './ledger-log.ts';
export { mergeLedgers, renameMarkId } from './ledger-merge.ts';
export type { LedgerMerge, LedgerMergeOptions, LedgerRename, MergeSide } from './ledger-merge.ts';
export { recordTracking, setView } from './settings.ts';
export {
  BREAK_AT_TEXT_END,
  breakAtTextEnd,
  fineEdit,
  fineEdits,
  pendingInTheWay,
  TAKES_THEIRS,
  theirsInTheWayOf,
  readsOtherAtBoundary,
  trackedEdit,
  trackedEdits,
  widenedFirstEdits,
} from './track.ts';
export type { TrackedEdits } from './track.ts';
export { emptiedFormats, standsWhole } from './emptied-formats.ts';
export { SYNTAX_ONLY } from './inline.ts';
export { tierOfCode } from './refusals.ts';
export { rangeEdge, untrackedEdit } from './untracked.ts';
export type { UntrackedContext } from './untracked.ts';
export { newestView, originalView, reviewView, threadEntries } from './views.ts';
export {
  findInPayload,
  heldChangesOf,
  newestOldText,
  newestOldTextOf,
  payloadMarksOf,
} from './payload-marks.ts';
export { keptInDeletion, keptThreadPlace } from './table-kept.ts';
export type { PayloadFound } from './payload-marks.ts';
export { blockRunAt, moveBlockEdits, neighbourGap, trackedBlockMove } from './block-move.ts';
export type { BlockGap, BlockRun } from './block-move.ts';
export { quoteLevelChange, quoteLevelOf } from './quote-level.ts';
export { Untrackable, WIDEN_MOST_BLOCKS, drainWidenings, widen } from './widen.ts';
export { GRID_LOADING, gridCaret, gridTablesLoading, useGridTables } from './grid-table.ts';
export type { GridFitting } from './grid-table.ts';
export type { UntrackableReason, Widened, WidenedUnit } from './widen.ts';
export { unitsOf } from './widen-units.ts';
export type { Unit, UnitKind } from './widen-units.ts';
export { indentOf, readTables, tableAt } from './table.ts';
export type {
  TableAlign,
  TableCellRead,
  TableDeletionRead,
  TableRead,
  TableRowRead,
} from './table.ts';
export { widenedPaste } from './table-widen.ts';
export type { PasteOnTable } from './table-widen.ts';
export {
  askedTableEdit,
  fineTableEdit,
  pendingOf,
  ruleTwo,
  tableEdit,
  untrackedTableEdit,
} from './table-ops.ts';
export type { TableOp, TablePending } from './table-ops.ts';
export { alignLabel, alignWas, isAlignMark, isAlignPoint } from './table-align.ts';
export { blankTrailingMarkers, readDelimiterRow, readRowCells, tableMarkerEnd } from './table.ts';
export {
  GFM_ESCAPED_TAGS,
  GITHUB_ATTRIBUTES,
  GITHUB_ELEMENTS,
  GITHUB_ELEMENT_ATTRIBUTES,
  htmlHandling,
  isAddressAttribute,
  isAllowedAddress,
  isAllowedAttribute,
  isAllowedElement,
  isEscapedTag,
} from './github-html.ts';
export type { HtmlHandling } from './github-html.ts';
export { htmlTwin, NO_TWIN } from './html-twin.ts';
export type { Twin, TwinKind, TwinPlace, TwinRead } from './html-twin.ts';
export { maxOf, minOf, pushAll, spliceAll } from './many.ts';
export { ownReplacement } from './own-replacement.ts';
