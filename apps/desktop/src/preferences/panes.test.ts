// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { iconRotationLabel } from '../dock-icon.ts';
import type { Election, QuickLookState } from '../quick-look-state.ts';
import { DEFAULT_SETTINGS, type Settings } from '../settings.ts';
import {
  type CommandLineInstall,
  type CommandLineLink,
  type CommandLineStatus,
  type DefaultApp,
  type DefaultAppChange,
  PANES,
  type PaneDeps,
  type PaneId,
  quartoClaimed,
  quickLookLine,
  renderPane,
  rowLabels,
  renderFilter,
} from './panes.ts';

afterEach(() => document.body.replaceChildren());

/** Deps over a settings object the test can read back. */
function setup(extra: Partial<PaneDeps> = {}) {
  let settings: Settings = { ...DEFAULT_SETTINGS };
  const update = vi.fn((change: Partial<Settings>) => {
    settings = { ...settings, ...change };
  });
  const deps: PaneDeps = {
    settings: () => settings,
    update,
    installCommandLine: () =>
      Promise.resolve({ outcome: 'linked', linked: '/usr/local/bin/redlines', onPath: true }),
    installCommandLineAtHome: () =>
      Promise.resolve({ linked: '/h/.local/bin/redlines', onPath: true }),
    defaultApp: () => Promise.resolve({ status: 'other', app: 'TextEdit' }),
    makeDefaultApp: () => Promise.resolve({ outcome: 'made' }),
    chooseFolder: () => Promise.resolve(null),
    ...extra,
  };
  const container = document.createElement('div');
  document.body.append(container);
  return { deps, container, update, now: () => settings };
}

/** Lets what the row asked when drawn answer. */
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const draw = (pane: PaneId, extra: Partial<PaneDeps> = {}) => {
  const made = setup(extra);
  renderPane(pane, made.container, made.deps);
  return made;
};

const control = <T extends HTMLElement>(
  container: HTMLElement,
  label: string,
  selector: string,
) => {
  const found = container.querySelector<T>(`[data-row="${label}"] ${selector}`);
  if (!found) throw new Error(`no ${selector} in ${label}`);
  return found;
};

/** A promise that the test settles when it chooses. */
const later = <T>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((settle, refuse) => {
    resolve = settle;
    reject = refuse;
  });
  return { promise, resolve, reject };
};

/**
 * Takes the focus from a button that waits, as a WebView does to one that is disabled: it goes back
 * to the page. (happy-dom blurs no disabled button, so a field that goes away takes it there.)
 */
const loseFocus = () => {
  const elsewhere = document.createElement('input');
  document.body.append(elsewhere);
  elsewhere.focus();
  elsewhere.remove();
  expect(document.activeElement).toBe(document.body);
};

describe('the panes', () => {
  it('has five panes, General first and Shortcuts last', () => {
    expect(PANES.map((pane) => pane.label)).toEqual([
      'General',
      'Editor',
      'Appearance',
      'Agents',
      'Shortcuts',
    ]);
  });

  it('lists text and code files in the sidebar by default, and the row leaves them out', () => {
    const made = draw('general');
    const code = control<HTMLInputElement>(
      made.container,
      'Show code and text files in the sidebar',
      'input',
    );
    expect(code.checked).toBe(true);
    code.checked = false;
    code.dispatchEvent(new Event('change'));
    expect(made.update).toHaveBeenLastCalledWith({ showPlainOnlyFiles: false });
    expect(made.now().showPlainOnlyFiles).toBe(false);
  });

  it('opens a file with no sidebar at first, and the row shows it with one (#1891)', () => {
    const made = draw('general');
    const open = control<HTMLInputElement>(
      made.container,
      'Show the sidebar when a file opens',
      'input',
    );
    expect(open.type).toBe('checkbox');
    expect(open.checked).toBe(false);
    open.checked = true;
    open.dispatchEvent(new Event('change'));
    expect(made.update).toHaveBeenLastCalledWith({ showSidebarOnOpen: true });
    expect(made.now().showSidebarOnOpen).toBe(true);
  });

  it('holds exactly the rows of the design, each pane', () => {
    expect(rowLabels(draw('general').container)).toEqual([
      'Name and handle',
      'Color',
      'On launch',
      'Default folder for new documents',
      'Show the sidebar when a file opens',
      'Show code and text files in the sidebar',
      'Check for updates automatically',
      'Default app for Markdown',
      'Command line',
      iconRotationLabel(),
    ]);
    expect(rowLabels(draw('appearance').container)).toEqual([
      'Appearance',
      'Theme',
      'Default text size',
    ]);
    expect(rowLabels(draw('editor').container)).toEqual([
      'Spell check',
      'Smart quotes and dashes',
      'Close brackets and Markdown pairs',
      'Suggest emoji after a colon',
      'Show line break marks (¶)',
      'Show word count',
      'Show the toolbar at the bottom',
      'Images',
    ]);
    expect(rowLabels(draw('agents').container)).toEqual([]);
  });

  it('groups the rows of General, Editor and Appearance under small headings', () => {
    const headings = (pane: PaneId) =>
      [...draw(pane).container.querySelectorAll('.rl-pref-section')].map((h) => h.textContent);
    expect(headings('general')).toEqual(['You', 'Opening', 'The app']);
    expect(headings('editor')).toEqual(['Writing', 'Display', 'Images']);
    expect(headings('appearance')).toEqual(['Appearance']);
  });

  it('drops the rows that are the window’s own, or another place’s: Zoom, Track Changes for new documents', () => {
    const all = (['general', 'editor', 'appearance'] as const).flatMap((pane) =>
      rowLabels(draw(pane).container),
    );
    for (const gone of ['Zoom', 'Track Changes on for new documents', 'Simple look']) {
      expect(all).not.toContain(gone);
    }
  });

  describe('the filter', () => {
    const filtered = (query: string) => {
      const { deps, container } = setup();
      renderFilter(query, container, deps);
      return container;
    };

    it('shows the matching rows of every pane, each under its pane and section', () => {
      const container = filtered('spell');
      expect(rowLabels(container)).toEqual(['Spell check']);
      expect([...container.querySelectorAll('.rl-pref-section')].map((h) => h.textContent)).toEqual(
        ['Editor › Writing'],
      );
      const apps = filtered('default');
      expect([...apps.querySelectorAll('.rl-pref-section')].map((h) => h.textContent)).toEqual([
        'General › Opening',
        'General › The app',
        // The theme named Default is in the Theme row's choices.
        'Appearance › Appearance',
      ]);
    });

    it('matches every word, in any order, ignoring case', () => {
      expect(rowLabels(filtered('SIZE text'))).toEqual(['Default text size']);
    });

    it('says when nothing matches, and its rows work as they do in their pane', () => {
      expect(filtered('zzzz').textContent).toContain('Nothing matches.');
      const { deps, container, update } = setup();
      renderFilter('emoji', container, deps);
      const box = control<HTMLInputElement>(container, 'Suggest emoji after a colon', 'input');
      box.checked = false;
      box.dispatchEvent(new Event('change'));
      expect(update).toHaveBeenLastCalledWith({ emojiSuggestions: false });
    });
  });

  it('applies a change at once with no Save button', () => {
    const { container, update, now } = draw('editor');
    expect(container.querySelector('button')).toBeNull();
    const spell = control<HTMLInputElement>(container, 'Spell check', 'input');
    spell.checked = false;
    spell.dispatchEvent(new Event('change'));
    expect(update).toHaveBeenCalledWith({ spellCheck: false });
    expect(now().spellCheck).toBe(false);

    // The list of emoji starts on, and goes off at once.
    const emoji = control<HTMLInputElement>(container, 'Suggest emoji after a colon', 'input');
    expect(emoji.checked).toBe(true);
    emoji.checked = false;
    emoji.dispatchEvent(new Event('change'));
    expect(update).toHaveBeenLastCalledWith({ emojiSuggestions: false });
    expect(now().emojiSuggestions).toBe(false);

    // Line break marks start hidden, and show at once.
    const marks = control<HTMLInputElement>(container, 'Show line break marks (¶)', 'input');
    expect(marks.checked).toBe(false);
    marks.checked = true;
    marks.dispatchEvent(new Event('change'));
    expect(update).toHaveBeenLastCalledWith({ showLineBreakMarks: true });
    expect(now().showLineBreakMarks).toBe(true);

    // The word count in the corner starts shown, and hides at once.
    const count = control<HTMLInputElement>(container, 'Show word count', 'input');
    expect(count.checked).toBe(true);
    count.checked = false;
    count.dispatchEvent(new Event('change'));
    expect(update).toHaveBeenLastCalledWith({ showWordCount: false });
    expect(now().showWordCount).toBe(false);

    // The toolbar starts away, and stays at the bottom when the person wants it there.
    const toolbar = control<HTMLInputElement>(container, 'Show the toolbar at the bottom', 'input');
    expect(toolbar.checked).toBe(false);
    toolbar.checked = true;
    toolbar.dispatchEvent(new Event('change'));
    expect(update).toHaveBeenLastCalledWith({ toolbarAtBottom: true });
    expect(now().toolbarAtBottom).toBe(true);
  });

  it('starts each control at the stored setting', () => {
    const made = setup();
    made.deps.settings = () => ({
      ...DEFAULT_SETTINGS,
      theme: 'book',
      appearance: 'dark',
      onLaunch: 'reopen',
      closePairs: false,
      showLineBreakMarks: true,
    });
    renderPane('appearance', made.container, made.deps);
    expect(control<HTMLSelectElement>(made.container, 'Theme', 'select').value).toBe('book');
    expect(control<HTMLInputElement>(made.container, 'Appearance', 'input:checked').value).toBe(
      'dark',
    );
    renderPane('general', made.container, made.deps);
    expect(control<HTMLSelectElement>(made.container, 'On launch', 'select').value).toBe('reopen');
    renderPane('editor', made.container, made.deps);
    expect(
      control<HTMLInputElement>(made.container, 'Close brackets and Markdown pairs', 'input')
        .checked,
    ).toBe(false);
    expect(
      control<HTMLInputElement>(made.container, 'Show line break marks (¶)', 'input').checked,
    ).toBe(true);
  });

  it('changes the theme and the launch choice', () => {
    const appearance = draw('appearance');
    const theme = control<HTMLSelectElement>(appearance.container, 'Theme', 'select');
    theme.value = 'editorial';
    theme.dispatchEvent(new Event('change'));
    expect(appearance.update).toHaveBeenLastCalledWith({ theme: 'editorial' });
    expect(appearance.now().theme).toBe('editorial');

    const general = draw('general');
    const launch = control<HTMLSelectElement>(general.container, 'On launch', 'select');
    launch.value = 'reopen';
    launch.dispatchEvent(new Event('change'));
    expect(general.now().onLaunch).toBe('reopen');
  });

  it('offers Match System, Light and Dark in a row, and one theme under them', () => {
    const { container, update, now } = draw('appearance');
    const group = control(container, 'Appearance', '.rl-pref-control > *');
    // One group of the system's radio buttons, named by its row, which the arrow keys move in.
    expect(group.getAttribute('role')).toBe('radiogroup');
    const label = container.querySelector('[data-row="Appearance"] .rl-pref-label');
    expect(group.getAttribute('aria-labelledby')).toBe(label?.id);
    const choices = [...group.querySelectorAll<HTMLInputElement>('input')];
    expect(choices.map((choice) => choice.type)).toEqual(['radio', 'radio', 'radio']);
    expect(new Set(choices.map((choice) => choice.name)).size).toBe(1);
    expect(choices.map((choice) => choice.closest('label')?.textContent)).toEqual([
      'Match System',
      'Light',
      'Dark',
    ]);
    expect(choices.map((choice) => choice.value)).toEqual(['system', 'light', 'dark']);
    // Match System is the default.
    expect(choices.map((choice) => choice.checked)).toEqual([true, false, false]);

    const [system, light, dark] = choices;
    dark?.click();
    expect(update).toHaveBeenLastCalledWith({ appearance: 'dark' });
    expect(now().appearance).toBe('dark');
    light?.click();
    expect(now().appearance).toBe('light');
    system?.click();
    expect(now().appearance).toBe('system');
    expect(update).toHaveBeenCalledTimes(3);

    // The theme: one picker of the built-in themes, for light and dark alike.
    expect(container.querySelectorAll('select')).toHaveLength(1);
    const theme = control<HTMLSelectElement>(container, 'Theme', 'select');
    expect([...theme.options].map((option) => [option.value, option.textContent])).toEqual([
      ['default', 'Default'],
      ['book', 'Book'],
      ['editorial', 'Editorial'],
    ]);
    expect(theme.value).toBe('default');
    theme.value = 'book';
    theme.dispatchEvent(new Event('change'));
    expect(update).toHaveBeenLastCalledWith({ theme: 'book' });
    expect(now()).toMatchObject({ theme: 'book', appearance: 'system' });
  });

  it('steps the text size through the ladder and stops at its ends', () => {
    const { container, now } = draw('appearance');
    const [smaller, larger] = [
      ...container.querySelectorAll<HTMLButtonElement>(
        '[data-row="Default text size"] .rl-pref-step',
      ),
    ];
    const shown = () =>
      container.querySelector('[data-row="Default text size"] .rl-pref-size')?.textContent;
    expect(shown()).toBe('100%');
    larger?.click();
    expect(now().textSize).toBe(1.1);
    expect(shown()).toBe('110%');
    for (let i = 0; i < 10; i++) smaller?.click();
    // Below 80%, to 25% (#1389).
    expect(now().textSize).toBe(0.25);
    expect(shown()).toBe('25%');
    expect(smaller?.disabled).toBe(true);
    // Past the window zoom's 200%, to 400%: the text goes twice as far.
    for (let i = 0; i < 20; i++) larger?.click();
    expect(now().textSize).toBe(4);
    expect(shown()).toBe('400%');
    expect(larger?.disabled).toBe(true);
    smaller?.click();
    expect(now().textSize).toBe(3);
  });

  it('shows a text size between rungs and steps from it to the next rung', () => {
    const from = (size: number, button: 0 | 1) => {
      const made = setup();
      made.update({ textSize: size });
      renderPane('appearance', made.container, made.deps);
      const row = made.container.querySelector('[data-row="Default text size"]')!;
      const shown = row.querySelector('.rl-pref-size')?.textContent;
      row.querySelectorAll<HTMLButtonElement>('.rl-pref-step')[button]?.click();
      return { shown, saved: made.now().textSize };
    };
    expect(from(1.37, 1)).toEqual({ shown: '137%', saved: 1.5 });
    expect(from(1.37, 0)).toEqual({ shown: '137%', saved: 1.25 });
  });

  it('names you by what you type: a handle from the name, git’s until then', () => {
    const { container, now, update } = draw('general', {
      gitIdentity: { name: 'Stephan Kadauke', handle: 'stephan' },
    });
    const [name, handle] = [...container.querySelectorAll<HTMLInputElement>('.rl-pref-text')];
    expect(name?.placeholder).toBe('Stephan Kadauke');
    expect(handle?.placeholder).toBe('stephan');
    name!.value = 'Ada Lovelace';
    name!.dispatchEvent(new Event('input'));
    expect(now().identity).toEqual({ name: 'Ada Lovelace', handle: 'ada-lovelace' });
    handle!.value = 'ada';
    handle!.dispatchEvent(new Event('input'));
    expect(now().identity).toEqual({ name: 'Ada Lovelace', handle: 'ada' });
    // Emptied, it goes back to git's.
    name!.value = '';
    handle!.value = '';
    name!.dispatchEvent(new Event('input'));
    expect(now().identity).toBeNull();
    // A handle alone goes with git's name.
    handle!.value = 'zed';
    handle!.dispatchEvent(new Event('input'));
    expect(now().identity).toEqual({ name: 'Stephan Kadauke', handle: 'zed' });
    // One the format doesn't allow comes from the name instead, and the field shows what was kept.
    name!.value = 'Ada Lovelace';
    handle!.value = 'no';
    handle!.dispatchEvent(new Event('input'));
    expect(now().identity).toEqual({ name: 'Ada Lovelace', handle: 'ada-lovelace' });
    handle!.dispatchEvent(new Event('blur'));
    expect(handle!.value).toBe('ada-lovelace');
    expect(update).toHaveBeenCalled();
  });

  describe('the color row (#1316)', () => {
    const swatch = (container: HTMLElement, name: string) =>
      control<HTMLButtonElement>(container, 'Color', `button[aria-label="${name}"]`);

    it('shows the color you have, red until you pick another, in the You section', () => {
      const { container } = draw('general');
      const checked = container.querySelector('[data-row="Color"] [aria-checked="true"]');
      expect(checked?.getAttribute('aria-label')).toBe('Red');
      expect(container.querySelectorAll('[data-row="Color"] button')).toHaveLength(8);
      // Under Name and handle, before Opening.
      const order = [...container.querySelectorAll('.rl-pref-section, [data-row]')].map(
        (node) => node.getAttribute('data-row') ?? node.textContent,
      );
      expect(order.slice(0, 4)).toEqual(['You', 'Name and handle', 'Color', 'Opening']);
    });

    it('saves the color you pick, as it is picked', () => {
      const { container, update, now } = draw('general');
      swatch(container, 'Teal').click();
      expect(update).toHaveBeenLastCalledWith({ authorColor: 3 });
      expect(now().authorColor).toBe(3);
      swatch(container, 'Red').click();
      expect(now().authorColor).toBe(1);
    });

    it('starts at the saved color', () => {
      const made = setup();
      made.update({ authorColor: 6 });
      renderPane('general', made.container, made.deps);
      const checked = made.container.querySelector('[data-row="Color"] [aria-checked="true"]');
      expect(checked?.getAttribute('aria-label')).toBe('Green');
    });
  });

  describe('the Quick Look row', () => {
    const LABEL = 'Quick Look previews of Markdown files';
    /** The row's two buttons. */
    const SETTINGS = 'button[data-action="settings"]';
    const TURN_ON = 'button[data-action="turn-on"]';

    it('is drawn after the default app, where the app can open the settings', () => {
      const labels = rowLabels(
        draw('general', { openQuickLookSettings: () => Promise.resolve() }).container,
      );
      expect(labels.indexOf(LABEL)).toBe(labels.indexOf('Default app for Markdown') + 1);
      expect(labels.indexOf('Command line')).toBe(labels.indexOf(LABEL) + 1);
    });

    it('is not drawn where there is no Quick Look to turn off', () => {
      expect(rowLabels(draw('general').container)).not.toContain(LABEL);
    });

    /** The row's line about `.qmd` files, once the app has answered. */
    const quartoNote = (container: HTMLElement) =>
      container.querySelector<HTMLElement>(`[data-row="${LABEL}"] [data-note="quarto"]`);

    it('says when another app’s file type claims .qmd files, naming it as macOS does (#1359)', async () => {
      const { container } = draw('general', {
        openQuickLookSettings: () => Promise.resolve(),
        quartoQuickLook: () =>
          Promise.resolve({ status: 'claimed', kind: 'Example Markdown', app: 'Example Editor' }),
      });
      await vi.waitFor(() => expect(quartoNote(container)).not.toBeNull());
      expect(quartoNote(container)?.textContent).toBe(
        'On this Mac, .qmd files have another app’s file type (“Example Markdown”, from Example Editor), so Quick Look shows them as plain text, not in Redlines’ preview.',
      );
      // The hint stays, above it.
      expect(container.querySelector(`[data-row="${LABEL}"] [role="status"]`)?.textContent).toBe(
        HINT,
      );
    });

    it('says it without a name macOS doesn’t give', () => {
      expect(quartoClaimed(null, null)).toBe(
        'On this Mac, .qmd files have another app’s file type, so Quick Look shows them as plain text, not in Redlines’ preview.',
      );
      expect(quartoClaimed(null, 'Example Editor')).toContain('file type (from Example Editor)');
    });

    it('says nothing more where Redlines previews .qmd files, or the app can’t say', async () => {
      for (const answer of [
        () => Promise.resolve({ status: 'previewed' as const }),
        () => Promise.resolve({ status: 'unknown' as const }),
        () => Promise.reject(new Error('Not in a browser.')),
      ]) {
        const quartoQuickLook = vi.fn(answer);
        const { container } = draw('general', {
          openQuickLookSettings: () => Promise.resolve(),
          quartoQuickLook,
        });
        await vi.waitFor(() => expect(quartoQuickLook).toHaveBeenCalled());
        await Promise.resolve();
        expect(quartoNote(container)).toBeNull();
      }
    });

    /** What the line says of where the preview is turned off, which names no menu of System Settings. */
    const HINT =
      'Redlines’ preview is one of the Quick Look extensions in System Settings, where it can be turned off.';

    it('opens System Settings from its button, and says where to turn the preview off', () => {
      const open = vi.fn(() => Promise.resolve());
      const { container } = draw('general', { openQuickLookSettings: open });
      const row = container.querySelector<HTMLElement>(`[data-row="${LABEL}"]`);
      const status = row?.querySelector('[role="status"]');
      expect(status?.textContent).toBe(HINT);
      const button = control<HTMLButtonElement>(container, LABEL, SETTINGS);
      expect(button.textContent).toBe('Open System Settings');
      button.click();
      expect(open).toHaveBeenCalledTimes(1);
      expect(status?.classList.contains('rl-pref-failure')).toBe(false);
      expect(status?.textContent).toBe(HINT);
    });

    it('says why when it could not, with the hint still, and the next press starts again', async () => {
      const open = vi
        .fn<() => Promise<void>>()
        .mockRejectedValueOnce(new Error('System Settings didn’t open.'))
        .mockResolvedValue(undefined);
      const { container } = draw('general', { openQuickLookSettings: open });
      const status = container.querySelector<HTMLElement>(`[data-row="${LABEL}"] [role="status"]`);
      const button = control<HTMLButtonElement>(container, LABEL, SETTINGS);
      button.click();
      await vi.waitFor(() =>
        expect(status?.textContent).toBe(`System Settings didn’t open. ${HINT}`),
      );
      expect(status?.classList.contains('rl-pref-failure')).toBe(true);
      button.click();
      expect(open).toHaveBeenCalledTimes(2);
      expect(status?.classList.contains('rl-pref-failure')).toBe(false);
      expect(status?.textContent).toBe(HINT);
    });

    it('shows a refusal that is not an Error, as the app’s commands give it', async () => {
      // A command that fails rejects with the string that its Rust function returned.
      const open = vi
        .fn<() => Promise<void>>()
        .mockRejectedValue('Quick Look previews are the Mac’s.');
      const { container } = draw('general', { openQuickLookSettings: open });
      const status = container.querySelector<HTMLElement>(`[data-row="${LABEL}"] [role="status"]`);
      control<HTMLButtonElement>(container, LABEL, SETTINGS).click();
      await vi.waitFor(() =>
        expect(status?.textContent).toBe(`Quick Look previews are the Mac’s. ${HINT}`),
      );
    });

    it('takes one press at a time, so that a late answer never lands on another press', async () => {
      let answer: (outcome: { failed: boolean }) => void = () => {};
      const open = vi.fn(
        () =>
          new Promise<void>((resolve, reject) => {
            answer = ({ failed }) => (failed ? reject(new Error('Too late.')) : resolve());
          }),
      );
      const { container } = draw('general', { openQuickLookSettings: open });
      const status = container.querySelector<HTMLElement>(`[data-row="${LABEL}"] [role="status"]`);
      const button = control<HTMLButtonElement>(container, LABEL, SETTINGS);
      button.click();
      button.click();
      button.click();
      expect(open).toHaveBeenCalledTimes(1);
      answer({ failed: true });
      await vi.waitFor(() => expect(status?.textContent).toBe(`Too late. ${HINT}`));
      // Once it has answered, the next press goes through.
      button.click();
      expect(open).toHaveBeenCalledTimes(2);
      expect(status?.textContent).toBe(HINT);
      answer({ failed: false });
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      button.click();
      expect(open).toHaveBeenCalledTimes(3);
      expect(status?.textContent).toBe(HINT);
    });

    describe('the state of the preview and the thumbnails (#1872)', () => {
      const status = (container: HTMLElement) =>
        container.querySelector<HTMLElement>(`[data-row="${LABEL}"] [role="status"]`)!;
      const both = (election: Election): QuickLookState => ({
        preview: election,
        thumbnails: election,
      });

      it('says both are on, naming the two switches, and offers no Turn On', async () => {
        const { container } = draw('general', {
          openQuickLookSettings: () => Promise.resolve(),
          quickLookState: () => Promise.resolve(both('on')),
          turnOnQuickLook: () => Promise.resolve(both('on')),
        });
        await vi.waitFor(() =>
          expect(status(container).textContent).toBe(
            'On: Redlines Quick Look and Redlines Thumbnails. System Settings can turn them off.',
          ),
        );
        expect(control<HTMLButtonElement>(container, LABEL, TURN_ON).hidden).toBe(true);
      });

      it('offers Turn On while they aren’t both on, and says so once it took', async () => {
        const turnOn = vi.fn(() => Promise.resolve(both('on')));
        const open = vi.fn(() => Promise.resolve());
        const { container } = draw('general', {
          openQuickLookSettings: open,
          quickLookState: () => Promise.resolve({ preview: 'on', thumbnails: 'unset' }),
          turnOnQuickLook: turnOn,
        });
        const button = control<HTMLButtonElement>(container, LABEL, TURN_ON);
        await vi.waitFor(() => expect(button.hidden).toBe(false));
        expect(status(container).textContent).toBe(
          'Press Turn On to switch on Redlines Quick Look and Redlines Thumbnails.',
        );
        button.focus();
        button.click();
        await vi.waitFor(() => expect(button.hidden).toBe(true));
        expect(turnOn).toHaveBeenCalledTimes(1);
        expect(open).not.toHaveBeenCalled();
        expect(status(container).textContent).toContain('On: Redlines Quick Look');
        // The keyboard goes to the button beside it, not to the page.
        expect(document.activeElement).toBe(control(container, LABEL, SETTINGS));
      });

      it('says when one was turned off in System Settings', async () => {
        const { container } = draw('general', {
          openQuickLookSettings: () => Promise.resolve(),
          quickLookState: () => Promise.resolve({ preview: 'on', thumbnails: 'off' }),
          turnOnQuickLook: () => Promise.resolve(both('on')),
        });
        await vi.waitFor(() =>
          expect(status(container).textContent).toBe(
            'Turned off in System Settings. Press Turn On to switch on Redlines Quick Look and Redlines Thumbnails.',
          ),
        );
      });

      it('opens System Settings and names the switches where turning them on didn’t take', async () => {
        const open = vi.fn(() => Promise.resolve());
        const { container } = draw('general', {
          openQuickLookSettings: open,
          quickLookState: () => Promise.resolve(both('unset')),
          turnOnQuickLook: () => Promise.resolve(both('unset')),
        });
        const button = control<HTMLButtonElement>(container, LABEL, TURN_ON);
        await vi.waitFor(() => expect(button.hidden).toBe(false));
        button.click();
        await vi.waitFor(() => expect(open).toHaveBeenCalledTimes(1));
        await vi.waitFor(() =>
          expect(status(container).textContent).toBe(
            'System Settings is open at the Quick Look extensions: turn on Redlines Quick Look and Redlines Thumbnails there.',
          ),
        );
        expect(button.hidden).toBe(false);
      });

      it('reads the switches again once System Settings has opened', async () => {
        const state = vi
          .fn<() => Promise<QuickLookState>>()
          .mockResolvedValueOnce(both('on'))
          .mockResolvedValue(both('off'));
        const { container } = draw('general', {
          openQuickLookSettings: () => Promise.resolve(),
          quickLookState: state,
          turnOnQuickLook: () => Promise.resolve(both('on')),
        });
        await vi.waitFor(() => expect(status(container).textContent).toMatch(/^On:/));
        control<HTMLButtonElement>(container, LABEL, SETTINGS).click();
        await vi.waitFor(() =>
          expect(status(container).textContent).toMatch(/^Turned off in System Settings/),
        );
        expect(control<HTMLButtonElement>(container, LABEL, TURN_ON).hidden).toBe(false);
      });

      it('keeps the hint where the app can’t say', async () => {
        const state = vi.fn(() => Promise.reject(new Error('No pluginkit.')));
        const { container } = draw('general', {
          openQuickLookSettings: () => Promise.resolve(),
          quickLookState: state,
        });
        await vi.waitFor(() => expect(state).toHaveBeenCalled());
        await Promise.resolve();
        expect(status(container).textContent).toBe(HINT);
        expect(control<HTMLButtonElement>(container, LABEL, TURN_ON).hidden).toBe(true);
      });

      it('says where it couldn’t read them, and offers no Turn On (#1872)', async () => {
        const { container } = draw('general', {
          openQuickLookSettings: () => Promise.resolve(),
          quickLookState: () => Promise.resolve({ preview: 'unknown', thumbnails: 'on' }),
          turnOnQuickLook: () => Promise.resolve(both('on')),
        });
        await vi.waitFor(() =>
          expect(status(container).textContent).toBe(
            'Couldn’t read the Quick Look settings. Open System Settings and look for Redlines Quick Look and Redlines Thumbnails.',
          ),
        );
        expect(control<HTMLButtonElement>(container, LABEL, TURN_ON).hidden).toBe(true);
      });

      it('shows the app’s refusal in a copy that isn’t the installed one, and opens nothing', async () => {
        const refusal =
          'Only the Redlines in Applications turns these on, and this copy runs from somewhere else. Open the installed Redlines, or turn on Redlines Quick Look and Redlines Thumbnails in System Settings.';
        const open = vi.fn(() => Promise.resolve());
        const { container } = draw('general', {
          openQuickLookSettings: open,
          quickLookState: () => Promise.resolve(both('unset')),
          turnOnQuickLook: vi.fn<() => Promise<QuickLookState>>().mockRejectedValue(refusal),
        });
        const button = control<HTMLButtonElement>(container, LABEL, TURN_ON);
        await vi.waitFor(() => expect(button.hidden).toBe(false));
        button.click();
        await vi.waitFor(() => expect(status(container).textContent).toBe(refusal));
        expect(status(container).classList.contains('rl-pref-failure')).toBe(true);
        expect(open).not.toHaveBeenCalled();
      });

      it('says each state in words', () => {
        expect(quickLookLine(both('missing'))).toBe(
          'Press Turn On to switch on Redlines Quick Look and Redlines Thumbnails.',
        );
      });
    });
  });

  describe('the Command line row', () => {
    /** The row's line under its buttons, and its buttons, by their words. */
    const commandLine = (container: HTMLElement) => {
      const row = container.querySelector<HTMLElement>('[data-row="Command line"]');
      if (!row) throw new Error('no Command line row');
      const status = row.querySelector<HTMLElement>('[role="status"]');
      const buttons = [...row.querySelectorAll('button')];
      const button = (words: string) => {
        const found = buttons.find((each) => each.textContent === words);
        if (!found) throw new Error(`no ${words} button`);
        return found;
      };
      return {
        said: () => status?.textContent,
        /** Whether the line says that something didn't happen. */
        failed: () => status?.classList.contains('rl-pref-failure'),
        /** The words of the buttons that are shown, in order. */
        shown: () => buttons.filter((each) => !each.hidden).map((each) => each.textContent),
        waiting: () => buttons.every((each) => each.disabled),
        /** Presses Install as from the keyboard: it has the focus. */
        install: () => {
          button('Install').focus();
          button('Install').click();
        },
        /** Presses the home folder's button as from the keyboard. */
        atHome: () => {
          button('Install in Your Home Folder').focus();
          button('Install in Your Home Folder').click();
        },
        /** Where the focus is: a button by its words, or else what it is. */
        focused: () => {
          const active = document.activeElement;
          return active instanceof HTMLButtonElement ? active.textContent : active?.tagName;
        },
        loseFocus,
      };
    };

    describe('knows whether it is installed, and each state has its action (#1890)', () => {
      const linked = '/usr/local/bin/redlines';
      const home = '/Users/ada/.local/bin/redlines';
      const drawn = (status: CommandLineStatus, more: Partial<PaneDeps> = {}) => {
        const { container } = draw('general', {
          commandLineStatus: () => Promise.resolve(status),
          removeCommandLine: () => Promise.resolve(),
          copyText: () => Promise.resolve(),
          ...more,
        });
        const press = (words: string) => {
          const found = [
            ...container.querySelectorAll<HTMLButtonElement>('[data-row="Command line"] button'),
          ].find((each) => each.textContent === words && !each.hidden);
          if (!found) throw new Error(`no ${words} button`);
          found.focus();
          found.click();
        };
        return { ...commandLine(container), press };
      };

      it('this copy, where it may be removed: where it is, and Remove', async () => {
        const row = drawn({ state: 'this', linked, onPath: true, removable: true, shared: true });
        await vi.waitFor(() => expect(row.said()).toBe('Installed at /usr/local/bin/redlines.'));
        expect(row.shown()).toEqual(['Remove']);
        expect(row.failed()).toBe(false);
      });

      it('this copy, where only an administrator may remove it: the command, and Copy', async () => {
        const copyText = vi.fn(() => Promise.resolve());
        const row = drawn(
          { state: 'this', linked, onPath: true, removable: false, shared: true },
          { copyText },
        );
        await vi.waitFor(() =>
          expect(row.said()).toBe(
            'Installed at /usr/local/bin/redlines. To remove it, open Terminal and run: sudo rm /usr/local/bin/redlines',
          ),
        );
        expect(row.shown()).toEqual(['Copy Command']);
        row.press('Copy Command');
        expect(copyText).toHaveBeenCalledWith('sudo rm /usr/local/bin/redlines');
        await vi.waitFor(() => expect(row.shown()).toEqual(['Copied']));
      });

      it('quotes a path with a space in the command', async () => {
        const copyText = vi.fn(() => Promise.resolve());
        const row = drawn(
          {
            state: 'this',
            linked: '/Users/a b/.local/bin/redlines',
            onPath: false,
            removable: false,
            shared: false,
          },
          { copyText },
        );
        await vi.waitFor(() => expect(row.shown()).toEqual(['Copy Command']));
        row.press('Copy Command');
        expect(copyText).toHaveBeenCalledWith("sudo rm '/Users/a b/.local/bin/redlines'");
      });

      it('another copy, there: says so, and Replace links this one in its place', async () => {
        const installCommandLine = vi.fn(() =>
          Promise.resolve<CommandLineInstall>({ outcome: 'linked', linked, onPath: true }),
        );
        const row = drawn(
          { state: 'other', linked, gone: false, shared: true },
          { installCommandLine },
        );
        await vi.waitFor(() => expect(row.shown()).toEqual(['Replace']));
        expect(row.said()).toBe(
          'Another copy of Redlines is installed at /usr/local/bin/redlines. Replace links this one.',
        );
        row.press('Replace');
        expect(installCommandLine).toHaveBeenCalledTimes(1);
      });

      it('another copy, gone, in the home folder: says it has gone, and Replace links there', async () => {
        const installCommandLineAtHome = vi.fn(() =>
          Promise.resolve({ linked: home, onPath: true }),
        );
        const installCommandLine = vi.fn();
        const row = drawn(
          { state: 'other', linked: home, gone: true, shared: false },
          { installCommandLineAtHome, installCommandLine },
        );
        await vi.waitFor(() => expect(row.shown()).toEqual(['Replace']));
        expect(row.said()).toBe(
          '/Users/ada/.local/bin/redlines is a link to a copy of Redlines that has moved or gone. Replace links this one.',
        );
        row.press('Replace');
        expect(installCommandLineAtHome).toHaveBeenCalledTimes(1);
        expect(installCommandLine).not.toHaveBeenCalled();
      });

      it('somebody else’s in /usr/local/bin: names it, and offers the home folder at once', async () => {
        const installCommandLineAtHome = vi.fn(() =>
          Promise.resolve({ linked: home, onPath: true }),
        );
        const row = drawn(
          { state: 'notOurs', linked, what: 'a link to /opt/node/bin/redlines', shared: true },
          { installCommandLineAtHome },
        );
        await vi.waitFor(() =>
          expect(row.said()).toBe(
            'Another program called redlines is at /usr/local/bin/redlines (a link to /opt/node/bin/redlines), which Redlines leaves as it is. Install in Your Home Folder puts this one in ~/.local/bin.',
          ),
        );
        expect(row.shown()).toEqual(['Install in Your Home Folder']);
        row.press('Install in Your Home Folder');
        await vi.waitFor(() =>
          expect(row.said()).toBe(
            'Linked at /Users/ada/.local/bin/redlines, so redlines now works in a new Terminal window.',
          ),
        );
        expect(installCommandLineAtHome).toHaveBeenCalledTimes(1);
      });

      it('somebody else’s in the home folder: names it, and keeps Install for /usr/local/bin', async () => {
        const row = drawn({
          state: 'notOurs',
          linked: home,
          what: 'a file of its own',
          shared: false,
        });
        await vi.waitFor(() =>
          expect(row.said()).toBe(
            '/Users/ada/.local/bin/redlines is a file of its own, which Redlines leaves as it is.',
          ),
        );
        expect(row.shown()).toEqual(['Install']);
      });

      it('none, or an app that can’t be asked: Install alone', async () => {
        const none = drawn({ state: 'none' });
        await settle();
        expect(none.shown()).toEqual(['Install']);
        expect(none.said()).toBe('');
        const unasked = commandLine(
          draw('general', { commandLineStatus: () => Promise.reject(new Error('no app')) })
            .container,
        );
        await settle();
        expect(unasked.shown()).toEqual(['Install']);
        expect(unasked.said()).toBe('');
      });

      it('Remove takes the link away, says which, and offers Install again', async () => {
        let now: CommandLineStatus = {
          state: 'this',
          linked,
          onPath: true,
          removable: true,
          shared: true,
        };
        const removeCommandLine = vi.fn(() => {
          now = { state: 'none' };
          return Promise.resolve();
        });
        const row = drawn(now, {
          commandLineStatus: () => Promise.resolve(now),
          removeCommandLine,
        });
        await vi.waitFor(() => expect(row.shown()).toEqual(['Remove']));
        row.press('Remove');
        expect(row.waiting()).toBe(true);
        await vi.waitFor(() => expect(row.said()).toBe('Removed /usr/local/bin/redlines.'));
        expect(removeCommandLine).toHaveBeenCalledTimes(1);
        expect(row.shown()).toEqual(['Install']);
        expect(row.focused()).toBe('Install');
      });

      it('after Install, offers Remove in its place, and keeps what Install said', async () => {
        let now: CommandLineStatus = { state: 'none' };
        const row = drawn(now, {
          commandLineStatus: () => Promise.resolve(now),
          installCommandLine: () => {
            now = { state: 'this', linked, onPath: true, removable: true, shared: true };
            return Promise.resolve({ outcome: 'linked', linked, onPath: true });
          },
        });
        await settle();
        row.install();
        await vi.waitFor(() => expect(row.shown()).toEqual(['Remove']));
        expect(row.said()).toBe(
          'Linked at /usr/local/bin/redlines, so redlines now works in a new Terminal window.',
        );
      });
    });

    it('links in /usr/local/bin, and says redlines now works in a new Terminal window', async () => {
      const row = commandLine(draw('general').container);
      expect(row.shown()).toEqual(['Install']);
      row.install();
      expect(row.waiting()).toBe(true);
      await vi.waitFor(() =>
        expect(row.said()).toBe(
          'Linked at /usr/local/bin/redlines, so redlines now works in a new Terminal window.',
        ),
      );
      expect(row.failed()).toBe(false);
      expect(row.waiting()).toBe(false);
      expect(row.shown()).toEqual(['Install']);
    });

    it('says when the folder of the link is not on the PATH', async () => {
      const row = commandLine(
        draw('general', {
          installCommandLine: () =>
            Promise.resolve({
              outcome: 'linked',
              linked: '/usr/local/bin/redlines',
              onPath: false,
            }),
        }).container,
      );
      row.install();
      await vi.waitFor(() =>
        expect(row.said()).toBe(
          'Linked at /usr/local/bin/redlines. Its folder isn’t on your PATH yet.',
        ),
      );
    });

    it('offers the home folder when no administrator’s password was given', async () => {
      const atHome = vi.fn(() =>
        Promise.resolve({ linked: '/h/.local/bin/redlines', onPath: false }),
      );
      const row = commandLine(
        draw('general', {
          installCommandLine: () => Promise.resolve({ outcome: 'cancelled' }),
          installCommandLineAtHome: atHome,
        }).container,
      );
      row.install();
      await vi.waitFor(() =>
        expect(row.said()).toBe(
          'The command line wasn’t installed: /usr/local/bin needs an administrator’s password.',
        ),
      );
      expect(row.failed()).toBe(true);
      expect(row.shown()).toEqual(['Install', 'Install in Your Home Folder']);
      expect(atHome).not.toHaveBeenCalled();

      row.atHome();
      expect(atHome).toHaveBeenCalledOnce();
      expect(row.waiting()).toBe(true);
      await vi.waitFor(() =>
        expect(row.said()).toBe(
          'Linked at /h/.local/bin/redlines. Its folder isn’t on your PATH yet.',
        ),
      );
      expect(row.failed()).toBe(false);
      expect(row.waiting()).toBe(false);
      expect(row.shown()).toEqual(['Install']);
      // The button that had the focus is gone, and Install has it.
      expect(row.focused()).toBe('Install');
    });

    it('says the home folder link works in a new Terminal window when it is on the PATH', async () => {
      const row = commandLine(
        draw('general', {
          installCommandLine: () => Promise.resolve({ outcome: 'cancelled' }),
        }).container,
      );
      row.install();
      await vi.waitFor(() => expect(row.shown()).toContain('Install in Your Home Folder'));
      row.atHome();
      await vi.waitFor(() =>
        expect(row.said()).toBe(
          'Linked at /h/.local/bin/redlines, so redlines now works in a new Terminal window.',
        ),
      );
    });

    it('says why /usr/local/bin could not be used, and offers the home folder', async () => {
      const row = commandLine(
        draw('general', {
          installCommandLine: () =>
            Promise.resolve({
              outcome: 'failed',
              why: 'Couldn’t make /usr/local/bin: File exists (os error 17)',
            }),
        }).container,
      );
      row.install();
      await vi.waitFor(() =>
        expect(row.said()).toBe('Couldn’t make /usr/local/bin: File exists (os error 17)'),
      );
      expect(row.failed()).toBe(true);
      expect(row.shown()).toEqual(['Install', 'Install in Your Home Folder']);
    });

    it('says what is there when it is somebody else’s, and offers nothing more', async () => {
      const row = commandLine(
        draw('general', {
          installCommandLine: () =>
            Promise.reject(
              new Error(
                '/usr/local/bin/redlines is a link to /opt/node/bin/redlines, so Redlines left it.',
              ),
            ),
        }).container,
      );
      row.install();
      await vi.waitFor(() =>
        expect(row.said()).toBe(
          '/usr/local/bin/redlines is a link to /opt/node/bin/redlines, so Redlines left it.',
        ),
      );
      expect(row.failed()).toBe(true);
      expect(row.waiting()).toBe(false);
      expect(row.shown()).toEqual(['Install']);
    });

    it('keeps the home folder on offer when linking there fails too', async () => {
      let tries = 0;
      const row = commandLine(
        draw('general', {
          installCommandLine: () =>
            tries++ === 0
              ? Promise.resolve({ outcome: 'cancelled' })
              : Promise.reject(new Error('The redlines program isn’t here.')),
          installCommandLineAtHome: () =>
            Promise.reject(
              new Error('/h/.local/bin/redlines is a file of its own, so Redlines left it.'),
            ),
        }).container,
      );
      row.install();
      await vi.waitFor(() => expect(row.shown()).toContain('Install in Your Home Folder'));
      row.atHome();
      await vi.waitFor(() =>
        expect(row.said()).toBe(
          '/h/.local/bin/redlines is a file of its own, so Redlines left it.',
        ),
      );
      expect(row.failed()).toBe(true);
      expect(row.waiting()).toBe(false);
      expect(row.shown()).toEqual(['Install', 'Install in Your Home Folder']);
      // Trying /usr/local/bin again, and failing otherwise, takes the offer away.
      row.install();
      await vi.waitFor(() => expect(row.said()).toBe('The redlines program isn’t here.'));
      expect(row.shown()).toEqual(['Install']);
    });

    it('says what to do when a link to this copy would not last, whichever button it was', async () => {
      // What the app says to a copy on its disk image, or translocated (command_line.rs).
      const wontLast =
        'The command line wasn’t installed: a link to this copy of Redlines wouldn’t last. Move ' +
        'Redlines to your Applications folder, and open it from there.';
      const installRow = commandLine(
        draw('general', { installCommandLine: () => Promise.reject(new Error(wontLast)) })
          .container,
      );
      installRow.install();
      await vi.waitFor(() => expect(installRow.said()).toBe(wontLast));
      expect(installRow.failed()).toBe(true);
      expect(installRow.shown()).toEqual(['Install']);

      // The home folder's button, offered after a cancel, is refused alike.
      const homeRow = commandLine(
        draw('general', {
          installCommandLine: () => Promise.resolve({ outcome: 'cancelled' }),
          installCommandLineAtHome: () => Promise.reject(new Error(wontLast)),
        }).container,
      );
      homeRow.install();
      await vi.waitFor(() => expect(homeRow.shown()).toContain('Install in Your Home Folder'));
      homeRow.atHome();
      await vi.waitFor(() => expect(homeRow.said()).toBe(wontLast));
      expect(homeRow.failed()).toBe(true);
    });

    it('gives the focus back once a wait ends: to the button pressed, or else to Install', async () => {
      const installing = [later<CommandLineInstall>(), later<CommandLineInstall>()];
      const refusing = later<CommandLineInstall>();
      const atHome = later<CommandLineLink>();
      const waits = [...installing, refusing];
      const { container } = draw('general', {
        installCommandLine: () => waits.shift()!.promise,
        installCommandLineAtHome: () => atHome.promise,
      });
      const row = commandLine(container);

      // Cancelled: the focus, lost while Install waited, comes back to it.
      row.install();
      row.loseFocus();
      installing[0]!.resolve({ outcome: 'cancelled' });
      await vi.waitFor(() => expect(row.focused()).toBe('Install'));

      // Refused at home: back to the home folder's button, which is still there.
      row.atHome();
      row.loseFocus();
      atHome.reject(new Error('/h/.local/bin/redlines is a file of its own, so Redlines left it.'));
      await vi.waitFor(() => expect(row.focused()).toBe('Install in Your Home Folder'));

      // Failed, and refused: back to Install.
      row.install();
      row.loseFocus();
      installing[1]!.resolve({
        outcome: 'failed',
        why: 'Couldn’t make /usr/local/bin: Not a directory',
      });
      await vi.waitFor(() => expect(row.focused()).toBe('Install'));
      row.install();
      row.loseFocus();
      refusing.reject(new Error('The redlines program isn’t here.'));
      await vi.waitFor(() => expect(row.focused()).toBe('Install'));
      expect(row.shown()).toEqual(['Install']);
    });

    it('leaves the focus where the person put it while a button waited', async () => {
      const installing = later<CommandLineInstall>();
      const { container } = draw('general', { installCommandLine: () => installing.promise });
      const row = commandLine(container);
      row.install();
      const name = container.querySelector<HTMLInputElement>('[aria-label="Name"]')!;
      name.focus();
      installing.resolve({ outcome: 'cancelled' });
      await vi.waitFor(() => expect(row.shown()).toContain('Install in Your Home Folder'));
      expect(document.activeElement).toBe(name);
    });
  });

  describe('the Images row', () => {
    /** The row's parts: the folder's name, and the line that says where images go. */
    const imagesRow = (container: HTMLElement) => {
      const row = container.querySelector<HTMLElement>('[data-row="Images"]');
      const status = row?.querySelector<HTMLElement>('[role="status"]');
      const name = row?.querySelector<HTMLInputElement>('input[type="text"]');
      if (!row || !status || !name) throw new Error('no Images row');
      return {
        name,
        said: () => status.textContent,
        failed: () => status.classList.contains('rl-pref-failure'),
        type: (field: HTMLInputElement, text: string) => {
          field.value = text;
          field.dispatchEvent(new Event('input'));
        },
      };
    };
    const WHERE = (name: string) =>
      `Every image goes in “${name}” in the project’s folder, the one the sidebar shows; a document that is in no project keeps one beside it. An image dragged in is copied, never moved, and nothing is ever replaced.`;

    it('is one folder’s name, images, for the whole project, and has no choice of place', () => {
      const container = draw('editor').container;
      const row = imagesRow(container);
      expect(container.querySelector('[data-row="Images"] select')).toBeNull();
      expect(row.name.value).toBe('images');
      expect(row.said()).toBe(WHERE('images'));
      expect(row.failed()).toBe(false);
    });

    it('starts at the stored name', () => {
      const { container } = setup();
      const settings = { ...DEFAULT_SETTINGS, imageFolderName: 'pictures' };
      renderPane('editor', container, { ...setup().deps, settings: () => settings });
      const row = imagesRow(container);
      expect(row.name.value).toBe('pictures');
      expect(row.said()).toBe(WHERE('pictures'));
    });

    it('saves the folder’s name as it is typed, without the spaces around it', () => {
      const { container, update, now } = draw('editor');
      const row = imagesRow(container);
      row.type(row.name, ' Bilder 2026 ');
      expect(update).toHaveBeenLastCalledWith({ imageFolderName: 'Bilder 2026' });
      expect(now().imageFolderName).toBe('Bilder 2026');
      expect(row.said()).toBe(WHERE('Bilder 2026'));
      expect(row.failed()).toBe(false);
    });

    it('saves no name that a folder in the project can’t have, and says why', () => {
      const { container, update, now } = draw('editor');
      const row = imagesRow(container);
      for (const typed of ['.images', 'a/b', '../images', 'a\\b']) {
        update.mockClear();
        row.type(row.name, typed);
        expect(update, JSON.stringify(typed)).not.toHaveBeenCalled();
        expect(row.said()).toBe('A folder’s name has no slash and doesn’t start with a dot.');
        expect(row.failed()).toBe(true);
      }
      // What is wrong is what is said: a name that is missing or too long has no slash to blame.
      for (const [typed, said] of [
        ['', 'A folder needs a name.'],
        ['  ', 'A folder needs a name.'],
        ['x'.repeat(101), 'A folder’s name can’t be longer than 100 characters.'],
      ] as const) {
        update.mockClear();
        row.type(row.name, typed);
        expect(update, JSON.stringify(typed)).not.toHaveBeenCalled();
        expect(row.said()).toBe(said);
        expect(row.failed()).toBe(true);
      }
      expect(now().imageFolderName).toBe('images');
    });

    it('goes back to the saved name when the field is left with one that isn’t a name', () => {
      const { container } = draw('editor');
      const row = imagesRow(container);
      row.type(row.name, 'a/b');
      // While it is being typed it is left as it is.
      expect(row.name.value).toBe('a/b');
      row.name.dispatchEvent(new Event('blur'));
      expect(row.name.value).toBe('images');
      expect(row.said()).toBe(WHERE('images'));
      expect(row.failed()).toBe(false);
      // A name that was fine is shown as it was saved, trimmed.
      row.type(row.name, ' pics ');
      row.name.dispatchEvent(new Event('blur'));
      expect(row.name.value).toBe('pics');
    });

    it('is a group named for the row, whose field has a name of its own', () => {
      const { container } = draw('editor');
      const row = container.querySelector<HTMLElement>('[data-row="Images"]');
      const group = row?.querySelector<HTMLElement>('[role="group"]');
      const label = row?.querySelector<HTMLElement>('.rl-pref-label');
      expect(group?.getAttribute('aria-labelledby')).toBe(label?.id);
      expect(group?.querySelector('input')?.getAttribute('aria-label')).toBe('Folder name');
    });
  });

  describe('the Default folder for new documents row', () => {
    /** The row's parts: the folder's name, the line under it, and its two buttons. */
    const folderRow = (container: HTMLElement) => {
      const row = container.querySelector<HTMLElement>(
        '[data-row="Default folder for new documents"]',
      );
      const path = row?.querySelector<HTMLElement>('.rl-pref-path');
      const status = row?.querySelector<HTMLElement>('[role="status"]');
      const choose = [...(row?.querySelectorAll('button') ?? [])].find(
        (button) => button.textContent === 'Choose…',
      );
      if (!row || !path || !status || !choose) throw new Error('no Default folder row');
      return {
        choose,
        shown: () => path.textContent,
        hint: () => path.title,
        said: () => status.textContent,
        failed: () => status.classList.contains('rl-pref-failure'),
        /** The Clear button, which is there only while a folder is set. */
        clear: () =>
          [...row.querySelectorAll('button')].find((button) => button.textContent === 'Clear'),
        /** Presses Choose… as from the keyboard: it has the focus. */
        press: () => {
          choose.focus();
          choose.click();
        },
      };
    };

    it('says that no folder is set, and offers to choose one', () => {
      const row = folderRow(draw('general').container);
      expect(row.shown()).toBe('Not set');
      expect(row.hint()).toBe('');
      expect(row.clear()).toBeUndefined();
      expect(row.said()).toBe('Save opens where macOS last saved.');
      expect(row.failed()).toBe(false);
    });

    it('is a group named for the row, whose buttons then have a name to be read under', () => {
      const { container } = draw('general');
      const row = container.querySelector<HTMLElement>(
        '[data-row="Default folder for new documents"]',
      );
      const group = row?.querySelector<HTMLElement>('[role="group"]');
      const label = row?.querySelector<HTMLElement>('.rl-pref-label');
      expect(group?.querySelector('button')?.textContent).toBe('Choose…');
      expect(label?.textContent).toBe('Default folder for new documents');
      expect(group?.getAttribute('aria-labelledby')).toBe(label?.id);
    });

    it('shows the folder by its name, with its whole path as the hint, and offers to clear it', () => {
      const { container } = setup();
      const settings = { ...DEFAULT_SETTINGS, newDocumentFolder: '/Users/ada/Notes' };
      renderPane('general', container, {
        ...setup().deps,
        settings: () => settings,
      });
      const row = folderRow(container);
      expect(row.shown()).toBe('Notes');
      expect(row.hint()).toBe('/Users/ada/Notes');
      expect(row.clear()).toBeDefined();
      expect(row.said()).toBe('Save opens in this folder.');
    });

    it('shows a folder of a Windows path by its last name too', () => {
      for (const folder of [
        'C:\\Users\\ada\\Notes',
        'C:\\Users\\ada\\Notes\\',
        '/Users/ada/Notes/',
      ]) {
        const { container } = setup();
        const settings = { ...DEFAULT_SETTINGS, newDocumentFolder: folder };
        renderPane('general', container, { ...setup().deps, settings: () => settings });
        expect(folderRow(container).shown(), folder).toBe('Notes');
        expect(folderRow(container).hint(), folder).toBe(folder);
      }
    });

    it('shows the disk’s root by its whole path, which has no name', () => {
      const { container } = setup();
      const settings = { ...DEFAULT_SETTINGS, newDocumentFolder: '/' };
      renderPane('general', container, { ...setup().deps, settings: () => settings });
      expect(folderRow(container).shown()).toBe('/');
    });

    it('keeps the folder the panel picks, which the next panel starts in', async () => {
      const chooseFolder = vi.fn<PaneDeps['chooseFolder']>(() =>
        Promise.resolve('/Users/ada/Notes'),
      );
      const { container, update, now } = draw('general', { chooseFolder });
      const row = folderRow(container);
      row.press();
      // The first time, there is nowhere to start from.
      expect(chooseFolder).toHaveBeenLastCalledWith(null);
      await vi.waitFor(() => expect(row.shown()).toBe('Notes'));
      expect(update).toHaveBeenCalledWith({ newDocumentFolder: '/Users/ada/Notes' });
      expect(now().newDocumentFolder).toBe('/Users/ada/Notes');
      expect(row.hint()).toBe('/Users/ada/Notes');
      expect(row.clear()).toBeDefined();
      // The line under the row follows, which a screen reader reads as it changes.
      expect(row.said()).toBe('Save opens in this folder.');
      expect(row.failed()).toBe(false);
      row.press();
      expect(chooseFolder).toHaveBeenLastCalledWith('/Users/ada/Notes');
    });

    it('is marked as waiting while the panel is open, so that no redraw of the pane takes the row away', async () => {
      const answer = later<string | null>();
      const { container } = draw('general', { chooseFolder: () => answer.promise });
      const row = folderRow(container);
      const waiting = () => container.querySelector('[data-waiting]');
      expect(waiting()).toBeNull();
      row.press();
      expect(waiting()).not.toBeNull();
      answer.resolve('/Users/ada/Notes');
      await vi.waitFor(() => expect(waiting()).toBeNull());
      const refused = later<string | null>();
      const again = draw('general', { chooseFolder: () => refused.promise });
      folderRow(again.container).press();
      expect(again.container.querySelector('[data-waiting]')).not.toBeNull();
      refused.reject(new Error('No panel.'));
      await vi.waitFor(() => expect(again.container.querySelector('[data-waiting]')).toBeNull());
    });

    it('changes nothing when the panel is cancelled', async () => {
      const answer = later<string | null>();
      const { container, update } = draw('general', { chooseFolder: () => answer.promise });
      const row = folderRow(container);
      row.press();
      answer.resolve(null);
      await answer.promise;
      await vi.waitFor(() => expect(row.choose.disabled).toBe(false));
      expect(update).not.toHaveBeenCalled();
      expect(row.shown()).toBe('Not set');
    });

    it('clears the folder, which leaves Save where macOS has it, and puts the focus on Choose…', () => {
      let settings: Settings = { ...DEFAULT_SETTINGS, newDocumentFolder: '/Users/ada/Notes' };
      const update = vi.fn((change: Partial<Settings>) => {
        settings = { ...settings, ...change };
      });
      const { container } = setup();
      renderPane('general', container, {
        ...setup().deps,
        settings: () => settings,
        update,
      });
      const row = folderRow(container);
      expect(settings.newDocumentFolder).toBe('/Users/ada/Notes');
      const clear = row.clear();
      clear?.focus();
      clear?.click();
      expect(update).toHaveBeenCalledWith({ newDocumentFolder: null });
      expect(settings.newDocumentFolder).toBeNull();
      expect(row.shown()).toBe('Not set');
      expect(row.hint()).toBe('');
      expect(row.said()).toBe('Save opens where macOS last saved.');
      expect(row.clear()).toBeUndefined();
      // The button that was pressed is gone: the keyboard goes on from Choose….
      expect(document.activeElement).toBe(row.choose);
    });

    it('waits for the panel with the button off, and gives it the focus back', async () => {
      const answer = later<string | null>();
      const { container } = draw('general', { chooseFolder: () => answer.promise });
      const row = folderRow(container);
      row.press();
      // The panel is the app's, over this window: a second press would open another.
      expect(row.choose.disabled).toBe(true);
      loseFocus();
      answer.resolve('/Users/ada/Drafts');
      await vi.waitFor(() => expect(row.choose.disabled).toBe(false));
      expect(document.activeElement).toBe(row.choose);
    });

    it('says why when the app can’t ask for a folder, and leaves the setting as it was', async () => {
      const chooseFolder = vi.fn(() => Promise.reject(new Error('Folders are chosen in the app.')));
      const { container, update } = draw('general', { chooseFolder });
      const row = folderRow(container);
      row.press();
      await vi.waitFor(() => expect(row.said()).toBe('Folders are chosen in the app.'));
      expect(row.failed()).toBe(true);
      expect(row.choose.disabled).toBe(false);
      expect(update).not.toHaveBeenCalled();
      expect(row.shown()).toBe('Not set');
    });

    it('goes back to its own line once a folder is chosen after a failure', async () => {
      const chooseFolder = vi
        .fn<PaneDeps['chooseFolder']>()
        .mockRejectedValueOnce(new Error('No panel.'))
        .mockResolvedValueOnce('/Users/ada/Notes');
      const row = folderRow(draw('general', { chooseFolder }).container);
      row.press();
      await vi.waitFor(() => expect(row.said()).toBe('No panel.'));
      row.press();
      await vi.waitFor(() => expect(row.shown()).toBe('Notes'));
      expect(row.said()).toBe('Save opens in this folder.');
      expect(row.failed()).toBe(false);
    });
  });

  describe('the Default app for Markdown row', () => {
    /** The row's button, and the line under it, which says which app opens Markdown files. */
    const defaultApp = (container: HTMLElement) => {
      const row = container.querySelector<HTMLElement>('[data-row="Default app for Markdown"]');
      const status = row?.querySelector<HTMLElement>('[role="status"]');
      const button = row?.querySelector('button');
      if (!status || !button) throw new Error('no Default app for Markdown row');
      return {
        button,
        said: () => status.textContent,
        /** Whether the line says that something didn't happen. */
        failed: () => status.classList.contains('rl-pref-failure'),
        /** Presses the button as from the keyboard: it has the focus. */
        press: () => {
          button.focus();
          button.click();
        },
      };
    };

    /** What the app refuses a copy on its disk image or translocated with (default_app.rs). */
    const moveFirst =
      'Redlines wasn’t made the default app: this copy of Redlines won’t stay where it is. Move ' +
      'Redlines to your Applications folder, and open it from there.';

    it('says which app opens Markdown files, and offers to make it Redlines', async () => {
      const row = defaultApp(draw('general').container);
      expect(row.button.textContent).toBe('Make Redlines the Default');
      await vi.waitFor(() => expect(row.said()).toBe('Markdown files open in TextEdit.'));
      expect(row.failed()).toBe(false);
      expect(row.button.disabled).toBe(false);
    });

    it('has nothing to do once Redlines opens them', async () => {
      const row = defaultApp(
        draw('general', { defaultApp: () => Promise.resolve({ status: 'redlines' }) }).container,
      );
      await vi.waitFor(() => expect(row.said()).toBe('Markdown files open in Redlines.'));
      expect(row.failed()).toBe(false);
      expect(row.button.disabled).toBe(true);
    });

    it('says so when no app opens them, and nothing where nobody can tell', async () => {
      const none = defaultApp(
        draw('general', { defaultApp: () => Promise.resolve({ status: 'other', app: null }) })
          .container,
      );
      await vi.waitFor(() => expect(none.said()).toBe('No app opens Markdown files yet.'));
      expect(none.button.disabled).toBe(false);

      // An older macOS, Windows or Linux: the button stays, and says why when it is pressed.
      const unknown = later<DefaultApp>();
      const unknownRow = defaultApp(
        draw('general', { defaultApp: () => unknown.promise }).container,
      );
      unknown.resolve({ status: 'unknown' });
      await unknown.promise;
      expect(unknownRow.said()).toBe('');
      expect(unknownRow.button.disabled).toBe(false);

      // Nor does a question the app can't answer, as in a plain browser.
      const failing = later<DefaultApp>();
      const failingRow = defaultApp(
        draw('general', { defaultApp: () => failing.promise }).container,
      );
      failing.reject(new Error('The default app is set from the app.'));
      await failing.promise.catch(() => {});
      expect(failingRow.said()).toBe('');
      expect(failingRow.failed()).toBe(false);
      expect(failingRow.button.disabled).toBe(false);
    });

    it('makes Redlines the default, and says so', async () => {
      const answer = later<DefaultAppChange>();
      const make = vi.fn(() => answer.promise);
      const row = defaultApp(draw('general', { makeDefaultApp: make }).container);
      await vi.waitFor(() => expect(row.said()).toBe('Markdown files open in TextEdit.'));
      row.press();
      expect(make).toHaveBeenCalledOnce();
      // While macOS answers, the button can't be pressed again.
      expect(row.button.disabled).toBe(true);
      expect(row.said()).toBe('');
      answer.resolve({ outcome: 'made' });
      await vi.waitFor(() => expect(row.said()).toBe('Markdown files now open in Redlines.'));
      expect(row.failed()).toBe(false);
      expect(row.button.disabled).toBe(true);
    });

    it('says which app macOS kept', async () => {
      const kept = defaultApp(
        draw('general', {
          makeDefaultApp: () => Promise.resolve({ outcome: 'kept', app: 'TextEdit' }),
        }).container,
      );
      kept.press();
      await vi.waitFor(() => expect(kept.said()).toBe('Markdown files still open in TextEdit.'));
      expect(kept.failed()).toBe(true);
      expect(kept.button.disabled).toBe(false);

      const none = defaultApp(
        draw('general', {
          makeDefaultApp: () => Promise.resolve({ outcome: 'kept', app: null }),
        }).container,
      );
      none.press();
      await vi.waitFor(() =>
        expect(none.said()).toBe('Markdown files still don’t open in Redlines.'),
      );
      expect(none.failed()).toBe(true);
    });

    it('says why it was refused, as the app says it', async () => {
      const row = defaultApp(
        draw('general', { makeDefaultApp: () => Promise.reject(new Error(moveFirst)) }).container,
      );
      row.press();
      await vi.waitFor(() => expect(row.said()).toBe(moveFirst));
      expect(row.failed()).toBe(true);
      expect(row.button.disabled).toBe(false);
    });

    it('keeps what it said when the first answer comes after the button’s', async () => {
      const first = later<DefaultApp>();
      const row = defaultApp(draw('general', { defaultApp: () => first.promise }).container);
      row.press();
      await vi.waitFor(() => expect(row.said()).toBe('Markdown files now open in Redlines.'));
      first.resolve({ status: 'other', app: 'TextEdit' });
      await first.promise;
      expect(row.said()).toBe('Markdown files now open in Redlines.');
      expect(row.button.disabled).toBe(true);
    });

    /** The line about `.qmd` files, once it is there (#1559). */
    const qmdLine = (container: HTMLElement) =>
      container.querySelector<HTMLElement>(
        '[data-row="Default app for Markdown"] [data-note="qmd"]',
      );

    const example = (also: string[]): DefaultApp => ({
      status: 'other',
      app: 'TextEdit',
      qmd: { status: 'other', app: 'Example Editor', also },
    });

    it('says which app opens .qmd files, and which other files share their type', async () => {
      const { container } = draw('general', {
        defaultApp: () => Promise.resolve(example(['mdx', 'rmd'])),
      });
      await vi.waitFor(() => expect(qmdLine(container)).not.toBeNull());
      expect(qmdLine(container)?.textContent).toBe(
        '.qmd files open in Example Editor. Their file type is shared with .mdx and .rmd files, which would open in Redlines too, though it opens only .rmd of them.',
      );
      expect(qmdLine(container)?.getAttribute('role')).toBe('status');
      // The Markdown line is what it was, above it, and the button is there for both.
      const row = defaultApp(container);
      expect(row.said()).toBe('Markdown files open in TextEdit.');
      expect(row.button.disabled).toBe(false);
    });

    it('names the files that share the type as a list: one, two, or many', async () => {
      const said = async (also: string[]) => {
        const { container } = draw('general', {
          defaultApp: () => Promise.resolve(example(also)),
        });
        await vi.waitFor(() => expect(qmdLine(container)).not.toBeNull());
        return qmdLine(container)?.textContent;
      };
      expect(await said(['rmd'])).toBe(
        '.qmd files open in Example Editor. Their file type is shared with .rmd files, which would open in Redlines too.',
      );
      expect(
        await said([
          'apib',
          'mdown',
          'mdtext',
          'mdtxt',
          'mdwn',
          'mdx',
          'mkd',
          'mmd',
          'rmarkdown',
          'rmd',
        ]),
      ).toBe(
        '.qmd files open in Example Editor. Their file type is shared with .apib, .mdown, .mdtext, .mdtxt, .mdwn, .mdx, .mkd, .mmd, .rmarkdown and .rmd files, which would open in Redlines too, though it opens only .rmd of them.',
      );
    });

    it('says what Redlines opens of the files that share the type, which is part, all or none of them', async () => {
      const said = async (also: string[]) => {
        const { container } = draw('general', {
          defaultApp: () => Promise.resolve(example(also)),
        });
        await vi.waitFor(() => expect(qmdLine(container)).not.toBeNull());
        return qmdLine(container)?.textContent;
      };
      // None of them: macOS would hand Redlines files that it doesn't open.
      expect(await said(['mdx'])).toBe(
        '.qmd files open in Example Editor. Their file type is shared with .mdx files, which would open in Redlines too, though it doesn’t open them.',
      );
      expect(await said(['mdx', 'mkd'])).toBe(
        '.qmd files open in Example Editor. Their file type is shared with .mdx and .mkd files, which would open in Redlines too, though it doesn’t open them.',
      );
      // All of them, as `.rmd` and `.md` are: nothing more to say.
      expect(await said(['markdown', 'rmd'])).toBe(
        '.qmd files open in Example Editor. Their file type is shared with .markdown and .rmd files, which would open in Redlines too.',
      );
    });

    it('says only which app opens .qmd files where nothing shares their type', async () => {
      const named = draw('general', { defaultApp: () => Promise.resolve(example([])) });
      await vi.waitFor(() => expect(qmdLine(named.container)).not.toBeNull());
      expect(qmdLine(named.container)?.textContent).toBe('.qmd files open in Example Editor.');
      const none = draw('general', {
        defaultApp: () =>
          Promise.resolve({
            status: 'other',
            app: 'TextEdit',
            qmd: { status: 'other', app: null, also: [] },
          }),
      });
      await vi.waitFor(() => expect(qmdLine(none.container)).not.toBeNull());
      expect(qmdLine(none.container)?.textContent).toBe('No app opens .qmd files yet.');
    });

    it('keeps the button while another app opens .qmd files, though Redlines opens Markdown', async () => {
      const only = defaultApp(
        draw('general', {
          defaultApp: () =>
            Promise.resolve({
              status: 'redlines',
              qmd: { status: 'other', app: 'Example Editor', also: [] },
            }),
        }).container,
      );
      await vi.waitFor(() => expect(only.said()).toBe('Markdown files open in Redlines.'));
      expect(only.button.disabled).toBe(false);

      // The other way round: Markdown is another app's, and `.qmd` files are Redlines'.
      const { container } = draw('general', {
        defaultApp: () =>
          Promise.resolve({ status: 'other', app: 'TextEdit', qmd: { status: 'redlines' } }),
      });
      const markdown = defaultApp(container);
      await vi.waitFor(() => expect(qmdLine(container)).not.toBeNull());
      expect(qmdLine(container)?.textContent).toBe('.qmd files open in Redlines.');
      expect(markdown.button.disabled).toBe(false);

      // Redlines opens both: nothing is left for the button.
      const both = draw('general', {
        defaultApp: () => Promise.resolve({ status: 'redlines', qmd: { status: 'redlines' } }),
      });
      const bothRow = defaultApp(both.container);
      await vi.waitFor(() => expect(qmdLine(both.container)).not.toBeNull());
      expect(bothRow.button.disabled).toBe(true);
    });

    it('has no .qmd line where the app says nothing of them', async () => {
      const { container } = draw('general');
      const row = defaultApp(container);
      await vi.waitFor(() => expect(row.said()).toBe('Markdown files open in TextEdit.'));
      expect(qmdLine(container)).toBeNull();
    });

    it('makes Redlines the default for both, and says so of each', async () => {
      const answer = later<DefaultAppChange>();
      const { container } = draw('general', {
        defaultApp: () => Promise.resolve(example(['rmd'])),
        makeDefaultApp: () => answer.promise,
      });
      const row = defaultApp(container);
      await vi.waitFor(() => expect(qmdLine(container)).not.toBeNull());
      row.press();
      // While macOS answers, neither line says anything, and the button can't be pressed again.
      expect(row.said()).toBe('');
      expect(qmdLine(container)).toBeNull();
      expect(row.button.disabled).toBe(true);
      answer.resolve({ outcome: 'made', qmd: { outcome: 'made' } });
      await vi.waitFor(() => expect(row.said()).toBe('Markdown files now open in Redlines.'));
      expect(qmdLine(container)?.textContent).toBe('.qmd files now open in Redlines.');
      expect(row.failed()).toBe(false);
      expect(qmdLine(container)?.classList.contains('rl-pref-failure')).toBe(false);
      expect(row.button.disabled).toBe(true);
    });

    it('says which app macOS kept for .qmd files, beside what it made of Markdown', async () => {
      const { container } = draw('general', {
        defaultApp: () => Promise.resolve(example([])),
        makeDefaultApp: () =>
          Promise.resolve({
            outcome: 'made',
            qmd: { outcome: 'kept', app: 'Example Editor' },
          }),
      });
      const row = defaultApp(container);
      await vi.waitFor(() => expect(qmdLine(container)).not.toBeNull());
      row.press();
      await vi.waitFor(() => expect(row.said()).toBe('Markdown files now open in Redlines.'));
      expect(qmdLine(container)?.textContent).toBe('.qmd files still open in Example Editor.');
      expect(qmdLine(container)?.classList.contains('rl-pref-failure')).toBe(true);
      expect(row.failed()).toBe(false);
      // Something is left for the button to do.
      expect(row.button.disabled).toBe(false);

      const none = draw('general', {
        defaultApp: () => Promise.resolve(example([])),
        makeDefaultApp: () =>
          Promise.resolve({
            outcome: 'kept',
            app: 'TextEdit',
            qmd: { outcome: 'kept', app: null },
          }),
      });
      const noneRow = defaultApp(none.container);
      await vi.waitFor(() => expect(qmdLine(none.container)).not.toBeNull());
      noneRow.press();
      await vi.waitFor(() =>
        expect(qmdLine(none.container)?.textContent).toBe(
          '.qmd files still don’t open in Redlines.',
        ),
      );
      expect(noneRow.said()).toBe('Markdown files still open in TextEdit.');
      expect(noneRow.failed()).toBe(true);
    });

    it('says that .qmd files still do not open in Redlines when macOS refused them, beside Markdown made', async () => {
      const { container } = draw('general', {
        defaultApp: () => Promise.resolve(example([])),
        makeDefaultApp: () =>
          Promise.resolve({ outcome: 'made', qmd: { outcome: 'kept', app: null } }),
      });
      const row = defaultApp(container);
      await vi.waitFor(() => expect(qmdLine(container)).not.toBeNull());
      row.press();
      await vi.waitFor(() => expect(row.said()).toBe('Markdown files now open in Redlines.'));
      expect(qmdLine(container)?.textContent).toBe('.qmd files still don’t open in Redlines.');
      expect(qmdLine(container)?.classList.contains('rl-pref-failure')).toBe(true);
      expect(row.button.disabled).toBe(false);
    });

    it('gives the button back when .qmd files were left to ask for', async () => {
      // macOS reported an error for Markdown files and asked no more, but Redlines opens them all
      // the same: `.qmd` files are another app's still, and the button has them left to do.
      const { container } = draw('general', {
        defaultApp: () => Promise.resolve(example(['rmd'])),
        makeDefaultApp: () => Promise.resolve({ outcome: 'made' }),
      });
      const row = defaultApp(container);
      await vi.waitFor(() => expect(qmdLine(container)).not.toBeNull());
      const before = qmdLine(container)?.textContent;
      row.press();
      await vi.waitFor(() => expect(row.said()).toBe('Markdown files now open in Redlines.'));
      expect(qmdLine(container)?.textContent).toBe(before);
      expect(row.button.disabled).toBe(false);
    });

    it('leaves the .qmd line as it was when the app did not ask for them', async () => {
      const { container } = draw('general', {
        defaultApp: () => Promise.resolve(example(['rmd'])),
        makeDefaultApp: () => Promise.resolve({ outcome: 'kept', app: 'TextEdit' }),
      });
      const row = defaultApp(container);
      await vi.waitFor(() => expect(qmdLine(container)).not.toBeNull());
      const before = qmdLine(container)?.textContent;
      row.press();
      await vi.waitFor(() => expect(row.said()).toBe('Markdown files still open in TextEdit.'));
      expect(qmdLine(container)?.textContent).toBe(before);
      expect(qmdLine(container)?.classList.contains('rl-pref-failure')).toBe(false);
    });

    it('gives the .qmd line back when the app refuses', async () => {
      const { container } = draw('general', {
        defaultApp: () => Promise.resolve(example([])),
        makeDefaultApp: () => Promise.reject(new Error(moveFirst)),
      });
      const row = defaultApp(container);
      await vi.waitFor(() => expect(qmdLine(container)).not.toBeNull());
      row.press();
      await vi.waitFor(() => expect(row.said()).toBe(moveFirst));
      expect(row.failed()).toBe(true);
      expect(qmdLine(container)?.textContent).toBe('.qmd files open in Example Editor.');
    });

    it('keeps what the button said when the first answer about .qmd files comes after it', async () => {
      const first = later<DefaultApp>();
      const { container } = draw('general', {
        defaultApp: () => first.promise,
        makeDefaultApp: () => Promise.resolve({ outcome: 'made', qmd: { outcome: 'made' } }),
      });
      const row = defaultApp(container);
      row.press();
      await vi.waitFor(() =>
        expect(qmdLine(container)?.textContent).toBe('.qmd files now open in Redlines.'),
      );
      first.resolve(example(['rmd']));
      await first.promise;
      expect(qmdLine(container)?.textContent).toBe('.qmd files now open in Redlines.');
      expect(row.said()).toBe('Markdown files now open in Redlines.');
    });

    it('gives the focus back to the button once a refusal ends the wait, unless it was moved', async () => {
      const refusing = later<DefaultAppChange>();
      const kept = later<DefaultAppChange>();
      const waits = [refusing, kept];
      const { container } = draw('general', { makeDefaultApp: () => waits.shift()!.promise });
      const row = defaultApp(container);

      row.press();
      loseFocus();
      refusing.reject(new Error(moveFirst));
      await vi.waitFor(() => expect(document.activeElement).toBe(row.button));

      // Moved meanwhile, it stays where the person put it.
      row.press();
      const name = container.querySelector<HTMLInputElement>('[aria-label="Name"]')!;
      name.focus();
      kept.resolve({ outcome: 'kept', app: 'TextEdit' });
      await vi.waitFor(() => expect(row.said()).toBe('Markdown files still open in TextEdit.'));
      expect(document.activeElement).toBe(name);
    });
  });

  it('shows a quiet empty state for Agents until the agents fill it', () => {
    const empty = draw('agents');
    expect(empty.container.textContent).toBe('No agents found.');
    const tidy = vi.fn();
    const filled = draw('agents', {
      agentsPane: (container) => {
        container.append('Claude: Signed in');
        return tidy;
      },
    });
    expect(filled.container.textContent).toBe('Claude: Signed in');
  });

  it('says agents aren’t available on Windows, and never fills the pane there', () => {
    const agentsPane = vi.fn();
    const { container } = draw('agents', {
      agentsPane,
      agentsUnavailable: 'Agents aren’t available on Windows yet.',
    });
    expect(container.textContent).toBe('Agents aren’t available on Windows yet.');
    expect(agentsPane).not.toHaveBeenCalled();
  });

  it('adds the settings that plugins contribute to their pane, and nothing else', () => {
    const values = new Map<string, boolean | number | string>();
    const { container } = draw('editor', {
      contributions: [
        { pane: 'editor', id: 'wrap', title: 'Wrap code', default: true },
        { pane: 'editor', id: 'width', title: 'Column width', default: 72 },
        { pane: 'general', id: 'other', title: 'Elsewhere', default: 'x' },
      ],
      pluginValue: (id) => values.get(id),
      setPluginValue: (id, value) => void values.set(id, value),
    });
    expect(rowLabels(container).slice(-2)).toEqual(['Wrap code', 'Column width']);
    expect(rowLabels(container)).not.toContain('Elsewhere');
    const wrap = control<HTMLInputElement>(container, 'Wrap code', 'input');
    expect(wrap.checked).toBe(true);
    wrap.checked = false;
    wrap.dispatchEvent(new Event('change'));
    const width = control<HTMLInputElement>(container, 'Column width', 'input');
    expect(width.value).toBe('72');
    width.value = '80';
    width.dispatchEvent(new Event('input'));
    expect([...values]).toEqual([
      ['wrap', false],
      ['width', 80],
    ]);
  });
});
