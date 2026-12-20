// While the caret is in a set of Quarto columns, which opens it to its source, each column's edges
// are outlined faintly, with its width at the top (#1583): "30%", the share it gets in the drawing.
// The page has no files: its development build has a stand-in for them (`window.__redlinesImages`).

import { expect, test } from '../src/journey.ts';

declare global {
  interface Window {
    /** The development page's stand-in for the files images are in. */
    __redlinesImages?: { opened: string[]; replace(path: string, blob: Blob): void };
  }
}

const DOC = [
  '# Columns {#sec-columns}',
  '',
  'Before the columns.',
  '',
  '::: {.columns}',
  '::: {.column width="30%"}',
  '![A narrow sketch](sketch.png)',
  ':::',
  '::: {.column width="30%"}',
  '- one',
  '- two',
  '- three',
  ':::',
  '::: {.column}',
  '::: {.callout-note}',
  '## In a column',
  '',
  'A callout in the widest column.',
  ':::',
  ':::',
  ':::',
  '',
  'After the columns.',
  '',
].join('\n');

test.describe('quarto column edges @blocks', () => {
  test('each column is outlined with its width while the caret is in the set', async ({
    start,
  }) => {
    const j = await start({ tracking: false, view: 'redlines' });
    await j.page.evaluate(async () => {
      const canvas = document.createElement('canvas');
      canvas.width = 300;
      canvas.height = 110;
      const context = canvas.getContext('2d')!;
      context.fillStyle = '#e8e2d6';
      context.fillRect(0, 0, 300, 110);
      context.strokeStyle = '#c0392b';
      context.lineWidth = 8;
      context.beginPath();
      context.moveTo(105, 92);
      context.lineTo(150, 18);
      context.lineTo(195, 92);
      context.stroke();
      const blob = await new Promise<Blob>((done) => canvas.toBlob((b) => done(b!), 'image/png'));
      window.__redlinesImages!.replace('sketch.png', blob);
    });
    await j.page.evaluate((text) => window.__redlines!.openFile('columns.qmd', text), DOC);
    await j.caretAtEnd();
    // Drawn: side by side, and no outline.
    await expect(j.page.locator('.rl-columns .rl-columns-row > .rl-column')).toHaveCount(3);
    await expect(j.page.locator('.rl-column-edge')).toHaveCount(0);
    await j.settle();
    await j.shot('quarto-column-edges-drawn');

    // The caret in the second column opens the set; each column is outlined, with its width.
    await j.caretAfter('- two');
    await expect(j.page.locator('.rl-columns')).toHaveCount(0);
    const edges = j.page.locator('.rl-column-edge');
    await expect(edges).toHaveCount(3);
    await expect(j.page.locator('.rl-column-edge-label')).toHaveText(['30%', '30%', '40%']);
    await j.settle();
    const read = await j.page.evaluate(() => {
      const box = (el: Element) => {
        const rect = el.getBoundingClientRect();
        return { top: rect.top, bottom: rect.bottom, left: rect.left, right: rect.right };
      };
      const lines = [...document.querySelectorAll('.cm-line')].map((line) => ({
        text: (line.textContent ?? '').trim(),
        ...box(line),
      }));
      const content = document.querySelector('.cm-content')!;
      const style = getComputedStyle(content);
      return {
        edges: [...document.querySelectorAll('.rl-column-edge')].map((edge) => ({
          ...box(edge),
          tag: box(edge.querySelector('.rl-column-edge-label')!),
        })),
        lines,
        text: {
          left: content.getBoundingClientRect().left + (parseFloat(style.paddingLeft) || 0),
          right: content.getBoundingClientRect().right - (parseFloat(style.paddingRight) || 0),
        },
      };
    });
    const fences = read.lines.flatMap((line, i) =>
      /^column( width=\d+%)?$/.test(line.text) ? [i] : [],
    );
    expect(fences, 'the three columns have a chip each').toHaveLength(3);
    const after = read.lines.findIndex((line) => line.text === 'After the columns.');
    // The room above a fence and the outline's place in it are lengths at the theme's own text
    // size, which the text size multiplies (#1857).
    const size = j.options.textSize;
    read.edges.forEach((edge, i) => {
      const first = read.lines[fences[i]!]!;
      // From the column's fence line, inside the room it is given above it, to a little past its
      // last line, which is the room of the next column's fence.
      expect(
        edge.top - first.top,
        `column ${i + 1} starts inside the room above its fence`,
      ).toBeGreaterThan(3 * size);
      expect(edge.top - first.top).toBeLessThan(9 * size);
      const next = i < 2 ? read.lines[fences[i + 1]!]!.top : read.lines[after]!.top;
      expect(
        edge.bottom - next,
        `column ${i + 1} ends a little past its last line`,
      ).toBeLessThanOrEqual(5 * size);
      expect(edge.bottom, `column ${i + 1} holds its last line`).toBeGreaterThan(first.bottom);
      // A little outside the text on each side, and the width on its top edge.
      expect(edge.left).toBeLessThan(read.text.left);
      expect(edge.right).toBeGreaterThan(read.text.right);
      expect(
        Math.abs((edge.tag.top + edge.tag.bottom) / 2 - edge.top),
        'the label sits on the edge',
      ).toBeLessThan(3);
      expect(edge.tag.right).toBeLessThanOrEqual(edge.right);
    });
    // Each has its own edge: two outlines never share one.
    expect(read.edges[1]!.top).toBeGreaterThan(read.edges[0]!.bottom + 1);
    expect(read.edges[2]!.top).toBeGreaterThan(read.edges[1]!.bottom + 1);
    // Nothing of the text changed.
    expect(await j.cmText()).toBe(DOC);
    await j.shot('quarto-column-edges-open');

    // Away from the set, the columns are drawn again, with no outline.
    await j.caretAtEnd();
    await expect(j.page.locator('.rl-columns .rl-columns-row > .rl-column')).toHaveCount(3);
    await expect(j.page.locator('.rl-column-edge')).toHaveCount(0);
  });
});
