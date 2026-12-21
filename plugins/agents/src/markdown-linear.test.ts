// @vitest-environment happy-dom
// Every pattern that draws an answer runs on text from a file (a reply's More, review of #2032),
// so none may backtrack on a long line: a line built to make one try every split is drawn in a
// time that grows with its length, not with its square or cube. Each line here is 200,000
// characters; one pattern that backtracked took seconds at 2,000 and minutes at 200,000.
import { describe, expect, it } from 'vitest';
import { renderAnswer } from './ask/render.ts';
import { renderCommentText, type CommentTextDeps } from './comment-text.ts';
import { renderMarkdown } from './markdown.ts';

const N = 200_000;

/** `unit` repeated to N characters, then `end`. */
function line(unit: string, end = 'x', start = ''): string {
  return start + unit.repeat(Math.ceil(N / unit.length)).slice(0, N) + end;
}

/** One line for each way a rule could be made to try every split. */
const ADVERSARIAL: [rule: string, text: string][] = [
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
];

/** The milliseconds `draw` takes. */
function timed(draw: () => void): number {
  const start = performance.now();
  draw();
  return performance.now() - start;
}

/**
 * A bound far over what a line takes read once (at most about a second, most of it making the
 * elements that a line of matches draws), and far under what one that backtracked takes: 14 s at
 * 3,000 characters for the heading, 72 s at 200,000 for the table's rule.
 */
const BOUND_MS = 5_000;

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

describe('an answer is drawn in a time that grows with its length (review of #2032)', () => {
  for (const [rule, text] of ADVERSARIAL) {
    it(`in the chat: ${rule}`, () => {
      expect(timed(() => renderMarkdown(text))).toBeLessThan(BOUND_MS);
    });
    it(`in Ask: ${rule}`, () => {
      expect(timed(() => renderAnswer(text, { has: () => true, show: () => {} }))).toBeLessThan(
        BOUND_MS,
      );
    });
    it(`in a reply's More, and its first line: ${rule}`, () => {
      // Opened, so that More is drawn; the first line is the same text, as typed.
      const ms = timed(() => {
        const el = renderCommentText(
          { id: `c-${rule}`, by: 'claude-bo', text: `${text}\n\n${text}\n\nEnd.` },
          agent,
          noFiles,
        );
        el.querySelector<HTMLButtonElement>('.rl-more')?.click();
        // White space alone is no paragraph, and folds nothing away.
        if (text.trim() !== '') expect(el.querySelector('.rl-comment-more')).not.toBeNull();
      });
      expect(ms).toBeLessThan(BOUND_MS);
    });
  }
});
