// Reviewer harness for #2310 (not committed). Writes JSONL rows to $RV_OUT.
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { it } from 'vitest';
import { applyChanges } from './changes.ts';
import { acceptAll, rejectAll } from './decide.ts';
import { EditError } from './errors.ts';
import { ada, bo, context, everyOrder, exactly } from './test-helpers.ts';
import { trackedEdit } from './track.ts';
import { newestView, originalView, reviewView } from './views.ts';
import { addComment } from './comments.ts';
import { blockLeaves } from './test-helpers.ts';
import { HAND } from './zz-rv2310-hand.ts';

const OUT = process.env.RV_OUT!;
const PART = process.env.RV_PART ?? 'all';
const cy = { handle: 'cy', name: 'Cy Dao', email: 'cy@example.com' };

const BLOCKS: Record<string, string> = {
  backtick: '```\napples pears\n```',
  backtickInfo: '```js\napples pears\n```',
  backtickTwo: '```\napples pears\nplums figs\n```',
  tilde: '~~~\napples pears\n~~~',
  tildeInfo: '~~~ js\napples pears\n~~~',
  unclosed: '```\napples pears',
  indented: '    apples pears',
  indentedTwo: '    apples pears\n    plums figs',
  list: '- apples pears',
  olist: '1. apples pears',
  table: '| a | b |\n| - | - |\n| apples pears | c |',
  quote: '> apples pears',
  para: 'apples pears',
  heading: '# apples pears',
  html: '<div>\napples pears\n</div>',
  callout: '> [!NOTE]\n> apples pears',
  div: '::: note\napples pears\n:::',
  codeInQuote: '> ```\n> apples pears\n> ```',
  codeInItem: '- ```\n  apples pears\n  ```',
  indentedInItem: '- a\n\n      apples pears',
};
const EDITS: Record<string, (t: string) => { from: number; to: number; insert: string }> = {
  startLetter: (t) => ({ from: t.lastIndexOf('apples'), to: t.lastIndexOf('apples'), insert: 'x' }),
  endLetter: (t) => {
    const at = t.lastIndexOf('pears') + 5;
    return { from: at, to: at, insert: 'x' };
  },
  delFirst: (t) => ({ from: t.lastIndexOf('apples'), to: t.lastIndexOf('apples') + 1, insert: '' }),
  ret: (t) => ({ from: t.lastIndexOf('pears'), to: t.lastIndexOf('pears'), insert: '\n' }),
  replaceWordRet: (t) => ({
    from: t.lastIndexOf('pears'),
    to: t.lastIndexOf('pears') + 5,
    insert: 'plums\n',
  }),
  retAtEnd: (t) => {
    const at = t.lastIndexOf('pears') + 5;
    return { from: at, to: at, insert: '\n' };
  },
  delWord: (t) => ({ from: t.lastIndexOf(' pears'), to: t.lastIndexOf(' pears') + 6, insert: '' }),
};
const IDS = ['k3x9', 'm4n5', 'p6q7', 'r8s2', 't3v4', 'w5z6', 'b7c8', 'd9f2'];
const ctxOf = (p: typeof ada) => context(p, [...IDS]);
const BOIDS = ['b2c4', 'b3c5', 'b4c6', 'b5c7'];
const CYIDS = ['c2d4', 'c3d5', 'c4d6', 'c5d7'];

type Ctx = {
  name: string;
  make: (
    block: string,
    eol: string,
    fin: string,
  ) => { base: string; file: string; expectBase: string } | undefined;
};
function ap(
  text: string,
  edit: { from: number; to: number; insert: string },
  who: typeof ada,
  ids: string[],
) {
  return applyChanges(text, trackedEdit(text, edit, context(who, [...ids])));
}
const crlf = (s: string, eol: string) => s.replaceAll('\n', eol);
const CTXS: Ctx[] = [
  {
    name: 'alone',
    make: (b, e, f) => {
      const t = crlf(b, e) + f;
      return { base: t, file: t, expectBase: t };
    },
  },
  {
    name: 'paraAbove',
    make: (b, e, f) => {
      const t = crlf('Some words.\n\n' + b, e) + f;
      return { base: t, file: t, expectBase: t };
    },
  },
  {
    name: 'paraBelow',
    make: (b, e, f) => {
      const t = crlf(b + '\n\nMore words.', e) + f;
      return { base: t, file: t, expectBase: t };
    },
  },
  {
    name: 'boInsAbove',
    make: (b, e, f) => {
      const t = crlf('Some words.\n\n' + b, e) + f;
      const at = t.indexOf('words');
      const file = ap(t, { from: at, to: at, insert: 'kind ' }, bo, BOIDS);
      return { base: t, file, expectBase: t };
    },
  },
  {
    name: 'boCommentAbove',
    make: (b, e, f) => {
      const t = crlf('Some words.\n\n' + b, e) + f;
      const at = t.indexOf('words');
      const r = addComment(t, { from: at, to: at + 5 }, 'A note.', context(bo, [...BOIDS]));
      return { base: t, file: applyChanges(t, r.changes), expectBase: t };
    },
  },
  {
    name: 'boReplacedBlock',
    make: (b, e, f) => {
      const t = crlf(b, e) + f;
      const at = t.lastIndexOf('pears');
      const file = ap(t, { from: at, to: at, insert: 'ripe ' }, bo, BOIDS);
      return { base: t, file, expectBase: t };
    },
  },
  {
    name: 'boThenCy',
    make: (b, e, f) => {
      const t = crlf(b, e) + f;
      let at = t.lastIndexOf('pears');
      let file = ap(t, { from: at, to: at, insert: 'ripe ' }, bo, BOIDS);
      at = file.lastIndexOf('pears');
      file = ap(file, { from: at + 5, to: at + 5, insert: 'y' }, cy, CYIDS);
      return { base: t, file, expectBase: t };
    },
  },
  {
    name: 'adaOwnFirst',
    make: (b, e, f) => {
      const t = crlf(b, e) + f;
      const at = t.lastIndexOf('pears');
      const file = ap(t, { from: at, to: at, insert: 'ripe ' }, ada, ['g2h3', 'g4h5']);
      return { base: t, file, expectBase: t };
    },
  },
  {
    name: 'boInsertedBlock',
    make: (b, e, f) => {
      const t = crlf('Some words.', e) + f;
      const at = crlf('Some words.', e).length;
      const file = ap(t, { from: at, to: at, insert: crlf('\n\n' + b, e) }, bo, BOIDS);
      return { base: t, file, expectBase: t };
    },
  },
];

function judgeable(file: string) {
  const r: Record<string, unknown> = {};
  const safe = (k: string, f: () => unknown) => {
    try {
      r[k] = f();
    } catch (e) {
      r[k] = 'ERR ' + (e as Error).message.slice(0, 160);
    }
  };
  safe('newest', () => newestView(file).text);
  safe('original', () => originalView(file).text);
  safe('accept', () => applyChanges(file, acceptAll(file)));
  safe('reject', () => applyChanges(file, rejectAll(file)));
  safe('review', () => reviewView(file));
  safe('orders', () => {
    const t0 = Date.now();
    const { outcomes, stuck } = everyOrder(file, exactly);
    const o: Record<string, string[]> = {};
    for (const [k, v] of outcomes) o[k] = [...v];
    return { o, stuck: stuck.length, ms: Date.now() - t0 };
  });
  return r;
}

function emit(row: Record<string, unknown>) {
  appendFileSync(OUT, JSON.stringify(row) + '\n');
}

it('rows', () => {
  writeFileSync(OUT, '');
  if (PART === 'all' || PART === 'w') {
    const only = process.env.RV_BLOCKS?.split(',');
    for (const [bn, block] of Object.entries(BLOCKS).filter(([n]) => !only || only.includes(n)))
      for (const ctx of CTXS)
        for (const eol of ['\n', '\r\n'])
          for (const fin of ['', '\n', '\n\n', '\n\n\n'])
            for (const [en, edit] of Object.entries(EDITS)) {
              const key = `${bn}|${ctx.name}|${eol === '\n' ? 'LF' : 'CRLF'}|${JSON.stringify(fin)}|${en}`;
              const finE = crlf(fin, eol);
              let made;
              try {
                made = ctx.make(block, eol, finE);
              } catch (e) {
                emit({ key, ctxErr: String((e as Error).message).slice(0, 120) });
                continue;
              }
              if (!made) continue;
              const before = made.file;
              const nv = newestView(before).text;
              // the edit in offsets of the newest view's text found in the file: apply to file positions.
              const ed = EDITS[en]!(before);
              if (before.lastIndexOf('apples') < 0) {
                emit({ key, na: true });
                continue;
              }
              // untracked expectation: the same edit on the newest view
              const edV = EDITS[en]!(nv);
              const ins =
                edV.insert === '\n' || edV.insert.endsWith('\n')
                  ? edV.insert.replace(/\n/g, eol)
                  : edV.insert;
              const expectNew = nv.slice(0, edV.from) + ins + nv.slice(edV.to);
              const edF = { ...ed, insert: ins };
              let file: string;
              try {
                file = applyChanges(before, trackedEdit(before, edF, ctxOf(ada)));
              } catch (e) {
                emit({
                  key,
                  refused:
                    e instanceof EditError
                      ? (e as Error).message.slice(0, 200)
                      : 'THROW ' + (e as Error).message.slice(0, 200),
                });
                continue;
              }
              const t0 = Date.now();
              const r = judgeable(file);
              emit({
                key,
                before,
                file,
                expectNew,
                expectOld: originalView(before).text,
                ...r,
                ms: Date.now() - t0,
              });
              // trailing spaces after the last closer alone on its line (a hand-made old file)
              const m = /(\n<!--\/\w+-->)(\r?\n)/g;
              let last = -1,
                mm;
              while ((mm = m.exec(file))) last = mm.index + mm[1]!.length;
              if (last > 0 && en === 'startLetter') {
                const f2 = file.slice(0, last) + '  ' + file.slice(last);
                emit({ key: key + '|trail', file: f2, ...judgeable(f2) });
              }
            }
  }
  if (PART === 'x') {
    for (const x of JSON.parse(readFileSync(process.env.RV_X!, 'utf8')) as {
      key: string;
      file: string;
    }[])
      emit({ key: x.key, file: x.file, ...judgeable(x.file) });
  }
  if (PART === 'all' || PART === 'h') {
    for (const [name, file] of HAND(ap))
      emit({
        key: 'hand|' + name,
        file,
        ...judgeable(file),
        leavesN: (() => {
          try {
            return JSON.stringify(blockLeaves(newestView(file).text));
          } catch {
            return 'ERR';
          }
        })(),
      });
  }
}, 3_600_000);
