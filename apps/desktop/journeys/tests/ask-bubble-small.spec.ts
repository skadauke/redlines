// Ask's bubble made as small as it goes (#1589): it never gets smaller than its field and its agent
// row need, and grows to hold them and the newest turn down to two lines of its answer, under the
// agent's name, so that nothing in it overlaps another part or hangs out of its box over the text
// behind.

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

/** The parts of the bubble, and whether each lies inside its box and clear of the others. */
const MEASURE = `(() => {
  const box = (el) => { const r = el.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, height: r.height, width: r.width }; };
  const root = document.querySelector('.rl-qa');
  const parts = {
    exchange: root.querySelector('.rl-qa-exchange'),
    actions: root.querySelector('.rl-qa-actions'),
    field: root.querySelector('.rl-qa-composer textarea'),
    who: root.querySelector('.rl-qa-who'),
    ask: root.querySelector('.rl-qa-composer .rl-note-button'),
    close: root.querySelector('.rl-qa-close'),
  };
  const out = { root: box(root), parts: {}, outside: [], overlapping: [] };
  const rootBox = out.root;
  for (const [name, el] of Object.entries(parts)) {
    if (!el || el.hidden || el.getClientRects().length === 0) continue;
    out.parts[name] = box(el);
    const b = out.parts[name];
    if (b.top < rootBox.top - 0.5 || b.bottom > rootBox.bottom + 0.5 || b.left < rootBox.left - 0.5 || b.right > rootBox.right + 0.5) out.outside.push(name);
  }
  // The field and the agent row sit one under the other, and never across.
  const field = out.parts.field, who = out.parts.who;
  if (field && who && field.bottom > who.top + 0.5 && field.top < who.bottom - 0.5) out.overlapping.push('field/who');
  const ex = parts.exchange;
  out.exchangeShown = ex ? { client: ex.clientHeight, scroll: ex.scrollHeight } : null;
  // The newest turn's answer: the lines it is laid out in, and how many of them show whole in the
  // exchange, which scrolls, with the agent's name over them.
  const turn = ex && ex.lastElementChild;
  const answer = turn && turn.querySelector('.rl-qa-answer');
  if (answer) {
    const view = ex.getBoundingClientRect();
    const walker = document.createTreeWalker(answer, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    const boxes = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (!node.textContent.trim()) continue;
      range.selectNodeContents(node);
      for (const r of range.getClientRects()) if (r.height > 0) boxes.push([r.top, r.bottom]);
    }
    boxes.sort((a, b) => a[0] - b[0]);
    const lines = [];
    for (const [top, bottom] of boxes) {
      const last = lines[lines.length - 1];
      if (last && top < last.bottom - 1) last.bottom = Math.max(last.bottom, bottom);
      else lines.push({ top, bottom });
    }
    const head = turn.querySelector('.rl-note-head').getBoundingClientRect();
    out.answer = {
      lines: lines.length,
      shown: lines.filter((l) => l.top >= view.top - 0.5 && l.bottom <= view.bottom + 0.5).length,
      nameShown: head.top >= view.top - 0.5 && head.bottom <= view.bottom + 0.5,
    };
  }
  out.fieldOverflow = parts.field ? { client: parts.field.clientHeight, scroll: parts.field.scrollHeight } : null;
  return out;
})()`;

type Measure = {
  outside: string[];
  overlapping: string[];
  exchangeShown: { client: number; scroll: number };
  fieldOverflow: { client: number; scroll: number };
  root: { height: number };
  /** The newest turn's answer, when it has one. */
  answer?: { lines: number; shown: number; nameShown: boolean };
};

/** What shows of the bubble is whole: inside its box, apart, the field's text uncut. */
async function expectHolds(j: Journey, textSize: number, what: string): Promise<Measure> {
  const found = await j.page.evaluate<Measure>(MEASURE);
  expect(found.outside, `${what}: parts of the bubble hang out of its box`).toEqual([]);
  expect(found.overlapping, `${what}: parts of the bubble overlap`).toEqual([]);
  expect(found.fieldOverflow.scroll, `${what}: the field's text is cut off`).toBeLessThanOrEqual(
    found.fieldOverflow.client + 1,
  );
  // The agent's name shows, and two lines of the answer under it, or all of it when it is shorter.
  // This is what it holds at the least, and the exchange is not squeezed away.
  if (found.answer) {
    expect(found.answer.nameShown, `${what}: the agent's name is out of view`).toBe(true);
    expect(
      found.answer.shown,
      `${what}: two lines of the answer show (of ${found.answer.lines})`,
    ).toBeGreaterThanOrEqual(Math.min(2, found.answer.lines));
  } else {
    expect(
      found.exchangeShown.client,
      `${what}: the exchange is squeezed away`,
    ).toBeGreaterThanOrEqual(Math.min(found.exchangeShown.scroll, 30 * textSize));
  }
  return found;
}

/**
 * A picture of the bubble and the text around it, for a look at the pixels: of its box and of the
 * parts that hang out of it, if any do.
 */
async function shotBubble(j: Journey, name: string): Promise<void> {
  const box = await j.page.evaluate(() => {
    const root = document.querySelector('.rl-qa')!;
    const first = root.getBoundingClientRect();
    let { left, top, right, bottom } = first;
    const parts = root.querySelectorAll(
      '.rl-qa-exchange, .rl-qa-live, .rl-qa-actions, .rl-qa-composer, .rl-qa-composer *',
    );
    for (const part of parts) {
      const at = part.getBoundingClientRect();
      if (at.width === 0 && at.height === 0) continue;
      left = Math.min(left, at.left);
      top = Math.min(top, at.top);
      right = Math.max(right, at.right);
      bottom = Math.max(bottom, at.bottom);
    }
    return { x: left, y: top, width: right - left, height: bottom - top };
  });
  const window = j.page.viewportSize()!;
  const pad = 70;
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

/** Drags the bubble's corner up and to the left, as far as it goes. */
async function makeSmallest(j: Journey): Promise<void> {
  const corner = await j.page.locator('.rl-qa .rl-qa-edge-corner').boundingBox();
  const x = corner!.x + corner!.width / 2;
  const y = corner!.y + corner!.height / 2;
  await j.page.mouse.move(x, y);
  await j.page.mouse.down();
  await j.page.mouse.move(x - 700, y - 700, { steps: 8 });
  await j.page.mouse.up();
  await j.settle();
}

/** Opens Ask on the first paragraph's sentence. */
async function openAsk(j: Journey): Promise<void> {
  await j.page.getByText('The importer ships in April').click({ clickCount: 3 });
  await j.press('Alt+Meta+a');
  await expect(j.page.locator('.rl-qa')).toBeVisible();
}

/** Asks, and waits for the answer, and for the suggestion of the next question in the field. */
async function askAndWait(j: Journey, question: string): Promise<void> {
  const bubble = j.page.locator('.rl-qa');
  await j.page.locator('.rl-qa textarea').fill(question);
  await j.press('Enter');
  const allow = bubble.getByRole('button', { name: 'Just This Document' });
  if (await allow.isVisible({ timeout: 1500 }).catch(() => false)) await allow.click();
  await expect(bubble.locator('.rl-qa-answer')).toBeVisible({ timeout: 6000 });
  await expect(bubble.locator('textarea')).toHaveAttribute('placeholder', /^Who decides/);
  await j.settle();
}

for (const textSize of [1, 2]) {
  for (const scheme of ['light', 'dark'] as const) {
    const look = `${scheme}${textSize === 2 ? '-200' : ''}`;

    test(`a bubble made as small as it goes still holds its answer, field and agent row (${look})`, async ({
      start,
    }) => {
      const j = await start({ doc: DOC, tracking: false, view: 'redlines', scheme, textSize });
      await openAsk(j);
      await askAndWait(j, 'When does the importer ship?');
      await shotBubble(j, `ask-small-default-${look}`);

      await makeSmallest(j);
      await shotBubble(j, `ask-small-smallest-${look}`);
      await expectHolds(j, textSize, 'at the smallest size');

      // A longer question wraps the field, in the same small bubble, and the bubble grows to fit.
      const before = (await j.page.locator('.rl-qa').boundingBox())!.height;
      await j.page
        .locator('.rl-qa textarea')
        .fill(
          'Is there anything else the security review has to decide before the importer ships?',
        );
      await j.settle();
      await shotBubble(j, `ask-small-typing-${look}`);
      const typed = await expectHolds(j, textSize, 'with a longer question');
      expect(typed.root.height, 'the bubble grew with its field').toBeGreaterThan(before + 10);
    });

    test(`a bubble made small before it has an answer grows to hold the answer when it comes (${look})`, async ({
      start,
    }) => {
      const j = await start({ doc: DOC, tracking: false, view: 'redlines', scheme, textSize });
      await openAsk(j);
      await makeSmallest(j);
      await shotBubble(j, `ask-small-fresh-${look}`);
      const fresh = await expectHolds(j, textSize, 'before a question');

      await askAndWait(j, 'When does the importer ship?');
      await shotBubble(j, `ask-small-answered-${look}`);
      const answered = await expectHolds(j, textSize, 'with the answer');
      expect(answered.root.height, 'the bubble grew to hold the answer').toBeGreaterThan(
        fresh.root.height + 40,
      );
    });
  }
}
