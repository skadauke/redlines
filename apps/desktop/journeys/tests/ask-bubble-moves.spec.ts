// Ask's bubble opens about 400 px wide, and moves by its top edge, as Find's bar moves (#1590). It
// is as wide as the margin beside the column leaves it where that is less, and the comment rail
// lays it out where there are comments, until the person moves it.

import { expect, test, type Journey } from '../src/journey.ts';

const DOC = [
  '# The plan',
  '',
  'The importer ships in April, after the security review.',
  '',
  'The tests run in CI on every pull request.',
  '',
  'Nobody has to install anything to read the files.',
  '',
  'We review the plan every Monday. Before the meeting, the security team joins us in the room.',
  '',
].join('\n');

const LEDGER = [
  '<!-- redlines',
  'version: 1',
  'people:',
  '  bo: {name: Bo Chen}',
  'comments:',
  '  c3fm:',
  '    by: bo',
  '    at: 2026-11-27T10:02Z',
  '    text: |-',
  '      Or May?',
  '-->',
].join('\n');

/** The same, with a comment on the first sentence: the rail shows it, in a wide window. */
const WITH_COMMENT = `${DOC.replace('April', '<!--cmt c3fm-->April<!--/c3fm-->')}\n${LEDGER}\n`;

const bubbleBox = async (j: Journey) => (await j.page.locator('.rl-qa').boundingBox())!;

/** The bubble, and the text around it: a picture of the part of the window it is in. */
async function shotBubble(j: Journey, name: string): Promise<void> {
  const box = await bubbleBox(j);
  const window = j.page.viewportSize()!;
  const pad = 80;
  const x = Math.max(0, Math.floor(box.x - pad));
  const y = Math.max(0, Math.floor(box.y - pad));
  await j.shot(name, {
    clip: {
      x,
      y,
      width: Math.min(window.width - x, Math.ceil(box.width + 2 * pad)),
      height: Math.min(window.height - y, Math.ceil(box.height + 2 * pad)),
    },
  });
}

/** Selects the second paragraph, which Ask is opened on. */
async function selectPassage(j: Journey): Promise<void> {
  await j.page.locator('.cm-content').getByText('The tests run in CI').click({ clickCount: 3 });
}

/** Opens Ask on the second paragraph, asks nothing yet. */
async function openAsk(j: Journey): Promise<void> {
  await selectPassage(j);
  await j.press('Alt+Meta+k');
  await expect(j.page.locator('.rl-qa')).toBeVisible();
  await j.settle();
  // The rail slides its notes to make room for the bubble.
  await j.page.waitForTimeout(300);
}

/** Whether the page scrolls across, which a bubble that hangs out of the window makes it do. */
const scrollsAcross = (j: Journey) =>
  j.page.evaluate(() => {
    const scroller = document.querySelector('.cm-scroller')!;
    return scroller.scrollWidth - scroller.clientWidth;
  });

/** Drags the bubble by its top edge, from a point left of the close button, by `dx`, `dy`. */
async function dragByTopEdge(j: Journey, dx: number, dy: number): Promise<void> {
  const box = await bubbleBox(j);
  const x = box.x + 60;
  const y = box.y + 2;
  await j.page.mouse.move(x, y);
  await j.page.mouse.down();
  await j.page.mouse.move(x + dx / 2, y + dy / 2, { steps: 4 });
  await j.page.mouse.move(x + dx, y + dy, { steps: 4 });
  await j.page.mouse.up();
  await j.settle();
}

for (const textSize of [1, 2]) {
  for (const scheme of ['light', 'dark'] as const) {
    const look = `${scheme}${textSize === 2 ? '-200' : ''}`;
    for (const [name, width] of [
      ['wide', 1700],
      ['narrow', 1280],
    ] as const) {
      test(`opens about 400 wide, at a ${name} window's size (${look})`, async ({ start }) => {
        const j = await start({ doc: DOC, tracking: false, view: 'redlines', scheme, textSize });
        await j.page.setViewportSize({ width, height: 800 });
        await j.settle();
        await openAsk(j);
        await shotBubble(j, `ask-width-${name}-${look}`);
        const box = await bubbleBox(j);
        // 400 at the theme's size, which the text size multiplies (but for the window's own limit).
        expect(Math.abs(box.width - Math.min(400 * textSize, width - 32 * textSize))).toBeLessThan(
          2,
        );
        expect(box.x + box.width, 'inside the window').toBeLessThanOrEqual(width - 16);
        expect(await scrollsAcross(j), "the page doesn't scroll across").toBeLessThanOrEqual(0);
      });
    }
  }
}

for (const scheme of ['light', 'dark'] as const) {
  test(`moves by its top edge, and keeps its place while it is open (${scheme})`, async ({
    start,
  }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'redlines', scheme });
    await j.page.setViewportSize({ width: 1700, height: 800 });
    await j.settle();
    await openAsk(j);
    const bubble = j.page.locator('.rl-qa');
    // The top edge has the hand that takes hold.
    expect(await bubble.locator('.rl-qa-grip').evaluate((el) => getComputedStyle(el).cursor)).toBe(
      'grab',
    );
    const placed = await bubbleBox(j);
    await j.shot(`ask-moves-placed-${scheme}`);

    // As far across as the window lets it go: at 200% text size the bubble is 800 wide and stands
    // over the column, 170 from the window's left edge, which it never leaves (#1857).
    const across = Math.min(520, Math.floor(placed.x) - 40);
    await dragByTopEdge(j, -across, 200);
    const moved = await bubbleBox(j);
    expect(Math.abs(moved.x - (placed.x - across)), 'moved across').toBeLessThan(2);
    expect(Math.abs(moved.y - (placed.y + 200)), 'moved down').toBeLessThan(2);
    expect(moved.width, 'its width stays').toBeCloseTo(placed.width, 0);
    await j.shot(`ask-moves-moved-${scheme}`);

    // It keeps its place: a question and its answer, and a window of another size.
    await j.page.locator('.rl-qa textarea').fill('When does the importer ship?');
    await j.press('Enter');
    const allow = bubble.getByRole('button', { name: 'Just This Document' });
    if (await allow.isVisible({ timeout: 1500 }).catch(() => false)) await allow.click();
    await expect(bubble.locator('.rl-qa-answer')).toBeVisible({ timeout: 6000 });
    await j.settle();
    const answered = await bubbleBox(j);
    expect([Math.round(answered.x), Math.round(answered.y)]).toEqual([
      Math.round(moved.x),
      Math.round(moved.y),
    ]);
    await j.shot(`ask-moves-answered-${scheme}`);
    await j.page.setViewportSize({ width: 1500, height: 800 });
    await j.settle();
    const narrower = await bubbleBox(j);
    expect([Math.round(narrower.x), Math.round(narrower.y)]).toEqual([
      Math.round(moved.x),
      Math.round(moved.y),
    ]);
  });

  test(`stays in the window as it is moved, and the next one is placed by its text (${scheme})`, async ({
    start,
  }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'redlines', scheme });
    await j.page.setViewportSize({ width: 1700, height: 800 });
    await j.settle();
    await openAsk(j);
    const placed = await bubbleBox(j);
    // As far up and to the left as the pointer goes.
    await dragByTopEdge(j, -4000, -4000);
    const top = await bubbleBox(j);
    expect(top.x, 'it moved to the left edge').toBeLessThan(40);
    expect(top.x, 'not past the left edge').toBeGreaterThanOrEqual(0);
    expect(top.y, 'it moved up').toBeLessThan(placed.y);
    expect(top.y, 'not above the page').toBeGreaterThanOrEqual(0);
    expect(top.y, 'not under the title bar').toBeGreaterThanOrEqual(40);
    await j.shot(`ask-moves-corner-${scheme}`);
    // As far down and to the right.
    await dragByTopEdge(j, 4000, 4000);
    const foot = await bubbleBox(j);
    expect(foot.x + foot.width, 'it moved to the right edge').toBeGreaterThan(1700 - 40);
    expect(foot.x + foot.width, 'not past the right edge').toBeLessThanOrEqual(1700);
    expect(foot.y, 'its top edge is in the window').toBeLessThan(800 - 20);
    // The close button, and the next bubble is placed by its text again.
    await j.page.locator('.rl-qa').getByRole('button', { name: 'Close' }).click();
    await expect(j.page.locator('.rl-qa')).toBeHidden();
    await openAsk(j);
    const again = await bubbleBox(j);
    expect(Math.abs(again.y - placed.y)).toBeLessThan(40);
  });

  test(`hangs the close button's hint from the bubble's right edge, inside the window (${scheme})`, async ({
    start,
  }) => {
    const j = await start({ doc: WITH_COMMENT, tracking: false, view: 'redlines', scheme });
    await j.page.setViewportSize({ width: 1280, height: 800 });
    await j.settle();
    await openAsk(j);
    await j.page.locator('.rl-qa .rl-qa-close').hover();
    const hint = j.page.locator('.rl-qa .rl-qa-close .rl-hint');
    await expect(hint).toBeVisible({ timeout: 3000 });
    await j.settle();
    const [shown, box] = [(await hint.boundingBox())!, await bubbleBox(j)];
    expect(shown.x + shown.width, 'not past the bubble').toBeLessThanOrEqual(
      box.x + box.width + 0.5,
    );
    expect(shown.x, 'in the window').toBeGreaterThanOrEqual(0);
    await shotBubble(j, `ask-close-hint-${scheme}`);
  });

  for (const width of [1700, 1280, 1100]) {
    test(`next to the comment rail, in a window ${width} wide, it is inside the window (${scheme})`, async ({
      start,
    }) => {
      const j = await start({ doc: WITH_COMMENT, tracking: false, view: 'redlines', scheme });
      await j.page.setViewportSize({ width, height: 800 });
      await j.settle();
      await openAsk(j);
      const box = await bubbleBox(j);
      expect(box.x + box.width, 'inside the window').toBeLessThanOrEqual(width - 16);
      expect(await scrollsAcross(j), "the page doesn't scroll across").toBeLessThanOrEqual(0);
      expect(box.width, 'no narrower than a note').toBeGreaterThanOrEqual(248);
      if (width !== 1100) await shotBubble(j, `ask-rail-${width}-${scheme}`);
    });
  }

  test(`moved out of the margin, it is as wide as it wants, and its edge can widen it (${scheme})`, async ({
    start,
  }) => {
    const j = await start({ doc: WITH_COMMENT, tracking: false, view: 'redlines', scheme });
    // The width it wants: 400 at the theme's size, which the text size multiplies.
    const wants = 400 * j.options.textSize;
    // In the rail at 1,280 the margin leaves it less than the 400 it wants. At 200% text size a
    // window that wide has no rail (the column fills it), and the one of 1,700 has, whose margin
    // leaves it less than its 800 (#1857).
    await j.page.setViewportSize({ width: j.options.textSize > 1 ? 1700 : 1280, height: 800 });
    await j.settle();
    await openAsk(j);
    await expect(j.page.locator('.rl-qa')).toHaveClass(/rl-qa-railed/);
    const held = await bubbleBox(j);
    expect(held.width, 'held to the margin').toBeLessThan(wants - 1);
    await dragByTopEdge(j, -500, 120);
    const moved = await bubbleBox(j);
    expect(Math.abs(moved.width - wants), 'as wide as it wants').toBeLessThan(2);
    // Its right edge makes it wider than the margin ever left it.
    const edge = (await j.page.locator('.rl-qa .rl-qa-edge-right').boundingBox())!;
    const [x, y] = [edge.x + edge.width / 2, edge.y + edge.height / 2];
    await j.page.mouse.move(x, y);
    await j.page.mouse.down();
    await j.page.mouse.move(x + 60, y, { steps: 4 });
    await j.page.mouse.move(x + 120, y, { steps: 4 });
    await j.page.mouse.up();
    await j.settle();
    expect((await bubbleBox(j)).width, 'wider by its edge').toBeGreaterThan(wants + 100);
    await j.shot(`ask-moved-wider-${scheme}`);
  });

  test(`next to the comment rail, moved, it lets the notes go back to their places (${scheme})`, async ({
    start,
  }) => {
    const j = await start({ doc: WITH_COMMENT, tracking: false, view: 'redlines', scheme });
    await j.page.setViewportSize({ width: 1700, height: 800 });
    await j.settle();
    const note = j.page.locator('.rl-note').first();
    const noteTop = async () => (await note.boundingBox())!.y;
    // Its place with the passage selected, as it is once the bubble has moved. Before the click
    // the caret is in the heading's "#", which makes the heading's line a little lower and so
    // puts the note a little higher (3 px, and 6 at 200% text size): that isn't the bubble's doing.
    await selectPassage(j);
    await j.settle();
    const alone = await noteTop();
    await openAsk(j);
    const bubble = j.page.locator('.rl-qa');
    await expect(bubble).toHaveClass(/rl-qa-railed/);
    await dragByTopEdge(j, -500, 150);
    await expect(bubble).not.toHaveClass(/rl-qa-railed/);
    await j.page.waitForTimeout(300);
    expect(Math.abs((await noteTop()) - alone), 'the note is where it was').toBeLessThan(3);
    await j.shot(`ask-rail-moved-${scheme}`);
  });
}
