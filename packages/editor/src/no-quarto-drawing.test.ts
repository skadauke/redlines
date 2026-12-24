// @vitest-environment happy-dom
// The stand-in for what draws Quarto's own syntax (no-quarto-drawing.ts) has the module's exports,
// with its types, and a `.md` file, which is all the website's demos show, is drawn the same
// without that code as with it: Quarto's syntax is drawn in `.qmd` and `.Rmd` files only.

import { forceParsing } from '@codemirror/language';
import { afterEach, describe, expect, it, vi } from 'vitest';
import * as standIn from './no-quarto-drawing.ts';
import * as real from './preview/quarto-drawing.ts';

const MODULE = './preview/quarto-drawing.ts';

/** Everything Quarto adds to Markdown, as a person might type or paste it into a `.md` file. */
const QUARTO = `# A heading {#sec-one .unnumbered}

::: {.callout-note}
A note with a cross-reference, @sec-one, and a citation [@knuth84, p. 3].
:::

::: {.columns}
::: {.column width="50%"}
Left
:::
::: {.column width="50%"}
Right
:::
:::

![A figure](figure.png){#fig-one fig-alt="A chart"}

See @fig-one and [@knuth84].

{{< include other.md >}}

\`\`\`{python}
#| label: fig-plot
print(1)
\`\`\`
`;

const drawn = async (useStandIn: boolean): Promise<string> => {
  if (useStandIn) vi.doMock(MODULE, () => import('./no-quarto-drawing.ts'));
  else vi.doUnmock(MODULE);
  vi.resetModules();
  const { createEditor } = await import('./index.ts');
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor = createEditor(parent, {
    doc: QUARTO,
    author: { handle: 'ada', name: 'Ada' },
    view: 'clean',
  });
  // The preview draws what the parser has reached, which on a busy machine can stop short of the
  // document's end when the editor is made (the CI's full run, 0ffb33066: the first editor, made
  // cold, drew nothing from the figure on): both are read with the whole document parsed.
  forceParsing(editor.view, editor.view.state.doc.length, 10_000);
  const content = editor.view.contentDOM.cloneNode(true) as HTMLElement;
  // CodeMirror numbers its generated style classes as they are made: no part of the drawing.
  for (const el of [content, ...content.querySelectorAll('*')]) {
    el.setAttribute('class', el.className.replace(/ͼ\w+/g, '').replace(/\s+/g, ' ').trim());
  }
  editor.destroy();
  parent.remove();
  return content.outerHTML;
};

afterEach(() => {
  vi.doUnmock(MODULE);
});

describe('the drawing of Quarto left out', () => {
  it('has every export of the module, with its type', () => {
    // A missing export or another signature is a type error here.
    const same: typeof real = standIn;
    expect(Object.keys(same).sort()).toEqual(Object.keys(real).sort());
  });

  it('installs nothing', () => {
    expect(standIn.quartoMarkup(true)).toEqual([]);
    expect(standIn.quartoDocuments()).toEqual([]);
  });

  it('draws Quarto written in a .md file as the real extensions do: as Markdown', async () => {
    const withIt = await drawn(false);
    const without = await drawn(true);
    expect(without.length).toBeGreaterThan(500);
    expect(without).toBe(withIt);
  }, 30_000);
});
