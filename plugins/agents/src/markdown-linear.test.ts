// @vitest-environment happy-dom
// Every pattern that draws an answer runs on text from a file (a reply's More, review of #2032),
// so none may backtrack on a long line: a line built to make one try every split is drawn in a
// time that grows with its length, not with its square or cube. Each line is drawn at 20,000 and
// at 200,000 characters, and the second may take about ten times as long as the first, never a
// hundred: a comparison of two sizes, which a busy machine slows alike, not a stopwatch.
//
// Still a timing test: drawing every line at 200,000 characters takes seconds, and a loaded CI
// runner took more than vitest's five to draw one (run 50918478206). So the comparison runs with
// REDLINES_COST set, as the other timing tests do (see packages/editor/src/blocks/cost.test.ts),
// in CI's `timing` job; an ordinary run draws each line at the short size only, in every place,
// and checks that it is drawn (and a reply's More with it), which no machine's speed can break.
import { describe, expect, it } from 'vitest';
import { renderAnswer } from './ask/render.ts';
import { renderCommentText, type CommentTextDeps } from './comment-text.ts';
import { renderMarkdown } from './markdown.ts';

/** Whether the timing tests run: REDLINES_COST, read through `globalThis` since the plugin's
 * types have no Node. */
const COST = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env[
  'REDLINES_COST'
];

const N = 200_000;
const SMALL = N / 10;

/** One line for each way a rule could be made to try every split, `n` characters long. */
function adversarial(n: number): [rule: string, text: string][] {
  /** `unit` repeated to n characters, between `start` and `end`. */
  const line = (unit: string, end = 'x', start = ''): string =>
    start + unit.repeat(Math.ceil(n / unit.length)).slice(0, n) + end;
  return [
    ['heading, spaces before its end', line(' ', 'b', '# a')],
    ['heading, closing #s and spaces', line(' #', 'x', '# a')],
    ['heading, #s alone', line('#', ' x', '###### ')],
    ['fence, spaces after it', line(' ', 'x', '```')],
    ['fence, a long language', line('a', ' x', '```')],
    ['rule, dashes', line('-', 'x')],
    ['rule, spaced dashes', line('- ', 'x')],
    ['rule, spaced stars', line('* ', 'x')],
    ['table, a near-miss rule', `a | b\n${line(' ', 'x', '| -')}`],
    ['table, a rule of many cells', `a | b\n${line('| - ', 'x')}`],
    ['table, pipes alone', `a | b\n${line('|', '-')}`],
    ['table, escaped pipes', line('\\|', '')],
    ['bullet, spaces', line(' ', 'x', '- ')],
    ['bullet, indent alone', line(' ', '')],
    ['numbered, spaces', line(' ', 'x', '1.')],
    ['quote, quote marks', line('>', 'x')],
    ['quote, spaced', line('> ', 'x')],
    ['code span, unclosed', line('`a', '')],
    ['link, unclosed words', line('[a', '')],
    ['link, words with no address', line('[a]', '')],
    ['link, unclosed address', line('[a](', '')],
    ['link, address in parentheses', line('(a', '', '[a](')],
    ['link, angle brackets', line('a', '', '[a](<')],
    ['address, parentheses', line('(a', '', 'https://a/')],
    ['address, many starts', line(' https://a', '')],
    ['bold, unclosed', line('**a', '')],
    ['bold, underscores', line('__a', '')],
    ['italic, unclosed', line('*a ', '')],
    ['italic, closed in a word', line('*a*a ', '')],
    ['italic, underscores', line('_a ', '')],
    ['citation marker, unclosed', line('[1', '')],
    ['path, slashes', line('a/', '')],
    ['path, dots', line('a.', '')],
    ['path, parents', line('../', '')],
    ['path, line numbers', line('a.ts:1', '')],
    // An address, then a long run of what ends a sentence and a character that doesn't.
    ['address, then marks', line('*', '#', 'https://a/')],
    ['address, then mixed marks', line('*_', '#', 'https://a/')],
    ['address, then full stops', line('.', 'a b', 'see https://a/b')],
  ];
}

/** The milliseconds `draw` takes. */
function timed(draw: () => void): number {
  const start = performance.now();
  draw();
  return performance.now() - start;
}

/**
 * How much longer a line ten times as long may take. Read once, it takes from two to twenty-four
 * times as long, measured: a line of many elements costs more for each as the page grows. A
 * pattern that backtracks took a hundred times as long or more (×94 for an address's closing
 * marks, and far more for the heading). Times under `FLOOR_MS` are taken as that, so that a line
 * drawn in next to no time at the small size isn't held to a fraction of it, which a busy machine
 * can't keep to.
 */
const MOST_GROWTH = 50;
const FLOOR_MS = 10;
/**
 * A long line drawn in less than this is drawn in time, whatever the short one took: the pattern
 * that backtracked took 30 s at 200,000 characters, and a quarter of a second is no freeze.
 */
const IN_TIME_MS = 250;
/** The most draws of the long line: one, and more only while the best so far looks slow. */
const TRIES = 5;

/**
 * How many times as long `draw` takes on the line at N as at N/10: the least of three draws of
 * the short one, and of up to `TRIES` of the long one, drawn again only while it looks slow. A
 * busy machine's stall, or a pause of the collector, only ever makes one draw slower, so the
 * best draw is the line's own time: on a loaded runner one draw of a reply's More took 1,307 ms
 * against the short one's 26 (×50), where an idle one takes ×25. A pattern that backtracks is
 * slow in every draw, so drawing again never lets it pass.
 * `linear` is whether the long one took under `IN_TIME_MS`, or under `MOST_GROWTH` times as long.
 */
function growth(
  draw: (text: string, size: string) => void,
  small: string,
  big: string,
): { linear: boolean; said: string } {
  const smallMs = Math.min(...[0, 1, 2].map(() => timed(() => draw(small, 'small'))));
  const slow = (ms: number) => ms >= IN_TIME_MS && ms / Math.max(smallMs, FLOOR_MS) >= MOST_GROWTH;
  let bigMs = timed(() => draw(big, 'big'));
  for (let i = 1; i < TRIES && slow(bigMs); i++)
    bigMs = Math.min(
      bigMs,
      timed(() => draw(big, 'big')),
    );
  const times = Math.round(bigMs / Math.max(smallMs, FLOOR_MS));
  return {
    linear: !slow(bigMs),
    said: `×${times} (${smallMs.toFixed(1)} ms, then ${bigMs.toFixed(1)} ms)`,
  };
}

const agent = { handle: 'claude-bo', name: 'Claude', agent: true } as const;
const noFiles: CommentTextDeps = {
  documentPath: () => '/proj/a.md',
  projectFolder: () => Promise.resolve('/proj'),
  realPath: () => Promise.reject(new Error('no')),
  opensIn: () => 'none',
  open: () => {},
  openDefault: () => {},
  cannotOpen: () => {},
};

const PLACES: [place: string, draw: (text: string, size: string) => void][] = [
  ['in the chat', (text) => renderMarkdown(text)],
  ['in Ask', (text) => renderAnswer(text, { has: () => true, show: () => {} })],
  [
    // Opened, so that More is drawn; the first line is the same text, as typed. Each draw is a
    // comment of its own, so that none is the More kept from the one before.
    "in a reply's More, and its first line",
    (text, size) => {
      const el = renderCommentText(
        { id: `c-${size}-${Math.random()}`, by: 'claude-bo', text: `${text}\n\n${text}\n\nEnd.` },
        agent,
        noFiles,
      );
      el.querySelector<HTMLButtonElement>('.rl-more')?.click();
      // White space alone is no paragraph, and folds nothing away.
      if (text.trim() !== '') expect(el.querySelector('.rl-comment-more')).not.toBeNull();
    },
  ],
];

describe('an answer is drawn from each line built to backtrack (review of #2032)', () => {
  for (const [rule, text] of adversarial(SMALL)) {
    for (const [place, draw] of PLACES) {
      it(`${place}: ${rule}`, () => {
        expect(() => draw(text, 'small')).not.toThrow();
      });
    }
  }
});

describe.skipIf(!COST)(
  'an answer is drawn in a time that grows with its length (review of #2032)',
  () => {
    const small = adversarial(SMALL);
    const big = adversarial(N);
    big.forEach(([rule, text], i) => {
      for (const [place, draw] of PLACES) {
        // Slow, not only timed: three draws at 20,000 characters and one to five at 200,000, which
        // took 1.9 s here for a reply's More and more than 5 s on a loaded runner.
        it(`${place}: ${rule}`, () => {
          const { linear, said } = growth(draw, small[i]?.[1] ?? '', text);
          expect(linear, said).toBe(true);
        }, 60_000);
      }
    });
  },
);
