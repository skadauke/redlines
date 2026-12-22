// `refusedFor` probes Track Changes off to choose its words: a refusal there is a refusal of the
// block command, and any other error is a fault, thrown as it is (#2244 review; the TypeError it
// once swallowed was #2254's).
import { describe, expect, it } from 'vitest';
import { EditError } from './errors.ts';
import type { FormatOp } from './format-ops.ts';
import { parse } from './parse.ts';
import { refusedFor } from './table-widen.ts';
import { ada, context, file } from './test-helpers.ts';

const text = file('- a<!--ins b7c8-->Z<!--/b7c8--> b\n- c', { b7c8: 'bo' });
const parsed = parse(text);
const range = { from: 2, to: 3 };
const takenIn = [{ from: 0, to: text.indexOf('\n- c') + 4, insert: '' }];

describe('refusedFor', () => {
  it('turns a refusal of Track Changes off into the command’s refusal', () => {
    const op = { kind: 'indent', by: 7 } as unknown as FormatOp;
    expect(refusedFor(text, parsed, [range], op, context(ada), takenIn)).toBeInstanceOf(EditError);
  });

  it('throws any other error of the probe', () => {
    // The probe's first look at the command fails; refusedFor's own look after it would not.
    let looked = 0;
    const op = {
      get kind() {
        looked++;
        if (looked === 1) throw new TypeError('probe');
        return 'block';
      },
      to: 'ul',
    } as unknown as FormatOp;
    expect(() => refusedFor(text, parsed, [range], op, context(ada), takenIn)).toThrow(TypeError);
  });
});
