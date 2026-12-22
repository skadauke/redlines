// A marker reads as punctuation to a run of `*` or `_` next to it (format §3.1, rule 5). A new
// change is placed by that rule; text typed or deleted in the author's own pending change kept the
// markers it had, so that `_f_` typed key by key after a letter left the opener between the letter
// and the run, which a renderer reads as emphasis where the newest view has none (#1306). micromark
// is the oracle: the file reads as its newest view after every key, and alike in every order of
// decisions.

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { EditError } from './errors.ts';
import { expectSound, readsAsNewest } from './oracle.ts';
import { fuzzCount, fuzzTimeout, seeded } from './random-docs.ts';
import { ada, bodyOf, context, file, TIME } from './test-helpers.ts';
import { trackedEdits } from './track.ts';
import type { Person } from './types.ts';
import { newestView, originalView } from './views.ts';

const IDS = ['m2bd', 'n8fx', 'p7qd', 'q4wx', 'r5yz', 's6bc', 't7df', 'v8gh'];

const body = (text: string) => bodyOf(text).replace(/\n+$/, '');

/** `keys` typed one after another at the caret `‸` of `text`, each as an edit of its own, the caret
 * staying in the change it is typing (the first key is typed where `‸` stands in the file, inside
 * the change whose marker it follows); `⌫` takes the character before the caret and `⌦` the one
 * after it. Every file on the way reads as its newest view. Returns the last file. */
function typed(text: string, keys: readonly string[], marks: Record<string, string> = {}): string {
  const at = text.indexOf('‸');
  let current = file(text.replace('‸', ''), marks);
  let caret = newestView(current).map.fromSource(at);
  for (const [i, key] of keys.entries()) {
    const view = newestView(current);
    const edit =
      key === '⌫'
        ? { from: view.map.toSource(caret - 1, 1), to: view.map.toSource(caret, -1), insert: '' }
        : key === '⌦'
          ? { from: view.map.toSource(caret, 1), to: view.map.toSource(caret + 1, -1), insert: '' }
          : i === 0
            ? { from: at, to: at, insert: key }
            : { from: view.map.toSource(caret, -1), to: view.map.toSource(caret, -1), insert: key };
    const { changes } = trackedEdits(current, [edit], context(ada, IDS.slice(i)));
    current = applyChanges(current, changes);
    caret += key === '⌫' ? -1 : key === '⌦' ? 0 : key.length;
    expect(readsAsNewest(current), `${text} after ${keys.slice(0, i + 1).join('')}`).toBe(true);
  }
  return current;
}

describe('text typed in your own change, next to a delimiter (#1306)', () => {
  it('takes a letter where its marker would let a run of `_` open or close', () => {
    for (const [text, keys, written] of [
      // Between two letters: both, so that no marker stands next to a `_`.
      ['x ca‸éz', ['_', 'f', '_'], 'x c<!--sub m2bd aé-->a_f_é<!--/m2bd-->z'],
      // In front of a space, which the change takes as a new one does (#814), and at the end of the
      // file, where the unit could not be replaced.
      ['x ca‸ éz', ['_', 'f', '_'], 'x c<!--sub m2bd a -->a_f_ <!--/m2bd-->éz'],
      ['x ca éz y‸', ['_', 'f', '_'], 'x ca éz <!--sub m2bd y-->y_f_<!--/m2bd-->'],
      // After a space, the closer in front of a letter.
      ['x ‸éz', ['_', 'f', '_'], 'x <!--sub m2bd é-->_f_é<!--/m2bd-->z'],
      // `*` opens after a letter as it is; with punctuation after it, only in the file.
      ['x ca‸éz', ['*', '.', 'f', '*'], 'x c<!--sub m2bd aé-->a*.f*é<!--/m2bd-->z'],
    ] as const) {
      const after = typed(text, keys);
      expect(body(after), text).toBe(written);
      expect(newestView(after).text, text).toBe(`${text.replace('‸', keys.join(''))}\n`);
      expect(originalView(after).text, text).toBe(`${text.replace('‸', '')}\n`);
      expectSound(text, after);
    }
  });

  it('takes one where the run is typed into an insertion that stood there', () => {
    // The insertion is yours, typed earlier: the run comes to stand against its opener.
    const after = typed('x ca<!--ins k3x9-->‸f_<!--/k3x9--> éz', ['_'], { k3x9: 'ada' });
    expect(body(after)).toBe('x c<!--sub k3x9 a-->a_f_<!--/k3x9--> éz');
    expectSound('at the start', after);
    // A space after the `*`, where it opens nothing; the closer would make it punctuation.
    const star = typed('foo <!--ins k3x9-->bar ‸<!--/k3x9--> baz', ['*'], { k3x9: 'ada' });
    expect(body(star)).toBe('foo <!--sub k3x9  -->bar * <!--/k3x9-->baz');
    expectSound('a star', star);
  });

  it('takes one where a deletion in your own change leaves a run at its end', () => {
    for (const [text, written] of [
      ['x <!--sub k3x9 o-->_f_‸o<!--/k3x9-->ne two', 'x <!--sub k3x9 on-->_f_n<!--/k3x9-->e two'],
      // The opener has a line of its own above the block (format §3.3): only the closer moves.
      [
        '<!--sub k3x9 o-->\n\n_f_‸o<!--/k3x9-->ne two',
        '<!--sub k3x9 on-->\n\n_f_n<!--/k3x9-->e two',
      ],
      [
        '<!--sub k3x9 sn-->\n\ns*‸n<!--/k3x9-->ake and *it* h*.ere',
        '<!--sub k3x9 sna-->\n\ns*a<!--/k3x9-->ke and *it* h*.ere',
      ],
    ] as const) {
      const after = typed(text, ['⌦'], { k3x9: 'ada' });
      expect(body(after), text).toBe(written);
      expectSound(text, after);
    }
  });

  it('mends a change of yours that a marker already read otherwise', () => {
    // The file of #1306, the insertion your own: any key in it writes it as it is now written.
    const before = file('x ca<!--ins k3x9-->_f_<!--/k3x9-->éz', { k3x9: 'ada' });
    expect(readsAsNewest(before)).toBe(false);
    const after = typed('x ca<!--ins k3x9-->_f‸_<!--/k3x9-->éz', ['g'], { k3x9: 'ada' });
    expect(body(after)).toBe('x c<!--sub k3x9 aé-->a_fg_é<!--/k3x9-->z');
    expectSound('mended', after);
  });

  it('leaves a change as it was where its markers change nothing', () => {
    // A run that closes what the change's own text opens (#81).
    const own = typed('Start <!--ins k3x9-->Hello **there‸<!--/k3x9--> middle', ['*', '*'], {
      k3x9: 'ada',
    });
    expect(body(own)).toBe('Start <!--ins k3x9-->Hello **there**<!--/k3x9--> middle');
    expectSound('its own', own);
    for (const [text, keys, written] of [
      // A run that reads against the marker as it does without it, and no run at all.
      ['x ca‸, éz', [' ', '_', 'f', '_', ' ', 'g'], 'x ca<!--ins m2bd--> _f_ g<!--/m2bd-->, éz'],
      ['one ‸two', ['a', ' ', 'b', ' '], 'one <!--ins m2bd-->a b <!--/m2bd-->two'],
    ] as const) {
      const after = typed(text, keys);
      expect(body(after), text).toBe(written);
      expectSound(text, after);
    }
  });

  it('replaces the unit where no letter can be taken', () => {
    // The first character of a list item is the place of an opener with a line of its own.
    const item = typed('- c<!--ins k3x9-->_f‸<!--/k3x9-->', ['_'], { k3x9: 'ada' });
    expect(body(item)).toBe('<!--sub m2bd - c-->\n- c_f_\n<!--/m2bd-->');
    expectSound('an item', item);
    // A table's cell is the table's to hold (format §3.7).
    const cell = typed('| a | c<!--ins k3x9-->_f‸<!--/k3x9--> |\n| - | - |', ['_'], {
      k3x9: 'ada',
    });
    expect(newestView(cell).text.trimEnd()).toBe('| a | c_f_ |\n| - | - |');
    expectSound('a cell', cell);
  });
});

describe('a deletion that leaves a marker between a run and a letter (#1306)', () => {
  it('takes the letters beside it, where no space is left to take', () => {
    // `*` closes in front of a marker and not in front of the `t`.
    const after = typed('one*f_*‸  two', ['⌦', '⌦']);
    expect(newestView(after).text).toBe('one*f_*two\n');
    expect(originalView(after).text).toBe('one*f_*  two\n');
    expectSound('spaces', after);
  });
});

describe('an edit at the end of the last line of the file (#1306)', () => {
  /** `insert` typed by `author` at the end of `text`, whose marks are Bo's. */
  const atEnd = (text: string, insert: string, author: Person = ada) => {
    const before = file(text, { k3x9: 'bo' });
    const at = text.length;
    const { changes } = trackedEdits(before, [{ from: at, to: at, insert }], context(author, IDS));
    return applyChanges(before, changes);
  };

  it('is a replacement of the paragraph where no fine form holds it', () => {
    // Was refused ("This edit can't be tracked next to bold or italic text."): the point after the
    // line's last character mapped past the ledger, where no unit is.
    const after = atEnd('x ca éz y<!--ins k3x9-->_f<!--/k3x9-->', '_');
    expect(body(after)).toBe(
      '<!--sub m2bd x ca éz y<!-\\-ins k3x9-\\->_f<!-\\-/k3x9-\\->-->\n\nx ca éz y_f_\n<!--/m2bd-->',
    );
    expect(readsAsNewest(after)).toBe(true);
    expectSound('after his insertion', after);
  });

  it('is one where the fine form reads otherwise than the newest view', () => {
    // Was written as the insertion `**`, which closed his `**` in the file and not in the view.
    const after = atEnd('x ca<!--sub k3x9  -->**_ <!--/k3x9-->éz y', '**');
    expect(newestView(after).text.trimEnd()).toBe('x ca**_ éz y**');
    expect(readsAsNewest(after)).toBe(true);
    expectSound('a far run', after);
  });
});

describe('two changes of yours beside a run (#1926)', () => {
  it('are one change where deciding one would bring a letter against the run', () => {
    // `y` deleted, then the run typed in its place: rejecting the deletion brought the `y` against
    // the closing run, which the insertion's closer made punctuation to. The key that would let
    // that happen replaces the paragraph, which takes the deletion in.
    const after = typed('x caéz y‸', ['⌫', '.', '_', '.', '_', '__']);
    expect(newestView(after).text.trimEnd()).toBe('x caéz ._.___');
    expect(originalView(after).text.trimEnd()).toBe('x caéz y');
    expect(body(after)).toBe('<!--sub r5zs x caéz y-->\n\nx caéz ._.___\n<!--/r5zs-->');
    expectSound('a deletion and an insertion', after);
  });
});

describe('many changes in a paragraph, and another person’s (the review of #2053)', () => {
  const WORDS = ['alpha', 'beta', 'gamma', 'delta', 'epsilon', 'zeta', 'eta', 'theta'];
  const MARKS = ['q4wx', 'r5zs', 's6bc', 't7df', 'v8gh'];
  /** `n` insertions of an `X` by `by`, after the first words, and `key` typed by Ada at the end. */
  const keyAfter = (n: number, by: string, key: string) => {
    const text = WORDS.map((word, i) =>
      i < n ? `${word}<!--ins ${MARKS[i]}-->X<!--/${MARKS[i]}-->` : word,
    ).join(' ');
    const before = file(text, Object.fromEntries(MARKS.slice(0, n).map((id) => [id, by])));
    const at = text.length;
    const { changes } = trackedEdits(
      before,
      [{ from: at, to: at, insert: key }],
      context(ada, ['m2bd']),
    );
    return { text, after: applyChanges(before, changes) };
  };

  it(
    'leaves each change as it was, whoever made them and however many',
    { timeout: 60_000 },
    () => {
      for (const n of [3, 4, 5]) {
        for (const by of ['ada', 'bo']) {
          for (const key of ['*', '_']) {
            const { text, after } = keyAfter(n, by, key);
            const label = `${n} of ${by}’s, then ${key}`;
            expect(body(after), label).toBe(`${text}<!--ins m2bd-->${key}<!--/m2bd-->`);
            // Every order of six changes is 18 s of reading: at five, the file as it is.
            if (n < 5) expectSound(label, after);
            else expect(readsAsNewest(after), label).toBe(true);
          }
        }
      }
    },
  );
});

/** Sessions known to read otherwise in some order, with the issue that has them: the unit that
 * holds the key doesn't hold the change it reads against. */
const KNOWN = new Map([
  [304, '#2036'],
  [516, '#2036'],
]);

/** The fuzz's time limit, longer at a deeper draw count. */
const timeout = fuzzTimeout(120_000, 150);

describe('keys typed one after another, with runs among them (#1306)', () => {
  it('read as the newest view after every key, and alike in every order', { timeout }, () => {
    const starts = [
      'x caéz y',
      'x ca éz y',
      'x ca_f_éz y',
      'one two',
      'a *b* c_d_e f',
      'snake_case and *it* here',
      '**bold** x',
      'one*f_*  two',
    ];
    const keys = ['a', 'f', 'é', ' ', '_', '_', '*', '*', '__', '**', '.', '_f_', '*f*'];
    const total = fuzzCount(150);
    let written = 0;
    let sound = 0;
    for (let seed = 1; seed <= total; seed++) {
      const random = seeded(seed * 7919);
      const below = (n: number) => Math.floor(random() * n);
      const start = starts[below(starts.length)] ?? 'one two';
      let text = file(start);
      let caret: number | undefined;
      let steps = '';
      for (let step = 0; step < 6; step++) {
        const view = newestView(text);
        const line = view.text.replace(/\n+$/, '');
        // A new place now and then; otherwise the caret goes on where the last key left it.
        if (caret === undefined || below(3) === 0) caret = below(line.length + 1);
        caret = Math.min(caret, line.length);
        const takes = below(4) === 0 ? Math.min(1 + below(2), line.length - caret) : 0;
        const insert = takes > 0 ? '' : (keys[below(keys.length)] ?? 'a');
        const point = view.map.toSource(caret, -1);
        const edit =
          takes > 0
            ? {
                from: view.map.toSource(caret, 1),
                to: view.map.toSource(caret + takes, -1),
                insert,
              }
            : { from: point, to: point, insert };
        if (edit.to < edit.from) continue;
        const draw = seeded(seed * 104729 + step);
        const ctx = {
          author: ada,
          time: TIME,
          random: (n: number) => Uint8Array.from({ length: n }, () => Math.floor(draw() * 256)),
        };
        let next: string;
        try {
          next = applyChanges(text, trackedEdits(text, [edit], ctx).changes);
        } catch (error) {
          if (!(error instanceof EditError)) throw error;
          continue;
        }
        steps += takes > 0 ? ` ⌦${takes}@${caret}` : ` ${JSON.stringify(insert)}@${caret}`;
        // A list marker typed into your own change at a line's start is another reading of the
        // line, not of a run: it is left out here.
        if (/^(?:<!--[^>]*-->\s*)*[*+-](?:<!--[^>]*-->)* /.test(bodyOf(next))) break;
        const label = `seed ${seed}: ${start}${steps}`;
        expect(readsAsNewest(next), `${label} => ${JSON.stringify(bodyOf(next))}`).toBe(true);
        text = next;
        caret += insert.length;
        written++;
      }
      // Every order of decisions, among several of the author's own changes too: a write that
      // lets a decision bring a letter or a second marker against a run is a replacement of the
      // unit (#1926).
      if (steps !== '' && !KNOWN.has(seed)) {
        expectSound(`seed ${seed}: ${start}${steps}`, text);
        sound++;
      }
    }
    expect(sound).toBeGreaterThan(total / 2);
    expect(written).toBeGreaterThan(total * 3);
  });
});
