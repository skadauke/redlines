// @vitest-environment happy-dom
// Reviewer's differential for PR #2315 (not part of the repo). Writes JSONL rows to $RV_OUT.
import { appendFileSync } from 'node:fs';
import {
  acceptAll,
  applyChanges,
  newestView,
  originalView,
  parse,
  rejectAll,
} from '@redlines/format';
import { micromark } from 'micromark';
import { gfm, gfmHtml } from 'micromark-extension-gfm';
import { it } from 'vitest';
import { invariantProblems, runScript, settle, type Step } from './script.ts';

const LEDGER = (ids: [string, 'c' | 'm'][]) => {
  const comments = ids.filter(([, k]) => k === 'c');
  const marks = ids.filter(([, k]) => k === 'm');
  let s = '⏎⏎<!-- redlines⏎version: 1⏎people:⏎  ada: {name: Ada}⏎  bo: {name: Bo Chen}⏎';
  if (marks.length) {
    s += 'marks:⏎';
    for (const [id] of marks) s += `  ${id}: {by: bo, at: 2026-11-01T10:00Z}⏎`;
  }
  if (comments.length) {
    s += 'comments:⏎';
    for (const [id] of comments)
      s += `  ${id}:⏎    by: bo⏎    at: 2026-11-01T10:00Z⏎    text: |-⏎      Why?⏎`;
  }
  return s + '-->⏎';
};

type Doc = { name: string; doc: string; bo?: boolean; carets?: boolean };
const D: Doc[] = [
  {
    name: 'issue',
    doc: '1. First, open the gate⏎2. Second, log the hour⏎⏎   Write it in the blue book.‸⏎⏎3. Third, lock the door⏎',
    carets: true,
  },
  {
    name: 'issue first para',
    doc: '1. First, open the gate⏎2. Second, log the hour‸⏎⏎   Write it in the blue book.⏎⏎3. Third, lock the door⏎',
  },
  { name: 'tight -', doc: '- a one‸⏎- b two⏎- c three⏎', carets: true },
  { name: 'tight *', doc: '* a one‸⏎* b two⏎' },
  { name: 'tight + last', doc: '+ a one⏎+ b two‸⏎', carets: true },
  { name: 'last no final break', doc: '- a one⏎- b two‸' },
  { name: '10.', doc: '9. nine⏎10. ten one‸⏎11. eleven⏎', carets: true },
  { name: '10. last', doc: '9. nine⏎10. ten one‸⏎' },
  { name: 'paren', doc: '1) a one‸⏎2) b two⏎' },
  { name: 'start 3', doc: '3. a one‸⏎4. b⏎' },
  { name: 'task', doc: '- [ ] task one‸⏎- [x] task two⏎', carets: true },
  { name: 'task last', doc: '- [ ] task one⏎- [x] task two‸⏎' },
  { name: 'task numbered', doc: '1. [ ] t one‸⏎2. [ ] t two⏎' },
  { name: 'wide spacing', doc: '-   a one‸⏎-   b two⏎' },
  { name: 'tab after marker', doc: '-\ta one‸⏎-\tb two⏎' },
  { name: 'nested 2', doc: '- a one⏎  - b two‸⏎  - c three⏎- d four⏎', carets: true },
  { name: 'nested 2 last', doc: '- a one⏎  - b two‸⏎- d four⏎' },
  { name: 'nested 3', doc: '- a⏎  - b⏎    - c three‸⏎    - d⏎- e⏎' },
  { name: 'nested 3 last of file', doc: '- a⏎  - b⏎    - c three‸' },
  { name: 'nested 4', doc: '- a⏎  - b⏎    - c⏎      - d four‸⏎- e⏎' },
  { name: 'nested numbered', doc: '1. a⏎   1. b two‸⏎   2. c⏎2. d⏎' },
  { name: 'nested 10.', doc: '10. a⏎    1. b two‸⏎    2. c⏎11. d⏎' },
  { name: 'over nested', doc: '- a one‸⏎  - b⏎- c⏎' },
  { name: 'over nested loose', doc: '- a one‸⏎⏎  - b⏎⏎- c⏎' },
  { name: 'loose', doc: '- a one‸⏎⏎- b two⏎', carets: true },
  { name: 'loose last', doc: '- a one⏎⏎- b two‸⏎' },
  { name: 'second para after', doc: '- a one‸⏎⏎  second para⏎⏎- b⏎' },
  { name: 'code after', doc: '- a one‸⏎⏎  ```⏎  code⏎  ```⏎- b⏎' },
  { name: 'code right after', doc: '- a one‸⏎  ```⏎  code⏎  ```⏎- b⏎' },
  { name: 'picture after', doc: '- a one‸⏎⏎  ![](p.png)⏎⏎- b⏎' },
  { name: 'table after', doc: '- a one‸⏎⏎  | x | y |⏎  | - | - |⏎  | 1 | 2 |⏎- b⏎' },
  { name: 'quote item', doc: '> - a one‸⏎> - b two⏎', carets: true },
  { name: 'quote last no break', doc: '> - a⏎> - b two‸' },
  { name: 'quote nested', doc: '> - a⏎>   - b two‸⏎> - c⏎' },
  { name: 'lazy', doc: '- a one⏎lazy two‸⏎- b⏎' },
  { name: 'two lines', doc: '- a one⏎  two‸⏎- b⏎' },
  { name: 'hard break', doc: '- a one\\⏎  two‸⏎- b⏎' },
  { name: 'empty item', doc: '- a⏎- ‸⏎- b⏎' },
  { name: 'empty numbered', doc: '1. a⏎2. ‸⏎3. b⏎' },
  { name: 'empty last', doc: '- a⏎- ‸' },
  { name: 'text after list', doc: '- a one‸⏎- b⏎⏎After.⏎' },
  { name: 'heading before', doc: '# H⏎⏎- a one‸⏎- b⏎' },
  { name: 'interrupts para', doc: 'Intro:⏎- a one‸⏎- b⏎' },
  { name: 'single', doc: '- only one‸⏎' },
  { name: 'fence after', doc: '- a one‸⏎- b⏎```⏎c⏎```⏎' },
  { name: 'quote in item', doc: '- > q one‸⏎- b⏎' },
  { name: 'plain para', doc: 'One.‸⏎⏎Two.⏎' },
  { name: 'selection', doc: '- a [one]⏎- b⏎' },
  { name: 'selection two items', doc: '- a [one⏎- b] two⏎' },
  // The author's own marks (Ada).
  { name: 'own ins in item', doc: '- a <ins>own</ins>‸⏎- b⏎' },
  { name: 'own ins item', doc: '- a<ins>⏎- own new</ins>‸⏎- b⏎' },
  { name: 'own del', doc: '- a<del old>‸⏎- b⏎' },
  { name: 'own ins sibling', doc: '- a‸⏎- b <ins>own</ins>⏎' },
  // Bo's.
  { name: 'bo ins in item', doc: '- a <ins>bo</ins>‸⏎- b⏎', bo: true },
  { name: 'bo ins sibling', doc: '- a‸⏎- b <ins>bo</ins>⏎', bo: true },
  { name: 'bo ins far sibling', doc: '- a‸⏎- b⏎- c⏎- d⏎- e <ins>bo</ins>⏎', bo: true },
  { name: 'bo del sibling', doc: '- a‸⏎- b<del gone>⏎', bo: true },
  { name: 'bo sub item', doc: '- a <sub old>new</sub>‸⏎- b⏎', bo: true },
  { name: 'bo ins above', doc: 'Above <ins>bo</ins>.⏎⏎- a‸⏎- b⏎', bo: true },
  { name: 'bo ins below', doc: '- a‸⏎- b⏎⏎Below <ins>bo</ins>.⏎', bo: true },
  { name: 'bo ins 2 below', doc: '- a‸⏎- b⏎⏎Mid.⏎⏎Below <ins>bo</ins>.⏎', bo: true },
  { name: 'bo ins 2 above', doc: 'Above <ins>bo</ins>.⏎⏎Mid.⏎⏎- a‸⏎- b⏎', bo: true },
  { name: 'bo list under', doc: '- a‸⏎<ins>⏎- bo</ins>⏎', bo: true },
  { name: 'bo list under loose', doc: '- a‸⏎<ins>⏎⏎- bo</ins>⏎', bo: true },
  { name: 'bo para under', doc: '- a‸⏎<ins>⏎⏎Bo para.</ins>⏎', bo: true },
  { name: 'bo item start', doc: '- <ins>bo </ins>a‸⏎- b⏎', bo: true },
  { name: 'bo split', doc: '- a one‸⏎- b<split>⏎- c⏎', bo: true },
  { name: 'bo nested sibling', doc: '- a⏎  - b two‸⏎  - c <ins>bo</ins>⏎- d⏎', bo: true },
  { name: 'bo quote', doc: '> q <ins>bo</ins>⏎> - a‸⏎> - b⏎', bo: true },
  { name: 'bo loose sibling', doc: '- a‸⏎⏎- b <ins>bo</ins>⏎', bo: true },
  { name: 'bo issue', doc: '1. First⏎2. Second⏎⏎   Write it <ins>bo</ins>.‸⏎⏎3. Third⏎', bo: true },
  {
    name: 'bo issue sibling',
    doc: '1. First <ins>bo</ins>⏎2. Second⏎⏎   Write it.‸⏎⏎3. Third⏎',
    bo: true,
  },
  {
    name: 'bo cmt item',
    doc: '- a <!--cmt c3c3-->one<!--/c3c3-->‸⏎- b⏎' + LEDGER([['c3c3', 'c']]),
    bo: true,
  },
  {
    name: 'bo cmt sibling',
    doc: '- a one‸⏎- b <!--cmt c3c3-->two<!--/c3c3-->⏎' + LEDGER([['c3c3', 'c']]),
    bo: true,
  },
  {
    name: 'bo cmt below',
    doc: '- a one‸⏎- b⏎⏎Below <!--cmt c3c3-->two<!--/c3c3-->.⏎' + LEDGER([['c3c3', 'c']]),
    bo: true,
  },
  {
    name: 'bo hl item',
    doc: '- a <!--hl h4kz-->one<!--/h4kz-->‸⏎- b⏎' + LEDGER([['h4kz', 'm']]),
    bo: true,
  },
  {
    name: 'bo hl sibling',
    doc: '- a one‸⏎- b <!--hl h4kz-->two<!--/h4kz-->⏎' + LEDGER([['h4kz', 'm']]),
    bo: true,
  },
  {
    name: 'bo hl above',
    doc: 'Above <!--hl h4kz-->x<!--/h4kz-->.⏎⏎- a one‸⏎- b⏎' + LEDGER([['h4kz', 'm']]),
    bo: true,
  },
];

/** Caret variants: end (as written), mid, start of the paragraph's text. */
function carets(doc: string, all: boolean): [string, string][] {
  if (!doc.includes('‸')) return [['sel', doc]];
  const out: [string, string][] = [['end', doc]];
  if (!all) return out;
  const at = doc.indexOf('‸');
  const lineStart = doc.lastIndexOf('⏎', at) + 1;
  const line = doc.slice(lineStart, at);
  const prefix = /^((?:> ?)*\s*(?:(?:[-*+]|\d+[.)])[ \t]+(?:\[[ x]\][ \t]+)?)?)/.exec(line)![1]!;
  const content = line.slice(prefix.length);
  if (content.includes('<') || content.length < 3) return out;
  const plain = doc.replace('‸', '');
  const mid = lineStart + prefix.length + Math.floor(content.length / 2);
  out.push(['mid', plain.slice(0, mid) + '‸' + plain.slice(mid)]);
  const start = lineStart + prefix.length;
  out.push(['start', plain.slice(0, start) + '‸' + plain.slice(start)]);
  return out;
}

export type Row = {
  id: string;
  doc: string;
  keys: Step[];
  tc: boolean;
  crlf: boolean;
  raw: boolean;
  bo: boolean;
  ret: boolean;
};
const KEYS: [string, Step[]][] = [
  ['x', ['Mod-Enter', { type: 'x' }]],
  ['pic', ['Mod-Enter', { image: 'images/p.png' }]],
  ['pic-x', ['Mod-Enter', { image: 'images/p.png' }, { type: 'x' }]],
];
export function rows(): Row[] {
  const out: Row[] = [];
  for (const d of D)
    for (const [cname, cdoc] of carets(d.doc, !!d.carets))
      for (const [kname, keys] of KEYS)
        for (const crlf of [false, true])
          for (const mode of ['off', 'on', 'raw'] as const) {
            if (kname === 'pic-x' && (crlf || mode === 'raw')) continue;
            const doc = crlf ? cdoc.replaceAll('⏎', '\r\n') : cdoc;
            const base = { doc, tc: mode === 'on', crlf, raw: mode === 'raw', bo: !!d.bo };
            const id = `${d.name}|${cname}|${kname}|${crlf ? 'crlf' : 'lf'}|${mode}`;
            out.push({ id, ...base, keys, ret: false });
            // Return at the paragraph's end, for comparison with a fallback.
            if (cname === 'end' && mode !== 'raw')
              out.push({
                id: id + '|RETURN',
                ...base,
                keys: ['Enter', ...keys.slice(1)],
                ret: true,
              });
          }
  return out;
}

const html = (t: string) =>
  micromark(t.replaceAll('\r\n', '\n'), { extensions: [gfm()], htmlExtensions: [gfmHtml()] });
const lis = (t: string) => (html(t).match(/<li[ >]/g) ?? []).length;
function bos(file: string): string {
  try {
    return parse(file)
      .marks.filter((m) => m.entry.by === 'bo')
      .map(
        (m) =>
          `${m.id} ${m.kind} ${m.payload ?? ''} ${m.segments.map((g) => file.slice(g.content.from, g.content.to)).join('|')}`,
      )
      .join(',');
  } catch (e) {
    return 'ERR ' + String(e);
  }
}

const all = rows();
const from = Number(process.env.RV_FROM ?? 0);
const to = Math.min(all.length, Number(process.env.RV_TO ?? all.length));
it('rows', async () => {
  for (let i = from; i < to; i++) {
    const r = all[i]!;
    let rec: Record<string, unknown> = { i, id: r.id };
    try {
      const res = runScript({
        name: r.id,
        doc: r.doc,
        keys: r.keys,
        tc: r.tc,
        expect: {},
        ...(r.bo ? { others: 'bo' } : {}),
        ...(r.raw ? { raw: true } : {}),
      });
      const problems = Object.entries(invariantProblems(res)).filter(([, v]) => v.length);
      const nv = newestView(res.file).text;
      const sv = newestView(res.start).text;
      rec = {
        ...rec,
        handled: res.steps[0]?.handled,
        refusals: res.refusals,
        problems: problems.map(([k, v]) => `${k}: ${v.join(' / ').slice(0, 300)}`),
        file: res.file,
        start: res.start,
        caret: res.caret,
        liStart: lis(sv),
        liNewest: lis(nv),
        liOriginal: lis(originalView(res.file).text),
        htmlNewest: html(nv),
      };
      if (r.bo) {
        const mine = (m: { entry: { by: string } }) => m.entry.by !== 'bo';
        const b0 = bos(res.start);
        const accMine = applyChanges(res.file, acceptAll(res.file, mine));
        const rejMine = applyChanges(res.file, rejectAll(res.file, mine));
        rec.boKept = bos(res.file) === b0;
        rec.boAccMine = bos(accMine) === b0;
        rec.boRejMine = bos(rejMine) === b0;
        rec.rejMineIsStart = newestView(rejMine).text === sv;
      }
    } catch (e) {
      rec.error = String(e).slice(0, 500);
    }
    appendFileSync(process.env.RV_OUT!, JSON.stringify(rec) + '\n');
    if (i % 5 === 0) await settle();
  }
}, 3_600_000);
