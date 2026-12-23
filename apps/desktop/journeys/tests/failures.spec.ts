// Every failure of a run says what happened and offers one thing to do next (#1878), in the same
// line in Ask's bubble, a comment's thread and the chat. The page's scripted agent fails with a
// cause when the last line of a question or a comment says `fail <cause>`, and `fail once <cause>`
// answers when it is tried again (src/dev-agents.ts). Each row of the table in docs/design.md §8.6
// is a picture here, for the look review.

import { expect, test, type Journey } from '../src/journey.ts';

const DOC = 'The importer ships in April.\n\nThe tests run in CI.\n';

/** Each cause: its words (src/dev-agents.ts), its button, and where in Preferences it opens. */
const ROWS: [string, string, string, unknown][] = [
  ['not-installed', "Claude isn't installed on this Mac.", 'Install…', { agent: 'claude' }],
  [
    'too-old',
    'Claude Code 2.1.201 is too old. Update it to 2.1.318 or newer.',
    'Update…',
    { agent: 'claude' },
  ],
  // Sign In… starts the agent's own sign-in in its sheet (#1878).
  ['signed-out', "Claude isn't signed in.", 'Sign In…', { agent: 'claude', signIn: true }],
  ['no-agent', 'There is no agent named claude here.', 'Set Up an Agent…', 'add'],
  ['model', "Claude can't use the model that was chosen.", 'Choose a Model…', { agent: 'claude' }],
  [
    'unsupported',
    'Claude speaks a version of the Agent Client Protocol that Redlines doesn’t.',
    'Choose an Agent…',
    null,
  ],
  ['network', "Claude can't reach the network.", 'Try Again', undefined],
  ['limit', 'Claude has hit its usage limit.', 'Try Again', undefined],
  ['busy', 'Claude is overloaded right now.', 'Try Again', undefined],
  ['timed-out', 'Claude stopped: it took too long.', 'Try Again', undefined],
  ['stopped', 'Stopped.', 'Try Again', undefined],
  ['changed', 'The document changed, so Claude stopped.', 'Try Again', undefined],
  [
    'tools',
    "Claude couldn't start Redlines' tools. If it happens again, restart Redlines.",
    'Try Again',
    undefined,
  ],
];

/** What the page last asked Preferences for: its pane, and where in it (`null` for nowhere). */
const PANE_REQUEST = 'redlines.preferences-pane';

/**
 * What the Preferences window says when it starts an agent's sign-in (agent-changes.ts), which the
 * dev page has no Preferences window to say: the journey says it, as that window would.
 */
async function preferencesSignsIn(j: Journey, agent: string): Promise<void> {
  await j.page.evaluate((agent) => {
    window.dispatchEvent(
      new StorageEvent('storage', {
        key: 'redlines.agent-signing-in',
        newValue: JSON.stringify({ agent, at: Date.now() }),
      }),
    );
  }, agent);
}

test.describe('a failure says what to do, with one button', () => {
  test('in Ask’s bubble, for every cause, and Try Again asks again', async ({ start }) => {
    // Fifteen failures in a row, each a moment of the scripted agent's, and the notice of each button
    // that opens Preferences, which the page says only it has.
    test.setTimeout(240_000);
    const j = await start({
      doc: DOC,
      tracking: false,
      view: 'clean',
      settings: { agentAccess: 'document' },
    });
    const bubble = j.page.locator('.rl-qa');
    await j.page.getByText('The importer ships in April.').click({ clickCount: 3 });
    await j.press('Alt+Meta+k');
    await expect(bubble).toBeVisible();
    const field = bubble.locator('textarea');
    const failed = bubble.locator('.rl-live-line-failed');
    for (const [cause, words, label, place] of ROWS) {
      await field.fill(`fail ${cause}`);
      await j.press('Enter');
      await expect(failed.getByRole('button', { name: label })).toBeVisible({ timeout: 6000 });
      await expect(failed).toContainText(words);
      // One button that does the next thing, then the log, smaller, then the cross.
      await expect(failed.locator('.rl-live-line-do')).toHaveCount(1);
      await expect(failed.getByRole('button', { name: 'Show log' })).toBeVisible();
      // Nothing raw, and no command to type.
      expect(await failed.innerText()).not.toMatch(/`|<!--|auth login|codex login/);
      await j.shot(`failure-ask-${cause}`);
      // A button that puts it right opens Preferences › Agents where it is put right: the sheet of
      // the agent that failed, Add Agent…, or the list (the page asks as the app does).
      if (place !== undefined) {
        await j.page.evaluate((key) => localStorage.removeItem(key), PANE_REQUEST);
        await failed.getByRole('button', { name: label }).click();
        const asked = await j.page.evaluate(
          (key) =>
            JSON.parse(localStorage.getItem(key) ?? 'null') as Record<string, unknown> | null,
          PANE_REQUEST,
        );
        expect(asked?.['pane'], label).toBe('agents');
        expect(asked?.['action'] ?? null, label).toEqual(place);
        // Once Preferences says the sign-in has started, what is left to do here is to try again.
        if (cause === 'signed-out') {
          await expect(failed.getByRole('button', { name: 'Sign In…' })).toBeVisible();
          await preferencesSignsIn(j, 'claude');
          await expect(failed.getByRole('button', { name: 'Try Again' })).toBeVisible();
          await expect(failed.getByRole('button', { name: 'Sign In…' })).toHaveCount(0);
        }
        // The page says Preferences are in the app: gone before the next row's picture.
        await expect(j.page.getByText('Preferences are in the app.')).toBeHidden({
          timeout: 20_000,
        });
      }
    }

    await field.fill('fail once network');
    await j.press('Enter');
    await expect(failed.getByRole('button', { name: 'Try Again' })).toBeVisible({ timeout: 6000 });
    await failed.getByRole('button', { name: 'Try Again' }).click();
    const answer = bubble.locator('.rl-qa-answer');
    await expect(answer).toContainText('scripted answer', { timeout: 8000 });
    await expect(failed).toHaveCount(0);
    await j.shot('failure-ask-tried-again');
  });

  test('for an OpenClaw agent, whose connection is the one to check', async ({ start }) => {
    // Only a connection's agent is refused its token or not reached: a program on this Mac signs
    // in (#1929). Moby, the page's OpenClaw agent, fails with them (`?openclaw`).
    const j = await start({
      doc: DOC,
      tracking: false,
      view: 'clean',
      query: '?openclaw',
      settings: { defaultAgent: 'moby' },
    });
    const bubble = j.page.locator('.rl-qa');
    await j.page.getByText('The importer ships in April.').click({ clickCount: 3 });
    await j.press('Alt+Meta+k');
    await expect(bubble).toBeVisible();
    const field = bubble.locator('textarea');
    const failed = bubble.locator('.rl-live-line-failed');
    const ROWS: [string, string, string, unknown][] = [
      [
        'refused',
        'Moby stopped: it didn’t accept the token.',
        'Check Connection…',
        { agent: 'moby' },
      ],
      [
        'unreachable',
        'Moby couldn’t be reached: the connection was refused.',
        'Try Again',
        undefined,
      ],
    ];
    let allowed = false;
    for (const [cause, words, label, place] of ROWS) {
      await field.fill(`fail ${cause}`);
      await j.press('Enter');
      // Asked first what it is sent, once.
      if (!allowed) {
        await bubble.getByRole('button', { name: 'Allow', exact: true }).click();
        allowed = true;
      }
      await expect(failed.getByRole('button', { name: label })).toBeVisible({ timeout: 8000 });
      await expect(failed).toContainText(words);
      await expect(failed.locator('.rl-live-line-name')).toHaveText('Moby');
      await j.shot(`failure-ask-${cause}`);
      if (place !== undefined) {
        await j.page.evaluate((key) => localStorage.removeItem(key), PANE_REQUEST);
        await failed.getByRole('button', { name: label }).click();
        const asked = await j.page.evaluate(
          (key) =>
            JSON.parse(localStorage.getItem(key) ?? 'null') as Record<string, unknown> | null,
          PANE_REQUEST,
        );
        expect(asked?.['pane'], label).toBe('agents');
        expect(asked?.['action'], label).toEqual(place);
        await expect(j.page.getByText('Preferences are in the app.')).toBeHidden({
          timeout: 20_000,
        });
      }
    }
  });

  test('in a comment’s thread, and Try Again runs it again', async ({ start }) => {
    const j = await start({
      doc: DOC,
      tracking: false,
      view: 'redlines',
      settings: { agentAccess: 'document' },
    });
    /** Comments on `word` with `text`, and returns the thread's note. */
    const comment = async (word: string, text: string) => {
      await j.selectText(word);
      await j.press('Alt+Meta+m');
      const box = j.page.locator('.rl-note-box textarea');
      await expect(box).toBeVisible();
      await box.fill(text);
      await j.page.locator('.rl-note-box').getByRole('button', { name: 'Post' }).click();
      return j.page.locator('.rl-note', { hasText: text });
    };
    const signedOut = await comment('importer', '@claude fail signed-out');
    const line = signedOut.locator('.rl-live-line-failed');
    await expect(line.getByRole('button', { name: 'Sign In…' })).toBeVisible({ timeout: 6000 });
    await expect(line).toContainText("Claude isn't signed in.");
    await j.shot('failure-comment-signed-out');
    // Sign In… starts the sign-in in Claude's sheet in Preferences, and the line then offers Try
    // Again (#1878).
    await j.page.evaluate((key) => localStorage.removeItem(key), PANE_REQUEST);
    // From the keyboard, which is where the focus matters.
    await line.getByRole('button', { name: 'Sign In…' }).focus();
    await j.page.keyboard.press('Enter');
    const asked = await j.page.evaluate(
      (key) => JSON.parse(localStorage.getItem(key) ?? 'null') as Record<string, unknown> | null,
      PANE_REQUEST,
    );
    expect(asked?.['action']).toEqual({ agent: 'claude', signIn: true });
    // Sign In… until Preferences says it started the sign-in, then Try Again, with the focus kept.
    await expect(line.getByRole('button', { name: 'Sign In…' })).toBeFocused();
    await preferencesSignsIn(j, 'claude');
    await expect(line.getByRole('button', { name: 'Try Again' })).toBeVisible();
    await expect(line.getByRole('button', { name: 'Try Again' })).toBeFocused();
    await expect(j.page.getByText('Preferences are in the app.')).toBeHidden({ timeout: 20_000 });
    await j.shot('failure-comment-signing-in');

    // The script fails this one once: Try Again runs the same post, and Claude replies.
    const network = await comment('tests', '@claude fail once network');
    const again = network.locator('.rl-live-line-failed');
    await expect(again.getByRole('button', { name: 'Try Again' })).toBeVisible({ timeout: 6000 });
    await j.shot('failure-comment-network');
    await again.getByRole('button', { name: 'Try Again' }).click();
    await expect(network).toContainText('Scripted reply, for development.', { timeout: 8000 });
    await expect(again).toHaveCount(0);
    await j.shot('failure-comment-tried-again');
  });

  test('in the chat, and the message that failed stays in its history', async ({ start }) => {
    const j = await start({
      doc: DOC,
      tracking: false,
      view: 'clean',
      settings: { agentAccess: 'document' },
    });
    await j.press('Control+Meta+s');
    await j.page.getByRole('tab', { name: 'Chat' }).click();
    const chat = j.page.locator('.rl-chat');
    await expect(chat).toBeVisible();
    const field = chat.locator('.rl-chat-field');
    await field.fill('fail once limit');
    await field.press('Enter');
    const failed = chat.locator('.rl-chat-live .rl-live-line-failed');
    await expect(failed.getByRole('button', { name: 'Try Again' })).toBeVisible({ timeout: 6000 });
    await expect(failed).toContainText('usage limit');
    await j.shot('failure-chat-limit');
    await failed.getByRole('button', { name: 'Try Again' }).click();
    await expect(chat.locator('.rl-chat-theirs')).toContainText('scripted answer', {
      timeout: 8000,
    });
    await expect(chat.locator('.rl-chat-ended')).toHaveText(
      'Couldn’t answer: Claude has hit its usage limit.',
    );
    await j.shot('failure-chat-tried-again');
  });
  // The chat's line is at the pane's sizes, which follow the window zoom, never the text size; in
  // Ask's bubble it follows the text size, as the notes do (#2340).
  for (const textSize of [0.6, 1, 2]) {
    test(`in the chat at the pane's size, at text size ${textSize * 100}% (#2340)`, async ({
      start,
    }) => {
      const j = await start({
        doc: DOC,
        tracking: false,
        view: 'clean',
        textSize,
        settings: { agentAccess: 'document' },
      });
      await j.press('Control+Meta+s');
      await j.page.getByRole('tab', { name: 'Chat' }).click();
      const chat = j.page.locator('.rl-chat');
      const field = chat.locator('.rl-chat-field');
      await field.fill('fail network');
      await field.press('Enter');
      const failed = chat.locator('.rl-chat-live .rl-live-line-failed');
      await expect(failed.getByRole('button', { name: 'Try Again' })).toBeVisible({
        timeout: 6000,
      });
      const size = (selector: string) =>
        chat
          .locator(selector)
          .first()
          .evaluate((node) => getComputedStyle(node).fontSize);
      const pane = await size('.rl-chat-field');
      expect(await size('.rl-chat-live .rl-live-line')).toBe(pane);
      expect(await size('.rl-chat-live .rl-live-line-do')).toBe(pane);
      // Dismiss is the pane's small icon, at the line's right, level with its first words.
      const dismiss = await chat.getByRole('button', { name: 'Dismiss' }).boundingBox();
      const line = await failed.boundingBox();
      const text = await failed.locator('.rl-live-line-text').boundingBox();
      expect(dismiss && line && text).toBeTruthy();
      expect(dismiss!.height).toBeLessThanOrEqual(22);
      expect(Math.abs(dismiss!.x + dismiss!.width - (line!.x + line!.width))).toBeLessThanOrEqual(
        8,
      );
      expect(Math.abs(dismiss!.y - text!.y)).toBeLessThanOrEqual(6);
      // It is the pane's icon, not a browser's button, and its name shows only as a hint on hover.
      const look = await chat.getByRole('button', { name: 'Dismiss' }).evaluate((node) => {
        const style = getComputedStyle(node);
        const hint = node.querySelector('.rl-hint');
        return {
          border: style.borderTopWidth,
          hint: hint
            ? getComputedStyle(hint).position + ' ' + getComputedStyle(hint).visibility
            : '',
        };
      });
      expect(look).toEqual({ border: '0px', hint: 'absolute hidden' });
      await j.page.mouse.move(0, 0);
      await j.shot(`failure-chat-text-${textSize * 100}`);
    });
  }
});
