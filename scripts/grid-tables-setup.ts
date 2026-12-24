// Every test file runs with the fitting of grid tables registered, as the command line and the app
// with a pandoc file open have it (#2237): the library never imports it, so a test that wants the
// slot empty takes it away itself (`useGridTables(null)`, as grid-guard.test.ts does). It is
// imported once the test file's own imports are done, so that a module the file mocks
// (`vi.mock`) is mocked for the format library too.
import { beforeAll } from 'vitest';

beforeAll(async () => {
  const [{ gridFitting }, { useGridTables }] = await Promise.all([
    import('../packages/format/src/grid-fit.ts'),
    import('../packages/format/src/grid-table.ts'),
  ]);
  useGridTables(gridFitting);
});
