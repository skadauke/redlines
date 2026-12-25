// #2284: a key in the code of a fenced block that no fence closes, in a list item or in a quote's
// item. With Track Changes on it was refused (the editor asked to make it without tracking): the
// replacement of the block held the closer inside the code. It is written as the top level writes
// it now: the replacement's new text closes the block, its closing fence behind the container's own
// prefix (format §3.5, §3.12).

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { rejectAll } from './decide.ts';
import { EditError } from './errors.ts';
import { expectWidened } from './oracle.ts';
import { parse } from './parse.ts';
import { ada, bo, bodyOf, context, file } from './test-helpers.ts';
import { trackedEdits } from './track.ts';
import { newestView } from './views.ts';

/** The body once every change is rejected. */
const back = (text: string) => bodyOf(applyChanges(text, rejectAll(text))).replace(/\s+$/, '');
const bodyNow = (text: string) => bodyOf(text).replace(/\s+$/, '');

/** Types `insert` after the first `l` of `let` as Ada, and checks the write. */
function typed(name: string, text: string, insert = 'x', own?: string): string {
  const at = text.indexOf('let') + 1;
  const result = trackedEdits(text, [{ from: at, to: at, insert }], context(ada, ['m2bd', 'n8fx']));
  return expectWidened(name, text, result.changes, own);
}

describe('#2284: a key in fenced code that no fence closes, in a container', () => {
  const shapes: [string, string, string][] = [
    ['an item', '- ```\n  let a = 1;\n', '  ```'],
    ['an ordered item', '1. ```\n   let a = 1;\n', '   ```'],
    ['a nested item', '- a\n  - ```\n    let a = 1;\n', '    ```'],
    ['an item in a quote', '> - ```\n>   let a = 1;\n', '>   ```'],
    ['an item, with ~~~', '- ~~~\n  let a = 1;\n', '  ~~~'],
    ['an item, two lines of code', '- ```\n  let a = 1;\n  let b = 2;\n', '  ```'],
    ['an item, a paragraph after', '- ```\n  let a = 1;\n\nAfter.\n', '  ```'],
  ];
  for (const [name, body, closing] of shapes) {
    it(`${name}: a replacement of the block that closes it`, () => {
      const text = file(body);
      const after = typed(name, text);
      expect(parse(after).marks.map((mark) => mark.kind)).toEqual(['sub']);
      const view = newestView(after).text;
      expect(view).toContain('lxet a = 1;');
      // The closing fence stands at the container's prefix, and nothing of the file is in the code.
      expect(view.split('\n')).toContain(closing);
      expect(back(after)).toBe(bodyNow(text));
    });
  }

  it('a nested item in a file with no ledger yet: the closer is not a block of the item', () => {
    const text = 'Intro that.\n\n- a\n  - ```\n    let a = 1;\n    let b = 2;\n';
    const after = typed('nested, no ledger', text);
    expect(parse(after).marks.map((mark) => mark.kind)).toEqual(['sub']);
    expect(newestView(after).text).toContain('    lxet a = 1;\n    let b = 2;\n    ```');
    expect(back(after)).toBe(text.replace(/\s+$/, ''));
  });

  it('in a CRLF file, with CRLF line breaks', () => {
    const text = file('- ```\n  let a = 1;\n').replace(/\n/g, '\r\n');
    const after = typed('crlf', text);
    expect(parse(after).marks.map((mark) => mark.kind)).toEqual(['sub']);
    expect(bodyOf(after)).toContain('  lxet a = 1;\r\n  ```\r\n');
    expect(bodyOf(after).replace(/\r\n/g, '')).not.toContain('\n');
    expect(back(after)).toBe(bodyNow(text));
  });

  it("keeps another person's change after the block as theirs", () => {
    const text = file('- ```\n  let a = 1;\n\nAfter <!--ins k3x9-->x<!--/k3x9-->.\n', {
      k3x9: 'bo',
    });
    const after = typed('theirs after', text);
    const marks = parse(after).marks;
    expect(marks.find((mark) => mark.id === 'k3x9')?.entry.by).toBe('bo');
    expect(marks.filter((mark) => mark.entry.by === 'ada').map((mark) => mark.kind)).toEqual([
      'sub',
    ]);
    expect(back(after)).toBe(bodyNow(text).replace('<!--ins k3x9-->x<!--/k3x9-->', ''));
  });

  /** The file after `who` typed a line of code under an item's fence that nothing closes: a
   * pending replacement of the block that closes it. */
  function codeTypedBy(who: typeof ada): string {
    const start = file('Intro.\n\n- ```\n');
    const at = start.indexOf('```') + 3;
    const done = trackedEdits(
      start,
      [{ from: at, to: at, insert: '\n  let a = 1;' }],
      context(who, ['b2cd']),
    );
    return applyChanges(start, done.changes);
  }

  it("folds the author's own pending change of the block into the replacement", () => {
    const text = codeTypedBy(ada);
    expect(parse(text).marks.map((mark) => mark.kind)).toEqual(['sub']);
    const after = typed('own block', text, 'x', 'ada');
    expect(parse(after).marks.map((mark) => mark.id)).toEqual(['m2bd']);
    expect(newestView(after).text).toContain('- ```\n  lxet a = 1;\n  ```');
    // Rejecting it gives the file before either key: the fence alone.
    expect(back(after)).toBe('Intro.\n\n- ```');
  });

  it("writes inside another person's pending replacement of the block, which stays theirs", () => {
    const text = codeTypedBy(bo);
    const at = text.indexOf('let') + 1;
    const result = trackedEdits(text, [{ from: at, to: at, insert: 'x' }], context(ada, ['n8fx']));
    const after = expectWidened('their block', text, result.changes);
    const marks = parse(after).marks;
    expect(marks.find((mark) => mark.id === 'b2cd')?.entry.by).toBe('bo');
    expect(marks.find((mark) => mark.id === 'n8fx')?.entry.by).toBe('ada');
    expect(newestView(after).text).toContain('- ```\n  lxet a = 1;\n  ```');
  });

  /** The words of the refusal that the editor asks with, or '' where the key was written. */
  function refused(text: string, from: number, insert: string): string {
    try {
      trackedEdits(text, [{ from, to: from, insert }], context(ada, ['n8fx']));
      return '';
    } catch (error) {
      expect(error).toBeInstanceOf(EditError);
      return (error as Error).message;
    }
  }

  it('asks where the fence is at the top level, which holds the ledger (§3.5)', () => {
    for (const body of [
      '```\nlet a = 1;\n',
      '```\nlet a = 1;\n\nAfter that.\n',
      '  ~~~\n  let a = 1;\n',
    ]) {
      const text = file(body);
      expect(refused(text, text.indexOf('let') + 1, 'x')).not.toBe('');
    }
  });

  it("asks where another person's pending change is in what the replacement would take in", () => {
    for (const body of [
      '- a<!--ins k3x9-->q<!--/k3x9-->\n- ```\n  let a = 1;\n',
      '- a<!--ins k3x9-->q<!--/k3x9-->\n\n- ```\n  let a = 1;\n',
      '> a<!--ins k3x9-->q<!--/k3x9-->\n>\n> - ```\n>   let a = 1;\n',
      '- a<!--ins k3x9-->q<!--/k3x9-->\n  - ```\n    let a = 1;\n\nAfter that.\n',
    ]) {
      const text = file(body, { k3x9: 'bo' });
      expect(refused(text, text.indexOf('let') + 1, 'x')).not.toBe('');
    }
  });

  it('asks where the edit ends the code, or opens another fence: the rest would read otherwise', () => {
    const text = file('- ```\n  let a = 1;\n  let b = 2;\n\nAfter that.\n');
    expect(refused(text, text.indexOf('let b') + 4, 'qz\n```')).not.toBe('');
  });

  it("asks inside another person's pending change that holds the unit", () => {
    const text = file(
      'Intro that.\n\n<!--sub k3x9 After that.-->\n\n- a\n\n- ```\n  let a = 1;\n\nAfter that.<!--/k3x9-->\n',
      { k3x9: 'bo' },
    );
    expect(refused(text, text.indexOf('let') + 1, 'x')).not.toBe('');
  });

  for (const eol of ['\n', '\r\n']) {
    it(`a nested item inside another person's pending change: written in it, the block left open (${JSON.stringify(eol)})`, () => {
      const text = file(
        'Intro that.\n\n<!--sub k3x9 After that.-->\n\n- a\n  - ```\n    let a = 1;\n    let b = 2;\n    let c = 3;\n\nAfter that.<!--/k3x9-->\n',
        { k3x9: 'bo' },
      ).replace(/\n/g, eol);
      const at = text.indexOf('```') + 3;
      const result = trackedEdits(
        text,
        [{ from: at, to: at, insert: 'x' }],
        context(ada, ['n8fx']),
      );
      const after = expectWidened('nested, theirs around', text, result.changes);
      const marks = parse(after).marks;
      expect(marks.find((mark) => mark.id === 'k3x9')?.entry.by).toBe('bo');
      expect(marks.find((mark) => mark.id === 'n8fx')?.entry.by).toBe('ada');
      const view = newestView(after).text.replace(/\r\n/g, '\n');
      expect(view).toContain('  - ```x\n    let a = 1;');
      // Their change holds the list: the fence is left as it was, open.
      expect(view.match(/```/g)).toHaveLength(1);
    });
  }

  it("a key in the fence's info string closes the same block", () => {
    const text = file('- ```js\n  let a = 1;\n');
    const at = text.indexOf('js') + 2;
    const result = trackedEdits(
      text,
      [{ from: at - 1, to: at, insert: '' }],
      context(ada, ['n8fx']),
    );
    const after = expectWidened('info string', text, result.changes);
    expect(newestView(after).text).toContain('- ```j\n  let a = 1;\n  ```');
    expect(back(after)).toBe(bodyNow(text));
  });

  it('an item whose bullet a tab follows', () => {
    const text = file('-\t```\n\tlet a = 1;\n');
    const after = typed('tab', text);
    expect(parse(after).marks.map((mark) => mark.kind)).toEqual(['sub']);
    expect(newestView(after).text).toContain('lxet a = 1;');
    expect(back(after)).toBe(bodyNow(text));
  });

  it('a key that closes the code itself: one closing fence, the one typed', () => {
    const text = file('- ```\n  let a = 1;\n');
    const at = text.indexOf('1;') + 2;
    const result = trackedEdits(
      text,
      [{ from: at, to: at, insert: '\n  ```' }],
      context(ada, ['n8fx']),
    );
    const after = expectWidened('typed fence', text, result.changes);
    const view = newestView(after).text;
    expect(view).toContain('- ```\n  let a = 1;\n  ```\n');
    expect(view.match(/```/g)).toHaveLength(2);
    expect(back(after)).toBe(bodyNow(text));
  });

  it('a second key in an item in a quote: both are written, and rejecting them gives the file', () => {
    const text = file('> - ```\n>   let a = 1;\n');
    const once = typed('quote, first key', text);
    const at = once.indexOf('lxet') + 2;
    const result = trackedEdits(once, [{ from: at, to: at, insert: 'y' }], context(ada, ['p3qz']));
    // Written as one substitution of the item's old text by its new, which takes in the first
    // key's own (#2323): rejecting it gives the file before both keys.
    const twice = expectWidened('quote, second key', once, result.changes, 'ada');
    expect(parse(twice).marks.map((mark) => mark.kind)).toEqual(['sub']);
    expect(newestView(twice).text).toContain('>   lxyet a = 1;\n>   ```');
    expect(back(twice)).toBe(bodyNow(text));
  });
});
