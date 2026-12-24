import { isolateHistory } from '@codemirror/commands';
import { markdown } from '@codemirror/lang-markdown';
import { syntaxTree } from '@codemirror/language';
import type { LanguageSupport } from '@codemirror/language';
import {
  ChangeSet,
  Compartment,
  EditorSelection,
  EditorState,
  type Extension,
  type StateEffect,
  type Text,
  Transaction,
} from '@codemirror/state';
import { EditorView, keymap } from '@codemirror/view';
import { GFM } from '@lezer/markdown';
import { acceptAndStop, changesToAccept, trackingBack } from './accept-stop.ts';
import {
  recordTracking as recordTrackingInFile,
  setView as viewInFile,
  type TextChange,
} from '@redlines/format';
import type {
  AgentEditOutcome,
  Author,
  DocumentKind,
  Editor,
  EditorCommand,
  EditorOptions,
  MarkdownDialect,
  MetPerson,
  EditorTyping,
  EditorUiState,
  MarkupView,
  ViewMode,
} from './api.ts';
import {
  activeCommands,
  askingAhead,
  commandsSettled,
  commandTitles,
  createCommandRegistry,
  disabledReasons,
  inPlain,
} from './commands.ts';
import { followText } from './anchor.ts';
import { agentIntent, agentIntentAnnotation } from './tracked/agent-intent.ts';
import { rebaseAgentEdit } from './tracked/agent-rebase.ts';
import { htmlWithoutComments } from './html-comments.ts';
import { askAccept, untrackedAskFacet } from './tracked/ask.ts';
import { heldByOthers, heldQuestion } from './tracked/held-others.ts';
import { frontMatter, inFrontMatter } from './blocks/front-matter.ts';
export { dialectFacet } from './dialect.ts';
export { inFrontMatter };
export {
  type Container,
  containersOf,
  holdOpenAt,
  isOpen as isSectionOpen,
  setFold,
} from './blocks/containers.ts';
import { tabItems } from './blocks/tab-items.ts';
import { boundedNesting, cutLineGuard } from './nesting.ts';
import { quotedHtmlBlocks } from './blocks/quoted-html.ts';
import { tableMarkers } from './table/markers.ts';
import { imageFetcherFacet, images, imageSpot } from './images.ts';
export { PROJECT_IMAGE_TYPE } from './image-drop.ts';
export { dropProjectImage, leaveProjectImage, overProjectImage } from './images.ts';
import { blockKeys, canOpenAround, openAround } from './blocks/keys.ts';
import { blankRun, openBlock, openBlocks, takeBackChanges, throughOpen } from './blocks/open.ts';
import { caretPastContainerSyntax } from './blocks/prefix-caret.ts';
import { emptyLineTyping } from './blocks/shift-line.ts';
import { typedSyntax } from './blocks/typed.ts';
import { lineChanges } from './diff.ts';
import {
  agentStep,
  joinsNewestStep,
  redoDepth,
  redoDisabledReason,
  redoHasSomething,
  redoName,
  redoSayingWhy,
  refusedStep,
  startOver,
  undoDepth,
  undoHistory,
  undoDisabledReason,
  undoHasSomething,
  undoKeys,
  undoName,
  undoSayingWhy,
} from './history/index.ts';
import {
  addLineBreakStyles,
  fileLineBreak,
  fileText,
  type LoadedFile,
  loadFile,
  mixedFileText,
} from './line-breaks.ts';
import { FileView } from './tracked/file-view.ts';
import { longLines } from './long-lines.ts';
import { guardCoords } from './coords-guard.ts';
import { drawnScrollAnchor } from './scroll-anchor.ts';
import { steadyTextSize } from './text-size.ts';
import { markdownPreview } from './preview/decorations.ts';
import { math, mathFacet } from './preview/math.ts';
import { bibliographyUnreadFacet, citationsFacet } from './preview/quarto-cites.ts';
import { quartoDocuments, quartoMarkup } from './preview/quarto-drawing.ts';
import { includeFacet } from './preview/quarto-include.ts';
import { readingFacet } from './preview/reading.ts';
import { readOnlyDocument } from './read-only.ts';
import { htmlBlockKeys } from './preview/html-block.ts';
import { linkOpening } from './preview/links.ts';
import { tableKeymap } from './table/keys.ts';
import { selectSteps } from './select-steps.ts';
import { tableMouse } from './table/mouse.ts';
import { longSelection } from './long-selection.ts';
import { blockSelection } from './block-selection.ts';
import { selectionEdgeScroll } from './edge-scroll.ts';
import { tableReach } from './table/reach.ts';
import { tableCounts } from './table/counted.ts';
import { tableWidths } from './table/widths.ts';
import { tableGhosts } from './table/ghosts.ts';
import { tableLayout } from './table/layout.ts';
import { tableStops } from './table/stops.ts';
import { tableFill } from './table/fill.ts';
import { imageSizeCommands } from './image-commands.ts';
import { parseAhead } from './blocks/parse-ahead.ts';
import { IMAGE_IN_DEFINITION, imageInSelection, selectedImage } from './image-size.ts';
import { CROP_NO_IMAGE, CROP_REMOTE, startCrop } from './image-crop.ts';
import { dialectFacet } from './dialect.ts';
import { prepareDialect } from './grid-tables.ts';
import { noticeFacet } from './image-size.ts';
import { likelyParsing } from './likely/parse.ts';
import {
  imageOpening,
  picturesLoadedAhead,
  pictureFinding,
  imageReader,
  imageResolver,
  imageSizer,
  imageSelection,
  localImageAt,
  refreshImagesEffect,
} from './preview/image.ts';
import { emojiCodes } from './preview/emoji.ts';
import { localImageSources } from './image-sources.ts';
import { pictureEstimates } from './preview/image-estimate.ts';
import { spaceEstimates } from './preview/space-estimate.ts';
import { htmlInline } from './preview/html-inline.ts';
import { scriptTags } from './preview/script.ts';
import { baseTheme } from './preview/theme.ts';
import { barLayer } from './tracked/bar-layer.ts';
import { barSwitch, lookedAt, switchLookAt } from './tracked/bar-switch.ts';
import { caretKeys } from './tracked/caret.ts';
import { clipboard, plainPastes } from './tracked/clipboard.ts';
import { ownColor, unmetIn } from './tracked/colors.ts';
import { trackedChanges, visibleSelection } from './tracked/decorations.ts';
import { breakCorrection, doubleSpacePeriod } from './tracked/break-correction.ts';
import { correctText } from './tracked/corrections.ts';
import { wordAt } from './tracked/word-at.ts';
import { typingExtensions } from './tracked/smart-typing.ts';
import {
  createSpellingCache,
  forgetSpelling,
  ignoreSpelling,
  learnSpelling,
  spelling,
  type SpellingCache,
  spellingAt,
  spellingSuggestions,
} from './spelling/spelling.ts';
import {
  authorFacet,
  chooseViewEffects,
  hasRedlines,
  isChange,
  lineBreakMarksFacet,
  markupViewCompartment,
  markupViewFacet,
  menuViewOf,
  parsedField,
  peopleFacet,
  plainOnlyFacet,
  setViewModeEffect,
  trackedEditAnnotation,
  viewModeField,
} from './tracked/field.ts';
import { intentOf, plainIntent, recordedAs, widenedNotice } from './tracked/intent.ts';
import { guardDecision, seenOf, writeReview } from './tracked/review-intent.ts';
import { DecidedLog, skippedMessage } from './tracked/decided.ts';
import type { DecisionOutcome } from './tracked/decided.ts';
import {
  editSourceFacet,
  editingKeymap,
  refusedEditEffect,
  setTrackingEffect,
  trackingStepEffect,
  trackedTyping,
  trackingField,
} from './tracked/typing.ts';

export type * from './api.ts';
export { followText } from './anchor.ts';
// What Accept All Changes and Stop Tracking accepts, for the app's command's reason (#2358).
export { changesToAccept };
export { selectByStep, selectEverything } from './select-steps.ts';
export { blockStartAt } from './blocks/structure.ts';
export { openingCaret } from './blocks/opening-caret.ts';
export { type CropRect, type ImageCropper } from './image-crop.ts';
export {
  imageAt,
  imageInSelection,
  selectedImage,
  imageSources,
  setImageAlt,
  setImageSrc,
  imageSrcsText,
  setImageSrcs,
  type ImageElement,
} from './image-size.ts';
/** Whether the parse has a node at `pos` other than the document: what the journeys ask of a far jump. */
export const parsedAt = (state: EditorState, pos: number): boolean =>
  syntaxTree(state).resolveInner(pos, 1).name !== 'Document';
export {
  agentOf,
  followsText,
  joinsNewestStep,
  redo,
  redoDepth,
  remoteStep,
  undo,
  undoDepth,
} from './history/index.ts';
export { lineChanges } from './diff.ts';
export { assignColors, colorsOf, meetPeople, ownColor } from './tracked/colors.ts';
export {
  calloutMenuEffect,
  calloutName,
  calloutOf,
  type CalloutMenuRequest,
} from './preview/callout.ts';
export { QUARTO_CALLOUTS } from './preview/divs.ts';
export { includedHeadings, type IncludedHeading } from './preview/quarto-include.ts';
export { includeTextsField } from './preview/include-texts.ts';
export { columnsPosAt } from './preview/quarto-columns.ts';
export { pictureAt } from './preview/image.ts';
export {
  handleDots,
  markPx,
  markScale,
  markScaleOf,
  objectHandleDescription,
  objectHandleLabel,
} from './preview/handles.ts';
export { checkBoxEffect, type CheckBoxRequest } from './preview/task.ts';
export { emojiLookup, type EmojiLookup } from './preview/emoji.ts';
export {
  documentHtml,
  documentText,
  editorDocumentHtml,
  type DocumentHtmlOptions,
  type DocumentViewKind,
} from './clipboard/document-html.ts';
export { indentItems } from './blocks/keys.ts';
export { indentReason, QUOTE_ALERT_TYPE, QUOTE_DEEPEST, quoteTabAt } from './blocks/tab.ts';
export {
  askingAhead,
  commandsSettled,
  disabledReasonOf,
  IN_PLAIN,
  inPlain,
  isAskingAhead,
} from './commands.ts';
export { READ_ONLY_DOCUMENT } from './read-only.ts';
export { convertTwin, inTwin, twinAt, twinReason } from './blocks/twin.ts';
export type { TwinHere } from './blocks/twin.ts';
export { checkNow as checkSpellingNow } from './spelling/spelling.ts';
export { currentChange, setCurrentChange, type CurrentChange } from './tracked/bar-layer.ts';
export { barClickHandlers } from './tracked/bar-switch.ts';
export { pastHidden } from './tracked/decorations.ts';
export { tintRanges } from './tracked/tint-ranges.ts';
export {
  alignCols,
  caretAlign,
  colCount,
  colTitles,
  deleteCols,
  deleteRows,
  deleteTable,
  insertColsAt,
  insertCols,
  insertRowBelow,
  insertRows,
  insertRowsAt,
  moveCols,
  moveColsTo,
  canMoveCols,
  canMoveRows,
  alignReason,
  deleteColsReason,
  deleteRowsReason,
  moveColsReason,
  moveRowsReason,
  NOT_IN_TABLE,
  moveRows,
  moveRowsTo,
  rowCount,
  rowTitles,
  touchedCols,
  touchedRows,
} from './table/ops.ts';
export { tablesOf } from './table/model.ts';
export { clearCells, rectSelection } from './table/cells.ts';
export type { Cell as TableCell, Row as TableRow, Table } from './table/model.ts';
export { headInTable, selectionInTable } from './table/stops.ts';
export { cellPosAt, onSelectedCells } from './table/mouse.ts';
export {
  type Rect as TableRect,
  type Scope as TableScope,
  commentRangeOfRect,
  rectOf,
  selectRect,
  selectedCells,
  whole as wholeRect,
} from './table/cells.ts';
export {
  boxChange,
  chooseViewEffects,
  hasRedlines,
  isChange,
  markupViewFacet,
  menuViewOf,
  parsedField,
  PLAIN_ONLY_TRACKING,
  PLAIN_ONLY_VIEWS,
  plainOnlyFacet,
  setViewModeEffect,
  trackedEditAnnotation,
  viewModeField,
} from './tracked/field.ts';
export { baseTitle } from './commands.ts';
export {
  deriveIntent,
  refusedEditEffect,
  setTrackingEffect,
  trackingField,
} from './tracked/typing.ts';
export { acceptChoices, editSourceFacet, NEEDS_AUTHOR } from './tracked/typing.ts';
export {
  intentAnnotation,
  intentOf,
  isWidenedNotice,
  newIntentId,
  plainIntent,
  recordedAs,
} from './tracked/intent.ts';
export {
  deriveReview,
  guardDecision,
  markSignature,
  seenOf,
  writeReview,
} from './tracked/review-intent.ts';
export { DecidedLog, skippedMessage } from './tracked/decided.ts';
export type { DecidedNote, DecisionOutcome } from './tracked/decided.ts';
export type {
  DerivedReview,
  ReviewIntent,
  ReviewOp,
  ReviewRequest,
} from './tracked/review-intent.ts';
export { deriveFormat, writeFormat } from './tracked/format-intent.ts';
export { deriveTable, writeTable } from './table/intent.ts';
export { deriveSteps } from './table/paste-intent.ts';
export { deriveMove, writeMove } from './blocks/move-intent.ts';
export type { MoveIntent, MoveRequest } from './blocks/move-intent.ts';
export { deriveWidenedPaste, writeWidenedPaste } from './table/widened-paste.ts';
export type { WidenedPasteIntent, WidenedPasteRequest } from './table/widened-paste.ts';
export type { TableIntent, TableRequest, TableWriter, WrittenTable } from './table/intent.ts';
export type { FormatIntent, FormatRequest, FormatWriter } from './tracked/format-intent.ts';
export { agentIntentAnnotation, agentIntentOf } from './tracked/agent-intent.ts';
export type { AgentIntent } from './tracked/agent-intent.ts';
export { anchorChanges, rebaseAgentEdit } from './tracked/agent-rebase.ts';
export { CHANGED_ON_DISK_NAME, outsideChange, placedWhole } from './tracked/outside-change.ts';
export type { OutsideChange, OutsideChangeOptions } from './tracked/outside-change.ts';
export { anchorIntent, rederiveIntent } from './tracked/rederive.ts';
export type { AnchoredIntent, Part, Rederived } from './tracked/rederive.ts';
export { addLineBreakStyles, docFileText, fileLineBreak, loadFile } from './line-breaks.ts';
export type { BreakStyle } from './line-breaks.ts';
export { FileView } from './tracked/file-view.ts';
export {
  anchorFormat,
  anchorMove,
  rederiveFormat,
  rederiveMove,
} from './tracked/rederive-other.ts';
export type { AnchoredFormat, AnchoredMove } from './tracked/rederive-other.ts';
export {
  anchorPaste,
  anchorReview,
  anchorTable,
  rederivePaste,
  rederiveReview,
  rederiveSteps,
  rederiveTable,
} from './tracked/rederive-tables.ts';
export type { AnchoredPaste, AnchoredReview, AnchoredTable } from './tracked/rederive-tables.ts';
export type { Intent, IntentEdit, StepsIntent, TypingIntent, Unnamed } from './tracked/intent.ts';
export { heldByOthers, heldLine, type HeldBy } from './tracked/held-others.ts';
export {
  askAccept,
  askUntrackedEdit,
  UNTRACKED_DETAILS,
  UNTRACKED_QUESTION,
  untrackedTitle,
  untrackedWords,
  type UntrackedAnswer,
  type UntrackedAsker,
  type UntrackedReason,
  type UntrackedWords,
} from './tracked/ask.ts';

const sameIds = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((id, i) => id === b[i]);

/** A hint of one id, or none. */
const reasonFor = (id: string, reason: string | undefined) => (reason ? { [id]: reason } : {});

const sameTitles = (a: Readonly<Record<string, string>>, b: Readonly<Record<string, string>>) => {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => a[key] === b[key]);
};

/** Whether the host has been told everything in `b` already. */
const sameUi = (a: EditorUiState, b: EditorUiState) =>
  a.kind === b.kind &&
  a.view === b.view &&
  a.markupView === b.markupView &&
  a.tracking === b.tracking &&
  a.hasRedlines === b.hasRedlines &&
  a.changes.length === b.changes.length &&
  a.changes.every((mark, i) => mark.id === b.changes[i]?.id) &&
  sameIds(a.activeCommands, b.activeCommands) &&
  sameIds(a.enabledCommands, b.enabledCommands) &&
  sameTitles(a.commandTitles, b.commandTitles) &&
  sameTitles(a.disabledReasons, b.disabledReasons) &&
  a.undo === b.undo &&
  a.redo === b.redo &&
  a.canUndo === b.canUndo &&
  a.canRedo === b.canRedo &&
  a.canAcceptAll === b.canAcceptAll &&
  a.acceptAllCount === b.acceptAllCount;

/**
 * Mounts a Markdown editor in `parent`: the live preview, with tracked changes and comments shown
 * in the Clean, Redlines and Plain views, Track Changes, copy and paste of the text as it reads, and
 * undo.
 */
export function createEditor(parent: HTMLElement, options: EditorOptions): Editor {
  /**
   * Who edits, how typing helps and whether line breaks show their marks: they change while the
   * editor lives, and survive `setDoc`.
   */
  const authorCompartment = new Compartment();
  const peopleCompartment = new Compartment();
  const typingCompartment = new Compartment();
  const lineBreakMarksCompartment = new Compartment();
  const plainOnlyCompartment = new Compartment();
  const dialectCompartment = new Compartment();
  /** Whether the document in the window is read-only (`setReadOnly`): per document, so `setDoc` ends it. */
  const readOnlyCompartment = new Compartment();
  let dialect: MarkdownDialect = options.dialect ?? 'gfm';
  let kind: DocumentKind = options.kind ?? 'markdown';
  void prepareDialect(dialect, options.gridTables);
  let author = options.author;
  /** Who decided which marks, for "Ada accepted this a moment ago" (tracked/decided.ts). */
  const decided = new DecidedLog();
  let people = options.people;
  let lineBreakMarks = options.showLineBreakMarks ?? false;
  const saveTracking = options.saveTracking ?? false;
  /**
   * What the person last chose for Track Changes in this document, which the next save records in
   * its ledger (`recordTracking`); null when they chose nothing since it was loaded, and the file
   * says what it says.
   */
  let trackingChosen: boolean | null = null;
  /** The markup view chosen last, kept across `setDoc` (a choice reaches it through the state). */
  let markupView: MarkupView = options.markupView ?? 'redlines';
  /**
   * The look of Redlines shown last in this document, which a View menu's Redlines brings back
   * (`showView`): the look the review bar showed without choosing it, or the one its ledger chose
   * (format §5.6), which the markup view may not be. Null while no look was shown, and then the
   * markup view as it is now, which another window may have changed; it starts over with each
   * document, from the look the document opened in (`lookOf`).
   */
  let shownLook: MarkupView | null = null;
  /** The look of Redlines that `state` shows, or null when it shows another view. */
  const lookOf = (state: EditorState): MarkupView | null => {
    const shown = state.field(viewModeField);
    return shown === 'simple' || shown === 'redlines' ? shown : null;
  };
  let destroyed = false;
  /** The file's text the host was last told of, through `onChange`. */
  let told: string | null = null;
  /** Whom the host was asked about, so that it is asked once, and a record it ignores is no loop. */
  const asked = new Set<string>();
  let typing = options.typing;
  /** The spell checker's answers, kept while the editor lives: switched off and on, it asks nothing again. */
  const spellingCache: SpellingCache = createSpellingCache();
  const typingNow = () =>
    typing
      ? [
          typingExtensions(typing, !!options.spelling),
          typing.spellCheck && options.spelling ? spelling(options.spelling, spellingCache) : [],
        ]
      : [];
  const markdownSupport = markdown({
    extensions: [
      GFM,
      tabItems,
      boundedNesting,
      quotedHtmlBlocks,
      tableMarkers,
      frontMatter,
      scriptTags,
      htmlInline,
      emojiCodes,
    ],
    codeLanguages: options.codeLanguages,
    htmlTagLanguage: htmlWithoutComments() as unknown as LanguageSupport,
  });
  /**
   * The drawing of the document without its editing, for the reading views that draw a part of it
   * in a widget (preview/reading.ts): a `.columns` div's columns side by side.
   */
  const drawing: Extension = [
    markdownSupport,
    trackedChanges(),
    // A change in a column has its bar beside the column, in the gap before it.
    barLayer(),
    markdownPreview(),
    tableLayout(),
    tableGhosts(),
    tableWidths(),
    quartoMarkup(false),
    math(),
    imageFetcherFacet.of(options.onFetchImage),
    options.resolveImage ? imageResolver.of(options.resolveImage) : [],
    options.imageData ? imageReader.of(options.imageData) : [],
    options.imageSize ? imageSizer.of(options.imageSize) : [],
    options.includes ? includeFacet.of(options.includes) : [],
    options.citations ? citationsFacet.of(options.citations) : [],
    options.math ? mathFacet.of(options.math) : [],
    quartoDocuments(),
    baseTheme,
    EditorView.lineWrapping,
  ];
  const extensions = [
    readingFacet.of(drawing),
    markdownSupport,
    likelyParsing(markdownSupport.language.parser),
    trackedChanges(),
    barLayer(),
    barSwitch(),
    trackedTyping(),
    // Before the blocks' keys, which Return would else replace a selected HTML block with a line.
    htmlBlockKeys,
    openBlocks(),
    // A caret put in front of a quote's marks or an item's marker rests past them (#2309).
    caretPastContainerSyntax,
    emptyLineTyping,
    typedSyntax,
    tableKeymap(),
    // ⌘A by steps after the table's own ⌘A, ⇧⌘A the whole document (#2354).
    selectSteps(),
    blockKeys(),
    // After the keys, which it watches the break of, as an update listener.
    breakCorrection(options.correctWord, () => typing?.spellCheck === true),
    doubleSpacePeriod(options.doubleSpacePeriod),
    // Before the clipboard's, so that an image pasted or dropped is the host's before it is text.
    images(
      options.onImageFiles,
      options.onNotice,
      options.projectImageLink,
      options.projectImageFolder,
    ),
    imageFetcherFacet.of(options.onFetchImage),
    noticeFacet.of(options.onNotice),
    options.onError
      ? EditorView.exceptionSink.of((error) => {
          console.error(error);
          options.onError?.(error);
        })
      : [],
    options.askUntracked ? untrackedAskFacet.of(options.askUntracked) : [],
    clipboard(),
    caretKeys,
    markdownPreview(),
    longLines(),
    options.openLink ? linkOpening({ open: options.openLink }) : [],
    tableLayout(),
    tableGhosts(),
    tableStops(),
    // After the stops, whose guard it runs ahead of.
    tableFill(),
    tableMouse(),
    longSelection,
    blockSelection(),
    selectionEdgeScroll,
    tableReach(),
    tableWidths(),
    // The rows of tables counted as they will be drawn, from the widths (#1972).
    tableCounts(),
    quartoMarkup(true),
    math(),
    options.resolveImage ? imageResolver.of(options.resolveImage) : [],
    options.imageData ? imageReader.of(options.imageData) : [],
    options.imageSize ? imageSizer.of(options.imageSize) : [],
    options.openImage ? imageOpening(options.openImage) : [],
    pictureFinding(options.findPictures),
    options.includes ? includeFacet.of(options.includes) : [],
    options.citations ? citationsFacet.of(options.citations) : [],
    options.onBibliographyUnread ? bibliographyUnreadFacet.of(options.onBibliographyUnread) : [],
    options.math ? mathFacet.of(options.math) : [],
    quartoDocuments(),
    imageSelection(),
    // Pictures loaded before they are drawn, so none comes in blank (#2330).
    picturesLoadedAhead(),
    // Pictures counted at their height before they are drawn (#1431).
    pictureEstimates(),
    // The space between blocks counted before a block is drawn (#1502).
    spaceEstimates(),
    undoHistory(),
    trackingBack,
    keymap.of([...editingKeymap, ...undoKeys(options.onNothingToUndo)]),
    baseTheme,
    EditorView.lineWrapping,
    EditorView.updateListener.of((update) => {
      if (update.docChanged) {
        // A Return alone, which opens an empty paragraph the file never gets, changes nothing the
        // host keeps.
        const text = fileText(update.state);
        if (text !== told) {
          told = text;
          options.onChange?.(text);
        }
        tellNewPeople();
      }
      for (const tr of update.transactions) {
        for (const effect of tr.effects) {
          if (effect.is(refusedEditEffect)) options.onNotice?.(effect.value);
        }
        // An edit that was widened to keep the file and the document alike says so, once (#1188).
        const widened = intentOf(tr)?.widened;
        if (widened?.length && !tr.annotation(Transaction.remote)) {
          options.onNotice?.(widenedNotice(widened));
        }
      }
      const { startState, state } = update;
      markupView = state.facet(markupViewFacet);
      const shown = state.field(viewModeField);
      if (shown === 'simple' || shown === 'redlines') shownLook = shown;
      const viewChanged =
        startState.field(viewModeField) !== state.field(viewModeField) ||
        startState.facet(markupViewFacet) !== markupView;
      const trackingChanged = startState.field(trackingField) !== state.field(trackingField);
      // Undo and Redo of a step that stopped Track Changes switch it with the text: the file's
      // record follows, as for a switch of the person's.
      if (trackingChanged && update.docChanged && saveTracking) {
        trackingChosen = state.field(trackingField);
      }
      // Every switch says so (design §5.4), also one that Undo or Redo makes with the text; the
      // step's own message is the host's, which says what was accepted.
      if (
        trackingChanged &&
        update.transactions.some(
          (tr) =>
            tr.effects.some((effect) => effect.is(trackingStepEffect)) &&
            tr.annotation(Transaction.userEvent) !== 'accept',
        )
      ) {
        options.onNotice?.(
          state.field(trackingField) ? 'Track Changes is on' : 'Track Changes is off',
        );
      }
      // A command's state may read the syntax tree, which a background parse brings further along
      // in a transaction that changes nothing else.
      const parsedFurther = syntaxTree(startState) !== syntaxTree(state);
      // A command that answered ahead of time from what it knew has asked itself since.
      const settled = update.transactions.some((tr) =>
        tr.effects.some((effect) => effect.is(commandsSettled)),
      );
      if (
        update.docChanged ||
        update.selectionSet ||
        viewChanged ||
        trackingChanged ||
        parsedFurther ||
        settled
      )
        report();
    }),
    // On a line the parse's depth bound cut, no edit is planned from the tree. Last of the editor's
    // own: among filters of one precedence CodeMirror runs the last registered first, so the guard
    // tells before any other filter (the hidden lines' backstop among them) drops an edit unsaid.
    cutLineGuard,
    options.extensions ?? [],
  ];
  /** Extensions added after the editor was made (`addExtension`), each once, in order. */
  const addedCompartment = new Compartment();
  /** The commands' keys: ahead of every other extension, so that the person's own keys win. */
  const commandKeysCompartment = new Compartment();
  let commandKeymap: Extension = [];
  let added: { extension: Extension }[] = [];
  const addedExtensions = () => added.map((entry) => entry.extension);
  /** A state for a loaded file, shown and tracked as given, or by default as its document asks. */
  const stateFor = (loaded: LoadedFile, view?: ViewMode, tracking?: boolean) => {
    const state = EditorState.create({
      doc: loaded.doc,
      extensions: [
        // First of all: every key, typed text and command meets a tree through its block (#2115).
        parseAhead(),
        commandKeysCompartment.of(commandKeymap),
        loaded.extension,
        plainOnlyCompartment.of(plainOnlyFacet.of(kind === 'plain-only')),
        dialectCompartment.of(dialectFacet.of(dialect)),
        readOnlyCompartment.of([]),
        markupViewCompartment.of(markupViewFacet.of(markupView)),
        view ? viewModeField.init(() => view) : [],
        tracking === undefined ? [] : trackingField.init(() => tracking),
        extensions,
        addedCompartment.of(addedExtensions()),
        authorCompartment.of(authorFacet.of(author)),
        peopleCompartment.of(people ? peopleFacet.of(people) : []),
        typingCompartment.of(typingNow()),
        lineBreakMarksCompartment.of(lineBreakMarksFacet.of(lineBreakMarks)),
      ],
    });
    const selection = visibleSelection(state);
    return selection === state.selection ? state : state.update({ selection }).state;
  };
  const plain = () => kind === 'plain-only';
  const initial = stateFor(loadFile(options.doc, plain()), options.view, options.tracking);
  told = fileText(initial);
  const commands = createCommandRegistry(
    () => editor,
    report,
    (message) => options.onNotice?.(message),
    options.commandKeys,
    (keymap) => {
      commandKeymap = keymap;
      view.dispatch({ effects: commandKeysCompartment.reconfigure(commandKeymap) });
    },
  );
  const uiFor = (state: EditorState): EditorUiState => {
    const parsed = state.field(parsedField);
    const reasons = disabledReasons(commands.list(), state);
    const acceptable = changesToAccept(state).length;
    return {
      kind: state.facet(plainOnlyFacet) ? 'plain-only' : 'markdown',
      view: state.field(viewModeField),
      markupView: state.facet(markupViewFacet),
      tracking: state.field(trackingField),
      hasRedlines: hasRedlines(parsed),
      changes: parsed.marks.filter(isChange),
      activeCommands: activeCommands(commands.list(), state),
      enabledCommands: commands
        .list()
        .filter(({ id }) => !(id in reasons))
        .map(({ id }) => id),
      disabledReasons: {
        ...reasons,
        // Undo and Redo are the host's Edit items, not registered commands; their hints are here.
        ...reasonFor('edit.undo', undoDisabledReason(state)),
        ...reasonFor('edit.redo', redoDisabledReason(state)),
      },
      commandTitles: commandTitles(commands.list(), state),
      undo: undoName(state),
      redo: redoName(state),
      canUndo: undoHasSomething(state),
      canRedo: redoHasSomething(state),
      // Plain decides nothing (#2356): it draws no change.
      canAcceptAll: acceptable > 0 && !inPlain(state),
      acceptAllCount: acceptable,
    };
  };
  let reported = uiFor(initial);
  const view = new EditorView({
    parent,
    state: initial,
    // An undo or redo that would break the file doesn't happen, and says why (see history/guard.ts).
    dispatchTransactions: (transactions, view) => {
      const refused = transactions.map(refusedStep).find((reason) => reason !== null);
      if (!refused) {
        view.update(transactions);
        noteDecisions(transactions, view);
      } else view.update([view.state.update({ effects: refusedEditEffect.of(refused) })]);
    },
  });
  // The lines not drawn are counted from a plain line of text, never from one of the document's
  // (#1875), from the first measure on.
  steadyTextSize(view);
  drawnScrollAnchor(view);
  // A point over lines that are counted and not drawn has a place, where the lookup threw (#1854).
  guardCoords(view);
  shownLook = lookOf(view.state);
  /** The caret is in your color, the one you picked, through the editor's own variable. */
  const showOwnColor = () =>
    view.dom.style.setProperty('--rl-author-me', `var(--rl-author-${ownColor(author.color)})`);
  showOwnColor();
  /** Asks the host to record the people of the document that its record lacks. */
  function tellNewPeople(): void {
    if (destroyed || !people || !options.onNewPeople) return;
    const handles = unmetIn(view.state.field(parsedField), author.handle, people).filter(
      (handle) => !asked.has(handle),
    );
    if (!handles.length) return;
    for (const handle of handles) asked.add(handle);
    options.onNewPeople(handles);
  }
  /** Notes who decided what, from the decisions among `transactions`, whoever made them. */
  function noteDecisions(transactions: readonly Transaction[], from: EditorView): void {
    for (const tr of transactions) {
      const intent = intentOf(tr);
      if (intent?.kind !== 'review' || intent.op.op !== 'decide') continue;
      // Only the marks it decided: those it was asked about that it left alone are not its own.
      const before = new Set(tr.startState.field(parsedField).marks.map((mark) => mark.id));
      const after = new Set(tr.state.field(parsedField).marks.map((mark) => mark.id));
      for (const id of intent.op.ids) {
        if (!before.has(id) || after.has(id)) continue;
        decided.note(id, { by: intent.author.name, kind: intent.op.decision });
      }
    }
    // A decision taken back by Undo puts its marks back, and nothing is said of them again.
    decided.prune(from.state.field(parsedField));
  }
  /** Tells the host when the view, tracking, the pending changes or a command's state changed: at
   * every change, so the commands are asked ahead of time (`askingAhead`), and a command that asks
   * itself later says so with `commandsSettled`. `getUiState`, asked when the host looks, is not. */
  function report(): void {
    const ui = askingAhead(() => uiFor(view.state));
    if (sameUi(ui, reported)) return;
    reported = ui;
    options.onUiState?.(ui);
  }
  /**
   * Accept All Changes and Stop Tracking. With a selection it accepts the changes the selection
   * touches, and one that holds other people's pending changes settles them too: the person is
   * asked first, as at Accept (#2325), unless `asked`. With a caret it accepts every change, theirs
   * included, and asks nothing. `done` runs once the changes are accepted: now, or at the answer.
   */
  const acceptAndStopAsked = (asked: boolean, done?: () => void): 'done' | 'asked' | false => {
    // Plain is text only (#2356): nothing is accepted there, nor asked about, also where the ask
    // was answered after the view went to Plain.
    if (inPlain(view.state)) return false;
    const { now } = view.state.facet(editSourceFacet);
    const { from, to } = view.state.selection.main;
    if (!asked && from !== to && view.state.facet(untrackedAskFacet)) {
      const parsed = view.state.field(parsedField);
      const marks = changesToAccept(view.state);
      const deciding = new Set(marks.map((mark) => mark.id));
      const held = heldByOthers(parsed, marks, author.handle, deciding);
      if (held.length) {
        askAccept(view, {
          title: heldQuestion(parsed, marks, held, author.handle),
          confirm: 'Accept',
          make: () => void acceptAndStopAsked(true, done),
        });
        return 'asked';
      }
    }
    const tr = acceptAndStop(view.state, {
      author,
      time: `${now().toISOString().slice(0, 16)}Z`,
    });
    if (!tr) return false;
    view.dispatch(tr);
    if (saveTracking) trackingChosen = false;
    done?.();
    return 'done';
  };
  /**
   * Applies a decision as one step to undo, apart from the typing around it. `seen` is each
   * mark's signature as the person saw it; without it, the marks as they are now. A mark that
   * changed since, or is gone, is left alone and says why (the review guard, §4.4). Accepting a
   * replacement that holds other people's pending changes asks first (#2325), unless `asked`.
   */
  const decide = (
    decision: 'accept' | 'reject',
    id: string | readonly string[],
    seen?: readonly string[],
    bulk = false,
    asked = false,
    done?: () => void,
  ): DecisionOutcome => {
    const outcome = decideNow(decision, id, seen, bulk, asked, done);
    // Once the decision is made: not while the person is asked, nor when nothing was decided.
    if (outcome.applied.length) done?.();
    return outcome;
  };
  const decideNow = (
    decision: 'accept' | 'reject',
    id: string | readonly string[],
    seen: readonly string[] | undefined,
    bulk: boolean,
    asked: boolean,
    done: (() => void) | undefined,
  ): DecisionOutcome => {
    const who = author;
    const { random, now } = view.state.facet(editSourceFacet);
    const ids = typeof id === 'string' ? [id] : id;
    const text = view.state.doc.toString();
    const time = `${now().toISOString().slice(0, 16)}Z`;
    const op = {
      op: 'decide' as const,
      decision,
      ids,
      seen: seen ?? seenOf(text, ids),
      ...(typeof id === 'string' && !bulk ? {} : { many: true as const }),
      ...(bulk ? { bulk: true as const } : {}),
    };
    // Without what was seen, the marks are decided as they are, and the format refuses a missing one.
    const guarded = seen ? guardDecision(text, op) : { apply: [...ids], skipped: [] };
    const skipped = guarded.skipped.map((one) => ({
      ...one,
      message: skippedMessage(text, one, decided),
    }));
    if (guarded.apply.length === 0) return { applied: [], skipped };
    if (decision === 'accept' && !asked && view.state.facet(untrackedAskFacet)) {
      // Accepting a replacement keeps its new text, which reads the words of the pending changes
      // its old text holds, whatever is decided on them: the person is asked first (#2325).
      const parsed = view.state.field(parsedField);
      const applying = new Set(guarded.apply);
      const marks = parsed.marks.filter((mark) => applying.has(mark.id));
      const held = heldByOthers(parsed, marks, author.handle, applying);
      if (held.length) {
        askAccept(view, {
          title: heldQuestion(parsed, marks, held, author.handle),
          confirm: 'Accept',
          make: () => void decide(decision, id, seen, bulk, true, done),
        });
        return { applied: [], skipped };
      }
    }
    const keep = guarded.apply.length === ids.length;
    // A file with line breaks of more than one kind is decided on its own text, so that what a
    // payload names comes back as it was (#924).
    const file = mixedFileText(view.state, true);
    const onFile = file !== null && text === view.state.doc.toString() ? new FileView(file) : null;
    const made = writeReview(
      onFile ? onFile.text : text,
      {
        ...op,
        ids: guarded.apply,
        seen: keep ? op.seen : guarded.apply.map((one) => op.seen[ids.indexOf(one)] ?? ''),
      },
      { author: who, time, ...(random ? { random } : {}) },
    );
    if (!made.changes.length) return { applied: [], skipped };
    // A decision that rewrites the open empty paragraph's line would leave that line in the file
    // for good (the open block is dropped when a change takes its line apart, and its blank lines
    // stay: walk seed 294 of `REDLINES_FUZZ=300`, a rejected insertion above an open Return).
    // The open block is taken back in the same step, and the decision is made on the file's text.
    const open = onFile ? null : openBlock(view.state);
    const taken = open ? takeBackChanges(view.state, true) : null;
    if (open && taken) {
      const whole = ChangeSet.of(made.changes, text.length);
      // The same for a decision that ends beside the blank lines the open line stands among and
      // leaves more of them than there were: with the open line's own, more than the file may hold
      // (walk seed 294 of `REDLINES_FUZZ=300`, the insertion above the paragraph rejected). One
      // that leaves their number as it was (an insertion on the line above accepted) keeps the
      // paragraph open.
      const run = blankRun(view.state.doc, open);
      let touched = false;
      let beside = false;
      whole.iterChangedRanges((from, to) => {
        if (from <= open.empty.to && to >= open.empty.from) touched = true;
        else if (from <= run.to && to >= run.from) beside = true;
      });
      if (!touched && beside) {
        const at = whole.mapPos(open.empty.from, 1);
        const after = blankRun(whole.apply(view.state.doc), {
          ...open,
          empty: { from: at, to: at },
        });
        touched = after.lines > run.lines;
      }
      if (touched) {
        const without = taken.apply(view.state.doc).toString();
        const again = writeReview(
          without,
          {
            ...op,
            ids: guarded.apply,
            seen: keep ? op.seen : guarded.apply.map((one) => op.seen[ids.indexOf(one)] ?? ''),
          },
          { author: who, time, ...(random ? { random } : {}) },
        );
        if (again.changes.length) {
          view.dispatch({
            changes: taken.compose(ChangeSet.of(again.changes, without.length)),
            annotations: [
              trackedEditAnnotation.of(true),
              isolateHistory.of('full'),
              recordedAs(again.intent),
            ],
            userEvent: decision,
          });
          return { applied: guarded.apply, skipped };
        }
      }
    }
    const brought = onFile?.changesToDoc(made.changes, fileLineBreak(view.state) ?? '\n');
    view.dispatch({
      changes: brought ? brought.changes : made.changes,
      ...(brought?.styles.length ? { effects: [addLineBreakStyles.of(brought.styles)] } : {}),
      annotations: [
        trackedEditAnnotation.of(true),
        isolateHistory.of('full'),
        recordedAs(made.intent),
      ],
      userEvent: decision,
    });
    return { applied: guarded.apply, skipped };
  };

  /**
   * Puts a setting that the host records at a save into the document (`recordTracking`,
   * `recordView`): joined to the newest step, so that Undo gives it back with the step and no step
   * is left that undoes nothing a person can see (steps to redo, which a change would put out of
   * step, are dropped, as by any edit); with no step at all, outside the history, which has none to
   * put out of step. It is made in no empty paragraph's place, which would open one that the file
   * never gets.
   */
  const recordInFile = (changes: TextChange[]) => {
    if (!changes.length) return;
    const { state } = view;
    const joins = undoDepth(state) > 0;
    // With every step taken back there is none to join, and a change outside the history would
    // put the ledger out of step with the steps to redo: a save made while they remain leaves the
    // file as the history has it, and the first save after a new edit records it.
    if (!joins && redoDepth(state) > 0) return;
    view.dispatch({
      changes,
      annotations: [
        trackedEditAnnotation.of(true),
        Transaction.remote.of(true),
        recordedAs(plainIntent(state, state.changes(changes))),
        ...(joins
          ? [joinsNewestStep.of(true), isolateHistory.of('after')]
          : [Transaction.addToHistory.of(false)]),
      ],
    });
  };

  const editor: Editor = {
    view,
    commands,
    getDoc: () => fileText(view.state),
    prepare: (next) => prepareDialect(next, options.gridTables),
    setKind: (next, nextDialect = 'gfm') => {
      if (next === kind && nextDialect === dialect) return;
      kind = next;
      dialect = nextDialect;
      void prepareDialect(dialect, options.gridTables);
      view.dispatch({
        effects: [
          plainOnlyCompartment.reconfigure(plainOnlyFacet.of(kind === 'plain-only')),
          dialectCompartment.reconfigure(dialectFacet.of(dialect)),
        ],
      });
      trackingChosen = null;
    },
    setDoc: (doc, next, nextDialect) => {
      kind = next ?? 'markdown';
      dialect = nextDialect ?? 'gfm';
      void prepareDialect(dialect, options.gridTables);
      view.setState(stateFor(loadFile(doc, plain())));
      trackingChosen = null;
      shownLook = lookOf(view.state);
      told = fileText(view.state);
      report();
      tellNewPeople();
    },
    reloadDoc: (doc) => {
      const next = loadFile(doc, plain());
      const { state } = view;
      const asked = state.field(parsedField).ledger.tracking === 'everyone';
      const { changes, selection, effects } = newVersion(state, next.doc);
      // A change to the line breaks alone leaves the document's text as it was, but not the file's.
      const changed = !changes.empty || next.text !== fileText(state);
      view.dispatch({
        changes,
        selection,
        // The steps to undo and redo were made to the old version, its line breaks included: the
        // history starts over.
        effects: changed ? [...next.effects, ...effects, ...startOver(state)] : next.effects,
        // Not an edit to undo, and not typing: Track Changes leaves it alone.
        annotations: [
          Transaction.addToHistory.of(false),
          Transaction.remote.of(true),
          ...(changes.empty ? [] : [recordedAs(plainIntent(state, changes))]),
        ],
        userEvent: 'reload',
      });
      // A file that newly asks everyone to track changes is read as one that is opened: Track
      // Changes turns on, which writes nothing, since the file asks already (design §5.4, #364), and
      // no choice is left to record. One that stops asking leaves it as it is, so that nobody's
      // tracking is switched off under them, and a choice of the person's is kept, for the next save
      // to record (format §5.6).
      if (
        !asked &&
        view.state.field(parsedField).ledger.tracking === 'everyone' &&
        !view.state.field(trackingField)
      ) {
        view.dispatch({ effects: setTrackingEffect.of(true) });
        trackingChosen = null;
      }
    },
    applyAgentEdit: (written, step, base, given) => {
      const was = fileText(view.state);
      let doc = written;
      let dropped: AgentEditOutcome['dropped'] = [];
      // An edit that changes nothing of what the agent read leaves the document as it is, whatever
      // was typed since.
      if (base !== undefined && written === base) return { rebased: false, dropped: [] };
      const rebased = base !== undefined && base !== was;
      if (rebased) {
        const placed = given ?? rebaseAgentEdit(was, base, written);
        doc = placed.text;
        dropped = placed.dropped.map(({ removed, insert }) => ({ removed, insert }));
      }
      const outcome = { rebased, dropped };
      if (doc === was) return outcome;
      const next = loadFile(doc, plain());
      // An edit that comes down on the open empty paragraph's lines would leave what the Return
      // wrote (a tracked break and its blank lines) in the file for good, the open block gone
      // from under it (walk seed 201 of `REDLINES_FUZZ=300`): the paragraph is taken back in the
      // same step, which Undo gives back whole.
      let { state } = view;
      let made = newVersion(state, next.doc);
      const open = openBlock(state);
      const back = open ? takeBackChanges(state, true) : null;
      if (open && back) {
        let touched = false;
        made.changes.iterChangedRanges((from, to) => {
          if (from < open.empty.to && to > open.empty.from) touched = true;
        });
        if (touched) {
          state = state.update({ changes: back, filter: false }).state;
          const rest = newVersion(state, next.doc);
          made = { ...rest, changes: back.compose(rest.changes) };
        }
      }
      const { changes, selection, effects } = made;
      view.dispatch({
        changes,
        selection,
        // The file and its line breaks, which the history gives back with the step.
        effects: [...next.effects, ...effects],
        // A step of the agent's, which Track Changes leaves as the agent wrote it.
        annotations: [
          agentStep.of(step),
          trackedEditAnnotation.of(true),
          recordedAs(plainIntent(view.state, changes)),
          ...(base === undefined
            ? []
            : [
                agentIntentAnnotation.of(
                  agentIntent({ group: step.group, agent: step.agent, base, next: written }),
                ),
              ]),
        ],
      });
      return outcome;
    },
    getParsed: () => view.state.field(parsedField),
    getUiState: () => uiFor(view.state),
    setViewMode: (mode) => {
      if (!plain()) view.dispatch({ effects: chooseViewEffects(mode) });
    },
    showView: (menuView) => {
      // A Plain-only file has Plain alone.
      if (plain()) return;
      if (menuView !== 'redlines') {
        view.dispatch({ effects: chooseViewEffects(menuView) });
        return;
      }
      // Redlines shown in its full markup stays as it is. Chosen from the simple look, which the
      // menus check as Redlines too, it is the way back: the full markup, the line kept where it
      // was (#1156). Otherwise it comes back in the look that was shown last, which chooses
      // nothing: the look chosen stays the one a click made.
      const now = view.state.field(viewModeField);
      if (now === 'simple') {
        const at = lookedAt(view);
        switchLookAt(view, at.pos, undefined, undefined, at.row);
        return;
      }
      if (menuViewOf(now) === 'redlines') return;
      view.dispatch({ effects: setViewModeEffect.of(shownLook ?? markupView) });
    },
    switchLook: () => {
      // Nothing to measure in Clean and Plain, which have no look to switch.
      if (menuViewOf(view.state.field(viewModeField)) !== 'redlines') return;
      const at = lookedAt(view);
      switchLookAt(view, at.pos, undefined, undefined, at.row);
    },
    setMarkupView: (mode) => {
      if (mode === view.state.facet(markupViewFacet)) return;
      view.dispatch({ effects: markupViewCompartment.reconfigure(markupViewFacet.of(mode)) });
    },
    setTracking: (on, switched) => {
      // A Plain-only file is never tracked, and has no ledger to record a choice in.
      if (plain()) return;
      view.dispatch({ effects: setTrackingEffect.of(on) });
      // The switch writes nothing and makes no edit (format §5.6): the file records it when it is
      // saved for another reason (`recordTracking`). A switch that is the person's own preference,
      // not the document's, is never recorded.
      if (switched?.inFile ?? saveTracking) trackingChosen = on;
    },
    recordTracking: () => {
      if (trackingChosen === null) return;
      recordInFile(recordTrackingInFile(view.state.doc.toString(), trackingChosen));
    },
    recordView: () => {
      const shown = view.state.field(viewModeField);
      // Plain is never saved: the file keeps the view it had.
      if (shown === 'raw') return;
      recordInFile(viewInFile(view.state.doc.toString(), shown));
    },
    setTyping: (next: EditorTyping) => {
      typing = next;
      view.dispatch({ effects: typingCompartment.reconfigure(typingNow()) });
    },
    setReadOnly: (on) => {
      view.dispatch({ effects: readOnlyCompartment.reconfigure(on ? readOnlyDocument() : []) });
      // The commands that would change the text are off, or on again.
      report();
    },
    setShowLineBreakMarks: (show) => {
      // As when another setting changed: nothing to redraw.
      if (show === lineBreakMarks) return;
      lineBreakMarks = show;
      view.dispatch({
        effects: lineBreakMarksCompartment.reconfigure(lineBreakMarksFacet.of(show)),
      });
    },
    setAuthor: (next: Author) => {
      author = next;
      showOwnColor();
      view.dispatch({ effects: authorCompartment.reconfigure(authorFacet.of(author)) });
    },
    setPeople: (next) => {
      // The same people again, as when another setting changed: nothing to redraw.
      const same = (a: MetPerson, i: number) =>
        a.handle === people?.[i]?.handle && a.color === people[i]?.color;
      if (people && people.length === next.length && next.every(same)) return;
      people = next;
      // A person the host still lacks (another window's write won a race) is asked about again.
      const known = new Set(next.map(({ handle }) => handle));
      for (const handle of asked) if (!known.has(handle)) asked.delete(handle);
      view.dispatch({ effects: peopleCompartment.reconfigure(peopleFacet.of(next)) });
      tellNewPeople();
    },
    accept: (id, done) => {
      decide('accept', id, undefined, false, false, done);
    },
    acceptAllAndStopTracking: (done) => acceptAndStopAsked(false, done),
    reject: (id, done) => {
      decide('reject', id, undefined, false, false, done);
    },
    decideSeen: (decision, ids, seen, options) =>
      decide(decision, ids, seen, options?.bulk === true),
    seenOf: (ids) => seenOf(view.state.doc.toString(), ids),
    noteDecided: (id, by, kind) => {
      decided.note(id, { by, kind });
    },
    addExtension: (extension) => {
      const entry = { extension };
      added = [...added, entry];
      view.dispatch({ effects: addedCompartment.reconfigure(addedExtensions()) });
      return () => {
        if (!added.includes(entry)) return;
        added = added.filter((other) => other !== entry);
        view.dispatch({ effects: addedCompartment.reconfigure(addedExtensions()) });
      };
    },
    scrollToLine(line) {
      const { doc } = view.state;
      const { from } = doc.line(Math.min(Math.max(line, 1), doc.lines));
      // The line after the last line break is empty, and is the end of the document.
      view.dispatch({
        selection: { anchor: from },
        effects: EditorView.scrollIntoView(from, { y: 'start' }),
      });
    },
    undo: () => {
      const done = undoSayingWhy(view);
      if (!done) options.onNothingToUndo?.(false);
      return done;
    },
    redo: () => {
      const done = redoSayingWhy(view);
      if (!done) options.onNothingToUndo?.(true);
      return done;
    },
    openBlock: (where) => openAround(view, where),
    canOpenBlock: (where) => canOpenAround(view.state, where),
    pastePlain: (text) => {
      if (!text) return;
      // With focus in a box of another part of the page, a comment, the find field, a popover, the
      // text goes there; it is only the document's when the document has the focus or nothing does.
      if (pasteIntoField(view, text)) return;
      // A paste event of its own, so that the text takes the way a paste takes (clipboard.ts).
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', text);
      view.focus();
      const event = new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true });
      plainPastes.add(event);
      view.contentDOM.dispatchEvent(event);
    },
    wordAt: (pos) => wordAt(view, pos),
    pickCorrection: (at, replaced, text) => correctText(view, at, replaced, text, true),
    spellingAt: (pos) => spellingAt(view.state, pos),
    spellingSuggestions: (pos) => spellingSuggestions(view, pos),
    ignoreSpelling: (word, kind) => ignoreSpelling(view, word, kind),
    forgetSpelling: (word) => forgetSpelling(view, word),
    learnSpelling: (word) => learnSpelling(view, word),
    refreshImages: () => view.dispatch({ effects: refreshImagesEffect.of(null) }),
    localImages: (inView) => localImageSources(view.state, inView ? view.viewport : undefined),
    imageSpot: (at) => imageSpot(view, at, options.onNotice),
    focus: () => view.focus(),
    destroy: () => {
      destroyed = true;
      view.destroy();
    },
  };
  // After `createEditor` returns, so that a host may hand the record back with `editor.setPeople`.
  queueMicrotask(tellNewPeople);
  const { cropImage } = options;
  if (cropImage) {
    // Crop… of a host's Image menu (#624): a host that can write a cropped copy of an image file
    // gives `cropImage`.
    commands.register([
      {
        id: 'image.crop',
        title: 'Crop Image',
        menu: 'image',
        group: 'edit',
        // ⌘K crops a selected picture; everywhere else it is Link… (#1884).
        shortcut: 'Mod-k',
        keyWhere: (state) => selectedImage(state) !== null,
        disabledReason: (state) => {
          const image = imageInSelection(state);
          if (image === null) return CROP_NO_IMAGE;
          // A crop points the picture at a copy, and its address is in a link definition (#1849).
          if (image.definition) return IMAGE_IN_DEFINITION;
          return localImageAt(state) === null ? CROP_REMOTE : undefined;
        },
        run: ({ view }) =>
          startCrop(view, cropImage, (message) => options.onNotice?.(message)) !== null,
      },
    ]);
  }
  const { openImage } = options;
  if (openImage) {
    // For a host's Image menu (a host that has one gives `openImage`): the image under the caret or
    // in the selection, its size and its alignment.
    // The menu bar's Format › Image (#2358), in the palette's Image menu's order.
    commands.register(
      imageSizeCommands(options.onNotice).map((command): EditorCommand => ({
        ...command,
        menu: 'image',
        group: command.id.startsWith('image.align.') ? 'align' : 'size',
      })),
    );
    commands.register([
      {
        id: 'image.edit',
        title: 'Edit Image in Preview',
        menu: 'image',
        group: 'edit',
        disabledReason: (state) =>
          localImageAt(state) === null
            ? 'Select an image in the document to edit it in Preview.'
            : undefined,
        run: ({ view: { state } }) => {
          const src = localImageAt(state);
          if (src === null) return false;
          openImage(src);
          return true;
        },
      },
    ]);
  }
  return editor;
}

/**
 * What a new version of the file does to the document (a reload, an agent's edit): its changes,
 * diffed by line, and where the selection goes. While an empty paragraph is open, the diff is
 * against the text without it, which the file had, and the open block is kept where it was when it
 * can be (`throughOpen`).
 */
function newVersion(
  state: EditorState,
  next: Text,
): { changes: ChangeSet; selection: EditorSelection; effects: StateEffect<unknown>[] } {
  const open = throughOpen(state, next);
  if (!open) {
    const changes = state.changes(lineChanges(state.doc.toString(), next.toString()));
    return { changes, selection: keptSelection(state, changes, next), effects: [] };
  }
  const after = open.changes.apply(state.doc);
  const selection = open.selection ?? keptSelection(state, open.changes, after);
  return { changes: open.changes, selection, effects: open.effects };
}

/**
 * The selection through a change of the whole text (a reload, an agent's edit): where the text
 * stayed. Both ends of each range map the same way, so no range turns over, and a caret right
 * where text was inserted, as at the start of a line an agent added above, stays after it.
 */
function keptSelection(state: EditorState, changes: ChangeSet, next: Text): EditorSelection {
  return EditorSelection.create(
    state.selection.ranges.map((range) => {
      // A selection whose text the change left alone keeps that text, whatever changed around it
      // in its line.
      const kept = followText(changes, state.doc, next, range);
      if (kept) {
        return range.anchor <= range.head
          ? EditorSelection.range(kept.from, kept.to)
          : EditorSelection.range(kept.to, kept.from);
      }
      return EditorSelection.range(changes.mapPos(range.anchor, 1), changes.mapPos(range.head, 1));
    }),
    state.selection.mainIndex,
  );
}

/**
 * Puts `text` in the text box that has the focus, when it is not the editor's own: at its
 * selection, as typing would, with an `input` event so that the box's own handlers see it.
 */
function pasteIntoField(view: EditorView, text: string): boolean {
  const active = view.dom.ownerDocument.activeElement;
  if (!active || view.contentDOM.contains(active)) return false;
  if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) {
    if (active.readOnly || active.disabled) return true;
    const start = active.selectionStart ?? active.value.length;
    const end = active.selectionEnd ?? start;
    try {
      active.setRangeText(text, start, end, 'end');
    } catch {
      // An input of a kind that has no selection (a number, say): nothing to insert into.
      return true;
    }
    active.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }
  if (active instanceof HTMLElement && active.isContentEditable) {
    active.ownerDocument.execCommand('insertText', false, text);
    return true;
  }
  return false;
}

export { moveBlocks, moveBlocksReason, moveRunTo, runOfSelection } from './blocks/move.ts';
export { dragBlockAt } from './blocks/drag.ts';
export { edgeScroll, type EdgeScroll, pageScroller } from './edge-scroll.ts';
