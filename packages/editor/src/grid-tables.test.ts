// @vitest-environment happy-dom
// The fitting of grid tables is loaded the first time a pandoc document opens, through the host's
// `gridTables`, and never for a .md file or a host that passes none (#2237).
import { GRID_LOADING, gridTablesLoading, trackedEdits, useGridTables } from '@redlines/format';
import type { GridFitting } from '@redlines/format';
import { gridFitting } from '@redlines/format/grid-fit';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EditorOptions } from './api.ts';
import { GRID_WAIT_MS } from './grid-tables.ts';
import { createEditor, type Editor } from './index.ts';

const ada = { handle: 'ada', name: 'Ada' };
const QMD = '+---+---+\n| a | b |\n+---+---+\n';
const editors: Editor[] = [];

function open(options: Partial<EditorOptions>): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, { doc: QMD, author: ada, ...options });
  editors.push(editor);
  return editor;
}

/** A loader of the fitting, counted, which answers when it is let go. */
function loader() {
  let answer: (fitting: GridFitting) => void = () => {};
  const load = vi.fn(() => new Promise<GridFitting>((done) => (answer = done)));
  return { load, answer: () => answer(gridFitting) };
}

describe('the fitting of grid tables, loaded when a pandoc document opens (#2237)', () => {
  beforeEach(() => void useGridTables(null));
  afterEach(() => {
    for (const editor of editors.splice(0)) editor.destroy();
    document.body.replaceChildren();
    useGridTables(gridFitting);
    gridTablesLoading(false);
    vi.useRealTimers();
  });

  // A cell made wider than its column: only the fitting can write it.
  const widen = () =>
    trackedEdits(QMD, [{ from: 12, to: 12, insert: 'wider' }], {
      author: ada,
      time: '2026-12-24T09:00Z',
      dialect: 'pandoc',
    });

  it('says an edit in a table is loading while the fitting loads, and writes it once it has come', async () => {
    const { load, answer } = loader();
    const editor = open({ gridTables: load, dialect: 'pandoc' });
    expect(widen).toThrow(GRID_LOADING);
    answer();
    await editor.prepare('pandoc');
    expect(widen).not.toThrow();
  });

  it('shows a pandoc file after a time where the load never answers, and says so on the console', async () => {
    vi.useFakeTimers();
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const load = vi.fn(() => new Promise<GridFitting>(() => {}));
    const editor = open({ gridTables: load, dialect: 'pandoc' });
    let shown = false;
    void editor.prepare('pandoc').then(() => (shown = true));
    await vi.advanceTimersByTimeAsync(GRID_WAIT_MS - 1);
    expect(shown).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(shown).toBe(true);
    expect(error).toHaveBeenCalled();
    // Still loading: an edit in a table says so.
    expect(widen).toThrow(GRID_LOADING);
    error.mockRestore();
  });

  it('a .md file loads nothing; a .qmd file loads it once, for every editor of the page', async () => {
    const { load, answer } = loader();
    const md = open({ gridTables: load });
    expect(load).not.toHaveBeenCalled();
    await md.prepare('gfm');
    expect(load).not.toHaveBeenCalled();
    md.setDoc(QMD, 'markdown', 'pandoc');
    open({ gridTables: load, dialect: 'pandoc' });
    expect(load).toHaveBeenCalledTimes(1);
    const ready = md.prepare('pandoc');
    expect(useGridTables(null), 'not before it has come').toBeNull();
    answer();
    await ready;
    expect(useGridTables(gridFitting), 'registered').toBe(gridFitting);
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('a rename to .qmd loads it', async () => {
    const { load, answer } = loader();
    const editor = open({ gridTables: load });
    editor.setKind('markdown', 'pandoc');
    expect(load).toHaveBeenCalledTimes(1);
    answer();
    await editor.prepare('pandoc');
    expect(useGridTables(gridFitting)).toBe(gridFitting);
  });

  it('a load that fails is said and tried again', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const load = vi
      .fn<() => Promise<GridFitting>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(gridFitting);
    const editor = open({ gridTables: load, dialect: 'pandoc' });
    await editor.prepare('pandoc');
    expect(error).toHaveBeenCalled();
    await editor.prepare('pandoc');
    expect(load).toHaveBeenCalledTimes(2);
    expect(useGridTables(gridFitting)).toBe(gridFitting);
    error.mockRestore();
  });

  it('a host that passes none loads nothing, and prepare resolves at once', async () => {
    const editor = open({ dialect: 'pandoc' });
    await editor.prepare('pandoc');
    expect(useGridTables(null)).toBeNull();
  });
});
