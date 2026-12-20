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
        { id: 'claude', name: 'Claude Code' },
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

describe('the Welcome mode: the first three screens of the onboarding (#1206)', () => {
  it('goes through the three screens, saving and installing what was chosen', async () => {
    const { container, deps, click, step } = setup();
    const ended = runWelcome(deps);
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
    expect(await ended).toBe('finished');
    expect(container.querySelector('.rl-sheet-backdrop')).toBeNull();
    expect(deps.restoreFocus).toHaveBeenCalled();
  });

  it('installs nothing on Skip, and saves nothing the person skipped', async () => {
    const { deps, click, step } = setup();
    const ended = runWelcome(deps);
    click('Skip');
    await tick();
    click('Skip');
    expect(step()).toBe('3');
    click('Skip');
    expect(await ended).toBe('finished');
    expect(deps.saveIdentity).not.toHaveBeenCalled();
    expect(deps.saveDefaultAgent).not.toHaveBeenCalled();
    expect(deps.install.skills).not.toHaveBeenCalled();
    expect(deps.install.commandLine).not.toHaveBeenCalled();
  });

  it('puts Skip Setup at the start of every screen’s buttons, as a button like them (#1323)', async () => {
    const { container, deps, click } = setup();
    void runWelcome(deps);
    const row = () =>
      [...container.querySelectorAll('.rl-sheet-buttons button')].map((b) => b.textContent);
    expect(row()).toEqual(['Skip Setup', 'Skip', 'Continue']);
    // The words scroll apart from the buttons, which stay in view.
    expect(container.querySelector('.rl-onb > .rl-onb-content')).not.toBeNull();
    expect(container.querySelector('.rl-onb > .rl-sheet-buttons')).not.toBeNull();
    click('Continue');
    await tick();
    expect(row()).toEqual(['Skip Setup', 'Skip', 'Continue']);
    click('Continue');
    expect(row()).toEqual(['Skip Setup', 'Skip', 'Install and Continue']);
    const skipAll = [...container.querySelectorAll('button')].find(
      (b) => b.textContent === 'Skip Setup',
    );
    expect(skipAll?.className).toBe('rl-sheet-button rl-onb-skip-all');
  });

  it('ends from any screen with Skip Setup', async () => {
    const { container, deps, click } = setup();
    const ended = runWelcome(deps);
    click('Continue');
    await tick();
    click('Skip Setup');
    expect(await ended).toBe('skipped');
    expect(container.querySelector('.rl-sheet-backdrop')).toBeNull();
  });

  it('says so when no agent is found, and leaves the Quick Look row out when there is no preview', async () => {
    const { container, deps, click, step } = setup({
      agents: () => Promise.resolve([]),
      quickLook: false,
    });
    void runWelcome(deps);
    click('Continue');
    await tick();
    expect(container.textContent).toContain('No agent was found on this Mac');
    click('Skip');
    expect(step()).toBe('3');
    expect(container.textContent).not.toContain('Quick Look');
  });

  it('keeps Tab in the sheet: it reaches the fields, the chosen color and the buttons, and comes round (#1868)', () => {
    const { container, deps } = setup();
    // The Preferences under the sheet have fields of their own, which Tab must never reach.
    const under = document.createElement('input');
    under.setAttribute('aria-label', 'Under the sheet');
    container.before(under);
    void runWelcome(deps);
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
    expect(seen).toEqual(['Handle', 'Red', 'Skip Setup', 'Skip', 'Continue', 'Name']);
    // And back: from the first to the last.
    tab(true);
    expect(at()).toBe('Continue');
    tab(true);
    expect(at()).toBe('Skip');
  });

  it('on Windows, says agents aren’t available, and offers no skill', async () => {
    const reason = 'Agents aren’t available on Windows yet.';
    const { container, deps, click, step } = setup({
      agents: () => Promise.resolve([]),
      agentsUnavailable: reason,
      quickLook: false,
    });
    void runWelcome(deps);
    click('Continue');
    await tick();
    expect(container.querySelector('.rl-onb-note')?.textContent).toBe(reason);
    click('Skip');
    expect(step()).toBe('3');
    expect(container.textContent).not.toContain('The Redlines skill');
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
    void runWelcome(deps);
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
    void runWelcome(deps);
    expect(checked(container)).toBe('Magenta');
  });

  it('saves the color chosen with Continue, with or without a new name', () => {
    const { container, deps, click } = setup();
    void runWelcome(deps);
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
    void runWelcome(deps);
    click('Continue');
    expect(deps.saveColor).toHaveBeenCalledExactlyOnceWith(1);
  });

  it('saves nothing on Skip, whatever was chosen', () => {
    const { container, deps, click, step } = setup();
    void runWelcome(deps);
    swatch(container, 'Gold').click();
    click('Skip');
    expect(step()).toBe('2');
    expect(deps.saveColor).not.toHaveBeenCalled();
    expect(deps.saveIdentity).not.toHaveBeenCalled();
  });

  it('chooses a swatch with the arrow keys, and Return there does not go on', () => {
    const { container, deps, step } = setup();
    void runWelcome(deps);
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

describe('the tour (#1206)', () => {
  it('opens the Welcome document and points at the pen, the views button and the palette', async () => {
    const container = document.createElement('div');
    document.body.append(container);
    for (const key of ['pen', 'views']) {
      const anchor = document.createElement('button');
      anchor.dataset['tour'] = key;
      container.append(anchor);
    }
    const deps: TourDeps = {
      container,
      openWelcome: vi.fn(() => Promise.resolve()),
      anchors: {
        pen: () => container.querySelector('[data-tour="pen"]'),
        views: () => container.querySelector('[data-tour="views"]'),
        palette: () => null,
      },
      restoreFocus: vi.fn(),
    };
    const click = (text: string) =>
      [...container.querySelectorAll('button')].find((b) => b.textContent === text)!.click();
    const ended = runTour(deps);
    await tick();
    expect(deps.openWelcome).toHaveBeenCalledOnce();
    const titles = ['The Redlines pen', 'Views', 'The command palette'];
    for (const [at, title] of titles.entries()) {
      expect(container.querySelector('.rl-tour-card')?.getAttribute('aria-label')).toBe(title);
      expect(container.querySelectorAll('.rl-tour-target')).toHaveLength(at < 2 ? 1 : 0);
      click(at === titles.length - 1 ? 'Done' : 'Next');
    }
    await ended;
    expect(container.querySelector('.rl-tour-card')).toBeNull();
    expect(container.querySelector('.rl-tour-target')).toBeNull();
    expect(deps.restoreFocus).toHaveBeenCalled();
  });
});
