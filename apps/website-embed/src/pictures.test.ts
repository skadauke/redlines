// @vitest-environment happy-dom
// A picture in the website's editor stands where it does in the app (#1866): at the left when the
// file gives it no alignment, and where the file places it. The embed draws with the editor's own
// theme, which the journey `images.spec.ts` measures in WebKit.

import { describe, expect, it } from 'vitest';
import { mountForTest } from './test-helpers.ts';

/** The classes of the picture the embed draws for a document that is `source` alone. */
async function drawn(source: string): Promise<string[]> {
  const { view } = await mountForTest('plan');
  view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: `Before.\n\n${source}\n\nAfter.\n` },
    selection: { anchor: 0 },
  });
  const picture = view.contentDOM.querySelector('.rl-image');
  if (!picture) throw new Error(`no picture was drawn for ${source}`);
  return [...picture.classList];
}

describe('a picture in the website’s editor (#1866)', () => {
  it('stands at the left with no alignment, as a block of its own', async () => {
    for (const source of [
      '![A chart](https://example.org/chart.png)',
      '<img src="https://example.org/chart.png" width="311">',
    ]) {
      const classes = await drawn(source);
      expect(classes).toContain('rl-image-own');
      expect(classes).not.toContain('rl-image-center');
      expect(classes).not.toContain('rl-image-right');
    }
  });

  it('is centered, or at the right, where the file says so', async () => {
    expect(await drawn('<img src="https://example.org/chart.png" align="center">')).toContain(
      'rl-image-center',
    );
    expect(await drawn('<img src="https://example.org/chart.png" align="right">')).toContain(
      'rl-image-right',
    );
  });
});
