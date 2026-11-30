// An OpenClaw agent in Ask and the chat (#1595): it is in the agent menu, is asked from the document
// and the question in its prompt, and its answer says who wrote it. When its Gateway isn't answering
// the line says so, in its name, and offers Claude, which answers only when it is asked. The page's
// scripted Moby has no toolbox, as an agent of a Gateway has none (src/dev-agents.ts, `?openclaw`).

import { expect, test } from '../src/journey.ts';

const DOC = 'The importer ships in April.\n\nThe tests run in CI.\n';

test.describe('an OpenClaw agent in Ask and the chat', () => {
  test('is in the bubble’s menu, asks first what it is sent, and says it wrote the answer', async ({
    start,
  }) => {
    const j = await start({
      doc: DOC,
      tracking: false,
      view: 'clean',
      query: '?openclaw',
      settings: { defaultAgent: 'moby' },
    });
    const bubble = j.page.locator('.rl-qa');
    await j.page.getByText('The importer ships in April.').click({ clickCount: 3 });
    await j.press('Alt+Meta+a');
    await expect(bubble).toBeVisible();
    // Preferences name it the default agent, so it is the one that answers.
    const who = bubble.locator('.rl-qa-who');
    await expect(who.locator('.rl-agent-name')).toHaveText('Moby');

    // The menu lists it with the others, and marks it the default.
    await who.click();
    const list = j.page.locator('.rl-agent-menu:not(.rl-agent-submenu)');
    await expect(list).toBeVisible();
    await expect(list.locator('.rl-agent-row')).toHaveText(['Claude', 'MobyDefault']);
    await j.shot('ask-openclaw-menu');
    await j.press('Escape');
    await expect(list).toBeHidden();

    await bubble.locator('textarea').fill('Who decides when it ships?');
    await j.press('Enter');
    // An agent whose Gateway may be elsewhere is asked first, in words for a question.
    const title = bubble.locator('.rl-ask-title');
    await expect(title).toHaveText('Send this document and your question to Moby?');
    await expect(bubble.locator('.rl-ask-note')).toContainText(
      'it is sent the document and your question',
    );
    await j.shot('ask-openclaw-first-run');
    await bubble.getByRole('button', { name: 'Allow', exact: true }).click();
    await expect(bubble.locator('.rl-live-line')).toContainText('Moby');
    await j.shot('ask-openclaw-running');

    const answer = bubble.locator('.rl-qa-answer');
    await expect(answer).toBeVisible({ timeout: 8000 });
    await expect(answer).toContainText('scripted answer from Moby');
    // Who wrote it is said over the answer; nothing raw shows.
    await expect(bubble.locator('.rl-note-name')).toHaveText('Moby');
    await expect(bubble.locator('.rl-live-line')).toHaveCount(0);
    expect(await bubble.innerText()).not.toMatch(/<<next|<!--|\\n/);
    await j.shot('ask-openclaw-answer');
  });

  test('says so when its Gateway isn’t answering, and asks Claude only when the person says so', async ({
    start,
  }) => {
    const j = await start({
      doc: DOC,
      tracking: false,
      view: 'clean',
      query: '?openclaw=down',
      settings: { defaultAgent: 'moby' },
    });
    const bubble = j.page.locator('.rl-qa');
    await j.page.getByText('The importer ships in April.').click({ clickCount: 3 });
    await j.press('Alt+Meta+a');
    await bubble.locator('textarea').fill('Who decides when it ships?');
    await j.press('Enter');
    await bubble.getByRole('button', { name: 'Allow', exact: true }).click();

    const failed = bubble.locator('.rl-live-line-failed');
    await expect(failed).toContainText('Moby couldn’t be reached', { timeout: 8000 });
    const instead = failed.getByRole('button', { name: 'Ask Claude instead' });
    await expect(instead).toBeVisible();
    await j.shot('ask-openclaw-down');
    // Nobody answered, and Claude was not asked behind the person's back.
    await j.page.waitForTimeout(1500);
    await expect(bubble.locator('.rl-qa-answer')).toHaveCount(0);
    await expect(bubble.locator('.rl-live-line-running')).toHaveCount(0);

    await instead.click();
    const answer = bubble.locator('.rl-qa-answer');
    await expect(answer).toBeVisible({ timeout: 8000 });
    await expect(answer).toContainText('scripted answer');
    await expect(bubble.locator('.rl-note-name')).toHaveText('Claude');
    // The question is the one that failed, and Claude is the agent for the next one.
    await expect(bubble.locator('.rl-qa-question')).toHaveText('Who decides when it ships?');
    await expect(bubble.locator('.rl-qa-who .rl-agent-name')).toHaveText('Claude');
    await expect(failed).toHaveCount(0);
    await j.shot('ask-openclaw-claude-instead');
  });

  test('the chat lists it, answers from it, and names it over its answer', async ({ start }) => {
    const j = await start({
      doc: DOC,
      tracking: false,
      view: 'clean',
      query: '?openclaw',
      settings: { defaultAgent: 'moby' },
    });
    await j.press('Control+Meta+s');
    await j.page.getByRole('tab', { name: 'Chat' }).click();
    const chat = j.page.locator('.rl-chat');
    await expect(chat).toBeVisible();
    await expect(chat.locator('.rl-chat-who .rl-agent-name')).toHaveText('Moby');

    await chat.locator('.rl-chat-who').click();
    const list = j.page.locator('.rl-agent-menu:not(.rl-agent-submenu)').last();
    await expect(list.locator('.rl-agent-row')).toHaveText(['Claude', 'MobyDefault']);
    await j.shot('chat-openclaw-menu');
    await j.press('Escape');

    const field = chat.locator('.rl-chat-field');
    await field.fill('What does this document say?');
    await field.press('Enter');
    await expect(chat.locator('.rl-ask-title')).toHaveText(
      'Send this document and your question to Moby?',
    );
    await chat.getByRole('button', { name: 'Allow', exact: true }).click();
    const theirs = chat.locator('.rl-chat-theirs');
    await expect(theirs).toContainText('scripted answer from Moby', { timeout: 8000 });
    await expect(theirs.locator('.rl-chat-from')).toHaveText('Moby');
    expect(await chat.locator('.rl-chat-log').innerText()).not.toMatch(/\*\*|##|`|<<next/);
    await j.shot('chat-openclaw-answered');
  });
});
