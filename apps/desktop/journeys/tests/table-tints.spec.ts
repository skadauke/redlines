// The tints of deleted and inserted rows and columns, read in the pixels drawn (#2193): no lighter
// line where two tinted cells meet, at a cell edge on a fraction of a pixel, and the lines that divide
// the columns show beside a tinted column.
import { expect, type Journey, test } from '../src/journey.ts';

const LEDGER = (marks: string[]) =>
  `\n\n<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada Lovelace}\n  bo: {name: Bo Chen}\nmarks:\n${marks
    .map((id) => `  ${id}: {by: bo, at: 2026-11-01T10:00Z}`)
    .join('\n')}\n-->\n`;

const TABLES: [string, string][] = [
  [
    'a deleted header',
    '| Apples | 3 | Red |\n| ----- | ----- | ----- |\n| Plums | 7 | Blue |\n\n<!--del g5nb row=0 \\| Fruit \\| Count \\| Color \\|-->' +
      LEDGER(['g5nb']),
  ],
  [
    'deleted rows',
    '| Fruit | Count | Color |\n| ----- | ----- | ----- |\n| Apples | 3 | red |\n| Plums | 7 | blue |\n\n<!--del g5nb row=2 \\| Pears \\| 5 \\| green \\|-->\n<!--del h6nb row=2 \\| Figs \\| 9 \\| purple \\|-->' +
      LEDGER(['g5nb', 'h6nb']),
  ],
  [
    'inserted rows',
    '| Fruit | Count | Color |\n| ----- | ----- | ----- |\n| Apples | 3 | red |\n| <!--ins k3x9 row--> Pears | 5 | green |\n| <!--ins h6nb row--> Figs | 9 | purple |\n| Plums | 7 | blue |' +
      LEDGER(['k3x9', 'h6nb']),
  ],
  [
    'a deleted column beside an inserted one',
    '| Item | <!--ins k3x9 col--> Where | Note |\n| ----- | ----- | ----- |\n| Oil | Shed | dry |\n| Wicks | Cabinet | top |\n\n<!--del j7nb col=3 Count\\n-\\-\\-\\n12\\n40-->' +
      LEDGER(['k3x9', 'j7nb']),
  ],
  [
    'a deleted middle column',
    '| Item | Where |\n| ----- | ----- |\n| Oil | Shed |\n| Wicks | Cabinet |\n\n<!--del j7nb col=2 Count\\n-\\-\\-\\n12\\n40-->' +
      LEDGER(['j7nb']),
  ],
];

type Pixel = [number, number, number];

/** The pixels of the page at the given points, read from a screenshot in the page's own decoder. */
async function pixels(j: Journey, points: [number, number][]): Promise<Pixel[]> {
  const png = (await j.page.screenshot()).toString('base64');
  return j.page.evaluate(
    async ({ png, points }) => {
      const image = new Image();
      image.src = `data:image/png;base64,${png}`;
      await image.decode();
      const canvas = document.createElement('canvas');
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext('2d')!;
      context.drawImage(image, 0, 0);
      const scale = image.width / window.innerWidth;
      return points.map(([x, y]) => {
        const [r, g, b] = context.getImageData(
          Math.round(x * scale),
          Math.round(y * scale),
          1,
          1,
        ).data;
        return [r!, g!, b!] as [number, number, number];
      });
    },
    { png, points },
  );
}

/** Where two tinted cells meet, the left edge of the second, and the line that divides them. */
const meetings = (j: Journey) =>
  j.page.evaluate(() => {
    const tinted = (cell: Element) =>
      cell.closest('.rl-trow.rl-ghost, .rl-trow.rl-ins-row') !== null ||
      cell.matches('.rl-ghost-col, .rl-ins-col');
    const found: {
      edge: number;
      y: number;
      rule: number;
      both: boolean;
      column: boolean;
      border: number;
    }[] = [];
    for (const row of document.querySelectorAll('.rl-trow')) {
      const cells = [...row.querySelectorAll(':scope > .rl-tc')];
      const box = row.getBoundingClientRect();
      cells.forEach((cell, i) => {
        if (i === 0 || !tinted(cell)) return;
        const edge = cell.getBoundingClientRect().left;
        const rule = edge + parseFloat(getComputedStyle(cell, '::after').left);
        found.push({
          edge,
          y: box.bottom - 4,
          rule,
          both: tinted(cells[i - 1]!),
          column: cell.matches('.rl-ghost-col, .rl-ins-col'),
          border: box.bottom - 0.5,
        });
      });
    }
    return found;
  });

const near = (a: Pixel, b: Pixel, by: number) => a.every((v, i) => Math.abs(v - b[i]!) <= by);

test.describe('the tints of table changes @views', () => {
  for (const [name, doc] of TABLES) {
    for (const textSize of [1, 2]) {
      test(`${name}, at ${textSize * 100}%: no line where two cells meet, and the columns' lines show`, async ({
        start,
      }) => {
        const j = await start({ doc, tracking: false, view: 'redlines', textSize });
        await j.caretAtEnd();
        for (const width of [1280, 1111]) {
          await j.page.setViewportSize({ width, height: 800 });
          await j.settle();
          const found = await meetings(j);
          expect(found.length, 'tinted cells meet another cell').toBeGreaterThan(0);
          for (const { edge, y, rule, both, column, border } of found) {
            const at = Math.floor(edge);
            const [tint, before, on, after, lineFloor, lineCeil, bottom, above] = await pixels(j, [
              [at + 4, y],
              [at - 1, y],
              [at, y],
              [at + 1, y],
              [Math.floor(rule), y],
              [Math.ceil(rule), y],
              [Math.floor(rule) + 4, Math.floor(border)],
              [Math.floor(rule) + 4, y],
            ]);
            const where = `${name} at ${width} px, edge ${edge.toFixed(2)}`;
            // The pixels across the meeting are the tint, as inside the cell.
            for (const pixel of both ? [before!, on!, after!] : [on!, after!]) {
              expect(
                near(pixel, tint!, 3),
                `${where}: ${pixel.join(',')} against ${tint!.join(',')}`,
              ).toBe(true);
            }
            // And the line that divides the columns is drawn, not tint.
            // (on the pixel it falls in, or the next: a line at a fraction is drawn on the nearer).
            expect(
              near(lineFloor!, tint!, 2) && near(lineCeil!, tint!, 2),
              `${where}: the line at ${rule.toFixed(2)}`,
            ).toBe(false);
            // A tinted column's reach back to its line leaves the row's bottom rule of the cell
            // before it as it is: the rule there is not the tint above it.
            if (column && !both) {
              expect(near(bottom!, above!, 2), `${where}: the row's rule under the reach`).toBe(
                false,
              );
            }
          }
        }
        if (textSize === 1) await j.shot(name.replace(/ /g, '-'));
      });
    }
  }
});
