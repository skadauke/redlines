// The fitting of edits to grid tables (#2237), which the format library leaves to its host: loaded
// the first time a pandoc document opens, through the host's `gridTables`, and registered for the
// page, never taken away (the library's slot is one for every editor of the page).

import { useGridTables } from '@redlines/format';
import type { GridFitting } from '@redlines/format';
import type { MarkdownDialect } from './api.ts';

/** The load under way or done, by loader, so that two editors of one page load it once. */
const loads = new WeakMap<() => Promise<GridFitting>, Promise<void>>();

/**
 * Loads and registers the fitting where `dialect` is pandoc's and `load` is given. Resolves once
 * it is registered, or at once where nothing is loaded; never rejects: a load that fails is said
 * on the console and tried again the next time, and meanwhile an edit in a table is written as it
 * is where the table keeps its cells, and refused otherwise.
 */
export function prepareDialect(
  dialect: MarkdownDialect,
  load: (() => Promise<GridFitting>) | undefined,
): Promise<void> {
  if (dialect !== 'pandoc' || !load) return Promise.resolve();
  const known = loads.get(load);
  if (known) return known;
  const loading = load().then(
    (fitting) => void useGridTables(fitting),
    (error: unknown) => {
      loads.delete(load);
      console.error('Could not load the fitting of grid tables', error);
    },
  );
  loads.set(load, loading);
  return loading;
}
