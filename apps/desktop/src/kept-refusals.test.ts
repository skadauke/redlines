import { describe, expect, it } from 'vitest';
import { keptRefusal } from './kept-refusals.ts';

const AROUND = 'First paragraph.\n\nSecond <!--ins k3x9-->paragraph<!--/k3x9-->.\n';

const refusal = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    message: "A marker can't go at the end of this line, where Markdown would read it otherwise.",
    recent: ['key ⌘Z', 'key Return'],
    hash: '77f42b9bfe30',
    document: { name: 'plan.md', length: 5000 },
    selection: { anchor: 30, head: 30 },
    tracking: true,
    view: 'redlines',
    around: {
      from: 0,
      to: AROUND.length,
      text: AROUND,
      selection: { anchor: 30, head: 30 },
      marks: { k3x9: { kind: 'ins', entry: { by: 'ada', at: '2026-11-30T03:02Z' } } },
      comments: [],
      ledger: '<!-- redlines\nversion: 1\n-->\n',
    },
    ...over,
  });

describe('a refusal that was kept (#1562)', () => {
  it('is read from its entry: when, what was said, where Track Changes and the view were', () => {
    const kept = keptRefusal({ name: '2026-11-30T03-02-26Z-main-refusal', text: refusal() });
    expect(kept).toEqual({
      at: '2026-11-30T03:02:26Z',
      kind: 'refusal',
      message: "A marker can't go at the end of this line, where Markdown would read it otherwise.",
      answer: null,
      tracking: true,
      view: 'redlines',
      around: { text: AROUND, anchor: 30, head: 30 },
    });
  });

  it('holds no key or command, no hash, no ledger and no name of the document', () => {
    const kept = keptRefusal({ name: '2026-11-30T03-02-26Z-main-refusal', text: refusal() });
    const text = JSON.stringify(kept);
    for (const left of ['key ⌘Z', '77f42b9bfe30', 'plan.md', 'redlines\\nversion', 'recent']) {
      expect(text).not.toContain(left);
    }
  });

  it('is a question with the answer that was given', () => {
    const text = JSON.stringify({
      question: 'This edit can’t be tracked. Make it without tracking?',
      answer: 'Cancel',
      recent: [],
      tracking: true,
      view: 'raw',
      around: { text: 'Some text.\n', selection: { anchor: 5, head: 5 } },
    });
    expect(keptRefusal({ name: '2026-11-30T03-10-19Z-doc-11-question', text })).toMatchObject({
      kind: 'question',
      message: 'This edit can’t be tracked. Make it without tracking?',
      answer: 'Cancel',
      view: 'raw',
    });
  });

  it('is read with no text around it, and with no time where the name has none', () => {
    const text = JSON.stringify({ message: 'No.' });
    expect(keptRefusal({ name: 'somewhere', text })).toEqual({
      at: null,
      kind: 'refusal',
      message: 'No.',
      answer: null,
      tracking: null,
      view: null,
      around: null,
    });
  });

  it('is nothing when the file is not an entry of a refusal', () => {
    for (const text of ['not json', '[]', '{}', JSON.stringify({ message: 3 })]) {
      expect(keptRefusal({ name: '2026-11-30T03-02-26Z-main-refusal', text }), text).toBeNull();
    }
  });
});
