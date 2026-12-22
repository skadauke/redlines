// @whole-tree: every journey spec
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { readsBeforeSettle } from './settle-lint.ts';

const spec = (body: string) => `test('a journey', async ({ start }) => {\n${body}\n});\n`;

describe('a journey reads the scroll after the editor’s measure (#2195)', () => {
  it('finds a scroll read right after a key, and none after a settle', () => {
    const read = `  await j.press('PageDown');
  const top = await j.page.evaluate(() => document.querySelector('.rl-scroller')!.scrollTop);`;
    expect(readsBeforeSettle(spec(read)).map((found) => found.line)).toEqual([3]);
    const settled = `  await j.press('PageDown');
  await j.settle();
  const top = await j.page.evaluate(() => document.querySelector('.rl-scroller')!.scrollTop);`;
    expect(readsBeforeSettle(spec(settled))).toEqual([]);
  });

  it('finds a scroll set after a new document, and a read through a helper of the file', () => {
    const source = `const scrollTop = (j) => j.page.evaluate(() => document.scrollingElement.scrollTop);
${spec(`  await j.page.evaluate((text) => window.__redlines!.editor.setDoc(text), DOC);
  const before = await scrollTop(j);`)}`;
    expect(readsBeforeSettle(source).map((found) => found.text)).toEqual([
      'const before = await scrollTop(j);',
    ]);
  });

  it('counts a placed caret as settled (Journey.place settles), and a wait that retries', () => {
    const source = spec(`  await j.caretAfter('word');
  const a = await j.page.evaluate(() => window.__redlines!.editor.view.coordsAtPos(3));
  await j.press('End');
  await expect.poll(() => j.page.evaluate(() => document.body.scrollTop)).toBe(0);`);
    expect(readsBeforeSettle(source)).toEqual([]);
  });

  it('takes a read that says why it comes at once', () => {
    const source = spec(`  await j.press('Tab');
  // settle: read in the same frame on purpose.
  const now = await j.page.evaluate(() => window.__redlines!.editor.view.coordsAtPos(1));`);
    expect(readsBeforeSettle(source)).toEqual([]);
  });

  it('holds every journey to it', () => {
    const dir = join(import.meta.dirname, '..', 'tests');
    const found = readdirSync(dir)
      .filter((name) => name.endsWith('.ts'))
      .flatMap((name) =>
        readsBeforeSettle(readFileSync(join(dir, name), 'utf8'), name).map(
          (finding) => `${name}:${finding.line} (moved at ${finding.moved}): ${finding.text}`,
        ),
      );
    expect(found, 'settle() before the read, or say why not with `// settle: <why>`').toEqual([]);
  });
});
