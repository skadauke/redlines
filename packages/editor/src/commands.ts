// The command registry, the seam between plugins and hosts: a plugin registers a command, the core
// binds its key, and a host with menus draws it from the list and runs it by id.
//
// A key belongs to its command, which comes before the core's own keys: CodeMirror's defaults bind
// Mod-i, Mod-] and Mod-[, which the formatting commands use. The command has the key even when it
// did nothing, so that the key doesn't go on to the core's binding. Nor does it go on to the menu
// bar, whose item would run the command again (a Mac's webview sees a key before the menu bar does),
// or to WebKit, which would make the text bold itself.

import { EditorState, Prec, StateEffect, type Extension } from '@codemirror/state';
import { type EditorView, keymap, type KeyBinding } from '@codemirror/view';
import type { CommandKeys, CommandRegistry, Editor, EditorCommand } from './api.ts';
import { convertTwin, inTwin, twinAt, twinReason } from './blocks/twin.ts';
import { readOnlyDocumentFacet, readOnlyReason } from './read-only.ts';
import { plainOnlyFacet, viewModeField } from './tracked/field.ts';
import { trackingField } from './tracked/typing.ts';
import { parseAtSelection } from './blocks/parse-ahead.ts';
import { CUT_LINE, cutByBound } from './nesting.ts';

/**
 * The commands that work in a Plain-only file, by the start of their id: Edit's, find and replace,
 * and the outline. Every other command makes or reads marks or Markdown, which such a file has
 * none of.
 */
const PLAIN_ONLY_COMMANDS = ['edit.', 'find.', 'outline.'];

/** Why a command that makes or reads Markdown can't run in a Plain-only file. */
function plainOnlyReason(id: string): string {
  if (id.startsWith('ask.') || id.startsWith('comment.') || id.startsWith('highlight.')) {
    return 'Only Markdown files have comments, highlights and Ask.';
  }
  return 'Only Markdown files have formatting.';
}

/**
 * The commands that run in Plain (#2356), by the start of their id: Edit's, find and replace, the
 * outline, the toolbar, and Review Changes, which goes to Redlines first. Plain is the file's own
 * text, typed as text: every other command (formatting, blocks, tables, pictures, inserting,
 * comments, Ask, deciding a change) is grayed there, tracked or not, for the one reason below.
 */
const PLAIN_COMMANDS = [
  'edit.',
  'find.',
  'outline.',
  'toolbar.',
  'review.start',
  'review.next',
  'review.previous',
];

/** Why a command can't run in Plain. */
export const IN_PLAIN = "Plain is the file's own text. Switch to Clean or Redlines for this.";

/** Whether the view is Plain. */
export const inPlain = (state: EditorState): boolean => state.field(viewModeField, false) === 'raw';

const ACCEPT_FIRST =
  "This HTML must be changed to Markdown first, and with Track Changes on that is a pending change that this can't build on. Turn Track Changes off to make this change.";

let ahead = 0;

/**
 * Runs `ask` as a question asked ahead of time: at every change, by what draws the commands that
 * nobody may be looking at yet (the editor's `EditorUiState` for the host's menu bar, a toolbar left
 * open). A command whose answer costs more than a keystroke may give the one it gave last in
 * `disabledReason`, ask itself later, when the typing stops, and then send `commandsSettled`, at
 * which they are asked again (#1601: the block types' grays ask the format). A question asked when
 * a person looks (a menu opening, a key, the palette, `getUiState`) is never ahead: it gets the
 * answer itself.
 */
export function askingAhead<T>(ask: () => T): T {
  ahead++;
  try {
    return ask();
  } finally {
    ahead--;
  }
}

/** Whether the question being asked is asked ahead of time (`askingAhead`). */
export const isAskingAhead = (): boolean => ahead > 0;

/** A command's answers asked ahead of time changed: what draws them asks again. */
export const commandsSettled = StateEffect.define<null>();

/** Why `command` can't run in `state`, or undefined when it can. */
export const disabledReasonOf = (
  command: EditorCommand,
  state: EditorState,
): string | undefined => {
  // A read-only document (#1597) has only the commands that read it.
  if (state.facet(readOnlyDocumentFacet)) {
    const reason = readOnlyReason(command.id);
    if (reason !== undefined) return reason;
  }
  if (state.facet(plainOnlyFacet) && !PLAIN_ONLY_COMMANDS.some((id) => command.id.startsWith(id))) {
    return plainOnlyReason(command.id);
  }
  if (inPlain(state) && !PLAIN_COMMANDS.some((id) => command.id.startsWith(id))) return IN_PLAIN;
  // A line the parse's depth bound cut holds more quotes and lists than the editor's tree: no
  // command plans a change of its blocks from that tree (#2258's review, round 2).
  if (
    (command.structure || command.id.startsWith('block.')) &&
    state.field(viewModeField, false) !== 'raw' &&
    state.selection.ranges.some(
      (range) => cutByBound(state, range.from) || cutByBound(state, range.to),
    )
  ) {
    return CUT_LINE;
  }
  // In HTML that has a Markdown twin the command converts it first; in HTML that has none it can't.
  if (command.structure) {
    const reason = twinReason(state, command.structure);
    if (reason !== undefined) return reason;
    if (inTwin(state, command.structure)) {
      // A pending conversion can't be acted on: a command that can't write its result into the
      // conversion waits for it to be accepted, and is disabled until then.
      const twin = twinAt(state, state.selection.main.head)?.twin;
      const folds = twin && command.twinAs?.(twin) != null;
      return state.field(trackingField) && !folds ? ACCEPT_FIRST : undefined;
    }
  }
  return command.disabledReason?.(state);
};

/** The ids of the commands that are active in `state`. */
export const activeCommands = (commands: readonly EditorCommand[], state: EditorState) =>
  commands.filter((command) => command.isActive?.(state)).map(({ id }) => id);
/** The reason of each registered command that can't run in `state`, by id. */
export function disabledReasons(
  commands: readonly EditorCommand[],
  state: EditorState,
): Record<string, string> {
  const reasons: Record<string, string> = {};
  for (const command of commands) {
    const reason = disabledReasonOf(command, state);
    if (reason !== undefined) reasons[command.id] = reason;
  }
  return reasons;
}
/** A command's title before there is a state to read: what its function says of an empty document,
 * so a title function must work on a state that has none of the editor's fields. */
export const baseTitle = (command: EditorCommand): string =>
  typeof command.title === 'function' ? command.title(EditorState.create()) : command.title;

/** The titles of the commands whose title reads the state, by id. */
export function commandTitles(
  commands: readonly EditorCommand[],
  state: EditorState,
): Record<string, string> {
  const titles: Record<string, string> = {};
  for (const command of commands) {
    if (typeof command.title === 'function') titles[command.id] = command.title(state);
  }
  return titles;
}

/** The modifiers CodeMirror reads. */
const MODIFIER = /^(mod|cmd|meta|m|ctrl|control|c|alt|a|shift|s)$/i;

/**
 * Throws on a shortcut with a modifier CodeMirror can't read. CodeMirror finds out only when it
 * builds its keymaps, at the next key press, and then no key in the editor works.
 */
function checkShortcut({ id, shortcut }: EditorCommand): void {
  // As CodeMirror splits it: a "-" at the end is the key itself, as in `Mod--`.
  const modifiers = shortcut?.split(/-(?!$)/).slice(0, -1) ?? [];
  const unknown = modifiers.find((modifier) => !MODIFIER.test(modifier));
  if (unknown === undefined) return;
  throw new Error(`The command ${id} has the shortcut ${shortcut}, and ${unknown} is no modifier`);
}

/** Kinds of `<input>` that take no typing, so that a command can run while one has the focus. */
const NOT_TYPED_IN = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
]);

/** Whether the keyboard is typing into something other than the document. */
function focusInOtherField(view: EditorView): boolean {
  const focused = view.root.activeElement;
  if (focused === view.contentDOM) return false;
  if (focused instanceof HTMLTextAreaElement) return true;
  if (focused instanceof HTMLInputElement) return !NOT_TYPED_IN.has(focused.type);
  return focused instanceof HTMLElement && focused.isContentEditable;
}

/**
 * Makes the registry of an editor that doesn't exist yet: `editor` is asked for it when a command
 * is registered or run. `changed` is told when the list of commands has changed. `notice` says why a
 * key does nothing: the key of a disabled command says its reason (`EditorCommand.disabledReason`),
 * unless the key goes on to the core's binding. `keys` has the person's own keys: a command's key is
 * what it says, which is the command's own until they change it, and the keys follow a change.
 */
export function createCommandRegistry(
  editor: () => Editor,
  changed: () => void,
  notice: (message: string) => void = () => {},
  keys?: CommandKeys,
  /**
   * Puts the commands' keymap in the editor ahead of every other (`Editor.addExtension` adds after
   * the others, and a keymap of the same precedence that came first wins); replaces its last one.
   */
  install?: (keymap: Extension) => void,
): CommandRegistry {
  let commands: readonly EditorCommand[] = [];
  /** The commands as listed: each with the key it has now, and the one it came with. */
  let listed: readonly EditorCommand[] = [];
  const keyOf = (command: EditorCommand) =>
    keys ? keys.keyOf(command.id, command.shortcut) : command.shortcut;
  const relist = () => {
    listed = commands.map((command) => {
      const shortcut = keyOf(command);
      return shortcut === command.shortcut
        ? command
        : { ...command, shortcut, defaultShortcut: command.shortcut ?? '' };
    });
  };

  /** Runs a command, or says why it can't be run: a disabled command (its key, or a click that got
   * past a grayed menu item or button) is told, since a command that does nothing and says nothing
   * is a bug. */
  const run = (command: EditorCommand) => {
    // The command judges the selection's blocks on a tree that reaches them (#2115).
    parseAtSelection(editor().view);
    const reason = disabledReasonOf(command, editor().view.state);
    if (reason !== undefined) {
      notice(reason);
      return false;
    }
    if (command.structure && inTwin(editor().view.state, command.structure)) {
      const { view } = editor();
      const twin = twinAt(view.state, view.state.selection.main.head)?.twin;
      // A pending conversion can't be acted on: a command that knows its result writes it in one.
      const as = twin && view.state.field(trackingField) ? command.twinAs?.(twin) : null;
      const converted = convertTwin(view, as ?? undefined);
      if (converted !== true) {
        notice(converted);
        return false;
      }
      if (as != null) return true;
      return command.run(editor());
    }
    return command.run(editor());
  };

  /** Keeps the key whatever the command does, unless the command lets it go on. */
  const binding = (command: EditorCommand, key: string): KeyBinding => ({
    key,
    run: () => {
      const state = editor().view.state;
      // Not the command's key here: the next binding's.
      if (command.keyWhere && !command.keyWhere(state)) return false;
      const falls = command.keyFallsThrough;
      const goesOn = typeof falls === 'function' ? falls(state) : falls;
      // A key that goes on to the core's binding when its command can't run says nothing.
      if (goesOn && disabledReasonOf(command, state) !== undefined) return false;
      return run(command) || !goesOn;
    },
  });
  const bindings = () =>
    commands.flatMap((command) => {
      const key = keyOf(command);
      return key ? [binding(command, key)] : [];
    });
  let removeKeys = () => {};
  const bind = (extension: Extension) => {
    if (install) {
      install(extension);
      return () => {};
    }
    return editor().addExtension(extension);
  };
  /**
   * Binds every command's key again, in one keymap that comes before every other, so that a key the
   * person chose beats a binding of the editor's or a plugin's own, added earlier or later (#551).
   */
  const bindAll = () => {
    removeKeys();
    relist();
    removeKeys = bind(Prec.highest(keymap.of(bindings())));
  };
  keys?.subscribe(() => {
    if (commands.length) bindAll();
    changed();
  });

  return {
    list: () => listed,
    register(added) {
      const ids = new Set(commands.map(({ id }) => id));
      for (const command of added) {
        if (ids.has(command.id)) throw new Error(`The command ${command.id} is already registered`);
        ids.add(command.id);
        checkShortcut(command);
      }
      commands = [...commands, ...added];
      bindAll();
      changed();
      let removed = false;
      return () => {
        if (removed) return;
        removed = true;
        commands = commands.filter((command) => !added.includes(command));
        bindAll();
        changed();
      };
    },
    run(id) {
      const command = commands.find((candidate) => candidate.id === id);
      return (
        !!command && (command.runsInFields || !focusInOtherField(editor().view)) && run(command)
      );
    },
  };
}
