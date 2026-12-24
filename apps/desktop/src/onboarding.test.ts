// @vitest-environment happy-dom

/* eslint-disable @typescript-eslint/unbound-method -- the deps are vi.fn mocks, read for their calls */
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  runTour,
  runWelcome,
  TOUR_GO_ON_MS,
  type TourDeps,
  type TourView,
  type WelcomeDeps,
} from './onboarding.ts';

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

  it('counts the setup in three, says no more than the list on the extras, and leaves the agent’s note short (#1871)', async () => {
    const { container, deps, click } = setup();
    void runWelcome(deps);
    const place = () => container.querySelector('.rl-onb-step')?.textContent;
    expect(place()).toBe('1 of 3');
    click('Continue');
    await tick();
    expect(place()).toBe('2 of 3');
    expect(container.textContent).not.toContain('It answers an Ask that names none.');
    expect(container.querySelector('.rl-onb-note')?.textContent).toBe(
      'Change it any time in Preferences › Agents.',
    );
    click('Continue');
    expect(place()).toBe('3 of 3');
    expect(container.querySelector('.rl-onb-title')?.textContent).toBe('Extras');
    expect(container.querySelector('.rl-onb-content .rl-sheet-detail')).toBeNull();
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

  it('says the preview and thumbnails are on already, and installs nothing for them (#1872)', async () => {
    const { container, deps, click } = setup({ quickLookOn: () => Promise.resolve(true) });
    void runWelcome(deps);
    click('Continue');
    await tick();
    click('Continue');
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
      void runWelcome(deps);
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
      void runWelcome(deps);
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
    void runWelcome(plain.deps);
    expect(plain.container.querySelector('.rl-onb-from')).toBeNull();
    const empty = setup({
      identity: { name: '', handle: '' },
      identityFrom: 'Filled in from this Mac’s account.',
    });
    void runWelcome(empty.deps);
    expect(empty.container.querySelector('.rl-onb-from')).toBeNull();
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

  it('the agents’ screen keeps the keys in the card: Continue until they are found, then the list (#2350)', async () => {
    let found: (list: { id: string; name: string }[]) => void = () => {};
    const { container, deps, click, step } = setup({
      agents: () => new Promise((resolve) => (found = resolve)),
    });
    void runWelcome(deps);
    click('Continue');
    expect(step()).toBe('2');
    const sheet = container.querySelector('.rl-onb')!;
    // While they are looked for, the keys are on Continue, never on the page outside the card.
    expect(document.activeElement?.textContent).toBe('Continue');
    found([{ id: 'claude', name: 'Claude' }]);
    await tick();
    expect(document.activeElement).toBe(sheet.querySelector('select'));
  });

  it('Tab passes over what a style hides, and from a swatch goes to its neighbours (#2193)', () => {
    const { deps } = setup();
    void runWelcome(deps);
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
    named('Skip').style.display = 'none';
    named('Red').focus();
    tab();
    expect(at()).toBe('Skip Setup');
    tab();
    expect(at(), 'past the hidden Skip').toBe('Continue');
    named('Skip').style.display = '';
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

describe('the tour: four cards, three of them waiting for what they ask (#2351)', () => {
  function tour() {
    const container = document.createElement('div');
    document.body.append(container);
    for (const key of ['pen', 'views', 'change']) {
      const anchor = document.createElement('button');
      anchor.dataset['anchor'] = key;
      container.append(anchor);
    }
    const world = { own: 0, view: 'redlines' as TourView, undecided: true };
    const watchers = new Set<() => void>();
    const deps: TourDeps = {
      container,
      openWelcome: vi.fn(() => Promise.resolve()),
      anchors: {
        pen: () => container.querySelector('[data-anchor="pen"]'),
        views: () => container.querySelector('[data-anchor="views"]'),
        change: () => container.querySelector('[data-anchor="change"]'),
      },
      watch: (changed) => {
        watchers.add(changed);
        return () => watchers.delete(changed);
      },
      ownChanges: () => world.own,
      view: () => world.view,
      undecided: () => world.undecided,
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
      [...card()!.querySelectorAll('.rl-tour-tick.is-seen')].map((tick) => tick.textContent);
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

    // 3. Accept or reject Bo's change, pointed at.
    expect(title()).toBe('Accept or reject');
    expect(container.querySelector('[data-anchor="change"]')?.classList).toContain(
      'rl-tour-target',
    );
    happen({ undecided: false });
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
