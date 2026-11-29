import { describe, expect, it } from 'vitest';
import { serializeLedger, type Ledger } from '@redlines/format';
import { AROUND_REACH, replayText, textAround } from './dev-log-context.ts';

const paragraph = (n: number) => `Paragraph ${n}. ${'words '.repeat(30).trim()}`;

describe('the text around a refusal or a question (#1388)', () => {
  it('is whole blocks within the reach on each side, with the selection in its own offsets', () => {
    const blocks = Array.from({ length: 60 }, (_, i) => paragraph(i + 1));
    const source = `${blocks.join('\n\n')}\n`;
    const at = source.indexOf('Paragraph 30.') + 5;
    const around = textAround(source, { anchor: at, head: at + 3 });
    expect(around.text.length).toBeLessThanOrEqual(2 * AROUND_REACH + 3);
    expect(around.text.length).toBeGreaterThan(AROUND_REACH);
    // It starts and ends at a block's edge.
    expect(around.text.startsWith('Paragraph ')).toBe(true);
    expect(around.text.endsWith('words\n')).toBe(true);
    expect(around.text.slice(around.selection.anchor, around.selection.head)).toBe(
      source.slice(at, at + 3),
    );
    expect(source.slice(around.from, around.to)).toBe(around.text);
  });

  it('is the whole document when it is short', () => {
    const source = '# Title\n\nOne.\n\nTwo.\n';
    expect(textAround(source, { anchor: 10, head: 10 })).toMatchObject({
      from: 0,
      to: source.length,
      text: source,
      selection: { anchor: 10, head: 10 },
    });
  });

  it('holds the marks in it with their ledger entries and threads, and not the ledger itself', () => {
    const ledger: Ledger = {
      version: 1,
      people: [{ handle: 'ada', name: 'Ada' }],
      marks: {
        k3x9: { by: 'ada', at: '2026-11-28T10:00:00Z' },
        c7mw: { by: 'ada', at: '2026-11-28T10:01:00Z' },
        q2zz: { by: 'ada', at: '2026-11-28T10:02:00Z' },
      },
      comments: [
        { id: 'c7mw', by: 'ada', at: '2026-11-28T10:01:00Z', likes: [], text: 'Why?', replies: [] },
      ],
    };
    const far = Array.from({ length: 40 }, (_, i) => paragraph(i + 1)).join('\n\n');
    const body = [
      'Before <!--ins k3x9-->new<!--/k3x9--> text, and <!--cmt c7mw-->this<!--/c7mw--> part.',
      far,
      'Last <!--ins q2zz-->far<!--/q2zz--> words.',
    ].join('\n\n');
    const source = `${body}\n\n${serializeLedger(ledger)}`;
    const around = textAround(source, { anchor: 3, head: 3 });
    expect(Object.keys(around.marks).sort()).toEqual(['c7mw', 'k3x9']);
    expect(around.marks['k3x9']).toEqual({
      kind: 'ins',
      entry: { by: 'ada', at: '2026-11-28T10:00:00Z' },
    });
    expect(around.comments.map((thread) => thread.id)).toEqual(['c7mw']);
    expect(around.text).not.toContain('<!-- redlines');
    // The ledger, cut to what the text holds, goes after it in a replay.
    expect(around.ledger).toContain('k3x9:');
    expect(around.ledger).toContain('Why?');
    expect(around.ledger).not.toContain('q2zz');
    expect(replayText(around)).toBe(`${around.text}\n${around.ledger}\n`);
  });
});
