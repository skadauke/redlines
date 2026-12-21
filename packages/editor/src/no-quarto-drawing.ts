// A stand-in for `preview/quarto-drawing.ts`, for a build that shows `.md` files only, as the
// website's demos do (apps/website-embed/vite.config.ts aliases the one to the other). Quarto's
// own syntax is drawn only in a `.qmd` or `.Rmd` file, so in a `.md` file the real extensions
// draw nothing, and these, which install nothing, draw the same.

import type * as Real from './preview/quarto-drawing.ts';

export const quartoMarkup: typeof Real.quartoMarkup = () => [];

export const quartoDocuments: typeof Real.quartoDocuments = () => [];
