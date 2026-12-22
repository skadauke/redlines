import { configDefaults, defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Tests sit next to the code they test and run in Node. A test file that needs a DOM starts
    // with a `@vitest-environment happy-dom` comment.
    include: [
      '{apps,packages,plugins}/*/src/**/*.test.ts',
      // The Quick Look renderer, a package inside the desktop app (apps/desktop/quicklook).
      'apps/desktop/quicklook/src/**/*.test.ts',
      // Which journeys a pull request runs (apps/desktop/journeys).
      'apps/desktop/journeys/src/**/*.test.ts',
      // The repository's own scripts (scripts/), such as an Epic's scorecard.
      'scripts/*.test.ts',
    ],
    // A stylesheet imported as text (`file.css?raw`, as the Quick Look renderer does) is its text.
    // Vitest otherwise blanks every stylesheet.
    css: { include: /\.css\?raw$/ },
    // A change to CI's workflows runs every test in a pull request's run (`--changed`), as it sets
    // every flag of the run's other jobs (ci.yml, `changes`).
    forceRerunTriggers: [...configDefaults.forceRerunTriggers, '**/.github/workflows/**'],
    // The timing job records every reading of a test with its bound (scripts/cost-readings.ts),
    // for the summary of its run.
    setupFiles: process.env['REDLINES_COST_REPORT'] ? ['scripts/cost-readings.ts'] : [],
  },
});
