import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import tseslint from 'typescript-eslint';

/**
 * Files that still spread arrays into `push`, `Math.min` or `Math.max` (#2258), each with how many
 * such calls it has. Open pull requests hold them: each is converted, and taken off this list, by
 * the second pull request of #2258. The list only shrinks: `scripts/long-spreads.test.ts` holds each
 * file to its count here, and fails when a file has none left and is still listed.
 */
export const LONG_SPREADS = {
  'packages/format/src/track.ts': 36,
  'packages/format/src/formatting.ts': 21,
  'packages/format/src/ledger-write.ts': 13,
  'packages/format/src/table-widen.ts': 5,
  'packages/format/src/widen.ts': 3,
  'packages/editor/src/tracked/typing.ts': 2,
  'packages/format/src/agent.ts': 2,
  'packages/format/src/own-sub-again.ts': 2,
};
const LONG_SPREAD_HELD = Object.keys(LONG_SPREADS);

export default defineConfig(
  // Code and config only: the docs are prose, and the website has its own tooling.
  globalIgnores([
    'docs/',
    'website/',
    '**/dist/',
    '**/coverage/',
    'apps/desktop/src-tauri/target/',
    'apps/desktop/src-tauri/gen/',
    'apps/desktop/src-tauri/permissions/',
    'apps/desktop/redlines/bundle/',
    // Upstream's source, as its author formats it (packages/collab/src/vendor/README.md)
    'packages/collab/src/vendor/collab.ts',
    'packages/collab/src/vendor/upstream.ts',
    'apps/desktop/redlines/target/',
    'apps/desktop/quicklook/build/',
  ]),
  js.configs.recommended,
  tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        // Each file is checked with the nearest tsconfig.json.
        projectService: true,
        tsconfigRootDir: import.meta.dirname,
      },
    },
  },
  {
    // Shared code, and the two embeds that bundle it, run in any host (the desktop app, a React component, an editor extension), so
    // it never reaches for Tauri. Anything host-specific arrives through a `Host` capability.
    files: [
      'packages/**/*.{ts,tsx}',
      'plugins/**/*.{ts,tsx}',
      'apps/embed-smoke/**/*.ts',
      'apps/website-embed/**/*.ts',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            {
              group: ['@tauri-apps/*'],
              message: 'Shared code does not import Tauri. Use a Host capability instead.',
            },
          ],
        },
      ],
      // The same ban for `import('@tauri-apps/...')`, which the rule above does not see.
      'no-restricted-syntax': [
        'error',
        {
          selector: 'ImportExpression[source.value=/^@tauri-apps/]',
          message: 'Shared code does not import Tauri. Use a Host capability instead.',
        },
      ],
    },
  },
  {
    // A call that spreads an array as long as a document passes each item as an argument, and a
    // few hundred thousand of them overflow the stack (#2258): `pushAll`, `minOf` and `maxOf`
    // (`many.ts`) take any length. A spread of a literal array is bounded, and allowed.
    files: ['packages/editor/src/**/*.ts', 'packages/format/src/**/*.ts'],
    ignores: ['**/*.test.ts', ...LONG_SPREAD_HELD],
    rules: {
      // Flat config replaces a rule's options: the Tauri selector above is repeated here.
      'no-restricted-syntax': [
        'error',
        {
          selector: 'ImportExpression[source.value=/^@tauri-apps/]',
          message: 'Shared code does not import Tauri. Use a Host capability instead.',
        },
        {
          selector:
            'CallExpression[callee.property.name=/^(push|unshift)$/] > SpreadElement:not([argument.type="ArrayExpression"])',
          message:
            'A spread passes each item as an argument, and a long array overflows the stack: use pushAll (many.ts).',
        },
        {
          selector:
            'CallExpression[callee.object.name="Math"][callee.property.name=/^(min|max)$/] > SpreadElement:not([argument.type="ArrayExpression"])',
          message:
            'A spread passes each item as an argument, and a long array overflows the stack: use minOf or maxOf (many.ts).',
        },
      ],
    },
  },
);
