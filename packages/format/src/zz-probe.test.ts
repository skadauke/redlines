import { it } from 'vitest';
import { applyChanges } from './changes.ts';
import { expectSound } from './oracle.ts';
import { ada, context, file } from './test-helpers.ts';
import { trackedEdits } from './track.ts';
import { traceWidening } from './widen.ts';
import { newestView } from './views.ts';

const shapes: [string, { from: number; to: number; insert: string }][] = [
  ['> - one\n>     two', { from: 8, to: 8, insert: '\n' }],
  ['> 1. one\n> two\n>     three', { from: 10, to: 10, insert: '\n' }],
  ['> - one\n> two\n>     three', { from: 9, to: 9, insert: '\n' }],
  ['> - one\n>\n>   two\n>     three', { from: 10, to: 11, insert: '' }],
  ['> - one\n>\n>   1. two\n>     three', { from: 10, to: 11, insert: '' }],
  ['- a\n\n  > q\n  >     r', { from: 19, to: 19, insert: '\n' }],
  ['- a\n\n  > q\n  >     r', { from: 20, to: 20, insert: '\n' }],
  ['- a\n\n  > q\n  >     r\n- b', { from: 20, to: 20, insert: '\n' }],
];
it('probe', () => {
  traceWidening((why) => console.log('  why:', why));
  for (const [body, edit] of shapes) {
    const t = file(body);
    let out = '';
    try {
      out = applyChanges(t, trackedEdits(t, [edit], context(ada, ['k3x9', 'q2hw'])).changes);
      expectSound('x', out);
      console.log(JSON.stringify(body), '=>', JSON.stringify(out.replace(/\n<!-- redlines[^]*$/, '')), 'SOUND', JSON.stringify(newestView(out).text));
    } catch (e) {
      console.log(JSON.stringify(body), '=>', JSON.stringify(out.replace(/\n<!-- redlines[^]*$/, '')), 'BAD', String(e).split('\n')[0]!.slice(0, 200));
    }
  }
}, 120_000);
