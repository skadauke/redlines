import { describe, expect, it, vi } from 'vitest';
import { createFileHistory, HISTORY_MOST, type FileHistory } from './file-history.ts';

/** A window: the document it shows, and a history that follows it as main.ts's does. */
function windowWith(options: { missing?: string[]; refuse?: string[]; newWindow?: boolean } = {}) {
  const missing = new Set(options.missing ?? []);
  const refuse = new Set(options.refuse ?? []);
  let generation = 0;
  let path: string | null = null;
  let place = 0;
  const restored: number[] = [];
  const opened: string[] = [];
  const inNewWindow: string[] = [];
  const changes = vi.fn();
  const history: FileHistory<number> = createFileHistory<number>({
    open: (file) => {
      opened.push(file);
      // A file that is gone, or a question about unsaved edits answered Cancel: nothing opens.
      if (!missing.has(file) && !refuse.has(file)) show(file);
      return Promise.resolve();
    },
    exists: (file) => Promise.resolve(!missing.has(file)),
    opensElsewhere: () => options.newWindow === true,
    openInNewWindow: (file) => void inNewWindow.push(file),
    onChange: changes,
  });
  /** Another document takes the window, as `DocumentController.#load` has it. */
  function show(file: string | null) {
    history.leaving(place);
    generation++;
    path = file;
    place = 0;
    const back = history.shows(path, generation);
    if (back !== null) {
      place = back;
      restored.push(back);
    }
  }
  return {
    history,
    show,
    /** The same document under another name: Save As, Rename, Move To. */
    rename: (file: string) => {
      path = file;
      history.shows(path, generation);
    },
    at: (where: number) => {
      place = where;
    },
    get path() {
      return path;
    },
    get place() {
      return place;
    },
    restored,
    opened,
    inNewWindow,
    missing,
    refuse,
    changes,
  };
}

describe('the history of the files a window has shown (#1865)', () => {
  it('has nowhere to go in a new window, or with one file', () => {
    const win = windowWith();
    expect(win.history.canGoBack).toBe(false);
    expect(win.history.canGoForward).toBe(false);
    win.show('a.md');
    expect(win.history.canGoBack).toBe(false);
    expect(win.history.canGoForward).toBe(false);
  });

  it('goes back to the file shown before, and forward again', async () => {
    const win = windowWith();
    win.show('a.md');
    win.show('b.md');
    win.show('c.md');
    expect(win.history.canGoBack).toBe(true);
    expect(win.history.canGoForward).toBe(false);
    await win.history.back();
    expect(win.path).toBe('b.md');
    await win.history.back();
    expect(win.path).toBe('a.md');
    expect(win.history.canGoBack).toBe(false);
    expect(win.history.canGoForward).toBe(true);
    await win.history.forward();
    await win.history.forward();
    expect(win.path).toBe('c.md');
    expect(win.history.canGoForward).toBe(false);
  });

  it('says which file Back and Forward go to, for the menu to name (#2341)', async () => {
    const win = windowWith();
    expect([win.history.backPath, win.history.forwardPath]).toEqual([null, null]);
    win.show('a.md');
    win.show('b.md');
    win.show('c.md');
    expect([win.history.backPath, win.history.forwardPath]).toEqual(['b.md', null]);
    await win.history.back();
    expect([win.history.backPath, win.history.forwardPath]).toEqual(['a.md', 'c.md']);
    await win.history.back();
    expect([win.history.backPath, win.history.forwardPath]).toEqual([null, 'b.md']);
  });

  it('does nothing where there is nowhere to go', async () => {
    const win = windowWith();
    win.show('a.md');
    await win.history.back();
    await win.history.forward();
    expect(win.opened).toEqual([]);
    expect(win.path).toBe('a.md');
  });

  it('drops what was ahead when a file opens from the middle', async () => {
    const win = windowWith();
    win.show('a.md');
    win.show('b.md');
    win.show('c.md');
    await win.history.back();
    await win.history.back();
    win.show('d.md');
    expect(win.history.canGoForward).toBe(false);
    await win.history.back();
    expect(win.path).toBe('a.md');
    await win.history.forward();
    expect(win.path).toBe('d.md');
  });

  it('keeps one step for a file opened again while it shows', async () => {
    const win = windowWith();
    win.show('a.md');
    win.show('b.md');
    win.show('b.md');
    await win.history.back();
    expect(win.path).toBe('a.md');
    expect(win.history.canGoBack).toBe(false);
  });

  it('brings back the place each file was left at', async () => {
    const win = windowWith();
    win.show('a.md');
    win.at(40);
    win.show('b.md');
    win.at(7);
    await win.history.back();
    expect(win.place).toBe(40);
    win.at(55);
    await win.history.forward();
    expect(win.place).toBe(7);
    await win.history.back();
    expect(win.place).toBe(55);
    expect(win.restored).toEqual([40, 7, 55]);
  });

  it('starts a file opened anew at its top, though the window has shown it', () => {
    const win = windowWith();
    win.show('a.md');
    win.at(40);
    win.show('b.md');
    win.show('a.md');
    expect(win.place).toBe(0);
    expect(win.restored).toEqual([]);
  });

  it('follows a file that takes another name', async () => {
    const win = windowWith();
    win.show('a.md');
    win.show('b.md');
    win.rename('renamed.md');
    win.show('c.md');
    await win.history.back();
    expect(win.opened).toEqual(['renamed.md']);
    await win.history.back();
    expect(win.path).toBe('a.md');
  });

  it('leaves a document with no file out, and goes back from it to the file before', async () => {
    const win = windowWith();
    win.show('a.md');
    win.show('b.md');
    await win.history.back();
    win.at(12);
    // An untitled document in the window: what was ahead is dropped, as for any other.
    win.show(null);
    expect(win.history.canGoForward).toBe(false);
    expect(win.history.canGoBack).toBe(true);
    await win.history.back();
    expect(win.path).toBe('a.md');
    expect(win.place).toBe(12);
    expect(win.history.canGoBack).toBe(false);
  });

  it('makes a step of an untitled document once it is saved', async () => {
    const win = windowWith();
    win.show('a.md');
    win.show(null);
    win.rename('new.md');
    expect(win.history.canGoBack).toBe(true);
    await win.history.back();
    expect(win.path).toBe('a.md');
    await win.history.forward();
    expect(win.path).toBe('new.md');
  });

  it('stays where it is when the question about unsaved edits is cancelled', async () => {
    const win = windowWith();
    win.show('a.md');
    win.show('b.md');
    win.refuse.add('a.md');
    await win.history.back();
    expect(win.path).toBe('b.md');
    expect(win.history.canGoBack).toBe(true);
    win.refuse.clear();
    await win.history.back();
    expect(win.path).toBe('a.md');
  });

  it('forgets a file that is gone, and goes on to the one before it at the next Back', async () => {
    const win = windowWith();
    win.show('a.md');
    win.show('b.md');
    win.show('c.md');
    win.missing.add('b.md');
    await win.history.back();
    // The window says it couldn't open it (the controller's notice), and stays.
    expect(win.path).toBe('c.md');
    expect(win.opened).toEqual(['b.md']);
    await win.history.back();
    expect(win.path).toBe('a.md');
    await win.history.forward();
    expect(win.path).toBe('c.md');
  });

  it('joins the two steps of one file that a gone file stood between', async () => {
    const win = windowWith();
    win.show('a.md');
    win.show('b.md');
    win.show('a.md');
    win.missing.add('b.md');
    await win.history.back();
    expect(win.path).toBe('a.md');
    expect(win.history.canGoBack).toBe(false);
    expect(win.history.canGoForward).toBe(false);
  });

  it('opens the file in a new window while this one must keep its document', async () => {
    const win = windowWith({ newWindow: true });
    win.show('a.md');
    win.show('b.md');
    await win.history.back();
    expect(win.inNewWindow).toEqual(['a.md']);
    expect(win.opened).toEqual([]);
    expect(win.path).toBe('b.md');
    expect(win.history.canGoBack).toBe(true);
  });

  it('takes one step at a time: a second press waits for the first', async () => {
    const win = windowWith();
    win.show('a.md');
    win.show('b.md');
    win.show('c.md');
    const first = win.history.back();
    const second = win.history.back();
    await Promise.all([first, second]);
    expect(win.opened).toEqual(['b.md']);
    expect(win.path).toBe('b.md');
  });

  it('says when what Back and Forward can do has changed', async () => {
    const win = windowWith();
    win.show('a.md');
    win.show('b.md');
    win.changes.mockClear();
    win.missing.add('a.md');
    await win.history.back();
    expect(win.changes).toHaveBeenCalled();
    expect(win.history.canGoBack).toBe(false);
  });

  it('keeps the newest steps of a long history', async () => {
    const win = windowWith();
    for (let i = 0; i < HISTORY_MOST + 5; i++) win.show(`${i}.md`);
    let steps = 0;
    while (win.history.canGoBack) {
      await win.history.back();
      steps++;
    }
    expect(steps).toBe(HISTORY_MOST - 1);
    expect(win.path).toBe('5.md');
  });
});
