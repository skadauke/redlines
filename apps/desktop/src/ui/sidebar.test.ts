// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import type { FileEntry, ProjectRoot } from '../host.ts';
import { createSidebar, sortEntries, type SidebarOptions } from './sidebar.ts';

const file = (name: string, folder = '/docs'): FileEntry => ({
  name,
  path: `${folder}/${name}`,
  isDir: false,
});
const dir = (name: string, folder = '/docs'): FileEntry => ({
  name,
  path: `${folder}/${name}`,
  isDir: true,
});

/**
 * Folders in memory, each by its path, with its entries by name; a name ending in `/` is a folder.
 * The listing asks which project a folder is in, as the app's does.
 */
function folders(tree: Record<string, string[]>) {
  return vi.fn((folder: string, root: string): Promise<FileEntry[]> => {
    const names = tree[folder];
    if (!names || !folder.startsWith(root)) return Promise.reject(new Error(`No ${folder}`));
    return Promise.resolve(
      names.map((name) =>
        name.endsWith('/') ? dir(name.slice(0, -1), folder) : file(name, folder),
      ),
    );
  });
}

const REPO: ProjectRoot = { folder: '/repo', isRepo: true, tooBroad: false };

function repoTree(): Record<string, string[]> {
  return {
    '/repo': ['package.lock', 'src/', 'docs/', 'README.md'],
    '/repo/docs': ['images/', 'format.md', 'design.md'],
    '/repo/docs/images': ['logo.png', 'diagram.pdf', 'scans.zip'],
    '/repo/src': ['main.zig', 'TODO.md'],
  };
}

function setUp(tree = repoTree(), more: Partial<SidebarOptions> = {}) {
  const container = document.createElement('div');
  const list = folders(tree);
  const allowDocument = vi.fn<(path: string) => Promise<void>>(() => Promise.resolve());
  // A stand-in for the app's `open_default`: nothing opens Preview in a test.
  const openDefault = vi.fn<(path: string, root: string) => Promise<void>>(() => Promise.resolve());
  const openFile = vi.fn();
  const notice = vi.fn();
  const sidebar = createSidebar(container, {
    host: { list, allowDocument, openDefault },
    openFile,
    notice,
    ...more,
  });
  const buttons = () => [...container.querySelectorAll<HTMLButtonElement>('button')];
  const button = (name: string) => {
    const found = buttons().find((b) => b.textContent === name);
    if (!found) throw new Error(`No ${name} in ${rows().join(', ')}`);
    return found;
  };
  /** The rows, indented by depth, folders with a `/` after them. */
  const rows = () =>
    [...container.querySelectorAll<HTMLElement>('li')].map((item) => {
      const row = item.querySelector<HTMLElement>('button') ?? item;
      const depth = Number(row.style.getPropertyValue('--rl-depth') || 0);
      const folder = row.getAttribute('aria-expanded') === null ? '' : '/';
      return '  '.repeat(depth) + (row.textContent ?? '') + folder;
    });
  const label = () => container.querySelector('.rl-sidebar-label')?.textContent;
  return {
    container,
    sidebar,
    list,
    allowDocument,
    openDefault,
    openFile,
    notice,
    button,
    rows,
    label,
    tree,
  };
}

const metaClick = (button: HTMLElement) =>
  button.dispatchEvent(new MouseEvent('click', { metaKey: true, bubbles: true }));

describe('sidebar', () => {
  it('lists documents, then images, then folders, each in natural order, and no other file', () => {
    const entries = [
      dir('notes'),
      file('plan 10.md'),
      file('image.png'),
      file('.hidden.md'),
      dir('.git'),
      file('plan 9.md'),
      file('TODO.TXT'),
      file('Analysis.Rmd'),
      file('LICENSE'),
      dir('Archive'),
      file('slides.qmd'),
      file('notes.txt'),
      file('main.zig'),
      file('paper.pdf'),
      file('package.lock'),
    ];
    expect(sortEntries(entries).map((entry) => entry.name)).toEqual([
      'Analysis.Rmd',
      'notes.txt',
      'plan 9.md',
      'plan 10.md',
      'slides.qmd',
      'TODO.TXT',
      'image.png',
      'Archive',
      'notes',
    ]);
  });

  it('roots at the repo and expands down to the open document', async () => {
    const { sidebar, list, rows, label, button } = setUp();
    sidebar.setDocument({ path: '/repo/docs/design.md', root: REPO });
    // Closed, it reads nothing.
    expect(list).not.toHaveBeenCalled();
    sidebar.setOpen(true);
    await sidebar.refresh();
    expect(label()).toBe('repo');
    expect(rows()).toEqual([
      'README.md',
      'docs/',
      '  design.md',
      '  format.md',
      '  images/',
      'src/',
    ]);
    expect(button('docs').getAttribute('aria-expanded')).toBe('true');
    expect(button('src').getAttribute('aria-expanded')).toBe('false');
    expect(button('design.md').getAttribute('aria-current')).toBe('page');
    expect(button('README.md').hasAttribute('aria-current')).toBe(false);
    // Every folder is read within the project.
    for (const [, root] of list.mock.calls) expect(root).toBe('/repo');
  });

  it('lists text and code files in the secondary ink, and with the preference off only the open one', async () => {
    let shown = true;
    const { sidebar, rows, button } = setUp(
      { '/repo': ['README.md', 'run.py', 'notes.txt', 'app.ts'] },
      { showPlainOnly: () => shown },
    );
    sidebar.setDocument({ path: '/repo/README.md', root: REPO });
    sidebar.setOpen(true);
    await sidebar.refresh();
    expect(rows()).toEqual(['app.ts', 'notes.txt', 'README.md', 'run.py']);
    expect(button('run.py').classList.contains('rl-sidebar-plain')).toBe(true);
    expect(button('README.md').classList.contains('rl-sidebar-plain')).toBe(false);
    shown = false;
    await sidebar.refresh();
    expect(rows()).toEqual(['README.md']);
    // The one that is open stays, so that the sidebar shows where it is.
    sidebar.setDocument({ path: '/repo/run.py', root: REPO });
    await sidebar.refresh();
    expect(rows()).toEqual(['README.md', 'run.py']);
  });

  it('shows no folder when the root is too broad: the file is on its own (#451)', async () => {
    const { sidebar, list, rows, label } = setUp({
      '/Users/ada': ['Library/', 'notes/'],
      '/Users/ada/notes': ['plan.md', 'trip/'],
    });
    sidebar.setDocument({
      path: '/Users/ada/notes/plan.md',
      root: { folder: '/Users/ada', isRepo: false, tooBroad: true },
    });
    sidebar.setOpen(true);
    await sidebar.refresh();
    expect(label()).toBe('');
    expect(rows()).toEqual([expect.stringContaining('opens on its own')]);
    expect(list).not.toHaveBeenCalled();
  });

  it('reads a folder only when expanded', async () => {
    const { sidebar, list, rows, button } = setUp();
    sidebar.setDocument({ path: '/repo/docs/design.md', root: REPO });
    sidebar.setOpen(true);
    await sidebar.refresh();
    const read = () => list.mock.calls.map(([folder]) => folder);
    expect(new Set(read())).toEqual(new Set(['/repo', '/repo/docs']));

    list.mockClear();
    button('src').click();
    await vi.waitFor(() => expect(rows()).toContain('  TODO.md'));
    // Only the folder that opened: the others are as they were read.
    expect(read()).toEqual(['/repo/src']);

    // Closing a folder reads nothing.
    list.mockClear();
    button('src').click();
    expect(rows()).not.toContain('  TODO.md');
    expect(button('src').getAttribute('aria-expanded')).toBe('false');
    expect(list).not.toHaveBeenCalled();
  });

  it('reads the folders in view again on refresh, keeping those that are open', async () => {
    const { sidebar, rows, button, tree } = setUp();
    sidebar.setDocument({ path: '/repo/docs/design.md', root: REPO });
    sidebar.setOpen(true);
    await sidebar.refresh();
    button('src').click();
    await vi.waitFor(() => expect(rows()).toContain('  TODO.md'));
    tree['/repo/src']?.push('ideas.txt');
    tree['/repo/docs']?.push('plan.md');
    await sidebar.refresh();
    expect(rows()).toEqual([
      'README.md',
      'docs/',
      '  design.md',
      '  format.md',
      '  plan.md',
      '  images/',
      'src/',
      '  ideas.txt',
      '  TODO.md',
    ]);
  });

  it('keeps the open folders when another document in the project opens', async () => {
    const { sidebar, rows, button, list } = setUp();
    sidebar.setDocument({ path: '/repo/README.md', root: REPO });
    sidebar.setOpen(true);
    await sidebar.refresh();
    expect(rows()).toEqual(['README.md', 'docs/', 'src/']);
    button('src').click();
    await vi.waitFor(() => expect(rows()).toContain('  TODO.md'));

    sidebar.setDocument({ path: '/repo/docs/design.md', root: REPO });
    await vi.waitFor(() => expect(rows()).toContain('  design.md'));
    expect(rows()).toContain('  TODO.md');
    expect(button('design.md').getAttribute('aria-current')).toBe('page');

    // Another project starts with only the way down to its document open.
    list.mockClear();
    sidebar.setDocument({
      path: '/elsewhere/plan.md',
      root: { folder: '/elsewhere', isRepo: false, tooBroad: false },
    });
    await vi.waitFor(() => expect(list).toHaveBeenCalledWith('/elsewhere', '/elsewhere'));
  });

  it('lists no file it neither opens nor links, such as code, data, a PDF or an archive', async () => {
    const { sidebar, button, rows } = setUp();
    sidebar.setDocument({ path: '/repo/docs/design.md', root: REPO });
    sidebar.setOpen(true);
    await sidebar.refresh();
    button('images').click();
    button('src').click();
    await vi.waitFor(() => expect(rows()).toContain('  TODO.md'));
    // The images are listed, to be dragged into a document; the PDF and the archive are not.
    expect(rows()).toEqual([
      'README.md',
      'docs/',
      '  design.md',
      '  format.md',
      '  images/',
      '    logo.png',
      'src/',
      '  TODO.md',
    ]);
    expect(button('images').getAttribute('aria-expanded')).toBe('true');
  });

  it('drags an image into a document with the pointer, by its path, and never opens it (#1198)', async () => {
    const over = vi.fn();
    const drop = vi.fn();
    const leave = vi.fn();
    const { sidebar, button, openFile, allowDocument } = setUp(repoTree(), {
      imageDrag: { over, drop, leave },
    });
    sidebar.setDocument({ path: '/repo/docs/design.md', root: REPO });
    sidebar.setOpen(true);
    await sidebar.refresh();
    button('images').click();
    await vi.waitFor(() => expect(button('logo.png')).toBeTruthy());
    const logo = button('logo.png');
    expect(logo.title).toMatch(/drag/i);
    // No HTML drag: the app's web view delivers none to the page.
    expect(logo.draggable).toBeFalsy();
    const pointer = (type: string, x: number, y: number, target: EventTarget = window) =>
      target.dispatchEvent(
        new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 }),
      );
    // A press that moves a pixel is no drag.
    pointer('pointerdown', 10, 10, logo);
    pointer('pointermove', 11, 10);
    expect(over).not.toHaveBeenCalled();
    expect(document.querySelector('.rl-sidebar-drag')).toBeNull();
    pointer('pointerup', 11, 10);
    expect(drop).not.toHaveBeenCalled();
    // A drag shows a label, tells the document where it is, and drops there.
    pointer('pointerdown', 10, 10, logo);
    pointer('pointermove', 60, 40);
    expect(document.querySelector('.rl-sidebar-drag')?.textContent).toBe('logo.png');
    expect(over).toHaveBeenLastCalledWith({ x: 60, y: 40 });
    pointer('pointerup', 300, 200);
    expect(drop).toHaveBeenCalledWith({ x: 300, y: 200 }, '/repo/docs/images/logo.png');
    expect(document.querySelector('.rl-sidebar-drag')).toBeNull();
    // Escape gives a drag up.
    pointer('pointerdown', 10, 10, logo);
    pointer('pointermove', 60, 40);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(leave).toHaveBeenCalled();
    pointer('pointerup', 300, 200);
    expect(drop).toHaveBeenCalledTimes(1);
    logo.click();
    expect(allowDocument).not.toHaveBeenCalled();
    expect(openFile).not.toHaveBeenCalled();
    // A document is no drag.
    pointer('pointerdown', 10, 10, button('design.md'));
    pointer('pointermove', 60, 40);
    expect(document.querySelector('.rl-sidebar-drag')).toBeNull();
  });

  it('opens an image in Preview on a double-click, through the app, and still drags it (#1393)', async () => {
    const drop = vi.fn();
    const { sidebar, button, openDefault, openFile, notice } = setUp(repoTree(), {
      imageDrag: { over: vi.fn(), drop, leave: vi.fn() },
    });
    sidebar.setDocument({ path: '/repo/docs/design.md', root: REPO });
    sidebar.setOpen(true);
    await sidebar.refresh();
    button('images').click();
    await vi.waitFor(() => expect(button('logo.png')).toBeTruthy());
    const logo = button('logo.png');
    expect(logo.title).toBe(
      'Drag into the document to insert it, or double-click to edit it in Preview',
    );
    const pointer = (type: string, x: number, y: number, target: EventTarget = window) =>
      target.dispatchEvent(
        new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 }),
      );
    // A double-click, as the browser sends it: two presses and clicks that go nowhere, then the
    // double-click. The app is asked to open the image, by its path, in the project shown.
    for (const detail of [1, 2]) {
      pointer('pointerdown', 10, 10, logo);
      pointer('pointerup', 10, 10);
      logo.dispatchEvent(new MouseEvent('click', { bubbles: true, detail }));
    }
    logo.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, detail: 2 }));
    expect(openDefault).toHaveBeenCalledExactlyOnceWith('/repo/docs/images/logo.png', '/repo');
    // It isn't opened as a document, and nothing was dropped.
    expect(openFile).not.toHaveBeenCalled();
    expect(drop).not.toHaveBeenCalled();
    // A drag still drops it into the document.
    pointer('pointerdown', 10, 10, logo);
    pointer('pointermove', 60, 40);
    pointer('pointerup', 300, 200);
    expect(drop).toHaveBeenCalledWith({ x: 300, y: 200 }, '/repo/docs/images/logo.png');
    expect(openDefault).toHaveBeenCalledOnce();
    // When the app says no, its line is shown.
    openDefault.mockRejectedValueOnce(new Error('Couldn’t open “logo.png”.'));
    logo.dispatchEvent(new MouseEvent('dblclick', { bubbles: true, detail: 2 }));
    await vi.waitFor(() => expect(notice).toHaveBeenCalledWith('Couldn’t open “logo.png”.'));
  });

  it('opens no document in Preview on a double-click', async () => {
    const { sidebar, button, openDefault } = setUp();
    sidebar.setDocument({ path: '/repo/docs/design.md', root: REPO });
    sidebar.setOpen(true);
    await sidebar.refresh();
    button('README.md').dispatchEvent(new MouseEvent('dblclick', { bubbles: true, detail: 2 }));
    expect(openDefault).not.toHaveBeenCalled();
  });

  it('opens Markdown here and a new window with ⌘-click', async () => {
    const { sidebar, button, openFile } = setUp();
    sidebar.setDocument({ path: '/repo/docs/design.md', root: REPO });
    sidebar.setOpen(true);
    await sidebar.refresh();
    button('README.md').click();
    await vi.waitFor(() =>
      expect(openFile).toHaveBeenLastCalledWith('/repo/README.md', { newWindow: false }),
    );
    metaClick(button('format.md'));
    await vi.waitFor(() =>
      expect(openFile).toHaveBeenLastCalledWith('/repo/docs/format.md', { newWindow: true }),
    );
    // A folder has no document to open: ⌘-click opens it in the list, as a click does.
    metaClick(button('src'));
    await Promise.resolve();
    expect(openFile).toHaveBeenCalledTimes(2);
    expect(button('src').getAttribute('aria-expanded')).toBe('true');
  });

  it('lets the window use a Markdown file before opening it, and says why when the app won’t', async () => {
    const { sidebar, button, openFile, allowDocument, notice } = setUp();
    sidebar.setDocument({ path: '/repo/docs/design.md', root: REPO });
    sidebar.setOpen(true);
    await sidebar.refresh();
    button('format.md').click();
    // The app checks it against the projects the windows show.
    expect(allowDocument).toHaveBeenLastCalledWith('/repo/docs/format.md');
    // Only once the app has said yes: the window may not read or write it before.
    expect(openFile).not.toHaveBeenCalled();
    await vi.waitFor(() =>
      expect(openFile).toHaveBeenLastCalledWith('/repo/docs/format.md', { newWindow: false }),
    );

    // What went wrong is one line, and nothing opens.
    allowDocument.mockRejectedValueOnce('“README.md” is outside this folder.');
    button('README.md').click();
    await vi.waitFor(() =>
      expect(notice).toHaveBeenLastCalledWith('“README.md” is outside this folder.'),
    );
    allowDocument.mockRejectedValueOnce(new Error('no'));
    metaClick(button('README.md'));
    await vi.waitFor(() => expect(notice).toHaveBeenLastCalledWith('Couldn’t open “README.md”.'));
    expect(openFile).toHaveBeenCalledTimes(1);
  });

  it('opens a plain text file as it opens Markdown, once the app lets the window use it', async () => {
    const { sidebar, button, openFile, allowDocument } = setUp({
      '/repo': ['README.md', 'notes.txt'],
    });
    sidebar.setDocument({ path: '/repo/README.md', root: REPO });
    sidebar.setOpen(true);
    await sidebar.refresh();
    button('notes.txt').click();
    expect(allowDocument).toHaveBeenLastCalledWith('/repo/notes.txt');
    expect(openFile).not.toHaveBeenCalled();
    await vi.waitFor(() =>
      expect(openFile).toHaveBeenLastCalledWith('/repo/notes.txt', { newWindow: false }),
    );
    metaClick(button('notes.txt'));
    await vi.waitFor(() =>
      expect(openFile).toHaveBeenLastCalledWith('/repo/notes.txt', { newWindow: true }),
    );
    expect(allowDocument).toHaveBeenCalledTimes(2);
  });

  it('opens only the last file chosen, while the app is still allowing an earlier one', async () => {
    const { sidebar, button, openFile, allowDocument, notice } = setUp();
    sidebar.setDocument({ path: '/repo/docs/design.md', root: REPO });
    sidebar.setOpen(true);
    await sidebar.refresh();
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

    let allowFirst = () => {};
    allowDocument.mockImplementationOnce(
      () => new Promise<void>((resolve) => (allowFirst = resolve)),
    );
    button('format.md').click();
    button('README.md').click();
    await vi.waitFor(() =>
      expect(openFile).toHaveBeenLastCalledWith('/repo/README.md', { newWindow: false }),
    );
    allowFirst();
    await settle();
    expect(openFile).toHaveBeenCalledTimes(1);

    // A refusal that comes after another file was chosen says nothing either.
    let refuseFirst: (error: unknown) => void = () => {};
    allowDocument.mockImplementationOnce(
      () => new Promise<void>((_, reject) => (refuseFirst = reject)),
    );
    button('format.md').click();
    button('README.md').click();
    await vi.waitFor(() =>
      expect(openFile).toHaveBeenLastCalledWith('/repo/README.md', { newWindow: false }),
    );
    refuseFirst(new Error('late'));
    await settle();
    expect(notice).not.toHaveBeenCalled();
    expect(openFile).toHaveBeenCalledTimes(2);
  });

  it('reads the document’s folder again when a file saved into it becomes the document', async () => {
    const { sidebar, rows, button, tree, list } = setUp();
    sidebar.setDocument({ path: '/repo/docs/design.md', root: REPO });
    sidebar.setOpen(true);
    await sidebar.refresh();
    // Save As into the folder in view: the file is there before the window's focus comes back.
    tree['/repo/docs']?.push('plan.md');
    list.mockClear();
    sidebar.setDocument({ path: '/repo/docs/plan.md', root: REPO });
    await vi.waitFor(() => expect(rows()).toContain('  plan.md'));
    expect(button('plan.md').getAttribute('aria-current')).toBe('page');
    expect(list.mock.calls.map(([folder]) => folder)).toEqual(['/repo/docs']);
  });

  it('shows nothing for a document in the disk’s root', async () => {
    const { sidebar, rows, label, list } = setUp({ '/': ['Users/', 'plan.md'] });
    sidebar.setDocument({ path: '/plan.md', root: { folder: '/', isRepo: false, tooBroad: true } });
    sidebar.setOpen(true);
    await sidebar.refresh();
    expect(list).not.toHaveBeenCalled();
    expect(rows()).toEqual([expect.stringContaining('opens on its own')]);
    expect(label()).toBe('');
  });

  it('opens a new window instead of replacing the document while a run is live', async () => {
    let live = true;
    const { sidebar, button, openFile } = setUp(repoTree(), { isRunLive: () => live });
    sidebar.setDocument({ path: '/repo/docs/design.md', root: REPO });
    sidebar.setOpen(true);
    await sidebar.refresh();
    button('README.md').click();
    await vi.waitFor(() =>
      expect(openFile).toHaveBeenLastCalledWith('/repo/README.md', { newWindow: true }),
    );
    live = false;
    button('README.md').click();
    await vi.waitFor(() =>
      expect(openFile).toHaveBeenLastCalledWith('/repo/README.md', { newWindow: false }),
    );
  });

  it('says so when a folder can’t be read, and asks to save an untitled document', async () => {
    const { sidebar, rows } = setUp({ '/repo': ['docs/'] });
    sidebar.setDocument({ path: '/repo/docs/design.md', root: REPO });
    sidebar.setOpen(true);
    await sidebar.refresh();
    expect(rows()).toEqual(['docs/', '  This folder can’t be read.']);
    sidebar.setDocument(null);
    await sidebar.refresh();
    expect(rows()).toEqual(['Save the document to see its folder here.']);
  });
});

describe('the sidebar’s chat view and foot (#1194)', () => {
  const withChat = (more: Partial<SidebarOptions> = {}) => {
    const chat = document.createElement('section');
    const made = setUp(repoTree(), { chat, ...more });
    const tab = (name: string) =>
      [...made.container.querySelectorAll<HTMLElement>('[role=tab]')].find(
        (found) => found.textContent === name,
      )!;
    return { ...made, chat, tab };
  };

  it('has only the file list without a chat panel, and no foot', () => {
    const { container } = setUp();
    expect(container.querySelector('[role=tablist]')).toBeNull();
    expect(container.querySelector('.rl-sidebar-foot')).toBeNull();
  });

  it('switches between the files and the chat, and says which tab is selected', () => {
    const onView = vi.fn();
    const { chat, tab, sidebar, container } = withChat({ onView });
    const files = container.querySelector<HTMLElement>('.rl-sidebar-list')!;
    expect(sidebar.view).toBe('files');
    expect(chat.hidden).toBe(true);
    expect(tab('Files').getAttribute('aria-selected')).toBe('true');
    tab('Chat').click();
    expect(sidebar.view).toBe('chat');
    expect(chat.hidden).toBe(false);
    expect(files.hidden).toBe(true);
    expect(tab('Chat').getAttribute('aria-selected')).toBe('true');
    expect(onView).toHaveBeenLastCalledWith('chat');
    sidebar.setView('files');
    expect(chat.hidden).toBe(true);
    expect(files.hidden).toBe(false);
  });

  it('is named Sidebar, as the menu bar calls it: it holds the files and the chat (#1892)', () => {
    const { container } = withChat();
    expect(container.querySelector('.rl-sidebar')?.getAttribute('aria-label')).toBe('Sidebar');
  });

  it('names each panel the tab shows, and each tab its panel', () => {
    const { chat, tab, container } = withChat();
    const files = container.querySelector<HTMLElement>('.rl-sidebar-list')!;
    for (const [name, panel] of [
      ['Files', files],
      ['Chat', chat],
    ] as const) {
      expect(panel.getAttribute('role')).toBe('tabpanel');
      expect(tab(name).getAttribute('aria-controls')).toBe(panel.id);
      expect(panel.getAttribute('aria-labelledby')).toBe(tab(name).id);
    }
  });

  it('moves between the tabs with the arrow keys', () => {
    const { tab, sidebar } = withChat();
    tab('Files').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }));
    expect(sidebar.view).toBe('chat');
    tab('Chat').dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    expect(sidebar.view).toBe('files');
  });

  it('has a foot with the person’s name, Preferences and the problem report', () => {
    const settings = vi.fn();
    const report = vi.fn();
    let name = 'Ada Lovelace';
    const { container, sidebar } = withChat({ foot: { name: () => name, settings, report } });
    const foot = container.querySelector<HTMLElement>('.rl-sidebar-foot')!;
    expect(foot.textContent).toContain('Ada Lovelace');
    expect(foot.querySelector('.rl-sidebar-foot-initial')?.textContent).toBe('A');
    foot.querySelector<HTMLElement>('.rl-sidebar-foot-name')!.click();
    foot.querySelector<HTMLElement>('[aria-label="Preferences"]')!.click();
    expect(settings).toHaveBeenCalledTimes(2);
    foot.querySelector<HTMLElement>('[aria-label="Report a problem"]')!.click();
    expect(report).toHaveBeenCalledOnce();
    name = 'Grace Hopper';
    sidebar.refreshFoot();
    expect(foot.textContent).toContain('Grace Hopper');
  });
});
