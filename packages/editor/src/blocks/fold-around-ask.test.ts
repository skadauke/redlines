// @vitest-environment happy-dom
// The first word of a line deleted in front of another person's closer, Track Changes on (#2472).
// Its fine write would take their change into the author's old text. It is written as a deletion
// of the line break and the word inside their text, and the author's own line break after their
// closer, with no question; their closer at a soft line's end, as the author's replacement inside
// their text. Where no narrower write reads right (another person's mark between the word and
// their closer on a soft line), the editor asks, naming only the changes the edit would take, to accept
// those first: Make Edit accepts them alone and tracks the deletion, every other mark as it was,
// in one step that Undo takes back; Cancel leaves the file. It was written as the fold, silently.
import { forceParsing } from '@codemirror/language';
import { runScopeHandlers } from '@codemirror/view';
import { parse } from '@redlines/format';
import { describe, expect, it } from 'vitest';
import { undo } from '../history/index.ts';
import {
  createEditor,
  type UntrackedAnswer,
  type UntrackedReason,
  type UntrackedWords,
} from '../index.ts';

/** The ledger, Cy's n8fx and k3x9 by `k3x9By` (Dee or Ada herself). */
const ledger = (eol: string, k3x9By = 'dee') =>
  [
    '',
    '',
    '<!-- redlines',
    "# If git shows a merge conflict in this block, keep both sides. The order of entries doesn't matter.",
    'version: 1',
    'people:',
    '  ada: {name: Ada Lovelace}',
    '  cy: {name: Cy Diaz}',
    '  dee: {name: Dee Fox}',
    'marks:',
    '  n8fx: {by: cy, at: 2026-10-13T22:30Z}',
    `  k3x9: {by: ${k3x9By}, at: 2026-10-13T22:31Z}`,
    '-->',
    '',
  ].join(eol);

async function press(body: string, answer: UntrackedAnswer, eol = '\n', k3x9By = 'dee') {
  const asked: [UntrackedReason, UntrackedWords][] = [];
  const parent = document.createElement('div');
  document.body.append(parent);
  const start = body.replaceAll('\n', eol) + ledger(eol, k3x9By);
  const editor = createEditor(parent, {
    doc: start,
    author: { handle: 'ada', name: 'Ada Lovelace' },
    tracking: true,
    askUntracked: {
      ask: (reason, words) => {
        asked.push([reason, words]);
        return Promise.resolve(answer);
      },
      skip: () => false,
    },
  });
  const at = editor.view.state.doc.toString().indexOf('bee');
  editor.view.dispatch({ selection: { anchor: at, head: at + 3 } });
  forceParsing(editor.view, editor.view.state.doc.length, 5000);
  runScopeHandlers(
    editor.view,
    new KeyboardEvent('keydown', { key: 'Backspace', bubbles: true, cancelable: true }),
    'editor',
  );
  await new Promise((resolve) => setTimeout(resolve, 10));
  const file = editor.getDoc();
  undo(editor.view);
  const undone = editor.getDoc();
  editor.destroy();
  parent.remove();
  return { asked, file, start, undone };
}

const marksOf = (file: string) =>
  parse(file)
    .marks.map((mark) => `${mark.kind} ${mark.entry.by}`)
    .sort();
const bodyOf = (file: string) => file.slice(0, file.indexOf('<!-- redlines')).trimEnd();

/** [body, what Backspace on `bee` writes] */
const WRITTEN: [string, string][] = [
  [
    '- a <!--ins n8fx-->is\n- bee<!--/n8fx--> cat\n- third',
    '- a <!--ins n8fx-->is<!--del ID \\n- bee--><!--/n8fx--><!--split ID-->\n-  cat\n- third',
  ],
  [
    '- a <!--sub n8fx was-->is\n- bee<!--/n8fx--> cat\n- third',
    '- a <!--sub n8fx was-->is<!--del ID \\n- bee--><!--/n8fx--><!--split ID-->\n-  cat\n- third',
  ],
  [
    'a <!--ins n8fx-->is\n\nbee<!--/n8fx--> cat',
    'a <!--ins n8fx-->is<!--del ID \\n\\nbee--><!--/n8fx--><!--split ID-->\n\n cat',
  ],
  [
    '> a <!--ins n8fx-->is\n>\n> bee<!--/n8fx--> cat',
    '> a <!--ins n8fx-->is<!--del ID \\n>\\n> bee--><!--/n8fx--><!--split ID-->\n>\n>  cat',
  ],
  [
    '- a <!--ins n8fx-->is <!--ins k3x9-->more\n- bee<!--/k3x9--><!--/n8fx--> cat\n- third',
    '- a <!--ins n8fx-->is <!--ins k3x9-->more<!--del ID \\n- bee--><!--/k3x9--><!--/n8fx--><!--split ID-->\n-  cat\n- third',
  ],
  [
    '- a <!--ins n8fx-->is <!--ins k3x9-->x\n- bee<!--/k3x9--> cat<!--/n8fx-->',
    '- a <!--ins n8fx-->is <!--ins k3x9-->x<!--del ID \\n- bee--><!--/k3x9--><!--split ID-->\n-  cat<!--/n8fx-->',
  ],
];

const ids = (file: string) =>
  file
    .replace(/<!--(del|split|sub) (?!n8fx|k3x9)[a-z0-9]{4}/g, '<!--$1 ID')
    .replace(/<!--\/[a-z0-9]{4}-->/g, (closer) =>
      closer === '<!--/n8fx-->' || closer === '<!--/k3x9-->' ? closer : '<!--/ID-->',
    );

describe('the first word deleted in front of another person’s closer (#2472)', () => {
  for (const [body, written] of WRITTEN)
    for (const eol of ['\n', '\r\n']) {
      it(`${JSON.stringify(body)} (${JSON.stringify(eol)}): written outside Cy’s change, no question`, async () => {
        const { asked, file, start, undone } = await press(body, 'make', eol);
        expect(asked).toEqual([]);
        expect(ids(bodyOf(file))).toBe(written.replaceAll('\n', eol));
        expect(file).not.toContain('<!-\\-');
        // The deletion and the split are one suggestion: one group in the ledger.
        const pair = parse(file).marks.filter((mark) => mark.entry.by === 'ada');
        expect(pair.map((mark) => mark.kind).sort()).toEqual(['del', 'split']);
        expect(new Set(pair.map((mark) => mark.entry.group)).size).toBe(1);
        expect(pair[0]!.entry.group).toBeDefined();
        expect(undone).toBe(start);
      });
    }

  // Their closer at a soft line's end: Ada's replacement inside Cy's text, from the line break to
  // the end of the line, retyped on a line of its own (#2472's rest).
  const SOFT_WRITTEN: [string, string][] = [
    [
      'a <!--ins n8fx-->is\nbee cat<!--/n8fx-->',
      'a <!--ins n8fx-->is<!--sub ID \\nbee cat-->\n cat<!--/ID--><!--/n8fx-->',
    ],
    [
      'a <!--ins n8fx-->is\nbee cat<!--/n8fx--> <!--ins k3x9-->dee<!--/k3x9-->',
      'a <!--ins n8fx-->is<!--sub ID \\nbee cat-->\n cat<!--/ID--><!--/n8fx--> <!--ins k3x9-->dee<!--/k3x9-->',
    ],
    [
      'a <!--ins n8fx-->is <!--ins k3x9-->x\nbee cat<!--/k3x9--><!--/n8fx-->',
      'a <!--ins n8fx-->is <!--ins k3x9-->x<!--sub ID \\nbee cat-->\n cat<!--/ID--><!--/k3x9--><!--/n8fx-->',
    ],
  ];
  for (const [body, written] of SOFT_WRITTEN)
    for (const eol of ['\n', '\r\n'])
      it(`${JSON.stringify(body)} (${JSON.stringify(eol)}): retyped inside Cy’s change, no question`, async () => {
        const { asked, file, start, undone } = await press(body, 'make', eol);
        expect(asked).toEqual([]);
        expect(ids(bodyOf(file))).toBe(written.replaceAll('\n', eol));
        expect(file).not.toContain('<!-\\-');
        expect(marksOf(file).filter((mark) => mark.endsWith(' ada'))).toEqual(['sub ada']);
        expect(undone).toBe(start);
      });

  // Dee's highlight between the word and Cy's closer: the line's text would start with Dee's
  // opener, an HTML block, in every narrower write, and the editor asks.
  const SOFT = 'a <!--ins n8fx-->is\nbee <!--hl k3x9-->x<!--/k3x9--> cat<!--/n8fx-->';
  const QUESTION =
    "This edit would take Cy Diaz's pending change into yours. Accept it and make the edit?";
  it('Dee’s highlight before Cy’s closer on a soft line: asks, naming Cy; Make Edit accepts theirs alone', async () => {
    const { asked, file, start, undone } = await press(SOFT, 'make');
    expect(asked).toEqual([['accept-pending', { title: QUESTION }]]);
    // Cy's insertion accepted alone; Dee's highlight as it was; the deletion Ada's.
    expect(marksOf(file)).toEqual(['del ada', 'hl dee', 'ins ada']);
    expect(undone).toBe(start);
  });
  it('Dee’s highlight before Cy’s closer on a soft line: Cancel leaves the file', async () => {
    const { file, start } = await press(SOFT, 'cancel');
    expect(file).toBe(start);
  });
  it('the author’s own highlight there stays hers', async () => {
    const { asked, file } = await press(SOFT, 'make', '\n', 'ada');
    expect(asked).toEqual([['accept-pending', { title: QUESTION }]]);
    expect(marksOf(file).filter((mark) => mark.endsWith(' ada'))).toContain('hl ada');
  });
});
