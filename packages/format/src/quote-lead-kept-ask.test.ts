// A quote level changed inside another person's new text (#2002's kept lead, `leadKept`) with
// another person's pending mark in the same quote (#2423's ask): the ask comes first. `leadKept`
// keeps only lines of the other person's new text, where no mark can stand, so a held mark of
// theirs would stay in the replacement it writes; asked about, it stays live and theirs.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { trackedFormat } from './formatting.ts';
import { expectSound } from './oracle.ts';
import { parse } from './parse.ts';
import { ada, bodyOf, context, expectEachLineOldOrNew, file } from './test-helpers.ts';

const LEAD = '<!--sub b9xx # u000 u001\\n\\nu002 u003-->\n\n> # u000 eb000 u001\n>\n> u002 u003';

function write(body: string, deeper: boolean, eol = '\n') {
  let text = file(body, { b9xx: 'bo', b8wz: 'bo' });
  if (eol !== '\n') text = text.replaceAll('\n', eol);
  const at = text.lastIndexOf('u003') + 1;
  const op = deeper
    ? { kind: 'quote' as const, on: true, deeper: true }
    : { kind: 'quote' as const, on: false };
  return { text, run: () => trackedFormat(text, { from: at, to: at }, op, context(ada, ['zcxq'])) };
}

describe("a kept lead and another person's mark in the quote", () => {
  for (const eol of ['\n', '\r\n']) {
    const crlf = eol === '\n' ? '' : ', CRLF';
    it(`Quote off, Bo's insertion in a later paragraph of the quote: asked${crlf}`, () => {
      const { run } = write(
        `${LEAD}<!--/b9xx-->\n>\n> tail <!--ins b8wz-->x <!--/b8wz-->end\n`,
        false,
        eol,
      );
      expect(run).toThrow(/can't be taken out of their quote as a tracked change/);
    });
    it(`Quote off, Bo's insertion in a paragraph before: asked${crlf}`, () => {
      const body = `> head <!--ins b8wz-->x <!--/b8wz-->end\n>\n> ${LEAD.replace('\n\n> #', '\n>\n> #')}<!--/b9xx-->\n`;
      const { run } = write(body, false, eol);
      expect(run).toThrow(/can't be taken out of their quote as a tracked change/);
    });
    it(`a level deeper, Bo's insertion in a later paragraph: written apart, both kept${crlf}`, () => {
      const { text, run } = write(
        `${LEAD}<!--/b9xx-->\n>\n> tail <!--ins b8wz-->x <!--/b8wz-->end\n`,
        true,
        eol,
      );
      const after = applyChanges(text, run().changes);
      expectSound(text, after);
      expectEachLineOldOrNew('kept', text, after);
      expect(
        parse(after)
          .marks.filter((m) => m.entry.by === 'bo')
          .map((m) => m.id),
      ).toEqual(['b9xx', 'b8wz']);
      if (eol === '\n') {
        expect(bodyOf(after)).toBe(
          '<!--sub b9xx # u000 u001\\n\\nu002 u003-->\n\n> # u000 eb000 u001\n>\n> <!--sub zcxq u002 u003-->\n>\n> > u002 u003<!--/zcxq--><!--/b9xx-->\n>\n> tail <!--ins b8wz-->x <!--/b8wz-->end\n',
        );
      }
    });
    it(`Quote off, no other mark: the lead kept (#2002)${crlf}`, () => {
      const { text, run } = write(`${LEAD}<!--/b9xx-->\n`, false, eol);
      const after = applyChanges(text, run().changes);
      expectSound(text, after);
      expectEachLineOldOrNew('kept', text, after);
      if (eol === '\n') {
        expect(bodyOf(after)).toBe(
          '<!--sub b9xx # u000 u001\\n\\nu002 u003-->\n\n> # u000 eb000 u001\n<!--sub zcxq >\\n> u002 u003-->\n\nu002 u003<!--/zcxq--><!--/b9xx-->\n',
        );
      }
    });
  }
});
