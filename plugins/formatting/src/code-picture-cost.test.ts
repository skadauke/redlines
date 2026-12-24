// @vitest-environment happy-dom
// Code's gray on a picture or an autolink costs little on a large file (#2322's review): it is read
// from the syntax tree, in time linear in the selection and stopped at the first text, never a
// write of the format, which the menus would pay on every selection change. Select All on 1 MB of
// paragraphs with links, pictures and autolinks, and one picture selected alone. A timing test:
// it runs when REDLINES_COST is set, as CI's check job does (a busy machine can't time it).
import { forceParsing } from '@codemirror/language';
import { CODE_PICTURE } from '@redlines/format';
import { createEditor, type Editor } from '@redlines/editor';
import { afterEach, describe, expect, it } from 'vitest';
import { createFormatting } from './index.ts';

const ada = { handle: 'ada', name: 'Ada Lovelace' };
const open: { editor: Editor; remove: () => void }[] = [];
afterEach(() => {
  for (const { editor, remove } of open.splice(0)) {
    remove();
    editor.destroy();
  }
  document.body.replaceChildren();
});

/** About `bytes` bytes of paragraphs, each with a link, a picture and an autolink. */
function documentOf(bytes: number): string {
  const parts: string[] = [];
  let size = 0;
  for (let n = 0; size < bytes; n++) {
    const part = `Words ${n} with [a link](https://example.org/${n}), ![a picture](p${n}.png) and <https://e.org/${n}> in it.`;
    parts.push(part);
    size += part.length + 2;
  }
  return parts.join('\n\n') + '\n';
}

/** Whether the timing tests run: REDLINES_COST, read through `globalThis` since the plugin's
 * types have no Node. */
const COST = (globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env[
  'REDLINES_COST'
];

describe.skipIf(!COST)("Code's gray on a large file (#2322)", () => {
  for (const tracking of [false, true])
    it(`Select All, and a picture alone, on 1 MB, Track Changes ${tracking ? 'on' : 'off'}`, () => {
      const doc = documentOf(1_000_000);
      const parent = document.createElement('div');
      document.body.append(parent);
      const editor = createEditor(parent, { doc, author: ada, tracking });
      open.push({ editor, remove: createFormatting(editor, { author: ada, notice: () => {} }) });
      forceParsing(editor.view, doc.length, 60_000);
      const time = (from: number, to: number) => {
        editor.view.dispatch({ selection: { anchor: from, head: to } });
        const start = performance.now();
        const reason = editor.getUiState().disabledReasons['format.code'];
        return { reason, ms: performance.now() - start };
      };
      const all = time(0, doc.length);
      expect(all.reason).toBeUndefined();
      const at = doc.indexOf('![a picture](p500.png)');
      const one = time(at, at + '![a picture](p500.png)'.length);
      expect(one.reason).toBe(CODE_PICTURE);
      // The Epic's Select All took 5.6 ms here, the whole UI state with it; a write of the format
      // took seconds.
      expect(all.ms).toBeLessThan(100);
      expect(one.ms).toBeLessThan(20);
    }, 120_000);
});
