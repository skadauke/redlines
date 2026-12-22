// @whole-tree: reads docs/demo
// The demo's tour documents (docs/demo/tour.md and tour.qmd, #1606) are valid Redlines files: they
// read without a warning, every mark has its ledger entry and every ledger entry its mark, each
// decision applies, and a decided file reads without a warning too. The raw-markup check (#1207)
// opens them as well (docs/demo is one of its folders).

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { acceptAll, applyChanges, dialectOfName, parse, rejectAll } from '@redlines/format';

const root = fileURLToPath(new URL('../../../docs/demo/', import.meta.url));
const read = (name: string) => readFileSync(`${root}${name}`, 'utf8');

describe.each(['tour.md', 'tour.qmd'])('%s', (name) => {
  const text = read(name);
  const dialect = dialectOfName(name);

  it('reads without a warning, and every mark and ledger entry belong together', () => {
    const parsed = parse(text);
    expect(parsed.warnings).toEqual([]);
    expect(parsed.ledgerRange).not.toBeNull();
    const ids = new Set(parsed.marks.map((mark) => mark.id));
    const entries = [
      ...Object.keys(parsed.ledger.marks),
      ...parsed.ledger.comments.map((t) => t.id),
    ];
    expect([...ids].sort()).toEqual(entries.sort());
    for (const mark of parsed.marks.filter((m) => m.kind !== 'cmt')) {
      expect(mark.entry.by, mark.id).not.toBe('unknown');
    }
    for (const id of ids) expect(id).toMatch(/^[b-df-hjkmnp-xz2-9]{4}$/);
  });

  it('accepts and rejects every change, and the result reads without a warning', () => {
    for (const decide of [acceptAll, rejectAll]) {
      const decided = applyChanges(text, decide(text, undefined, dialect));
      expect(decided).not.toBe(text);
      expect(parse(decided).warnings).toEqual([]);
      expect(decided).not.toMatch(/<!--(ins|del|sub|fmt) /);
    }
  });
});

describe('tour.md', () => {
  const text = read('tour.md');
  const parsed = parse(text);

  it('has two people’s changes, a comment with replies, and a change by an agent', () => {
    const by = new Set(parsed.marks.map((mark) => mark.entry.by));
    expect(by).toEqual(new Set(['ada', 'bo', 'claude-ada']));
    const thread = parsed.ledger.comments[0];
    expect(thread?.replies?.length).toBeGreaterThanOrEqual(2);
  });

  it('holds one of each kind of change', () => {
    const kinds = new Set(parsed.marks.map((mark) => mark.kind));
    for (const kind of ['ins', 'del', 'sub', 'fmt', 'hl'] as const) expect(kinds).toContain(kind);
  });
});

describe('tour.qmd', () => {
  const text = read('tour.qmd');

  it('has callouts, columns, cross-references and citations that its own bibliography holds', () => {
    expect(text).toMatch(/::: \{\.callout-note\}/);
    expect(text).toMatch(/::: \{\.columns\}/);
    expect(text).toMatch(/@sec-plan/);
    expect(text).toMatch(/bibliography: tour\.bib/);
    const bib = read('tour.bib');
    const keys = [...bib.matchAll(/@\w+\{([^,]+),/g)].map((m) => m[1]);
    const cited = new Set([...text.matchAll(/@((?:knuth|lamport)\w*)/g)].map((m) => m[1]));
    expect(cited.size).toBeGreaterThan(0);
    for (const key of cited) expect(keys).toContain(key);
  });

  it('names a figure whose file is there', () => {
    const picture = /!\[[^\]]*\]\(([^)]+)\)\{#fig-/.exec(text)?.[1] ?? '';
    expect(() => readFileSync(`${root}${picture}`)).not.toThrow();
  });
});
