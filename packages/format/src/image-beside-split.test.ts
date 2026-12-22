// An image given a size that parts its paragraph, with another person's split right after it
// (format §3.5, #2005): the replacement's closer starts the split's line, after the blank line
// that parts them, and every decision, by either person, in either order, goes through and reads
// as its newest view (the review of #2086: Bo's reject of his split alone was refused, since the
// closer would start the line it joins; it goes to the end of that line).

import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { accept, reject } from './decide.ts';
import { readsAsNewest } from './oracle.ts';
import { ada, bodyOf, context, file } from './test-helpers.ts';
import { trackedEdits } from './track.ts';
import { newestView, originalView } from './views.ts';

const IMAGE = '![a](b.png)';
const TAG = '<img src="b.png" alt="a" width="360">';

/** The file after Ada gives the image `TAG`, parting it from the text under it with `parting`. */
function sized(text: string, parting: string): string {
  const before = file(text, { k3x9: 'bo' });
  const at = text.indexOf(IMAGE);
  const edit = { from: at, to: at + IMAGE.length, insert: `${TAG}${parting}` };
  return applyChanges(before, trackedEdits(before, [edit], context(ada, ['m2bd', 'n8fx'])).changes);
}

/** A document, the parting the image's size writes in it, and the file's line of the split. */
const SHAPES = [
  [`${IMAGE}<!--split k3x9-->\nmore`, '\n\n', '\n<!--/m2bd--><!--split k3x9-->\nmore'],
  [`Intro.\n\n${IMAGE}<!--split k3x9-->\nmore`, '\n\n', '\n<!--/m2bd--><!--split k3x9-->\nmore'],
  [`${IMAGE}<!--split k3x9-->\nmore\ntwo`, '\n\n', '\n<!--/m2bd--><!--split k3x9-->\nmore\ntwo'],
  [
    `> ${IMAGE}<!--split k3x9-->\n> more\n> two`,
    '\n>\n> ',
    '\n> <!--/m2bd--><!--split k3x9-->\n> more',
  ],
] as const;

const view = (text: string) => newestView(text).text;

describe('an image sized beside another person’s split (#2005)', () => {
  it('starts the split’s line with the closer, and reads as its newest view', () => {
    for (const [text, parting, line] of SHAPES) {
      const after = sized(text, parting);
      expect(bodyOf(after), text).toContain(line);
      expect(readsAsNewest(after), bodyOf(after)).toBe(true);
    }
  });

  it('lets Bo reject his split alone: the closer goes to the end of the line it joins', () => {
    const start = sized(SHAPES[0][0], '\n\n');
    const after = applyChanges(start, reject(start, 'k3x9'));
    expect(bodyOf(after).trimEnd()).toBe(
      `<!--sub m2bd ${IMAGE}more-->\n\n${TAG}\n\nmore<!--/m2bd-->`,
    );
    expect(originalView(after).text).toBe(originalView(start).text);
    expect(view(after)).toBe(`${TAG}\n\nmore\n`);
  });

  it('takes each decision, by either person, in either order', () => {
    let orders = 0;
    for (const [text, parting] of SHAPES) {
      const start = sized(text, parting);
      const ends = new Map<string, string>();
      for (const [first, second] of [
        ['k3x9', 'm2bd'],
        ['m2bd', 'k3x9'],
      ] as const) {
        for (const one of ['accept', 'reject'] as const) {
          for (const two of ['accept', 'reject'] as const) {
            const label = `${JSON.stringify(text)}: ${one} ${first}, ${two} ${second}`;
            const decide = (at: string, id: string, how: 'accept' | 'reject') =>
              applyChanges(at, (how === 'accept' ? accept : reject)(at, id));
            const middle = decide(start, first, one);
            expect(readsAsNewest(middle), `${label}: ${bodyOf(middle)}`).toBe(true);
            // A decision keeps the view that it is no change of.
            if (one === 'reject')
              expect(originalView(middle).text, label).toBe(originalView(start).text);
            else expect(view(middle), label).toBe(view(start));
            const end = decide(middle, second, two);
            expect(readsAsNewest(end), `${label}: ${bodyOf(end)}`).toBe(true);
            const image = first === 'm2bd' ? one : two;
            const split = first === 'k3x9' ? one : two;
            const key = `${image} ${split}`;
            // Every order of the same decisions reads alike.
            expect(view(end), label).toBe(ends.get(key) ?? view(end));
            ends.set(key, view(end));
            if (image === 'accept' && split === 'accept')
              expect(view(end), label).toBe(view(start));
            if (image === 'reject' && split === 'reject') {
              expect(view(end), label).toBe(originalView(start).text);
            }
            if (image === 'reject' && split === 'accept') {
              expect(view(end), label).toBe(`${text.replace('<!--split k3x9-->', '')}\n`);
            }
            orders++;
          }
        }
      }
    }
    expect(orders).toBe(32);
  });
});

// With text right after the image on its line and no other person's split there, the parting is
// the author's own new split, and its closer after the tag on its line would make the tag a
// paragraph (#2105): the paragraph is replaced, the parting and the text in its new text.
const OWN = [
  [`${IMAGE}more`, '\n\n', `<!--sub m2bd ${IMAGE}more-->\n\n${TAG}\n\nmore<!--/m2bd-->`],
  [
    `Intro.\n\n${IMAGE}more\ntwo`,
    '\n\n',
    `Intro.\n\n<!--sub m2bd ${IMAGE}more\\ntwo-->\n\n${TAG}\n\nmore\ntwo<!--/m2bd-->`,
  ],
  [
    `> ${IMAGE}more`,
    '\n>\n> ',
    `> <!--sub m2bd ${IMAGE}more-->\n>\n> ${TAG}\n>\n> more<!--/m2bd-->`,
  ],
  [`- ${IMAGE}more`, '\n\n  ', `- <!--sub m2bd ${IMAGE}more-->\n  ${TAG}\n\n  more<!--/m2bd-->`],
] as const;

describe('an image sized with text right after it on its line (#2105)', () => {
  it('replaces the paragraph, and reads as its newest view in every order, LF and CRLF', () => {
    let orders = 0;
    for (const [text, parting, body] of OWN) {
      for (const eol of ['\n', '\r\n']) {
        const crlf = (s: string) => s.replaceAll('\n', eol);
        const before = crlf(file(text));
        const at = before.indexOf(IMAGE);
        const edit = { from: at, to: at + IMAGE.length, insert: TAG + crlf(parting) };
        const written = trackedEdits(before, [edit], context(ada, ['m2bd', 'n8fx']));
        const after = applyChanges(before, written.changes);
        expect(bodyOf(after), text).toBe(crlf(body));
        expect(readsAsNewest(after), bodyOf(after)).toBe(true);
        expect(view(after)).toBe(
          crlf(`${text.replace(IMAGE, TAG + parting).replace(/\n> $/, '\n>')}\n`),
        );
        for (const decide of [accept, reject]) {
          const end = applyChanges(after, decide(after, 'm2bd'));
          expect(readsAsNewest(end), bodyOf(end)).toBe(true);
          expect(view(end)).toBe(decide === accept ? view(after) : originalView(after).text);
          orders++;
        }
      }
    }
    expect(orders).toBe(16);
  });
});
