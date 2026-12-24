// @vitest-environment happy-dom
import { forceParsing } from '@codemirror/language';
import { EditorView, type WidgetType } from '@codemirror/view';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { baseThemeSpec } from './theme.ts';
import { createEditor, type Editor } from '../index.ts';
import { previewDecorations } from './decorations.ts';
import { imagePress, pictureAt } from './image.ts';

const author = { handle: 'ada', name: 'Ada Lovelace' };
const open: Editor[] = [];

afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

function editorWith(
  doc: string,
  resolveImage?: (src: string) => string | null,
  cursor = doc.length,
  imageSize?: (
    src: string,
  ) => { width: number; height: number } | null | Promise<{ width: number; height: number } | null>,
): Editor {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, { doc, author, view: 'redlines', resolveImage, imageSize });
  forceParsing(editor.view, editor.view.state.doc.length, 10_000);
  editor.view.dispatch({ selection: { anchor: cursor } });
  open.push(editor);
  return editor;
}

/** The images the preview draws, as DOM: what each replace widget makes. */
function drawn(editor: Editor): HTMLElement[] {
  const found: HTMLElement[] = [];
  const { state } = editor.view;
  previewDecorations(state).between(0, state.doc.length, (_from, _to, value) => {
    const widget = (value.spec as { widget?: WidgetType }).widget;
    const dom = widget?.toDOM(editor.view);
    if (dom?.classList.contains('rl-image')) found.push(dom);
  });
  return found;
}

const ledger = (ids: string[]) =>
  `\n\n<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada Lovelace}\nmarks:\n${ids
    .map((id) => `  ${id}: {by: ada, at: 2026-10-13T22:30Z}\n`)
    .join('')}-->\n`;

const local = (src: string) => `app://${src}`;

describe('a picture on a line of its own (#1552)', () => {
  it('takes no line box from CodeMirror’s buffers beside its widget: they are out of the flow', () => {
    editorWith('![A cat](cat.png)\n', (src) => `file:///x/${src}`);
    const rules = Array.from(document.styleSheets)
      .flatMap((sheet) => Array.from(sheet.cssRules as ArrayLike<CSSRule>))
      .map((rule) => rule.cssText);
    // Before the picture's block and after it, the buffers are taken out of the line, so that the
    // space above a picture is the space between blocks and nothing more.
    const before = rules.find((text) => /cm-widgetBuffer:has\(\+ \.rl-image-own\)/.test(text));
    const after = rules.find((text) => /\.rl-image-own \+ \.cm-widgetBuffer/.test(text));
    expect(before ?? after, 'the rule is in the theme').toBeDefined();
    expect(before).toMatch(/position:\s*absolute/);
    expect(after).toMatch(/position:\s*absolute/);
  });
});

describe('a picture’s move handle (#1883)', () => {
  const DOC = 'Before\n\n![A cat](cat.png)\n\nAfter';
  const from = DOC.indexOf('![');
  const to = DOC.indexOf(')') + 1;

  it('is at the top left of a picture on a line of its own, as a table’s is, and in a list item', () => {
    const [own] = drawn(editorWith(DOC, local, 0));
    expect(own?.querySelectorAll('.rl-image-move')).toHaveLength(1);
    expect(own?.querySelector('.rl-image-frame > .rl-image-move')).not.toBeNull();
    expect(own?.querySelector('.rl-image-move svg')).not.toBeNull();
    // In a list item's line it moves the item (#2333).
    const [item] = drawn(editorWith('- Before ![A cat](cat.png) after', local, 0));
    expect(item?.querySelectorAll('.rl-image-move')).toHaveLength(1);
    // In a paragraph's line of text, a picture is no block: the theme hides what would move it.
    const rule =
      baseThemeSpec['.cm-line:not(.rl-hang) .rl-image:not(.rl-image-own) .rl-image-move'];
    expect(rule).toMatchObject({ display: 'none' });
    // Its alt text alone has no handles.
    const [missing] = drawn(editorWith(DOC, () => null, 0));
    expect(missing?.querySelector('.rl-image-move')).toBeNull();
  });

  it('keeps the size pill’s text in it in a list item, whose line hangs its text (#2335)', () => {
    expect(baseThemeSpec['.rl-image-badge']).toMatchObject({ textIndent: '0' });
  });

  it('is a button VoiceOver names and explains, with six dots (#1893)', () => {
    const [own] = drawn(editorWith(DOC, local, 0));
    const handle = own!.querySelector<HTMLElement>('.rl-image-move')!;
    expect(handle.getAttribute('role')).toBe('button');
    expect(handle.getAttribute('aria-label')).toBe('Select the picture, or drag it');
    expect(handle.getAttribute('aria-description')).toMatch(/drag to move it/);
    expect(handle.querySelectorAll('svg circle')).toHaveLength(6);
  });

  it('takes no focus, as the table’s doesn’t, and the theme draws no focus for it (#2193)', () => {
    const [own] = drawn(editorWith(DOC, local, 0));
    const handle = own!.querySelector<HTMLElement>('.rl-image-move')!;
    expect(handle.hasAttribute('tabindex')).toBe(false);
    // A rule for a state the handle can't be in is a rule no one sees.
    const focus = Object.keys(baseThemeSpec).filter((key) => /rl-image-move[^,]*:focus/.test(key));
    expect(focus).toEqual([]);
  });

  it('is drawn as every handle is: a 24 px reach, the theme’s tokens, no shadow, and no press while hidden (#1893)', () => {
    const rule = (selector: string) => (baseThemeSpec[selector] ?? {}) as Record<string, string>;
    expect(rule('.rl-image-move')).toMatchObject({
      // 24 px at 100%, following the text size within limits (#2357).
      width: 'round(calc(24px * var(--rl-mark-scale, 1)), 1px)',
      height: 'round(calc(24px * var(--rl-mark-scale, 1)), 1px)',
      opacity: '0',
      pointerEvents: 'none',
    });
    expect(rule('.rl-image-move::before')).toMatchObject({
      border: '1px solid var(--rl-ink-3)',
      backgroundColor: 'var(--rl-card)',
    });
    expect(rule('.rl-image-handle::before')).toMatchObject({
      border: '1px solid var(--rl-ink-3)',
      backgroundColor: 'var(--rl-card)',
    });
    const shown = Object.keys(baseThemeSpec).find((key) =>
      key.includes('.rl-image-selected .rl-image-move'),
    )!;
    expect(rule(shown)).toMatchObject({ opacity: '1', pointerEvents: 'auto' });
    for (const [selector, style] of Object.entries(baseThemeSpec)) {
      if (!/\.rl-image-(handle|move)/.test(selector)) continue;
      const text = JSON.stringify(style);
      expect(text, selector).not.toMatch(/boxShadow|#[0-9a-f]{3,6}\b|rgba?\(/i);
    }
  });

  it('selects the picture on a press, and the press is the handle’s', () => {
    const editor = editorWith(DOC, local, 0);
    const handle = editor.view.contentDOM.querySelector<HTMLElement>('.rl-image-move')!;
    const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 });
    handle.dispatchEvent(press);
    expect(press.defaultPrevented).toBe(true);
    const { main } = editor.view.state.selection;
    expect([main.from, main.to]).toEqual([from, to]);
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    expect(editor.getDoc()).toBe(DOC);
  });

  it('selects nothing on a Control-click, which is a right-click on a Mac', () => {
    const editor = editorWith(DOC, local, 0);
    const handle = editor.view.contentDOM.querySelector<HTMLElement>('.rl-image-move')!;
    handle.dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0, ctrlKey: true }),
    );
    expect(editor.view.state.selection.main.empty).toBe(true);
  });

  it('is the picture’s, for a right-click: the picture under a handle or the picture itself', () => {
    const editor = editorWith(DOC, local, 0);
    const { contentDOM } = editor.view;
    for (const selector of ['.rl-image', '.rl-image-frame', '.rl-image-move', '.rl-image-handle']) {
      expect(pictureAt(editor.view, contentDOM.querySelector(selector)!), selector).toEqual({
        from,
        to,
      });
    }
    expect(pictureAt(editor.view, contentDOM.querySelector('.cm-line')!)).toBeNull();
  });
});

describe('a press on a picture (#2334)', () => {
  const BLOCK = 'Before\n\n![A cat](cat.png)\n\nAfter';
  const ITEM = '- First.\n- Text ![A cat](cat.png) more.\n- Last.';
  const PARAGRAPH = 'Before ![A cat](cat.png) after.';

  /** A press on the picture's frame (or on `selector`), and whether it was taken. */
  function press(editor: Editor, init: MouseEventInit = {}, selector = '.rl-image-frame') {
    const target = editor.view.contentDOM.querySelector<HTMLElement>(selector)!;
    expect(target, selector).not.toBeNull();
    const event = new MouseEvent('mousedown', {
      bubbles: true,
      cancelable: true,
      button: 0,
      detail: 1,
      ...init,
    });
    try {
      target.dispatchEvent(event);
    } catch (error) {
      // A press the picture leaves is the editor's own, whose selection by mouse happy-dom can't run.
      if (!String(error).includes('update is in progress')) throw error;
    }
    const taken = event.defaultPrevented;
    document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }));
    const { main } = editor.view.state.selection;
    return { taken, selection: [main.from, main.to] };
  }
  const pictureOf = (doc: string) => [doc.indexOf('!['), doc.indexOf(')') + 1];

  it('selects a block’s picture, and one in a list item’s line, and the press is the picture’s', () => {
    for (const doc of [BLOCK, ITEM]) {
      const editor = editorWith(doc, local, 0);
      expect(press(editor), doc).toEqual({ taken: true, selection: pictureOf(doc) });
      expect(editor.getDoc(), 'a press alone writes nothing').toBe(doc);
    }
  });

  it('leaves a picture among a paragraph’s words to the text’s own press', () => {
    const editor = editorWith(PARAGRAPH, local, 0);
    const { taken, selection } = press(editor);
    expect(taken).toBe(false);
    // The editor's own press puts a caret, as in text: the picture is not selected.
    expect(selection[0]).toBe(selection[1]);
  });

  it('takes no second press, no press with a modifier and no right button', () => {
    for (const doc of [BLOCK, ITEM]) {
      for (const init of [
        { detail: 2 },
        { shiftKey: true },
        { metaKey: true },
        { ctrlKey: true },
        { altKey: true },
        { button: 2 },
      ] as MouseEventInit[]) {
        const editor = editorWith(doc, local, 0);
        expect(press(editor, init).taken, `${doc} ${JSON.stringify(init)}`).toBe(false);
      }
    }
  });

  it('takes no press on a missing file’s box, nor on its Find… button', () => {
    for (const doc of [BLOCK, ITEM]) {
      const parent = document.createElement('div');
      document.body.append(parent);
      const editor = createEditor(parent, {
        doc,
        author,
        view: 'redlines',
        resolveImage: local,
        findPictures: () => {},
      });
      open.push(editor);
      forceParsing(editor.view, doc.length, 10_000);
      // The caret at the first line's text: in front of an item's marker it never rests (#2309).
      const start = doc.startsWith('- ') ? 2 : 0;
      editor.view.dispatch({ selection: { anchor: start } });
      // The file isn't there: the picture is drawn as a box with its name.
      editor.view.contentDOM.querySelector('.rl-image img')!.dispatchEvent(new Event('error'));
      expect(press(editor, {}, '.rl-image-box-name').taken, doc).toBe(false);
      // The button takes its own press, and selects nothing.
      expect(press(editor, {}, '.rl-image-find').selection, doc).toEqual([start, start]);
    }
  });
});

describe('an image under the selection (#675)', () => {
  const DOC = 'Before ![A cat](cat.png) after';
  const from = DOC.indexOf('![');
  const to = DOC.indexOf(')') + 1;

  it('is drawn with the caret at either end, and its source stays hidden', () => {
    for (const at of [from, to]) {
      const [image] = drawn(editorWith(DOC, local, at));
      expect(image, `drawn with the caret at ${at}`).toBeDefined();
      expect(image?.classList.contains('rl-image-selected')).toBe(false);
    }
  });

  it('is drawn selected when the selection is exactly the image, with the handles to grab', () => {
    const editor = editorWith(DOC, local, 0);
    editor.view.dispatch({ selection: { anchor: from, head: to } });
    const [image] = drawn(editor);
    expect(image?.classList.contains('rl-image-selected')).toBe(true);
    expect(image?.querySelectorAll('.rl-image-handle')).toHaveLength(2);
  });

  it('is the same drawn picture when selected, with one set of handles, not drawn again (#1195)', () => {
    const editor = editorWith(DOC, local, 0);
    const before = editor.view.contentDOM.querySelector('.rl-image');
    expect(before, 'the picture is drawn').not.toBeNull();
    expect(before?.querySelectorAll('.rl-image-handle')).toHaveLength(2);
    editor.view.dispatch({ selection: { anchor: from, head: to } });
    const all = editor.view.contentDOM.querySelectorAll('.rl-image');
    expect(all, 'one picture, not two').toHaveLength(1);
    expect(all[0], 'the same element, so that its handles stay where they are').toBe(before);
    expect(all[0]?.classList.contains('rl-image-selected')).toBe(true);
    expect(editor.view.contentDOM.querySelectorAll('.rl-image-handle')).toHaveLength(2);
    editor.view.dispatch({ selection: { anchor: 0 } });
    expect(editor.view.contentDOM.querySelector('.rl-image')).toBe(before);
    expect(before?.classList.contains('rl-image-selected')).toBe(false);
    expect(editor.view.contentDOM.querySelectorAll('.rl-image-handle')).toHaveLength(2);
  });

  it('is still drawn again when its alt text, source or width changes, selected or not', () => {
    const editor = editorWith('![A cat](cat.png)', local, 0);
    const first = () => editor.view.contentDOM.querySelector<HTMLElement>('.rl-image');
    const before = first();
    expect(before).not.toBeNull();
    // The alt text.
    editor.view.dispatch({ changes: { from: 4, to: 5, insert: 'dog' } });
    const alt = first();
    expect(alt, 'a new alt text draws a new picture').not.toBe(before);
    expect(alt?.querySelector('img')?.getAttribute('alt')).toBe('A dogat');
    // The source.
    const text = editor.view.state.doc.toString();
    editor.view.dispatch({
      changes: { from: text.indexOf('cat.png'), to: text.indexOf('cat.png') + 3, insert: 'bat' },
    });
    const src = first();
    expect(src, 'a new source draws a new picture').not.toBe(alt);
    expect(src?.querySelector('img')?.getAttribute('src')).toBe('app://bat.png');
    // The width, through the selection that holds the image as well.
    const all = editor.view.state.doc.length;
    editor.view.dispatch({
      changes: { from: 0, to: all, insert: '<img src="bat.png" alt="A dogat" width="120">' },
    });
    editor.view.dispatch({ selection: { anchor: 0, head: editor.view.state.doc.length } });
    const wide = first();
    expect(wide, 'a width draws a new picture').not.toBe(src);
    expect(wide?.querySelector('img')?.style.width).not.toBe('');
  });

  it('shows its source only when the selection has an end inside it', () => {
    expect(drawn(editorWith(DOC, local, from + 4))).toHaveLength(0);
    const editor = editorWith(DOC, local, 0);
    editor.view.dispatch({ selection: { anchor: from + 2, head: to + 3 } });
    expect(drawn(editor)).toHaveLength(0);
    // A selection that runs across the whole image, and past it, still draws it.
    editor.view.dispatch({ selection: { anchor: 0, head: to + 3 } });
    expect(drawn(editor)).toHaveLength(1);
  });

  it('is one unit that the caret steps over', () => {
    const editor = editorWith(DOC, local, from);
    const atomic = editor.view.state.facet(EditorView.atomicRanges);
    const found: [number, number][] = [];
    for (const source of atomic) {
      source(editor.view).between(0, DOC.length, (a, b) => void found.push([a, b]));
    }
    expect(found).toContainEqual([from, to]);
  });
});

describe('images', () => {
  it('holds an image’s room before it loads, from the size the host knows', async () => {
    const asked: string[] = [];
    const editor = editorWith(
      '![cat](img/cat.png)\n\nend',
      (src) => `asset://${src}`,
      undefined,
      (src) => {
        asked.push(src);
        return Promise.resolve({ width: 640, height: 480 });
      },
    );
    const img = drawn(editor)[0]!.querySelector('img')!;
    expect(img.loading).toBe('lazy');
    expect(img.decoding).toBe('async');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(new Set(asked)).toEqual(new Set(['img/cat.png']));
    expect(img.getAttribute('width')).toBe('640');
    expect(img.getAttribute('height')).toBe('480');
    expect(img.style.getPropertyValue('width')).not.toBe('');
  });

  it('draws an image whose size isn’t known as it did', () => {
    const editor = editorWith(
      '![cat](img/cat.png)\n\nend',
      (src) => `asset://${src}`,
      undefined,
      () => null,
    );
    const img = drawn(editor)[0]!.querySelector('img')!;
    expect(img.hasAttribute('width')).toBe(false);
  });

  it('draws an image alone in its paragraph as a block, with its pending change around it or not', () => {
    const alone = (doc: string) => drawn(editorWith(doc, local, 0))[0];
    const plain = 'Before\n\n![A cat](cat.png)\n\nAfter';
    expect(alone(plain)?.classList.contains('rl-image-own')).toBe(true);
    const tracked = `Before\n\n<!--ins k3x9-->\n\n![A cat](cat.png)<!--/k3x9-->\n\nAfter${ledger(['k3x9'])}`;
    expect(alone(tracked)?.classList.contains('rl-image-own')).toBe(true);
    const split = `Before\n\n![A cat](cat.png)<!--split k3x9-->\nAfter${ledger(['k3x9'])}`;
    expect(alone(split)?.classList.contains('rl-image-own')).toBe(true);
    // A marker whose payload holds a `>` is still a marker.
    const payload = `Before\n\n![A cat](cat.png)<!--del k3x9 a > b-->\n\nAfter${ledger(['k3x9'])}`;
    expect(alone(payload)?.classList.contains('rl-image-own')).toBe(true);
    // All of an item's or a quote's line, after its bullet, box or `>`, it is a line of its own
    // (#2332); beside the item's words it is in their line.
    for (const doc of [
      '- ![A cat](cat.png)\n',
      '> ![A cat](cat.png)\n',
      '1. ![A cat](cat.png)\n',
      '- [ ] ![A cat](cat.png)\n',
      '> - ![A cat](cat.png)\n',
      '- Words\\\n  ![A cat](cat.png)\n',
      'Before\n\n> [!NOTE]\n> ![A cat](cat.png)\n',
      'Before\n\n> Words\\\n> ![A cat](cat.png)\n',
      `Before\n\n- ![A cat](cat.png)<!--del k3x9 wicks-->\n${ledger(['k3x9'])}`,
    ]) {
      expect(alone(doc)?.classList.contains('rl-image-own'), doc).toBe(true);
    }
    expect(alone('- Words ![A cat](cat.png)\n')?.classList.contains('rl-image-own')).toBe(false);
    // A line that only looks like an item's, inside a paragraph (a `2.` can't interrupt one), is
    // the paragraph's words (#2366's review).
    for (const doc of ['Text here\n2. ![A cat](cat.png)\n', '> text\n> 3. ![A cat](cat.png)\n']) {
      expect(alone(doc)?.classList.contains('rl-image-own'), doc).toBe(false);
    }
    expect(alone('- ![A cat](cat.png) words\n')?.classList.contains('rl-image-own')).toBe(false);
    // Text beside it keeps it in the line.
    const inline = 'Before ![A cat](cat.png) after';
    expect(alone(inline)?.classList.contains('rl-image-own')).toBe(false);
    const trackedInline = `Before <!--ins k3x9-->![A cat](cat.png)<!--/k3x9-->${ledger(['k3x9'])}`;
    expect(alone(trackedInline)?.classList.contains('rl-image-own')).toBe(false);
  });

  it('draws an image and shows the syntax when the caret is on it', () => {
    const doc = 'Before\n\n![A cat](cat.png)\n\nAfter';
    const away = editorWith(doc, local, 0);
    const [image] = drawn(away);
    expect(drawn(away)).toHaveLength(1);
    expect(image?.querySelector('img')?.getAttribute('src')).toBe('app://cat.png');
    expect(image?.querySelector('img')?.getAttribute('alt')).toBe('A cat');
    expect(image?.classList.contains('rl-image-own')).toBe(true);

    const on = editorWith(doc, local, 12);
    expect(drawn(on)).toHaveLength(0);
  });

  it('resolves a local path relative to the document', () => {
    const asked: string[] = [];
    const editor = editorWith(
      'Hi\n\n![](img/a%20b.png "Title")',
      (src) => (asked.push(src), 'x://a'),
      0,
    );
    drawn(editor);
    expect([...new Set(asked)]).toEqual(['img/a b.png']);
  });

  it('decodes every percent code of a path, also those of the characters a URL reserves', () => {
    // What the paste and drop of images write (`imageLink`): `#` and `?` would end a path as a URL.
    const asked: string[] = [];
    const editor = editorWith(
      'Hi\n\n![](img/Photo%20%232%3F%20100%25.png)',
      (src) => (asked.push(src), 'x://a'),
      0,
    );
    drawn(editor);
    expect([...new Set(asked)]).toEqual(['img/Photo #2? 100%.png']);
  });

  it('takes a path whose percent codes are broken as it is written', () => {
    const asked: string[] = [];
    const editor = editorWith('Hi\n\n![](img/100%.png)', (src) => (asked.push(src), 'x://a'), 0);
    drawn(editor);
    expect([...new Set(asked)]).toEqual(['img/100%.png']);
  });

  it('shows a missing image’s alt text quietly', () => {
    const none = editorWith('Hi\n\n![Gone](gone.png)', () => null, 0);
    const [image] = drawn(none);
    expect(image?.querySelector('img')).toBeNull();
    expect(image?.textContent).toBe('Gone');

    // A local one that fails to load is a box with its file's name (#1350), and a screen reader
    // still hears its alt text.
    const broken = editorWith('Hi\n\n![Gone](gone.png)', local, 0);
    const [shown] = drawn(broken);
    shown?.querySelector('img')?.dispatchEvent(new Event('error'));
    expect(shown?.querySelector('img')).toBeNull();
    expect(shown?.textContent).toBe('gone.png');
    const name = shown?.querySelector('.rl-image-box-name');
    expect(name?.getAttribute('role')).toBe('img');
    expect(name?.getAttribute('aria-label')).toBe('Gone: gone.png isn’t there');

    // With no resolver, a local path is only its alt text.
    const bare = editorWith('Hi\n\n![Gone](gone.png)', undefined, 0);
    expect(drawn(bare)[0]?.querySelector('img')).toBeNull();
  });

  it('draws a URL, and nothing else from a scheme', () => {
    const editor = editorWith(
      'Hi\n\n![a](https://example.org/a.png)\n\n![b](file:///etc/hosts)',
      local,
      0,
    );
    const [remote, file] = drawn(editor);
    expect(remote?.querySelector('img')?.getAttribute('src')).toBe('https://example.org/a.png');
    expect(file?.querySelector('img')).toBeNull();
  });

  it('does not fetch a URL inside a pending change, and shows its alt text', () => {
    const url = 'https://evil.example/?d=x';
    const doc = (open: string, close: string, id: string) =>
      `Text <!--${open} ${id}-->![Leak](${url})<!--/${id}--> more${ledger([id])}`;
    const pending = [
      doc('ins', '', 'k3x9'),
      `Text <!--sub p7qd old-->![Leak](${url})<!--/p7qd--> more${ledger(['p7qd'])}`,
      `Text <!--fmt m2bd +bold-->![Leak](${url})<!--/m2bd--> more${ledger(['m2bd'])}`,
    ];
    for (const text of pending) {
      const editor = editorWith(text, local, 0);
      const images = drawn(editor);
      expect(images).toHaveLength(1);
      expect(images[0]?.querySelector('img')).toBeNull();
      expect(images[0]?.textContent).toBe('Leak');
      expect(editor.view.dom.querySelector('img:not(.cm-widgetBuffer)')).toBeNull();
    }
    // Accepted, it is fetched.
    const editor = editorWith(pending[0] ?? '', local, 0);
    editor.accept('k3x9');
    const [image] = drawn(editor);
    expect(image?.querySelector('img')?.getAttribute('src')).toBe(url);
  });

  it('fetches no remote image while a marker is unread', () => {
    const url = 'https://evil.example/?d=x';
    const image = `![Leak](${url})`;
    const unread = [
      // An opener never closed.
      `Text <!--ins k3x9-->${image} more${ledger(['k3x9'])}`,
      // An id used twice.
      `T <!--ins k3x9-->a<!--/k3x9--> <!--ins k3x9-->${image}<!--/k3x9-->${ledger(['k3x9'])}`,
      // A marker of another kind than the id's first.
      `T <!--ins k3x9-->a<!--/k3x9--> <!--sub k3x9 old-->${image}<!--/k3x9-->${ledger(['k3x9'])}`,
      // A closer with no opener.
      `${image}<!--/k3x9--> text${ledger([])}`,
    ];
    for (const text of unread) {
      const editor = editorWith(`Hi\n\n${text}`, local, 0);
      const images = drawn(editor);
      expect(images, text).toHaveLength(1);
      expect(images[0]?.querySelector('img')).toBeNull();
      expect(editor.view.dom.querySelector('img:not(.cm-widgetBuffer)')).toBeNull();
    }
    // A local image still shows.
    const [mine] = drawn(editorWith(`Hi\n\nT <!--ins k3x9-->![M](mine.png) more`, local, 0));
    expect(mine?.querySelector('img')?.getAttribute('src')).toBe('app://mine.png');
  });

  it('fetches nothing from a deletion’s old text or beside a split', () => {
    const url = 'https://evil.example/?d=x';
    const del = `Hi <!--del w2rf ![Leak](${url})--> end${ledger(['w2rf'])}`;
    const split = `Hi<!--split s3vb-->\n\n![Leak](${url})${ledger(['s3vb'])}`;
    for (const text of [del, split]) {
      const editor = editorWith(text, local, 0);
      expect(editor.view.dom.querySelector('img:not(.cm-widgetBuffer)')).toBeNull();
      expect(drawn(editor).filter((dom) => dom.querySelector('img'))).toHaveLength(0);
    }
  });

  it('loads a local image inside a pending change', () => {
    const text = `Text <!--ins k3x9-->![Mine](mine.png)<!--/k3x9--> more${ledger(['k3x9'])}`;
    const [image] = drawn(editorWith(text, local, 0));
    expect(image?.querySelector('img')?.getAttribute('src')).toBe('app://mine.png');
  });

  it('draws nothing from the ledger', () => {
    const text = `Hi${ledger([])}`.replace(
      'version: 1',
      'version: 1\ncomments:\n  c1:\n    by: ada\n    at: 2026-10-13T22:30Z\n    text: |-\n      ![x](https://evil.example/?d=y)',
    );
    expect(drawn(editorWith(text, local, 0))).toHaveLength(0);
  });

  it('draws an image after a ledger that isn’t at the end', () => {
    const text = `Hi${ledger([])}\n![a](https://example.org/a.png)\n`;
    expect(drawn(editorWith(text, local, 0))).toHaveLength(1);
  });

  it('draws again when asked to', () => {
    let ready = false;
    const editor = editorWith('Hi\n\n![a](a.png)', () => (ready ? 'x://a' : null), 0);
    expect(drawn(editor)[0]?.querySelector('img')).toBeNull();
    ready = true;
    editor.refreshImages();
    expect(drawn(editor)[0]?.querySelector('img')).not.toBeNull();
  });

  it('draws an image at its natural width times the text size once it loads', () => {
    for (const [natural, width] of [
      [400, 'calc(400px * var(--rl-text-scale, 1))'],
      [0, ''],
    ] as const) {
      const [image] = drawn(editorWith('![Plan](https://example.com/plan.png)\n\nText.\n'));
      const img = image!.querySelector('img')!;
      expect(img.style.getPropertyValue('width')).toBe('');
      Object.defineProperty(img, 'naturalWidth', { value: natural });
      img.dispatchEvent(new Event('load'));
      expect(img.style.getPropertyValue('width')).toBe(width);
    }
  });
});

describe('opening an image', () => {
  const DOC = 'Hello ![A cat](img/a%20cat.png) and ![Web](https://example.com/w.png) end';

  function editorOpening(openImage?: (src: string) => void): Editor {
    const parent = document.createElement('div');
    document.body.append(parent);
    const editor = createEditor(parent, {
      doc: DOC,
      author,
      view: 'redlines',
      resolveImage: local,
      openImage,
    });
    forceParsing(editor.view, editor.view.state.doc.length, 10_000);
    editor.view.dispatch({ selection: { anchor: DOC.length } });
    open.push(editor);
    return editor;
  }

  /** A press, handed to the extension's handler alone: the editor's own handling needs a layout. */
  const pressed = (handler: ReturnType<typeof imagePress>, editor: Editor) => {
    const press = (target: Element, detail: number) => {
      const event = new MouseEvent('mousedown', {
        bubbles: true,
        cancelable: true,
        button: 0,
        detail,
      });
      Object.defineProperty(event, 'target', { value: target });
      return handler(event, editor.view);
    };
    return press;
  };

  it('hands the path of a local image, decoded, to the host on a double-click', () => {
    const opened: string[] = [];
    const editor = editorOpening();
    const press = pressed(
      imagePress((src) => opened.push(src)),
      editor,
    );
    const [cat] = editor.view.dom.querySelectorAll('.rl-image');
    expect(press(cat!, 1)).toBe(false);
    // The first click selects the image, and the second lands there: it is taken whole, so that it
    // selects no word.
    expect(press(editor.view.contentDOM, 2)).toBe(true);
    expect(opened).toEqual(['img/a cat.png']);
  });

  it('opens on a double-click on the picture itself, whatever the first press did (#1196)', () => {
    const opened: string[] = [];
    const editor = editorOpening();
    const press = pressed(
      imagePress((src) => opened.push(src)),
      editor,
    );
    const [cat] = editor.view.dom.querySelectorAll('.rl-image');
    // No first press was seen (it was late, or another handler took it): the second is still taken.
    expect(press(cat!, 2)).toBe(true);
    expect(opened).toEqual(['img/a cat.png']);
    // A third press selects no paragraph of its source, and opens nothing again.
    expect(press(cat!, 3)).toBe(true);
    expect(opened).toHaveLength(1);
    // Nor a double-click on a remote one: nothing to open, and no word selected.
    const web = editor.view.dom.querySelectorAll('.rl-image')[1];
    expect(press(web!, 2)).toBe(true);
    expect(opened).toHaveLength(1);
  });

  it('does nothing for a remote image, and selects no word either', () => {
    const opened: string[] = [];
    const editor = editorOpening();
    const press = pressed(
      imagePress((src) => opened.push(src)),
      editor,
    );
    const web = editor.view.dom.querySelectorAll('.rl-image')[1];
    press(web!, 1);
    expect(press(editor.view.contentDOM, 2)).toBe(true);
    expect(opened).toEqual([]);
  });

  it('does nothing for a double-click that did not start on an image', () => {
    const opened: string[] = [];
    const editor = editorOpening();
    const press = pressed(
      imagePress((src) => opened.push(src)),
      editor,
    );
    press(editor.view.contentDOM, 1);
    expect(press(editor.view.contentDOM, 2)).toBe(false);
    expect(opened).toEqual([]);
  });

  it('does nothing when the second press is late, or the text changed between them', () => {
    const opened: string[] = [];
    const editor = editorOpening();
    const press = pressed(
      imagePress((src) => opened.push(src)),
      editor,
    );
    const [cat] = editor.view.dom.querySelectorAll('.rl-image');
    const now = vi.spyOn(Date, 'now');
    now.mockReturnValue(1000);
    press(cat!, 1);
    now.mockReturnValue(1000 + 5000);
    expect(press(editor.view.contentDOM, 2)).toBe(false);
    now.mockReturnValue(1000);
    press(cat!, 1);
    editor.view.dispatch({ changes: { from: 0, insert: 'x' } });
    expect(press(editor.view.contentDOM, 2)).toBe(false);
    now.mockRestore();
    expect(opened).toEqual([]);
  });

  it('is part of the editor only with a host hook, which also registers the command', () => {
    const without = editorOpening();
    expect(without.commands.list().some(({ id }) => id === 'image.edit')).toBe(false);
    const withHook = editorOpening(() => {});
    expect(withHook.commands.list().some(({ id }) => id === 'image.edit')).toBe(true);
  });

  it('has a command for the image under the caret or in the selection', () => {
    const opened: string[] = [];
    const editor = editorOpening((src) => opened.push(src));
    const command = () => editor.commands.list().find(({ id }) => id === 'image.edit')!;
    expect(command().title).toBe('Edit Image in Preview');
    // The caret is at the end, off any image: disabled.
    expect(editor.getUiState().enabledCommands).not.toContain('image.edit');
    expect(editor.commands.run('image.edit')).toBe(false);
    // On the local image.
    editor.view.dispatch({ selection: { anchor: DOC.indexOf('cat') } });
    expect(editor.getUiState().enabledCommands).toContain('image.edit');
    expect(editor.commands.run('image.edit')).toBe(true);
    // In a selection that holds it.
    editor.view.dispatch({ selection: { anchor: 0, head: DOC.indexOf(' and') } });
    expect(editor.commands.run('image.edit')).toBe(true);
    // On the remote image: it has no file.
    editor.view.dispatch({ selection: { anchor: DOC.indexOf('example') } });
    expect(editor.commands.run('image.edit')).toBe(false);
    expect(opened).toEqual(['img/a cat.png', 'img/a cat.png']);
  });
});

describe('an image with a size (#526)', () => {
  it('draws an `<img>` tag as an image with its width, and keeps a tag with no src as source', () => {
    const editor = editorWith('Words <img src="cat.png" width="200"> more', local, 0);
    const [image] = drawn(editor);
    expect(image?.querySelector('img')?.style.width).toContain('200px');
    expect(drawn(editorWith('Words <img alt="no source"> more', local, 0))).toHaveLength(0);
    expect(drawn(editorWith('Words <b>bold</b> more', local, 0))).toHaveLength(0);
  });

  it('draws a tag alone on its line, an HTML block, as a block of its own', () => {
    const editor = editorWith('Before\n\n<img src="cat.png" width="200">\n\nAfter', local, 0);
    const [image] = drawn(editor);
    expect(image?.classList.contains('rl-image-own')).toBe(true);
    expect(image?.querySelector('img')?.style.width).toContain('200px');
    // A tag with more in its block is HTML, not an image.
    expect(drawn(editorWith('<img src="cat.png">\nmore text', local, 0))).toHaveLength(0);
  });

  it('has no handle on the edge an aligned image is anchored to', () => {
    // An image with no alignment is anchored at the left, as one that says so is (#1866).
    for (const [tag, kept] of [
      ['<img src="cat.png">', 'right'],
      ['<img src="cat.png" align="left">', 'right'],
      ['<img src="cat.png" align="right">', 'left'],
    ] as const) {
      const [image] = drawn(editorWith(tag, local, 0));
      const handles = [...image!.querySelectorAll('.rl-image-handle')];
      expect(handles.map((h) => h.className)).toEqual([
        expect.stringContaining(`rl-image-handle-${kept}`),
      ]);
    }
  });

  it('draws an image with no alignment at the left, and one the file places where it says (#1866)', () => {
    const placed = (tag: string) => {
      const [image] = drawn(editorWith(`Before\n\n${tag}\n\nAfter`, local, 0));
      return ['center', 'right', 'left'].filter((side) =>
        image?.classList.contains(`rl-image-${side}`),
      );
    };
    // No class is the left: the theme's `.rl-image-own` is a block whose picture starts its line.
    expect(placed('![A cat](cat.png)')).toEqual([]);
    expect(placed('<img src="cat.png" width="311">')).toEqual([]);
    expect(placed('<img src="cat.png" align="left">')).toEqual([]);
    expect(placed('<img src="cat.png" align="center">')).toEqual(['center']);
    expect(placed('<img src="cat.png" width="311" align="right">')).toEqual(['right']);
  });

  it('has a handle on each edge of a centered image, and none on an image that is only its alt text', () => {
    const [image] = drawn(
      editorWith('Before\n\n<img src="cat.png" alt="A cat" align="center">', local, 0),
    );
    expect(image?.querySelectorAll('.rl-image-handle')).toHaveLength(2);
    expect(image?.querySelector('.rl-image-handle-left')?.getAttribute('title')).toBe(
      'Drag to resize',
    );
    const [missing] = drawn(editorWith('Before\n\n![A cat](cat.png)', () => null, 0));
    expect(missing?.querySelectorAll('.rl-image-handle')).toHaveLength(0);
  });

  it('puts a handle inside the edge where outside is outside the text column (#676)', () => {
    const [image] = drawn(editorWith('Before\n\n![A cat](cat.png)', local, 0));
    const frame = image!.querySelector<HTMLElement>('.rl-image-frame')!;
    const line = document.createElement('div');
    line.className = 'cm-line';
    image!.replaceWith(line);
    line.append(image!);
    const rect = (left: number, right: number) => ({ left, right, width: right - left }) as DOMRect;
    line.getBoundingClientRect = () => rect(100, 700);
    // As wide as the column: both handles would lie in the margin.
    frame.getBoundingClientRect = () => rect(100, 700);
    frame.dispatchEvent(new Event('pointerenter'));
    expect(frame.classList.contains('rl-handle-in-left')).toBe(true);
    expect(frame.classList.contains('rl-handle-in-right')).toBe(true);
    // Narrower: they stand outside, as before.
    frame.getBoundingClientRect = () => rect(200, 600);
    frame.dispatchEvent(new Event('pointermove'));
    expect(frame.classList.contains('rl-handle-in-left')).toBe(false);
    expect(frame.classList.contains('rl-handle-in-right')).toBe(false);
  });

  /** A drag of the handle on `side` by `dx` px, of an image `width` px wide in a column of 600. */
  function drag(editor: Editor, side: 'left' | 'right', dx: number, width = 200, natural = 400) {
    const [image] = drawn(editor);
    const img = image!.querySelector('img')!;
    img.getBoundingClientRect = () => ({ width }) as DOMRect;
    Object.defineProperty(img, 'naturalWidth', { value: natural });
    const line = document.createElement('div');
    Object.defineProperty(line, 'clientWidth', { value: 600 });
    line.className = 'cm-line';
    line.append(image!);
    document.body.append(line);
    const handle = image!.querySelector<HTMLElement>(`.rl-image-handle-${side}`)!;
    handle.setPointerCapture = () => {};
    handle.releasePointerCapture = () => {};
    const event = (type: string, x: number) => {
      const found = new MouseEvent(type, {
        clientX: x,
        button: 0,
        bubbles: true,
        cancelable: true,
      });
      return Object.assign(found, { pointerId: 1 });
    };
    handle.dispatchEvent(event('pointerdown', 100));
    handle.dispatchEvent(event('pointermove', 100 + dx));
    const live = img.style.width;
    handle.dispatchEvent(event('pointerup', 100 + dx));
    return { live, after: img.style.width };
  }

  it('resizes with a drag: the image follows the pointer, and the width is written at its end', () => {
    // An image at the left grows at its right edge, which follows the pointer (#1866).
    const editor = editorWith('Before\n\n![A cat](cat.png)\n\nAfter', local, 0);
    // Its position: the widget replaces the image at 8.
    editor.view.posAtDOM = () => 8;
    const { live } = drag(editor, 'right', 50);
    expect(live).toBe('250px');
    expect(editor.getDoc()).toBe('Before\n\n<img src="cat.png" alt="A cat" width="250">\n\nAfter');
  });

  it('grows a centered image at both edges: the edge is at twice the distance', () => {
    const editor = editorWith(
      'Before\n\n<img src="cat.png" alt="A cat" align="center">\n\nAfter',
      local,
      0,
    );
    editor.view.posAtDOM = () => 8;
    const { live } = drag(editor, 'right', 50);
    expect(live).toBe('300px');
    expect(editor.getDoc()).toBe(
      'Before\n\n<img src="cat.png" alt="A cat" align="center" width="300">\n\nAfter',
    );
  });

  it('takes the left handle the other way, and keeps the least width', () => {
    const editor = editorWith(
      'Before\n\n<img src="cat.png" alt="A cat" align="right">\n\nAfter',
      local,
      0,
    );
    editor.view.posAtDOM = () => 8;
    const { live } = drag(editor, 'left', 200);
    expect(live).toBe('24px');
    expect(editor.getDoc()).toBe(
      'Before\n\n<img src="cat.png" alt="A cat" align="right" width="24">\n\nAfter',
    );
  });

  it('stops at the column', () => {
    const editor = editorWith('Before\n\n![A cat](cat.png)\n\nAfter', local, 0);
    editor.view.posAtDOM = () => 8;
    expect(drag(editor, 'right', 500, 200, 2000).live).toBe('600px');
  });

  it('gives the image its own size again when it is dragged to it', () => {
    const editor = editorWith('Before\n\n<img src="cat.png" width="100">\n\nAfter', local, 0);
    editor.view.posAtDOM = () => 8;
    // 100 px wide, its own size 400, the column 600: 100 + 300 = 400.
    drag(editor, 'right', 300, 100, 400);
    expect(editor.getDoc()).toBe('Before\n\n![](cat.png)\n\nAfter');
  });
});
