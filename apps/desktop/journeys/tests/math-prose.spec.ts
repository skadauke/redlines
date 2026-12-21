// A formula is read only in prose (#1965): dollars in a link's address, a bare address, indented
// code and, in a `.md` file, an HTML block stay as they are written, and a formula the engine can't
// read shows as it is written, never as the engine's error.

import { expect, test } from '../src/journey.ts';

const MD = [
  '# Prices and paths',
  '',
  'The [search](https://example.com/find?q=$item&max=$limit) and https://example.com/a$b/c$d stay addresses.',
  '',
  'Set the path:',
  '',
  '    export PATH=$HOME/bin:$PATH',
  '    echo $x^2$',
  '',
  '<div>A note in HTML: $y^2$ here.</div>',
  '',
  'A formula $E = mc^2$, and one the engine can’t read, $\\frac{a$, as written.',
  '',
  'The end.',
  '',
].join('\n');

test.describe('a formula only in prose @smoke', () => {
  test('typesets the formula and leaves addresses, code and HTML as written', async ({ start }) => {
    const j = await start({ doc: MD, file: 'prices.md' });
    await j.caretAfter('The end.');
    const content = j.page.locator('.cm-content');
    // One formula is typeset; the one the engine can't read is its source, with no error.
    await expect(content.locator('.rl-math')).toHaveCount(2);
    await expect(content.locator('.rl-math').first().locator('math')).toHaveCount(1);
    await expect(content.locator('.rl-math').nth(1)).toHaveText('$\\frac{a$');
    await expect(content).not.toContainText('ParseError');
    await expect(content).toContainText('echo $x^2$');
    await expect(content).toContainText('$y^2$');
    await expect(content).toContainText('a$b/c$d');
    await j.baseline('math-prose');
  });
});
