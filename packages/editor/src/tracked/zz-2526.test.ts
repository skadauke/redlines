// @vitest-environment happy-dom
import { it } from 'vitest';
import { appendFileSync } from 'node:fs';
import { createEditor } from '../index.ts';
import { parsed } from '../test-editors.ts';
import { editSourceFacet } from './typing.ts';
const L = '\n\n<!-- redlines\nversion: 1\nmarks:\n  wq3m: {by: bo, at: 2026-10-31T09:30Z}\n  bdf2: {by: bo, at: 2026-10-31T09:30Z}\n-->\n';
const DOCS: [string, string][] = [
  ['empty item', '> - \n>\n> two <!--ins wq3m-->new<!--/wq3m-->'],
  ['empty item no space', '> -\n>\n> two <!--ins wq3m-->new<!--/wq3m-->'],
  ['after an item', '> - a\n> -\n>\n> two <!--ins wq3m-->new<!--/wq3m-->'],
  ['numbered', '> 1.\n>\n> two <!--ins wq3m-->new<!--/wq3m-->'],
  ['quote in quote', '> > -\n> >\n> > two <!--ins wq3m-->new<!--/wq3m-->'],
  ['C1 a', '> - \n>\n>   two <!--ins bdf2-->new<!--/bdf2-->'],
  ['C1 b', '> - a\n>   -\n>\n>   two <!--ins bdf2-->new<!--/bdf2-->'],
  ['C1 c', '> - a\n>   - b\n>   -\n>\n>   two <!--ins bdf2-->new<!--/bdf2-->'],
  ['M1', '> -\n>\n>\n> two'],
];
it('dump', () => {
  for (const [name, body] of DOCS) for (const nl of ['\n', '\r\n']) for (const tc of [true, false]) for (const end of [false, true]) {
    let seed = 11;
    const random = (n: number) => { const b = new Uint8Array(n); for (let i = 0; i < n; i++) { seed = (seed * 1103515245 + 12345) >>> 0; b[i] = seed >>> 24; } return b; };
    const doc = (body + L).replaceAll('\n', nl);
    const parent = document.createElement('div'); document.body.append(parent);
    const editor = createEditor(parent, { doc, author: { handle: 'ada', name: 'Ada Lovelace' }, tracking: tc, extensions: [editSourceFacet.of({ now: () => new Date('2026-11-01T10:00:30Z'), random })] });
    parsed(editor);
    const lines = editor.view.state.doc.toString().split('\n');
    const n = lines.findIndex((l, i) => i > 0 && /^[> ]*>$/.test(l.trimEnd()) && !/^[> ]*>$/.test(lines[i - 1]!.trimEnd()) ) + 1;
    const ln = editor.view.state.doc.line(n);
    editor.view.dispatch({ selection: { anchor: end ? ln.to : ln.from } }); parsed(editor);
    editor.view.dispatch(editor.view.state.replaceSelection('x'), { userEvent: 'input.type' });
    const out = editor.getDoc();
    appendFileSync(process.env.ROWS_OUT!, `${name} ${JSON.stringify(nl)} tc=${tc} end=${end} line=${n} ${JSON.stringify(out.split(/\r?\n\r?\n<!-- redlines/)[0])}\n`);
    editor.destroy();
  }
}, 120000);
