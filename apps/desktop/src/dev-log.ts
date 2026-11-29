// The dev log (#1205), page side. In a build that isn't a release the app keeps `dev.log`
// (src-tauri/src/dev_log.rs): refusals, alerts, errors, agent runs and slow keystrokes, one line
// each. A release build has no log: the app says so, and this does nothing and draws no command.
//
// Some events are entries, each a folder of its own beside the log, that hold what is needed to see
// the moment again (#1387, #1388):
// - a mark, which Write to Log… makes: the person's note and screenshots, the whole document as it
//   is on screen, and the window's state (`MarkState`);
// - a refusal, and a "Make edit?" question with its answer: the text around it, with its marks and
//   their ledger entries (`dev-log-context.ts`).
// Each also has a line in the log, which names its folder. A key is logged by its name (`Return`,
// `⌘Z`), a typed character as `char`, never the letter: the document is in a mark's folder, and the
// keys need not spell it.

import { invoke } from '@tauri-apps/api/core';

export type DevLogKind =
  'refusal' | 'alert' | 'error' | 'agent' | 'slow' | 'note' | 'snapshot' | 'mark' | 'question';

/** The kinds that are entries: a folder of files, with a line in the log. */
export type DevLogEntryKind = 'mark' | 'refusal' | 'question';

/** A file of an entry: text, or bytes in base64 (a screenshot). */
export interface EntryFile {
  name: string;
  text?: string;
  base64?: string;
}

/** What the page needs of the app for the log. */
export interface DevLogLink {
  enabled(): Promise<boolean>;
  write(kind: DevLogKind, detail: string): Promise<unknown>;
  reveal(): Promise<unknown>;
  /** Writes an entry's folder and its line; resolves to the folder's path. */
  entry(kind: DevLogEntryKind, summary: string, files: EntryFile[]): Promise<string>;
  /** A PNG of the window as it is drawn, in base64; null where there is no way to take one. */
  snapshot: (() => Promise<string>) | null;
  /** The pictures the app took from a drop on the window (`DroppedImages`), by the drop's id. */
  dropped: ((id: number) => Promise<MarkImage[]>) | null;
}

export function tauriDevLogLink(): DevLogLink {
  return {
    enabled: () => invoke<boolean>('dev_log_enabled'),
    write: (kind, detail) => invoke('dev_log_write', { kind, detail }),
    reveal: () => invoke('dev_log_reveal'),
    entry: (kind, summary, files) => invoke<string>('dev_log_entry', { kind, summary, files }),
    snapshot: () => invoke<string>('dev_log_snapshot'),
    dropped: (id) => invoke<MarkImage[]>('dev_log_dropped', { id }),
  };
}

/** A keystroke that takes longer than this to reach the screen is logged. */
const SLOW_KEY_MS = 100;
/** How many of the last keys and commands an entry holds. */
export const KEYS_KEPT = 50;

/** A screenshot the person added to a mark: a PNG, JPEG or other picture, in base64. */
export interface MarkImage {
  /** Its type, such as `image/png`. */
  type: string;
  base64: string;
}

/**
 * The window's state when a mark is made, besides the document's text: what is needed to see it
 * again. Everything but `text` goes in the mark's `state.json`.
 */
export interface MarkState {
  /** The document's source, with its marks and ledger, as the window holds it. */
  text: string;
  name: string;
  path: string | null;
  dirty: boolean;
  /** Each range of the selection, the main one first; a caret is a range with `from` = `to`. */
  selection: { anchor: number; head: number; from: number; to: number }[];
  /** The caret's line and column (both from 1). */
  caret: { line: number; column: number };
  view: string;
  tracking: boolean;
  /** The text size and the window zoom, as multiples (1 is 100%). */
  textSize: number;
  zoom: number | null;
  window: { width: number; height: number; scale: number; scrollTop: number };
  /** The sheets, notices and notifications open, by their words. */
  open: { sheets: string[]; notice: string | null; notifications: string[] };
  /** Each agent run's line, as the margin shows it. */
  runs: string[];
}

/** What a refusal or a question says of where it happened (`dev-log-context.ts`). */
export interface EventContext {
  /** The first 12 hexadecimal digits of the document's SHA-256 (`documentHash`). */
  hash?: string;
  [key: string]: unknown;
}

export interface DevLog {
  /** Whether this build keeps the log. A release build never does. */
  readonly enabled: boolean;
  /** Whether a mark can hold a screenshot of the window. */
  readonly canSnapshot: boolean;
  log(kind: DevLogKind, detail: string): void;
  /** Notes a command the person chose (a menu row, the palette), among the last keys. */
  noteCommand(name: string): void;
  /** The last keys and commands, oldest first: `key ⌘Z`, `command save`. */
  recent(): string[];
  /** Writes a mark: the note, the screenshots, the document and the state. */
  writeMark(note: string, images: readonly MarkImage[], state: MarkState): Promise<void>;
  /** Writes a refusal, with the text around it. */
  writeRefusal(message: string, context: EventContext): Promise<void>;
  /** Writes a "Make edit?" question, with the text around it and the answer. */
  writeQuestion(question: string, answer: string, context: EventContext): Promise<void>;
  /** A screenshot of the window, or null. */
  snapshot(): Promise<MarkImage | null>;
  /** The pictures of a drop on the window, for a mark (none where the app takes no drops). */
  dropped(id: number): Promise<MarkImage[]>;
  reveal(): void;
  /** Starts noting the keys, and the keystrokes that were slow, of a window. */
  watchKeys(target: EventTarget): () => void;
}

/** A key as the log names it: never the character typed (see the body). */
export function keyName(event: {
  key: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
}): string {
  // A run of names must never spell what was typed: a printable key (a letter, digit, punctuation,
  // space, or what Option types) is `char`, whatever `key` or `code` says. Named are the keys that
  // print nothing, and a chord with ⌘ or ⌃, which is a command and not text.
  const printable = event.key.length === 1 || event.key === 'Dead' || event.key === 'Unidentified';
  const command = event.metaKey || event.ctrlKey;
  if (printable && !command) return 'char';
  const name = printable
    ? event.key === ' '
      ? 'Space'
      : event.key.toUpperCase()
    : event.key === 'Enter'
      ? 'Return'
      : event.key;
  return `${event.metaKey ? '⌘' : ''}${event.ctrlKey ? '⌃' : ''}${event.altKey ? '⌥' : ''}${event.shiftKey ? '⇧' : ''}${name}`;
}

/** The first 12 hexadecimal digits of the SHA-256 of `text`. */
export async function documentHash(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)]
    .slice(0, 6)
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

/** The extension a picture of `type` is saved with. */
export function imageExtension(type: string): string {
  const sub = /^image\/([a-z0-9.+-]+)$/i.exec(type)?.[1]?.toLowerCase() ?? 'png';
  return sub === 'jpeg' ? 'jpg' : sub === 'svg+xml' ? 'svg' : /^[a-z0-9]+$/.test(sub) ? sub : 'png';
}

/** The first line of `text`, cut to a length a line of the log can hold. */
const headline = (text: string) => {
  const line = text.trim().split('\n')[0] ?? '';
  return line.length > 200 ? `${line.slice(0, 200)}…` : line;
};

const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

const OFF: DevLog = {
  enabled: false,
  canSnapshot: false,
  log: () => {},
  noteCommand: () => {},
  recent: () => [],
  writeMark: () => Promise.resolve(),
  writeRefusal: () => Promise.resolve(),
  writeQuestion: () => Promise.resolve(),
  snapshot: () => Promise.resolve(null),
  dropped: () => Promise.resolve([]),
  reveal: () => {},
  watchKeys: () => () => {},
};

/** The log of this build: with no link (a browser tab) or in a release build, one that does nothing. */
export async function createDevLog(link: DevLogLink | null): Promise<DevLog> {
  if (!link || !(await link.enabled().catch(() => false))) return OFF;
  const recent: string[] = [];
  const remember = (event: string) => {
    recent.push(event);
    if (recent.length > KEYS_KEPT) recent.shift();
  };
  const log = (kind: DevLogKind, detail: string) => void link.write(kind, detail).catch(() => {});
  const entry = async (kind: DevLogEntryKind, summary: string, files: EntryFile[]) => {
    try {
      await link.entry(kind, summary, files);
    } catch (error) {
      // The line, at least, with why the folder couldn't be written.
      log(kind, `${summary} (no entry: ${String(error)})`);
    }
  };
  const { snapshot, dropped } = link;
  return {
    enabled: true,
    canSnapshot: snapshot !== null,
    log,
    noteCommand: (name) => remember(`command ${name}`),
    recent: () => [...recent],
    async writeMark(note, images, state) {
      const { text, ...rest } = state;
      const hash = await documentHash(text);
      const shots = images.map((image, i) => ({
        name: `screenshot-${i + 1}.${imageExtension(image.type)}`,
        base64: image.base64,
      }));
      await entry('mark', headline(note) || '(no text)', [
        { name: 'note.txt', text: note.trim() ? `${note.trim()}\n` : '' },
        { name: 'document.md', text },
        {
          name: 'state.json',
          text: json({
            ...rest,
            hash,
            length: text.length,
            recent: [...recent],
            screenshots: shots.map((shot) => shot.name),
          }),
        },
        ...shots,
      ]);
    },
    async writeRefusal(message, context) {
      await entry('refusal', headline(message), [
        { name: 'refusal.json', text: json({ message, recent: [...recent], ...context }) },
      ]);
    },
    async writeQuestion(question, answer, context) {
      await entry('question', `${headline(question)} → ${answer}`, [
        {
          name: 'question.json',
          text: json({ question, answer, recent: [...recent], ...context }),
        },
      ]);
    },
    async snapshot() {
      if (!snapshot) return null;
      try {
        return { type: 'image/png', base64: await snapshot() };
      } catch {
        return null;
      }
    },
    dropped: (id) => (dropped ? dropped(id).catch(() => []) : Promise.resolve([])),
    reveal: () => void link.reveal().catch(() => {}),
    watchKeys(target) {
      const onKey = (raw: Event) => {
        const event = raw as KeyboardEvent;
        remember(`key ${keyName(event)}`);
        const at = performance.now();
        // The next frame is when the key's work has reached the screen.
        requestAnimationFrame(() => {
          const took = Math.round(performance.now() - at);
          if (took > SLOW_KEY_MS) log('slow', `keystroke took ${took} ms`);
        });
      };
      target.addEventListener('keydown', onKey, true);
      return () => target.removeEventListener('keydown', onKey, true);
    },
  };
}
