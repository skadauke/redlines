import { describe, expect, it } from 'vitest';
import { documentShape, ISSUES_URL, problemText, reportFor, type Problem } from './crash-report.ts';
import type { KeptRefusal } from './kept-refusals.ts';

const SECRET = 'The merger closes on Friday and nobody may know';

const problem = (over: Partial<Problem> = {}): Problem => ({
  id: '1-1',
  kind: 'web-process',
  at: '2026-11-16T12:00:00Z',
  window: 'main',
  message: 'The web content process of window main ended.',
  trace: 'at scrollTo (app.js:1:1)\nat tick (app.js:2:2)',
  shape: null,
  doing: 'scrolling, 87% down (1 s ago)',
  memoryKb: 2_097_152,
  macos: 'macOS 15.1 (aarch64)',
  build: '0.2.0-dev (1a2b3c4)',
  ...over,
});

describe('documentShape', () => {
  it('counts sizes and marks and keeps no text', () => {
    const text = [
      `# ${SECRET}`,
      'We <!--ins k3x9-->add<!--/k3x9--> and <!--del w2rf gone--> and <!--cmt c8d2-->note<!--/c8d2-->.',
      '![alt](pic.png)',
      '| a | b |',
      '| --- | :-: |',
      '| 1 | 2 |',
    ].join('\n');
    const shape = documentShape(text);
    expect(shape).toMatchObject({ lines: 6, marks: 2, comments: 1, images: 1, tables: 1 });
    expect(shape.longestLine).toBe(Math.max(...text.split('\n').map((line) => line.length)));
    expect(shape.bytes).toBe(text.length);
    expect(JSON.stringify(shape)).not.toContain('merger');
  });

  it('says one line for an empty document', () => {
    expect(documentShape('')).toMatchObject({ bytes: 0, lines: 1, longestLine: 0 });
  });
});

describe('reportFor', () => {
  const environment = { build: '0.2.0 (abc)', macos: 'macOS 15.1' };

  it('holds the build, the system, the trace and the shape, and never the document', () => {
    const shape = documentShape(`# ${SECRET}\nmore`);
    const report = reportFor(problem({ shape }), environment, null);
    expect(report.url.startsWith(`${ISSUES_URL}?title=`)).toBe(true);
    expect(report.body).toContain('0.2.0-dev (1a2b3c4)');
    expect(report.body).toContain('macOS 15.1 (aarch64)');
    expect(report.body).toContain('at scrollTo');
    expect(report.body).toContain('Memory in use: 2048 MB');
    expect(report.body).toContain('scrolling, 87% down');
    expect(report.body).toContain(`${shape.bytes} bytes, 2 lines`);
    expect(decodeURIComponent(report.url)).not.toContain('merger');
    expect(report.body).not.toContain('merger');
  });

  it('serves a report with no failure, from the environment and the open document', () => {
    const report = reportFor(null, environment, documentShape('a\nb'));
    expect(report.body).toContain('0.2.0 (abc)');
    expect(report.body).toContain('macOS 15.1');
    expect(report.body).toContain('3 bytes, 2 lines');
  });

  it('cuts a long trace until the link fits', () => {
    const trace = Array.from({ length: 400 }, (_, i) => `at frame${i} (app.js:${i}:1)`).join('\n');
    const report = reportFor(problem({ trace }), environment, null);
    expect(report.url.length).toBeLessThanOrEqual(7000);
    expect(report.body).toContain('at frame0 ');
    expect(report.body).not.toContain('at frame399 ');
  });
});

describe('problemText', () => {
  it('says each kind in a sentence', () => {
    expect(problemText(problem())).toBe('Redlines had a problem and reloaded this window.');
    expect(problemText(problem({ kind: 'hang' }))).toContain('stopped responding');
    expect(problemText(problem({ kind: 'panic' }))).toContain('last time it ran');
    expect(problemText(problem({ kind: 'app-crash' }))).toContain('last time it ran');
    expect(problemText(problem({ kind: 'page-error' }))).toContain('still open');
  });
});

describe('reportFor with the refusals the person chose to include (#1562)', () => {
  const environment = { build: '0.2.0 (abc)', macos: 'macOS 15.1' };
  const AROUND =
    'First paragraph.\n\nSecond paragraph, with <!--ins k3x9-->new words<!--/k3x9--> in it.\n\nThird paragraph.\n';
  const at = AROUND.indexOf('new words');
  const refusal = (over: Partial<KeptRefusal> = {}): KeptRefusal => ({
    at: '2026-11-30T03:02:26Z',
    kind: 'refusal',
    message: "A marker can't go at the end of this line, where Markdown would read it otherwise.",
    answer: null,
    tracking: true,
    view: 'redlines',
    around: { text: AROUND, anchor: at, head: at },
    ...over,
  });
  const CLOSING = 'Please read it over before you send it. The full log is in Help › Reveal Log.';

  it('puts them in, newest first, each with its time, its words and the lines around it', () => {
    const older = refusal({
      at: '2026-11-30T02:00:00Z',
      message: 'The first item of a list can’t be indented.',
      view: 'raw',
      tracking: false,
    });
    const report = reportFor(null, environment, null, [refusal(), older]);
    expect(report.body).toContain('**Recent refusals**');
    expect(report.body).toContain(
      "2026-11-30 03:02:26 UTC, Track Changes on, Redlines view: A marker can't go at the end of this line, where Markdown would read it otherwise.",
    );
    expect(report.body).toContain(
      '2026-11-30 02:00:00 UTC, Track Changes off, Plain view: The first item of a list can’t be indented.',
    );
    expect(report.body.indexOf('03:02:26')).toBeLessThan(report.body.indexOf('02:00:00'));
    // The lines around the selection, with their marks, in a block.
    expect(report.body).toContain(
      '```\nFirst paragraph.\n\nSecond paragraph, with <!--ins k3x9-->new words<!--/k3x9--> in it.\n\nThird paragraph.\n```',
    );
    // The link holds it all, for the person to read in the issue form.
    expect(decodeURIComponent(report.url)).toContain('new words');
    expect(report.url.length).toBeLessThanOrEqual(7000);
  });

  it('says what was included at the end, and says the old thing when nothing was', () => {
    const none = reportFor(null, environment, null);
    expect(none.body).not.toContain('Recent refusals');
    expect(none.body.endsWith(`_Redlines left the document’s text out of this. ${CLOSING}_`)).toBe(
      true,
    );
    expect(reportFor(null, environment, null, []).body).toBe(none.body);
    const some = reportFor(null, environment, null, [refusal()]);
    expect(
      some.body.endsWith(
        `_Redlines left the document’s text out of this, except for the lines around the refusals above, which you chose to include. ${CLOSING}_`,
      ),
    ).toBe(true);
  });

  it('is a question with the answer that was given', () => {
    const question = refusal({
      kind: 'question',
      message: 'This edit can’t be tracked. Make it without tracking?',
      answer: 'Cancel',
      view: 'raw',
    });
    const report = reportFor(null, environment, null, [question]);
    expect(report.body).toContain(
      '2026-11-30 03:02:26 UTC, Track Changes on, Plain view: asked “This edit can’t be tracked. Make it without tracking?” and answered Cancel.',
    );
  });

  it('puts in as many as fit the link, newest first, each cut shorter before one is left out', () => {
    const lines = Array.from(
      { length: 70 },
      (_, i) => `Line ${i} of the notes, with some words in it.`,
    );
    const text = lines.join('\n');
    const anchor = text.indexOf('Line 35 ');
    const many = Array.from({ length: 30 }, (_, i) =>
      refusal({ message: `Refusal number ${i}.`, around: { text, anchor, head: anchor } }),
    );
    const report = reportFor(null, environment, null, many);
    expect(report.url.length).toBeLessThanOrEqual(7000);
    expect(report.body).toContain('Refusal number 0.');
    expect(report.body).toContain('Refusal number 1.');
    // Not all of them: the oldest are left out, the newest are not.
    expect(report.body).not.toContain('Refusal number 29.');
    const included = [...report.body.matchAll(/Refusal number (\d+)\./g)].map((m) => Number(m[1]));
    // The report says how many it holds, which the offer tells the person before they choose.
    expect(report.refusals).toBe(included.length);
    expect(included).toEqual(included.toSorted((a, b) => a - b));
    expect(included.length).toBeGreaterThan(1);
    expect(included.length).toBeLessThan(30);
    // What is cut is the lines far from the selection.
    expect(report.body).toContain('Line 35 of the notes');
    expect(report.body).not.toContain('Line 0 of the notes');
  });

  it('leaves the failure first, and puts the refusals in what room is left', () => {
    const trace = Array.from({ length: 400 }, (_, i) => `at frame${i} (app.js:${i}:1)`).join('\n');
    const report = reportFor(problem({ trace }), environment, null, [refusal()]);
    expect(report.url.length).toBeLessThanOrEqual(7000);
    expect(report.body).toContain('at frame0 ');
    expect(report.body).toContain('Recent refusals');
    expect(report.body.indexOf('at frame0 ')).toBeLessThan(report.body.indexOf('Recent refusals'));
  });

  it('counts the refusals it holds, none where none were given, and none where none fit', () => {
    expect(reportFor(null, environment, null).refusals).toBe(0);
    expect(reportFor(null, environment, null, [refusal(), refusal()]).refusals).toBe(2);
    // The failure is cut to leave room, but a refusal whose words alone are past the link fits none.
    const long = reportFor(null, environment, null, [
      refusal({ message: 'It can’t. '.repeat(900) }),
    ]);
    expect(long.url.length).toBeLessThanOrEqual(7000);
    expect(long.refusals).toBe(0);
    expect(long.body).not.toContain('Recent refusals');
  });

  it('fences the lines around a refusal with more backticks than any run in them', () => {
    const code = 'Before.\n\n```js\nlet x = 1;\n```\n\n````\nfour\n````\n\nAfter.\n';
    const at = code.indexOf('let x');
    const report = reportFor(null, environment, null, [
      refusal({ around: { text: code, anchor: at, head: at } }),
    ]);
    // A document's own fence in them must not close the report's: five backticks, not three, round
    // the lines, whose own fences of three and four are among them.
    const fences = [...report.body.matchAll(/^(`{3,})$/gm)].map((match) => match[1]);
    expect(fences).toEqual(['`````', '```', '````', '````', '`````']);
    expect(report.body).toContain('```js\nlet x = 1;\n```');
    expect(report.body).toContain('````\nfour\n````');
    // Without one, three are enough.
    const plain = reportFor(null, environment, null, [refusal()]);
    expect([...plain.body.matchAll(/^(`{3,})$/gm)].map((match) => match[1])).toEqual([
      '```',
      '```',
    ]);
  });

  it('puts in the words alone of a refusal with no text around it, and says so', () => {
    const report = reportFor(null, environment, null, [refusal({ around: null })]);
    expect(report.body).toContain("A marker can't go at the end of this line");
    expect(report.body).not.toContain('```');
    expect(report.body).toContain('hold only what Redlines said');
  });
});
