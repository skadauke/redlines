// An edit in the new text of the author's own pending substitution (#2031): a picture aligned,
// aligned back and aligned again is one substitution, never one inside another.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { reject } from './decide.ts';
import { parse } from './parse.ts';
import { ada, bodyOf, context, file } from './test-helpers.ts';
import { trackedEdits, widenedFirstEdits } from './track.ts';
import type { Person } from './types.ts';
import { newestView } from './views.ts';

const bo: Person = { handle: 'bo', name: 'Bo Chen' };
const RIGHT = '<img src="cat.png" align="right">';
const CENTER = '<img src="cat.png" align="center">';
const PICTURE = '![](cat.png)';
const sub = (who: string, now: string, eol = '\n') =>
  file(`Above.\n\n<!--sub k3x9 ${PICTURE}-->\n\n${now}\n<!--/k3x9-->\n\nBelow.\n`, {
    k3x9: who,
  }).replaceAll('\n', eol);

/** `text` with the picture in its new side replaced by `picture`, as the Image menu edits it. */
function align(text: string, picture: string, author = ada, write = trackedEdits): string {
  const body = bodyOf(text);
  const from = Math.max(
    body.lastIndexOf(CENTER),
    body.lastIndexOf(RIGHT),
    body.lastIndexOf(PICTURE),
  );
  const old = [CENTER, RIGHT, PICTURE].find((p) => body.startsWith(p, from))!;
  const edits = [{ from, to: from + old.length, insert: picture }];
  return applyChanges(text, write(text, edits, context(author, ['m7q2'])).changes);
}

describe('an edit in the new text of your own substitution (#2031)', () => {
  for (const [eolName, eol] of [
    ['LF', '\n'],
    ['CRLF', '\r\n'],
  ] as const) {
    for (const write of [trackedEdits, widenedFirstEdits]) {
      it(`gives back its old text: the substitution goes (${eolName}, ${write.name})`, () => {
        const start = sub('ada', CENTER, eol);
        const after = align(start, PICTURE, ada, write);
        expect(after).toBe(applyChanges(start, reject(start, 'k3x9')));
        expect(after.startsWith(`Above.\n\n${PICTURE}\n\nBelow.\n`.replaceAll('\n', eol))).toBe(
          true,
        );
        expect(parse(after).marks).toHaveLength(0);
        expect(after).not.toContain('k3x9');
      });

      it(`otherwise rewrites its new text, never nests (${eolName}, ${write.name})`, () => {
        const start = sub('ada', PICTURE, eol);
        const after = align(start, RIGHT, ada, write);
        const marks = parse(after).marks;
        expect(marks).toHaveLength(1);
        expect(marks[0]!.kind).toBe('sub');
        expect(newestView(after).text).toContain(RIGHT);
        expect(bodyOf(after)).not.toMatch(/<!--sub [a-z0-9]{4}[^>]*-->[\s\S]*<!--sub /);
      });
    }
  }

  it('an edit that keeps a change of the new text is written in place, as before', () => {
    const after = align(sub('ada', CENTER), RIGHT);
    expect(bodyOf(after)).toBe(
      `Above.\n\n<!--sub k3x9 ${PICTURE}-->\n\n${RIGHT}\n<!--/k3x9-->\n\nBelow.\n`,
    );
  });

  it('another person’s substitution is theirs: a change of yours is written inside it', () => {
    const start = sub('bo', RIGHT);
    const after = align(start, CENTER);
    const kept = parse(after).marks.find((m) => m.id === 'k3x9');
    expect(kept?.entry.by).toBe('bo');
    expect(after).toContain('m7q2');
  });

  it('another person’s substitution aligned by them is untouched by this rule', () => {
    const start = sub('ada', RIGHT);
    const after = align(start, CENTER, bo);
    expect(parse(after).marks.find((m) => m.id === 'k3x9')?.entry.by).toBe('ada');
  });
});
