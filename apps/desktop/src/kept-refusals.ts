// A refusal or a "Make edit?" question that the app kept on the Mac (#1562, #1388), read back for
// Report a Problem to offer. The entry on disk holds more, for a person who studies it in a test
// build: the last keys and commands, the document's hash and name, and the ledger of the marks
// around. A report holds none of that, and nothing of it is read here.

/** An entry of the log as the app gives it: its folder's name, and the text of its JSON file. */
export interface KeptEntry {
  name: string;
  text: string;
}

export interface KeptRefusal {
  /** When it happened, in UTC (`2026-11-30T03:02:26Z`), from the entry's name; null if it has none. */
  at: string | null;
  kind: 'refusal' | 'question';
  /** What the app said: the refusal's words, or the question it asked. */
  message: string;
  /** What was answered, for a question. */
  answer: string | null;
  /** Whether Track Changes was on, and the view, where the refusal happened. */
  tracking: boolean | null;
  view: string | null;
  /** The text around the selection, and the selection in it (offsets into `text`). */
  around: { text: string; anchor: number; head: number } | null;
}

const object = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

const text = (value: unknown): string | null => (typeof value === 'string' ? value : null);

/** The time in an entry's name, `2026-11-30T03-02-26Z-main-refusal`, as `2026-11-30T03:02:26Z`. */
function whenOf(name: string): string | null {
  const parts = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})Z-/.exec(name);
  return parts ? `${parts[1]}T${parts[2]}:${parts[3]}:${parts[4]}Z` : null;
}

/** The refusal or question in an entry, or null where the file is not one. */
export function keptRefusal(entry: KeptEntry): KeptRefusal | null {
  let file: Record<string, unknown> | null;
  try {
    file = object(JSON.parse(entry.text));
  } catch {
    return null;
  }
  if (!file) return null;
  const question = text(file['question']);
  const message = question ?? text(file['message']);
  if (message === null) return null;
  const around = object(file['around']);
  const selection = object(around?.['selection']);
  const aroundText = text(around?.['text']);
  const anchor = selection?.['anchor'];
  const head = selection?.['head'];
  return {
    at: whenOf(entry.name),
    kind: question === null ? 'refusal' : 'question',
    message,
    answer: question === null ? null : text(file['answer']),
    tracking: typeof file['tracking'] === 'boolean' ? file['tracking'] : null,
    view: text(file['view']),
    around:
      aroundText !== null && typeof anchor === 'number' && typeof head === 'number'
        ? { text: aroundText, anchor, head }
        : null,
  };
}
