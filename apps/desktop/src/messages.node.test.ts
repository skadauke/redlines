// @whole-tree: the app's sources and docs/design.md
// Where a message shows is held by a test (#1556), as the size of interface text is
// (`interface-text.node.test.ts`): every message the app shows is one of four kinds, a refusal or a
// warning at the top center and news or a question in the lower right (ui/messages.ts), and the
// table of docs/design.md §5.15 lists them all with their kinds and places. The sources are read
// as files (the TypeScript parser, no program): every place that makes a message says its kind,
// and the table has a row for each kind of message each file makes, and no row for one it doesn't.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { MESSAGE_PLACES, type MessageKind } from './ui/messages.ts';

const repo = new URL('../../../', import.meta.url).pathname;

const KINDS = Object.keys(MESSAGE_PLACES) as MessageKind[];
const isKind = (value: string): value is MessageKind => (KINDS as string[]).includes(value);

/** The directories whose sources are read: the app's page, its plugins, and the packages. */
const SCANNED = ['apps/desktop/src', 'plugins', 'packages'];

function sourcesIn(directory: string, found: string[] = []): string[] {
  for (const name of readdirSync(directory)) {
    if (name === 'node_modules' || name === 'dist') continue;
    const path = join(directory, name);
    if (statSync(path).isDirectory()) sourcesIn(path, found);
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$|\.node\.ts$|-check\.ts$/.test(name)) {
      found.push(path);
    }
  }
  return found;
}

/** What a source makes of messages. */
interface Made {
  /** The kind of each message it defines, where the kind is written out. */
  kinds: Set<MessageKind>;
  /** The places that make a notification and don't say its kind, as `file:line`. */
  unsaid: string[];
}

/** The name of a property of an object literal, if it is a plain one. */
function nameOf(property: ts.ObjectLiteralElementLike): string | null {
  const name = property.name;
  if (!name) return null;
  return ts.isIdentifier(name) || ts.isStringLiteral(name) ? name.text : null;
}

/** The kinds a `kind` property is written as: a literal, or either of two in a condition. */
function kindsOf(expression: ts.Expression): MessageKind[] {
  if (ts.isStringLiteral(expression)) return isKind(expression.text) ? [expression.text] : [];
  if (ts.isConditionalExpression(expression)) {
    return [...kindsOf(expression.whenTrue), ...kindsOf(expression.whenFalse)];
  }
  if (ts.isAsExpression(expression) || ts.isParenthesizedExpression(expression)) {
    return kindsOf(expression.expression);
  }
  return [];
}

/** The calls whose argument is a message: what shows it, and what hands it on. */
const SHOWS = /^(show|notify|post)$/;
/** What only a notification has, beside its words and its key. */
const NOTIFICATION_PARTS = ['action', 'secondaryAction', 'dismissLabel', 'timeout', 'onDismiss'];

function made(file: string): Made {
  const text = readFileSync(file, 'utf8');
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const result: Made = { kinds: new Set(), unsaid: [] };
  const visit = (node: ts.Node) => {
    if (ts.isObjectLiteralExpression(node)) {
      const properties = new Map<string, ts.ObjectLiteralElementLike>();
      for (const property of node.properties) {
        const name = nameOf(property);
        if (name !== null) properties.set(name, property);
      }
      const kind = properties.get('kind') ?? properties.get('noticeKind');
      const words = properties.has('text') || properties.has('notice');
      if (kind && words) {
        if (ts.isPropertyAssignment(kind)) {
          for (const value of kindsOf(kind.initializer)) result.kinds.add(value);
        }
      } else if (!kind) {
        // A notification that doesn't say what it is: words and a key, and a notification's own
        // parts or a call that shows it.
        const callee = ts.isCallExpression(node.parent) ? node.parent.expression : null;
        const called =
          callee !== null &&
          (ts.isIdentifier(callee)
            ? SHOWS.test(callee.text)
            : ts.isPropertyAccessExpression(callee) && SHOWS.test(callee.name.text));
        const shaped =
          properties.has('text') &&
          properties.has('key') &&
          NOTIFICATION_PARTS.some((part) => properties.has(part));
        if ((called && properties.has('text')) || shaped) {
          const { line } = source.getLineAndCharacterOfPosition(node.getStart());
          result.unsaid.push(`${relative(repo, file)}:${line + 1}`);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return result;
}

const files = SCANNED.flatMap((folder) => sourcesIn(join(repo, folder)));
const sources = new Map(files.map((file) => [relative(repo, file), made(file)]));

/** One row of the table: where it is made, what it says, and its kind and place. */
interface Row {
  where: string;
  words: string;
  kind: string;
  place: string;
}

const PLACES = { top: 'top center', corner: 'lower right' } as const;

/** The table of docs/design.md §5.15: its rows, and the heading it is under. */
function table(): Row[] {
  const design = readFileSync(join(repo, 'docs/design.md'), 'utf8');
  const start = design.indexOf('\n### 5.15 Messages');
  expect(start, 'docs/design.md has a section 5.15, Messages').toBeGreaterThan(-1);
  const end = design.indexOf('\n#', start + 1);
  const lines = design
    .slice(start, end === -1 ? undefined : end)
    .split('\n')
    .filter((line) => line.startsWith('|'));
  const cells = (line: string) =>
    line
      .slice(1, line.lastIndexOf('|'))
      .split(/(?<!\\)\|/)
      .map((cell) => cell.trim());
  const [head, rule, ...rows] = lines;
  expect(cells(head ?? '')).toEqual(['Where', 'Words', 'Kind', 'Place']);
  expect(rule).toMatch(/^\|(?:\s*-+\s*\|)+$/);
  return rows.map((line) => {
    const [where, words, kind, place] = cells(line);
    return { where: where ?? '', words: words ?? '', kind: kind ?? '', place: place ?? '' };
  });
}

/** The file a row names, from the repository's root; null for the passing words. */
function fileOf(where: string): string | null {
  const name = /^`([^`]+)`$/.exec(where)?.[1];
  if (!name || name.startsWith('notice')) return null;
  return /^(apps|plugins|packages)\//.test(name) ? name : `apps/desktop/src/${name}`;
}

describe('where messages show', () => {
  it('finds the places that make messages', () => {
    const defining = [...sources].filter(([, found]) => found.kinds.size > 0).map(([file]) => file);
    expect(defining).toEqual(
      expect.arrayContaining([
        'apps/desktop/src/main.ts',
        'apps/desktop/src/crash.ts',
        'apps/desktop/src/document.ts',
        'apps/desktop/src/update-notifications.ts',
        'plugins/agents/src/live-line.ts',
      ]),
    );
  });

  it('says what each message is, wherever it is made', () => {
    const unsaid = [...sources.values()].flatMap((found) => found.unsaid);
    expect(
      unsaid,
      'A notification without a kind. Say what it is (`kind: ...`, ui/messages.ts): a refusal or a ' +
        'warning shows at the top center, news or a question in the lower right. Then add its row ' +
        'to the table of docs/design.md §5.15.',
    ).toEqual([]);
  });

  it('keeps each kind to its place, in the table and in the app', () => {
    expect(PLACES[MESSAGE_PLACES.refusal]).toBe('top center');
    expect(PLACES[MESSAGE_PLACES.warning]).toBe('top center');
    expect(PLACES[MESSAGE_PLACES.ask]).toBe('lower right');
    expect(PLACES[MESSAGE_PLACES.news]).toBe('lower right');
    for (const row of table()) {
      // What a person's own action just did is passing words at the top center, and no kind.
      const place =
        row.kind === 'done' ? 'top center' : PLACES[MESSAGE_PLACES[row.kind as MessageKind]];
      expect(row.place, `${row.where}: ${row.words}`).toBe(place);
      expect([...KINDS, 'done'], `${row.where}: ${row.words}`).toContain(row.kind);
    }
  });

  it('has a row in the table for every kind of message a file makes, and none for one it does not', () => {
    const inTable = new Set<string>();
    for (const row of table()) {
      const file = fileOf(row.where);
      if (file === null) {
        // The passing words: what was refused, and what the person's own action did.
        expect(['refusal', 'done'], row.words).toContain(row.kind);
        continue;
      }
      expect(sources.has(file), `${row.where} is a source of the app`).toBe(true);
      inTable.add(`${file} ${row.kind}`);
    }
    const inSources = new Set<string>();
    for (const [file, found] of sources) {
      for (const kind of found.kinds) inSources.add(`${file} ${kind}`);
    }
    expect(
      [...inSources].filter((entry) => !inTable.has(entry)),
      'Messages that are not in the table of docs/design.md §5.15 (file and kind): add a row',
    ).toEqual([]);
    expect(
      [...inTable].filter((entry) => !inSources.has(entry)),
      'Rows of the table that no source makes any more (file and kind): take the row out',
    ).toEqual([]);
  });

  it('puts every row in the table once', () => {
    const seen = new Set<string>();
    for (const row of table()) {
      const key = `${row.where} ${row.words} ${row.kind}`;
      expect(seen.has(key), `${key} is listed twice`).toBe(false);
      seen.add(key);
    }
  });
});
