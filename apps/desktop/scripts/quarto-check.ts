// Runs Quarto on a `.qmd` that holds tracked changes, and checks what the research note
// (docs/research/quarto.md) only guessed: that a marked-up file renders the newest text in every
// format, that a chunk that was changed never runs its old code, and that an included file's pending
// changes don't reach the output. It needs Quarto on the PATH (and, for the engines, R with knitr or
// Python with Jupyter: an engine that isn't there is skipped, and said so).
//
//   node scripts/quarto-check.ts                    html, docx and typst, every engine there is
//   node scripts/quarto-check.ts --to html,docx     some formats
//   node scripts/quarto-check.ts --keep             leave the files it made (the folder is printed)
//   node scripts/quarto-check.ts --markdown         the results as a table for the note
//
// Run it in apps/desktop, with Node 24 or later, which runs TypeScript as it is. Its exit code is 1
// when a check failed, 0 when all that ran passed (skips are not failures), 2 when Quarto is missing.
// What it ran and how to read it: docs/research/quarto-check.md.

import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  acceptAll,
  addComment,
  applyChanges,
  newestView,
  rejectAll,
  trackedEdits,
  untrackedEdit,
  useGridTables,
} from '@redlines/format';
import type { EditContext, TextChange } from '@redlines/format';
import { gridFitting } from '@redlines/format/grid-fit';

// Edits in a grid table are fitted to it, as the command line and the app fit them: the library
// leaves the fitting to its host (#2237).
useGridTables(gridFitting);

type Engine = 'markdown' | 'knitr' | 'jupyter';
type Format = 'html' | 'docx' | 'typst';

interface Result {
  probe: string;
  format: Format;
  engine: Engine;
  status: 'pass' | 'fail' | 'skip';
  detail: string;
}

const CTX: EditContext = {
  author: { handle: 'ada', name: 'Ada Lovelace' },
  time: '2026-11-17T10:00Z',
  dialect: 'pandoc',
};

/** The probe file: front matter, a heading with a label, a callout, a cross-reference, a chunk. */
export function probe(engine: Engine): string {
  const chunk =
    engine === 'knitr'
      ? '```{r}\n#| label: fig-plot\nprint("old code")\n```'
      : engine === 'jupyter'
        ? '```{python}\n#| label: fig-plot\nprint("old code")\n```'
        : '```text\nold code\n```';
  return [
    '---',
    'title: "Probe"',
    // Typst refuses a reference to a heading that has no number (Quarto 1.11.9).
    'number-sections: true',
    ...(engine === 'jupyter' ? ['jupyter: python3'] : []),
    '---',
    '',
    '# Intro {#sec-intro}',
    '',
    '::: {.callout-note title="Note"}',
    'Be careful with the old plot.',
    ':::',
    '',
    'See @sec-intro and the figure below.',
    '',
    chunk,
    '',
    'A closing paragraph with a [span]{.mark} and a shortcode {{< meta title >}}.',
    '',
  ].join('\n');
}

/** An edit by words: `find` (in the newest text) becomes `to`, as a tracked change. */
function edit(text: string, find: string, to: string, at = 0, length = find.length): string {
  const view = newestView(text);
  const start = view.text.indexOf(find);
  if (start < 0) throw new Error(`The probe has no "${find}"`);
  // The offsets of the newest view are what a person sees; the file's are the format's.
  const from = view.map.toSource(start + at, -1);
  const end = view.map.toSource(start + at + length, -1);
  const change: TextChange = { from, to: length === 0 ? from : end, insert: to };
  return applyChanges(text, trackedEdits(text, [change], CTX).changes);
}

/** The probe with changes pending at the places the research note found hazardous. */
export function withMarks(engine: Engine): string {
  let text = probe(engine);
  text = edit(text, 'careful', 'very ', 0, 0);
  text = edit(text, 'old plot', 'new plot');
  text = edit(text, '@sec-intro', 'X', 5, 0); // inside a reference: widened to the token
  text = edit(text, 'title="Note"', 'title="Tip"'); // a fence line: widened to the div
  text = edit(text, 'old code', 'new code'); // a chunk: replaced whole
  text = edit(text, 'closing', 'last');
  const view = newestView(text);
  const at = view.text.indexOf('Intro');
  const range = { from: view.map.toSource(at, -1), to: view.map.toSource(at + 5, -1) };
  const { changes } = addComment(text, range, 'Is this the right title?', CTX);
  return applyChanges(text, changes);
}

const FRUIT = [
  '+---------+---------+',
  '| Fruit   | Notes   |',
  '+=========+=========+',
  '| Apples  | - red   |',
  '|         | - green |',
  '+---------+---------+',
  '| Pears   | soft    |',
  '+---------+---------+',
].join('\n');
const SPANS = [
  '+---------------------+----------+',
  '| Property            | Earth    |',
  '+=============+=======+==========+',
  '|             | min   | -89.2 °C |',
  '| Temperature +-------+----------+',
  '| 1961-1990   | mean  | 14 °C    |',
  '|             +-------+----------+',
  '|             | max   | 56.7 °C  |',
  '+-------------+-------+----------+',
].join('\n');
/** A small table in a list item or a quote (#1999), its lines after the container's prefix. */
const NESTED = (prefix: string, kind: string, taste: string) =>
  [
    '+---------+---------+',
    `| Kind    | Taste   |`,
    '+=========+=========+',
    `| ${kind.padEnd(7)} | ${taste.padEnd(7)} |`,
    '+---------+---------+',
  ]
    .map((line) => prefix + line)
    .join('\n');

/**
 * The grid table probe (format §9.7, #1901): pandoc reads a grid table by its lines, so an edit in
 * one must leave lines it still reads as a table. `plain` is two grid tables as written; `edited`
 * has edits made with Track Changes off (typed past the padding, Return in a cell, a deletion
 * across a rule, a letter in a cell over two columns); `marked` has tracked ones, and `accepted`
 * is `marked` with them accepted. Four more tables are in a list item and in a quote, edited and
 * commented on too (#1999): two with more of their container under them, and two that end it, with
 * text after it. `long` and `marker` are what an edit used to write, a line one
 * character longer and a marker in a cell: the check's guards, which must not read as the tables.
 */
export function gridProbe(): Record<
  'plain' | 'long' | 'marker' | 'edited' | 'marked' | 'accepted',
  string
> {
  const plain = [
    '---',
    'title: "Grid probe"',
    '---',
    '',
    'Before the tables.',
    '',
    FRUIT,
    '',
    'Between the tables.',
    '',
    SPANS,
    '',
    '- An item with a table:',
    '',
    NESTED('  ', 'Plums', 'sweet'),
    '',
    '- An item after it.',
    '',
    '> A quote with a table:',
    '>',
    NESTED('> ', 'Figs', 'dry'),
    '>',
    '> The end of the quote.',
    '',
    // Two more that end their container, with text after it, which pandoc's lazy lines would take
    // into the item or the quote if a mark's closer stood at the first column right under it.
    '- A last item with a table:',
    '',
    NESTED('  ', 'Quinces', 'tangy'),
    '',
    'Text after the list.',
    '',
    '> A quote that ends with a table:',
    '>',
    NESTED('> ', 'Limes', 'zesty'),
    '',
    'Text after the quote.',
    '',
    'After the tables.',
    '',
  ].join('\n');
  const off = (text: string, find: string, to: string, at = find.length, length = 0): string => {
    const from = text.indexOf(find);
    if (from < 0) throw new Error(`The grid probe has no "${find}"`);
    const change = { from: from + at, to: from + at + length, insert: to };
    return applyChanges(text, untrackedEdit(text, change, { ...CTX }));
  };
  let edited = off(plain, 'Apples', ' and plums');
  edited = off(edited, 'Pears', '\n', 2);
  edited = off(edited, 'min', '', 0, edited.indexOf('mean') + 2 - edited.indexOf('min'));
  edited = off(edited, 'Property', 'x');
  // Emoji, which pandoc counts as two columns each.
  edited = off(edited, 'soft', '🚀');
  edited = off(edited, '- red', ' ✅');
  edited = off(edited, 'Plums', ' and quinces');
  edited = off(edited, 'Figs', 'x');
  edited = off(edited, 'Quinces', 'x');
  edited = off(edited, 'Limes', 'x');
  let marked = edit(plain, 'Apples', ' and plums', 6, 0);
  marked = edit(marked, 'Pears', '\n', 2, 0);
  marked = edit(marked, 'Earth', 'Mars');
  marked = edit(marked, 'soft', '🚀', 4, 0);
  marked = edit(marked, 'Plums', ' and quinces', 5, 0);
  marked = edit(marked, 'Figs', 'x', 4, 0);
  marked = edit(marked, 'Quinces', 'x', 7, 0);
  marked = edit(marked, 'Limes', 'x', 5, 0);
  // A comment on a word of a cell, which is anchored on the whole table.
  const view = newestView(marked);
  const word = view.text.indexOf('green');
  const range = { from: view.map.toSource(word, 1), to: view.map.toSource(word + 5, -1) };
  const comment = addComment(marked, range, 'Which green?', CTX);
  marked = applyChanges(marked, comment.changes);
  // And on a word of each table in a container.
  for (const [find, note] of [
    ['sweet', 'How sweet?'],
    ['dry', 'How dry?'],
    ['tangy', 'How tangy?'],
    ['zesty', 'How zesty?'],
  ] as const) {
    const now = newestView(marked);
    const at = now.text.indexOf(find);
    const span = { from: now.map.toSource(at, 1), to: now.map.toSource(at + find.length, -1) };
    marked = applyChanges(marked, addComment(marked, span, note, CTX).changes);
  }
  return {
    plain,
    long: plain.replace('| Apples  |', '| Applesx  |'),
    marker: plain.replace('| Apples  |', '| Apples<!--ins kmr5-->x<!--/kmr5-->  |'),
    edited,
    marked,
    accepted: applyChanges(marked, acceptAll(marked)),
  };
}

/** The words of the probe's cells: as written, after the untracked edits, after the tracked ones. */
export const GRID_WORDS = {
  plain: [
    ...['Fruit', 'Notes', 'Apples', 'red', 'green', 'Pears', 'soft'],
    ...['Property', 'Earth', 'min', '89.2', 'Temperature', '1961', 'mean', '14', 'max', '56.7'],
    ...['Kind', 'Taste', 'Plums', 'sweet', 'Figs', 'dry', 'Quinces', 'tangy', 'Limes', 'zesty'],
  ],
  edited: [
    ...['Fruit', 'Notes', 'Apples and plums', 'red ✅', 'green', 'Pe', 'ars', 'soft🚀'],
    ...['Propertyx', 'Earth', '14', 'max', '56.7'],
    ...['Kind', 'Taste', 'Plums and quinces', 'sweet', 'Figsx', 'dry'],
    ...['Quincesx', 'tangy', 'Limesx', 'zesty'],
  ],
  marked: [
    ...['Fruit', 'Notes', 'Apples and plums', 'red', 'green', 'Pe', 'ars', 'soft🚀'],
    ...['Property', 'Mars', 'min', '89.2', 'Temperature', '1961', 'mean', '14', 'max', '56.7'],
    ...['Kind', 'Taste', 'Plums and quinces', 'sweet', 'Figsx', 'dry'],
    ...['Quincesx', 'tangy', 'Limesx', 'zesty'],
  ],
};

/**
 * What is wrong with a render of the grid probe, or null where its tables came out as tables: every
 * word of the cells is there, between the paragraphs around the tables, and no bar or rule shows.
 * pandoc gives a grid it can't follow as text with its bars, or leaves rows out: both are seen.
 */
export function gridProblem(text: string, words: readonly string[]): string | null {
  const from = text.indexOf('Before the tables.');
  const to = text.lastIndexOf('After the tables.');
  if (from < 0 || to < from) return 'the paragraphs around the tables are not in the output';
  // Some writers put a backslash in front of a character; pandoc writes three hyphens as a dash.
  const part = text.slice(from, to).replace(/\\/g, '');
  const said = `: "${part.slice(0, 240)}"`;
  const missing = words.find((word) => !part.includes(word));
  if (missing !== undefined) return `"${missing}" is missing${said}`;
  if (/\+[-—–=:]{3,}|[-—–=:]{3,}\+/.test(part)) return `a rule shows${said}`;
  if (part.includes('|')) return `a bar shows${said}`;
  return null;
}

/** The text of a rendered file, as one line, to compare two renders of the same words. */
function textOf(format: Format, folder: string): string {
  const files = readdirSync(folder);
  const pick = (extension: string) => {
    const found = files.find((name) => name.endsWith(extension));
    if (!found) throw new Error(`No ${extension} file in ${folder}`);
    return join(folder, found);
  };
  let text: string;
  if (format === 'html') {
    text = readFileSync(pick('.html'), 'utf8')
      .replace(/<(script|style|head)\b[\s\S]*?<\/\1>/g, ' ')
      // Comments first: a marker's payload holds `>` (a quote's), which would end a tag there.
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<[^>]*>/g, ' ');
  } else if (format === 'docx') {
    const run = spawnSync('unzip', ['-p', pick('.docx'), 'word/document.xml'], {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
    if (run.status !== 0) throw new Error(`unzip failed: ${run.stderr}`);
    text = run.stdout.replace(/<w:p[ >]/g, '\n$&').replace(/<[^>]*>/g, '');
  } else {
    text = readFileSync(pick('.typ'), 'utf8');
  }
  return text
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function quarto(args: string[], cwd: string) {
  return spawnSync('quarto', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
}

function available(engine: Engine): string | null {
  if (engine === 'markdown') return null;
  if (engine === 'knitr') {
    const run = spawnSync('Rscript', ['-e', 'library(knitr)'], { encoding: 'utf8' });
    return run.status === 0 ? null : 'R with knitr is not installed';
  }
  const run = spawnSync('python3', ['-c', 'import jupyter_core, nbformat, yaml, ipykernel'], {
    encoding: 'utf8',
  });
  return run.status === 0 ? null : 'Python with Jupyter is not installed';
}

/** Renders `name` to `format` in a folder of its own, and returns the folder. */
function render(dir: string, name: string, format: Format, label: string): string {
  // Quarto reads the output folder as relative to the input.
  const folder = `out-${label}-${format}`;
  const out = join(dir, folder);
  mkdirSync(out, { recursive: true });
  const to = format;
  const run = quarto(
    [
      'render',
      name,
      '--to',
      to,
      '--output-dir',
      folder,
      ...(format === 'typst' ? ['-M', 'keep-typ:true'] : []),
      ...(format === 'html' ? ['-M', 'embed-resources:true'] : []),
    ],
    dir,
  );
  if (run.status !== 0) {
    const tail = (text: string | null | undefined) =>
      (text ?? '').trim().split('\n').slice(-8).join(' / ').replace(/\|/g, '/').slice(-600);
    throw new Error(
      `quarto render ${name} to ${format} failed: exit ${run.status ?? run.signal ?? run.error?.message}; stderr: ${tail(run.stderr)}; stdout: ${tail(run.stdout)}`,
    );
  }
  // `keep-typ` can leave the .typ next to the input instead of in the output folder (CI's first run
  // with Quarto 1.11.9 saw it for the include probe): bring it in, so every render reads its own folder.
  const typ = join(dir, name.replace(/\.qmd$/, '.typ'));
  if (
    format === 'typst' &&
    !readdirSync(out).some((file) => file.endsWith('.typ')) &&
    existsSync(typ)
  )
    renameSync(typ, join(out, name.replace(/\.qmd$/, '.typ')));
  return out;
}

/** What each render must give: the marked-up file reads as the file with its changes accepted. */
function checkRender(dir: string, engine: Engine, format: Format): Result[] {
  const results: Result[] = [];
  const marked = withMarks(engine);
  const accepted = applyChanges(marked, acceptAll(marked));
  const rejected = applyChanges(marked, rejectAll(marked));
  writeFileSync(join(dir, `marked-${engine}.qmd`), marked);
  writeFileSync(join(dir, `accepted-${engine}.qmd`), accepted);
  writeFileSync(join(dir, `rejected-${engine}.qmd`), rejected);
  const base = (probeName: string, status: Result['status'], detail: string): void => {
    results.push({ probe: probeName, format, engine, status, detail });
  };
  try {
    const a = textOf(format, render(dir, `marked-${engine}.qmd`, format, `m-${engine}`));
    const b = textOf(format, render(dir, `accepted-${engine}.qmd`, format, `a-${engine}`));
    const c = textOf(format, render(dir, `rejected-${engine}.qmd`, format, `r-${engine}`));
    base(
      'pending renders as accepted',
      a === b ? 'pass' : 'fail',
      a === b ? 'same text' : `differs: ${firstDifference(a, b)}`,
    );
    base(
      'accepted differs from rejected',
      b !== c ? 'pass' : 'fail',
      b !== c
        ? 'the probe has changes that show'
        : 'the two renders are alike: the probe lost its changes',
    );
    base(
      'no marker or payload shows',
      /redlines/i.test(a) ? 'fail' : 'pass',
      'no ledger or marker text in the output',
    );
    if (engine !== 'markdown') {
      const old = /old code/.test(a);
      base(
        'a changed chunk never runs its old code',
        old ? 'fail' : 'pass',
        old ? 'the output holds "old code"' : 'only the new code ran',
      );
    }
  } catch (error) {
    base('render', 'fail', error instanceof Error ? error.message.split('\n')[0]! : String(error));
  }
  return results;
}

/** An include whose included file has changes pending: the output reads that file accepted. */
function checkInclude(dir: string, format: Format): Result[] {
  const markedPart = edit(probePart(), 'part', 'chapter');
  const front = ['---', 'title: "Include probe"', '---', '', '{{< include _part.qmd >}}', ''].join(
    '\n',
  );
  writeFileSync(join(dir, '_part.qmd'), markedPart);
  writeFileSync(join(dir, 'host.qmd'), front);
  const acceptedPart = applyChanges(markedPart, acceptAll(markedPart));
  const result = (status: Result['status'], detail: string): Result[] => [
    { probe: 'an include with pending changes', format, engine: 'markdown', status, detail },
  ];
  try {
    const marked = textOf(format, render(dir, 'host.qmd', format, 'inc-m'));
    writeFileSync(join(dir, '_part.qmd'), acceptedPart);
    const accepted = textOf(format, render(dir, 'host.qmd', format, 'inc-a'));
    return result(
      marked === accepted ? 'pass' : 'fail',
      marked === accepted ? 'same text' : `differs: ${firstDifference(marked, accepted)}`,
    );
  } catch (error) {
    return result('fail', error instanceof Error ? error.message.split('\n')[0]! : String(error));
  }
}

/** An edited grid table is still a table to pandoc, with Track Changes off and on. */
function checkGrid(dir: string, format: Format): Result[] {
  const files = gridProbe();
  const results: Result[] = [];
  const say = (probeName: string, status: Result['status'], detail: string): void => {
    results.push({ probe: probeName, format, engine: 'markdown', status, detail });
  };
  try {
    const text = {} as Record<keyof typeof files, string>;
    for (const name of Object.keys(files) as (keyof typeof files)[]) {
      writeFileSync(join(dir, `grid-${name}.qmd`), files[name]);
      text[name] = textOf(format, render(dir, `grid-${name}.qmd`, format, `g-${name}`));
    }
    const plain = gridProblem(text.plain, GRID_WORDS.plain);
    say(
      'grid tables as written are tables',
      plain ? 'fail' : 'pass',
      plain ?? 'every word, no bar',
    );
    // The guards: what an edit wrote before. Where pandoc reads one whole, the check learned
    // nothing from it, which is no failure of the edits.
    for (const [name, what] of [
      ['long', 'a line one character too long'],
      ['marker', 'a marker in a cell'],
    ] as const) {
      const broken = gridProblem(text[name], GRID_WORDS.plain);
      say(
        `a grid table with ${what} is no table (the guard)`,
        broken ? 'pass' : 'skip',
        broken ?? 'pandoc reads it whole here',
      );
    }
    const edited = gridProblem(text.edited, GRID_WORDS.edited);
    say(
      'a grid table edited with Track Changes off is a table',
      edited ? 'fail' : 'pass',
      edited ?? 'every word, no bar',
    );
    const marked = gridProblem(text.marked, GRID_WORDS.marked);
    const same = text.marked === text.accepted;
    say(
      'a tracked edit in a grid table renders as accepted, as a table',
      same && !marked ? 'pass' : 'fail',
      !same
        ? `differs: ${firstDifference(text.marked, text.accepted)}`
        : (marked ?? 'same text, every word, no bar'),
    );
  } catch (error) {
    say(
      'a grid table',
      'fail',
      error instanceof Error ? error.message.split('\n')[0]! : String(error),
    );
  }
  return results;
}

/** Callouts commented at the start of their bodies, where the markers take lines of their own or
 * stand in a heading (#1704, format §9.4): in a list item, and under a heading, which Quarto takes
 * for the callout's title. */
export function calloutProbe(): string {
  return [
    '---',
    'title: "Callout probe"',
    '---',
    '',
    '- An item',
    '',
    '  ::: {.callout-note}',
    '  The start of the body in an item.',
    '  :::',
    '',
    '::: {.callout-tip}',
    '## A title',
    '',
    'The body under the title.',
    ':::',
    '',
    '- Another item',
    '',
    '  ::: {.callout-warning}',
    '  ## An item title',
    '',
    '  The body under the item title.',
    '  :::',
    '',
    '> ::: {.callout-important}',
    '> The first line in a quote,',
    '> and its second line.',
    '> :::',
    '',
    '- A third item',
    '',
    '  ::: {.callout-caution}',
    '  The first line in an item,',
    '  and its second line.',
    '  :::',
    '',
  ].join('\n');
}

/** The callout probe with a comment from the first column of each body's first line, and, in a
 * quote and in an item, on the whole first line of a body of two as a triple-click selects it: from
 * the line's start to the start of the next (the review of #1973). */
export function calloutsCommented(): string {
  let text = calloutProbe();
  for (const words of ['The start', 'A title', 'An item title']) {
    const view = newestView(text);
    const at = view.text.indexOf(words);
    const line = view.text.lastIndexOf('\n', at) + 1;
    const range = {
      from: view.map.toSource(line, 1),
      to: view.map.toSource(at + words.length, -1),
    };
    text = applyChanges(text, addComment(text, range, 'A note.', CTX).changes);
  }
  for (const words of ['The first line in a quote', 'The first line in an item']) {
    const at = text.indexOf(words);
    const range = { from: text.lastIndexOf('\n', at) + 1, to: text.indexOf('\n', at) + 1 };
    text = applyChanges(text, addComment(text, range, 'A note.', CTX).changes);
  }
  return text;
}

/** The rendered HTML's body with its comments taken out, as one line: the callouts' kinds, titles
 * and bodies, to compare a commented file with the same file uncommented. */
function htmlOf(folder: string): string {
  const name = readdirSync(folder).find((file) => file.endsWith('.html'));
  if (!name) throw new Error(`No .html file in ${folder}`);
  const html = readFileSync(join(folder, name), 'utf8');
  return (/<body[^>]*>([\s\S]*)<\/body>/.exec(html)?.[1] ?? html)
    .replace(/<script\b[\s\S]*?<\/script>/g, ' ')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Comments at the start of a callout's body: the output is the uncommented file's, titles and all. */
function checkCallouts(dir: string, format: Format): Result[] {
  writeFileSync(join(dir, 'callouts-plain.qmd'), calloutProbe());
  writeFileSync(join(dir, 'callouts-marked.qmd'), calloutsCommented());
  const result = (status: Result['status'], detail: string): Result[] => [
    { probe: 'comments at the start of callouts', format, engine: 'markdown', status, detail },
  ];
  try {
    const plain = render(dir, 'callouts-plain.qmd', format, 'co-p');
    const marked = render(dir, 'callouts-marked.qmd', format, 'co-m');
    const [a, b] =
      format === 'html'
        ? [htmlOf(marked), htmlOf(plain)]
        : [textOf(format, marked), textOf(format, plain)];
    if (a !== b) return result('fail', `differs: ${firstDifference(a, b)}`);
    if (
      format === 'html' &&
      !/callout-title[^]*A title[^]*callout-title[^]*An item title[^]*callout-important[^]*first line in a quote[^]*callout-caution[^]*first line in an item/.test(
        a,
      )
    ) {
      return result('fail', 'a heading at the start of a body is not its callout’s title');
    }
    return result('pass', 'same output, the headings as titles');
  } catch (error) {
    return result('fail', error instanceof Error ? error.message.split('\n')[0]! : String(error));
  }
}

/** Callouts for the first word typed at a body's start (#2268, #2286): empty, in front of the
 * body's text, in a quote and in an item, and a heading typed as the first words, which Quarto takes
 * for the title. */
export function firstWordProbe(): string {
  return [
    '---',
    'title: "First words"',
    '---',
    '',
    '::: {.callout-note}',
    '',
    ':::',
    '',
    '::: {.callout-tip}',
    'The body.',
    ':::',
    '',
    '> ::: {.callout-important}',
    '> The body in a quote.',
    '> :::',
    '',
    '- An item',
    '',
    '  ::: {.callout-caution}',
    '  The body in an item.',
    '  :::',
    '',
    '::: {.callout-warning}',
    'The body under a title.',
    ':::',
    '',
  ].join('\n');
}

/** The first-word probe with the words typed, tracked, at each body's start: `Hi` in the empty
 * callout, `New ` in front of each body's text, and a heading pasted in front of the warning's
 * body, which is written as before #2268 (#2286). */
export function firstWordsTyped(): string {
  let text = firstWordProbe();
  const at = (needle: string, after = 0) => text.indexOf(needle, after);
  const type = (from: number, insert: string) => {
    text = applyChanges(text, trackedEdits(text, [{ from, to: from, insert }], CTX).changes);
  };
  type(at('\n\n:::', at('{.callout-note}')) + 1, 'Hi');
  for (const words of ['The body.', 'The body in a quote.', 'The body in an item.']) {
    type(at(words), 'New ');
  }
  type(at('The body under a title.'), '## Title\n\n');
  return text;
}

/** Text typed at a callout body's start, tracked: the output is the newest view's (#2268). */
function checkFirstWords(dir: string, format: Format): Result[] {
  const typed = firstWordsTyped();
  writeFileSync(join(dir, 'first-plain.qmd'), newestView(typed).text);
  writeFileSync(join(dir, 'first-marked.qmd'), typed);
  const result = (status: Result['status'], detail: string): Result[] => [
    { probe: 'first words typed into callouts', format, engine: 'markdown', status, detail },
  ];
  try {
    const plain = render(dir, 'first-plain.qmd', format, 'fw-p');
    const marked = render(dir, 'first-marked.qmd', format, 'fw-m');
    const [a, b] =
      format === 'html'
        ? [htmlOf(marked), htmlOf(plain)]
        : [textOf(format, marked), textOf(format, plain)];
    if (a !== b) return result('fail', `differs: ${firstDifference(a, b)}`);
    if (format === 'html' && !/callout-title[^]*Title[^]*The body under a title/.test(a)) {
      return result('fail', 'the heading typed first is not its callout’s title');
    }
    return result('pass', 'same output as the newest view, the heading as the title');
  } catch (error) {
    return result('fail', error instanceof Error ? error.message.split('\n')[0]! : String(error));
  }
}

function probePart(): string {
  return '# Part\n\nThis is the part that is included.\n';
}

function firstDifference(a: string, b: string): string {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return `at ${i}: "${a.slice(Math.max(0, i - 20), i + 30)}" vs "${b.slice(Math.max(0, i - 20), i + 30)}"`;
}

function run(argv: string[]): number {
  const formats = (
    argv.includes('--to') ? (argv[argv.indexOf('--to') + 1] ?? '') : 'html,docx,typst'
  )
    .split(',')
    .filter((f): f is Format => f === 'html' || f === 'docx' || f === 'typst');
  const version = spawnSync('quarto', ['--version'], { encoding: 'utf8' });
  if (version.status !== 0) {
    process.stderr.write(
      'Quarto is not on the PATH. Install it from https://quarto.org/docs/get-started/ and run again.\n',
    );
    return 2;
  }
  const dir = mkdtempSync(join(tmpdir(), 'quarto-check-'));
  const results: Result[] = [];
  for (const engine of ['markdown', 'knitr', 'jupyter'] as const) {
    const missing = available(engine);
    for (const format of formats) {
      if (missing) {
        results.push({ probe: 'every probe', format, engine, status: 'skip', detail: missing });
        continue;
      }
      results.push(...checkRender(dir, engine, format));
    }
  }
  for (const format of formats) results.push(...checkInclude(dir, format));
  for (const format of formats) results.push(...checkGrid(dir, format));
  for (const format of formats) results.push(...checkCallouts(dir, format));
  for (const format of formats) results.push(...checkFirstWords(dir, format));
  if (argv.includes('--markdown')) {
    process.stdout.write(
      `Quarto ${version.stdout.trim()}\n\n| Probe | Format | Engine | Result |\n| --- | --- | --- | --- |\n`,
    );
    for (const r of results) {
      process.stdout.write(
        `| ${r.probe} | ${r.format} | ${r.engine} | ${r.status}: ${r.detail} |\n`,
      );
    }
  } else {
    process.stdout.write(`Quarto ${version.stdout.trim()}\n`);
    for (const r of results) {
      process.stdout.write(
        `${r.status.toUpperCase().padEnd(4)}  ${r.format.padEnd(5)} ${r.engine.padEnd(8)} ${r.probe}: ${r.detail}\n`,
      );
    }
  }
  if (argv.includes('--keep')) process.stdout.write(`\nFiles: ${dir}\n`);
  return results.some((r) => r.status === 'fail') ? 1 : 0;
}

if (import.meta.main) process.exitCode = run(process.argv.slice(2));
