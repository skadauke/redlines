// @vitest-environment happy-dom
// An image's size and alignment (#526): the text a size is written as, the commands for a host's
// Image menu, Track Changes on and off, and Undo.
import { forceParsing } from '@codemirror/language';
import {
  acceptAll,
  acceptMarks,
  applyChanges,
  newestView,
  originalView,
  parse,
  rejectAll,
  rejectMarks,
} from '@redlines/format';
import { readAs } from '@redlines/format/oracle';
import { afterEach, describe, expect, it } from 'vitest';
import { registerImageWidths, type Script, runScript, scriptRows } from './blocks/script.ts';
import { undo } from './history/index.ts';
import { startCrop } from './image-crop.ts';
import {
  canPointImage,
  IMAGE_IN_DEFINITION,
  IMAGE_IN_HEADING,
  IMAGE_PARTS_PARAGRAPH,
  imageInSelection,
  imageText,
  lookEdit,
  setImageAlt,
  setImageLook,
} from './image-size.ts';
import { createEditor, type Editor } from './index.ts';
import { isWidenedNotice } from './tracked/intent.ts';

const open: Editor[] = [];
afterEach(() => {
  for (const editor of open.splice(0)) editor.destroy();
  document.body.replaceChildren();
});

/** An editor on `doc` with the caret at `at` (the start of the document by default). */
function load(doc: string, at = 0, notices: string[] = []) {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, {
    doc,
    author: { handle: 'ada', name: 'Ada Lovelace' },
    onNotice: (message) => {
      if (!isWidenedNotice(message)) notices.push(message);
    },
    // A host with an Image menu, which is what has the commands.
    openImage: () => {},
  });
  open.push(editor);
  // Commands that write a width, as a drag of a handle does: the menu's steps go from the width a
  // picture is drawn at, which nothing lays out here.
  registerImageWidths(editor, (message) => {
    if (!isWidenedNotice(message)) notices.push(message);
  });
  editor.view.dispatch({ selection: { anchor: at } });
  forceParsing(editor.view, editor.view.state.doc.length, 5000);
  return editor;
}

/** The text of the image at the caret with the look, or null where it changes nothing. */
function written(doc: string, look: Parameters<typeof imageText>[1], at = 0): string | null {
  const { view } = load(doc, at);
  const image = imageInSelection(view.state)!;
  const edit = lookEdit(view.state, image, look);
  return edit ? edit.changes[0]!.insert : null;
}

describe('the text an image is written as', () => {
  it('reads a lone tag as the image when a substitution\u2019s closer is on the line after it (#628)', () => {
    const doc =
      '<!--sub k3x9 ![A cat](a.png)-->\n\n<img src="a.png" alt="A cat" width="240">\n<!--/k3x9-->\n';
    const at = doc.indexOf('<img');
    const { view } = load(doc, at);
    const image = imageInSelection(view.state)!;
    expect(image.form).toBe('tag');
    expect(doc.slice(image.from, image.to)).toBe('<img src="a.png" alt="A cat" width="240">');
  });

  it('turns a Markdown image into a tag with its width, keeping its alt text and its title', () => {
    expect(written('![A cat](cat.png "Tip")', { width: 320 })).toBe(
      '<img src="cat.png" alt="A cat" title="Tip" width="320">',
    );
  });

  it('writes no alt for an image that has none', () => {
    expect(written('![](cat.png)', { width: 320 })).toBe('<img src="cat.png" width="320">');
  });

  it('reads what Markdown reads in the destination, alt text and title', () => {
    expect(written('![a \\* b &amp; c](<my cat.png> "say \\"hi\\"")', { width: 5 })).toBe(
      '<img src="my cat.png" alt="a * b &amp; c" title="say &quot;hi&quot;" width="5">',
    );
  });

  it('writes the width of a tag where it was, and takes the height away: the aspect follows', () => {
    expect(written('<img src="a.png" width="200" height="100" class="x">', { width: 300 })).toBe(
      '<img src="a.png" class="x" width="300">',
    );
  });

  it('gives an image its own size again as Markdown, when nothing else is in the tag', () => {
    expect(
      written('<img src="cat.png" alt="A cat" title="Tip" width="320">', { width: null }),
    ).toBe('![A cat](cat.png "Tip")');
  });

  it('keeps the tag when something would be lost, and takes the width away', () => {
    expect(written('<img src="a.png" width="200" class="x">', { width: null })).toBe(
      '<img src="a.png" class="x">',
    );
    expect(written('<img src="a b.png" width="200">', { width: null })).toBe('<img src="a b.png">');
    expect(written('<img src="a.png" alt="*a*" width="200">', { width: null })).toBe(
      '<img src="a.png" alt="*a*">',
    );
  });

  it('changes nothing for an image that is as asked', () => {
    expect(written('![A cat](cat.png)', { width: null })).toBeNull();
    expect(written('<img src="a.png" width="200">', { width: 200 })).toBeNull();
    // An image with no alignment stands at the left already (#1866), and so does one that says so.
    expect(written('![](a.png)', { align: 'left' })).toBeNull();
    expect(written('<img src="a.png" width="200">', { align: 'left' })).toBeNull();
    expect(written('<img src="a.png" align="left">', { align: 'left' })).toBeNull();
    expect(written('<img src="a.png" align="center">', { align: 'center' })).toBeNull();
  });

  it('writes an alignment as a center or a right, and the left as none (#1866)', () => {
    expect(written('![](a.png)', { align: 'center' })).toBe('<img src="a.png" align="center">');
    expect(written('![](a.png)', { align: 'right' })).toBe('<img src="a.png" align="right">');
    expect(written('<img src="a.png" align="right" width="9">', { align: 'left' })).toBe(
      '<img src="a.png" width="9">',
    );
    expect(written('<img src="a.png" align="right" width="9">', { align: 'center' })).toBe(
      '<img src="a.png" align="center" width="9">',
    );
    // Neither a width nor an alignment is left: Markdown again.
    expect(written('<img src="a.png" align="center">', { align: 'left' })).toBe('![](a.png)');
  });

  it('reads no alignment, and one it has no word for, as the left (#1866)', () => {
    const alignOf = (doc: string) => imageInSelection(load(doc).view.state)?.align;
    expect(alignOf('![](a.png)')).toBe('left');
    expect(alignOf('<img src="a.png" width="311">')).toBe('left');
    expect(alignOf('<img src="a.png" align="left">')).toBe('left');
    expect(alignOf('<img src="a.png" align="middle">')).toBe('left');
    expect(alignOf('<img src="a.png" align="center">')).toBe('center');
    expect(alignOf('<img src="a.png" align="Right">')).toBe('right');
  });

  it('reads a width of pixels and a width that is not', () => {
    const { view } = load('<img src="a.png" width="50%"> <img src="b.png" width="120px">');
    expect(imageInSelection(view.state)).toMatchObject({ width: null, widthText: '50%' });
    view.dispatch({ selection: { anchor: 33 } });
    expect(imageInSelection(view.state)).toMatchObject({ width: 120, widthText: null });
  });

  it('survives its own round trips, from Markdown to a tag and back', () => {
    const alts = ['', 'A cat', 'a "quoted" cat', 'x & y', 'two  spaces', 'ünïcode ✓'];
    const titles = [null, 'Tip', 'A "quoted" tip', 'a & b'];
    const srcs = ['cat.png', 'img/cat%20two.png', 'https://example.com/a.png?x=1&y=2', '../up.png'];
    for (const alt of alts) {
      for (const title of titles) {
        for (const src of srcs) {
          const markdown =
            `![${alt}](${src}` + (title === null ? '' : ` "${title.replace(/"/g, '\\"')}"`) + ')';
          const tag = written(markdown, { width: 100 });
          expect(tag, markdown).toMatch(/^<img /);
          const back = written(tag!, { width: null })!;
          // The tag goes back to Markdown only where it is the same image: the escapes of a quote
          // or an ampersand are another way of writing it.
          expect(imageOf(back), `${markdown} through ${tag} gave ${back}`).toEqual(
            imageOf(markdown),
          );
        }
      }
    }
  }, 60_000);
});

/** What an image says, however it is written. */
function imageOf(doc: string) {
  const { view } = load(doc);
  const { src, alt, title } = imageInSelection(view.state)!;
  return { src, alt, title };
}

describe('the commands of an image', () => {
  it('sizes the image under the caret, and gives its own size back, with one Undo for each', () => {
    const editor = load('Words ![A cat](cat.png) more', 6);
    const { view } = editor;
    expect(editor.commands.run('script.image.width.360')).toBe(true);
    const sized = view.state.doc.toString();
    expect(sized).toMatch(/^Words <img src="cat.png" alt="A cat" width="\d+"> more$/);
    expect(editor.commands.run('image.size.original')).toBe(true);
    expect(view.state.doc.toString()).toBe('Words ![A cat](cat.png) more');
    // One Undo takes back each: the size, then the first size.
    undo(view);
    expect(view.state.doc.toString()).toBe(sized);
    undo(view);
    expect(view.state.doc.toString()).toBe('Words ![A cat](cat.png) more');
  });

  it('offers no sizes of its own but its steps and its original size (#2344)', () => {
    const editor = load('![](cat.png)');
    const ids = editor.commands
      .list()
      .map(({ id }) => id)
      .filter((id) => id.startsWith('image.size.'));
    expect(ids).toEqual(['image.size.bigger', 'image.size.smaller', 'image.size.original']);
  });

  it('aligns, and marks the alignment it has', () => {
    const editor = load('![](cat.png)');
    expect(editor.commands.run('image.align.right')).toBe(true);
    expect(editor.view.state.doc.toString()).toBe('<img src="cat.png" align="right">');
    expect(editor.getUiState().activeCommands).toContain('image.align.right');
    expect(editor.getUiState().activeCommands).not.toContain('image.align.left');
    expect(editor.commands.run('image.align.center')).toBe(true);
    expect(editor.view.state.doc.toString()).toBe('<img src="cat.png" align="center">');
    expect(editor.getUiState().activeCommands).toContain('image.align.center');
    expect(editor.commands.run('image.align.left')).toBe(true);
    expect(editor.view.state.doc.toString()).toBe('![](cat.png)');
  });

  it('marks the left for an image that has no alignment, which is where it is drawn (#1866)', () => {
    for (const doc of ['![](cat.png)', '<img src="cat.png" width="311">']) {
      const active = load(doc).getUiState().activeCommands;
      expect(active).toContain('image.align.left');
      expect(active).not.toContain('image.align.center');
      expect(active).not.toContain('image.align.right');
    }
    // An image among words is not placed: no alignment is its own.
    const among = load('Words ![](cat.png) more.', 8).getUiState().activeCommands;
    expect(among.filter((id) => id.startsWith('image.align.'))).toEqual([]);
  });

  // A picture that is all of a list item's line is on a line of its own (#2332): the only content of
  // an item, or the line after a line break in one, in a task, a numbered and a nested item, and in
  // a quote. It takes Align Left, Center and Right, with Track Changes off and on.
  describe('a picture that is all of an item’s line (#2332)', () => {
    const shapes: [string, string][] = [
      ['the only content of an item', '- Glass chimneys\n- ![](cat.png)\n- Two cans of oil\n'],
      ['after a line break in an item', '- Cotton wicks\\\n  ![](cat.png)\n- Two cans of oil\n'],
      ['a task', '- [ ] ![](cat.png)\n'],
      ['a numbered item', '1. Glass chimneys\n2. ![](cat.png)\n'],
      ['a nested item', '- Glass chimneys\n  - ![](cat.png)\n'],
      ['an item in a quote', '> - ![](cat.png)\n'],
      ['a quote', '> ![](cat.png)\n'],
      // (the review of #2366: under a callout's opener, and after a line break in a quote)
      ['under a callout’s opener', '> [!NOTE]\n> ![](cat.png)\n'],
      ['after a line break in a quote', '> Cotton wicks\\\n> ![](cat.png)\n'],
    ];
    for (const [shape, doc] of shapes) {
      for (const tracking of [false, true]) {
        it(`${shape}, ${tracking ? 'tracked' : 'untracked'}`, () => {
          const at = doc.indexOf('![');
          const editor = load(doc, at + 1);
          if (tracking) editor.setTracking(true, { inFile: false });
          const state = editor.getUiState();
          for (const align of ['left', 'center', 'right']) {
            expect(state.disabledReasons[`image.align.${align}`]).toBeUndefined();
          }
          expect(state.activeCommands).toContain('image.align.left');
          expect(editor.commands.run('image.align.center')).toBe(true);
          const text = editor.view.state.doc.toString();
          const shown = tracking ? newestView(text).text : text;
          expect(shown).toBe(doc.replace('![](cat.png)', '<img src="cat.png" align="center">'));
          if (tracking) expect(originalView(text).text).toBe(doc);
          expect(editor.getUiState().activeCommands).toContain('image.align.center');
          expect(editor.commands.run('image.align.right')).toBe(true);
          expect(editor.getUiState().activeCommands).toContain('image.align.right');
        });
      }
    }

    it('keeps a picture beside an item’s words in its line', () => {
      for (const doc of [
        '- Wicks ![](cat.png)\n',
        '- ![](cat.png) wicks\n',
        '> Wicks ![](cat.png)\n',
        // (a line that only looks like an item's, in a paragraph: a `2.` can't interrupt one)
        'Text here\n2. ![](cat.png)\n',
        // (a soft break in a quote: the picture runs on in the words' line)
        '> Cotton wicks\n> ![](cat.png)\n',
        // (a hard break, then a line that only looks like an item's)
        'Text here\\\n2. ![](cat.png)\n',
        '> text\n> 3. ![](cat.png)\n',
      ]) {
        const editor = load(doc, doc.indexOf('![') + 1);
        expect(editor.getUiState().disabledReasons['image.align.center']).toMatch(
          /line of its own/,
        );
      }
    });
  });

  it('is disabled where there is no image, and the original size where there is no size', () => {
    const none = load('Just words.');
    expect(none.getUiState().enabledCommands).not.toContain('image.size.bigger');
    expect(none.commands.run('image.size.bigger')).toBe(false);
    const plain = load('![](cat.png)');
    expect(plain.getUiState().enabledCommands).toContain('image.size.bigger');
    expect(plain.getUiState().enabledCommands).not.toContain('image.size.original');
  });

  it('disables Align on an image among words, with the reason, and keeps Size', () => {
    const editor = load('Words ![](cat.png) more.', 8);
    const state = editor.getUiState();
    for (const align of ['left', 'center', 'right']) {
      expect(state.enabledCommands).not.toContain(`image.align.${align}`);
      expect(state.disabledReasons[`image.align.${align}`]).toMatch(/line of its own/);
      expect(editor.commands.run(`image.align.${align}`)).toBe(false);
    }
    expect(state.enabledCommands).toContain('image.size.bigger');
    expect(state.enabledCommands).toContain('image.size.smaller');
    // Alone on its line, with other lines around, it can be placed.
    const alone = load('Words.\n\n![](cat.png)\n\nMore.', 9);
    expect(alone.getUiState().enabledCommands).toContain('image.align.center');
  });

  it('sizes a remote image too', () => {
    const editor = load('![](https://example.com/cat.png)');
    editor.commands.run('script.image.width.180');
    expect(editor.view.state.doc.toString()).toMatch(
      /^<img src="https:\/\/example.com\/cat.png" width="\d+">$/,
    );
  });

  it('parts the paragraph under an image that would become an HTML block', () => {
    const editor = load('![](cat.png)\nmore **text**');
    editor.commands.run('script.image.width.360');
    expect(editor.view.state.doc.toString()).toMatch(
      /^<img src="cat.png" width="\d+">\n\nmore \*\*text\*\*$/,
    );
  });
});

describe('where the tag would be an HTML block', () => {
  /** The file after the command on the image at the caret, untracked, and what it said. */
  function after(doc: string, at = 0) {
    const notices: string[] = [];
    const editor = load(doc, at, notices);
    editor.commands.run('script.image.width.360');
    return { text: editor.view.state.doc.toString(), notices };
  }

  // A marker on the image's line stays where it is, and the tag is not a block of its own there.
  scriptRows([
    {
      name: 'a split after the image stays after it',
      doc: '‸![a](b.png)<split>⏎more',
      keys: [{ command: 'script.image.width.360' }],
      tc: false,
      others: 'bo',
      // The paragraph is parted, as without the split: the tag alone would take `more` in as raw
      // HTML in the newest view. The split goes under the blank line, on a line of its own, an HTML
      // block that ends there; after the tag on its line it would make the line a paragraph, which
      // the newest view doesn't read (#1332).
      expect: {
        file: '<img src="b.png" alt="a" width="360">⏎⏎<split>⏎more',
        newest: '<img src="b.png" alt="a" width="360">⏎⏎⏎more',
      },
    },
    {
      name: 'in a quote, the split goes under the quote’s blank line',
      doc: '> ‸![a](b.png)<split>⏎> more',
      keys: [{ command: 'script.image.width.360' }],
      tc: false,
      others: 'bo',
      expect: { file: '> <img src="b.png" alt="a" width="360">⏎>⏎> <split>⏎> more' },
    },
    {
      // The review of #2008: at column 0 the split would leave the list, and was refused.
      name: 'in a list item, the split goes under the blank line in the item’s indent',
      doc: '- one⏎- ‸![a](b.png)<split>⏎  more text⏎- three',
      keys: [{ command: 'script.image.width.360' }],
      tc: false,
      others: 'bo',
      expect: {
        file: '- one⏎- <img src="b.png" alt="a" width="360">⏎⏎  <split>⏎  more text⏎- three',
      },
    },
    {
      // A deletion's or a replacement's opener alone on a line is what the untracked writer refuses:
      // the person is told to decide it, in words true with Track Changes off.
      name: 'another person’s deletion after the image is asked to be decided first',
      doc: '‸![a](b.png)<del  gone>⏎more text',
      keys: [{ command: 'script.image.width.360' }],
      tc: false,
      others: 'bo',
      expect: {
        file: '![a](b.png)<del  gone>⏎more text',
        refusal: IMAGE_PARTS_PARAGRAPH,
      },
    },
    {
      name: 'and so is their insertion at the next line’s start, written as a replacement',
      doc: '‸![a](b.png)<sub ⏎>⏎New </sub>more text',
      keys: [{ command: 'script.image.width.360' }],
      tc: false,
      others: 'bo',
      expect: { file: '![a](b.png)<sub ⏎>⏎New </sub>more text', refusal: IMAGE_PARTS_PARAGRAPH },
    },
    {
      name: 'the author’s own split too',
      doc: '‸![a](b.png)<split>⏎more',
      keys: [{ command: 'script.image.width.360' }],
      tc: false,
      expect: { file: '<img src="b.png" alt="a" width="360">⏎⏎<split>⏎more' },
    },
    {
      // The image and the parting are a replacement (format §3.12), as without the split; the
      // split stays the other person's, under it.
      name: 'with Track Changes on, a replacement that reads alike in every order',
      doc: '‸![a](b.png)<split>⏎more',
      keys: [{ command: 'script.image.width.360' }],
      tc: true,
      others: 'bo',
      // The parting is in the replacement's new text, and its closer starts the line of the split:
      // after the tag on its line it would make the tag a paragraph (format §3.5, #2005).
      expect: {
        file: '<sub ![a](b.png)>⏎⏎<img src="b.png" alt="a" width="360">⏎⏎</sub><split>⏎more',
        newest: '<img src="b.png" alt="a" width="360">⏎⏎⏎more',
      },
    },
  ]);

  it('lets the other person reject their split alone while the size is pending (the review of #2086)', () => {
    const bo =
      'more\n\n<!-- redlines\nversion: 1\nmarks:\n  k3x9: {by: bo, at: 2026-11-01T10:00Z}\n-->\n';
    const editor = load(`![a](b.png)<!--split k3x9-->\n${bo}`);
    editor.setTracking(true, { inFile: false });
    expect(editor.commands.run('script.image.width.360')).toBe(true);
    const sized = editor.getDoc();
    expect(sized).toContain('\n<!--/');
    editor.reject('k3x9');
    const after = editor.getDoc();
    expect(parse(after).marks.map((mark) => mark.kind)).toEqual(['sub']);
    expect(originalView(after).text).toBe(originalView(sized).text);
    expect(newestView(after).text).toBe('<img src="b.png" alt="a" width="360">\n\nmore\n');
    expect(applyChanges(after, rejectAll(after)).startsWith('![a](b.png)more\n')).toBe(true);
    expect(
      applyChanges(after, acceptAll(after)).startsWith(
        '<img src="b.png" alt="a" width="360">\n\nmore\n',
      ),
    ).toBe(true);
  });

  it('does not part a tight list: the next item ends the block', () => {
    expect(after('- ![a](b.png)\n- other', 2).text).toBe(
      '- <img src="b.png" alt="a" width="360">\n- other',
    );
    expect(after('1. ![a](b.png)\n2. two', 3).text).toBe(
      '1. <img src="b.png" alt="a" width="360">\n2. two',
    );
  });

  it('parts a paragraph before a heading line the block would take, and says so for a setext heading', () => {
    expect(after('![a](b.png)\n# Heading').text).toBe(
      '<img src="b.png" alt="a" width="360">\n\n# Heading',
    );
    for (const doc of ['![a](b.png)\n---', '![a](b.png)\nmore\n===']) {
      const { text, notices } = after(doc);
      expect(text).toBe(doc);
      expect(notices).toEqual([IMAGE_IN_HEADING]);
    }
  });

  it('writes a pipe in a table cell as a character reference, and keeps the tag for it', () => {
    const table = '| x |\n|---|\n| ![a\\|b](b.png) |';
    const { text } = after(table, table.indexOf('!['));
    expect(text).toContain('<img src="b.png" alt="a&#124;b" width="360">');
    const editor = load(text, text.indexOf('<img'));
    editor.commands.run('image.size.original');
    expect(editor.view.state.doc.toString()).toContain('<img src="b.png" alt="a&#124;b">');
  });
});

const sized = 'script.image.width.360';

/** Rows whose file the markers write with Track Changes on. */
const rows: Script[] = [
  {
    name: 'an image among words is replaced whole, and the tag is the new text',
    doc: 'Words ‸![A cat](a.png) more',
    keys: [{ command: sized }],
    tc: true,
    expect: { original: 'Words ![A cat](a.png) more' },
  },
  {
    name: 'a tag that gets its own size back is replaced by Markdown',
    doc: 'Words ‸<img src="a.png" alt="A cat" width="200"> more',
    keys: [{ command: 'image.size.original' }],
    tc: true,
    expect: { newest: 'Words ![A cat](a.png) more' },
  },
  {
    name: 'an image in a list item',
    doc: '- item ‸![](a.png)',
    keys: [{ command: sized }],
    tc: true,
    expect: { original: '- item ![](a.png)' },
  },
  {
    name: 'an image in a quote',
    doc: '> words ‸![](a.png) more',
    keys: [{ command: sized }],
    tc: true,
    expect: { original: '> words ![](a.png) more' },
  },
  {
    name: 'an image on the last line of a paragraph',
    doc: 'text⏎‸![](a.png)⏎⏎Two.',
    keys: [{ command: sized }],
    tc: true,
    expect: { original: 'text⏎![](a.png)⏎⏎Two.' },
  },
  {
    name: 'two changes of the same image: the second is part of the first',
    doc: 'Words ‸![](a.png) more',
    keys: [{ command: 'script.image.width.180' }, { command: 'script.image.width.540' }],
    tc: true,
    expect: { original: 'Words ![](a.png) more' },
  },
  {
    name: 'an image in another person’s pending insertion is theirs to decide',
    doc: 'Intro <ins>words ‸![](a.png) more</ins>',
    keys: [{ command: sized }],
    tc: true,
    others: 'bo',
    expect: {},
  },
  {
    // The tag alone on a line is an HTML block, which micromark reads without the <p> that the
    // marker after it makes in the file (#nnn): the writer puts the closer on the tag's line.
    name: 'an image alone in its paragraph (known: reads as a block once decided)',
    doc: 'One.⏎⏎‸![A cat](a.png)⏎⏎Two.',
    keys: [{ command: sized }],
    tc: true,
    expect: { original: 'One.⏎⏎![A cat](a.png)⏎⏎Two.' },
  },
  {
    name: 'a size with Track Changes off is one plain change',
    doc: 'One.⏎⏎‸![A cat](a.png)⏎⏎Two.',
    keys: [{ command: sized }],
    tc: false,
    expect: { file: 'One.⏎⏎<img src="a.png" alt="A cat" width="360">⏎⏎Two.' },
  },
];
scriptRows(rows, 60_000);

describe('with Track Changes on', () => {
  it('writes the whole image as a substitution that every decision reads the same', () => {
    const result = runScript({
      name: 'x',
      doc: 'Words ‸![A cat](a.png "Tip") more',
      keys: [{ command: sized }],
      tc: true,
      expect: {},
    });
    const marks = parse(result.file).marks;
    expect(marks.map((mark) => mark.kind)).toEqual(['sub']);
    expect(result.file).toMatch(
      /Words <!--sub \w{4} !\[A cat\]\(a\.png "Tip"\)--><img src="a\.png" alt="A cat" title="Tip" width="\d+"><!--\/\w{4}--> more/,
    );
  });

  it('writes an image with its paragraph under it as a replacement of the paragraph, in every order', () => {
    const notices: string[] = [];
    const original = '![](a.png)\nmore **text**';
    const editor = load(original, 0, notices);
    editor.setTracking(true, { inFile: false });
    expect(editor.commands.run('script.image.width.360')).toBe(true);
    expect(notices).toEqual([]);
    const written = editor.view.state.doc.toString();
    expect(written).toContain('<!--sub ');
    expect(originalView(written).text).toBe(original);
    expect(newestView(written).text).toMatch(/width="\d+"/);
    expect(originalView(applyChanges(written, rejectAll(written))).text).toBe(original);
    expect(newestView(applyChanges(written, acceptAll(written))).text).toBe(
      newestView(written).text,
    );
  });
});

describe('a reference-style picture (#1849)', () => {
  const pictureOf = (doc: string) => imageInSelection(load(doc).view.state);

  it('takes its address from its definition, in every form micromark reads', () => {
    for (const doc of [
      '![a picture][pic]\n\n[pic]: picture.png\n',
      '![a picture][PIC]\n\n[pic]: <picture.png> "A title"\n',
      '![pic][]\n\n[pic]: picture.png\n',
      '![pic]\n\n[pic]: picture.png\n',
    ]) {
      expect(pictureOf(doc), doc).toMatchObject({
        from: 0,
        form: 'markdown',
        src: 'picture.png',
        base: null,
        block: null,
      });
    }
    expect(pictureOf('![a picture][pic]\n\n[pic]: picture.png\n')?.alt).toBe('a picture');
    // The first definition of a label is the one that counts.
    expect(pictureOf('![a][pic]\n\n[pic]: one.png\n[pic]: two.png\n')?.src).toBe('one.png');
  });

  it('matches its label as micromark does: case folded down, then up', () => {
    // `ẞ` is `ß` in lower case and `SS` in upper case, as `ss` is.
    expect(pictureOf('![a][ẞ]\n\n[ss]: picture.png\n')?.src).toBe('picture.png');
    expect(pictureOf('![a][a\tb]\n\n[A  B]: picture.png\n')?.src).toBe('picture.png');
  });

  it('is the text it reads as where nothing defines its label', () => {
    expect(pictureOf('![a picture][pic]\n')).toBeNull();
    expect(pictureOf('![a picture][pic]\n\n[other]: picture.png\n')).toBeNull();
  });

  it('keeps its label when its alt text changes, where the label was its text', () => {
    const altered = (doc: string) => {
      const { view } = load(doc);
      setImageAlt(view, 'A new alt');
      return view.state.doc.toString().split('\n')[0];
    };
    expect(altered('![a picture][pic]\n\n[pic]: picture.png\n')).toBe('![A new alt][pic]');
    expect(altered('![pic][]\n\n[pic]: picture.png\n')).toBe('![A new alt][pic]');
    expect(altered('![pic]\n\n[pic]: picture.png\n')).toBe('![A new alt][pic]');
  });
});

// Every command on a reference-style picture (the review of #2011): its address is in a definition
// that other pictures may share, and its text has none for a size, an alignment or a crop to go
// with. Each such command is disabled with its reason, and none writes anything; the alt text, Edit
// in Preview and deletion (`blocks/reference-picture.test.ts`) act on the picture alone.
describe('the commands on a reference-style picture (#1849)', () => {
  const REFERENCE = '![a picture][pic]\n\n[pic]: picture.png\n';
  const INLINE = '![a picture](picture.png)\n';
  const COMMANDS = [
    'image.size.bigger',
    'image.size.smaller',
    'image.size.original',
    'image.align.left',
    'image.align.center',
    'image.align.right',
    'image.crop',
  ];

  /** An editor with an Image menu and Crop, the picture drawn, the caret in it. */
  function menu(doc: string, tracking: boolean, notices: string[] = []) {
    const parent = document.createElement('div');
    document.body.append(parent);
    const cropped: string[] = [];
    const editor = createEditor(parent, {
      doc,
      tracking,
      author: { handle: 'ada', name: 'Ada Lovelace' },
      onNotice: (message) => {
        if (!isWidenedNotice(message)) notices.push(message);
      },
      resolveImage: (src) => `app://${src}`,
      openImage: () => {},
      cropImage: (src) => {
        cropped.push(src);
        return Promise.resolve('picture-crop.png');
      },
    });
    open.push(editor);
    forceParsing(editor.view, doc.length, 5000);
    editor.view.dispatch({ selection: { anchor: 1 } });
    return { editor, cropped };
  }

  for (const tracking of [true, false]) {
    it(`disables size, alignment and crop with the reason, Track Changes ${tracking ? 'on' : 'off'}`, () => {
      const { editor } = menu(REFERENCE, tracking);
      const reasons = editor.getUiState().disabledReasons;
      for (const id of COMMANDS) expect(reasons[id], id).toBe(IMAGE_IN_DEFINITION);
      // Its alt text and the file itself are the picture's to change.
      expect(reasons['image.edit']).toBeUndefined();
      // The same picture written with its address has them.
      const inline = menu(INLINE, tracking).editor.getUiState().disabledReasons;
      for (const id of COMMANDS.filter((id) => id !== 'image.size.original')) {
        expect(inline[id], id).toBeUndefined();
      }
    });

    it(`writes no size or alignment, and says why, Track Changes ${tracking ? 'on' : 'off'}`, () => {
      const notices: string[] = [];
      const { editor } = menu(REFERENCE, tracking, notices);
      // As the menu and a drag on a handle write it (`setImageLook`).
      for (const look of [{ width: 120 }, { align: 'center' as const }, { width: null }]) {
        expect(setImageLook(editor.view, look, undefined, (m) => notices.push(m))).toBe(false);
      }
      expect(editor.view.state.doc.toString()).toBe(REFERENCE);
      expect(notices).toEqual([IMAGE_IN_DEFINITION, IMAGE_IN_DEFINITION, IMAGE_IN_DEFINITION]);
    });

    it(`writes no cropped copy, Track Changes ${tracking ? 'on' : 'off'}`, () => {
      const { editor, cropped } = menu(REFERENCE, tracking);
      expect(editor.commands.run('image.crop')).toBe(false);
      expect(
        startCrop(
          editor.view,
          () => Promise.resolve('x.png'),
          () => {},
        ),
      ).toBeNull();
      expect(cropped).toEqual([]);
      expect(document.querySelector('.rl-crop')).toBeNull();
      // Asked before a copy is written: a copy that nothing could point to is never made.
      expect(canPointImage(editor.view.state, 0)).toBe(false);
      expect(canPointImage(menu(INLINE, tracking).editor.view.state, 0)).toBe(true);
      expect(editor.view.state.doc.toString()).toBe(REFERENCE);
    });
  }

  it('is drawn with no handles to resize it', () => {
    const drawn = (doc: string) => {
      // The caret in the words below, so that the picture is drawn, not its source.
      const { editor } = menu(`${doc}\nWords.\n`, false);
      editor.view.dispatch({ selection: { anchor: editor.view.state.doc.length - 2 } });
      const content = editor.view.contentDOM;
      return {
        pictures: content.querySelectorAll('.rl-image img').length,
        handles: content.querySelectorAll('.rl-image-handle').length,
      };
    };
    expect(drawn(REFERENCE)).toEqual({ pictures: 1, handles: 0 });
    // The same picture with its address has its handles (one, on the side it isn't anchored to).
    expect(drawn(INLINE).pictures).toBe(1);
    expect(drawn(INLINE).handles).toBeGreaterThan(0);
  });
});

// A picture with a line of text right under it (a caption), another person's mark in that line:
// sizing it with Track Changes on replaces the picture's line, and the caption keeps the mark live
// and theirs (#2374). It was written as a replacement of the whole paragraph, the mark in its old
// text.
describe('sizing a picture with a caption under it, another person’s mark in the caption (#2374)', () => {
  const people = 'version: 1\npeople:\n  ada: {name: Ada Lovelace}\n  bo: {name: Bo Chen}\n';
  const ledger = (kind: string) =>
    kind === 'comment'
      ? `\n<!-- redlines\n${people}comments:\n  q7c2:\n    by: bo\n    at: 2026-10-31T09:00Z\n    text: Which?\n-->\n`
      : `\n<!-- redlines\n${people}marks:\n  q7c2: {by: bo, at: 2026-10-31T09:00Z}\n-->\n`;
  const captions: [string, string][] = [
    ['comment', 'caption <!--cmt q7c2-->words<!--/q7c2--> here'],
    ['insertion', 'caption <!--ins q7c2-->words<!--/q7c2--> here'],
    ['deletion', 'caption <!--del q7c2 gone-->words here'],
    ['split', 'caption words<!--split q7c2-->\n{P}here'],
  ];
  const shapes: [string, string, string][] = [
    ['an item', '- one two\n\n', '  '],
    ['a paragraph', 'Intro.\n\n', ''],
    ['an ordered item', '1. one two\n\n', '   '],
    ['a quote', '> one two\n>\n', '> '],
  ];
  for (const [shape, head, prefix] of shapes) {
    for (const [kind, caption] of captions) {
      for (const crlf of [false, true]) {
        it(`in ${shape}, Bo's ${kind}${crlf ? ', CRLF' : ''}`, () => {
          const lf = `${head}${prefix}![a](b.png)\n${prefix}${caption.replace('{P}', prefix)}\n${ledger(kind)}`;
          const doc = crlf ? lf.replaceAll('\n', '\r\n') : lf;
          const editor = load(doc, doc.indexOf('![a]') + 1);
          editor.setTracking(true, { inFile: false });
          expect(setImageLook(editor.view, { width: 360 })).toBe(true);
          const text = editor.getDoc();
          const read = parse(text);
          // Bo's mark is live and his, in no payload, and the caption is no part of Ada's change.
          expect(read.marks.some((mark) => mark.id === 'q7c2')).toBe(true);
          expect(text).not.toContain('<!-\\-');
          const ada = read.marks.find((mark) => mark.id !== 'q7c2')!;
          expect(
            text.slice(ada.segments[0]!.open.from, ada.segments.at(-1)!.close!.to),
          ).not.toContain('caption');
          expect(originalView(text).text).toBe(originalView(doc).text);
          expect(newestView(text).text).toContain('<img src="b.png" alt="a" width="360">');
          // Accepting and rejecting all give the sized picture and the picture as it was, with
          // the caption under it.
          expect(applyChanges(text, rejectAll(text))).toContain(`![a](b.png)`);
          expect(applyChanges(text, acceptAll(text))).toContain('width="360"');
        });
      }
    }
  }
});

// The review of #2455: the caption's line under the closer's line is held to the container's own
// prefix, never the caption line's extra indent, and accepting reads as the file sized with Track
// Changes off.
describe('sizing a picture with a caption: decisions read as Track Changes off (the review of #2455)', () => {
  const people = 'version: 1\npeople:\n  ada: {name: Ada Lovelace}\n  bo: {name: Bo Chen}\n';
  const marks = `\n<!-- redlines\n${people}marks:\n  q7c2: {by: bo, at: 2026-10-31T09:00Z}\n-->\n`;
  const plain = `\n<!-- redlines\n${people}-->\n`;
  const commented = `\n<!-- redlines\n${people}comments:\n  q7c2:\n    by: bo\n    at: 2026-10-31T09:00Z\n    text: Which?\n-->\n`;
  const rows: [string, string, string][] = [
    ['a quote in an item', '- > ![a](b.png)\n  > caption words here\n', plain],
    ['a caption indented four', '![a](b.png)\n    caption\n', plain],
    ['a caption indented with a tab', '![a](b.png)\n\tcaption\n', plain],
    ['an item’s caption indented six', '- ![a](b.png)\n      caption\n', plain],
    [
      'a caption with Bo’s insertion',
      'Intro.\n\n![a](b.png)\ncaption <!--ins q7c2-->words<!--/q7c2-->\n',
      marks,
    ],
    [
      'a quote’s caption that is Bo’s deletion',
      '> ![a](b.png)\n> <!--del q7c2 caption words-->\n',
      marks,
    ],
    // (outside a quote too: the closer on a line of its own above his deletion, #2476)
    [
      'a caption that is Bo’s deletion',
      'Intro.\n\n![a](b.png)\n<!--del q7c2 caption words-->\n',
      marks,
    ],
    [
      'an item’s caption that is Bo’s deletion',
      '- one\n\n  ![a](b.png)\n  <!--del q7c2 caption words-->\n',
      marks,
    ],
    [
      'an ordered item’s caption that is Bo’s deletion',
      '1. one\n\n   ![a](b.png)\n   <!--del q7c2 caption words-->\n',
      marks,
    ],
    [
      'a nested item’s caption that is Bo’s deletion',
      '- one\n  - two\n\n    ![a](b.png)\n    <!--del q7c2 caption words-->\n',
      marks,
    ],
    // (a caption line led by his comment, which decides no text: the tag alone)
    [
      'a caption led by Bo’s comment',
      'Intro.\n\n![a](b.png)\n<!--cmt q7c2-->caption<!--/q7c2--> words\n',
      commented,
    ],
    [
      'an item’s caption led by Bo’s comment',
      '- ![a](b.png)\n  <!--cmt q7c2-->caption words<!--/q7c2-->\n',
      commented,
    ],
  ];
  const sized = (doc: string, tracking: boolean, notices: string[] = []) => {
    const editor = load(doc, doc.indexOf('![a]') + 1, []);
    if (tracking) editor.setTracking(true, { inFile: false });
    const made = setImageLook(editor.view, { width: 360 }, undefined, (m) => notices.push(m));
    return { made, text: editor.getDoc() };
  };
  const html = (text: string) =>
    readAs(text)
      .replace(/<!--(?:(?!-->)[^])*-->/g, '')
      .replace(/\s+/g, ' ')
      .replace(/ ?(<[^>]*>) ?/g, '$1');
  const bodyOf = (file: string) => file.split('\n<!-- redlines')[0]!.trimEnd();
  const decided = (file: string, accepted: string[], rejected: string[]) => {
    let out = file;
    if (rejected.length) out = applyChanges(out, rejectMarks(out, rejected));
    if (accepted.length) out = applyChanges(out, acceptMarks(out, accepted));
    return out;
  };
  for (const [shape, body, ledger] of rows) {
    it(shape, () => {
      const doc = `${body}${ledger}`;
      const off = sized(doc, false).text;
      const { made, text } = sized(doc, true);
      expect(made).toBe(true);
      // No stray line of white space, and Bo's mark live and his, in no payload.
      expect(text).not.toMatch(/\n[ \t>]*[ \t]\n/);
      expect(text).not.toContain('<!-\\-');
      const bo = ledger === marks ? ['q7c2'] : [];
      if (ledger === commented) {
        expect(parse(text).marks.some((mark) => mark.id === 'q7c2')).toBe(true);
      }
      for (const id of bo) expect(parse(text).marks.some((mark) => mark.id === id)).toBe(true);
      expect(originalView(text).text).toBe(originalView(doc).text);
      const ada = parse(text)
        .marks.filter((mark) => mark.entry.by === 'ada')
        .map((mark) => mark.id);
      // Each decision reads as the file sized with Track Changes off and decided alike: Ada's
      // accepted, Bo's pending, accepted or rejected (in either order); Ada's rejected gives the
      // file back.
      expect(html(decided(text, ada, []))).toBe(html(off));
      expect(html(decided(text, [...ada, ...bo], []))).toBe(html(decided(off, bo, [])));
      expect(html(decided(text, ada, bo))).toBe(html(decided(off, [], bo)));
      expect(html(decided(decided(text, [], bo), ada, []))).toBe(html(decided(off, [], bo)));
      expect(bodyOf(decided(text, [], ada))).toBe(bodyOf(doc));
    });
  }

  // A caption line that starts with Bo's insertion or his deletion of a part of it: no tracked write
  // keeps his mark outside and reads alike once it is decided, so he decides first, as for a change
  // right after the picture. With no host to ask, nothing is changed, and the notice says so (with a
  // host, the accept question: below, #2476). With Track Changes off the picture is sized.
  const led: [string, string][] = [
    ['a paragraph', 'Intro.\n\n'],
    ['an item', '- one\n\n'],
    ['an ordered item', '1. one\n\n'],
    ['a nested item', '- one\n  - two\n\n'],
    ['a quote', '> one\n>\n'],
  ];
  const leads: [string, string][] = [
    ['his insertion of the line', '<!--ins q7c2-->caption words<!--/q7c2-->'],
    ['his insertion leading it', '<!--ins q7c2-->caption<!--/q7c2--> words'],
    ['his deletion leading it', '<!--del q7c2 old -->caption words'],
  ];
  for (const [where, head] of led) {
    const prefix = head.startsWith('>')
      ? '> '
      : head.startsWith('- one\n  - ')
        ? '    '
        : head.startsWith('1.')
          ? '   '
          : head.startsWith('-')
            ? '  '
            : '';
    for (const [lead, caption] of leads) {
      for (const crlf of [false, true]) {
        it(`in ${where}, a caption led by ${lead}${crlf ? ', CRLF' : ''}: decided first`, () => {
          const lf = `${head}${prefix}![a](b.png)\n${prefix}${caption}\n${marks}`;
          const doc = crlf ? lf.replaceAll('\n', '\r\n') : lf;
          const notices: string[] = [];
          const { made, text } = sized(doc, true, notices);
          expect(made).toBe(false);
          expect(text).toBe(doc);
          expect(notices).toEqual([IMAGE_PARTS_PARAGRAPH]);
          expect(sized(doc, false).made).toBe(true);
        });
      }
    }
  }
});

// Another person's change beside the picture that no tracked write keeps outside (#2476): in the
// caption under a picture in an item in a quote (`> - `) or a quote in an item (`- > `), where the
// tracked writer takes the paragraph whole; a caption led by their opener, which keeps the caption
// from being parted; and their deletion right after the picture on its line. The size asks first,
// naming their change: accepting it, where the size is then tracked with nothing of anyone else's
// in its old text, or, for a comment, which nothing accepts, making it without tracking.
describe('sizing a picture beside another person’s change that a tracked write would take in (#2476)', () => {
  const tick = () => new Promise((resolve) => setTimeout(resolve, 10));
  const people = 'version: 1\npeople:\n  ada: {name: Ada Lovelace}\n  bo: {name: Bo Chen}\n';
  const marks = `\n<!-- redlines\n${people}marks:\n  q7c2: {by: bo, at: 2026-10-31T09:00Z}\n-->\n`;
  const commented = `\n<!-- redlines\n${people}comments:\n  q7c2:\n    by: bo\n    at: 2026-10-31T09:00Z\n    text: Which?\n-->\n`;
  const asking = (doc: string, answer: 'make' | 'cancel') => {
    const asked: string[] = [];
    const parent = document.createElement('div');
    document.body.append(parent);
    const editor = createEditor(parent, {
      doc,
      author: { handle: 'ada', name: 'Ada Lovelace' },
      tracking: true,
      openImage: () => {},
      askUntracked: {
        ask: (_reason, words) => {
          asked.push(words.title);
          return Promise.resolve(answer);
        },
        skip: () => false,
      },
    });
    open.push(editor);
    editor.view.dispatch({ selection: { anchor: doc.indexOf('![a]') + 1 } });
    forceParsing(editor.view, doc.length, 5000);
    return { editor, asked };
  };
  const html = (text: string) =>
    readAs(text)
      .replace(/<!--(?:(?!-->)[^])*-->/g, '')
      .replace(/\s+/g, ' ')
      .replace(/ ?(<[^>]*>) ?/g, '$1');
  const bodyOf = (file: string) => file.split(/\r?\n<!-- redlines/)[0]!.trimEnd();
  /** The file sized with Track Changes off. */
  const off = (doc: string) => {
    const { editor } = asking(doc, 'make');
    editor.setTracking(false, { inFile: false });
    setImageLook(editor.view, { width: 360 });
    return editor.getDoc();
  };
  const accepts = (where: string) =>
    `Making this edit accepts Bo Chen's 1 pending change in this ${where}. Make the edit?`;

  const head = 'Intro.\n\n';
  const rows: [string, string, string][] = [
    [
      'an item in a quote, his insertion of the line',
      '> - ![a](b.png)\n>   <!--ins q7c2-->caption words<!--/q7c2-->\n',
      'list item',
    ],
    [
      'a quote in an item, his deletion leading it',
      '- > ![a](b.png)\n  > <!--del q7c2 old -->caption words\n',
      'paragraph',
    ],
    [
      'a paragraph, his insertion leading the caption',
      '![a](b.png)\n<!--ins q7c2-->caption<!--/q7c2--> words\n',
      'paragraph',
    ],
    [
      'an item, his deletion leading the caption',
      '- ![a](b.png)\n  <!--del q7c2 old -->caption words\n',
      'list item',
    ],
    [
      'a quote, his insertion of the caption',
      '> ![a](b.png)\n> <!--ins q7c2-->caption words<!--/q7c2-->\n',
      'paragraph',
    ],
    [
      'a paragraph, his deletion after the picture',
      '![a](b.png)<!--del q7c2 x-->\ncaption words\n',
      'paragraph',
    ],
    [
      'an item, his deletion after the picture',
      '- ![a](b.png)<!--del q7c2 x-->\n  caption words\n',
      'list item',
    ],
    [
      'a quote, his deletion after the picture',
      '> ![a](b.png)<!--del q7c2 x-->\n> caption words\n',
      'paragraph',
    ],
    [
      'an item in a quote, his deletion after the picture',
      '> - ![a](b.png)<!--del q7c2 x-->\n>   caption words\n',
      'list item',
    ],
  ];
  // In an item in a quote or a quote in an item, with his mark inside or ending the caption: the
  // picture's own replacement, parted from the caption, which keeps his mark live and reads right
  // in every order (the review of #2525). Asked only where his opener leads the caption's line.
  const tag = '<img src="b.png" alt="a" width="360">';
  const parted: [string, string, string, string, string?][] = [
    [
      'an item in a quote, his insertion',
      '> - ',
      '>   ',
      'caption <!--ins q7c2-->words<!--/q7c2--> here',
    ],
    ['an item in a quote, his deletion', '> - ', '>   ', 'caption <!--del q7c2 gone-->words here'],
    [
      'an item in a quote, his insertion ending it',
      '> - ',
      '>   ',
      'caption <!--ins q7c2-->words<!--/q7c2-->',
    ],
    [
      'a quote in an item, his insertion',
      '- > ',
      '  > ',
      'caption <!--ins q7c2-->words<!--/q7c2--> here',
    ],
    ['a quote in an item, his deletion', '- > ', '  > ', 'caption <!--del q7c2 gone-->words here'],
    [
      'a quote in an item, his insertion ending it',
      '- > ',
      '  > ',
      'caption <!--ins q7c2-->words<!--/q7c2-->',
    ],
    [
      'an item in a quote, his comment',
      '> - ',
      '>   ',
      'caption <!--cmt q7c2-->words<!--/q7c2--> here',
      commented,
    ],
    [
      'a quote in an item, his comment',
      '- > ',
      '  > ',
      'caption <!--cmt q7c2-->words<!--/q7c2--> here',
      commented,
    ],
    ['an item in a quote, his split', '> - ', '>   ', 'caption words<!--split q7c2-->\n>   here'],
    ['a quote in an item, his split', '- > ', '  > ', 'caption words<!--split q7c2-->\n  > here'],
  ];
  for (const [shape, lead, cont, caption, ledger] of parted) {
    for (const crlf of [false, true]) {
      const lf = `${head}${lead}![a](b.png)\n${cont}${caption}\n${ledger ?? marks}`;
      const doc = crlf ? lf.replaceAll('\n', '\r\n') : lf;
      it(`in ${shape}${crlf ? ', CRLF' : ''}: the picture's own replacement, parted from the caption, unasked`, async () => {
        const { editor, asked } = asking(doc, 'cancel');
        expect(setImageLook(editor.view, { width: 360 })).toBe(true);
        await tick();
        expect(asked).toEqual([]);
        const text = editor.getDoc();
        const bare = cont.trimEnd();
        expect(
          bodyOf(text)
            .replace(/\r\n/g, '\n')
            .replace(/(<!--sub |<!--\/)(?!q7c2|k3x9)[a-z0-9]{4}\b/g, '$1ID'),
        ).toBe(
          `${head}${lead}<!--sub ID ![a](b.png)-->\n${bare}\n${cont}${tag}\n${bare}\n${cont}<!--/ID-->\n${cont}${caption}`,
        );
        const ada = parse(text)
          .marks.filter((mark) => mark.entry.by === 'ada')
          .map((mark) => mark.id);
        expect(parse(text).marks.some((mark) => mark.id === 'q7c2')).toBe(true);
        expect(text).not.toContain('<!-\\-');
        expect(bodyOf(applyChanges(text, rejectMarks(text, ada)))).toBe(bodyOf(doc));
        expect(html(applyChanges(text, acceptMarks(text, ada)))).toBe(html(off(doc)));
        undo(editor.view);
        expect(editor.getDoc()).toBe(doc);
      });
    }
  }

  for (const [shape, body, where] of rows) {
    for (const crlf of [false, true]) {
      const lf = `${head}${body}${marks}`;
      const doc = crlf ? lf.replaceAll('\n', '\r\n') : lf;
      it(`in ${shape}${crlf ? ', CRLF' : ''}: asks to accept his change, and on Cancel changes nothing`, async () => {
        const { editor, asked } = asking(doc, 'cancel');
        expect(setImageLook(editor.view, { width: 360 })).toBe(true);
        await tick();
        expect(asked).toEqual([accepts(where)]);
        expect(editor.getDoc()).toBe(doc);
      });
      it(`in ${shape}${crlf ? ', CRLF' : ''}: on Make, accepts his change and tracks the size`, async () => {
        const { editor } = asking(doc, 'make');
        setImageLook(editor.view, { width: 360 });
        await tick();
        const text = editor.getDoc();
        const accepted = applyChanges(doc, acceptMarks(doc, ['q7c2']));
        const read = parse(text);
        // His change is accepted, nothing of anyone's is in a payload, and the size is Ada's.
        expect(read.marks.some((mark) => mark.id === 'q7c2')).toBe(false);
        expect(text).not.toContain('<!-\\-');
        const ada = read.marks.filter((mark) => mark.entry.by === 'ada').map((mark) => mark.id);
        expect(ada.length).toBeGreaterThan(0);
        // Accepting Ada's change reads as the accepted file sized with Track Changes off, and
        // rejecting it gives the accepted file back.
        expect(html(applyChanges(text, acceptMarks(text, ada)))).toBe(html(off(accepted)));
        expect(bodyOf(applyChanges(text, rejectMarks(text, ada)))).toBe(bodyOf(accepted));
        // One Undo takes back the size and the acceptance.
        undo(editor.view);
        expect(editor.getDoc()).toBe(doc);
      });
    }
  }

  // His highlight leading the caption, as his comment: the tag alone, his highlight where it was,
  // unasked (the review of #2525).
  for (const crlf of [false, true]) {
    const lf = `${head}![a](b.png)\n<!--hl q7c2-->caption<!--/q7c2--> words\n${marks}`;
    const doc = crlf ? lf.replaceAll('\n', '\r\n') : lf;
    it(`his highlight leading the caption${crlf ? ', CRLF' : ''}: the tag alone, unasked`, async () => {
      const { editor, asked } = asking(doc, 'cancel');
      expect(setImageLook(editor.view, { width: 360 })).toBe(true);
      await tick();
      expect(asked).toEqual([]);
      const text = editor.getDoc();
      expect(text).toContain('<!--hl q7c2-->caption<!--/q7c2--> words');
      expect(text).not.toContain('<!-\\-');
      expect(text).toContain('<img src="b.png" alt="a" width="360">');
    });
  }

  // Ada's own deletion right after the picture and his insertion in the caption: the untracked
  // write would be refused, so nothing is asked that Make Edit couldn't make (the review of #2525);
  // asked to accept both, as with Track Changes off, and then tracked.
  for (const crlf of [false, true]) {
    const lf = `${head}![a](b.png)<!--del k3x9 x-->\ncaption <!--ins q7c2-->w<!--/q7c2-->\n${marks.replace('marks:\n', 'marks:\n  k3x9: {by: ada, at: 2026-10-31T09:00Z}\n')}`;
    const doc = crlf ? lf.replaceAll('\n', '\r\n') : lf;
    it(`Ada's deletion after the picture, his insertion in the caption${crlf ? ', CRLF' : ''}: no untracked question it can't answer`, async () => {
      const { editor, asked } = asking(doc, 'make');
      const notices: string[] = [];
      setImageLook(editor.view, { width: 360 }, undefined, (message) => notices.push(message));
      await tick();
      expect(asked.filter((title) => title.includes('without tracking'))).toEqual([]);
      expect(asked).toEqual([
        "Making this edit accepts Bo Chen's and your 2 pending changes in this paragraph. Make the edit?",
      ]);
      expect(notices).toEqual([]);
      const text = editor.getDoc();
      expect(text).not.toContain('<!-\\-');
      expect(text).toContain('<img src="b.png" alt="a" width="360">');
      expect(text).not.toContain('q7c2');
      expect(text).not.toContain('k3x9');
    });
  }
});
