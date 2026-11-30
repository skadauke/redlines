# citeproc-js trial: running a document's CSL style itself

Status: research note, November 30, 2026 (Epic #1563, issue #1603). Nothing here ships. The
dependency goes in only after Stephan's decision on its license.

## What was asked

Redlines draws a Quarto document's citations and list of works cited with its own small engine
(`packages/citations`), which knows three styles (Chicago author-date, APA 7 and numbers) and picks
one from a CSL file's name and title (`styleOfCsl`). Stephan asked whether
[citeproc-js](https://github.com/Juris-M/citeproc-js), which runs any CSL style, could sit behind
`styleOfCsl`, and what it would cost: size, load time, how it prints three styles on the Test Drive's
`refs.bib`, and what its license would ask of the app and the website.

## What was done

A trial branch (`e1563-l17-citeproc-trial`, a draft PR that is never merged) adds `citeproc@2.4.63`
(the npm build of citeproc-js 1.4.63) to `packages/citations`, with:

- `src/citeproc.ts`: the entries of this package's bibliography as CSL JSON, and a function that
  builds an engine from a style and the `en-US` locale, prints the list of works cited and prints a
  citation;
- `src/citeproc.trial.test.ts`: the three styles on `trial/refs.bib` (the Test Drive's bibliography:
  four entries, two of them Knuth's of 1984), printed beside this package's own engine;
- `trial/measure.mjs` and `trial/measure-load.mjs`: the size and the load times below, in rolldown
  and WebKit (the engine the app draws with). The styles and the locale are the CSL project's files
  (Chicago 18th ed. author-date, APA 7th ed., IEEE, `locales-en-US.xml`), which are CC BY-SA 3.0.

Timings were taken on a Mac that other work was loading, so read them as orders of magnitude.

## Size

| What                                                       | Minified | Gzipped    |
| ---------------------------------------------------------- | -------- | ---------- |
| citeproc-js and the converter, bundled and minified        | 365 KB   | **94 KB**  |
| `chicago-author-date.csl`                                  | 164 KB   | 20 KB      |
| `apa.csl`                                                  | 84 KB    | 13 KB      |
| `ieee.csl`                                                 | 17 KB    | 3 KB       |
| `locales-en-US.xml` (needed by every style)                | 32 KB    | 5.5 KB     |

- The earlier research (the Decisions page) said about 195 KB gzipped; minified with rolldown it is
  94 KB, 14% of the website embed's current budget (667,648 bytes of JavaScript gzipped,
  `apps/website-embed/size-budget.json`). The embed's budget would have to be raised by that much,
  or the embed would keep the small engine and leave citeproc-js out (see the license section).
- The styles and locales are data, not code: they would load when a document names the style, from
  the project's `csl:` file (the app already reads it: `read_named_file`) or from the app's resources
  for the styles it names. A style named by a URL is not fetched, as the app asks the network only
  when a person asks. Each other `lang:` a document sets needs its own locale file (about 30 KB
  each, 55 or so).

## Load time

In WebKit (the page's engine), cold and then warm, with the four entries:

| Style               | Build the engine from the style | Print the list and a citation |
| ------------------- | ------------------------------- | ----------------------------- |
| Chicago author-date | 430 ms cold, 400–440 ms warm    | 29 ms cold, 14 ms warm        |
| APA 7               | 220 ms cold, 190–200 ms warm    | 11 ms cold, 8 ms warm         |
| IEEE                | 5 ms cold, 3–4 ms warm          | 5 ms cold, 2–3 ms warm        |

- Evaluating the bundle takes about 5 ms. Building the engine costs by the size of the style: it
  parses the CSL file, and every build does so again, so the engine must be built once per style
  and kept, and built off the typing path (a worker, or when the document's front matter changes,
  as the bibliography is loaded today). Printing is cheap once it is built.
- In Node the first build of Chicago took 830 ms (module warm-up included).
- Printing is by the document's whole list each time the cited works change, so a long
  bibliography costs more than these four entries; the trial didn't measure that.

## Three styles, beside the small engine

The same `refs.bib`, every work cited. `citeproc-js` is the trial; `ours` is the engine of
`packages/citations`. Pandoc and Quarto run their own CSL processor, written in Haskell
(`citeproc`), not citeproc-js, but both follow the CSL specification, so citeproc-js's print is the
better stand-in for what Quarto prints than ours is.

**APA 7:** the two print the same four entries, character for character.

**IEEE:** the order and the numbers agree. Two differences in the entry of a chapter and of an
article:

```
citeproc-js: [3] D. E. Knuth, “Literate Programming,” The Computer Journal, vol. 27, no. 2, pp. 97–111, 1984, doi: 10.1093/comjnl/27.2.97.
ours:        [3] D. E. Knuth, “Literate Programming,” The Computer Journal, vol. 27, no. 2, pp. 97–111, 1984. doi: 10.1093/comjnl/27.2.97.
citeproc-js: [4] … Structured Programming, O.-J. Dahl, E. W. Dijkstra, and C. A. R. Hoare, Eds., Academic Press, 1972, pp. 83–174.
ours:        [4] … Structured Programming, O.-J. Dahl, E. W. Dijkstra, and C. A. R. Hoare, Eds. Academic Press, 1972, pp. 83–174.
```

**Chicago author-date** (Pandoc's default style): one entry differs.

```
citeproc-js: Hoare, C. A. R. 1972. “Notes on Data Structuring.” In Structured Programming, edited by O. J. Dahl, E. W. Dijkstra, and C. A. R. Hoare. Academic Press.
ours:        Hoare, C. A. R. 1972. “Notes on Data Structuring.” In Structured Programming, edited by O.-J. Dahl, E. W. Dijkstra, and C. A. R. Hoare, 83–174. Academic Press.
```

The style file's own rules leave out a chapter's pages and don't hyphenate the initials of
"O.-J." (APA's file does). These are differences of the small engine from the style, which the
citeproc-js print shows; the small engine could be corrected to match each, with a test, and APA and
the numbered style need nothing for this bibliography. The four entries do not test the rest of the
specification (sorting rules, disambiguation by given name, `et al.` limits, repeated authors under a
style's own rule, note styles, locators, prefixes and suffixes, `ibid.`, `lang`). The small engine
knows a part of each; any other style would be drawn as Chicago today.

What each way gets right:

| | Small engine | citeproc-js |
| --- | --- | --- |
| Chicago, APA, numbers | by hand, from reading each style; passes the four entries here but differs where its author guessed | by the style file; the same as Pandoc's up to the processors' own bugs |
| Any other CSL file (Nature, Vancouver, a journal's) | drawn as Chicago (`styleOfCsl` answers `undefined`) | drawn as the file says |
| The `csl:` file edited by the person | ignored except its name and title | followed (a changed rule changes the list) |
| Cost per style | none | a style file, and an engine build of 5–430 ms |
| Behavior of future CSL versions | ours to write | the library's, as it updates |

The trial's conversion (`cslItemOf`) gives the engine only the fields `Entry` keeps (a work's type,
authors, editors, year, title, container, publisher, place, volume, issue, pages, genre, DOI, URL,
access date). A faithful print also needs what `Entry` drops: the month and day of a date, an
edition, a number, a series, a translator, a `note`, the original date and each entry's BibTeX or
CSL language. Reading the bibliography into CSL JSON, as Pandoc does, would be the first step.

## The license

citeproc-js is licensed **CPAL 1.0 or AGPL**, at the user's choice (the `LICENSE` and the head of
`citeproc_commonjs.js`; `package.json`: "CPAL-1.0 OR AGPL-1.0"). What each would ask. This is a
reading of the license texts, not legal advice.

**The AGPL option** would make the whole of Redlines, which is MIT, AGPL as soon as it is combined
with citeproc-js and made available, including over a network. Not the option to take.

**The CPAL option** is a file-level copyleft in the manner of the Mozilla Public License, with two
terms added (the upstream `CPAL` file, sections 14 and 15):

- **Redlines stays MIT.** CPAL's "Larger Work" is code that combines the Covered Code with code
  under other terms. What must stay CPAL is citeproc-js's own files and any change made to them.
- **The notices and the source** (sections 3.1 to 3.6). A copy of the license and the "Exhibit A"
  notice go with the citeproc-js source, which is the unmodified npm package; the change notes
  (3.3) matter only if the files are modified. A minifier strips a source file's header, so the
  notice must be kept some other way: in `third-party-notices.txt`, which the app already ships,
  with the license text. An executable (the app) must conspicuously say that the source is available
  under the license and say where (3.6): one line in the same notices naming the npm package and the
  upstream repository.
- **The attribution term (section 14), which applies here.** The upstream `CPAL` file's Exhibit B
  names the Attribution Information, so the clause is live. Its text:
  - copyright notice: "(c) Frank Bennett";
  - phrase (at most 10 words): "citeproc-js implements the Citation Style Language";
  - URL: `https://citationstyles.org/`;
  - and it says display is required in Larger Works.
  The clause asks for "a prominent display" of that information "each time an Executable and Source
  Code or a Larger Work is launched or initially run (which includes initiating a session)", on the
  graphical interface the person uses to reach the code, and the display must be no less prominent
  than the attribution of any other party. The license names a splash screen, a notice at login, an
  "about" display or a dedicated attribution area as forms; it doesn't say how often it must show.
- **For the app**, a literal reading is a line shown at every launch of the app that includes
  citeproc-js: a launch notification (the app's notifications are small cards in the lower right
  that never take the focus: `ui/notifications.ts`), or a line in About and in the welcome sheet if
  that is taken to be enough. This is the one part of the license that costs the person something
  at every launch. Asking for a reading from a lawyer before relying on an "about" display is
  reasonable.
- **For the website**, section 15 treats making the code "available as an application intended for
  use over a network" as a distribution of the source, and the visitor's browser running the editor
  embedded in the page is that. The page would need the attribution line (the embed is a graphical
  interface to the Covered Code, and a visit is a session) and a link to the source. The simplest
  way out is to keep citeproc-js out of the website's embed: the embed prints with the small engine,
  and only the desktop app, which opens documents with their own CSL files, would carry citeproc-js.
  Whether a lazily loaded chunk that is never fetched on the website counts as "made available" is
  a question for the lawyer; keeping it out of the bundle the site serves is cleaner.

If the attribution at each launch isn't wanted, the options are: leave citeproc-js out (keep the
small engine, correct it where it differs from the three styles, and say that other styles are
drawn as Chicago); write to the author to ask for a waiver of Exhibit B for Redlines; or use a
different CSL processor with a more permissive license (none was tried: the candidates are Pandoc's
own, which would mean running Pandoc, and the Rust `hayagriva` and `citeproc-rs`, with their own
licenses to read, at the cost of a WASM build).

## What it would take, if it goes ahead

1. Decide the license and the attribution form (Stephan; a lawyer for the website's part).
2. Read bibliographies into CSL JSON (`Entry` grows what it drops).
3. Load citeproc-js and the style only when the document's `csl:` names a style the small engine
   doesn't have, or always for the printed list; the engine is built once per style and bibliography
   and kept; built off the typing path.
4. The editor's chips, the list, the hover card and the Word export all print through the one
   engine, so a change is in `packages/citations` and its callers, which already take their
   formatter from one place (`makeContext`, `referenceList`).
5. Ship the locale files for the languages worth supporting; `en-US` only at first.
6. Notices, and the attribution.

The trial's code (`packages/citations/src/citeproc.ts`) is a starting point for 2 to 4, not a plan.
