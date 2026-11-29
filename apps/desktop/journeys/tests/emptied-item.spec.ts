// An item whose text another person's pending deletion empties (#1445): the heading after the list
// is drawn as the heading it is, below the list, and not inside the emptied item.

import { expect, test } from '../src/journey.ts';

const DOC = [
  '## Outdent',
  '',
  '- Alpha',
  '  - Beta',
  '  - <!--del c8hx Gamma-->',
  '',
  '## Owners',
  '',
  'Ada and Bo.',
  '',
  '<!-- redlines',
  'version: 1',
  'people:',
  '  bo: {name: Bo Chen}',
  'marks:',
  '  c8hx: {by: bo, at: 2026-11-20T10:00Z}',
  '-->',
  '',
].join('\n');

test.describe('an item another person’s deletion empties', () => {
  for (const view of ['redlines', 'clean'] as const) {
    test(`draws the heading after it below the list, in ${view}`, async ({ start }) => {
      const j = await start({ doc: DOC, tracking: false, view });
      const owners = j.content.locator('.cm-line', { hasText: 'Owners' });
      await expect(owners).toHaveCount(1);
      // A line of its own, with nothing of the item on it.
      await expect(owners).toHaveText('Owners');
      // And it is drawn as the heading it is.
      await expect(owners).toHaveClass(/rl-h2/);
      // Below the list: the heading's line is under Beta's.
      const beta = (await j.content.locator('.cm-line', { hasText: 'Beta' }).boundingBox())!;
      const heading = (await owners.boundingBox())!;
      expect(heading.y).toBeGreaterThan(beta.y + beta.height);
      await j.shot(`emptied-item-${view}`);
    });
  }
});

// The same with no blank line after the emptied item (#1508): the marker's line takes no lazy
// line, so the next item and the heading are drawn on their own lines, as the file reads them.
const TIGHT = [
  '- One',
  '- <!--del c8hx Two-->',
  '- Three',
  '',
  '- Alpha',
  '  - Beta',
  '  - <!--del c8hz Gamma-->',
  '## Owners',
  '',
  '<!-- redlines',
  'version: 1',
  'people:',
  '  bo: {name: Bo Chen}',
  'marks:',
  '  c8hx: {by: bo, at: 2026-11-20T10:00Z}',
  '  c8hz: {by: bo, at: 2026-11-20T10:00Z}',
  '-->',
  '',
].join('\n');

test.describe('an item another person’s deletion empties, with no blank line after it', () => {
  for (const view of ['redlines', 'clean'] as const) {
    test(`draws the next item and the heading on their own lines, in ${view}`, async ({
      start,
    }) => {
      const j = await start({ doc: TIGHT, tracking: false, view });
      const three = j.content.locator('.cm-line', { hasText: 'Three' });
      await expect(three).toHaveCount(1);
      await expect(three).not.toContainText('Two');
      const owners = j.content.locator('.cm-line', { hasText: 'Owners' });
      await expect(owners).toHaveText('Owners');
      await expect(owners).toHaveClass(/rl-h2/);
      await j.shot(`emptied-item-tight-${view}`);
    });
  }
});
