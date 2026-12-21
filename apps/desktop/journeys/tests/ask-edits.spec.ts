// An Ask suggests changes (#1593): the agent's change in the selection is a tracked change in its
// name, which one quiet line under the answer says, with Show (#1880): it is decided in the margin,
// as anyone's is. One that reaches past the selection asks first, with the paragraphs marked in the
// text, and is written when the person allows it.

import { expect, test, type Journey } from '../src/journey.ts';

const DOC = [
  '# Launch plan',
  '',
  '## Rollout',
  '',
  'We start with the 40 pilot teams in the first week. Support will have two extra people on call, and Bo owns the status page.',
  '',
  'The rollout to all customers begins after the security review has been completed, and the date stays October 14.',
  '',
  'Each stage has a go/no-go check on Friday, after the security review for that stage. If a stage misses its target, we stay at the current size for another week and tell everyone why.',
  '',
  'Customers hear about the new date only after the security review has been completed, and Ada sends the note.',
  '',
].join('\n');

/** The change the dev page's scripted agent makes inside the selection. */
const IN_SELECTION =
  'Replace "begins after the security review has been completed" with "begins once security signs off"';
/** One change in the selection and one in each of the two paragraphs after it, which are outside. */
const EVERYWHERE =
  'Replace "begins after" with "begins once", replace "review for that" with "sign-off for that" and replace "only after" with "only once"';

/** Selects the rollout paragraph, opens Ask on it, asks `question` and waits for the answer. */
async function asked(j: Journey, question: string): Promise<void> {
  await j.page.setViewportSize({ width: 1700, height: 900 });
  await j.settle();
  await j.page.locator('.cm-content').getByText('The rollout to all customers').click({
    clickCount: 3,
  });
  await j.press('Alt+Meta+a');
  const bubble = j.page.locator('.rl-qa');
  await expect(bubble).toBeVisible();
  await j.page.locator('.rl-qa textarea').fill(question);
  await j.press('Enter');
  const allow = bubble.getByRole('button', { name: 'Just This Document' });
  if (await allow.isVisible({ timeout: 1500 }).catch(() => false)) await allow.click();
  await expect(bubble.locator('.rl-qa-answer')).toBeVisible({ timeout: 6000 });
  await j.settle();
  // The rail slides its notes to make room for the bubble.
  await j.page.waitForTimeout(300);
}

/** Takes the keyboard to the document, where Undo is the document's, and undoes once. */
async function undoInDocument(j: Journey): Promise<void> {
  await j.page.locator('.cm-content').getByText('We start with the 40 pilot teams').click();
  await j.press('Meta+z');
  await j.settle();
}

/** The names of the buttons and text the bubble draws past its own edges: none should be. */
async function overflowing(j: Journey): Promise<string[]> {
  return j.page.evaluate(() => {
    const bubble = document.querySelector('.rl-qa')!.getBoundingClientRect();
    const out: string[] = [];
    for (const el of document.querySelectorAll(
      '.rl-qa-changes, .rl-qa-changes *, .rl-qa-reach, .rl-qa-reach *',
    )) {
      const box = el.getBoundingClientRect();
      if (box.width === 0) continue;
      if (box.left < bubble.left - 0.5 || box.right > bubble.right + 0.5) {
        out.push(`${el.className || el.tagName}: ${Math.round(box.left)}–${Math.round(box.right)}`);
      }
    }
    return out;
  });
}

for (const textSize of [1, 2]) {
  for (const scheme of ['light', 'dark'] as const) {
    const look = `${scheme}${textSize === 2 ? '-200' : ''}`;

    test(`says a change in the selection in one line, and what became of it on its card (${look})`, async ({
      start,
    }) => {
      const j = await start({ doc: DOC, tracking: false, view: 'redlines', scheme, textSize });
      await asked(j, IN_SELECTION);
      const bubble = j.page.locator('.rl-qa');
      const list = bubble.locator('.rl-qa-changes');
      await expect(list).toHaveText('Claude changed the text · Show');
      // Show alone: Accept and Reject are the change's card's, in the margin.
      await expect(list.getByRole('button')).toHaveText(['Show']);
      await expect(bubble.getByRole('button', { name: 'Accept' })).toHaveCount(0);
      // The text it is about is still tinted, and the change is drawn as a tracked one.
      await expect(j.page.locator('.rl-qa-target').first()).toBeVisible();
      await expect(j.page.locator('.cm-content')).toContainText('once security signs off');
      expect(await overflowing(j), 'nothing past the bubble').toEqual([]);
      await j.shot(`ask-edits-listed-${look}`);

      // Accepted on its card, as anyone's change is.
      await j.page.evaluate(() => {
        const { editor } = window.__redlines!;
        editor.accept(editor.getParsed().marks.map((mark) => mark.id));
      });
      await j.settle();
      await expect(list).toHaveText('Claude’s change was accepted');
      await expect(list.getByRole('button')).toHaveCount(0);
      await j.shot(`ask-edits-accepted-${look}`);

      // Undo takes the decision back, and the change is there to decide again.
      await undoInDocument(j);
      await expect(list).toHaveText('Claude changed the text · Show');
    });

    test(`asks before it changes what is past the selection, marks it, and writes it when allowed (${look})`, async ({
      start,
    }) => {
      const j = await start({ doc: DOC, tracking: false, view: 'redlines', scheme, textSize });
      await asked(j, EVERYWHERE);
      const bubble = j.page.locator('.rl-qa');
      const card = bubble.locator('.rl-qa-reach');
      await expect(card).toBeVisible();
      await expect(card).toContainText('Claude wants to change 2 more paragraphs. Allow?');
      await expect(card).toContainText(
        'They are outside your selection. Changes stay suggestions you can reject.',
      );
      // The two paragraphs are marked in the text, and nothing is written in them yet.
      await expect(j.page.locator('.cm-line.rl-qa-held')).toHaveCount(2);
      await expect(j.page.locator('.cm-content')).not.toContainText('sign-off for that');
      expect(await overflowing(j), 'nothing past the bubble').toEqual([]);
      await j.shot(`ask-edits-reach-${look}`);

      await card.getByRole('button', { name: 'Allow' }).click();
      await expect(card).toBeHidden();
      await expect(j.page.locator('.cm-line.rl-qa-held')).toHaveCount(0);
      await expect(bubble.locator('.rl-qa-changes')).toHaveText('Claude made 3 changes · Show');
      await expect(j.page.locator('.cm-content')).toContainText('sign-off for that');
      await j.shot(`ask-edits-allowed-${look}`);

      // One Undo takes back all the question's changes.
      await undoInDocument(j);
      await expect(bubble.locator('.rl-qa-changes')).toHaveText(
        'Claude’s 3 changes are no longer in the text',
      );
      await expect(j.page.locator('.cm-content')).not.toContainText('sign-off for that');
      await expect(j.page.locator('.cm-content')).not.toContainText('begins once');
    });
  }
}

test('leaves what is past the selection alone for Only the Selection (light)', async ({
  start,
}) => {
  const j = await start({ doc: DOC, tracking: false, view: 'redlines', scheme: 'light' });
  await asked(j, EVERYWHERE);
  const bubble = j.page.locator('.rl-qa');
  await bubble.getByRole('button', { name: 'Only the Selection' }).click();
  await expect(bubble.locator('.rl-qa-reach')).toBeHidden();
  await expect(j.page.locator('.cm-line.rl-qa-held')).toHaveCount(0);
  await expect(bubble.locator('.rl-qa-changes')).toHaveText('Claude changed the text · Show');
  await expect(j.page.locator('.cm-content')).not.toContainText('sign-off for that');
});

test('Show goes to the change, and a rejection on its card is said (light)', async ({ start }) => {
  const j = await start({ doc: DOC, tracking: false, view: 'redlines', scheme: 'light' });
  await asked(j, IN_SELECTION);
  const bubble = j.page.locator('.rl-qa');
  // Show: the caret goes to the change, in the text.
  await j.page.locator('.cm-content').getByText('We start with the 40 pilot teams').click();
  await bubble.getByRole('button', { name: 'Show' }).click();
  expect(await j.selectedText()).toBe('');
  const caret = await j.page.evaluate(() => {
    const at = getSelection()?.anchorNode?.parentElement?.closest('.cm-line')?.textContent ?? '';
    return at;
  });
  expect(caret).toContain('The rollout to all customers');
  await j.page.evaluate(() => {
    const { editor } = window.__redlines!;
    editor.reject(editor.getParsed().marks.map((mark) => mark.id));
  });
  await j.settle();
  await expect(bubble.locator('.rl-qa-changes')).toHaveText('Claude’s change was rejected');
  await expect(j.page.locator('.cm-content')).toContainText(
    'begins after the security review has been completed',
  );
});

test('an answer that suggests nothing has no line, and the text is as it was (light)', async ({
  start,
}) => {
  const j = await start({ doc: DOC, tracking: false, view: 'redlines', scheme: 'light' });
  await asked(j, 'Who decides when it ships?');
  await expect(j.page.locator('.rl-qa .rl-qa-changes')).toBeHidden();
  await expect(j.page.locator('.rl-qa .rl-qa-reach')).toBeHidden();
  await expect(j.page.locator('.cm-content')).not.toContainText('begins once');
  await j.shot('ask-edits-none-light');
});

/** Decides the agent's changes one by one, as the rail's cards do: the first accepted, the second rejected. */
async function decideTwo(j: Journey): Promise<void> {
  await j.page.evaluate(() => {
    const { editor } = window.__redlines!;
    const [first, second] = editor.getParsed().marks.map((mark) => mark.id);
    editor.accept([first!]);
    editor.reject([second!]);
  });
  await j.settle();
}

for (const textSize of [1, 2]) {
  for (const scheme of ['light', 'dark'] as const) {
    const look = `${scheme}${textSize === 2 ? '-200' : ''}`;

    test(`the chat says the Ask's changes in one line, and what became of them (${look})`, async ({
      start,
    }) => {
      const j = await start({ doc: DOC, tracking: false, view: 'redlines', scheme, textSize });
      await asked(j, EVERYWHERE);
      const bubble = j.page.locator('.rl-qa');
      await bubble.getByRole('button', { name: 'Allow' }).click();
      await expect(bubble.locator('.rl-qa-changes')).toHaveText('Claude made 3 changes · Show');
      await decideTwo(j);
      await expect(bubble.locator('.rl-qa-changes')).toHaveText(
        '1 of Claude’s 3 changes are undecided · Show',
      );
      await j.shot(`ask-edits-some-decided-${look}`);
      await bubble.getByRole('button', { name: 'Open in Chat' }).click();
      await expect(bubble).toBeHidden();

      const chat = j.page.locator('.rl-chat');
      await expect(chat).toBeVisible();
      const line = chat.locator('.rl-chat-change-line');
      // One line, in the answer's message, and no card of each change.
      await expect(line).toHaveCount(1);
      await expect(chat.locator('.rl-chat-theirs')).toHaveCount(1);
      await expect(line).toHaveText('1 of Claude’s 3 changes are undecided · Show');
      await expect(chat.locator('.rl-chat-change')).toHaveCount(0);
      // Nothing is cut off at the side of the column, and the words are the text's, not markup.
      const log = chat.locator('.rl-chat-log');
      expect(await log.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0);
      expect(await log.innerText()).not.toMatch(/<!--|\\n|\*\*/);
      await j.shot(`ask-edits-chat-${look}`);

      // Undo takes the rejection back, and the line counts it undecided again.
      await j.page.locator('.cm-content').getByText('We start with the 40 pilot teams').click();
      await j.press('Meta+z');
      await j.settle();
      await expect(line).toHaveText('2 of Claude’s 3 changes are undecided · Show');
    });
  }
}

test('Show in the chat goes to the next undecided change (light)', async ({ start }) => {
  const j = await start({ doc: DOC, tracking: false, view: 'redlines', scheme: 'light' });
  await asked(j, EVERYWHERE);
  const bubble = j.page.locator('.rl-qa');
  await bubble.getByRole('button', { name: 'Allow' }).click();
  await expect(bubble.locator('.rl-qa-changes')).toHaveText('Claude made 3 changes · Show');
  await decideTwo(j);
  await bubble.getByRole('button', { name: 'Open in Chat' }).click();
  const show = j.page.locator('.rl-chat .rl-chat-change-line').getByRole('button', {
    name: 'Show the change in the text',
  });
  await expect(show).toBeVisible();
  // The line the caret is on, from the editor's own state: the caret may be at a hidden marker.
  const lineAtCaret = () =>
    j.page.evaluate(() => {
      const { state } = window.__redlines!.editor.view;
      return state.doc.lineAt(state.selection.main.head).text;
    });
  await j.page.locator('.cm-content').getByText('We start with the 40 pilot teams').click();
  // The one left undecided, the third, is in the last paragraph.
  await show.click();
  await j.settle();
  expect(await lineAtCaret()).toContain('Customers hear about the new date');
});
