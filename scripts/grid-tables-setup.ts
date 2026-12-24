// Every test file runs with the fitting of grid tables registered, as the command line and the app
// with a pandoc file open have it (#2237): the library never imports it, so a test that wants the
// slot empty takes it away itself (`useGridTables(null)`, as grid-guard.test.ts does).
import { gridFitting } from '../packages/format/src/grid-fit.ts';
import { useGridTables } from '../packages/format/src/grid-table.ts';

useGridTables(gridFitting);
