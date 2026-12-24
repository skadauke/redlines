// @vitest-environment happy-dom
import { it } from 'vitest';
import { appendFileSync } from 'node:fs';
import { runScript } from '../blocks/script.ts';
const L = '\n\n<!-- redlines\nversion: 1\nmarks:\n  k3x9: {by: bo, at: 2026-10-31T09:30Z}\n-->\n';
const CASES: [string, string, unknown[]][] = [
  ['1a', 'two <!--ins k3x9-->new<!--/k3x9-->\n- ‸\n\nend', ['Delete']],
  ['1a-h-end', 'two <!--ins k3x9-->new<!--/k3x9-->‸\n- \n\nend', ['Delete']],
  ['1b', 'two new\n- ‸\n\ne<!--ins k3x9-->n<!--/k3x9-->d', ['Delete']],
  ['1c', 'two <!--ins k3x9-->new<!--/k3x9-->\n[- ]\n\nend', ['Backspace']],
  ['2a', '[two <!--ins k3x9-->new<!--/k3x9-->\n- ]', [{ type: 'x' }]],
  ['2b', 'pre <!--ins k3x9-->bo<!--/k3x9-->\n\n[two new\n= ]', [{ type: 'x' }]],
  ['3a', 'two new<!--ins k3x9-->\n- <!--/k3x9-->‸', ['Backspace']],
  ['3b', 'two n[ew<!--ins k3x9-->\n- <!--/k3x9-->]', ['Backspace']],
];
it('probe', () => {
  for (const [name, doc, keys] of CASES) for (const tc of [true, false]) {
    let out: string;
    try {
      const r = runScript({ name, doc: doc + L, keys, tc, expect: {} } as never, { light: true });
      out = JSON.stringify(r.file.split('\n\n<!-- redlines')[0]) + ' ref=' + JSON.stringify(r.refusals);
    } catch (e) { out = 'ERR ' + (e as Error).message; }
    appendFileSync(process.env.ROWS_OUT!, `${name} tc=${tc}: ${out}\n`);
  }
}, 120000);
