// The undo history of the editor: a copy of CodeMirror's (history.ts), and the guard around it
// that starts it over after a change on disk and says why Undo does nothing (guard.ts).

export {
  agentOf,
  agentStep,
  doneDepth,
  dropStepsEffect,
  followsText,
  history,
  joinsNewestStep,
  joinsStep,
  redo,
  redoDepth,
  remoteStep,
  undo,
  undoDepth,
} from './history.ts';
export {
  changedOutside,
  REDO_AFTER_RELOAD,
  redoDisabledReason,
  redoHasSomething,
  redoSayingWhy,
  refusedStep,
  startOver,
  startsOver,
  REDO_IN_PLAIN,
  UNDO_AFTER_RELOAD,
  UNDO_IN_PLAIN,
  undoHistory,
  undoDisabledReason,
  undoHasSomething,
  undoKeys,
  undoSayingWhy,
} from './guard.ts';
export { redoName, undoName } from './names.ts';
