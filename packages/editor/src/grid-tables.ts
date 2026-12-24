// The fitting of edits to grid tables (#2237), which the format library leaves to its host: loaded
// the first time a pandoc document opens, through the host's `gridTables`, and registered for the
// page, never taken away (the library's slot is one for every editor of the page).

import { gridTablesLoading, useGridTables } from '@redlines/format';
import type { GridFitting } from '@redlines/format';
import type { MarkdownDialect } from './api.ts';

/** How long a pandoc file waits for the fitting before it is shown all the same. */
export const GRID_WAIT_MS = 5000;

/** The load under way or done, by loader, so that two editors of one page load it once. */
const loads = new WeakMap<() => Promise<GridFitting>, Promise<void>>();

/**
 * Loads and registers the fitting where `dialect` is pandoc's and `load` is given. Resolves once
 * it is registered, or at once where nothing is loaded, or after `GRID_WAIT_MS` where the load
 * hasn't answered (said on the console; the load goes on); never rejects: a load that fails is
 * said on the console and tried again the next time. Until it is registered, an edit in a table is
 * written as it is where the table keeps its cells, and refused otherwise, in words that say it is
 * loading while it is (`GRID_LOADING`).
 */
export function prepareDialect(
  dialect: MarkdownDialect,
  load: (() => Promise<GridFitting>) | undefined,
): Promise<void> {
  if (dialect !== 'pandoc' || !load) return Promise.resolve();
  const known = loads.get(load);
  if (known) return waited(known);
  gridTablesLoading(true);
  const loading = load().then(
    (fitting) => {
      useGridTables(fitting);
      gridTablesLoading(false);
    },
    (error: unknown) => {
      loads.delete(load);
      gridTablesLoading(false);
      console.error('Could not load the fitting of grid tables', error);
    },
  );
  loads.set(load, loading);
  return waited(loading);
}

/** `loading`, or what is left of it after `GRID_WAIT_MS`. */
function waited(loading: Promise<void>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      console.error(`The fitting of grid tables hasn't loaded in ${GRID_WAIT_MS / 1000} s`);
      resolve();
    }, GRID_WAIT_MS);
  });
  return Promise.race([loading, late]).finally(() => clearTimeout(timer));
}
