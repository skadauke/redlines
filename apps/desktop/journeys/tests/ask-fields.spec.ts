// The question fields of Ask's bubble and the chat (#1380): no scroll bar around one line at any
// window zoom or text size, and the next question the agent suggests, which Tab takes. It shows
// alone, in the placeholder's gray, with no word about the key (#1591).

import { expect, test, type Journey } from '../src/journey.ts';

const DOC = 'The importer ships in April.\n\nThe tests run in CI.\n';

/** Whether `selector`'s field holds its text, or its placeholder, with no scroll bar. */
const fits = (selector: string) =>
  `(() => {
    const field = document.querySelector(${JSON.stringify(selector)});
    if (!field) return 'no field';
    const style = getComputedStyle(field);
    const down = field.scrollHeight > field.clientHeight + 0.5 && style.overflowY !== 'hidden';
    const across = field.scrollWidth > field.clientWidth + 0.5 && style.overflowX !== 'hidden';
    const bar = field.offsetWidth - field.clientWidth - parseFloat(style.borderLeftWidth) - parseFloat(style.borderRightWidth);
    return down || across || bar > 3 ? JSON.stringify({ down, across, bar, h: [field.scrollHeight, field.clientHeight], o: [style.overflowX, style.overflowY] }) : 'fits';
  })()`;

for (const textSize of [1, 2]) {
  test(`the fields show no scroll bar at any zoom, at ${textSize * 100}% text`, async ({
    start,
  }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'clean', textSize });
    await j.press('Control+Meta+c');
    await expect(j.page.locator('.rl-chat-field')).toBeVisible();
    await j.page
      .locator('.cm-content')
      .getByText('The importer ships in April.')
      .click({ clickCount: 3 });
    await j.press('Alt+Meta+a');
    await expect(j.page.locator('.rl-qa textarea')).toBeVisible();
    for (const zoom of [0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2]) {
      await j.page.evaluate((z) => {
        document.documentElement.style.zoom = String(z);
        // The fields size themselves on input, as they do when the window zoom changes and the
        // person types.
        for (const field of document.querySelectorAll('textarea')) {
          field.dispatchEvent(new Event('input', { bubbles: true }));
        }
      }, zoom);
      await j.settle();
      expect(await j.page.evaluate(fits('.rl-chat-field')), `the chat's field at ${zoom}`).toBe(
        'fits',
      );
      expect(await j.page.evaluate(fits('.rl-qa textarea')), `the bubble's field at ${zoom}`).toBe(
        'fits',
      );
      if (zoom === 2) await j.shot(`ask-fields-zoom-200-text-${textSize * 100}`);
    }
  });
}

/** A picture of `locator` and the window around it, for a look at the pixels. */
async function shotAround(
  j: Journey,
  locator: ReturnType<Journey['page']['locator']>,
  name: string,
  pad = 60,
): Promise<void> {
  const box = (await locator.boundingBox())!;
  const window = j.page.viewportSize()!;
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

for (const scheme of ['light', 'dark'] as const) {
  test(`the bubble suggests the next question, and Tab takes it (${scheme})`, async ({ start }) => {
    const j = await start({ doc: DOC, tracking: false, view: 'clean', scheme });
    const bubble = j.page.locator('.rl-qa');
    await j.page
      .locator('.cm-content')
      .getByText('The importer ships in April.')
      .click({ clickCount: 3 });
    await j.press('Alt+Meta+a');
    await j.press('Enter');
    await expect(bubble.locator('.rl-qa-answer')).toBeVisible();
    // The suggestion is the field's, never the answer's.
    await expect(bubble.locator('.rl-qa-answer')).not.toContainText('<<next');
    const field = bubble.locator('textarea');
    await j.shot(`ask-suggestion-${scheme}`);
    await shotAround(j, bubble, `ask-suggestion-bubble-${scheme}`);
    const inBubble = await field.getAttribute('placeholder');
    await expect(field).toHaveAttribute('aria-description', /Press Tab to use it/);
    await j.press('Tab');
    await expect(field).toHaveValue('Who decides when it ships?');
    await expect(field).toBeFocused();

    // The chat holds the Ask as its last turn, and suggests the same. The Chat tab lists the
    // document's conversations (#1592), so the Ask is opened from its bubble, which shows the
    // conversation with its composer.
    await bubble.getByRole('button', { name: 'Open in Chat' }).click();
    await expect(j.page.locator('.rl-chat-field')).toBeVisible();
    const chat = j.page.locator('.rl-chat-field');
    await j.shot(`chat-suggestion-${scheme}`);
    await shotAround(j, chat, `chat-suggestion-field-${scheme}`);
    const inChat = await chat.getAttribute('placeholder');
    // The suggestion alone, in the placeholder's gray, with no word about the key (#1591): a
    // screen reader is told that Tab takes it, as it was.
    expect(inBubble, "the bubble's suggestion").toBe('Who decides when it ships?');
    expect(inChat, "the chat's suggestion").toBe('Who decides when it ships?');
  });
}
