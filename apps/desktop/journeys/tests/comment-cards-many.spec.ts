// Many comments (#1377): 30 comments in 10 paragraphs, some with replies. Cards are compact at rest
// (the first two lines and "N replies"), so that they stay near their text; the selected card is
// whole. The journey measures how far below its text each card on screen sits, and prints it.

import { expect, test, type Journey } from '../src/journey.ts';

const WORDS =
  'The importer reads each file in turn and writes what it finds to the log before the exporter takes over, which keeps the two apart and lets either be replaced without the other noticing much at all.';

const PEOPLE = ['ada', 'bo', 'claude-ada'];
const SAYS = [
  'Is this still true?',
  'This sentence carries two ideas; could we split it so that each one gets its own line and its own example, as the section above does?',
  'Which log? We have three of them now, and the one the importer writes to moved last month when the service was split, so a reader following this would look in the wrong place.',
];

/** Paragraph `p`'s comment `k`: its id, and where it is. */
const id = (p: number, k: number) => `c${'bcdfghjkmn'[p]}${'pqr'[k]}z`;

function documentWithComments(): string {
  const paragraphs: string[] = [];
  const threads: string[] = [];
  for (let p = 0; p < 10; p++) {
    const words = WORDS.split(' ');
    // Three comments on words near the start, the middle and the end of the paragraph.
    for (const [k, at] of [3, 14, 28].entries()) {
      words[at] = `<!--cmt ${id(p, k)}-->${words[at]}<!--/${id(p, k)}-->`;
    }
    paragraphs.push(words.join(' '));
    for (let k = 0; k < 3; k++) {
      const replies = (p + k) % 3;
      threads.push(
        `  ${id(p, k)}:`,
        `    by: ${PEOPLE[(p + k) % 3]}`,
        '    at: 2026-11-27T09:41Z',
        ...(replies
          ? [
              '    replies:',
              ...Array.from({ length: replies }, (_, r) => [
                `      - id: r${'bcdfghjkmn'[p]}${'pqr'[k]}${'stv'[r]}`,
                `        by: ${PEOPLE[(p + k + r + 1) % 3]}`,
                '        at: 2026-11-27T10:00Z',
                '        text: |-',
                '          Agreed, and the same holds for the paragraph after this one.',
              ]).flat(),
            ]
          : []),
        '    text: |-',
        `      Note ${p * 3 + k + 1}. ${SAYS[(p * 3 + k) % 3]}`,
      );
    }
  }
  return `${paragraphs.join('\n\n')}\n\n<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada Lovelace}\n  bo: {name: Bo Chen}\n  claude-ada: {name: Claude, agent: true, for: ada}\ncomments:\n${threads.join('\n')}\n-->\n`;
}

const DOC = documentWithComments();

/**
 * How far below the first line of its text each card on screen sits, in pixels, by its paragraph:
 * found by the note's number ("Note 7."), so that it reads any build, with or without compact cards.
 */
async function drift(j: Journey): Promise<{ paragraph: number; drift: number }[]> {
  return j.page.evaluate((doc) => {
    const view = window.__redlines!.editor.view;
    const out: { paragraph: number; drift: number }[] = [];
    for (const note of document.querySelectorAll<HTMLElement>('.rl-note')) {
      const box = note.getBoundingClientRect();
      if (box.bottom < 0 || box.top > window.innerHeight || box.height === 0) continue;
      const n = /Note (\d+)\./.exec(note.textContent ?? '')?.[1];
      if (!n) continue;
      const index = Number(n) - 1;
      const p = Math.floor(index / 3);
      const k = index % 3;
      const tag = `<!--cmt c${'bcdfghjkmn'[p]}${'pqr'[k]}z-->`;
      const at = view.coordsAtPos(doc.indexOf(tag) + tag.length);
      if (!at) continue;
      out.push({ paragraph: p + 1, drift: Math.round(box.top - at.top) });
    }
    return out;
  }, DOC);
}

test.describe('many comments @review', () => {
  test('cards stay near their text: compact at rest, whole when selected', async ({ start }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'redlines' });
    await j.settle();
    const compactRail = (await j.page.locator('.rl-rail-compact').count()) > 0;
    const measured = await drift(j);
    console.log(`#1377 drift (${j.info.project.name}): ${JSON.stringify(measured)}`);
    await j.shot('many-at-rest');
    if (compactRail) {
      // At 200% the rail is dots: a dot shows its card whole.
      await j.page.locator('.rl-note-dot').nth(4).click();
      await expect(j.page.locator('.rl-note-open')).toBeVisible();
      await j.shot('many-dot-open');
      return;
    }
    // Compact, with the replies counted.
    const cards = j.page.locator('.rl-note');
    expect(await j.page.locator('.rl-note.rl-note-compact').count()).toBeGreaterThan(0);
    await expect(j.page.locator('.rl-note-replies').first()).toBeVisible();
    // Hovered, a card opens over the one below, which stays where it was.
    const second = cards.nth(1);
    const third = cards.nth(2);
    const before = await third.boundingBox();
    await second.hover();
    await j.page.waitForTimeout(200);
    expect((await third.boundingBox())?.y).toBe(before?.y);
    await j.shot('many-hover');
    // Hovering card after card, each in turn under the one opened before it: no other card moves,
    // and the hovered one stays inside the window.
    const tops = async () =>
      j.page
        .locator('.rl-note')
        .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().y));
    const atRest = await tops();
    const count = await cards.count();
    for (let i = 0; i < Math.min(count, 8); i++) {
      const card = cards.nth(i);
      const box = await card.boundingBox();
      if (!box || box.y + 10 > (j.page.viewportSize()?.height ?? 0)) continue;
      await j.page.mouse.move(box.x + box.width / 2, box.y + 10);
      await j.page.waitForTimeout(150);
      const now = await tops();
      const opened = await card.boundingBox();
      expect(opened!.y + opened!.height, `card ${i} in the window`).toBeLessThanOrEqual(
        j.page.viewportSize()!.height,
      );
      now.forEach((y, k) => {
        if (k !== i) expect(y, `card ${k} while ${i} is hovered`).toBe(atRest[k]);
      });
    }
    // Selected (a click in its text), the card is whole and the others make room.
    await j.page.mouse.move(5, 5);
    await j.click('each');
    await j.settle();
    await expect(j.page.locator('.rl-note-selected')).toHaveCount(1);
    await expect(j.page.locator('.rl-note-selected')).not.toHaveClass(/rl-note-compact/);
    await j.shot('many-selected');
  });
});

test.describe('a run under way @review', () => {
  test('at 200%, where the rail is dots, its card shows until the run ends', async ({ start }) => {
    const j = await start({
      doc: 'The importer reads each file in turn.\n\nA second paragraph of text.\n',
      tracking: false,
      view: 'redlines',
      textSize: 2,
    });
    await j.selectText('each file');
    await j.press('Alt+Meta+m');
    const box = j.page.locator('.rl-note-box textarea');
    await expect(box).toBeVisible();
    await box.pressSequentially('@claude why one at a time?');
    await box.press('Meta+Enter');
    await expect(j.page.locator('.rl-rail-compact')).toHaveCount(1);
    // The run's live line: its card stays open over the page while the run is under way.
    const live = j.page.locator('.rl-note.rl-note-open');
    await expect(live).toBeVisible();
    await expect(live.locator('.rl-note-text').first()).toHaveText('@claude why one at a time?');
    await j.shot('run-under-way-200');
    // The run ends with Claude's reply: the card goes back to its dot.
    await expect.poll(() => j.text(), { timeout: 5000 }).toContain('Scripted reply');
    await expect(j.page.locator('.rl-note.rl-note-open')).toHaveCount(0);
    await j.shot('run-ended-200');
  });
});
