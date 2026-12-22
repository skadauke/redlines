// @whole-tree: every journey spec
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  EXEMPT,
  JOURNEY_SETTLERS,
  helpersOf,
  journeySettlers,
  readsBeforeSettle,
  type Helpers,
} from './settle-lint.ts';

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

  it('finds the reads it missed (#2195): the mouse at a text, a try, a condition, a loop', () => {
    const lines = (body: string) => readsBeforeSettle(spec(body)).map((found) => found.line);
    // The mouse given a text finds where the editor draws it.
    expect(lines(`  await j.press('Enter');\n  await j.click('word');`)).toEqual([3]);
    expect(lines(`  await j.press('Enter');\n  await j.hover('word');`)).toEqual([3]);
    expect(lines(`  await j.press('Enter');\n  const at = await j.pointAt(4);`)).toEqual([3]);
    expect(lines(`  await j.type('x');\n  const at = await j.pointOf('x');`)).toEqual([3]);
    // A locator is clicked where Playwright finds it, which waits for it.
    expect(lines(`  await j.press('Enter');\n  await j.click(page.locator('.x'));`)).toEqual([]);
    // A move and a read inside one try.
    expect(
      lines(
        `  try {\n    await j.press('End');\n    const box = await j.pointAt(1);\n  } finally {}`,
      ),
    ).toEqual([4]);
    // A read in an if's condition.
    expect(
      lines(
        `  await j.press('End');\n  if ((await j.page.evaluate(() => document.body.scrollTop)) > 0) {}`,
      ),
    ).toEqual([3]);
    // A read not awaited: the evaluate starts now.
    expect(
      lines(
        `  await j.press('End');\n  const top = j.page.evaluate(() => document.body.scrollTop);`,
      ),
    ).toEqual([3]);
    // A read at the top of a loop, after a move at its bottom.
    expect(
      lines(`  for (const key of keys) {
    const top = await j.page.evaluate(() => document.body.scrollTop);
    await j.press(key);
  }`),
    ).toEqual([3]);
    // A value read before is no read: \`box.scrollTop\` reads nothing from the page.
    expect(lines(`  await j.press('End');\n  expect(before.scrollTop).toBe(0);`)).toEqual([]);
    // An awaited screenshot comparison waits for two pictures alike: it settles for what follows.
    expect(
      lines(
        `  await j.press('End');\n  await expect(page).toHaveScreenshot('a.png');\n  await j.pointAt(1);`,
      ),
    ).toEqual([]);
    // Not awaited, it settles nothing; and a read in its own statement runs before its pictures.
    expect(
      lines(
        `  await j.press('End');\n  void expect(page).toHaveScreenshot('a.png');\n  await j.pointAt(1);`,
      ),
    ).toEqual([4]);
    expect(
      lines(
        `  await j.press('End');\n  await expect(page).toHaveScreenshot({ clip: await j.pointAt(1) });`,
      ),
    ).toEqual([3]);
  });

  it('reads the helpers a spec imports from another file', () => {
    const helpers = helpersOf(
      `export const scrolled = (page) => page.evaluate(() => document.body.scrollTop);`,
    );
    const source = spec(`  await j.press('End');\n  const top = await scrolled(page);`);
    expect(readsBeforeSettle(source)).toEqual([]);
    expect(readsBeforeSettle(source, 'spec.ts', helpers).map((found) => found.line)).toEqual([3]);
  });

  it('takes a reason of three words at least, and counts the reads let off', () => {
    const lettered = (why: string) =>
      readsBeforeSettle(
        spec(`  await j.press('Tab');\n  // settle: ${why}\n  const at = await j.pointAt(1);`),
      );
    expect(lettered('x')).toHaveLength(1);
    expect(lettered('read at once')).toEqual([]);
    expect(EXEMPT.test('// settle: a')).toBe(false);
  });
});

describe('the Journey’s settlers settle (#2195)', () => {
  const journey = readFileSync(join(import.meta.dirname, 'journey.ts'), 'utf8');

  it('each method the lint counts as a settle settles after its last move', () => {
    const settling = journeySettlers(journey);
    expect(JOURNEY_SETTLERS.filter((name) => !settling.has(name))).toEqual([]);
  });

  it('fails when Journey.place loses its settle, or settles before it moves', () => {
    const place = journey.indexOf('  async place(');
    expect(place).toBeGreaterThan(0);
    const end = journey.indexOf('\n  }\n', place);
    const body = journey.slice(place, end);
    expect(body).toContain('await this.settle();');
    const without =
      journey.slice(0, place) + body.replace('await this.settle();', '') + journey.slice(end);
    const lost = journeySettlers(without);
    for (const name of [
      'place',
      'caretAfter',
      'caretBefore',
      'caretAtEnd',
      'caretAtStart',
      'selectText',
    ]) {
      expect(lost.has(name), name).toBe(false);
    }
    expect(lost.has('shot')).toBe(true);
    const early = body
      .replace('await this.settle();', '')
      .replace('await this.page.evaluate(', 'await this.settle();\n    await this.page.evaluate(');
    expect(journeySettlers(journey.slice(0, place) + early + journey.slice(end)).has('place')).toBe(
      false,
    );
  });
});

describe('every journey reads after the editor’s measure (#2195)', () => {
  const dir = join(import.meta.dirname, '..', 'tests');
  const specs = readdirSync(dir).filter((name) => name.endsWith('.ts'));
  const source = (name: string) => readFileSync(join(dir, name), 'utf8');
  /** The helpers of the files a spec imports from `../src/`. */
  const imported = (text: string): Helpers => {
    const all: Helpers = { reading: new Set(), settling: new Set(), moving: new Set() };
    for (const [, file] of text.matchAll(/from '\.\.\/src\/([\w-]+\.ts)'/g)) {
      if (file === 'journey.ts') continue;
      const found = helpersOf(readFileSync(join(import.meta.dirname, file!), 'utf8'), file);
      for (const kind of ['reading', 'settling', 'moving'] as const) {
        for (const name of found[kind]) all[kind].add(name);
      }
    }
    return all;
  };

  it('holds every journey to it', () => {
    const found = specs.flatMap((name) => {
      const text = source(name);
      return readsBeforeSettle(text, name, imported(text)).map(
        (finding) => `${name}:${finding.line} (moved at ${finding.moved}): ${finding.text}`,
      );
    });
    expect(found, 'settle() before the read, or say why not with `// settle: <why>`').toEqual([]);
  });

  it('lets off few reads: a new one is counted here, on purpose', () => {
    const let_off = specs.flatMap((name) =>
      source(name)
        .split('\n')
        .flatMap((line, at) => (/\/\/ settle:/.test(line) ? [`${name}:${at + 1}`] : [])),
    );
    expect(let_off).toHaveLength(3);
  });
});
