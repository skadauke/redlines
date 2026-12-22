// @vitest-environment happy-dom
// @whole-tree: reads the editor's package.json and no-html.ts
// The bundle has no HTML, JavaScript or CSS grammar: vite.config.ts resolves
// `@codemirror/lang-html` to the editor's stand-in (packages/editor/src/no-html.ts, which says what
// a block of HTML does without them). The demos draw the same with it as with the grammar.

import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { EditorView } from '@codemirror/view';
import { parsedAt } from '@redlines/editor';
import type { Alias } from 'vite';
import { afterEach, describe, expect, it, vi } from 'vitest';
import config from '../vite.config.ts';
import type { DemoHandle, DemoName, DemoView } from './api.ts';
import { DOCS } from './docs.ts';

const mounted: { handle: DemoHandle; parent: HTMLElement }[] = [];

/**
 * The grammar's module as the editor imports it. The embed doesn't depend on the package itself,
 * so its name means nothing here: the file is found from the editor's folder.
 */
const GRAMMAR = join(
  dirname(
    createRequire(resolve(import.meta.dirname, '../../../packages/editor/package.json')).resolve(
      '@codemirror/lang-html',
    ),
  ),
  'index.js',
);

afterEach(() => {
  vi.doUnmock(GRAMMAR);
  for (const { handle, parent } of mounted.splice(0)) {
    handle.destroy();
    parent.remove();
  }
});

const DEMOS: readonly DemoName[] = ['plan', 'design'];
const VIEWS: readonly DemoView[] = ['redlines', 'clean', 'raw'];

/** Waits until the editor has read its document to the last character that isn't white space. */
async function parsed(view: EditorView): Promise<void> {
  const last = view.state.doc.toString().trimEnd().length - 1;
  await vi.waitFor(() => expect(parsedAt(view.state, last)).toBe(true), { timeout: 20_000 });
}

/** What each demo draws in each view, in an editor loaded with the grammar or with the stand-in. */
async function drawn(standIn: boolean): Promise<Record<string, string>> {
  if (standIn) vi.doMock(GRAMMAR, () => import('../../../packages/editor/src/no-html.ts'));
  else vi.doUnmock(GRAMMAR);
  vi.resetModules();
  const { mountDemo } = await import('./demo.ts');
  const out: Record<string, string> = {};
  for (const demo of DEMOS) {
    const parent = document.createElement('div');
    document.body.append(parent);
    const handle = await mountDemo(parent, { demo, onState: () => {}, onNotice: () => {} });
    mounted.push({ handle, parent });
    const view = EditorView.findFromDOM(parent.querySelector<HTMLElement>('.cm-editor')!)!;
    await parsed(view);
    for (const name of VIEWS) {
      handle.setView(name);
      const content = view.contentDOM.cloneNode(true) as HTMLElement;
      // CodeMirror numbers its generated style classes as they are made: not the same in a
      // second editor, and no part of the drawing.
      for (const el of [content, ...content.querySelectorAll('*')]) {
        el.setAttribute('class', el.className.replace(/ͼ\w+/g, '').replace(/\s+/g, ' ').trim());
      }
      out[`${demo}, ${name}`] = content.outerHTML;
    }
    // And a block of HTML that a visitor types, in Plain: its comment is gray with the grammar.
    // The comment in the paragraph after it is gray either way, once the editor has read that far.
    const ledger = view.state.doc.toString().indexOf('\n\n<!-- redlines');
    const at = ledger < 0 ? view.state.doc.length : ledger;
    const typed = '\n\n<div>\n<!-- typed --> here\n</div>\n\nAnd <!-- after --> it.';
    view.dispatch({ changes: { from: at, insert: typed } });
    const gray = () =>
      [...view.contentDOM.querySelectorAll('.rl-tok-comment')].map((mark) => mark.textContent);
    await vi.waitFor(() => expect(gray()).toContain('<!-- after -->'), { timeout: 20_000 });
    out[`${demo}, typed`] = gray().includes('<!-- typed -->') ? 'gray' : 'ink';
  }
  return out;
}

describe('the bundle without the HTML grammar', () => {
  it('resolves the grammar to the stand-in, a file that exists', () => {
    const aliases = config.resolve?.alias;
    const list: readonly Alias[] = Array.isArray(aliases) ? (aliases as readonly Alias[]) : [];
    const found = list.find(
      ({ find }) => find instanceof RegExp && find.test('@codemirror/lang-html'),
    );
    expect(found?.replacement).toMatch(/packages\/editor\/src\/no-html\.ts$/);
    expect(existsSync(found!.replacement)).toBe(true);
    // The other grammars' packages, and a path inside this one, are not taken with it.
    const find = found!.find as RegExp;
    expect(find.test('@codemirror/lang-html/dist/index.js')).toBe(false);
    expect(find.test('@codemirror/lang-markdown')).toBe(false);
  });

  it('shows documents that hold no HTML but their markers and the ledger', () => {
    for (const { file, text } of Object.values(DOCS)) {
      expect(text.replace(/<!--[^]*?-->/g, ''), file).not.toMatch(/<[a-zA-Z/!?]/);
    }
  });

  it('draws each demo in each view as the grammar does', async () => {
    const withGrammar = await drawn(false);
    const without = await drawn(true);
    for (const demo of DEMOS) {
      for (const view of VIEWS) {
        const name = `${demo}, ${view}`;
        expect(without[name]?.length, name).toBeGreaterThan(200);
        expect(without[name], name).toBe(withGrammar[name]);
      }
      // The two editors are not one: a typed block of HTML tells them apart.
      expect(withGrammar[`${demo}, typed`]).toBe('gray');
      expect(without[`${demo}, typed`]).toBe('ink');
    }
    // Plain shows the ledger, the one block of the demos that the stand-in reads: the views differ.
    expect(without['plan, raw']).toContain('redlines');
    expect(without['plan, raw']).not.toBe(without['plan, redlines']);
  }, 60_000);
});
