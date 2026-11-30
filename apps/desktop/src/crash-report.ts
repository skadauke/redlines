// The report a failure offers (#692): what happened, in words and numbers, for the person to review
// and send as a GitHub issue. It holds the build, the system, the trace and the shape of the
// document (sizes and counts), and never a word of the document itself, but for the lines around
// the refusals the person chose to include (#1562): as many of the newest as fit the link.

import type { KeptRefusal } from './kept-refusals.ts';

/** What a document's size and make-up are, never what it says (src-tauri/src/crash.rs `Shape`). */
export interface Shape {
  bytes: number;
  lines: number;
  longestLine: number;
  marks: number;
  comments: number;
  images: number;
  tables: number;
}

type ProblemKind = 'page-error' | 'web-process' | 'panic' | 'app-crash' | 'hang';

/** One failure, as the app logged it (src-tauri/src/crash.rs `Problem`). */
export interface Problem {
  id: string;
  kind: ProblemKind;
  at: string;
  window: string | null;
  message: string;
  trace: string;
  shape: Shape | null;
  doing: string | null;
  memoryKb: number | null;
  macos: string;
  build: string;
}

/** Where reports go. */
export const ISSUES_URL = 'https://github.com/skadauke/redlines/issues/new';

/** The most a link to a new issue may be, which GitHub and the browsers take. */
const MAX_URL = 7000;

const MARKS = /<!--(?:ins|del|sub|fmt|hl|split) /g;
const COMMENTS = /<!--cmt /g;
const IMAGES = /!\[[^\]\n]*\]\(/g;
// A table's delimiter row: dashes and colons between pipes, and nothing else.
const TABLE_ROWS = /^[ \t]*(?:\|[ \t]*)?:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*(?:\|[ \t]*)?$/gm;

const count = (text: string, pattern: RegExp) => text.match(pattern)?.length ?? 0;

/**
 * How far from the selection, in characters, a refusal's lines may go in a report, the most first:
 * each is tried before the refusal is cut shorter, and the last is none, the words alone.
 */
const REACHES = [800, 400, 150];
/** A cut that is this near the end of a line goes on to it, so that a line is not left in two. */
const SNAP = 80;

/** The size and make-up of `text`: numbers only. */
export function documentShape(text: string): Shape {
  let lines = 1;
  let longest = 0;
  let from = 0;
  for (;;) {
    const at = text.indexOf('\n', from);
    const end = at === -1 ? text.length : at;
    if (end - from > longest) longest = end - from;
    if (at === -1) break;
    lines++;
    from = at + 1;
  }
  const tables = (text.match(TABLE_ROWS) ?? []).filter((row) => row.includes('|')).length;
  return {
    bytes: new TextEncoder().encode(text).length,
    lines,
    longestLine: longest,
    marks: count(text, MARKS),
    comments: count(text, COMMENTS),
    images: count(text, IMAGES),
    tables,
  };
}

/** What a notification says of a failure. */
export function problemText(problem: Problem): string {
  switch (problem.kind) {
    case 'web-process':
      return 'Redlines had a problem and reloaded this window.';
    case 'hang':
      return 'Redlines stopped responding for a while, and is back.';
    case 'panic':
    case 'app-crash':
      return 'Redlines had a problem the last time it ran.';
    case 'page-error':
      return 'Redlines had a problem. Your document is still open.';
  }
}

const KINDS: Record<ProblemKind, string> = {
  'page-error': 'An error in the page',
  'web-process': 'The page’s process ended',
  panic: 'A panic in the app',
  'app-crash': 'The app crashed',
  hang: 'The page stopped responding',
};

/** The line about the shape of the document. */
function shapeLine(shape: Shape): string {
  const n = (value: number) => value.toLocaleString('en-US');
  return (
    `${n(shape.bytes)} bytes, ${n(shape.lines)} lines, longest line ${n(shape.longestLine)}, ` +
    `${n(shape.marks)} changes, ${n(shape.comments)} comments, ${n(shape.images)} images, ` +
    `${n(shape.tables)} tables`
  );
}

export interface Environment {
  build: string;
  macos: string;
}

interface Report {
  title: string;
  body: string;
  /** A new issue, filled in, for the person to review and submit. */
  url: string;
  /** How many of the refusals given it holds: as many as fit the link, newest first. */
  refusals: number;
}

/** A refusal in a report, and how many characters around its selection are in it (0: the words). */
interface Included {
  refusal: KeptRefusal;
  reach: number;
}

const VIEWS: Record<string, string> = { raw: 'Plain', clean: 'Clean', redlines: 'Redlines' };

/** The lines around the selection, cut `reach` characters from it, with `…` where the text goes on. */
function excerpt(around: NonNullable<KeptRefusal['around']>, reach: number): string {
  const { text } = around;
  const low = Math.min(around.anchor, around.head);
  const high = Math.max(around.anchor, around.head);
  const from = Math.max(0, low - reach);
  const to = Math.min(text.length, high + reach);
  const lineStart = from === 0 ? 0 : text.lastIndexOf('\n', from - 1) + 1;
  const lineEnd = text.indexOf('\n', to) === -1 ? text.length : text.indexOf('\n', to);
  const start = from - lineStart > SNAP ? from : lineStart;
  const end = lineEnd - to > SNAP ? to : lineEnd;
  const body = text.slice(start, end).replace(/^\n+|\n+$/g, '');
  return `${start > 0 ? '…\n' : ''}${body}${end < text.length ? '\n…' : ''}`;
}

/** What a refusal says, and when and where: `2026-11-30 03:02:26 UTC, Track Changes on, Plain view: …`. */
function refusalLine({ refusal }: Included): string {
  const where = [
    refusal.at ? `${refusal.at.slice(0, 10)} ${refusal.at.slice(11, 19)} UTC` : null,
    refusal.tracking === null ? null : `Track Changes ${refusal.tracking ? 'on' : 'off'}`,
    refusal.view ? `${VIEWS[refusal.view] ?? refusal.view} view` : null,
  ]
    .filter((part) => part !== null)
    .join(', ');
  const said =
    refusal.kind === 'question'
      ? `asked “${refusal.message}”${refusal.answer ? ` and answered ${refusal.answer}` : ''}.`
      : refusal.message;
  return where ? `${where}: ${said}` : said;
}

/**
 * The fence of a block of `text`: backticks, more than any run in it and at least three, so that
 * a fence of the document's own in the lines around a refusal doesn't close the report's.
 */
const fenceFor = (text: string): string =>
  '`'.repeat(Math.max(3, Math.max(0, ...(text.match(/`+/g) ?? []).map((run) => run.length)) + 1));

/** The part of a report that holds the refusals the person chose to include. */
function refusalLines(included: readonly Included[]): string[] {
  const lines = ['', '**Recent refusals** (newest first)'];
  for (const each of included) {
    lines.push('', refusalLine(each));
    if (each.reach > 0 && each.refusal.around) {
      const lined = excerpt(each.refusal.around, each.reach);
      const fence = fenceFor(lined);
      lines.push('', fence, lined, fence);
    }
  }
  return lines;
}

/** The last line of a report: it says whether any of the document's text was left in. */
function closing(included: readonly Included[]): string {
  const left = !included.length
    ? 'Redlines left the document’s text out of this.'
    : included.some((each) => each.reach > 0)
      ? 'Redlines left the document’s text out of this, except for the lines around the refusals above, which you chose to include.'
      : 'Redlines left the document’s text out of this. The refusals above, which you chose to include, hold only what Redlines said.';
  return `_${left} Please read it over before you send it. The full log is in Help › Reveal Log._`;
}

function bodyOf(
  problem: Problem | null,
  environment: Environment,
  shape: Shape | null,
  trace: string,
  message: string,
  included: readonly Included[],
): string {
  const lines = ['**What were you doing?**', '', '(Please say, in a line or two.)', ''];
  lines.push('**Details**', '');
  if (problem) {
    lines.push(`- What happened: ${KINDS[problem.kind]} (${problem.at})`);
    lines.push(`- Build: ${problem.build}`, `- System: ${problem.macos}`);
    if (problem.memoryKb !== null) {
      lines.push(`- Memory in use: ${Math.round(problem.memoryKb / 1024)} MB`);
    }
    if (problem.doing) lines.push(`- Last doing: ${problem.doing}`);
  } else {
    lines.push(`- Build: ${environment.build}`, `- System: ${environment.macos}`);
  }
  if (shape) lines.push(`- Document (shape only, no text): ${shapeLine(shape)}`);
  if (problem) {
    lines.push('', '**Message**', '', '```', message, '```');
    if (trace) lines.push('', '**Trace**', '', '```', trace, '```');
  }
  if (included.length) lines.push(...refusalLines(included));
  lines.push('', closing(included));
  return lines.join('\n');
}

/**
 * The report for `problem`, or for none (Help › Report a Problem…). `shape` is the open document's,
 * when the failure didn't carry one. The trace is cut until the link is short enough to open.
 * `refusals` are the ones the person chose to include, newest first: they go in after that, as many
 * as fit the link, each with as many lines around it as fit, and the report's last line says so.
 */
export function reportFor(
  problem: Problem | null,
  environment: Environment,
  shape: Shape | null,
  refusals: readonly KeptRefusal[] = [],
): Report {
  const title = problem ? `Problem: ${KINDS[problem.kind]}` : 'Problem: ';
  const shown = problem?.shape ?? shape;
  let trace = problem?.trace ?? '';
  let message = problem?.message ?? '';
  const included: Included[] = [];
  const make = () => {
    const body = bodyOf(problem, environment, shown, trace, message, included);
    const url = `${ISSUES_URL}?title=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`;
    return { title, body, url, refusals: included.length };
  };
  let report = make();
  while (report.url.length > MAX_URL && trace.length > 0) {
    // The top of a trace says the most.
    trace = trace.slice(0, Math.floor(trace.length * 0.7)).replace(/\n[^\n]*$/, '') + '\n…';
    if (trace.length < 40) trace = '';
    report = make();
  }
  // A message that is long on its own is cut too.
  while (report.url.length > MAX_URL && message.length > 40) {
    message = message.slice(0, Math.floor(message.length / 2)) + '…';
    report = make();
  }
  // What failed comes first; the refusals take the room that is left.
  for (const refusal of refusals) {
    let placed = false;
    for (const reach of refusal.around ? [...REACHES, 0] : [0]) {
      included.push({ refusal, reach });
      const trial = make();
      if (trial.url.length <= MAX_URL) {
        report = trial;
        placed = true;
        break;
      }
      included.pop();
    }
    // Not even its words fit: the older ones come after it, and are left out too.
    if (!placed) break;
  }
  return report;
}
