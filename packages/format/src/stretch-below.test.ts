// Blocks put below a list that holds another person's change, where the replacement of the list
// would fold their change in (#2320) and the ladder's earlier rungs don't stand: the blank stretch
// the blocks are put in is replaced, and nothing more, with the text Track Changes off writes there
// (#2435's review, round 3). The writer can't end some of these where the stretch ends (a closer in
// front of a quote's `>`, a line break at the end of the new text): it takes in more of the blank
// lines, white space and `>` only, or the stretch's own text is replaced alone, with the end the old
// and new text share after the closer. Each row is pinned, LF and CRLF alike: the file reads as its
// newest view, every order of deciding the marks reads alike, each new mark decided alone leaves
// every line as its old or its new text, and Bo's marks are as they were. The rows in front of a
// quote's `>` are the library's: no key or command of the editor puts a caret there, and an agent's
// `str_replace` there is refused (a change in front of a quote mark). Where the caret stands inside
// Bo's own replacement or comment, no narrower write stands, and the editor asks.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { acceptMarks, rejectMarks } from './decide.ts';
import { EditError } from './errors.ts';
import { expectSound } from './oracle.ts';
import { parse } from './parse.ts';
import { TAKES_IN } from './takes-in.ts';
import { ada, context, problemsOf } from './test-helpers.ts';
import { trackedEdits } from './track.ts';
import { newestView } from './views.ts';

const IDS = [
  'm7zd',
  'nhd8',
  'cpp9',
  'zg7q',
  'j4m9',
  'vv97',
  't58x',
  'dg2p',
  'kph9',
  'f738',
  'md5j',
  'bpfp',
  'v3pb',
  'm5tb',
  'h5d2',
  'b698',
  'zngt',
  'wqdx',
  'ppjx',
  's75n',
  'd7vn',
  'bgmt',
  't4kj',
];

/** Bo's marks with their text: what a write must leave as they were. */
const bos = (file: string) =>
  [...file.matchAll(/<!--(?:ins|del|sub|hl|cmt) k3x9[^]*?<!--\/k3x9-->/g)].map((m) => m[0]);
const bodyOf = (file: string) => file.slice(0, file.indexOf('\n<!-- redlines'));
/** The marks that have no ledger entry (#2598: a write never drops another person's). */
const missing = (file: string) =>
  problemsOf(parse(file)).filter((problem) => problem.startsWith('missing-entry'));
/** The far rows whose paste the quote's rules refuse once his block follows the quote. */
const FAR_REFUSED = new Set([
  'quoted/para/gap+ins-before "- pqa\\n> - pqb"',
  'quoted/para/gap+ins-before "- pqa\\n> - pqb\\n"',
  'quoted/para/under+ins-before "- pqa\\n> - pqb\\n"',
]);
const FAR_TOP = 'top <!--ins f4r3-->far<!--/f4r3-->⏎⏎';
const FAR_TAIL = '⏎tail <!--ins f4r2-->far<!--/f4r2-->⏎';
/** The start with Bo's insertions in a block before and one after, far from the caret. */
const far = (start: string) =>
  FAR_TOP +
  start
    .replace('⏎<!-- redlines', `${FAR_TAIL}⏎<!-- redlines`)
    .replace(
      'marks:⏎',
      'marks:⏎  f4r3: {by: bo, at: 2026-10-30T09:00Z}⏎  f4r2: {by: bo, at: 2026-10-30T09:00Z}⏎',
    );
const lines = (file: string) => newestView(file).text.replace(/\r/g, '').split('\n');

// [the shape (list, the block after it, where the caret is, Bo's mark), the start (its ledger too)
// with ‸ for the caret and ⏎ for a line break, the paste, the body written, or 'asked']
const ROWS: [string, string, string, string][] = [
  [
    'quoted/para/gap+ins-two',
    "before⏎⏎> - one⏎> - two<!--ins k3x9--> bo<!--/k3x9-->⏎‸>⏎> ⏎>⏎> para after⏎⏎<!-- redlines⏎# If git shows a merge conflict in this block, keep both sides. The order of entries doesn't matter.⏎version: 1⏎people:⏎  bo: {name: Bo}⏎marks:⏎  k3x9: {by: bo, at: 2026-10-30T09:00Z}⏎-->⏎",
    '- pqa\n> - pqb',
    'before⏎⏎> - one⏎> - two<!--ins k3x9--> bo<!--/k3x9--><!--sub dg2p \\n-->⏎- pqa⏎> - pqb<!--/dg2p-->>⏎> ⏎>⏎> para after⏎',
  ],
  [
    'quoted/para/gap+ins-before',
    "before<!--ins k3x9--> bo<!--/k3x9-->⏎⏎> - one⏎> - two⏎‸>⏎> ⏎>⏎> para after⏎⏎<!-- redlines⏎# If git shows a merge conflict in this block, keep both sides. The order of entries doesn't matter.⏎version: 1⏎people:⏎  bo: {name: Bo}⏎marks:⏎  k3x9: {by: bo, at: 2026-10-30T09:00Z}⏎-->⏎",
    '- pqa\n> - pqb',
    'before<!--ins k3x9--> bo<!--/k3x9-->⏎⏎> - one⏎> - two<!--sub dg2p \\n-->⏎- pqa⏎> - pqb<!--/dg2p-->>⏎> ⏎>⏎> para after⏎',
  ],
  [
    'quoted/para/gap+ins-after',
    "before⏎⏎> - one⏎> - two⏎‸>⏎> ⏎>⏎> para after<!--ins k3x9--> bo<!--/k3x9-->⏎⏎<!-- redlines⏎# If git shows a merge conflict in this block, keep both sides. The order of entries doesn't matter.⏎version: 1⏎people:⏎  bo: {name: Bo}⏎marks:⏎  k3x9: {by: bo, at: 2026-10-30T09:00Z}⏎-->⏎",
    '- pqa\n> - pqb',
    'before⏎⏎> - one⏎> - two<!--sub dg2p \\n-->⏎- pqa⏎> - pqb<!--/dg2p-->>⏎> ⏎>⏎> para after<!--ins k3x9--> bo<!--/k3x9-->⏎',
  ],
  [
    'quoted/para/gap+del-one',
    "before⏎⏎> - <!--del k3x9 o-->⏎>   ne⏎> - two⏎‸>⏎> ⏎>⏎> para after⏎⏎<!-- redlines⏎# If git shows a merge conflict in this block, keep both sides. The order of entries doesn't matter.⏎version: 1⏎people:⏎  bo: {name: Bo}⏎marks:⏎  k3x9: {by: bo, at: 2026-10-30T09:00Z}⏎-->⏎",
    '* pqa\n> * pqb',
    'before⏎⏎> - <!--del k3x9 o-->⏎>   ne⏎> - two<!--sub dg2p \\n-->⏎* pqa⏎> * pqb<!--/dg2p-->>⏎> ⏎>⏎> para after⏎',
  ],
  [
    'quoted/none/under+sub-one',
    "before⏎⏎> - <!--sub k3x9 one-->⏎>   bo<!--/k3x9-->⏎> - two⏎‸> ⏎⏎<!-- redlines⏎# If git shows a merge conflict in this block, keep both sides. The order of entries doesn't matter.⏎version: 1⏎people:⏎  bo: {name: Bo}⏎marks:⏎  k3x9: {by: bo, at: 2026-10-30T09:00Z}⏎-->⏎",
    '- pqa\n> - pqb',
    'before⏎⏎> - <!--sub k3x9 one-->⏎>   bo<!--/k3x9-->⏎> - two<!--sub v3pb \\n-->⏎- pqa⏎> - pqb<!--/v3pb-->> ⏎',
  ],
  [
    'quoted/para/under+ins-before',
    "before<!--ins k3x9--> bo<!--/k3x9-->⏎⏎> - one⏎> - two⏎> ⏎‸>⏎> para after⏎⏎<!-- redlines⏎# If git shows a merge conflict in this block, keep both sides. The order of entries doesn't matter.⏎version: 1⏎people:⏎  bo: {name: Bo}⏎marks:⏎  k3x9: {by: bo, at: 2026-10-30T09:00Z}⏎-->⏎",
    '- pqa\n> - pqb\n',
    'before<!--ins k3x9--> bo<!--/k3x9-->⏎⏎> - one⏎> - two<!--sub j4m9 \\n> -->⏎> ⏎- pqa⏎> - pqb<!--/j4m9-->⏎>⏎> para after⏎',
  ],
  [
    'quoted/para/gap+ins-before',
    "before<!--ins k3x9--> bo<!--/k3x9-->⏎⏎> - one⏎> - two⏎>⏎> ‸⏎>⏎> para after⏎⏎<!-- redlines⏎# If git shows a merge conflict in this block, keep both sides. The order of entries doesn't matter.⏎version: 1⏎people:⏎  bo: {name: Bo}⏎marks:⏎  k3x9: {by: bo, at: 2026-10-30T09:00Z}⏎-->⏎",
    '- pqa\n> - pqb\n',
    'before<!--ins k3x9--> bo<!--/k3x9-->⏎⏎> - one⏎> - two<!--sub t58x \\n>\\n> -->⏎>⏎> - pqa⏎> - pqb⏎<!--/t58x-->⏎>⏎> para after⏎',
  ],
  [
    'quoted/para/gap+ins-two',
    "before⏎⏎> - one⏎> - two<!--ins k3x9--> bo<!--/k3x9-->⏎>‸⏎> ⏎>⏎> para after⏎⏎<!-- redlines⏎# If git shows a merge conflict in this block, keep both sides. The order of entries doesn't matter.⏎version: 1⏎people:⏎  bo: {name: Bo}⏎marks:⏎  k3x9: {by: bo, at: 2026-10-30T09:00Z}⏎-->⏎",
    '- pqa\n> - pqb\n',
    'before⏎⏎> - one⏎> - two<!--ins k3x9--> bo<!--/k3x9--><!--sub t58x \\n>-->⏎>- pqa⏎> - pqb⏎<!--/t58x-->⏎> ⏎>⏎> para after⏎',
  ],
  [
    'quotedNested/para/gap+sub-two',
    "before⏎⏎> - one⏎>   - <!--sub k3x9 two-->⏎>     bo<!--/k3x9-->⏎‸>⏎> ⏎>⏎> para after⏎⏎<!-- redlines⏎# If git shows a merge conflict in this block, keep both sides. The order of entries doesn't matter.⏎version: 1⏎people:⏎  bo: {name: Bo}⏎marks:⏎  k3x9: {by: bo, at: 2026-10-30T09:00Z}⏎-->⏎",
    '- pqa\n>   - pqn',
    'before⏎⏎> - one⏎>   - <!--sub k3x9 two-->⏎>     bo<!--/k3x9--><!--sub dg2p \\n-->⏎- pqa⏎>   - pqn<!--/dg2p-->>⏎> ⏎>⏎> para after⏎',
  ],
  [
    'quoted/para/gap+cmt-two',
    "before⏎⏎> - one⏎> - <!--cmt k3x9-->⏎>   two<!--/k3x9-->⏎‸>⏎> ⏎>⏎> para after⏎⏎<!-- redlines⏎# If git shows a merge conflict in this block, keep both sides. The order of entries doesn't matter.⏎version: 1⏎people:⏎  bo: {name: Bo}⏎comments:⏎  k3x9:⏎    by: bo⏎    at: 2026-10-30T09:00Z⏎    quote: |-⏎      two⏎    text: |-⏎      hm⏎-->⏎",
    '- pqa\n> - pqb\n\n> A sentence.',
    'before⏎⏎> - one⏎> - <!--cmt k3x9-->⏎>   two<!--/k3x9--><!--sub f738 \\n-->⏎- pqa⏎> - pqb⏎⏎> A sentence.<!--/f738-->>⏎> ⏎>⏎> para after⏎',
  ],
  [
    'dash/para/gap+ins-two',
    "before⏎⏎- one⏎- two<!--ins k3x9--> bo<!--/k3x9-->⏎⏎⏎‸⏎para after⏎⏎<!-- redlines⏎# If git shows a merge conflict in this block, keep both sides. The order of entries doesn't matter.⏎version: 1⏎people:⏎  bo: {name: Bo}⏎marks:⏎  k3x9: {by: bo, at: 2026-10-30T09:00Z}⏎-->⏎",
    '* pqa\n* pqb',
    'before⏎⏎- one⏎- two<!--ins k3x9--> bo<!--/k3x9--><!--sub h5d2 \\n\\n\\n-->⏎⏎⏎* pqa⏎* pqb<!--/h5d2-->⏎para after⏎',
  ],
  [
    'nested/para/gap+del-three',
    "before⏎⏎- one⏎  - two⏎- <!--del k3x9 t-->⏎  hree⏎⏎‸⏎⏎para after⏎⏎<!-- redlines⏎# If git shows a merge conflict in this block, keep both sides. The order of entries doesn't matter.⏎version: 1⏎people:⏎  bo: {name: Bo}⏎marks:⏎  k3x9: {by: bo, at: 2026-10-30T09:00Z}⏎-->⏎",
    '- pqa\n- pqb\n\nA sentence.',
    'before⏎⏎- one⏎  - two⏎- <!--del k3x9 t-->⏎  hree<!--sub m7zd \\n\\n-->⏎⏎- pqa⏎- pqb⏎⏎A sentence.<!--/m7zd-->⏎⏎para after⏎',
  ],
  [
    'task/para/gap+ins-one',
    "before⏎⏎- [ ] one<!--ins k3x9--> bo<!--/k3x9-->⏎- [x] two⏎⏎‸⏎⏎para after⏎⏎<!-- redlines⏎# If git shows a merge conflict in this block, keep both sides. The order of entries doesn't matter.⏎version: 1⏎people:⏎  bo: {name: Bo}⏎marks:⏎  k3x9: {by: bo, at: 2026-10-30T09:00Z}⏎-->⏎",
    '- pqa\n- pqb\n\nA sentence.',
    // (since the Epic's #2473 and #2522, the item's text goes into the replacement here)
    'before⏎⏎- [ ] one<!--ins k3x9--> bo<!--/k3x9-->⏎- [x] <!--sub m7zd two\\n\\n-->⏎  two⏎⏎- pqa⏎- pqb⏎⏎A sentence.<!--/m7zd-->⏎⏎para after⏎',
  ],
  [
    'loose/para/gap+ins-one',
    "before⏎⏎- one<!--ins k3x9--> bo<!--/k3x9-->⏎⏎- two⏎⏎⏎‸⏎para after⏎⏎<!-- redlines⏎# If git shows a merge conflict in this block, keep both sides. The order of entries doesn't matter.⏎version: 1⏎people:⏎  bo: {name: Bo}⏎marks:⏎  k3x9: {by: bo, at: 2026-10-30T09:00Z}⏎-->⏎",
    '* pqa\n* pqb',
    'before⏎⏎- one<!--ins k3x9--> bo<!--/k3x9-->⏎⏎- two<!--sub h5d2 \\n\\n\\n-->⏎⏎⏎* pqa⏎* pqb<!--/h5d2-->⏎para after⏎',
  ],
  [
    'num/para/gap+ins-one',
    "before⏎⏎1. one<!--ins k3x9--> bo<!--/k3x9-->⏎2. two⏎⏎⏎‸⏎para after⏎⏎<!-- redlines⏎# If git shows a merge conflict in this block, keep both sides. The order of entries doesn't matter.⏎version: 1⏎people:⏎  bo: {name: Bo}⏎marks:⏎  k3x9: {by: bo, at: 2026-10-30T09:00Z}⏎-->⏎",
    '* pqa\n* pqb',
    'before⏎⏎1. one<!--ins k3x9--> bo<!--/k3x9-->⏎2. two<!--sub h5d2 \\n\\n\\n-->⏎⏎⏎* pqa⏎* pqb<!--/h5d2-->⏎para after⏎',
  ],
  [
    'star3/para/gap+ins-one',
    "before⏎⏎* one<!--ins k3x9--> bo<!--/k3x9-->⏎* two⏎* three⏎⏎⏎‸⏎para after⏎⏎<!-- redlines⏎# If git shows a merge conflict in this block, keep both sides. The order of entries doesn't matter.⏎version: 1⏎people:⏎  bo: {name: Bo}⏎marks:⏎  k3x9: {by: bo, at: 2026-10-30T09:00Z}⏎-->⏎",
    '* pqa\n* pqb',
    'before⏎⏎* one<!--ins k3x9--> bo<!--/k3x9-->⏎* two⏎* three<!--sub h5d2 \\n\\n\\n-->⏎⏎⏎* pqa⏎* pqb<!--/h5d2-->⏎para after⏎',
  ],
  [
    'dash/para/gap+sub-before',
    "<!--sub k3x9 before-->⏎‸⏎bo<!--/k3x9-->⏎⏎- one⏎- two⏎⏎⏎⏎para after⏎⏎<!-- redlines⏎# If git shows a merge conflict in this block, keep both sides. The order of entries doesn't matter.⏎version: 1⏎people:⏎  bo: {name: Bo}⏎marks:⏎  k3x9: {by: bo, at: 2026-10-30T09:00Z}⏎-->⏎",
    '- pqa\n- pqb\n',
    'asked',
  ],
  [
    'dash/para/gap+cmt-before',
    "<!--cmt k3x9-->⏎‸⏎before<!--/k3x9-->⏎⏎- one⏎- two⏎⏎⏎⏎para after⏎⏎<!-- redlines⏎# If git shows a merge conflict in this block, keep both sides. The order of entries doesn't matter.⏎version: 1⏎people:⏎  bo: {name: Bo}⏎comments:⏎  k3x9:⏎    by: bo⏎    at: 2026-10-30T09:00Z⏎    quote: |-⏎      before⏎    text: |-⏎      hm⏎-->⏎",
    '- pqa\n- pqb\n',
    'asked',
  ],
  [
    'quoted/para/gap+sub-before',
    "<!--sub k3x9 before-->⏎‸⏎bo<!--/k3x9-->⏎⏎> - one⏎> - two⏎>⏎> ⏎>⏎> para after⏎⏎<!-- redlines⏎# If git shows a merge conflict in this block, keep both sides. The order of entries doesn't matter.⏎version: 1⏎people:⏎  bo: {name: Bo}⏎marks:⏎  k3x9: {by: bo, at: 2026-10-30T09:00Z}⏎-->⏎",
    '- pqa\n> - pqb\n',
    'asked',
  ],
  [
    'quoted/para/gap+cmt-before',
    "<!--cmt k3x9-->⏎‸⏎before<!--/k3x9-->⏎⏎> - one⏎> - two⏎>⏎> ⏎>⏎> para after⏎⏎<!-- redlines⏎# If git shows a merge conflict in this block, keep both sides. The order of entries doesn't matter.⏎version: 1⏎people:⏎  bo: {name: Bo}⏎comments:⏎  k3x9:⏎    by: bo⏎    at: 2026-10-30T09:00Z⏎    quote: |-⏎      before⏎    text: |-⏎      hm⏎-->⏎",
    '- pqa\n> - pqb\n',
    'asked',
  ],
];

describe('blocks put below a list that holds his change: the blank stretch replaced (#2435)', () => {
  for (const [shape, plain, paste, written] of ROWS)
    for (const away of plain.includes('marks:⏎') ? [false, true] : [false])
      for (const eol of ['\n', '\r\n'] as const) {
        const start = away ? far(plain) : plain;
        const name = `${shape}${away ? ', his marks far as well' : ''}`;
        it(`${name}: ${JSON.stringify(paste)}${eol === '\n' ? '' : ' (CRLF)'}`, () => {
          const marked = start.replaceAll('⏎', '\n').replace(/\n/g, eol);
          const at = marked.indexOf('‸');
          const text = marked.replace('‸', '');
          const edit = { from: at, to: at, insert: paste.replace(/\n/g, eol) };
          // The start parses with his marks, the far ones among them, and no problem.
          const marks = parse(text).marks.map((mark) => mark.id);
          if (away) expect(marks).toEqual(expect.arrayContaining(['f4r3', 'f4r2', 'k3x9']));
          expect(problemsOf(parse(text))).toEqual([]);
          if (away && FAR_REFUSED.has(`${shape} ${JSON.stringify(paste)}`)) {
            // His block after the quote: the paste is no longer at the body's end, where the
            // stretch's replacement writes it, and the quote's own rules refuse it as before.
            expect(() => trackedEdits(text, [edit], context(ada, IDS))).toThrow(EditError);
            return;
          }
          if (written === 'asked') {
            let asked: unknown;
            try {
              trackedEdits(text, [edit], context(ada, IDS));
            } catch (error) {
              asked = error;
            }
            expect(asked).toBeInstanceOf(EditError);
            expect((asked as EditError).message).toBe(TAKES_IN);
            return;
          }
          const done = trackedEdits(text, [edit], context(ada, IDS));
          const file = applyChanges(text, done.changes);
          const body = bodyOf(file).replace(/\r/g, '');
          const unfar = away
            ? body
                .replace(FAR_TOP.replaceAll('⏎', '\n'), '')
                .replace(FAR_TAIL.replaceAll('⏎', '\n'), '')
            : body;
          // (the new mark's id is drawn after his far marks' ids are taken: ids aside, the bytes)
          const ids = (s: string) =>
            s.replace(/(<!--(?:(?:sub|ins|del|split) |\/))[a-z0-9]{4}/g, '$1id');
          expect(away ? ids(unfar) : unfar).toBe(
            away ? ids(written.replaceAll('⏎', '\n')) : written.replaceAll('⏎', '\n'),
          );
          const had = new Set(missing(text));
          expect(missing(file).filter((problem) => !had.has(problem))).toEqual([]);
          if (away) {
            for (const id of ['f4r3', 'f4r2']) expect(file).toContain(`  ${id}: {by: bo`);
          }
          expect(bos(file), 'his marks as they were').toEqual(bos(text));
          expectSound(shape, file);
          // Each new mark decided alone leaves every line as its old or its new text.
          const old = new Set(lines(text));
          const now = new Set(lines(applyChanges(text, [edit])));
          for (const id of done.markIds) {
            if (!parse(file).marks.some((mark) => mark.id === id)) continue;
            for (const decide of [acceptMarks, rejectMarks]) {
              for (const line of lines(applyChanges(file, decide(file, [id])))) {
                expect(old.has(line) || now.has(line), `${id}: ${JSON.stringify(line)}`).toBe(true);
              }
            }
          }
        });
      }
});
