// @vitest-environment happy-dom
import { ALL_AGENTS as PLUGIN_ALL_AGENTS } from '@redlines/agents';
import { createEditor, meetPeople, menuViewOf } from '@redlines/editor';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ALL_AGENTS,
  currentAppearance,
  DEFAULT_SETTINGS,
  authorFrom,
  imageFolderNameOf,
  imageFolderNameProblem,
  keepWindowOwn,
  loadSettings,
  meetPeopleInSettings,
  reopenLastDocument,
  saveSettings,
  shownTheme,
  sidebarAtFirstFile,
  updateSettings,
  SETTINGS_KEY,
  watchAppearance,
  watchSettings,
  type Settings,
} from './settings.ts';

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  vi.unstubAllGlobals();
});

/** A stand-in for `matchMedia('(prefers-color-scheme: dark)')` whose answer the test changes. */
function mockColorScheme(dark: boolean) {
  const listeners = new Set<(event: { matches: boolean }) => void>();
  const query = {
    matches: dark,
    addEventListener: (_: string, fn: (event: { matches: boolean }) => void) => listeners.add(fn),
    removeEventListener: (_: string, fn: (event: { matches: boolean }) => void) =>
      listeners.delete(fn),
  };
  const matchMedia = vi.fn((media: string) => {
    expect(media).toBe('(prefers-color-scheme: dark)');
    return query;
  });
  vi.stubGlobal('matchMedia', matchMedia);
  return {
    listeners,
    set(next: boolean) {
      query.matches = next;
      for (const fn of listeners) fn({ matches: next });
    },
  };
}

describe('settings', () => {
  it('keeps the sidebar width in range, and the default for what is not a width (#680)', () => {
    const load = (width: unknown) => {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({ sidebarWidth: width }));
      return loadSettings().sidebarWidth;
    };
    expect(load(333)).toBe(333);
    expect(load(20)).toBe(180);
    expect(load(5000)).toBe(480);
    expect(load('wide')).toBe(240);
  });

  it('settings default and persist', () => {
    expect(DEFAULT_SETTINGS).toEqual({
      theme: 'default',
      appearance: 'system',
      sidebarOpen: false,
      sidebarWidth: 240,
      showResolved: false,
      markupView: 'redlines',
      rotateIcon: true,
      checkForUpdates: true,
      identity: null,
      authorColor: 1,
      onLaunch: 'new',
      lastDocument: null,
      recent: [],
      textSize: 1,
      zoom: 1,
      spellCheck: true,
      smartPunctuation: true,
      closePairs: true,
      emojiSuggestions: true,
      showLineBreakMarks: false,
      showWordCount: true,
      showPlainOnlyFiles: true,
      showSidebarOnOpen: false,
      toolbarAtBottom: false,
      agentAccess: 'ask',
      consent: {},
      agentHandles: {},
      defaultAgent: null,
      agentModels: {},
      webAccess: false,
      keepAgentsUpdated: false,
      people: [],
      newDocumentFolder: null,
      imageFolderName: 'images',
      shortcuts: {},
    });
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);

    const changed = {
      theme: 'book',
      appearance: 'dark',
      sidebarOpen: true,
      sidebarWidth: 320,
      showResolved: true,
      markupView: 'simple',
      rotateIcon: false,
      checkForUpdates: false,
      identity: { name: 'Ada Lovelace', handle: 'ada' },
      authorColor: 4,
      onLaunch: 'reopen',
      lastDocument: '/notes/plan.md',
      recent: ['/notes/plan.md', '/notes/old.md'],
      textSize: 1.25,
      zoom: 1.5,
      spellCheck: false,
      smartPunctuation: false,
      closePairs: false,
      emojiSuggestions: false,
      showLineBreakMarks: true,
      showWordCount: false,
      showPlainOnlyFiles: false,
      showSidebarOnOpen: true,
      toolbarAtBottom: true,
      agentAccess: 'document',
      consent: { '*|/notes': 'folder', 'moby|/notes': 'folder' },
      agentHandles: { claude: 'ada' },
      defaultAgent: 'codex',
      agentModels: { claude: 'opus' },
      webAccess: true,
      keepAgentsUpdated: true,
      people: [
        { handle: 'bo', color: 2 },
        { handle: 'claude-bo', color: 3 },
      ],
      newDocumentFolder: '/Users/ada/Notes',
      imageFolderName: 'pictures',
      shortcuts: { 'File/Save': 'Alt-Mod-s', 'command:format.bold': '' },
    } as const;
    saveSettings(changed);
    // With the theme for each appearance, as earlier builds read it.
    // And the scope an earlier build reads of what agents may read (#1594).
    expect(JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '')).toEqual({
      ...changed,
      lightTheme: 'book',
      darkTheme: 'book',
      agentScope: 'document',
    });
    expect(SETTINGS_KEY).toBe('redlines.settings');
    expect(loadSettings()).toEqual(changed);
  });

  it('opens a document with redlines in Redlines’ simple look when the saved look is Simple', () => {
    // Stored by a build that listed Simple in the View menu: the value stays what it was.
    localStorage.setItem(SETTINGS_KEY, '{"markupView":"simple"}');
    const parent = document.createElement('div');
    document.body.append(parent);
    const editor = createEditor(parent, {
      doc: 'We ship in <!--ins b2b2-->April<!--/b2b2-->.\n\n<!-- redlines\nversion: 1\nmarks:\n  b2b2: {by: ada, at: 2026-10-31T09:30Z}\n-->\n',
      author: { handle: 'ada', name: 'Ada Lovelace' },
      markupView: loadSettings().markupView,
    });
    // The simple look is the Redlines view as the View menu lists it.
    expect(editor.getUiState()).toMatchObject({ view: 'simple', markupView: 'simple' });
    expect(menuViewOf(editor.getUiState().view)).toBe('redlines');
    editor.destroy();
    parent.remove();
  });

  it('keeps the markup view like the other settings, reaching the other windows but setting no view', () => {
    expect(DEFAULT_SETTINGS.markupView).toBe('redlines');
    updateSettings({ markupView: 'simple' });
    expect(loadSettings().markupView).toBe('simple');
    // A window that changes it tells the others, with the settings; nothing in them is a view.
    const seen: unknown[] = [];
    const stop = watchSettings((settings) => seen.push(settings));
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ ...loadSettings(), markupView: 'redlines' }),
    );
    window.dispatchEvent(new StorageEvent('storage', { key: SETTINGS_KEY }));
    stop();
    expect(seen).toHaveLength(1);
    expect(seen[0]).toMatchObject({ markupView: 'redlines' });
    expect(Object.keys(seen[0] as object)).not.toContain('view');
    // A value it doesn't know is Redlines.
    localStorage.setItem(SETTINGS_KEY, '{"markupView":"clean"}');
    expect(loadSettings().markupView).toBe('redlines');
  });

  it('ignores stored values it does not know', () => {
    localStorage.setItem(
      SETTINGS_KEY,
      '{"theme":"neon","sidebarOpen":"yes","appearance":"dark","rotateIcon":"no","showResolved":"yes","checkForUpdates":1}',
    );
    expect(loadSettings()).toEqual({ ...DEFAULT_SETTINGS, appearance: 'dark' });
    localStorage.setItem(SETTINGS_KEY, '{"theme":"book","appearance":"dim"}');
    expect(loadSettings()).toEqual({ ...DEFAULT_SETTINGS, theme: 'book' });
    localStorage.setItem(SETTINGS_KEY, 'not json');
    expect(loadSettings()).toEqual(DEFAULT_SETTINGS);
  });

  it('reads settings saved before there was one theme as the theme chosen, matching the system', () => {
    // Earlier builds kept a theme for each appearance, and always followed the system's.
    localStorage.setItem(
      SETTINGS_KEY,
      '{"lightTheme":"book","darkTheme":"editorial","textSize":1.25,"spellCheck":false}',
    );
    expect(loadSettings()).toEqual({
      ...DEFAULT_SETTINGS,
      theme: 'book',
      appearance: 'system',
      textSize: 1.25,
      spellCheck: false,
    });
    // Saved again, the theme is kept as the one theme, and as both of an earlier build's.
    updateSettings({ showResolved: true });
    const stored = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '') as Record<string, unknown>;
    expect(stored).toMatchObject({
      theme: 'book',
      appearance: 'system',
      textSize: 1.25,
      lightTheme: 'book',
      darkTheme: 'book',
    });
    expect(loadSettings()).toEqual({
      ...DEFAULT_SETTINGS,
      theme: 'book',
      textSize: 1.25,
      spellCheck: false,
      showResolved: true,
    });

    // The light theme is taken, unless it was left at Default and only the dark one was changed:
    // nothing the person chose is lost. One it does not know, or none, counts as Default.
    const theme = (stored: string) => {
      localStorage.setItem(SETTINGS_KEY, stored);
      return loadSettings().theme;
    };
    expect(theme('{"lightTheme":"default","darkTheme":"book"}')).toBe('book');
    expect(theme('{"lightTheme":"neon","darkTheme":"book"}')).toBe('book');
    expect(theme('{"darkTheme":"editorial"}')).toBe('editorial');
    expect(theme('{"lightTheme":"editorial","darkTheme":"book"}')).toBe('editorial');
    expect(theme('{"lightTheme":"book","darkTheme":"default"}')).toBe('book');
    expect(theme('{"lightTheme":"book"}')).toBe('book');
    for (const stored of [
      '{"lightTheme":"default","darkTheme":"default"}',
      '{"lightTheme":"default","darkTheme":"neon"}',
      '{"lightTheme":"neon","darkTheme":3}',
    ]) {
      localStorage.setItem(SETTINGS_KEY, stored);
      expect(loadSettings(), stored).toEqual(DEFAULT_SETTINGS);
    }
    // The one theme, once saved, is the theme; one it does not know is as if missing.
    localStorage.setItem(SETTINGS_KEY, '{"theme":"editorial","lightTheme":"book"}');
    expect(loadSettings().theme).toBe('editorial');
    localStorage.setItem(SETTINGS_KEY, '{"theme":"neon","lightTheme":"book"}');
    expect(loadSettings().theme).toBe('book');
  });

  it('saves the theme as the light and the dark one too, which an earlier build reads', () => {
    updateSettings({ theme: 'editorial', appearance: 'dark' });
    const stored = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '') as Record<string, unknown>;
    // An earlier build reads a theme for each appearance, and only those.
    expect([stored['lightTheme'], stored['darkTheme']]).toEqual(['editorial', 'editorial']);
    // They are no settings of this build's.
    expect(Object.keys(loadSettings())).not.toContain('lightTheme');
    expect(Object.keys(loadSettings())).not.toContain('darkTheme');

    // The earlier build saves only what it knows; back here, the theme is still the one chosen.
    const earlier = { ...stored };
    delete earlier['theme'];
    delete earlier['appearance'];
    localStorage.setItem(SETTINGS_KEY, JSON.stringify(earlier));
    expect(loadSettings()).toEqual({ ...DEFAULT_SETTINGS, theme: 'editorial' });
  });

  it('matches the system unless the appearance is Light or Dark', () => {
    for (const appearance of ['system', 'light', 'dark']) {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({ appearance }));
      expect(loadSettings()).toEqual({ ...DEFAULT_SETTINGS, appearance });
    }
    for (const stored of ['"auto"', '"Dark"', '"match"', 'true', '0', 'null', '{}', '["dark"]']) {
      localStorage.setItem(SETTINGS_KEY, `{"appearance":${stored},"theme":"book"}`);
      expect(loadSettings()).toEqual({ ...DEFAULT_SETTINGS, theme: 'book' });
    }
  });

  it('keeps the recent files that are paths, once each, at most ten', () => {
    const many = Array.from({ length: 14 }, (_, i) => `/${i}.md`);
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ recent: ['/a.md', 4, '', '/a.md', null, '/b.md', ...many] }),
    );
    expect(loadSettings().recent).toEqual(['/a.md', '/b.md', ...many.slice(0, 8)]);
  });

  it('rotates the icon unless the person turned it off, also for settings saved before it', () => {
    localStorage.setItem(
      SETTINGS_KEY,
      '{"lightTheme":"book","darkTheme":"editorial","sidebarOpen":true}',
    );
    expect(loadSettings()).toEqual({
      ...DEFAULT_SETTINGS,
      theme: 'book',
      sidebarOpen: true,
    });
    localStorage.setItem(SETTINGS_KEY, '{"rotateIcon":false}');
    expect(loadSettings()).toEqual({ ...DEFAULT_SETTINGS, rotateIcon: false });
  });

  it('checks for updates unless the person turned it off, also for settings saved before it', () => {
    localStorage.setItem(SETTINGS_KEY, '{"lightTheme":"book","rotateIcon":false}');
    expect(loadSettings().checkForUpdates).toBe(true);
    localStorage.setItem(SETTINGS_KEY, '{"checkForUpdates":false}');
    expect(loadSettings()).toEqual({ ...DEFAULT_SETTINGS, checkForUpdates: false });
  });

  it('suggests emoji unless the person turns it off, also for settings saved before it (#312)', () => {
    expect(DEFAULT_SETTINGS.emojiSuggestions).toBe(true);
    localStorage.setItem(SETTINGS_KEY, '{"theme":"book"}');
    expect(loadSettings().emojiSuggestions).toBe(true);
    localStorage.setItem(SETTINGS_KEY, '{"emojiSuggestions":false}');
    expect(loadSettings()).toEqual({ ...DEFAULT_SETTINGS, emojiSuggestions: false });
  });

  it('hides line break marks unless the person shows them, also for settings saved before it', () => {
    localStorage.setItem(SETTINGS_KEY, '{"theme":"book","spellCheck":false,"closePairs":false}');
    expect(loadSettings()).toEqual({
      ...DEFAULT_SETTINGS,
      theme: 'book',
      spellCheck: false,
      closePairs: false,
    });
    expect(loadSettings().showLineBreakMarks).toBe(false);
    localStorage.setItem(SETTINGS_KEY, '{"showLineBreakMarks":true}');
    expect(loadSettings()).toEqual({ ...DEFAULT_SETTINGS, showLineBreakMarks: true });
  });

  it('shows the word count unless the person hides it, also for settings saved before it', () => {
    localStorage.setItem(SETTINGS_KEY, '{"theme":"book"}');
    expect(loadSettings().showWordCount).toBe(true);
    localStorage.setItem(SETTINGS_KEY, '{"showWordCount":false}');
    expect(loadSettings()).toEqual({ ...DEFAULT_SETTINGS, showWordCount: false });
    localStorage.setItem(SETTINGS_KEY, '{"showWordCount":true}');
    expect(loadSettings().showWordCount).toBe(true);
  });

  it('keeps a text size of any whole percent from 25 to 400, and takes the default for any other', () => {
    for (const kept of [1.5, 1.37, 2.01, 2.5, 3, 4, 0.79, 0.5, 0.33, 0.25]) {
      localStorage.setItem(SETTINGS_KEY, `{"textSize":${kept}}`);
      expect(loadSettings().textSize).toBe(kept);
    }
    for (const stored of ['"1.5"', '4.01', '5', '0', 'null', '1.375', '0.24', '0.1', '3.999']) {
      localStorage.setItem(SETTINGS_KEY, `{"textSize":${stored}}`);
      expect(loadSettings().textSize).toBe(1);
    }
  });

  it('keeps the default folder for new documents, also for settings saved before it, and none for anything else', () => {
    // Settings saved before the setting: no folder, as Save has always done.
    localStorage.setItem(SETTINGS_KEY, '{"theme":"book"}');
    expect(loadSettings().newDocumentFolder).toBeNull();
    localStorage.setItem(SETTINGS_KEY, '{"newDocumentFolder":"/Users/ada/Notes"}');
    expect(loadSettings()).toEqual({ ...DEFAULT_SETTINGS, newDocumentFolder: '/Users/ada/Notes' });
    // Anything that isn't a folder's path is no folder: an empty name, a number, a list.
    for (const stored of ['""', '7', 'null', 'true', '["/Users/ada"]', '{"path":"/Users/ada"}']) {
      localStorage.setItem(SETTINGS_KEY, `{"newDocumentFolder":${stored}}`);
      expect(loadSettings().newDocumentFolder).toBeNull();
    }
    // Chosen in Preferences, it reaches every window like the other settings.
    expect(updateSettings({ newDocumentFolder: '/Users/ada/Drafts' }).newDocumentFolder).toBe(
      '/Users/ada/Drafts',
    );
    expect(loadSettings().newDocumentFolder).toBe('/Users/ada/Drafts');
    expect(updateSettings({ newDocumentFolder: null }).newDocumentFolder).toBeNull();
  });

  it('puts images in a folder named images, also for settings saved before, which may name a place', () => {
    localStorage.setItem(SETTINGS_KEY, '{"theme":"book"}');
    expect(loadSettings().imageFolderName).toBe('images');
    // A place saved before the project's one folder (#523) is let go; its name is kept.
    localStorage.setItem(SETTINGS_KEY, '{"imagePlace":"assets","imageFolderName":"pics"}');
    expect(loadSettings().imageFolderName).toBe('pics');
    expect('imagePlace' in loadSettings()).toBe(false);
  });

  it('keeps the name of the folder for images only if a folder can have it', () => {
    localStorage.setItem(SETTINGS_KEY, '{"imageFolderName":"Bilder 2026"}');
    expect(loadSettings().imageFolderName).toBe('Bilder 2026');
    // Inside the project the preview loads from: one name, no slash, and not a hidden one.
    const refused = [
      '',
      ' ',
      '.images',
      '..',
      'a/b',
      '../images',
      '/images',
      'a\\b',
      'a\u0007b',
      'a\u0085b',
    ];
    for (const name of refused) {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({ imageFolderName: name }));
      expect(loadSettings().imageFolderName, JSON.stringify(name)).toBe('images');
    }
    for (const stored of ['7', 'null', '["images"]']) {
      localStorage.setItem(SETTINGS_KEY, `{"imageFolderName":${stored}}`);
      expect(loadSettings().imageFolderName).toBe('images');
    }
    // A name of any length a folder can't have is none, as is a name with a space at its ends.
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ imageFolderName: 'x'.repeat(200) }));
    expect(loadSettings().imageFolderName).toBe('images');
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ imageFolderName: '  pics  ' }));
    expect(loadSettings().imageFolderName).toBe('pics');
  });

  it('says what is wrong with a name for the folder, as the folder’s own rules do', () => {
    expect(imageFolderNameProblem('images')).toBeNull();
    expect(imageFolderNameProblem(' Bilder 2026 ')).toBeNull();
    expect(imageFolderNameProblem('')).toBe('A folder needs a name.');
    expect(imageFolderNameProblem('   ')).toBe('A folder needs a name.');
    expect(imageFolderNameProblem('x'.repeat(101))).toBe(
      'A folder’s name can’t be longer than 100 characters.',
    );
    for (const typed of ['.images', 'a/b', '../x', 'a\\b', 'a:b']) {
      expect(imageFolderNameProblem(typed), JSON.stringify(typed)).toBe(
        'A folder’s name has no slash and doesn’t start with a dot.',
      );
    }
    // A control character is not a slash, and the sentence doesn't say it is (#375).
    for (const typed of ['a\u0007b', 'a\u0085b', 'a\u007fb']) {
      expect(imageFolderNameProblem(typed), JSON.stringify(typed)).toBe(
        'A folder’s name can’t have control characters in it.',
      );
    }
    // The limit counts characters as the person does: a hundred emoji are a hundred characters.
    expect(imageFolderNameProblem('😀'.repeat(100))).toBeNull();
    expect(imageFolderNameProblem('😀'.repeat(101))).toBe(
      'A folder’s name can’t be longer than 100 characters.',
    );
    // The same names the settings take.
    for (const typed of [
      'images',
      ' Bilder 2026 ',
      '',
      '.images',
      'a/b',
      'a\u0085b',
      'x'.repeat(101),
    ]) {
      expect(imageFolderNameOf(typed) === null, JSON.stringify(typed)).toBe(
        imageFolderNameProblem(typed) !== null,
      );
    }
  });

  it('keeps a zoom from the ladder, and 100% for anything else or nothing', () => {
    localStorage.setItem(SETTINGS_KEY, '{"zoom":1.25}');
    expect(loadSettings().zoom).toBe(1.25);
    for (const stored of ['"1.25"', '1.3', '2.5', '3', '4', '0', 'null']) {
      localStorage.setItem(SETTINGS_KEY, `{"zoom":${stored}}`);
      expect(loadSettings().zoom).toBe(1);
    }
    localStorage.setItem(SETTINGS_KEY, '{"textSize":1.5}');
    expect(loadSettings()).toEqual({ ...DEFAULT_SETTINGS, textSize: 1.5 });
  });

  it('appearance follows the media query', () => {
    const scheme = mockColorScheme(true);
    expect(currentAppearance()).toBe('dark');

    const seen: string[] = [];
    const stop = watchAppearance((appearance) => seen.push(appearance));
    scheme.set(false);
    expect(seen).toEqual(['light']);
    expect(currentAppearance()).toBe('light');

    stop();
    expect(scheme.listeners.size).toBe(0);
  });

  it('shows the one theme, light or dark as chosen, or as the system is under Match System', () => {
    for (const theme of ['default', 'book', 'editorial'] as const) {
      const chosen = (appearance: 'system' | 'light' | 'dark') => ({
        ...DEFAULT_SETTINGS,
        theme,
        appearance,
      });
      expect(shownTheme(chosen('system'), 'light')).toEqual({ theme, appearance: 'light' });
      expect(shownTheme(chosen('system'), 'dark')).toEqual({ theme, appearance: 'dark' });
      // Light and Dark hold whatever the system is.
      for (const system of ['light', 'dark'] as const) {
        expect(shownTheme(chosen('light'), system)).toEqual({ theme, appearance: 'light' });
        expect(shownTheme(chosen('dark'), system)).toEqual({ theme, appearance: 'dark' });
      }
    }
  });

  it('falls back to the default for every new setting that holds a bad value', () => {
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({
        identity: { name: 'Ada' },
        onLaunch: 'ask',
        lastDocument: 4,
        recent: 'plan.md',
        textSize: 'big',
        spellCheck: 'yes',
        smartPunctuation: 0,
        closePairs: null,
        emojiSuggestions: 'sure',
        trackNewDocuments: true,
        showLineBreakMarks: 'yes',
        showWordCount: 'no',
        agentScope: 'machine',
        agentAccess: 'sometimes',
        consent: {
          'claude|/notes': 'folder',
          'codex|/notes': 'folder',
          'codex|/other': 'maybe',
          'x|y': 3,
        },
      }),
    );
    expect(loadSettings()).toEqual({
      ...DEFAULT_SETTINGS,
      // One answer for the folder, for the agents that were asked each for themselves there; what
      // names no scope is no answer.
      consent: { '*|/notes': 'folder' },
    });
    localStorage.setItem(SETTINGS_KEY, '{"textSize":0}');
    expect(loadSettings().textSize).toBe(1);
    localStorage.setItem(SETTINGS_KEY, '{"identity":{"name":" ","handle":"ada"}}');
    expect(loadSettings().identity).toBeNull();
    // A handle the format doesn't allow (§2.4) is not kept.
    for (const handle of ['No', 'Bo!', 'no', '123', 'ada lovelace']) {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({ identity: { name: 'Ada', handle } }));
      expect(loadSettings().identity).toBeNull();
    }
  });

  it('keeps an answer for every agent under the key the agents plugin looks it up by', () => {
    expect(ALL_AGENTS).toBe(PLUGIN_ALL_AGENTS);
  });

  it('keeps what agents may read, and asks the first time by default (#1594)', () => {
    for (const agentAccess of ['ask', 'document', 'folder', 'project', 'everything']) {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({ agentAccess }));
      expect(loadSettings().agentAccess).toBe(agentAccess);
    }
    localStorage.setItem(SETTINGS_KEY, '{}');
    expect(loadSettings().agentAccess).toBe('ask');
    expect(DEFAULT_SETTINGS.agentAccess).toBe('ask');
    for (const bad of ['sometimes', 4, null, true]) {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({ agentAccess: bad }));
      expect(loadSettings().agentAccess).toBe('ask');
    }
  });

  it('takes the level from the scope an earlier build stored, and from nothing else once it is there', () => {
    const levels: [unknown, string][] = [
      ['document', 'document'],
      // This folder asked at the first run: that is Ask the first time. So did the home folder, which
      // asked as well, and whose answers stand.
      ['folder', 'ask'],
      ['everything', 'ask'],
      ['machine', 'ask'],
      [undefined, 'ask'],
    ];
    for (const [agentScope, wanted] of levels) {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({ agentScope }));
      expect(loadSettings().agentAccess, String(agentScope)).toBe(wanted);
    }
    // Once the level is stored, the old scope is only for the build that wrote it.
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ agentScope: 'document', agentAccess: 'project' }),
    );
    expect(loadSettings().agentAccess).toBe('project');
  });

  it('writes the nearest scope an earlier build reads (its folder is the project)', () => {
    const scopes: [string, string][] = [
      ['ask', 'folder'],
      ['document', 'document'],
      ['folder', 'folder'],
      ['project', 'folder'],
      ['everything', 'everything'],
    ];
    for (const [agentAccess, agentScope] of scopes) {
      saveSettings({ ...DEFAULT_SETTINGS, agentAccess } as Settings);
      const stored = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? '{}') as Record<
        string,
        unknown
      >;
      expect(stored['agentScope'], agentAccess).toBe(agentScope);
      expect(stored['agentAccess'], agentAccess).toBe(agentAccess);
      expect(loadSettings().agentAccess, agentAccess).toBe(agentAccess);
    }
  });

  it('keeps the answers that name a scope, one for each agent that is not held to a folder', () => {
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({
        agentAccess: 'ask',
        consent: {
          'moby|/notes': 'everything',
          'gemini|/notes': 'document',
          'moby|/a': 'no',
          'gemini|/b': 'machine',
        },
      }),
    );
    expect(loadSettings().consent).toEqual({
      'moby|/notes': 'everything',
      'gemini|/notes': 'document',
      'moby|/a': 'no',
    });
  });

  it('makes one answer for a folder of the answers Claude and Codex were each asked for (#1594)', () => {
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({
        agentAccess: 'ask',
        consent: {
          // Told apart: the narrower is kept, for the folder, for both.
          'claude|/a': 'folder',
          'codex|/a': 'document',
          // One answer there already, and both asked: the narrowest of the three.
          '*|/d': 'folder',
          'claude|/d': 'document',
          'codex|/d': 'folder',
          // Not held to a folder, so its own.
          'moby|/a': 'folder',
        },
      }),
    );
    expect(loadSettings().consent).toEqual({
      '*|/a': 'document',
      '*|/d': 'document',
      'moby|/a': 'folder',
    });
  });

  it('keeps a folder only one of Claude and Codex was asked about for that agent alone, and never for the other (#1594)', () => {
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({
        agentAccess: 'ask',
        consent: {
          // Claude's answer for the home folder, and Codex was never asked.
          'claude|/b': 'everything',
          'codex|/e': 'folder',
          // A no was never kept as one, so the other's answer is the only one there is.
          'claude|/f': 'folder',
          'codex|/f': 'no',
          'codex|/c': 'no',
          // The answer for every agent that is there already stands, and the lone one stays beside it.
          '*|/g': 'folder',
          'claude|/g': 'document',
          // Not held to a folder, so its own.
          'moby|/b': 'everything',
        },
      }),
    );
    const loaded = loadSettings().consent;
    expect(loaded).toEqual({
      'claude|/b': 'everything',
      'codex|/e': 'folder',
      'claude|/f': 'folder',
      '*|/g': 'folder',
      'claude|/g': 'document',
      'moby|/b': 'everything',
    });
    // Nothing is given to an agent that was not asked: no answer for every agent comes of it.
    for (const key of Object.keys(loaded)) {
      if (key.startsWith('*|')) expect(key).toBe('*|/g');
    }
    // Saved, and loaded again, the answer is still there (the next save no longer erases it).
    saveSettings(loadSettings());
    expect(loadSettings().consent).toEqual(loaded);
  });

  it('holds a lone answer to the level, as every answer is (#1594)', () => {
    for (const [agentScope, held] of [
      ['folder', 'folder'],
      ['everything', 'everything'],
    ] as const) {
      localStorage.setItem(
        SETTINGS_KEY,
        JSON.stringify({ agentScope, consent: { 'claude|/b': 'everything' } }),
      );
      expect(loadSettings().consent, agentScope).toEqual({ 'claude|/b': held });
    }
  });

  it('holds the answers of an earlier build to the scope it had, so that nothing reads wider than it did', () => {
    const answers = {
      'claude|/a': 'everything',
      'codex|/a': 'everything',
      'claude|/b': 'everything',
      'codex|/b': 'folder',
      'claude|/c': 'document',
      'codex|/c': 'document',
      'moby|/a': 'folder',
    };
    const held: [string, string, Record<string, string>][] = [
      // This folder: an answer for the home folder was held to the folder.
      [
        'folder',
        'ask',
        { '*|/a': 'folder', '*|/b': 'folder', '*|/c': 'document', 'moby|/a': 'folder' },
      ],
      // The home folder: every answer stands as it was.
      [
        'everything',
        'ask',
        { '*|/a': 'everything', '*|/b': 'folder', '*|/c': 'document', 'moby|/a': 'folder' },
      ],
      // This document: nothing of a folder was read, whatever was answered, and the level holds
      // the answers as the scope did: they stand again if it is widened.
      [
        'document',
        'document',
        { '*|/a': 'everything', '*|/b': 'folder', '*|/c': 'document', 'moby|/a': 'folder' },
      ],
    ];
    for (const [agentScope, access, consent] of held) {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({ agentScope, consent: answers }));
      const loaded = loadSettings();
      expect(loaded.agentAccess, agentScope).toBe(access);
      expect(loaded.consent, agentScope).toEqual(consent);
    }
    // Not again once the level is stored: the answers are the person's as they stand.
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({
        agentScope: 'folder',
        agentAccess: 'ask',
        consent: { '*|/a': 'everything' },
      }),
    );
    expect(loadSettings().consent).toEqual({ '*|/a': 'everything' });
  });

  it('keeps what other windows saved when one setting changes', () => {
    saveSettings({ ...DEFAULT_SETTINGS, theme: 'book' });
    const changed = updateSettings({ appearance: 'dark' });
    expect(changed).toEqual({ ...DEFAULT_SETTINGS, theme: 'book', appearance: 'dark' });
    expect(loadSettings()).toEqual(changed);
  });

  it('tells other windows of a change', () => {
    const seen: string[] = [];
    const stop = watchSettings((settings) => seen.push(settings.theme));
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ theme: 'book' }));
    window.dispatchEvent(new StorageEvent('storage', { key: SETTINGS_KEY }));
    expect(seen).toEqual(['book']);
    // Another key's change is not ours.
    window.dispatchEvent(new StorageEvent('storage', { key: 'something.else' }));
    expect(seen).toEqual(['book']);
    stop();
    window.dispatchEvent(new StorageEvent('storage', { key: SETTINGS_KEY }));
    expect(seen).toEqual(['book']);
  });

  it('tells the other windows when line break marks are shown or hidden', () => {
    const seen: boolean[] = [];
    const stop = watchSettings((settings) => seen.push(settings.showLineBreakMarks));
    // Preferences saves the change, and the browser tells every other window of the app.
    updateSettings({ showLineBreakMarks: true });
    window.dispatchEvent(new StorageEvent('storage', { key: SETTINGS_KEY }));
    updateSettings({ showLineBreakMarks: false });
    window.dispatchEvent(new StorageEvent('storage', { key: SETTINGS_KEY }));
    expect(seen).toEqual([true, false]);
    stop();
  });

  it("uses the identity from Preferences for new changes, and git's until then", () => {
    const git = { handle: 'stephan', name: 'Stephan Kadauke', email: 's@example.org' };
    expect(authorFrom(DEFAULT_SETTINGS, git)).toEqual(git);
    const set = { ...DEFAULT_SETTINGS, identity: { name: 'Ada Lovelace', handle: 'ada' } };
    expect(authorFrom(set, git)).toEqual({ handle: 'ada', name: 'Ada Lovelace' });
  });

  it('gives the author the color the person picked, when it is not the first (#1316)', () => {
    const git = { handle: 'stephan', name: 'Stephan Kadauke' };
    expect(authorFrom({ ...DEFAULT_SETTINGS, authorColor: 1 }, git)).toEqual(git);
    expect(authorFrom({ ...DEFAULT_SETTINGS, authorColor: 5 }, git)).toEqual({ ...git, color: 5 });
    const set = { ...DEFAULT_SETTINGS, authorColor: 3, identity: { name: 'Ada', handle: 'ada' } };
    expect(authorFrom(set, git)).toEqual({ name: 'Ada', handle: 'ada', color: 3 });
    // The fallback itself is not written to.
    expect(git).toEqual({ handle: 'stephan', name: 'Stephan Kadauke' });
  });

  it('keeps the color picked, and takes a color that is none of the eight for the first', () => {
    const load = (value: unknown) => {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({ authorColor: value }));
      return loadSettings().authorColor;
    };
    for (const picked of [1, 2, 3, 4, 5, 6, 7, 8]) expect(load(picked)).toBe(picked);
    for (const none of [0, 9, 2.5, -1, '3', null, true, {}]) expect(load(none)).toBe(1);
    localStorage.removeItem(SETTINGS_KEY);
    expect(loadSettings().authorColor).toBe(1);
  });

  it('reopens the last document on launch when asked, and starts empty when it is gone', async () => {
    const opened: string[] = [];
    const exists = (present: boolean) => (path: string) => {
      if (!present) return Promise.reject(new Error('gone'));
      opened.push(path);
      return Promise.resolve();
    };
    const asked = {
      ...DEFAULT_SETTINGS,
      onLaunch: 'reopen',
      lastDocument: '/notes/plan.md',
    } as const;
    expect(await reopenLastDocument(asked, exists(true))).toBe(true);
    expect(opened).toEqual(['/notes/plan.md']);
    expect(await reopenLastDocument(asked, exists(false))).toBe(false);
    // Not asked for, or nothing to reopen: nothing is opened.
    expect(await reopenLastDocument({ ...asked, onLaunch: 'new' }, exists(true))).toBe(false);
    expect(await reopenLastDocument({ ...asked, lastDocument: null }, exists(true))).toBe(false);
    expect(opened).toEqual(['/notes/plan.md']);
  });

  it('opens the sidebar with a window’s first file only when Preferences say so (#1891)', () => {
    // Off at first: a file opens with no sidebar, whatever a window last left it as.
    expect(DEFAULT_SETTINGS.showSidebarOnOpen).toBe(false);
    expect(sidebarAtFirstFile({ ...DEFAULT_SETTINGS, sidebarOpen: true }, false)).toBe(false);
    expect(sidebarAtFirstFile({ ...DEFAULT_SETTINGS, showSidebarOnOpen: true }, false)).toBe(true);
    // The document a launch reopens keeps the sidebar as it was left, whatever the setting.
    const left = (sidebarOpen: boolean, showSidebarOnOpen: boolean) =>
      sidebarAtFirstFile({ ...DEFAULT_SETTINGS, sidebarOpen, showSidebarOnOpen }, true);
    expect(left(true, false)).toBe(true);
    expect(left(false, true)).toBe(false);
    // A sidebar opened in an Untitled window before its first file stays open, setting off or not.
    expect(sidebarAtFirstFile(DEFAULT_SETTINGS, false, true)).toBe(true);
    expect(sidebarAtFirstFile(DEFAULT_SETTINGS, true, true)).toBe(true);
    expect(sidebarAtFirstFile(DEFAULT_SETTINGS, false, true, true)).toBe(true);
    // Never by itself over the page of a narrow window.
    const on = { ...DEFAULT_SETTINGS, showSidebarOnOpen: true, sidebarOpen: true };
    expect(sidebarAtFirstFile(on, false, false, true)).toBe(false);
    expect(sidebarAtFirstFile(on, true, false, true)).toBe(false);
    // Kept, and read back as it was stored.
    updateSettings({ showSidebarOnOpen: true });
    expect(loadSettings().showSidebarOnOpen).toBe(true);
    localStorage.setItem(SETTINGS_KEY, '{"showSidebarOnOpen":"yes"}');
    expect(loadSettings().showSidebarOnOpen).toBe(false);
  });

  it('keeps a key given to Show Files for Show Sidebar, its new name (#1892)', () => {
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ shortcuts: { 'View/Show Files': 'Mod-k', 'File/Save': '' } }),
    );
    expect(loadSettings().shortcuts).toEqual({ 'View/Show Sidebar': 'Mod-k', 'File/Save': '' });
    // A key given under the new name wins over one left under the old.
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ shortcuts: { 'View/Show Files': 'Mod-k', 'View/Show Sidebar': 'Mod-j' } }),
    );
    expect(loadSettings().shortcuts).toEqual({ 'View/Show Sidebar': 'Mod-j' });
  });

  // The rows of the app that became the commands they run (#2457): a key set for one, or "no key",
  // stays with it under the command's id.
  for (const [old, now] of [
    ['Review/Review Changes', 'command:review.start'],
    ['Review/Next Change', 'command:review.next'],
    ['Review/Previous Change', 'command:review.previous'],
    ['Edit/Paste as Plain Text', 'command:edit.pastePlain'],
  ]) {
    it(`keeps a key, or no key, set for ${old} as ${now}`, () => {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({ shortcuts: { [old!]: 'Mod-Alt-k' } }));
      expect(loadSettings().shortcuts).toEqual({ [now!]: 'Mod-Alt-k' });
      localStorage.setItem(SETTINGS_KEY, JSON.stringify({ shortcuts: { [old!]: '' } }));
      expect(loadSettings().shortcuts).toEqual({ [now!]: '' });
    });
  }

  it('skips a last document that Redlines doesn’t open, and starts as with none', async () => {
    // An earlier version could leave one: an .svg or a file with no extension, opened as text.
    const opened: string[] = [];
    const open = (path: string) => {
      opened.push(path);
      return Promise.resolve();
    };
    const reopen = (lastDocument: string) =>
      reopenLastDocument({ ...DEFAULT_SETTINGS, onLaunch: 'reopen', lastDocument }, open);
    for (const stale of ['/notes/logo.docx', '/notes/Makefile', '/notes/main.zig']) {
      expect(await reopen(stale), stale).toBe(false);
    }
    // Not even read: nothing would be said.
    expect(opened).toEqual([]);
    // A plain text file is a document like any other.
    expect(await reopen('/notes/todo.txt')).toBe(true);
    expect(opened).toEqual(['/notes/todo.txt']);
  });

  it('keeps the people met, in order, with the colors they were given', () => {
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({
        people: [
          { handle: 'bo', color: 2 },
          { handle: 'Not A Handle', color: 3 },
          { handle: 'cy', color: 1 },
          { handle: 'cy', color: 9 },
          { handle: 'di', color: 4.5 },
          { handle: 'unknown', color: 3 },
          { handle: 'bo', color: 5 },
          { handle: 'ed', color: 8 },
          'ann',
          null,
        ],
      }),
    );
    expect(loadSettings().people).toEqual([
      { handle: 'bo', color: 2 },
      { handle: 'ed', color: 8 },
    ]);
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ people: 'bo' }));
    expect(loadSettings().people).toEqual([]);
  });

  it('adds a person met to what another window saved, not to what this one last read', () => {
    saveSettings({ ...DEFAULT_SETTINGS, people: [{ handle: 'bo', color: 2 }] });
    const stale = loadSettings();
    // Another window meets Cy.
    updateSettings({ people: meetPeople(loadSettings().people, ['cy']) });
    // This one, which has not heard of Cy yet, meets Di.
    expect(stale.people).toEqual([{ handle: 'bo', color: 2 }]);
    const saved = meetPeopleInSettings(['di']);
    expect(saved).toEqual([
      { handle: 'bo', color: 2 },
      { handle: 'cy', color: 3 },
      { handle: 'di', color: 4 },
    ]);
    expect(loadSettings().people).toEqual(saved);
    // Nothing new: nothing is written.
    const before = localStorage.getItem(SETTINGS_KEY);
    meetPeopleInSettings(['bo', 'cy']);
    expect(localStorage.getItem(SETTINGS_KEY)).toBe(before);
  });

  it('does not forget the people a window holds when storage cannot keep them', () => {
    const held = [{ handle: 'bo', color: 2 }];
    // Nothing stored: a window's own record stands.
    const first = meetPeopleInSettings(['cy'], held);
    expect(first).toEqual([
      { handle: 'bo', color: 2 },
      { handle: 'cy', color: 3 },
    ]);
    localStorage.clear();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('full');
    });
    const second = meetPeopleInSettings(['di'], first);
    expect(second.map((p) => p.handle)).toEqual(['bo', 'cy', 'di']);
  });

  it('keeps the handles of agents that are handles, and none that another agent has', () => {
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({
        agentHandles: { claude: 'ada', codex: 'ada', x: 'Bo!', y: 'two-words', z: 3 },
      }),
    );
    expect(loadSettings().agentHandles).toEqual({ claude: 'ada', y: 'two-words' });
    // The handle of an agent with none of its own is taken, and a default is no choice.
    localStorage.setItem(SETTINGS_KEY, '{"agentHandles":{"claude":"codex","codex":"codex"}}');
    expect(loadSettings().agentHandles).toEqual({});
    localStorage.setItem(SETTINGS_KEY, '{"agentHandles":[1]}');
    expect(loadSettings().agentHandles).toEqual({});
  });

  it('keeps the default agent as an id, and nothing else (#528)', () => {
    localStorage.setItem(SETTINGS_KEY, '{"defaultAgent":"codex"}');
    expect(loadSettings().defaultAgent).toBe('codex');
    for (const bad of ['""', '3', 'null', '{}']) {
      localStorage.setItem(SETTINGS_KEY, `{"defaultAgent":${bad}}`);
      expect(loadSettings().defaultAgent).toBeNull();
    }
  });

  it('keeps the models chosen as text by agent, and drops the rest (#530)', () => {
    localStorage.setItem(
      SETTINGS_KEY,
      JSON.stringify({ agentModels: { claude: 'opus', codex: '', x: 3 } }),
    );
    expect(loadSettings().agentModels).toEqual({ claude: 'opus' });
    localStorage.setItem(SETTINGS_KEY, '{"agentModels":[1]}');
    expect(loadSettings().agentModels).toEqual({});
  });

  it('keeps web access only when it is true, and off otherwise (#529)', () => {
    expect(loadSettings().webAccess).toBe(false);
    localStorage.setItem(SETTINGS_KEY, '{"webAccess":true}');
    expect(loadSettings().webAccess).toBe(true);
    for (const bad of ['"yes"', '1', 'null']) {
      localStorage.setItem(SETTINGS_KEY, `{"webAccess":${bad}}`);
      expect(loadSettings().webAccess).toBe(false);
    }
  });

  it('keeps agents up to date only when it is true, and not otherwise, by default (#1558)', () => {
    expect(loadSettings().keepAgentsUpdated).toBe(false);
    localStorage.setItem(SETTINGS_KEY, '{"keepAgentsUpdated":true}');
    expect(loadSettings().keepAgentsUpdated).toBe(true);
    for (const bad of ['"yes"', '1', 'null']) {
      localStorage.setItem(SETTINGS_KEY, `{"keepAgentsUpdated":${bad}}`);
      expect(loadSettings().keepAgentsUpdated).toBe(false);
    }
  });
});

describe('the Default text size (#557)', () => {
  it('is what a new window opens at, and no window’s own text size changes it', () => {
    updateSettings({ textSize: 1.25 });
    let own = { ...loadSettings(), textSize: 2 };
    own = keepWindowOwn(own, updateSettings({ spellCheck: false }));
    expect(own.textSize).toBe(2);
    expect(loadSettings().textSize).toBe(1.25);
  });

  it('changes no window that is open', () => {
    const open = { ...loadSettings(), textSize: 1.5 };
    const stored = updateSettings({ textSize: 3 });
    expect(keepWindowOwn(open, stored).textSize).toBe(1.5);
    expect(loadSettings().textSize).toBe(3);
  });

  it('is changed by Preferences, which keeps what it set', () => {
    const open = { ...loadSettings(), textSize: 1 };
    const stored = updateSettings({ textSize: 1.75 });
    expect(keepWindowOwn(open, stored, { textSize: 1.75 }).textSize).toBe(1.75);
  });
});
