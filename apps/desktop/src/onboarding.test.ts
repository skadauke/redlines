// @vitest-environment happy-dom

/* eslint-disable @typescript-eslint/unbound-method -- the deps are vi.fn mocks, read for their calls */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  runTour,
  runWelcome,
  TOUR_GO_ON_MS,
  TOUR_NEXT_KEY,
  TOUR_SPEAK_MS,
  type TourDeps,
  type TourView,
  type WelcomeDeps,
} from './onboarding.ts';

afterEach(() => document.body.replaceChildren());

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
/** Until a card's words are in the spoken region. */
const spokenTick = () => new Promise((resolve) => setTimeout(resolve, TOUR_SPEAK_MS));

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
    // The skill's line says where it writes, and that an older copy is kept; the note on Claude
    // Code's plugin is left to Preferences.
    const skill = sheet.querySelector('[data-install="skill"]')!;
    expect(skill.textContent).toContain('~/.claude/skills and ~/.agents/skills');
    expect(skill.textContent).toContain('An older copy is kept beside it.');
    expect(skill.textContent).not.toContain('redlines:redlines');
  });

  it('offers no skill when no agent found can take it, and says nothing failed (#2351)', async () => {
    const { container, deps, click, step } = setup({
      agents: () => Promise.resolve([{ id: 'openclaw', name: 'OpenClaw' }]),
    });
    void begin(deps);
    click('Continue');
    await tick();
    expect(container.querySelector<HTMLElement>('[data-install="skill"]')?.hidden).toBe(true);
    click('Continue');
    await tick();
    expect(step()).toBe('3');
    expect(deps.install.skills).not.toHaveBeenCalled();
    expect(container.querySelector('.rl-onb-failed')).toBeNull();
  });

  it('the agents’ screen gives the keys to Continue when one agent is found, or none (#2351)', async () => {
    for (const list of [[{ id: 'codex', name: 'Codex' }], []]) {
      const { container, deps, click } = setup({ agents: () => Promise.resolve(list) });
      void begin(deps);
      click('Continue');
      await tick();
      expect(document.activeElement?.textContent).toBe('Continue');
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

describe('the tour: four cards, three of them waiting for what they ask (#2351)', () => {
  function tour() {
    const container = document.createElement('div');
    document.body.append(container);
    for (const key of ['pen', 'views', 'change']) {
      const anchor = document.createElement('button');
      anchor.dataset['anchor'] = key;
      container.append(anchor);
    }
    const world = { own: 0, others: 3, view: 'redlines' as TourView, undecided: true };
    const watchers = new Set<() => void>();
    const deps: TourDeps = {
      container,
      openWelcome: vi.fn(() => Promise.resolve(true)),
      anchors: {
        pen: () => [...container.querySelectorAll<HTMLElement>('[data-anchor="pen"]')],
        views: () => [...container.querySelectorAll<HTMLElement>('[data-anchor="views"]')],
        change: () => [...container.querySelectorAll<HTMLElement>('[data-anchor="change"]')],
      },
      keys: { nextChange: '⌥⌘]' },
      watch: (changed) => {
        watchers.add(changed);
        return () => watchers.delete(changed);
      },
      ownChanges: () => world.own,
      view: () => world.view,
      undecided: () => world.undecided,
      othersChanges: () => world.others,
      toChange: vi.fn(),
      name: () => 'Ada Lovelace',
      restoreFocus: vi.fn(),
    };
    /** Something happened in the window: the watchers are told. */
    const happen = (change: Partial<typeof world>) => {
      Object.assign(world, change);
      for (const watcher of [...watchers]) watcher();
    };
    const click = (text: string) =>
      [...container.querySelectorAll('button')].find((b) => b.textContent === text)!.click();
    const card = () => container.querySelector<HTMLElement>('.rl-tour-card');
    const title = () => card()?.getAttribute('aria-label');
    return { container, deps, click, card, title, happen, watchers };
  }

  afterEach(() => vi.useRealTimers());

  it('opens Welcome to Redlines, and goes on by itself as each step is done', async () => {
    vi.useFakeTimers();
    const { container, deps, card, title, happen, click, watchers } = tour();
    const ended = runTour(deps);
    await vi.advanceTimersByTimeAsync(0);
    expect(deps.openWelcome).toHaveBeenCalledOnce();

    // 1. Make a change, at the pen; the keys are in the document.
    expect(title()).toBe('Make a change');
    expect(card()?.querySelector('.rl-onb-step')?.textContent).toBe('1 of 4');
    expect(container.querySelector('[data-anchor="pen"]')?.classList).toContain('rl-tour-target');
    expect(deps.restoreFocus).toHaveBeenCalled();
    happen({});
    expect(card()?.querySelector('.rl-tour-done')).toBeNull();
    happen({ own: 1 });
    expect(card()?.querySelector('.rl-tour-done')?.textContent).toBe(
      '✓ That’s your change, in your color, signed Ada Lovelace.',
    );
    // It shows a moment, then the next card comes.
    expect(title()).toBe('Make a change');
    await vi.advanceTimersByTimeAsync(TOUR_GO_ON_MS);

    // 2. Switch views: a tick for each, Redlines only after the other two.
    expect(title()).toBe('Switch views');
    const seen = () =>
      [...card()!.querySelectorAll('.rl-tour-tick.is-seen')].map(
        (tick) => tick.firstChild?.textContent,
      );
    expect([...card()!.querySelectorAll('.rl-tour-tick')].map((t) => t.textContent)).toEqual([
      'Clean',
      'Plain',
      'Redlines',
    ]);
    happen({ view: 'redlines' });
    expect(seen()).toEqual([]);
    happen({ view: 'clean' });
    happen({ view: 'redlines' });
    expect(seen(), 'Redlines waits for Plain too').toEqual(['Clean']);
    happen({ view: 'raw' });
    // The simple look is Redlines.
    happen({ view: 'simple' });
    expect(seen()).toEqual(['Clean', 'Plain', 'Redlines']);
    await vi.advanceTimersByTimeAsync(TOUR_GO_ON_MS);

    // 3. Accept or reject Bo's change, pointed at, by the mouse or the keys.
    expect(title()).toBe('Accept or reject');
    expect(card()?.textContent).toContain('or press ⌥⌘] and then A');
    expect(container.querySelector('[data-anchor="change"]')?.classList).toContain(
      'rl-tour-target',
    );
    // The caret is put before the change, and the change in view, for the keys.
    expect(deps.toChange).toHaveBeenCalledOnce();
    happen({ undecided: false, others: 2 });
    await vi.advanceTimersByTimeAsync(TOUR_GO_ON_MS);

    // 4. The last card, in the middle, takes the keys for Done.
    expect(title()).toBe('You’re all set');
    expect(card()?.textContent).toContain('Help › Welcome to Redlines');
    expect(container.querySelector('.rl-tour-target')).toBeNull();
    expect(document.activeElement?.textContent).toBe('Done');
    click('Done');
    await ended;
    expect(card()).toBeNull();
    expect(watchers.size).toBe(0);
  });

  it('goes on with Next without waiting, and ends with Skip Tour or Esc', async () => {
    for (const how of ['skip', 'escape'] as const) {
      const { container, deps, click, title, card } = tour();
      const ended = runTour(deps);
      await tick();
      click('Next');
      expect(title()).toBe('Switch views');
      click('Next');
      expect(title()).toBe('Accept or reject');
      if (how === 'skip') click('Skip Tour');
      else
        document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      await ended;
      expect(card()).toBeNull();
      expect(container.querySelector('.rl-tour-target')).toBeNull();
      container.remove();
    }
  });

  it('says a change decided before its card came is done, and goes on', async () => {
    vi.useFakeTimers();
    const { deps, click, title, card, happen } = tour();
    void runTour(deps);
    await vi.advanceTimersByTimeAsync(0);
    click('Next');
    click('Next');
    happen({ undecided: false });
    expect(card()?.querySelector('.rl-tour-done')).not.toBeNull();
    await vi.advanceTimersByTimeAsync(TOUR_GO_ON_MS);
    expect(title()).toBe('You’re all set');
  });

  it('goes on when the person decides another change than the one it points at', async () => {
    vi.useFakeTimers();
    const { deps, click, title, card, happen } = tour();
    void runTour(deps);
    await vi.advanceTimersByTimeAsync(0);
    click('Next');
    click('Next');
    expect(title()).toBe('Accept or reject');
    // Typing adds the person's own changes: no decision.
    happen({ own: 2 });
    expect(card()?.querySelector('.rl-tour-done')).toBeNull();
    // ⌥⌘] from elsewhere went to another of Bo's changes, which was accepted.
    happen({ others: 2 });
    expect(card()?.querySelector('.rl-tour-done')?.textContent).toBe(
      '✓ Decided. The document keeps what you chose.',
    );
    await vi.advanceTimersByTimeAsync(TOUR_GO_ON_MS);
    expect(title()).toBe('You’re all set');
  });

  it('Next on a card whose step is done does not skip the card after it', async () => {
    vi.useFakeTimers();
    const { deps, click, title, happen } = tour();
    void runTour(deps);
    await vi.advanceTimersByTimeAsync(0);
    happen({ own: 1 });
    click('Next');
    expect(title()).toBe('Switch views');
    await vi.advanceTimersByTimeAsync(TOUR_GO_ON_MS);
    expect(title()).toBe('Switch views');
  });
});

describe('the tour by the keyboard and a screen reader (#2351)', () => {
  function tour(deps: Partial<TourDeps> = {}) {
    const container = document.createElement('div');
    document.body.append(container);
    const change = document.createElement('span');
    container.append(change);
    const all: TourDeps = {
      container,
      openWelcome: () => Promise.resolve(true),
      anchors: {
        pen: () => [],
        views: () => [],
        change: () => (change.isConnected ? [change] : []),
      },
      keys: { nextChange: null },
      watch: () => () => {},
      ownChanges: () => 0,
      view: () => 'redlines',
      undecided: () => true,
      othersChanges: () => 3,
      name: () => 'Ada',
      restoreFocus: vi.fn(),
      ...deps,
    };
    const title = () =>
      container.querySelector<HTMLElement>('.rl-tour-card')?.getAttribute('aria-label');
    const spoken = () => container.querySelector<HTMLElement>('[aria-live="polite"]')?.textContent;
    return { container, deps: all, title, spoken, change };
  }
  const press = (init: KeyboardEventInit) =>
    document.body.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, ...init }));

  it('says each card in a live region, and ⌥⌘Return presses Next', async () => {
    const { container, deps, title, spoken } = tour();
    const ended = runTour(deps);
    await tick();
    // The region is in the page, empty, before the card's words are put in it.
    expect(container.querySelector('[aria-live="polite"]')).not.toBeNull();
    expect(spoken()).toBe('');
    await spokenTick();
    expect(spoken()).toContain('Make a change, 1 of 4. Track Changes is on.');
    expect(spoken()).toContain(`${TOUR_NEXT_KEY} for Next, Esc to skip the tour.`);
    expect(container.querySelector('.rl-tour-keys')?.textContent).toBe(
      `${TOUR_NEXT_KEY} Next · Esc Skip Tour`,
    );
    press({ key: 'Enter', altKey: true, metaKey: true });
    expect(title()).toBe('Switch views');
    await spokenTick();
    expect(spoken()).toContain('Switch views, 2 of 4.');
    // ⌥Return alone is the editor's.
    press({ key: 'Enter', altKey: true });
    expect(title()).toBe('Switch views');
    press({ key: 'Enter', altKey: true, metaKey: true });
    // With no key for Next Change, the card names none.
    expect(container.querySelector('.rl-tour-card')?.textContent).not.toContain('or press');
    press({ key: 'Enter', altKey: true, metaKey: true });
    press({ key: 'Enter', altKey: true, metaKey: true });
    await ended;
    expect(spoken()).toBeUndefined();
  });

  it('Esc while an input method composes does not end the tour', async () => {
    const { deps, title } = tour();
    void runTour(deps);
    await tick();
    press({ key: 'Escape', isComposing: true });
    expect(title()).toBe('Make a change');
    press({ key: 'Escape' });
    expect(title()).toBeUndefined();
  });

  it('a seen view says so in words', async () => {
    let changed = () => {};
    let view: TourView = 'redlines';
    const { container, deps } = tour({
      watch: (call) => {
        changed = call;
        return () => {};
      },
      view: () => view,
    });
    void runTour(deps);
    await tick();
    press({ key: 'Enter', altKey: true, metaKey: true });
    view = 'clean';
    changed();
    const clean = container.querySelector('.rl-tour-tick[data-view="clean"]')!;
    expect(clean.textContent).toBe('Clean, seen');
    expect(container.querySelector('.rl-tour-tick[data-view="raw"]')?.textContent).toBe('Plain');
  });

  it('a change decided and gone from the page leaves the card in the middle, not in a corner', async () => {
    let changed = () => {};
    let open = true;
    const { container, deps, change } = tour({
      watch: (call) => {
        changed = call;
        return () => {};
      },
      undecided: () => open,
    });
    // happy-dom draws nothing: the change is given a place.
    change.getBoundingClientRect = () => new DOMRect(100, 100, 50, 20);
    void runTour(deps);
    await tick();
    press({ key: 'Enter', altKey: true, metaKey: true });
    press({ key: 'Enter', altKey: true, metaKey: true });
    const card = container.querySelector<HTMLElement>('.rl-tour-card')!;
    expect(card.classList).not.toContain('rl-tour-card-free');
    expect(change.classList).toContain('rl-tour-target');
    change.remove();
    open = false;
    changed();
    expect(card.classList).toContain('rl-tour-card-free');
  });

  it('points at the change once it is drawn, as it scrolls into view', async () => {
    const { container, deps, change } = tour();
    change.remove();
    change.getBoundingClientRect = () => new DOMRect(100, 100, 50, 20);
    void runTour(deps);
    await tick();
    press({ key: 'Enter', altKey: true, metaKey: true });
    press({ key: 'Enter', altKey: true, metaKey: true });
    const card = container.querySelector<HTMLElement>('.rl-tour-card')!;
    // Not drawn when the card came: in the middle.
    expect(card.classList).toContain('rl-tour-card-free');
    // Drawn as the document scrolls to it.
    container.append(change);
    document.dispatchEvent(new Event('scroll'));
    expect(card.classList).not.toContain('rl-tour-card-free');
    expect(change.classList).toContain('rl-tour-target');
  });

  it('shows nothing here when Welcome to Redlines opened in a window of its own', async () => {
    const { container, deps } = tour({ openWelcome: () => Promise.resolve(false) });
    await runTour(deps);
    expect(container.querySelector('.rl-tour-card')).toBeNull();
  });
});
