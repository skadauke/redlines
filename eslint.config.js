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
  'packages/format/src/track.ts': 34,
  'packages/format/src/formatting.ts': 21,
  'packages/format/src/ledger-write.ts': 13,
  'packages/format/src/table-widen.ts': 5,
  'packages/format/src/widen.ts': 3,
  'packages/editor/src/tracked/typing.ts': 2,
  'packages/format/src/agent.ts': 2,
  'packages/format/src/own-sub-again.ts': 2,
};
const LONG_SPREAD_HELD = Object.keys(LONG_SPREADS);

/** A spread of anything but an array literal that spreads nothing: `...xs`, `...[...xs]`. */
const SPREAD = 'SpreadElement:not([argument.type="ArrayExpression"])';
const SPREAD_INSIDE = 'SpreadElement > ArrayExpression > SpreadElement';
/** A member call by its name, written `a.name(...)`, `a['name'](...)` or ``a[`name`](...)``. */
const named = (/** @type {string} */ names) =>
  `:matches([callee.property.name=/^(${names})$/], [callee.property.value=/^(${names})$/], [callee.property.quasis.0.value.cooked=/^(${names})$/])`;
/** A call on `Math` or `String`, or on `globalThis.Math` and the like. */
const on = (/** @type {string} */ object) =>
  `:matches([callee.object.name="${object}"], [callee.object.property.name="${object}"])`;
/** Every name a spread may not be passed to, bare or as a member. */
const NAMES = 'push|unshift|splice|concat|min|max|fromCharCode|fromCodePoint|of';
/** A function called through `call`, `apply` or `bind` on one of `NAMES`, in any spelling. */
const through = (/** @type {string} */ how) =>
  `CallExpression${named(how)}[callee.object.type="MemberExpression"]:matches([callee.object.property.name=/^(${NAMES})$/], [callee.object.property.value=/^(${NAMES})$/], [callee.object.property.quasis.0.value.cooked=/^(${NAMES})$/])`;
const many = 'A spread passes each item as an argument, and a long array overflows the stack';

/**
 * The calls that pass an array's items as arguments (#2258), each spelling of them: a spread into
 * `push`, `unshift`, `splice`, `concat`, `Math.min` or `Math.max`, `String.fromCharCode` or
 * `fromCodePoint`, `new Array` or `Array.of`, by a name in quotes or a template's too, on
 * `globalThis.Math` as well, a `min`, `max`, `fromCharCode` or `fromCodePoint` taken out of its
 * object (`const { max } = Math`), and through `call` or `bind`; and the same by `apply` or
 * `Reflect.apply`. A literal array that spreads nothing is bounded and allowed; one that spreads is
 * not. `scripts/long-spreads.test.ts` runs each spelling through these rules.
 */
export const LONG_SPREAD_RULES = /** @type {[string, string][]} */ ([
  ['push|unshift', 'use pushAll (many.ts)'],
  ['splice|concat', 'use pushAll (many.ts), or a loop'],
])
  .flatMap(([names, use]) =>
    [SPREAD, SPREAD_INSIDE].map((spread) => ({
      selector: `CallExpression${named(names)} > ${spread}`,
      message: `${many}: ${use}.`,
    })),
  )
  .concat(
    /** @type {[string, string][]} */ ([
      [`CallExpression${on('Math')}${named('min|max')}`, 'use minOf or maxOf (many.ts)'],
      [
        `CallExpression${on('String')}${named('fromCharCode|fromCodePoint')}`,
        'build the string in a loop or in chunks',
      ],
      [
        'CallExpression[callee.name=/^(min|max|fromCharCode|fromCodePoint)$/]',
        'use minOf or maxOf (many.ts), or build the string in a loop',
      ],
      [through('call|bind'), 'use pushAll, minOf or maxOf (many.ts), or a loop'],
      ['NewExpression[callee.name="Array"]', 'use Array.from or a loop'],
      [`CallExpression[callee.object.name="Array"]${named('of')}`, 'use Array.from or a loop'],
    ]).flatMap(([call, use]) =>
      [SPREAD, SPREAD_INSIDE].map((spread) => ({
        selector: `${call} > ${spread}`,
        message: `${many}: ${use}.`,
      })),
    ),
    {
      selector: through('apply'),
      message: `\`apply\` passes each item as an argument, and a long array overflows the stack: use pushAll, minOf or maxOf (many.ts), or a loop.`,
    },
    {
      selector: `CallExpression[callee.object.name="Reflect"]${named('apply|construct')}`,
      message: `\`Reflect.apply\` and \`Reflect.construct\` pass each item as an argument, and a long array overflows the stack: use pushAll, minOf or maxOf (many.ts), or a loop.`,
    },
  );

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
        ...LONG_SPREAD_RULES,
      ],
    },
  },
);
