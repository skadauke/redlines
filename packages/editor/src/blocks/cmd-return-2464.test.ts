// @vitest-environment happy-dom
// ⌘↩ and Return beside another person's mark, and ⌘↩ twice (#2464).
import { parse } from '@redlines/format';
import { describe, expect, it } from 'vitest';
import { checkInvariants, runScript, type Step } from './script.ts';

/** Bo's marks' text, read without their openers' carriers (format §3.3). */
const theirText = (file: string) =>
  parse(file)
    .marks.filter((mark) => mark.entry.by === 'bo')
    .map((mark) =>
      mark.segments
        .map((s) => file.slice(s.carrier?.to ?? s.content.from, s.content.to).replace(/\r/g, ''))
        .join('|'),
    );

describe('an opener in the older form gets its line, its text kept (format §3.3, #1974)', () => {
  // `- <!--ins k3x9-->One` is the older form, which Redlines never writes: the next edit in the
  // list gives the opener a line of its own. The line break and the indent after it are the
  // opener's carrier, not Bo's text: his id, author and text are kept, and accepting or rejecting
  // his insertion reads as before. No fold of his mark (#2464's ruling).
  const ROWS: [string, Step[], boolean, string][] = [
    ['⌘↩', ['Mod-Enter'], true, '- <ins>⏎  One</ins><split>⏎- ⏎- Next'],
    ['⌘↩', ['Mod-Enter'], false, '- <ins>⏎  One</ins>⏎- ⏎- Next'],
    ['Return', ['Enter'], true, '- <ins>⏎  One</ins><split>⏎- ⏎- Next'],
    ['⇧↩ ↩ ⌘Z', ['Shift-Enter', 'Enter', 'Mod-z'], false, '- <ins>⏎  One</ins>⏎- Next'],
  ];
  for (const [keys, steps, tc, file] of ROWS)
    for (const crlf of [false, true]) {
      const name = `${keys}, Track Changes ${tc ? 'on' : 'off'}${crlf ? ', CRLF' : ''}`;
      it(name, () => {
        const doc = '- <ins>One</ins>‸⏎- Next';
        const script = {
          name,
          doc: crlf ? doc.replaceAll('⏎', '\r⏎') : doc,
          tc,
          others: 'bo',
          expect: crlf ? {} : { file },
        };
        const result = runScript({ ...script, keys: steps });
        checkInvariants(result);
        expect(theirText(result.file)).toEqual(theirText(runScript({ ...script, keys: [] }).file));
        expect(theirText(result.file)).toEqual(['One']);
      });
    }
});

describe('⌘↩ in the empty paragraph that Return or ⌘↩ opened is Return (#2464)', () => {
  // The block's end is the caret there. Before, ⌘↩ wrote the empty paragraph as blank lines alone,
  // which no reader shows (`One⏎⏎⏎After.`, and `One⏎` at the file's end).
  const SHAPES: [string, string, string?][] = [
    ['a paragraph', 'Before.⏎⏎One‸⏎⏎After.'],
    ['the last paragraph of the file', 'Before.⏎⏎One‸'],
    ['the last paragraph of the file, a final line break', 'Before.⏎⏎One‸⏎'],
    ['a quote', '> One‸⏎⏎After.'],
    ["a paragraph, Bo's deletion at its end", 'Before.⏎⏎On<del e>‸⏎⏎After.', 'bo'],
    ["a paragraph, Bo's deletion inside", 'Before.⏎⏎O<del x>ne‸⏎⏎After.', 'bo'],
  ];
  const FIRST: Step[] = ['Mod-Enter', 'Enter'];
  for (const [shape, doc, others] of SHAPES)
    for (const first of FIRST)
      for (const tc of [false, true])
        for (const crlf of [false, true]) {
          const name = `${shape}, ${first === 'Enter' ? '↩' : '⌘↩'} ⌘↩, Track Changes ${tc ? 'on' : 'off'}${crlf ? ', CRLF' : ''}`;
          it(name, () => {
            const run = (keys: Step[]) =>
              runScript({
                name,
                doc: crlf ? doc.replaceAll('⏎', '\r⏎') : doc,
                keys,
                tc,
                expect: {},
                ...(others ? { others } : {}),
              });
            const cmd = run([first, 'Mod-Enter']);
            checkInvariants(cmd);
            const ret = run([first, 'Enter']);
            expect(cmd.file).toBe(ret.file);
            expect(cmd.caret).toBe(ret.caret);
            checkInvariants(run([first, 'Mod-Enter', { type: 'x' }]));
            checkInvariants(run([first, 'Mod-Enter', 'Mod-z']));
          });
        }

  it('pins the bytes: a paragraph, Track Changes off', () => {
    const result = runScript({
      name: 'pin',
      doc: 'Before.⏎⏎One‸⏎⏎After.',
      keys: ['Mod-Enter', 'Mod-Enter'],
      tc: false,
      expect: { file: 'Before.⏎⏎One⏎⏎&nbsp;⏎⏎After.', caret: 'Before.⏎⏎One⏎⏎&nbsp;⏎⏎‸⏎⏎After.' },
    });
    checkInvariants(result);
  });
  it('pins the bytes: the end of the file, Track Changes on', () => {
    const result = runScript({
      name: 'pin',
      doc: 'Before.⏎⏎One‸',
      keys: ['Mod-Enter', 'Mod-Enter'],
      tc: true,
      expect: {
        file: 'Before.⏎⏎One<ins><split>⏎⏎&nbsp;</ins>',
        caret: 'Before.⏎⏎One<ins><split>⏎⏎&nbsp;</ins>⏎⏎‸',
      },
    });
    checkInvariants(result);
  });
});
