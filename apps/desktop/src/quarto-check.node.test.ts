// The Quarto check (scripts/quarto-check.ts, docs/research/quarto-check.md) needs Quarto to render,
// which CI's ordinary jobs don't have. What it feeds Quarto is built by the format library, and that
// part is held here: the marked-up probe holds changes at the hazardous places, no marker stands on a
// fence line or inside a reference, and accepting and rejecting give files that differ.

import { acceptAll, applyChanges, newestView, rejectAll } from '@redlines/format';
import { describe, expect, it } from 'vitest';
import { calloutProbe, calloutsCommented, probe, withMarks } from '../scripts/quarto-check.ts';

describe('the Quarto check’s probe', () => {
  for (const engine of ['markdown', 'knitr', 'jupyter'] as const) {
    it(`is marked up at the hazardous places (${engine})`, () => {
      const marked = withMarks(engine);
      expect(marked).not.toBe(probe(engine));
      // A marker never stands on a fence line, nor inside the reference (format §3.1, rule 9).
      for (const line of marked.split('\n')) {
        if (/^:::/.test(line)) expect(line).not.toContain('<!--');
      }
      expect(marked).not.toMatch(/@sec-<!--|@s<!--/);
      const accepted = applyChanges(marked, acceptAll(marked));
      const rejected = applyChanges(marked, rejectAll(marked));
      expect(accepted).not.toBe(rejected);
      expect(accepted).not.toMatch(/<!--(?:ins|del|sub|fmt|split)/);
      // The newest view of the marked file is the accepted file's text.
      expect(newestView(marked).text.trim()).toBe(newestView(accepted).text.trim());
      expect(accepted).toContain('title="Tip"');
      expect(accepted).toContain('new code');
      expect(accepted).not.toContain('old code');
      expect(rejected).toContain('old code');
    });
  }
});

describe('the Quarto check’s callout probe (#1704)', () => {
  it('has a comment at the start of each callout body, none on a fence and none before a title', () => {
    const marked = calloutsCommented();
    expect(newestView(marked).text).toBe(calloutProbe());
    expect(marked.match(/<!--cmt /g)).toHaveLength(3);
    for (const line of marked.split('\n')) {
      if (/^ *:::/.test(line)) expect(line).not.toContain('<!--');
    }
    // In the item, the opener has a line of the item's own under the fence.
    expect(marked).toContain('  ::: {.callout-note}\n  <!--cmt ');
    // A heading at the start of a body is the callout's title: the opener stands in it.
    expect(marked).toMatch(/\n## <!--cmt \w{4}-->A title<!--\/\w{4}-->\n/);
    expect(marked).toMatch(/\n {2}## <!--cmt \w{4}-->An item title<!--\/\w{4}-->\n/);
  });
});
