// A www. address in tracked changes (format §3.1, rule 9): a marker right in front of `www.` would
// stop it being a link, since GitHub reads one only after white space, a delimiter or the start of a
// line. Text typed in front of one takes the whole address into the change, as the old refusal's
// words asked the person to do (#1601), and a change that leaves no address after its marker is
// written as it is.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { accept, reject } from './decide.ts';
import { inspectPlace } from './inline.ts';
import { ada, bodyOf, context } from './test-helpers.ts';
import { expectSound } from './oracle.ts';
import { fineEdit, trackedEdit } from './track.ts';
import { newestView } from './views.ts';
import type { TextChange } from './types.ts';

const IDS = ['k3x9', 'p7qd'];
const body = (text: string) => `${bodyOf(text).replace(/[\r\n]+$/, '')}\n`;
const edit = (text: string, change: TextChange): string =>
  applyChanges(text, fineEdit(text, change, context(ada, IDS)));
const rejected = (file: string) => body(applyChanges(file, reject(file, 'k3x9')));
const accepted = (file: string) => body(applyChanges(file, accept(file, 'k3x9')));

describe('a change right in front of a www. address (#1601)', () => {
  const text = 'see www.example.com now\n';
  const at = text.indexOf('www');

  it('takes the address into text typed in front of it', () => {
    for (const [insert, expected] of [
      ['x', 'see <!--sub k3x9 www.example.com-->xwww.example.com<!--/k3x9--> now\n'],
      // Typed with a space after it, the address stays a link in the new text and the old.
      ['the ', 'see <!--sub k3x9 www.example.com-->the www.example.com<!--/k3x9--> now\n'],
    ] as const) {
      const after = edit(text, { from: at, to: at, insert });
      expect(body(after), insert).toBe(expected);
      expect(rejected(after), insert).toBe(text);
      expect(accepted(after), insert).toBe(`see ${insert}www.example.com now\n`);
    }
  });

  it("writes a deletion of the address's first letter as it is: no address is left behind it", () => {
    const after = edit(text, { from: at, to: at + 1, insert: '' });
    expect(body(after)).toBe('see <!--del k3x9 w-->ww.example.com now\n');
    expect(rejected(after)).toBe(text);
  });

  it('starts a replacement that begins with an address in front of the space before it', () => {
    const after = edit(text, { from: at, to: at + 11, insert: 'www.other' });
    expect(body(after)).toBe('see<!--sub k3x9  www.example.com--> www.other.com<!--/k3x9--> now\n');
    expect(rejected(after)).toBe(text);
    expect(accepted(after)).toBe('see www.other.com now\n');
  });

  it('keeps the widening of the unit beside emphasis, in <www.…> and at the start of a text', () => {
    // The review of #1762: there a marker moved for the address or the shortcode could stand in a
    // delimiter run, after a `<`, or after a space that the file reads where the view has none. The
    // edit is written as before, a replacement of its unit, which reads alike in every order.
    for (const row of [
      ['## www.c.io. www.b.com **bold** see\n', 'm *', 'ab'],
      ['- [ ] **www.f.org** www.a.org/x *it*:tent:\n', ' *i', '*'],
      [':smile:b _www.h.org_ *www.g.org* **ab**:tent:\n', '* *', '*'],
      ['- [ ] x <www.k.org> y\n', 'www', 'w w'],
      // A space typed at the start of a heading's or a task item's text, in front of an address.
      // At a heading's it is left out (format §3.2, #1608): no view shows it, and nothing is
      // written.
      ['## www.b.com.\n', 'www', ' www', '## www.b.com.\n'],
      ['- [ ] www.b.com.\n', 'www', ' www'],
    ] as const) {
      const [text, old, insert] = row;
      const at = text.indexOf(old);
      const edit = { from: at, to: at + old.length, insert };
      const after = applyChanges(text, trackedEdit(text, edit, context(ada, IDS)));
      expectSound(text, after);
      expect(newestView(after).text, text).toBe(row[3] ?? applyChanges(text, [edit]));
    }
  });

  it('still refuses a marker there that has no text of a change next to it', () => {
    expect(inspectPlace(text, [], at)).toMatchObject({ kind: 'refuse' });
  });
});
