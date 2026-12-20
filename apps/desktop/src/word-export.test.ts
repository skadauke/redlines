import { partText, readParts } from '@redlines/word';
import { describe, expect, it, vi } from 'vitest';
import type { Host } from './host.ts';
import { exportToWord, wordName } from './word-export.ts';
import type { NotificationOptions } from './ui/notifications.ts';

function parts(text: string, saved: string | null) {
  const shown: NotificationOptions[] = [];
  const exportWord = vi.fn<Host['exportWord']>(() => Promise.resolve(saved));
  return {
    shown,
    exportWord,
    parts: {
      host: { exportWord, reveal: vi.fn(() => Promise.resolve()) },
      text,
      name: 'Plan',
      path: '/notes/Plan.md',
      show: (options: NotificationOptions) => void shown.push(options),
      canReveal: true,
    },
  };
}

describe('Export to Word', () => {
  it('names the file after the document', () => {
    expect(wordName('Plan')).toBe('Plan.docx');
    expect(wordName('Plan.md')).toBe('Plan.docx');
    // A Quarto or R Markdown document's name loses its extension too (#1363).
    expect(wordName('Build 22.qmd')).toBe('Build 22.docx');
    expect(wordName('Report.Rmd')).toBe('Report.docx');
  });

  it('prints a reference with no target in a .qmd part as Quarto does, and leaves a .md one (#1709)', async () => {
    const written = async (path: string) => {
      const run = parts('These follow @sec-methods.\n', '/notes/Plan.docx');
      await exportToWord({ ...run.parts, path });
      const bytes = run.exportWord.mock.calls[0]?.[0] ?? new Uint8Array();
      const xml = partText(readParts(bytes), 'word/document.xml') ?? '';
      return [...xml.matchAll(/<w:t\b[^>]*>([^<]*)</g)].map((m) => m[1]).join('');
    };
    expect(await written('/notes/_results.qmd')).toBe('These follow ?@sec-methods.');
    expect(await written('/notes/Plan.md')).toBe('These follow @sec-methods.');
  });

  it('writes a Word file from the panel and says so, passing by', async () => {
    const run = parts('Hello.\n', '/notes/Plan.docx');
    expect(await exportToWord(run.parts)).toBe('/notes/Plan.docx');
    const [bytes, name, folder] = run.exportWord.mock.calls[0] ?? [];
    expect([...(bytes?.subarray(0, 2) ?? [])]).toEqual([0x50, 0x4b]);
    expect([name, folder]).toEqual(['Plan.docx', '/notes']);
    expect(run.shown[0]?.text).toBe('Exported to “Plan.docx”.');
    expect(run.shown[0]?.timeout).toBeDefined();
    expect(run.shown[0]?.kind).toBe('news');
  });

  it('says so when Finder can’t show the file, and raises no error in the page (#1337)', async () => {
    const run = parts('Hello.\n', '/notes/Plan.docx');
    const reveal = vi.fn(() => Promise.reject(new Error('gone')));
    run.parts.host.reveal = reveal;
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    await exportToWord(run.parts);
    const close = vi.fn();
    const card = { close } as unknown as Parameters<
      NonNullable<NotificationOptions['action']>['run']
    >[0];
    run.shown[0]?.action?.run(card);
    await vi.waitFor(() => expect(run.shown).toHaveLength(2));
    expect(reveal).toHaveBeenCalledWith('/notes/Plan.docx');
    expect(close).toHaveBeenCalledOnce();
    expect(run.shown[1]?.text).toBe('Couldn’t show “Plan.docx” in Finder.');
    // What the person asked for didn't happen: a refusal, which passes by.
    expect(run.shown[1]?.kind).toBe('refusal');
    errors.mockRestore();
  });

  it('shows nothing when the panel is cancelled', async () => {
    const run = parts('Hello.\n', null);
    expect(await exportToWord(run.parts)).toBeNull();
    expect(run.shown).toEqual([]);
  });

  it('keeps the card, with what Word cannot hold, until it is read', async () => {
    const run = parts('![a](a.png)\n', '/notes/Plan.docx');
    await exportToWord(run.parts);
    expect(run.shown[0]?.text).toContain('An image is written as its description');
    expect(run.shown[0]?.timeout).toBeUndefined();
    // What Word can't hold stays until it is read: a warning.
    expect(run.shown[0]?.kind).toBe('warning');
  });

  it('embeds a picture the host reads, and says nothing of it', async () => {
    const png = Uint8Array.from(
      atob(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
      ),
      (c) => c.charCodeAt(0),
    );
    const run = parts('![a](img/a.png)\n\n![b](img/b.png)\n', '/notes/Plan.docx');
    const asked: string[] = [];
    await exportToWord({
      ...run.parts,
      images: (src) => {
        asked.push(src);
        return Promise.resolve(src === 'img/a.png' ? png : undefined);
      },
    });
    expect(asked).toEqual(['img/a.png', 'img/b.png']);
    expect(run.shown[0]?.text).toContain('img/b.png');
    expect(run.shown[0]?.text).not.toContain('img/a.png');
  });
});
