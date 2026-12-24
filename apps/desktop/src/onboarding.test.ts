// @vitest-environment happy-dom

/* eslint-disable @typescript-eslint/unbound-method -- the deps are vi.fn mocks, read for their calls */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { runTour, runWelcome, type TourDeps, type WelcomeDeps } from './onboarding.ts';

afterEach(() => document.body.replaceChildren());

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup(over: Partial<WelcomeDeps> = {}) {
  const container = document.createElement('div');
  document.body.append(container);
  const deps: WelcomeDeps = {
    container,
    identity: { name: 'Ada Lovelace', handle: 'ada' },
    saveIdentity: vi.fn(),
    color: 1,
    saveColor: vi.fn(),
    agents: () =>
      Promise.resolve([
        { id: 'claude', name: 'Claude' },
        { id: 'codex', name: 'Codex' },
      ]),
    defaultAgent: null,
    saveDefaultAgent: vi.fn(),
    quickLook: true,
    install: {
      skills: vi.fn(() => Promise.resolve({ ok: true, line: 'Installed for both.' })),
      quickLook: vi.fn(() => Promise.resolve({ ok: true, line: 'Opened.' })),
      commandLine: vi.fn(() => Promise.resolve({ ok: false, line: 'Not installed: no.' })),
    },
    restoreFocus: vi.fn(),
    ...over,
  };
  const click = (text: string) => {
    const found = [...container.querySelectorAll('button')].find((b) => b.textContent === text);
    if (!found) throw new Error(`no button ${text}`);
    found.click();
  };
  const step = () => container.querySelector<HTMLElement>('.rl-onb')?.dataset['step'];
  return { container, deps, click, step };
}

/** Runs the screens, and goes past the welcome to the first question. */
function begin(deps: WelcomeDeps) {
  const ended = runWelcome(deps);
  press(deps.container, 'Get Started');
  return ended;
}

function press(container: HTMLElement, text: string) {
  const found = [...container.querySelectorAll('button')].find((b) => b.textContent === text);
  if (!found) throw new Error(`no button ${text}`);
  found.click();
}

/** Escape, where the keys are: it goes on from a question without saving it. */
function escape() {
  (document.activeElement ?? document.body).dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
  );
}

describe('the Welcome mode: the first three screens of the onboarding (#1206)', () => {
  it('goes through the three screens, saving and installing what was chosen', async () => {
    const { container, deps, click, step } = setup();
    const ended = begin(deps);
    expect(step()).toBe('1');
    const name = container.querySelector<HTMLInputElement>('input[aria-label="Name"]')!;
    name.value = 'Grace Hopper';
    name.dispatchEvent(new Event('input'));
    click('Continue');
    expect(deps.saveIdentity).toHaveBeenCalledWith('Grace Hopper', 'ada');
    await tick();
    expect(step()).toBe('2');
    container.querySelector<HTMLSelectElement>('select')!.value = 'codex';
    click('Continue');
    expect(deps.saveDefaultAgent).toHaveBeenCalledWith('codex');
    // The skill installs as the agents' screen goes on, for the agents found.
    expect(deps.install.skills).toHaveBeenCalledExactlyOnceWith([
      { id: 'claude', name: 'Claude' },
      { id: 'codex', name: 'Codex' },
    ]);
    await tick();
    expect(step()).toBe('3');
    // Quick Look is left out; the other two are installed, and what each said is shown.
    container.querySelector<HTMLInputElement>('input[aria-label="Quick Look preview"]')!.click();
    click('Install and Continue');
    await tick();
    await tick();
    expect(deps.install.skills).toHaveBeenCalledOnce();
    expect(deps.install.quickLook).not.toHaveBeenCalled();
    expect(deps.install.commandLine).toHaveBeenCalledOnce();
    expect(container.textContent).toContain('Not installed: no.');
    click('Continue');
    // The offer to try it, and Try It ends the screens for the tour.
    expect(container.querySelector('.rl-onb-title')?.textContent).toBe('Try it in a real document');
    click('Try It');
    expect(await ended).toBe('finished');
    expect(container.querySelector('.rl-sheet-backdrop')).toBeNull();
    expect(deps.restoreFocus).toHaveBeenCalled();
  });

  it('installs nothing on Escape, and saves nothing the person passed over', async () => {
    const { container, deps, click, step } = setup();
    const ended = begin(deps);
    escape();
    await tick();
    expect(step()).toBe('2');
    escape();
    expect(step()).toBe('3');
    escape();
    expect(container.querySelector('.rl-onb-title')?.textContent).toBe('Try it in a real document');
    click('Try It');
    expect(await ended).toBe('finished');
    expect(deps.saveColor).not.toHaveBeenCalled();
    expect(deps.saveIdentity).not.toHaveBeenCalled();
    expect(deps.saveDefaultAgent).not.toHaveBeenCalled();
    expect(deps.install.skills).not.toHaveBeenCalled();
    expect(deps.install.commandLine).not.toHaveBeenCalled();
  });

  it('puts Skip Setup at the start of every screen’s buttons, as a button like them (#1323, #2351)', async () => {
    const { container, deps, click } = setup();
    void runWelcome(deps);
    const row = () =>
      [...container.querySelectorAll('.rl-sheet-buttons button')].map((b) => b.textContent);
    expect(row()).toEqual(['Skip Setup', 'Get Started']);
    click('Get Started');
    expect(row()).toEqual(['Skip Setup', 'Back', 'Continue']);
    // The words scroll apart from the buttons, which stay in view.
    expect(container.querySelector('.rl-onb > .rl-onb-content')).not.toBeNull();
    expect(container.querySelector('.rl-onb > .rl-sheet-buttons')).not.toBeNull();
    click('Continue');
    await tick();
    expect(row()).toEqual(['Skip Setup', 'Back', 'Continue']);
    click('Continue');
    await tick();
    expect(row()).toEqual(['Skip Setup', 'Back', 'Install and Continue']);
    click('Install and Continue');
    await tick();
    await tick();
    click('Continue');
    // The offer has its own left button: the empty document in place of the one to try.
    expect(row()).toEqual(['New Empty Document', 'Try It']);
    const left = container.querySelector('.rl-sheet-buttons button');
    expect(left?.className).toBe('rl-sheet-button rl-onb-skip-all');
  });

  it('counts the three questions, and neither the welcome nor the offer (#1871, #2351)', async () => {
    const { container, deps, click } = setup();
    void runWelcome(deps);
    const place = () => container.querySelector('.rl-onb-step')?.textContent;
    const title = () => container.querySelector('.rl-onb-title')?.textContent;
    expect(place()).toBeUndefined();
    expect(title()).toBe('Welcome to Redlines');
    click('Get Started');
    expect(place()).toBe('1 of 3');
    expect(title()).toBe('Sign your changes');
    click('Continue');
    await tick();
    expect(place()).toBe('2 of 3');
    expect(title()).toBe('Your agents');
    click('Continue');
    await tick();
    expect(place()).toBe('3 of 3');
    expect(title()).toBe('Finder and Terminal');
    escape();
    expect(place()).toBeUndefined();
    expect(title()).toBe('Try it in a real document');
  });

  it('welcomes in the website’s words, its one line in red, and Return starts (#2351)', () => {
    const { container, deps, step } = setup({ icon: 'caret.png' });
    void runWelcome(deps);
    expect(step()).toBe('0');
    expect(container.querySelector<HTMLImageElement>('.rl-onb-icon')?.getAttribute('src')).toBe(
      'caret.png',
    );
    expect(container.querySelector('.rl-onb-tagline')?.textContent).toBe(
      'The most beautiful Markdown editor. See every change.',
    );
    expect(container.querySelector('.rl-onb-accent')?.textContent).toBe('See every change.');
    expect(container.textContent).toContain('Three short questions, then a document to try it in.');
    // The keys are on Get Started; Return, where no button has them, starts too.
    expect(document.activeElement?.textContent).toBe('Get Started');
    container
      .querySelector('.rl-sheet-backdrop')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(step()).toBe('1');
  });

  it('goes Back to the screen before with what was typed and chosen kept (#2351)', async () => {
    const { container, deps, click, step } = setup();
    void begin(deps);
    const name = container.querySelector<HTMLInputElement>('input[aria-label="Name"]')!;
    name.value = 'Grace Hopper';
    name.dispatchEvent(new Event('input'));
    container.querySelector<HTMLButtonElement>('.rl-colors button[aria-label="Teal"]')!.click();
    click('Continue');
    await tick();
    click('Back');
    expect(step()).toBe('1');
    expect(container.querySelector<HTMLInputElement>('input[aria-label="Name"]')!.value).toBe(
      'Grace Hopper',
    );
    expect(
      container.querySelector('.rl-colors [aria-checked="true"]')?.getAttribute('aria-label'),
    ).toBe('Teal');
    click('Back');
    expect(step()).toBe('0');
  });

  it('lists the agents found, asks which answers only of two or more, and offers the skill (#2351)', async () => {
    const two = setup();
    void begin(two.deps);
    two.click('Continue');
    await tick();
    const names = (c: HTMLElement) =>
      [...c.querySelectorAll('.rl-onb-agent-name')].map((n) => n.textContent);
    expect(names(two.container)).toEqual(['Claude', 'Codex']);
    expect(two.container.querySelector<HTMLElement>('.rl-onb-pick')!.hidden).toBe(false);
    expect(
      two.container.querySelector<HTMLInputElement>('input[aria-label="Teach them Redlines"]')!
        .checked,
    ).toBe(true);
    expect(two.container.querySelector('.rl-onb-note')?.textContent).toContain('Add Agent…');
    two.container.replaceChildren();
    const one = setup({ agents: () => Promise.resolve([{ id: 'claude', name: 'Claude' }]) });
    void begin(one.deps);
    one.click('Continue');
    await tick();
    expect(names(one.container)).toEqual(['Claude']);
    expect(one.container.querySelector<HTMLElement>('.rl-onb-pick')!.hidden).toBe(true);
    // Unchecked, the skill isn't installed.
    one.container
      .querySelector<HTMLInputElement>('input[aria-label="Teach them Redlines"]')!
      .click();
    one.click('Continue');
    expect(one.deps.install.skills).not.toHaveBeenCalled();
    expect(one.deps.saveDefaultAgent).toHaveBeenCalledWith('claude');
  });

  it('says on the next screen when the skill didn’t install (#2351)', async () => {
    const { container, deps, click, step } = setup({
      install: {
        skills: vi.fn(() => Promise.resolve({ ok: false, line: 'No room.' })),
        quickLook: vi.fn(() => Promise.resolve({ ok: true, line: 'Opened.' })),
        commandLine: vi.fn(() => Promise.resolve({ ok: true, line: 'Installed.' })),
      },
    });
    void begin(deps);
    click('Continue');
    await tick();
    click('Continue');
    await tick();
    expect(step()).toBe('3');
    expect(container.querySelector('.rl-onb-failed')?.textContent).toBe(
      'The Redlines skill: No room. Preferences › Agents can try it again.',
    );
  });

  it('says Continue for the installs when none is chosen (#2351)', async () => {
    const { container, deps, click } = setup();
    void begin(deps);
    click('Continue');
    await tick();
    click('Continue');
    await tick();
    for (const label of ['Quick Look preview', 'The redlines command']) {
      container.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!.click();
    }
    click('Continue');
    expect(deps.install.quickLook).not.toHaveBeenCalled();
    expect(deps.install.commandLine).not.toHaveBeenCalled();
    expect(container.querySelector('.rl-onb-title')?.textContent).toBe('Try it in a real document');
  });

  it('ends skipped on New Empty Document, and on Escape at the welcome or the offer (#2351)', async () => {
    for (const how of ['empty', 'escape-welcome', 'escape-offer'] as const) {
      const { container, deps, click } = setup();
      const ended = runWelcome(deps);
      if (how === 'escape-welcome') escape();
      else {
        click('Get Started');
        escape();
        await tick();
        escape();
        escape();
        if (how === 'empty') click('New Empty Document');
        else escape();
      }
      expect(await ended).toBe('skipped');
      expect(container.querySelector('.rl-sheet-backdrop')).toBeNull();
      container.replaceChildren();
    }
  });

  it('ends from any screen with Skip Setup', async () => {
    const { container, deps, click } = setup();
    const ended = begin(deps);
    click('Continue');
    await tick();
    click('Skip Setup');
    expect(await ended).toBe('skipped');
    expect(container.querySelector('.rl-sheet-backdrop')).toBeNull();
  });

  it('says the preview and thumbnails are on already, and installs nothing for them (#1872)', async () => {
    const { container, deps, click } = setup({ quickLookOn: () => Promise.resolve(true) });
    void begin(deps);
    click('Continue');
    await tick();
    click('Continue');
    await tick();
    const box = container.querySelector<HTMLInputElement>(
      'input[aria-label="Quick Look preview"]',
    )!;
    await tick();
    expect(box.disabled).toBe(true);
    expect(box.checked).toBe(true);
    const row = box.closest('.rl-onb-install')!;
    expect(row.textContent).toContain('Already on.');
    // It says what the preview is, and sends nobody to System Settings.
    expect(row.textContent).not.toContain('System Settings');
    click('Install and Continue');
    await tick();
    await tick();
    expect(deps.install.quickLook).not.toHaveBeenCalled();
    expect(deps.install.commandLine).toHaveBeenCalledOnce();
    expect(row.textContent).toContain('Already on.');
  });

  it('turns them on with the others where they aren’t on, or the app can’t tell (#1872)', async () => {
    for (const quickLookOn of [
      () => Promise.resolve(false),
      () => Promise.reject(new Error('no')),
    ]) {
      const { container, deps, click } = setup({ quickLookOn });
      void begin(deps);
      click('Continue');
      await tick();
      click('Continue');
      await tick();
      const box = container.querySelector<HTMLInputElement>(
        'input[aria-label="Quick Look preview"]',
      )!;
      expect(box.disabled).toBe(false);
      click('Install and Continue');
      await tick();
      await tick();
      expect(deps.install.quickLook).toHaveBeenCalledOnce();
      container.replaceChildren();
    }
  });

  it('says under the fields where they came from, until either is edited (#1869)', () => {
    for (const field of ['Name', 'Handle']) {
      const { container, deps } = setup({ identityFrom: 'Filled in from your git settings.' });
      void begin(deps);
      const from = () => container.querySelector('.rl-onb-from');
      expect(from()?.textContent).toBe('Filled in from your git settings.');
      // Under the two fields, before the color.
      const fields = container.querySelector('.rl-onb-fields')!;
      expect(fields.children[2]).toBe(from());
      // Each field is described by it, so VoiceOver reads it with the field.
      const inputs = ['Name', 'Handle'].map((label) =>
        container.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`)!,
      );
      expect(from()?.id).toBeTruthy();
      for (const each of inputs) expect(each.getAttribute('aria-describedby')).toBe(from()?.id);
      const input = container.querySelector<HTMLInputElement>(`input[aria-label="${field}"]`)!;
      input.value += 'x';
      input.dispatchEvent(new Event('input'));
      // Edited, the line would no longer be true: hidden in its place, so the buttons stay put,
      // and no field is described by it any more.
      expect(from()?.classList.contains('is-gone')).toBe(true);
      expect(fields.children[2]).toBe(from());
      for (const each of inputs) expect(each.hasAttribute('aria-describedby')).toBe(false);
      container.replaceChildren();
    }
  });

  it('says nothing of where they came from when nothing does, or the fields are empty', () => {
    const plain = setup();
    void begin(plain.deps);
    expect(plain.container.querySelector('.rl-onb-from')).toBeNull();
    const empty = setup({
      identity: { name: '', handle: '' },
      identityFrom: 'Filled in from this Mac’s account.',
    });
    void begin(empty.deps);
    expect(empty.container.querySelector('.rl-onb-from')).toBeNull();
  });

  it('says so when no agent is found, and leaves the Quick Look row out when there is no preview', async () => {
    const { container, deps, click, step } = setup({
      agents: () => Promise.resolve([]),
      quickLook: false,
    });
    void begin(deps);
    click('Continue');
    await tick();
    expect(container.textContent).toContain('No agent was found on this Mac');
    expect(container.querySelector<HTMLElement>('.rl-onb-install')!.hidden).toBe(true);
    click('Continue');
    expect(deps.install.skills).not.toHaveBeenCalled();
    expect(step()).toBe('3');
    expect(container.textContent).not.toContain('Quick Look');
  });

  it('keeps Tab in the sheet: it reaches the fields, the chosen color and the buttons, and comes round (#1868)', () => {
    const { container, deps } = setup();
    // The Preferences under the sheet have fields of their own, which Tab must never reach.
    const under = document.createElement('input');
    under.setAttribute('aria-label', 'Under the sheet');
    container.before(under);
    void begin(deps);
    const tab = (shiftKey = false) => {
      const event = new KeyboardEvent('keydown', {
        key: 'Tab',
        shiftKey,
        bubbles: true,
        cancelable: true,
      });
      document.activeElement!.dispatchEvent(event);
      return event.defaultPrevented;
    };
    const at = () => {
      const node = document.activeElement as HTMLElement;
      return node.getAttribute('aria-label') ?? node.textContent;
    };
    expect(at()).toBe('Name');
    const seen: (string | null)[] = [];
    for (let i = 0; i < 6; i += 1) {
      expect(tab(), 'the sheet moves the focus itself').toBe(true);
      seen.push(at());
    }
    expect(seen).toEqual(['Handle', 'Red', 'Skip Setup', 'Back', 'Continue', 'Name']);
    // And back: from the first to the last.
    tab(true);
    expect(at()).toBe('Continue');
    tab(true);
    expect(at()).toBe('Back');
  });

  it('the agents’ screen keeps the keys in the card: Continue until they are found, then the list (#2350)', async () => {
    let found: (list: { id: string; name: string }[]) => void = () => {};
    const { container, deps, click, step } = setup({
      agents: () => new Promise((resolve) => (found = resolve)),
    });
    void begin(deps);
    click('Continue');
    expect(step()).toBe('2');
    const sheet = container.querySelector('.rl-onb')!;
    // While they are looked for, the keys are on the note that says so, never on the page outside
    // the card, and Continue waits: it would go on with nothing chosen and nothing installed.
    expect(document.activeElement?.textContent).toBe('Looking for agents on this Mac…');
    expect(document.activeElement?.getAttribute('role')).toBe('status');
    const next = [...sheet.querySelectorAll('button')].find((b) => b.textContent === 'Continue')!;
    expect(next.disabled).toBe(true);
    next.click();
    sheet.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(step()).toBe('2');
    // With two to choose between, the choice takes the keys.
    found([
      { id: 'claude', name: 'Claude' },
      { id: 'codex', name: 'Codex' },
    ]);
    await tick();
    expect(next.disabled).toBe(false);
    expect(document.activeElement).toBe(sheet.querySelector('select'));
    // The skill's line says where it writes, and Claude Code's note on its plugin is there.
    const skill = sheet.querySelector('[data-install="skill"]')!;
    expect(skill.textContent).toContain('~/.claude/skills and ~/.agents/skills');
    expect(skill.querySelector<HTMLElement>('.rl-onb-twice')?.hidden).toBe(false);
  });

  it('the agents’ screen gives the keys to Continue when one agent is found, or none (#2351)', async () => {
    for (const list of [[{ id: 'codex', name: 'Codex' }], []]) {
      const { container, deps, click } = setup({ agents: () => Promise.resolve(list) });
      void begin(deps);
      click('Continue');
      await tick();
      expect(document.activeElement?.textContent).toBe('Continue');
      const twice = container.querySelector<HTMLElement>('.rl-onb-twice');
      expect(twice?.hidden).toBe(true);
      container.remove();
    }
  });

  it('Back keeps the agent chosen to answer when none is named (#2351)', async () => {
    const { container, deps, click, step } = setup({
      agents: () =>
        Promise.resolve([
          { id: 'claude', name: 'Claude' },
          { id: 'codex', name: 'Codex' },
        ]),
    });
    void begin(deps);
    click('Continue');
    await tick();
    const select = () => container.querySelector('select')!;
    select().value = 'codex';
    select().dispatchEvent(new Event('change', { bubbles: true }));
    click('Back');
    expect(step()).toBe('1');
    click('Continue');
    await tick();
    expect(select().value).toBe('codex');
  });

  it('Tab passes over what a style hides, and from a swatch goes to its neighbours (#2193)', () => {
    const { deps } = setup();
    void begin(deps);
    const tab = (shiftKey = false) => {
      const event = new KeyboardEvent('keydown', { key: 'Tab', shiftKey, bubbles: true });
      document.activeElement!.dispatchEvent(event);
    };
    const at = () => {
      const node = document.activeElement as HTMLElement;
      return node.getAttribute('aria-label') ?? node.textContent;
    };
    const named = (text: string) =>
      [...document.querySelectorAll<HTMLElement>('button')].find(
        (node) => (node.getAttribute('aria-label') ?? node.textContent) === text,
      )!;
    // A button hidden by a style, its own or its box's, is no stop.
    named('Back').style.display = 'none';
    named('Red').focus();
    tab();
    expect(at()).toBe('Skip Setup');
    tab();
    expect(at(), 'past the hidden Back').toBe('Continue');
    named('Back').style.display = '';
    // A swatch that isn't the chosen one (tabindex -1) has the stops around it as neighbours.
    const blue = named('Blue');
    expect(blue.tabIndex).toBe(-1);
    blue.focus();
    tab();
    expect(at(), 'the stop after the swatches').toBe('Skip Setup');
    blue.focus();
    tab(true);
    expect(at(), 'the stop before them').toBe('Red');
  });

  it('on Windows, says agents aren’t available, and offers no skill', async () => {
    const reason = 'Agents aren’t available on Windows yet.';
    const { container, deps, click, step } = setup({
      agents: () => Promise.resolve([]),
      agentsUnavailable: reason,
      quickLook: false,
    });
    void begin(deps);
    click('Continue');
    await tick();
    expect(container.querySelector('.rl-onb-note')?.textContent).toBe(reason);
    expect(container.querySelector<HTMLElement>('.rl-onb-install')!.hidden).toBe(true);
    click('Continue');
    expect(step()).toBe('3');
    expect(container.textContent).not.toContain('Teach them Redlines');
    click('Install and Continue');
    await tick();
    expect(deps.install.skills).not.toHaveBeenCalled();
    expect(deps.install.commandLine).toHaveBeenCalledOnce();
  });
});

describe('your color, on the first screen (#1316)', () => {
  const swatch = (container: HTMLElement, name: string) =>
    container.querySelector<HTMLButtonElement>(`.rl-colors button[aria-label="${name}"]`)!;
  const checked = (container: HTMLElement) =>
    container.querySelector('.rl-colors [aria-checked="true"]')?.getAttribute('aria-label');

  it('offers the theme’s eight author colors, red chosen, and a line that shows it', () => {
    const { container, deps } = setup();
    void begin(deps);
    const names = [...container.querySelectorAll('.rl-colors button')].map((b) =>
      b.getAttribute('aria-label'),
    );
    expect(names).toEqual([
      'Red',
      'Violet',
      'Teal',
      'Blue',
      'Magenta',
      'Green',
      'Gold',
      'Sky blue',
    ]);
    expect(checked(container)).toBe('Red');
    const group = container.querySelector('.rl-colors')!;
    expect(group.getAttribute('role')).toBe('radiogroup');
    expect(group.getAttribute('aria-label')).toBe('Your color');
    expect(container.querySelector('.rl-color-sample')?.textContent).toBe(
      'Your changes will look like this and this.',
    );
  });

  it('starts with the color Preferences hold', () => {
    const { container, deps } = setup({ color: 5 });
    void begin(deps);
    expect(checked(container)).toBe('Magenta');
  });

  it('saves the color chosen with Continue, with or without a new name', () => {
    const { container, deps, click } = setup();
    void begin(deps);
    swatch(container, 'Blue').click();
    expect(checked(container)).toBe('Blue');
    // The line is drawn in it.
    expect(
      container
        .querySelector<HTMLElement>('.rl-color-sample')!
        .style.getPropertyValue('--rl-swatch'),
    ).toBe('var(--rl-author-4)');
    expect(deps.saveColor).not.toHaveBeenCalled();
    click('Continue');
    expect(deps.saveColor).toHaveBeenCalledExactlyOnceWith(4);
  });

  it('saves the first color too, so that the answer is kept as it was made', () => {
    const { deps, click } = setup();
    void begin(deps);
    click('Continue');
    expect(deps.saveColor).toHaveBeenCalledExactlyOnceWith(1);
  });

  it('saves nothing on Escape, whatever was chosen', () => {
    const { container, deps, step } = setup();
    void begin(deps);
    swatch(container, 'Gold').click();
    escape();
    expect(step()).toBe('2');
    expect(deps.saveColor).not.toHaveBeenCalled();
    expect(deps.saveIdentity).not.toHaveBeenCalled();
  });

  it('chooses a swatch with the arrow keys, and Return there does not go on', () => {
    const { container, deps, step } = setup();
    void begin(deps);
    const red = swatch(container, 'Red');
    red.focus();
    red.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(checked(container)).toBe('Violet');
    expect(document.activeElement).toBe(swatch(container, 'Violet'));
    swatch(container, 'Violet').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
    );
    expect(step()).toBe('1');
    expect(deps.saveColor).not.toHaveBeenCalled();
  });
});

describe('the tour (#1206, #1871, #1873)', () => {
  function tour() {
    const container = document.createElement('div');
    document.body.append(container);
    for (const key of ['pen', 'views', 'sidebar', 'report']) {
      const anchor = document.createElement('button');
      anchor.dataset['tour'] = key;
      container.append(anchor);
    }
    const sidebar = { show: vi.fn(), restore: vi.fn() };
    const deps: TourDeps = {
      container,
      openWelcome: vi.fn(() => Promise.resolve()),
      anchors: {
        pen: () => container.querySelector('[data-tour="pen"]'),
        views: () => container.querySelector('[data-tour="views"]'),
        palette: () => null,
        sidebar: () => container.querySelector('[data-tour="sidebar"]'),
        sidebarTabs: () => container.querySelector('[data-tour="sidebar"]'),
        report: () => container.querySelector('[data-tour="report"]'),
      },
      sidebar,
      restoreFocus: vi.fn(),
    };
    const click = (text: string) =>
      [...container.querySelectorAll('button')].find((b) => b.textContent === text)!.click();
    const card = () => container.querySelector<HTMLElement>('.rl-tour-card');
    return { container, deps, sidebar, click, card };
  }

  it('opens the Welcome document and points at the pen, the views button, the palette, the sidebar and the report button', async () => {
    const { container, deps, click, card } = tour();
    const ended = runTour(deps);
    await tick();
    expect(deps.openWelcome).toHaveBeenCalledOnce();
    const titles = [
      'The Redlines pen',
      'Views',
      'The command palette',
      'The sidebar',
      'Report a problem',
    ];
    for (const [at, title] of titles.entries()) {
      expect(card()?.getAttribute('aria-label')).toBe(title);
      // Its own count: the tour is no step of the setup.
      expect(card()?.querySelector('.rl-onb-step')?.textContent).toBe(`${at + 1} of 5`);
      expect(container.querySelectorAll('.rl-tour-target')).toHaveLength(
        title === 'The command palette' ? 0 : 1,
      );
      click(at === titles.length - 1 ? 'Done' : 'Next');
    }
    await ended;
    expect(card()).toBeNull();
    expect(container.querySelector('.rl-tour-target')).toBeNull();
    expect(deps.restoreFocus).toHaveBeenCalled();
  });

  it('says the views and the palette’s keys in bold, and the palette’s card stands in the middle with no arrow (#1871)', async () => {
    const { deps, click, card } = tour();
    void runTour(deps);
    await tick();
    click('Next');
    expect([...card()!.querySelectorAll('strong')].map((b) => b.textContent)).toEqual([
      'Clean',
      'Redlines',
      'Plain',
    ]);
    expect(card()!.textContent).not.toContain('**');
    click('Next');
    expect([...card()!.querySelectorAll('strong')].map((b) => b.textContent)).toEqual(['⇧⌘P']);
    expect(card()!.textContent).not.toContain('button');
    expect(card()!.classList.contains('rl-tour-card-free')).toBe(true);
  });

  it('opens the sidebar at Files, shows Chat a moment later, keeps it for the report button, and puts it back (#1873)', async () => {
    vi.useFakeTimers();
    try {
      const { deps, sidebar, click, card } = tour();
      const ended = runTour(deps);
      await vi.advanceTimersByTimeAsync(0);
      click('Next');
      click('Next');
      expect(sidebar.show).not.toHaveBeenCalled();
      click('Next');
      expect(card()?.getAttribute('aria-label')).toBe('The sidebar');
      // Beside the sidebar, its arrow on the tabs: it covers neither Files nor Chat.
      expect(card()!.classList.contains('rl-tour-card-right')).toBe(true);
      expect(sidebar.show).toHaveBeenLastCalledWith('files');
      await vi.advanceTimersByTimeAsync(2000);
      expect(sidebar.show).toHaveBeenLastCalledWith('chat');
      // The card keeps the keyboard, though the chat takes it when it shows.
      expect(document.activeElement?.textContent).toBe('Next');
      click('Next');
      expect(card()?.getAttribute('aria-label')).toBe('Report a problem');
      // Exactly true: the lines around a refusal go in only when the person adds them (#1562).
      expect(card()!.textContent).toContain(
        'and your document’s text only if you choose to add it.',
      );
      expect(card()!.textContent).not.toContain('never');
      expect(sidebar.restore).not.toHaveBeenCalled();
      click('Done');
      await ended;
      expect(sidebar.restore).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it('puts the sidebar back when the tour is skipped at its card', async () => {
    const { deps, sidebar, click } = tour();
    const ended = runTour(deps);
    await tick();
    click('Next');
    click('Next');
    click('Next');
    click('Skip Tour');
    await ended;
    expect(sidebar.restore).toHaveBeenCalledOnce();
  });
});
