import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { reject } from './decide.ts';
import { EditError } from './errors.ts';
import { expectSound, readsAsNewest } from './oracle.ts';
import { encodePayload } from './payload.ts';
import { parse } from './parse.ts';
import { newestView, originalView, reviewView, threadEntries } from './views.ts';

const fixture = readFileSync(new URL('./fixtures/launch-plan.md', import.meta.url), 'utf8');

const LEDGER_HEAD = '<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada}\nmarks:\n';

/** A file whose ledger gives every id in `ids` to Ada, plus the YAML in `more`. */
function file(body: string, ids: string[], more = ''): string {
  const entries = ids.map((id) => `  ${id}: {by: ada, at: 2026-10-13T22:30Z}\n`).join('');
  return `${body}\n\n${LEDGER_HEAD}${entries}${more}-->\n`;
}

describe('newestView', () => {
  it('accepts every change and drops the ledger', () => {
    expect(newestView(fixture).text).toBe(
      '# Launch plan\n\nWe will ship the new importer in April, after the security review.\n',
    );
  });

  it('keeps a plain file as it is', () => {
    const plain = '# Notes\r\n\r\nSee <!-- TODO --> here.\r\n';
    const view = newestView(plain);
    expect(view.text).toBe(plain);
    expect(view.map.toSource(5)).toBe(5);
    expect(view.map.fromSource(5)).toBe(5);
  });

  it('keeps the content of marks it has no decisions for, and hides their markers', () => {
    const text = file(
      'a <!--fmt m2bd +mark-->==b==<!--/m2bd--> c\n\nd <!--hl h4kz-->e<!--/h4kz--> | <!--ins k3x9 row--> f |',
      ['m2bd', 'h4kz', 'k3x9'],
    );
    expect(newestView(text).text).toBe('a ==b== c\n\nd e |  f |\n');
    expect(originalView(text).text).toBe('a ==b== c\n\nd e |  f |\n');
  });

  it('takes the break out of the original view, where a split put it (format §3.4)', () => {
    const cases: [string, string, string][] = [
      ['First.<!--split s3vb-->\n\nSecond.', 'First.\n\nSecond.\n', 'First.Second.\n'],
      ['- one<!--split s3vb-->\n- two', '- one\n- two\n', '- onetwo\n'],
      ['> one<!--split s3vb-->\n>\n> two', '> one\n>\n> two\n', '> onetwo\n'],
      ['A<!--split s3vb-->\n\n## Heading', 'A\n\n## Heading\n', 'AHeading\n'],
      ['one<!--split s3vb-->\n two', 'one\n two\n', 'one two\n'],
    ];
    for (const [body, newest, original] of cases) {
      const text = file(body, ['s3vb']);
      expect(newestView(text).text, body).toBe(newest);
      expect(originalView(text).text, body).toBe(original);
    }
  });

  it('takes the break out with the file’s line breaks', () => {
    const text = file('One<!--split s3vb-->\n\nTwo', ['s3vb']).replaceAll('\n', '\r\n');
    expect(originalView(text).text).toBe('OneTwo\r\n');
  });

  it('leaves what looks like a marker in code alone', () => {
    const text =
      'Use `<!--ins k3x9-->x<!--/k3x9-->` like this:\n\n```\n<!--del w8nn gone-->\n```\n';
    expect(newestView(text).text).toBe(text);
    expect(originalView(text).text).toBe(text);
    expect(reviewView(text)).toBe(text);
  });

  it('leaves a comment anchor without a thread in the text', () => {
    const text = 'a <!--cmt c8d2-->b<!--/c8d2-->\n';
    expect(newestView(text).text).toBe(text);
    expect(originalView(text).text).toBe(text);
  });

  it('maps positions', () => {
    const newest = newestView(fixture);
    for (let i = 0; i < newest.text.length; i++) {
      expect(newest.text[i]).toBe(fixture[newest.map.toSource(i)]);
      expect(newest.map.fromSource(newest.map.toSource(i))).toBe(i);
    }
    expect(newest.map.toSource(newest.text.length)).toBe(fixture.length);
    expect(newest.map.fromSource(fixture.length)).toBe(newest.text.length);
  });

  it('maps positions with assoc', () => {
    const newest = newestView(fixture);
    const at = newest.text.indexOf('importer');
    const closer = fixture.indexOf('<!--/k3x9-->');
    expect(newest.map.toSource(at, -1)).toBe(closer);
    expect(newest.map.toSource(at, 1)).toBe(fixture.indexOf('importer'));
    expect(newest.map.toSource(at)).toBe(fixture.indexOf('importer'));
  });

  it('maps a position inside a marker to the visible text before it', () => {
    const newest = newestView(fixture);
    const closer = fixture.indexOf('<!--/k3x9-->');
    const at = newest.text.indexOf('importer');
    expect(newest.map.fromSource(closer)).toBe(at);
    expect(newest.map.fromSource(closer + 4)).toBe(at);
    expect(newest.map.fromSource(closer + '<!--/k3x9-->'.length)).toBe(at);
  });

  it('maps across adjacent hidden markers as one stretch', () => {
    const text = file('a<!--ins k3x9-->b<!--/k3x9--><!--ins w8nn-->c<!--/w8nn-->d', [
      'k3x9',
      'w8nn',
    ]);
    const newest = newestView(text);
    expect(newest.text).toBe('abcd\n');
    expect(newest.map.toSource(2, -1)).toBe(text.indexOf('<!--/k3x9-->'));
    expect(newest.map.toSource(2, 1)).toBe(text.indexOf('c<!--/w8nn-->'));
  });

  it('counts UTF-16 offsets', () => {
    const text = file('😀 <!--ins k3x9-->x<!--/k3x9--> é', ['k3x9']);
    const newest = newestView(text);
    expect(newest.text).toBe('😀 x é\n');
    expect(newest.map.toSource(3)).toBe(text.indexOf('-->x<') + 3);
    expect(newest.map.fromSource(text.indexOf('é'))).toBe(newest.text.indexOf('é'));
  });
});

describe('an item whose text a pending deletion empties (#1445)', () => {
  const text = file('## Outdent\n\n- Alpha\n  - Beta\n  - <!--del c8hx Gamma-->\n\n## Owners', [
    'c8hx',
  ]);

  it('is an empty item that ends at the blank line, and the heading after it stays a heading', () => {
    expect(newestView(text).text).toBe('## Outdent\n\n- Alpha\n  - Beta\n  - \n\n## Owners\n');
    expect(originalView(text).text).toBe(
      '## Outdent\n\n- Alpha\n  - Beta\n  - Gamma\n\n## Owners\n',
    );
  });

  it('reads as its newest view (micromark), and so does every order of deciding it', () => {
    expect(readsAsNewest(text)).toBe(true);
    expectSound('the emptied item', text);
    // The next item of a loose list, which the blank line makes loose, the same.
    expectSound(
      'the emptied loose item',
      file('- One\n- <!--del c8hx Two-->\n\n- Three', ['c8hx']),
    );
  });

  it('ends at the next line without a blank line, where that line is outside the item (#1508)', () => {
    // The marker's line is an HTML block, which takes no lazy line: a line without the item's
    // whole prefix is no text of it, blank line or not.
    for (const [label, body, newest] of [
      ['the next item', '- One\n- <!--del c8hx Two-->\n- Three', '- One\n- \n- Three\n'],
      [
        'a heading under the list',
        '- Alpha\n  - Beta\n  - <!--del c8hx Gamma-->\n## Owners',
        '- Alpha\n  - Beta\n  - \n## Owners\n',
      ],
      ['a numbered list', '1. One\n2. <!--del c8hx Two-->\n3. Three', '1. One\n2. \n3. Three\n'],
      ['in a quote', '> - One\n> - <!--del c8hx Two-->\n> - Three', '> - One\n> - \n> - Three\n'],
      ['text at the margin', '- One\n- <!--del c8hx Two-->\nThree', '- One\n- \nThree\n'],
      ['CRLF', '- One\r\n- <!--del c8hx Two-->\r\n- Three', '- One\r\n- \r\n- Three\n'],
      [
        'two emptied items',
        '- One\n- <!--del c8hx Two-->\n- <!--del c8hz Three-->\n- Four',
        '- One\n- \n- \n- Four\n',
      ],
    ] as const) {
      const text = file(body, ['c8hx', 'c8hz']);
      expect(newestView(text).text, label).toBe(newest);
      expect(readsAsNewest(text), label).toBe(true);
      expectSound(label, text);
    }
    // The item's own text, with its whole prefix, is still the opener's: it comes up to the bullet.
    const own = file('- One\n- <!--del c8hx Two -->\n  Three', ['c8hx']);
    expect(newestView(own).text).toBe('- One\n- Three\n');
    expectSound('the item’s own text', own);
  });

  it('still carries the next line of a first item right under a line of text (#1509)', () => {
    // Markdown has no empty item there (an empty bullet is the underline of the text above), so
    // the line after the marker is read as the item's text, as it was before #1508, and a
    // decision that would leave such an item empty is refused (a marker would be left alone on
    // its line before a carrier), as it was. Files the Epic wrote, found by the review of #1523:
    // with the rule of #1508 alone, a decision on each wrote a file that reads otherwise.
    const rejected = file(
      '- Alpha\n  - <!--ins bbbb-->\n    new <!--/bbbb--><!--del kzzz Beta-->\n  - Gamma\n## Owners',
      ['bbbb', 'kzzz'],
    );
    expect(() => reject(rejected, 'bbbb')).toThrow(EditError);
    for (const [body, ids] of [
      [
        'Intro.\r\n- <!--ins kzzz-->\r\n  new <!--/kzzz--><!--del kttt Two-->\r\n- Three<!--ins bbbb--><!--split bccc-->\r\nx<!--/bbbb-->',
        ['kzzz', 'kttt', 'bbbb', 'bccc'],
      ],
      [
        '- Alpha\n  - <!--del kzzz Beta-->\n    <!--del bbbb \\n  - -->\n    <!--del kttt Gamm-->\n    a\n\n## Owners',
        ['kzzz', 'bbbb', 'kttt'],
      ],
      [
        '- <!--del kzzz On-->\n  e\n- Two\n  - <!--ins bbbb-->\n    new <!--/bbbb--><!--del kttt Sub-->\n- Three',
        ['kzzz', 'bbbb', 'kttt'],
      ],
      [
        '- Alpha\n  - <!--del kzzz Beta-->\n    <!--del bbbb \\n  - -->\n    Gamma\n## Owners',
        ['kzzz', 'bbbb'],
      ],
      [
        '- Alpha\n  - <!--ins bbbb-->\n    new <!--/bbbb--><!--del kzzz Beta-->\n  - Gamma\n## Owners',
        ['bbbb', 'kzzz'],
      ],
      [
        '1. Alpha\n   1. <!--del k3x9 Gamma-->\n      <!--ins bbbb-->\n       zz<!--/bbbb-->\n   2. Eps',
        ['k3x9', 'bbbb'],
      ],
      [
        '> 1. Alpha\n>    * <!--del k3x9 Gamma-->\n>      <!--ins bbbb-->\n>       zz<!--/bbbb-->\n> 2. Beta',
        ['k3x9', 'bbbb'],
      ],
      [
        '> - [ ] Alpha\n>   1. <!--del k3x9 Gamma-->\n>      <!--ins bbbb-->\n>       zz<!--/bbbb-->\n>   2. Eps',
        ['k3x9', 'bbbb'],
      ],
    ] as const) {
      expectSound(body, file(body, [...ids]));
    }
  }, 60_000);

  it('counts a tab of the block after it to the next stop of four, as CommonMark does', () => {
    // `\tThree.` is in the item (its text starts at column 2): it is the item's text, as it was.
    const tab = file('- One\n\n- <!--del c8hx Two-->\n\n\tThree.', ['c8hx']);
    expect(readsAsNewest(tab)).toBe(true);
    expectSound('a tab-indented paragraph', tab);
    const fence = file('- One\n\n- <!--del c8hx Two-->\n\n\t```\n\tcode\n\t```', ['c8hx']);
    expectSound('a tab-indented fence', fence);
  });
});

describe('originalView', () => {
  it('shows the text before formatting, and newestView the text after', () => {
    const inline = file(
      'Plain <!--fmt m2bd +bold-->**text**<!--/m2bd--> and <!--fmt n8fx -italic-->more<!--/n8fx--> here.',
      ['m2bd', 'n8fx'],
    );
    expect(originalView(inline).text).toBe('Plain text and *more* here.\n');
    expect(newestView(inline).text).toBe('Plain **text** and more here.\n');
    const heading = file('<!--fmt q2hw was=p-->\n\n## A heading<!--/q2hw-->', ['q2hw']);
    expect(originalView(heading).text).toBe('A heading\n');
    expect(newestView(heading).text).toBe('## A heading\n');
    // The old syntax as it was written, the old indentation, and the old box.
    const numbered = file('- <!--fmt q2hw was=ol=3.\\x20-->\n  An item<!--/q2hw-->', ['q2hw']);
    expect(originalView(numbered).text).toBe('3. An item\n');
    const indented = file('- a\n  - <!--fmt q2hw was=indent=0-->\n    b<!--/q2hw-->', ['q2hw']);
    expect(originalView(indented).text).toBe('- a\n- b\n');
    const box = file('- [x] Buy milk<!--fmt q2hw +check-->', ['q2hw']);
    expect(originalView(box).text).toBe('- [ ] Buy milk\n');
    expect(newestView(box).text).toBe('- [x] Buy milk\n');
  });

  it('brings deleted text back unformatted, and drops a format inside an insertion', () => {
    const text = file(
      'Some <!--fmt m2bd +bold-->**big <!--del k3x9 old -->deal**<!--/m2bd--> and <!--ins n8fx-->new <!--fmt p7qd +italic-->*word*<!--/p7qd--> <!--/n8fx-->text.',
      ['m2bd', 'k3x9', 'n8fx', 'p7qd'],
    );
    expect(originalView(text).text).toBe('Some big old deal and text.\n');
    const view = originalView(text);
    // Positions map through the syntax it takes away.
    expect(view.text.slice(view.map.fromSource(text.indexOf('deal')))).toMatch(/^deal and/);
  });

  it('rejects every change and drops the ledger', () => {
    expect(originalView(fixture).text).toBe(
      '# Launch plan\n\nWe will ship the importer in March, after the security review. The old exporter stays as it is.\n',
    );
  });

  it('drops everything inside an insertion, including other people’s deletions', () => {
    const text = file('The <!--ins k3x9-->shiny <!--del b4rt very -->new <!--/k3x9-->importer', [
      'k3x9',
      'b4rt',
    ]);
    expect(originalView(text).text).toBe('The importer\n');
    expect(newestView(text).text).toBe('The shiny new importer\n');
  });

  it('restores the old text of a substitution, whatever sits inside the new text', () => {
    const text = file('In <!--sub p7qd March-->April <!--del b4rt early -->or May<!--/p7qd-->.', [
      'p7qd',
      'b4rt',
    ]);
    expect(originalView(text).text).toBe('In March.\n');
    expect(newestView(text).text).toBe('In April or May.\n');
  });

  it('joins a deletion split around another mark', () => {
    const text = file(
      'Ship <!--del b4rt the old --><!--del c2zf legacy --><!--del b4rt exporter -->now.',
      ['b4rt', 'c2zf'],
    );
    expect(originalView(text).text).toBe('Ship the old legacy exporter now.\n');
    expect(newestView(text).text).toBe('Ship now.\n');
  });

  it('decodes payload escapes', () => {
    const text = file('a<!--del k3x9 x\\ny-\\-z\\x60-->b', ['k3x9']);
    expect(originalView(text).text).toBe('ax\ny--z`b\n');
  });

  it('restores deleted text with emoji, combining characters and line breaks', () => {
    const deleted = 'caf\u00e9 e\u0301 😀\r\n-- `x` | {{y}}\\';
    const text = file(`a <!--del k3x9 ${encodePayload(deleted)}-->b`, ['k3x9']);
    expect(originalView(text).text).toBe(`a ${deleted.replace('\r\n', '\n')}b\n`);
    expect(reviewView(text)).toContain(`{--${deleted.replace('\r\n', '\n')}--}[k3x9 ada]b`);
    const newest = newestView(text);
    expect(newest.text).toBe('a b\n');
    expect(newest.map.toSource(2)).toBe(text.indexOf('b\n\n'));
  });

  it('maps positions around unchanged text', () => {
    const original = originalView(fixture);
    for (const word of ['importer', 'security', 'Launch']) {
      const at = original.text.indexOf(word);
      expect(original.map.toSource(at)).toBe(fixture.indexOf(word));
      expect(original.map.fromSource(fixture.indexOf(word))).toBe(at);
    }
  });

  it('maps restored text as one stretch', () => {
    const text = file('Keep <!--del k3x9 old -->tail', ['k3x9']);
    const original = originalView(text);
    expect(original.text).toBe('Keep old tail\n');
    const marker = text.indexOf('<!--del');
    const markerEnd = text.indexOf('tail');
    // A position in the restored text is before the marker or after it.
    expect(original.map.toSource(7, -1)).toBe(marker);
    expect(original.map.toSource(7, 1)).toBe(markerEnd);
    expect(original.map.fromSource(marker)).toBe(5);
    expect(original.map.fromSource(markerEnd)).toBe(9);
    expect(original.map.toSource(9)).toBe(markerEnd);
  });
});

describe('reviewView', () => {
  it('shows pending changes in CriticMarkup, each with its id and author', () => {
    expect(reviewView(fixture)).toBe(
      '# Launch plan\n\nWe will ship the {++new ++}[k3x9 ada]importer in {~~March~>April~~}[p7qd claude-ada], after the {==security review==}{>>[c8d2 bo] Who signs off on the security review?<<}.{-- The old exporter stays as it is.--}[w2rf bo]\n',
    );
  });

  it('shows highlights, point comments and nested changes', () => {
    const text = file(
      'A <!--hl h4kz-->b<!--/h4kz--> c<!--cmt c9qf--> d <!--ins k3x9-->e <!--del b4rt f -->g<!--/k3x9-->',
      ['h4kz', 'k3x9', 'b4rt'],
      'comments:\n  c9qf:\n    by: ada\n    at: 2026-10-13T22:30Z\n    text: |-\n      Why?\n',
    );
    expect(reviewView(text)).toBe(
      'A {==b==}[h4kz ada] c{>>[c9qf ada] Why?<<} d {++e {--f --}[b4rt ada]g++}[k3x9 ada]\n',
    );
  });

  it('shows each segment of a split mark', () => {
    const text = file(
      'The <!--ins k3x9-->shiny <!--/k3x9--><!--ins w8nn-->and fast <!--/w8nn--><!--ins k3x9-->importer<!--/k3x9-->',
      ['k3x9', 'w8nn'],
    );
    expect(reviewView(text)).toBe(
      'The {++shiny ++}[k3x9 ada]{++and fast ++}[w8nn ada]{++importer++}[k3x9 ada]\n',
    );
  });

  it('shows the comment of a range in several segments once, after the last', () => {
    const text = file(
      '<!--cmt c8d2-->One<!--/c8d2--> and <!--cmt c8d2-->two<!--/c8d2-->',
      [],
      'comments:\n  c8d2:\n    by: ada\n    at: 2026-10-13T22:30Z\n    text: |-\n      Why?\n',
    );
    expect(reviewView(text)).toBe('{==One==} and {==two==}{>>[c8d2 ada] Why?<<}\n');
  });

  it('hides the markers of marks it has no notation for', () => {
    const text = file('a **b** c<!--split s3vb-->', ['s3vb']);
    expect(reviewView(text)).toBe('a **b** c\n');
  });

  it('shows a format change it can not decide as its text, and nested ones in one note', () => {
    const kept = file('a <!--fmt m2bd +mark-->==b==<!--/m2bd--> c', ['m2bd']);
    expect(reviewView(kept)).toBe('a ==b== c\n');
    const nested = file(
      'a <!--fmt m2bd +bold--><!--fmt n8fx +italic-->***b***<!--/n8fx--><!--/m2bd--> c',
      ['m2bd', 'n8fx'],
    );
    expect(reviewView(nested)).toBe(
      'a {==***b***==}{>>[m2bd ada] Formatted: +bold; [n8fx ada] Formatted: +italic<<} c\n',
    );
  });

  it('names every format change on each segment it is in, once, at any depth', () => {
    // Bold on "alpha beta", then italic on "beta gamma": the italic outside the bold is named too.
    const crossing = file(
      '<!--fmt m2bd +bold-->\n\n**alpha <!--fmt n8fx +italic-->*beta*<!--/n8fx-->**<!--/m2bd--> ' +
        '<!--fmt n8fx +italic-->*gamma*<!--/n8fx--> delta',
      ['m2bd', 'n8fx'],
    );
    expect(reviewView(crossing)).toBe(
      '{==**alpha *beta***==}{>>[m2bd ada] Formatted: +bold; [n8fx ada] Formatted: +italic<<} ' +
        '{==*gamma*==}{>>[n8fx ada] Formatted: +italic<<} delta\n',
    );
    // Italic first, then bold: the bold before the italic, and the bold in it.
    const after = file(
      '<!--fmt m2bd +bold-->\n\n**alpha**<!--/m2bd--> <!--fmt n8fx +italic-->*<!--fmt m2bd +bold-->' +
        '**beta**<!--/m2bd--> gamma*<!--/n8fx--> delta',
      ['m2bd', 'n8fx'],
    );
    expect(reviewView(after)).toBe(
      '{==**alpha**==}{>>[m2bd ada] Formatted: +bold<<} ' +
        '{==***beta** gamma*==}{>>[n8fx ada] Formatted: +italic; [m2bd ada] Formatted: +bold<<} delta\n',
    );
    // A bold word, then a link around more.
    const link = file(
      'see <!--fmt q2hw +link-->[alpha](https://x.example/)<!--/q2hw--> <!--fmt m2bd +bold-->' +
        '<!--fmt q2hw +link-->[**beta**](https://x.example/)<!--/q2hw--><!--/m2bd--> now',
      ['q2hw', 'm2bd'],
    );
    expect(reviewView(link)).toBe(
      'see {==[alpha](https://x.example/)==}{>>[q2hw ada] Formatted: +link<<} ' +
        '{==[**beta**](https://x.example/)==}{>>[m2bd ada] Formatted: +bold; [q2hw ada] Formatted: +link<<} now\n',
    );
    // Three levels: the strike inside the italic inside the bold.
    const deep = file(
      '<!--fmt n8fx +italic-->*a*<!--/n8fx--> <!--fmt m2bd +bold-->**b <!--fmt n8fx +italic-->*' +
        '<!--fmt p7qd +strike-->~~c~~<!--/p7qd-->*<!--/n8fx--> d**<!--/m2bd--> e',
      ['n8fx', 'm2bd', 'p7qd'],
    );
    expect(reviewView(deep)).toBe(
      '{==*a*==}{>>[n8fx ada] Formatted: +italic<<} {==**b *~~c~~* d**==}{>>[m2bd ada] Formatted: ' +
        '+bold; [n8fx ada] Formatted: +italic; [p7qd ada] Formatted: +strike<<} e\n',
    );
    // A change held in one segment of another is named there only, and once.
    const twice = file(
      'x <!--fmt m2bd +bold-->**a <!--fmt n8fx +italic-->*b*<!--/n8fx--> <!--fmt n8fx +italic-->*c*' +
        '<!--/n8fx-->**<!--/m2bd--> y <!--fmt m2bd +bold-->**d**<!--/m2bd--> z',
      ['m2bd', 'n8fx'],
    );
    expect(reviewView(twice)).toBe(
      'x {==**a *b* *c***==}{>>[m2bd ada] Formatted: +bold; [n8fx ada] Formatted: +italic<<} ' +
        'y {==**d**==}{>>[m2bd ada] Formatted: +bold<<} z\n',
    );
  });

  it('names no format change that has only its syntax left', () => {
    const bold = file('Some <!--fmt m2bd +bold-->****<!--/m2bd--> here.', ['m2bd']);
    expect(reviewView(bold)).toBe('Some **** here.\n');
    const link = file('see <!--fmt m2bd +link-->[](https://x.example/)<!--/m2bd--> now', ['m2bd']);
    expect(reviewView(link)).toBe('see [](https://x.example/) now\n');
    const code = file('see <!--fmt m2bd +code-->``<!--/m2bd--> now', ['m2bd']);
    expect(reviewView(code)).toBe('see `` now\n');
    // A backtick is text to a change that isn't code.
    const tick = file('see <!--fmt m2bd +bold-->**`**<!--/m2bd--> now', ['m2bd']);
    expect(reviewView(tick)).toBe('see {==**`**==}{>>[m2bd ada] Formatted: +bold<<} now\n');
    // While a deletion in it is pending, it still has text.
    const pending = file(
      'see <!--fmt m2bd +link-->[<!--del k3x9 alpha-->](https://x.example/)<!--/m2bd--> now',
      ['m2bd', 'k3x9'],
    );
    expect(reviewView(pending)).toBe(
      'see {==[{--alpha--}[k3x9 ada]](https://x.example/)==}{>>[m2bd ada] Formatted: +link<<} now\n',
    );
  });

  it('names format changes, by the operations that rejecting undoes', () => {
    const text = file(
      'a <!--fmt m2bd +bold-->**b**<!--/m2bd--> c\n\n<!--fmt q2hw was=p-->\n\n## Head<!--/q2hw-->\n\n- [x] Buy<!--fmt n8fx +check-->',
      ['m2bd', 'q2hw', 'n8fx'],
    );
    expect(reviewView(text)).toBe(
      'a {==**b**==}{>>[m2bd ada] Formatted: +bold<<} c\n\n## Head{>>[q2hw ada] Formatted: was=p<<}\n\n- [x] Buy{>>[n8fx ada] Formatted: +check<<}\n',
    );
  });

  it('shows an unknown author for a mark without a ledger entry', () => {
    expect(reviewView('a <!--ins k3x9-->b<!--/k3x9-->\n')).toBe('a {++b++}[k3x9 unknown]\n');
  });

  it('shows replies', () => {
    const text = file(
      '<!--cmt c8d2-->One<!--/c8d2--> and <!--cmt c9qf-->two<!--/c9qf--> and three<!--cmt d2bc--> end',
      [],
      'comments:\n  c8d2:\n    by: ada\n    at: 2026-10-13T22:30Z\n    replies:\n      - id: r5tw\n        by: bo\n        at: 2026-10-14T09:00Z\n        text: |-\n          Because.\n      - id: r6xy\n        by: ada\n        at: 2026-10-14T10:00Z\n        text: |-\n          Ok.\n    text: |-\n      Why?\n  c9qf:\n    by: ada\n    at: 2026-10-13T22:30Z\n    text: |-\n      Alone.\n  d2bc:\n    by: bo\n    at: 2026-10-13T22:30Z\n    replies:\n      - id: r7za\n        by: ada\n        at: 2026-10-14T10:00Z\n        text: |-\n          Yes.\n    text: |-\n      Here?\n',
    );
    expect(reviewView(text)).toBe(
      '{==One==}{>>[c8d2 ada] Why?<<}{>>[c8d2 bo] Because.<<}{>>[c8d2 ada] Ok.<<} and {==two==}{>>[c9qf ada] Alone.<<} and three{>>[d2bc bo] Here?<<}{>>[d2bc ada] Yes.<<} end\n',
    );
  });
});

describe('reviewView of a resolved thread', () => {
  const body = '<!--cmt c8d2-->One<!--/c8d2--> and <!--cmt c9qf-->two<!--/c9qf-->';
  const ledger =
    'comments:\n  c8d2:\n    by: ada\n    at: 2026-10-13T22:30Z\n    resolved: bo 2026-10-14T11:00Z\n    replies:\n      - id: r5tw\n        by: bo\n        at: 2026-10-14T09:00Z\n        text: |-\n          Because.\n    text: |-\n      Why?\n  c9qf:\n    by: ada\n    at: 2026-10-13T22:30Z\n    text: |-\n      Alone.\n';

  it('ends the thread with who resolved it and when, after the replies', () => {
    expect(reviewView(file(body, [], ledger))).toBe(
      '{==One==}{>>[c8d2 ada] Why?<<}{>>[c8d2 bo] Because.<<}{>>[c8d2 bo] Resolved: 2026-10-14T11:00Z<<} and {==two==}{>>[c9qf ada] Alone.<<}\n',
    );
  });

  it('marks a resolved thread that has no reply, and one whose range is a point', () => {
    const point = file(
      'a<!--cmt d2bc-->b',
      [],
      'comments:\n  d2bc:\n    by: bo\n    at: 2026-10-13T22:30Z\n    resolved: ada 2026-10-14T11:00Z\n    text: |-\n      Here?\n',
    );
    expect(reviewView(point)).toBe(
      'a{>>[d2bc bo] Here?<<}{>>[d2bc ada] Resolved: 2026-10-14T11:00Z<<}b\n',
    );
  });
});

describe('threadEntries', () => {
  const text = file(
    '<!--cmt c8d2-->One<!--/c8d2-->',
    [],
    'comments:\n  c8d2:\n    by: ada\n    at: 2026-10-13T22:30Z\n    replies:\n      - id: r5tw\n        by: bo\n        at: 2026-10-14T09:00Z\n        text: |-\n          Because.\n    text: |-\n      Why?\n',
  );

  it('lists the comment, then its replies', () => {
    expect(threadEntries(parse(text), 'c8d2')).toEqual([
      { by: 'ada', at: '2026-10-13T22:30Z', text: 'Why?' },
      { by: 'bo', at: '2026-10-14T09:00Z', text: 'Because.' },
    ]);
  });

  it('is empty for an id that is no thread', () => {
    expect(threadEntries(parse(text), 'zzzz')).toEqual([]);
  });
});
