// A command that can't be done says why in a passing notice, whoever's command it is: the Format
// plugin's, the outline's (#1561). The page routes each through `refuse` to the dev log, where a
// refusal is an entry (its unit tests: `dev-log-notices.test.ts`); this page has no dev log, so
// what these journeys hold is that the person still sees the words, in the notice, and the text is
// left as it was.

import { expect, test } from '../src/journey.ts';

const DOC = 'Intro.\n\n# Head\n\nEnd.\n';

test.describe('a refusal from a command says why in a notice @views', () => {
  test('Code Block on a heading, with Track Changes on', async ({ start }) => {
    const j = await start({ doc: DOC, tracking: true, view: 'redlines' });
    await j.selectText('Head');
    await j.press('ControlOrMeta+Alt+c');
    await expect(j.page.locator('.rl-notice')).toHaveText(
      "A heading can't become a code block while Track Changes is on. Make it body text first.",
    );
    expect(await j.cmText()).toBe(DOC);
  });

  test('Show Outline in a document with one heading', async ({ start }) => {
    const j = await start({ doc: '# Only\n\nText.\n', tracking: false, view: 'clean' });
    await j.caretAfter('Text');
    await j.press('Control+Meta+o');
    await expect(j.page.locator('.rl-notice')).toHaveText(
      'The outline needs a document with two headings.',
    );
  });
});
