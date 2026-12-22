// Debug only: checks the toolbar and Ask in WebKit, where happy-dom can't: the right-click
// through real layout (the toolbar at the pointer, inside the window, WebKit's own menu held back),
// the hover hint, no handle at the bottom center, and, with the page's scripted agent
// (`dev-agents.ts`), Ask's bubble: where it hangs, the first-run question, the answer with its
// citation, that it stays for a click elsewhere, Make Comment, Esc, a long answer that scrolls in a
// bubble of about half the window, its edge that resizes it, and its close button with the hint
// that every ask is kept in Chat (#1378). Serve the page with `VITE_PALETTE_CHECK=1 pnpm dev` and open it
// in WebKit: it reads nothing in a release build. Each check reports one console line,
// `PALETTE-CHECK <name> pass` or `PALETTE-CHECK <name> FAIL <json>`, then
// `PALETTE-CHECK done <passed> passed, <failed> failed`.
//
// It leaves `window.__REDLINES_PALETTE__ = { run }` on the page, to run the checks again by hand.
// A real agent, the native menu's absence and the clipboard (a gesture of the person's) are for a
// person to try in the app (the steps are in the pull request).

import type { Editor } from '@redlines/editor';

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * An element's box where it rests. The palette rises 2 px as it appears, and a page that isn't
 * drawing frames yet (a busy machine, a window out of sight) still has it at the start: the
 * animation is put out while the box is read, and put back.
 */
function atRest(el: HTMLElement | null | undefined): DOMRect | null {
  if (!el) return null;
  const was = el.style.animation;
  el.style.animation = 'none';
  const rect = el.getBoundingClientRect();
  el.style.animation = was;
  return rect;
}

/** Waits until `test` gives something, for at most `ms`. */
async function waitFor<T>(test: () => T | null | undefined | false, ms = 4000): Promise<T | null> {
  for (let waited = 0; waited < ms; waited += 25) {
    const found = test();
    if (found) return found;
    await sleep(25);
  }
  return null;
}

const query = <T extends Element>(selector: string) => document.querySelector<T>(selector);

/** A box as plain numbers, which a console line can say. */
const plain = (rect: DOMRect | null | undefined) =>
  rect ? { left: rect.left, top: rect.top, right: rect.right, bottom: rect.bottom } : null;

export interface PaletteCheckOptions {
  /** Whether the page has the scripted agent, so that an Ask can be answered. */
  ask: boolean;
}

async function checks(
  editor: Editor,
  options: PaletteCheckOptions,
): Promise<{ passed: number; failed: number }> {
  let passed = 0;
  let failed = 0;
  const report = (name: string, ok: boolean, detail: unknown = null) => {
    if (ok) passed++;
    else failed++;
    console.log(`PALETTE-CHECK ${name} ${ok ? 'pass' : `FAIL ${JSON.stringify(detail)}`}`);
  };
  const { view } = editor;
  const content = view.contentDOM;
  /** The range of `text` in the line that starts with `line`, in whichever of its text nodes it is. */
  const word = (text: string, line: string) => {
    const el = [...content.querySelectorAll('.cm-line')].find((l) =>
      l.textContent?.startsWith(line),
    );
    if (!el) throw new Error(`No line "${line}"`);
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const at = (node.textContent ?? '').indexOf(text);
      if (at < 0) continue;
      const range = document.createRange();
      range.setStart(node, at);
      range.setEnd(node, at + text.length);
      return range;
    }
    throw new Error(`No "${text}" in the line "${line}"`);
  };
  const rightClick = (x: number, y: number) => {
    const event = new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      clientX: x,
      clientY: y,
      button: 2,
      buttons: 2,
    });
    content.dispatchEvent(event);
    return event;
  };
  const escape = () =>
    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
    );
  const inWindow = (rect: DOMRect) =>
    rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight;

  // The right-click: WebKit's menu is held back, and the palette is at the pointer.
  const target = word('comments', 'Redlines shows').getBoundingClientRect();
  const at = { x: Math.round(target.left + 10), y: Math.round(target.top + target.height / 2) };
  const event = rightClick(at.x, at.y);
  await sleep(150);
  const palette = query<HTMLElement>('.rl-toolbar');
  const rect = atRest(palette);
  report('right-click-is-the-palette', event.defaultPrevented && palette?.hidden === false, {
    prevented: event.defaultPrevented,
    hidden: palette?.hidden,
  });
  report(
    'palette-is-at-the-pointer-and-in-the-window',
    !!rect && Math.abs(rect.left - at.x) <= 1 && Math.abs(rect.top - at.y) <= 1 && inWindow(rect),
    { at, rect: plain(rect) },
  );
  // The word is in an insertion, and a right-click in a change selects the whole change (#1576).
  report(
    'right-click-selects-the-change-the-word-is-in',
    view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to) ===
      ' and comments',
    view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to),
  );
  const items = [...(palette?.querySelectorAll<HTMLElement>('.rl-toolbar-item') ?? [])];
  const commands = items.map((item) => item.dataset['command']);
  // The items are menu rows with a word beside the icon (the toolbar, cf142aaf, #504), so each has
  // its label as text and as its aria-label; Ask and Comment are the bar's own buttons, first and in
  // that order, not menu rows (#1374).
  const leads = [
    ...(palette?.querySelectorAll<HTMLElement>('.rl-toolbar-bar > .rl-toolbar-top') ?? []),
  ]
    .slice(0, 2)
    .map((button) => button.dataset['command']);
  report(
    'items-are-the-registry-commands',
    ['block.table', 'format.bold', 'format.italic', 'edit.paste'].every((id) =>
      commands.includes(id),
    ) &&
      !commands.includes('comment.add') &&
      leads.join() === 'ask.start,comment.add' &&
      !!palette?.querySelector('.rl-toolbar-ask[data-command="ask.start"]') &&
      items.every((item) => !!item.textContent && !!item.getAttribute('aria-label')),
    { commands, leads },
  );

  // The place's review card is stacked above the bar, as one widget, and no card of its own shows
  // over the page (#1190): the word is inside an insertion.
  const bubble = palette?.querySelector<HTMLElement>('.rl-toolbar-bubble');
  const barRow = palette?.querySelector<HTMLElement>('.rl-toolbar-bar');
  await sleep(500);
  report(
    'right-click-on-a-change-stacks-its-card-above-the-bar',
    !!bubble &&
      !!barRow &&
      /Inserted/.test(bubble.textContent ?? '') &&
      bubble.getBoundingClientRect().bottom <= barRow.getBoundingClientRect().top &&
      !document.querySelector('.cm-tooltip .rl-card'),
    {
      bubble: bubble?.textContent,
      shownOverThePage: !!document.querySelector('.cm-tooltip .rl-card'),
    },
  );
  const rightClickBubble = bubble?.textContent;
  escape();
  await sleep(50);
  // ⇧⌘P at the caret opens what a right-click there opened, and the selection keeps its highlight.
  const inChange = word('comments', 'Redlines shows');
  view.dispatch({
    selection: { anchor: view.posAtDOM(inChange.startContainer, inChange.startOffset) + 3 },
  });
  editor.commands.run('toolbar.show');
  await sleep(150);
  report(
    'shift-cmd-p-opens-the-same-card-and-bar',
    query<HTMLElement>('.rl-toolbar-bubble')?.textContent === rightClickBubble &&
      !!query('.rl-toolbar-bar'),
    { bubble: query<HTMLElement>('.rl-toolbar-bubble')?.textContent, wanted: rightClickBubble },
  );
  escape();
  await sleep(50);
  const selected = word('every', 'Redlines shows');
  view.dispatch({
    selection: {
      anchor: view.posAtDOM(selected.startContainer, selected.startOffset),
      head: view.posAtDOM(selected.endContainer, selected.endOffset),
    },
  });
  editor.commands.run('toolbar.show');
  await sleep(150);
  report(
    'selection-keeps-its-highlight-while-the-bar-is-open',
    document.querySelector('.rl-toolbar-held')?.textContent === 'every',
    document.querySelector('.rl-toolbar-held')?.textContent,
  );
  escape();
  await sleep(50);
  // The next checks start from a right-click on the word again.
  rightClick(at.x, at.y);
  await sleep(150);

  // The hint comes after the delay. A row of text has none (it names itself); a grayed item's hint
  // says why it can't be used, and so does a button of a shared line of icons, with the keys.
  const grayed = palette?.querySelector<HTMLElement>('.rl-toolbar-item[data-reason]');
  const hovered = performance.now();
  grayed?.dispatchEvent(new PointerEvent('pointerenter', { bubbles: true, pointerType: 'mouse' }));
  const early = query<HTMLElement>('.rl-toolbar-tip')?.hidden;
  // Waited for, not slept for: a busy machine runs a timer late, and never early.
  const tip = await waitFor(() => {
    const found = query<HTMLElement>('.rl-toolbar-tip');
    return found && !found.hidden ? found : null;
  }, 3000);
  const after = Math.round(performance.now() - hovered);
  report(
    'hint-comes-after-the-delay',
    early === true && !!tip && after >= 350 && tip.textContent === grayed?.dataset['name'],
    { early, after, text: tip?.textContent, wanted: grayed?.dataset['name'] },
  );
  escape();
  await sleep(50);
  report('esc-closes-the-palette', query<HTMLElement>('.rl-toolbar')?.hidden === true);

  // A right-click on a plain word, in no change, selects the word (the row above is a word in a
  // change, which selects the change, #1576).
  const plainWord = word('every', 'Redlines shows').getBoundingClientRect();
  rightClick(Math.round(plainWord.left + 10), Math.round(plainWord.top + plainWord.height / 2));
  await sleep(150);
  const chosen = view.state.sliceDoc(view.state.selection.main.from, view.state.selection.main.to);
  report('right-click-selects-a-plain-word', chosen === 'every', chosen);
  escape();
  await sleep(50);

  // No handle: nothing is drawn at the bottom center, and the palette stays hidden until summoned.
  report('no-handle-at-the-bottom', query<HTMLElement>('.rl-toolbar-handle') === null);

  if (!options.ask) {
    console.log('PALETTE-CHECK ask skipped: no scripted agent on this page');
  } else {
    // Ask from the palette, on a selected word.
    const range = word('every', 'Redlines shows');
    content.focus();
    getSelection()?.removeAllRanges();
    getSelection()?.addRange(range);
    await sleep(100);
    const box = range.getBoundingClientRect();
    rightClick(Math.round(box.left + 10), Math.round(box.top + 5));
    await sleep(150);
    query<HTMLElement>('.rl-toolbar-ask[data-command="ask.start"]')?.click();
    await sleep(150);
    const bubble = query<HTMLElement>('.rl-qa');
    const field = bubble?.querySelector('textarea');
    const br = bubble?.getBoundingClientRect();
    report(
      'ask-opens-in-the-window-with-the-keyboard-in-its-box',
      !!br && inWindow(br) && document.activeElement === field,
      {
        bubble: plain(br),
        focused: document.activeElement === field,
      },
    );
    report(
      'ask-tints-its-selection',
      query('.rl-qa-target')?.textContent === 'every',
      query('.rl-qa-target')?.textContent,
    );
    const column = content.getBoundingClientRect();
    report(
      'ask-hangs-beside-the-text-column',
      !!br && br.left >= column.left && br.top <= box.top + 4 && br.top >= box.top - 40,
      {
        bubble: plain(br),
        selection: plain(box),
      },
    );

    if (field) {
      field.value = 'What does this mean?';
      field.dispatchEvent(new Event('input', { bubbles: true }));
      field.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
      );
    }
    const allow = await waitFor(
      () =>
        [...document.querySelectorAll<HTMLButtonElement>('.rl-ask-answers button')].find(
          (b) => b.textContent === 'Just This Document',
        ),
      1500,
    );
    if (allow) {
      // The page's Ask may suggest changes to its selection (#1593), and says so.
      report(
        'first-run-question-says-what-it-may-do',
        /may suggest changes to your selection/.test(query('.rl-ask-note')?.textContent ?? ''),
        query('.rl-ask-note')?.textContent,
      );
      allow.click();
    }
    const answer = await waitFor(() => query<HTMLElement>('.rl-qa-answer'), 6000);
    await sleep(150);
    const cite = query<HTMLButtonElement>('.rl-qa-answer p .rl-qa-cite');
    report(
      'answer-has-a-citation-link-and-the-actions',
      !!answer &&
        !!cite &&
        ['Make Comment', 'Copy'].every((name) => !!query(`.rl-qa-actions [aria-label="${name}"]`)),
      {
        text: answer?.textContent?.slice(0, 80),
        actions: [...document.querySelectorAll('.rl-qa-actions button')].map((b) =>
          b.getAttribute('aria-label'),
        ),
      },
    );
    // The field offers the answer's suggested next question in its gray (#1591): the page's
    // scripted agent suggests this one (`dev-agents.ts`).
    report(
      'keyboard-is-in-the-follow-up-field',
      document.activeElement === field && field?.placeholder === 'Who decides when it ships?',
      { focused: document.activeElement === field, placeholder: field?.placeholder },
    );
    cite?.click();
    await sleep(150);
    const { from, to } = view.state.selection.main;
    report(
      'citation-selects-the-passage',
      view.state.sliceDoc(from, to).startsWith('Redlines shows every change'),
      view.state.sliceDoc(from, to),
    );
    // A click in the text leaves the bubble where it is (#1378).
    const elsewhere = word('changes', 'Redlines shows').getBoundingClientRect();
    const press = {
      bubbles: true,
      cancelable: true,
      clientX: elsewhere.left + 2,
      clientY: elsewhere.top + 4,
    };
    content.dispatchEvent(new PointerEvent('pointerdown', press));
    content.dispatchEvent(new MouseEvent('mousedown', press));
    content.dispatchEvent(new MouseEvent('mouseup', press));
    content.dispatchEvent(new MouseEvent('click', press));
    await sleep(300);
    report('a-click-elsewhere-leaves-the-bubble', !!query('.rl-qa') && !!query('.rl-qa-answer'));
    const before = editor.getDoc();
    query<HTMLButtonElement>('.rl-qa-actions [aria-label="Make Comment"]')?.click();
    await sleep(300);
    report(
      'make-comment-makes-a-thread-and-closes-the-bubble',
      !query('.rl-qa') &&
        editor.getParsed().ledger.comments.length > 0 &&
        editor.getDoc() !== before,
      editor.getParsed().ledger.comments.length,
    );
    editor.undo();
    await sleep(100);
    report('one-undo-takes-the-thread-back', editor.getDoc() === before);

    // Esc closes a bubble, and nothing was written to the file by asking.
    getSelection()?.removeAllRanges();
    getSelection()?.addRange(word('shows', 'Redlines shows'));
    await sleep(100);
    const written = editor.getDoc();
    editor.commands.run('ask.start');
    await sleep(100);
    report('ask-opens-again-from-the-command', !!query('.rl-qa'));
    escape();
    await sleep(100);
    report(
      'esc-closes-ask-and-the-keyboard-returns-to-the-text',
      !query('.rl-qa') &&
        !query('.rl-qa-target') &&
        document.activeElement === content &&
        editor.getDoc() === written,
    );
    report('a-bubble-with-no-answer-says-nothing-of-the-chat', !query('.rl-chat-tip'));

    // A long answer scrolls in a bubble of about half the window, with a scroll bar drawn (#1378).
    getSelection()?.removeAllRanges();
    getSelection()?.addRange(word('every', 'Redlines shows'));
    await sleep(100);
    editor.commands.run('ask.start');
    await sleep(100);
    const longField = query<HTMLTextAreaElement>('.rl-qa textarea');
    if (longField) {
      longField.value = 'Give me a long answer';
      longField.dispatchEvent(new Event('input', { bubbles: true }));
      longField.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
      );
    }
    await waitFor(() => query('.rl-qa-answer'), 6000);
    await sleep(200);
    const tall = query<HTMLElement>('.rl-qa');
    const exchange = query<HTMLElement>('.rl-qa-exchange');
    const tallBox = tall?.getBoundingClientRect();
    report(
      'a-long-answer-scrolls-in-a-bubble-of-about-half-the-window',
      !!tallBox &&
        !!exchange &&
        tallBox.height <= innerHeight / 2 + 1 &&
        exchange.scrollHeight > exchange.clientHeight + 20 &&
        exchange.offsetWidth - exchange.clientWidth >= 6 &&
        exchange.scrollWidth <= exchange.clientWidth,
      {
        height: tallBox?.height,
        window: innerHeight,
        scroll: exchange && [exchange.scrollHeight, exchange.clientHeight],
        bar: exchange && exchange.offsetWidth - exchange.clientWidth,
        across: exchange && [exchange.scrollWidth, exchange.clientWidth],
      },
    );
    // The bottom edge makes it lower, and the exchange scrolls in what is left.
    const bottom = query<HTMLElement>('.rl-qa-edge-bottom');
    const edgeBox = bottom?.getBoundingClientRect();
    if (bottom && edgeBox && tallBox) {
      const x = edgeBox.left + edgeBox.width / 2;
      const y = edgeBox.top + edgeBox.height / 2;
      const drag = (type: string, dy: number) =>
        bottom.dispatchEvent(
          new PointerEvent(type, {
            bubbles: true,
            cancelable: true,
            clientX: x,
            clientY: y + dy,
            pointerId: 1,
            button: 0,
          }),
        );
      drag('pointerdown', 0);
      drag('pointermove', -40);
      drag('pointermove', -80);
      drag('pointerup', -80);
      await sleep(100);
    }
    const lower = query<HTMLElement>('.rl-qa')?.getBoundingClientRect();
    report(
      'its-bottom-edge-resizes-it',
      !!lower && !!tallBox && Math.abs(lower.height - (tallBox.height - 80)) <= 2,
      { before: tallBox?.height, after: lower?.height },
    );
    query<HTMLButtonElement>('.rl-qa [aria-label="Close"]')?.click();
    // The sidebar slides open first, then the tip points at its Chat tab.
    const hint = await waitFor(() => query<HTMLElement>('.rl-chat-tip'), 1500);
    report(
      'its-close-button-closes-it-and-says-once-that-every-ask-is-kept-in-chat',
      !query('.rl-qa') && /Every ask is kept in Chat\./.test(hint?.textContent ?? ''),
      hint?.textContent,
    );
    // The size is kept for the next bubble; a reload of the check starts from the bubble's own.
    try {
      localStorage.removeItem('redlines.ask-bubble-size');
      localStorage.removeItem('redlines.ask-chat-hint');
    } catch {
      // Nothing was kept.
    }
  }

  console.log(`PALETTE-CHECK done ${passed} passed, ${failed} failed`);
  return { passed, failed };
}

/** What the last run was given, for `__REDLINES_PALETTE__.run()` to run again with. */
let last: { editor: Editor; options: PaletteCheckOptions } | null = null;

export async function runPaletteCheck(
  editor: Editor,
  options: PaletteCheckOptions,
): Promise<{ passed: number; failed: number }> {
  last = { editor, options };
  try {
    return await checks(editor, options);
  } catch (error) {
    // A check that can't run is a failure, and the run still says it is done.
    console.log(`PALETTE-CHECK crashed FAIL ${JSON.stringify(String(error))}`);
    console.log('PALETTE-CHECK done 0 passed, 1 failed');
    return { passed: 0, failed: 1 };
  }
}

// To run the checks again by hand, in the console: `await __REDLINES_PALETTE__.run()`.
(window as unknown as Record<string, unknown>)['__REDLINES_PALETTE__'] = {
  run: () =>
    last
      ? runPaletteCheck(last.editor, last.options)
      : Promise.reject(new Error('The check has not started yet.')),
};
