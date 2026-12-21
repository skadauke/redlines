// #1848: ↓ at the end of the document, from a picture that is the last line of a list item, then a
// letter. The letter is a paragraph of its own below the list, in the file as the view draws it:
// never at the document's start, nor on the line under the picture, where the file reads it as
// going on the picture's paragraph while the view drew it below the list. The same in an alert and
// in a Quarto callout, whose hidden closing fence the letter goes below.

import type { Page } from '@playwright/test';
import { expect, test } from '../src/journey.ts';

/** Saves a flat-colored picture at `path`, for the page's stand-in for files. */
async function save(page: Page, path: string): Promise<void> {
  await page.evaluate(async (path) => {
    const canvas = document.createElement('canvas');
    canvas.width = 240;
    canvas.height = 120;
    const context = canvas.getContext('2d')!;
    context.fillStyle = '#5b7fa6';
    context.fillRect(0, 0, 240, 120);
    const blob = await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!), 'image/png'));
    (
      window as unknown as { __redlinesImages: { replace(path: string, blob: Blob): void } }
    ).__redlinesImages.replace(path, blob);
  }, path);
}

test.describe('↓ below a picture in a list item @blocks', () => {
  for (const [name, doc] of [
    ['intro', 'Intro.\n\n- item\n\n  ![a picture](picture.png)\n'],
    ['alone', '- item\n\n  ![a picture](picture.png)\n'],
    ['first-line', '- ![a picture](picture.png)\n'],
    ['task', '- [ ] ![a picture](picture.png)\n'],
    ['linked', '- [![a picture](picture.png)](https://example.com)\n'],
    ['alert', '> [!NOTE]\n> ![a picture](picture.png)\n'],
    // A Quarto callout, whose closing fence is hidden: the letter goes below the fence.
    ['quarto', '::: {.callout-note}\n\n![a picture](picture.png)\n\n:::\n'],
  ] as const) {
    // A Quarto callout is drawn in a Quarto document, opened once its picture is saved.
    const quarto = name === 'quarto';
    for (const tracking of [true, false]) {
      test(`${name}: types below the picture, not at the document's start, Track Changes ${tracking ? 'on' : 'off'} (#1848)`, async ({
        start,
      }) => {
        const j = await start({ tracking: false, view: 'redlines' });
        await save(j.page, 'picture.png');
        await j.page.evaluate(
          ([doc, quarto]) =>
            quarto
              ? window.__redlines!.openFile('picture.qmd', doc)
              : window.__redlines!.editor.setDoc(doc),
          [doc, quarto] as const,
        );
        if (tracking) await j.page.evaluate(() => window.__redlines!.editor.setTracking(true));
        await expect(j.page.locator('.rl-image img')).toBeVisible();
        await j.caretAfter('picture.png)');
        const fileText = () => j.page.evaluate(() => window.__redlines!.editor.getDoc());
        const fileBefore = await fileText();
        await j.press('ArrowDown');
        await j.settle();
        // The paragraph ↓ opened is the editor's own until typed in: the file is as it was.
        expect(await fileText(), '↓ alone writes nothing').toBe(fileBefore);
        const opened = await j.cmText();
        await j.type('x');
        await j.settle();
        await j.shotWithCaret(`picture-down-${name}-${tracking ? 'tracked' : 'plain'}`);
        const text = await j.cmText();
        // The file as the Plain view shows it: the letter after a blank line, at the column's left.
        await j.page.evaluate(() => window.__redlines!.editor.setViewMode('raw'));
        await j.settle();
        await j.shot(`picture-down-${name}-${tracking ? 'tracked' : 'plain'}-file`);
        const body = doc.trimEnd();
        if (tracking) {
          expect(text.split('\n\n<!-- redlines')[0], 'an insertion below the list').toMatch(
            new RegExp(
              `^${body.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\n\\n<!--ins (\\w+)-->\\n\\nx<!--/\\1-->$`,
            ),
          );
        } else {
          expect(text, 'a paragraph below the list').toBe(`${body}\n\nx\n`);
        }
        // Backspace takes back exactly what the letter wrote: the paragraph ↓ opened, and the file
        // as it was, byte for byte.
        await j.page.evaluate(() => window.__redlines!.editor.setViewMode('redlines'));
        await j.settle();
        await j.press('Backspace');
        await j.settle();
        expect(await j.cmText(), 'Backspace takes the letter back').toBe(opened);
        expect(await fileText(), 'the file as it was').toBe(fileBefore);
      });
      test(`${name}: ↑ from the letter goes back to the picture's line, Track Changes ${tracking ? 'on' : 'off'} (#1848)`, async ({
        start,
      }) => {
        const j = await start({ tracking: false, view: 'redlines' });
        await save(j.page, 'picture.png');
        await j.page.evaluate(
          ([doc, quarto]) =>
            quarto
              ? window.__redlines!.openFile('picture.qmd', doc)
              : window.__redlines!.editor.setDoc(doc),
          [doc, quarto] as const,
        );
        if (tracking) await j.page.evaluate(() => window.__redlines!.editor.setTracking(true));
        await expect(j.page.locator('.rl-image img')).toBeVisible();
        await j.caretAfter('picture.png)');
        await j.press('ArrowDown');
        await j.type('x');
        await j.press('ArrowUp');
        await j.settle();
        // The caret at the end of the picture's line, where ↓ left it: never before its bullet.
        const caret = await j.page.evaluate(() => {
          const { state } = window.__redlines!.editor.view;
          const head = state.selection.main.head;
          const line = state.doc.lineAt(head);
          return { head, line: line.text, end: line.from + line.text.length };
        });
        // Soft, so that a run that fails them still shows where a letter goes.
        expect.soft(caret.line, "on the picture's line").toContain('picture.png)');
        expect.soft(caret.head, 'at its end').toBe(caret.end);
        await j.type('y');
        await j.settle();
        await j.shotWithCaret(`picture-up-${name}-${tracking ? 'tracked' : 'plain'}`);
      });
    }
  }
});
