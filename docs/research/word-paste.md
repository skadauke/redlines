# What Word reads from a paste, and what a page can put there

Status: November 2026, for [#1588](https://github.com/skadauke/redlines/issues/1588). A copy from
Redlines pasted into Word showed no equations (a formula was its TeX), blocks too close, a code block
without room inside its shading, and `<br>` and `<kbd>` as written. The export got all of these right.
This note is what was read to decide how the copy writes them. **Word itself was not run**: the sources
are Microsoft's documentation and WebKit's source, and the check in real Word is still to be made.

## The flavor Word reads equations from

Microsoft's page on [MathML in Microsoft 365](https://learn.microsoft.com/en-us/office/math/mathml)
(Word, PowerPoint, Excel, OneNote; the behavior is from Windows build 2606 and from the Mac's 16.110,
earlier builds having "some, but not all") gives the paste rules:

1. The clipboard formats `MathML` and `MathML Presentation` are tried first (Presentation MathML only;
   Content MathML is not imported). Those are Windows clipboard names; the page names no Mac
   pasteboard type, and a web view cannot write one (below).
2. Text on the clipboard is tried as MathML next: MathML pasted as plain text becomes an equation.
3. In HTML, from a web page or opened as a file, the parser lifts each `<math>…</math>` and gives it to
   the MathML importer. The root must be in `http://www.w3.org/1998/Math/MathML`. A prefixed
   `<m:math xmlns:m="…">` is accepted, and a missing `http:` is mended. `display="block"` gives a
   centered equation, and any other is inline. Named character entities work in this path only.

What the page does not say: whether an unprefixed `<math>` with no `xmlns` is accepted (so the copy
says the namespace on each), and what happens in a build before those.

What Word *writes* is another form: the HTML Office puts on the clipboard has OMML in comments, with
an image to show, and RTF has OMML in braces ([Microsoft's note](https://learn.microsoft.com/en-us/archive/blogs/murrays/mathml-on-the-windows-clipboard)).
Nothing read says that Word takes those forms back from another program, and the Mozilla bug
[539506](https://bugzilla.mozilla.org/show_bug.cgi?id=539506) has Word 2010 on Windows pasting a
`MathML` flavor as plain characters.

## What a page can put on the Mac pasteboard

From WebKit's source (`main`; the WebKit in a macOS release may differ). A page that handles `copy`,
calls `preventDefault()` and sets `text/plain` and `text/html`:

- reaches the general pasteboard as `text/plain`, `text/html` and WebKit's own custom-data type only:
  no RTF, RTFD or web archive, which a native copy adds (`Editor::copy` stops after `tryDHTMLCopy`;
  `PlatformPasteboard::write`);
- has its HTML **sanitized on write** (`DataTransfer::setDataFromItemList`, `sanitizeMarkup`) where
  custom pasteboard data is on: parsed into a page with scripting off and written again "preserving
  visual appearance". Nodes that are not drawn go (comments, `style`, `head`), each inline `style` is
  made again from the CSS WebKit knows (margin, padding, border, background and the rest) and
  `mso-*` properties are not CSS it knows, so they go; `mso-list` is the one special case and is off
  here. A `<math>` stays if it is drawn, which WebKit's MathML is; nothing in the sanitizer names it.

That is what the Mac's table of Word pastes ([tables.md](tables.md)) says in its design: "WebKit
rewrites any HTML that page JavaScript puts on the clipboard". Its Word-tuned HTML had been pasted
natively, with `mso-element:para-border-div` around a code block and `mso-style-name`: what the page's
copy handed to WebKit lost them, and with them the box's room and the space after it.

## What the copy does

- A formula is a `<math xmlns="http://www.w3.org/1998/Math/MathML">` (a display with
  `display="block"`, in a paragraph of its own), from the engine the editor drew it with, without the
  engine's `class` and `style`. Before the engine is loaded, or where it makes an error, it is its TeX.
  Google Docs makes nothing of MathML, so a formula there is its characters without their positions.
- A code block is one `<pre>` with its shading, its room (a border of the shading's color and
  padding) and the space after it on itself, which is all a paste keeps.
- `<br>` is a break, a link, `<b>`, `<i>`, `<strong>` and `<em>` stay elements, and any other tag
  (`<kbd>`, `<mark>`, `<span>`, an unknown one) goes with its words kept, as the export leaves them.

## Not done, and what to look at in Word

A native write of the HTML from the app (a Rust command after WebKit's own write, on the general
pasteboard) would keep what WebKit drops: Word's `mso-` dialect, and OMML in the comments that Word
writes. It is the larger change, and only worth it if the page's copy turns out short in Word.

In Word for Mac, paste a selection with an inline formula, a display, a code block, a quote, a table, a
line with `<br>` and `<kbd>`: equations that Word can edit; the code shaded with room inside; the space
below every block as in the export; the break and the key. The export's `.docx`, opened beside it, is
the reference.
