// What the editor installs to draw a Quarto document's own syntax, in the order it installs them:
// cross-references, divs, scripts, heading attributes and captions, citations, then the includes
// and the cells' outputs. Every one reads the file's dialect and draws nothing in a plain `.md`
// file. The editor imports this one file for them, so that a build that shows `.md` only (the
// website's demos) takes the file out for `no-quarto-drawing.ts` and leaves their code out of its
// bundle. The facets, and what the rest of the editor reads of a document (its citations, its
// reference targets), stay where they are.

import type { Extension } from '@codemirror/state';
import { quartoCites } from './quarto-cites.ts';
import { quartoDivs } from './quarto-div.ts';
import { quartoFigureCaptions } from './quarto-figure.ts';
import { quartoHeadingAttributes } from './quarto-heading-attrs.ts';
import { linkCardsOnHover } from './quarto-hover.ts';
import { quartoIncludes } from './quarto-include.ts';
import { quartoOutputs } from './quarto-output.ts';
import { quartoRefs } from './quarto-refs.ts';
import { quartoScripts } from './quarto-script.ts';
import { quartoTableCaptions } from './quarto-table-caption.ts';

/**
 * The references, divs, scripts, headings, captions and citations. `cards`: the editing view also
 * shows the link cards on hover, which the reading copy of the extensions never does.
 */
export function quartoMarkup(cards: boolean): Extension {
  return [
    quartoRefs(),
    cards ? linkCardsOnHover() : [],
    quartoDivs(),
    quartoScripts(),
    quartoHeadingAttributes(),
    quartoTableCaptions(),
    quartoFigureCaptions(),
    quartoCites(),
  ];
}

/** The includes, and the outputs of the cells run by Quarto. */
export function quartoDocuments(): Extension {
  return [quartoIncludes(), quartoOutputs()];
}
