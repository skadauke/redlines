# The Redlines format

Status: draft for review, format version 1. Nothing is implemented yet.

This document specifies how Redlines stores tracked changes, comments and history in a Markdown
file. The editor and the tools around the format are described in [design.md](design.md). The
tests behind the rules are in [research](research/README.md).

## 1. Overview

### 1.1 Requirements

A Redlines file:

1. is an ordinary Markdown file (`.md`, `.qmd` or `.Rmd`) that renders as its newest version in
   any renderer that hides HTML comments, including GitHub, VS Code, pandoc, R Markdown, Quarto,
   Hugo and Docusaurus 3;
2. records every change and comment with its author and time, as Word does;
3. merges in git: when two branches edit different text, the only conflicts are in the ledger,
   and keeping both sides always resolves them;
4. keeps working when other tools touch it: formatters, other editors, knitr and pandoc;
5. keeps everything in the one file, with no sidecar files and no database;
6. can keep its own full history, so any earlier version can be rebuilt without git;
7. reads the same in JavaScript, Python and R.

A raw file with pending changes is not meant to be pleasant to read. The rendered document comes
first; pending changes are read in Redlines, in the views of §8, or through the pandoc filter (§11).

### 1.2 Example

An insertion by Ada, a substitution by Claude working for Ada, and a deletion and a comment by Bo:

```markdown
# Launch plan

We will ship the <!--ins k3x9-->new <!--/k3x9-->importer in <!--sub p7qd March-->April<!--/p7qd-->, after the <!--cmt c8d2-->security review<!--/c8d2-->.<!--del w2rf  The old exporter stays as it is.-->

<!-- redlines
# If git shows a merge conflict in this block, keep both sides. The order of entries doesn't matter.
version: 1
people:
  ada: {name: Ada Lovelace, email: ada@example.org}
  bo: {name: Bo Chen, email: bo@example.org}
  claude-ada: {name: Claude, agent: true, for: ada}
marks:
  k3x9: {by: ada, at: 2026-10-13T22:30Z}
  p7qd: {by: claude-ada, at: 2026-10-13T22:31Z, note: Matches the roadmap}
  w2rf: {by: bo, at: 2026-10-13T22:35Z}
comments:
  c8d2:
    by: bo
    at: 2026-10-13T22:40Z
    text: |-
      Who signs off on the security review?
-->
```

GitHub renders it as:

> # Launch plan
>
> We will ship the new importer in April, after the security review.

Redlines shows "new" underlined in Ada's color, "March" struck through before "April", the
deleted sentence struck through in Bo's color, and Bo's comment in the margin.

### 1.3 Structure

A file has up to three parts, in this order:

1. **The body:** the document's Markdown, with the newest text and the marks (§2–§4).
2. **History blocks,** one HTML comment per save, only when the file keeps full history (§6).
3. **The ledger:** one HTML comment at the end of the file holding a YAML mapping with people,
   each mark's author and time, comment threads and settings (§5).

A file with no pending changes, comments or settings has no ledger. It is plain Markdown.

### 1.4 Why HTML comments

Every Markdown renderer hides HTML comments, and they pass through formatters, knitr and pandoc's
Markdown reader unchanged. Inline syntaxes such as CriticMarkup (`{++new++}`) show their
delimiters wherever they aren't supported, and carry no author or time. The costs are a noisier
raw file, and pending deletions that are invisible to someone reading the rendered file outside
Redlines.

## 2. Marks

### 2.1 Syntax

A mark is one or more HTML comments in the body. An opening marker names the kind and the id. Marks
that cover text end with a closing marker that names the id.

```text
<!--KIND ID-->text<!--/ID-->
<!--KIND ID PAYLOAD-->text<!--/ID-->
<!--KIND ID PAYLOAD-->
```

- Fields are separated by one space. The payload is everything after the space that follows the
  id, up to `-->`. It may be empty. A payload may hold marks, written in its encoding (§3.12).
- A closing marker carries only the id. Ids are unique in a document, so ranges can overlap
  (§3.6).
- A mark's author and time are in its ledger entry (§2.4), which keeps markers short.

```abnf
opener   = "<!--" kind SP id [SP payload] "-->"
closer   = "<!--/" id "-->"
kind     = "ins" / "del" / "sub" / "fmt" / "hl" / "cmt" / "split"
id       = id-first 3id-rest
id-first = "b" / "c" / "d" / "f" / "g" / "h" / "j" / "k" / "m" / "n"
         / "p" / "q" / "r" / "s" / "t" / "v" / "w" / "x" / "z"
id-rest  = id-first / "2" / "3" / "4" / "5" / "6" / "7" / "8" / "9"
payload  = *CHAR   ; any character but a line break, encoded as in 2.5
```

An HTML comment that matches this grammar is a Redlines marker, except a `cmt` anchor whose thread
isn't in the ledger, which is ordinary content. Every other HTML comment, such as `<!-- TODO -->`,
is ordinary content. Ids start with a letter and have no vowels, so ordinary comments don't match
by accident.

A comment inside code, in a fenced code block or a code span, is part of the code: it is neither a
marker nor a ledger, whatever it says, so a document can show examples of both. Readers do not look
for indented code blocks, and read a marker there as a marker. A code span ends with its paragraph,
and in the rows of a table with its cell, as GFM reads it (§3.7, "Cells apart"): a backtick in one
cell never pairs with one in another cell or row, so a marker between them is a marker (#376). A
paragraph, and a table's rows, end where micromark ends them: at a blank line, at a line that starts
another block (a table's header among them), at a line that opens a deeper quote, and at a line that
starts with a comment that is no marker, after its container's markers and up to three spaces, which
starts an HTML block (CommonMark's second kind: it ends with the line that holds the comment's
`-->`, and its lines hold no code span, nor do those of an indented code block right after it). No
line starts with a marker (§3.2): a line that a write would start with one is read as the line of
its paragraph or row, so that a marker a code span would hold there is read as in code, and the
write is refused. A line of three backticks or more is no fence, and ends no paragraph, when a
backtick follows them on the line (#1766). The rows of a table are, for this, the lines of a block
from the first line with a pipe that a delimiter row (with a pipe) with as many cells follows, as
micromark reads them: GFM makes no table where the counts differ, nor where either is four columns
further in than the block's first line. A row's cells are split at the pipes that no backslash
escapes, a pipe at either end ends no cell, and white space alone between two pipes is one; the
marker of a split or the closer of a mark that ends the header is white space, as the reader takes
it (§3.7). A table's delimiter row is not a bullet (`- | -` starts a list item, and no table), and
neither it nor the header, nor a row, is a lazy line (under a list item's line they are indented as
far as its content, under a quote line they have its `>`): a lazy line under the rows ends the
table, and starts a paragraph. In a row, `\|` is one character, in a code span too, and no marker
goes between the backslash and the pipe, where the pipe would end the cell: a comment's or a
highlight's end there goes around both. A fenced code block ends where
CommonMark ends it: at a closing fence in the same container, indented at most three columns past
where the container's content starts (the left edge at the top level, a list item's content
column, the text after the quote markers in a quote); where its container ends (at a line with
fewer quote markers, blank or not, or a line with text to the left of its list item's content); or
at the end of the file. An ordered list item numbered other than 1 can't interrupt a paragraph, so
after a line of text a fence after its number opens nothing. Readers take a fence indented four
columns or more for one too, as they can't always tell which list item it is in.

But every renderer shows a marker in indented code as code, so no edit puts one there: an edit that
would write a marker into an indented code block, in a list item or a quote too, as CommonMark reads
the file, its newest view or its original view (and as micromark reads them where the two part ways,
and as markdown-it reads a line indented four columns that comes after the rows of a table with no
blank line between: as code, where GitHub reads another row; the rows of a table go on to a blank
line or to another block, and a line without a `|` is one of them), is refused with the code
`inside-code`, in the words of an edit inside fenced code. Where the same edit in fenced code would
touch a fence's own line, it is refused there for that line instead (a line that is only Markdown
syntax takes no change, or a fence would be left open), and indented code has no such line: such an
edit is refused as one in code, or made when none of its markers lands in the code. A mark goes
around the whole block where it does around a fenced one, with its markers in the text before and
after the block or on lines of their own, never on a line of the block or in its indentation; when
the new text of an insertion ends with the block, or goes on after it past a blank line, its closer
or the split after it stands alone on the line after it (§3.3). A key in indented code that has an
ordered item right below it that doesn't start at 1 (`2. …`) replaces the item with the block: the
closer's line between them would make micromark read the item as a list (`<ol start="2">`), where
the newest view, with no closer, has it as text after the code, which micromark reads as a paragraph
(#601). An item that starts at 1 is a list in both readings and stays out. An edit that would make other
markers code, as a blank line typed above a line that goes on a paragraph does, and a decision that
would bring a marker onto a line of code, are refused as hiding other changes (`would-hide-marks`);
when the markers are a comment's, which no decision takes away, the refusal says to delete that
comment first. A line that is code in one view only counts: a blank line that a pending change adds
above it, or takes away, decides whether it is. Markers that a file has in indented code already, as
earlier versions wrote them, stay as they are: what is refused is a change that leaves more of a
mark's markers there than the file had.

### 2.2 Kinds

| Kind          | Form                                       | Records                                    | Renders as |
| ------------- | ------------------------------------------ | ------------------------------------------ | ---------- |
| Insertion     | `<!--ins k3x9-->new text<!--/k3x9-->`      | Added text                                 | new text   |
| Deletion      | `<!--del w2rf old text-->`                 | Removed text, kept in the payload          | nothing    |
| Substitution  | `<!--sub p7qd old-->new<!--/p7qd-->`       | Replaced text; the payload is the old text, and may hold other people's marks (§3.12) | new        |
| Format change | `<!--fmt m2bd +bold-->**word**<!--/m2bd-->` | Changed formatting, same words (§2.6)     | **word**   |
| Highlight     | `<!--hl h4kz-->text<!--/h4kz-->`           | A reviewer's highlight                     | text       |
| Comment       | `<!--cmt c8d2-->text<!--/c8d2-->`          | The text a comment thread is about (§4)    | text       |
| Point comment | `<!--cmt c9qf-->`                          | A comment on a point                       | nothing    |
| Split         | `<!--split s3vb-->`                        | An inserted block break (§3.4)             | a break    |
| Checked box   | `<!--fmt k3x9 +check-->`                   | A task box checked or unchecked (§2.6)     | nothing    |
| Row, column   | `<!--ins k3x9 row-->`, `<!--ins k3x9 col-->` | An inserted table row or column (§3.7)   | nothing    |
| Alignment     | `<!--fmt k3x9 align=SPEC-->`               | A table's column alignment changed (§3.7)  | nothing    |

- A substitution is one mark, accepted or rejected as a whole. Word export writes it as a
  deletion and an insertion with the same author and time.
- Joining two blocks deletes the break between them (§3.4). There is no separate kind for it.
- A highlight is a review annotation, hidden outside Redlines like every mark. Highlighting as
  part of the content (`==text==`, `<mark>`) is formatting, and adding it is a format change
  (`+mark`). A highlight is made on a range of text, and on nothing else: it has no point form, so
  a range that covers no text that reads in the newest view is refused ("Select some text to
  highlight."): a point, line breaks alone, markers alone, or a deletion alone, whose old text is
  in no view. A range that holds a deletion and text is fine, and covers the deletion. A highlight
  changes no text, so neither view reads otherwise once it is made. Making one writes its markers,
  placed as a comment's are (§4), and its entry in the ledger (`by` and `at`, §5.4), and adds its
  author to `people`. Accepting or rejecting a highlight dismisses it and leaves the text, which is
  how it is taken away, and gives back the file it was made on; a highlight whose text is all
  removed by a decision goes with it.
  Highlights may overlap (§3.6). In the editor, Highlight on a selection removes a highlight only
  when the selection lies entirely inside that one highlight (or the caret is in it); on a selection
  that overlaps a highlight or reaches out of it, it makes a new highlight over the whole selection
  and takes none away.

### 2.3 Ids

- An id is four characters. The first is one of `bcdfghjkmnpqrstvwxz`, the other three one of
  `bcdfghjkmnpqrstvwxz23456789`, which gives 373,977 ids. Without vowels, ids never spell words.
  Without `0`, `1`, `l` and `o`, they can't be misread. No YAML parser reads any of them as a
  number, boolean, date or null; all of them were checked.
- The client that creates a mark, comment, reply or group draws its id from a cryptographic
  random source, and draws again while the id is used anywhere in the document.
- Ids never change and are never reused. The exception is a duplicate, which a concurrent edit, a
  merge without the merge driver or a paste can create: the earlier mark keeps the id and the
  later one gets a new one.
- In a live session, an id may change until the server confirms the edit, and never after that.
- People don't see ids. The editor numbers changes in document order ("Change 3 of 17"), as
  Word's Reviewing pane does. Ids appear only in the Plain view, the inspector and the agent API.

Sequential numbers would be shorter, but they collide whenever two people work in parallel. In
simulated live sessions, 14–30% of new sequential ids were already taken by another client, and
every pair of parallel git branches collides. Repairing a collision means renaming, which breaks
references held by agents, chat transcripts and other tools, and GitHub's merge button never runs
code that could rename. Random ids collided in 1 of 935 merges of two 20-mark branches, a case the
merge driver repairs. Word itself renumbers its revision ids on every save and keeps durable
random ids only for comments ([research](research/ids-and-ledger.md)).

### 2.4 Authors and times

Each mark's author and time are in the ledger, one line per mark, such as
`k3x9: {by: ada, at: 2026-10-13T22:30Z}` (§5.4).

- **The handle** names the author. It uses lowercase letters, digits, `-` and `_`, and starts with
  a letter. It is never `y`, `n`, `yes`, `no`, `on`, `off`, `true`, `false` or `null`, which YAML
  1.1 readers turn into booleans. The ledger's `people` maps it to a name and email (§5.3).
- **An agent** gets one handle per person it acts for: `claude-ada` is Claude working for Ada.
- **`unknown`** is reserved for an author nobody recorded: Word's "Unknown", someone who edited the
  file outside Redlines, or a mark whose ledger entry is missing. A change on disk that Redlines
  brings in as suggestions under a window's unsaved edits, where nothing in it names its writer,
  is `unknown`'s, and its entry in `people` is `unknown: {name: Changed on disk}` (design §7.3).
- **The time** is UTC, to the minute: `2026-10-13T22:30Z`. Every YAML parser tested reads this
  form as a string; with seconds added, four of six turn it into a date.

Keeping the author and time in the ledger keeps markers short. The cost is more merge conflicts in
the ledger, and keeping both sides resolves every one of them (§7).

### 2.5 Payload encoding

Payloads hold deleted or replaced text and format operations. A payload must not end its comment
early, must stay on one line, and must not let other tools act on what it contains.

| Text                                                                         | Written as                       | Why                                                                                                                |
| ---------------------------------------------------------------------------- | -------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| a line break                                                                 | `\n`; a blank line is `\n\n`     | A multi-line payload leaks into the rendered page on GitHub and in VS Code when one of its lines starts with block syntax |
| a `-` that follows a `-`                                                     | `\-` (`---` is written `-\-\-`)  | So `--`, and with it `-->`, never appears                                                                          |
| a `-` that is the payload's last character                                   | `\x2d` (`a--` is written `a-\x2d`) | GitHub and VS Code reject comment text that ends in `-`                                                          |
| a backtick                                                                   | `\x60`                           | knitr runs R code it finds in comments, deleted text included                                                      |
| `\|`                                                                         | `\|`                             | An unescaped pipe splits a table cell, even inside a comment, and kramdown reads any line with one as a table row |
| `{{` and `{%`                                                                | `{\{` and `{\%`                  | Liquid (Jekyll, GitHub Pages) runs them                                                                            |
| a `\` before `-`, `n`, `x`, `\|`, `{`, `%`, `\`, a backtick, a line break, U+2028 or U+2029  | `\\`                             | Keeps every escape unambiguous                                                                                     |
| U+2028 and U+2029                                                            | `\u2028` and `\u2029`           | YAML 1.1 readers (PyYAML) take them for line breaks, which would split a value in the ledger                       |

- A reader decodes left to right, after turning CRLF and CR into LF. The escapes are `\\`, `\n`,
  `\-`, `\xHH`, `\u2028`, `\u2029`, `\|`, `\{` and `\%`. A backslash before the letters `u2028` or
  `u2029` of the text is written `\\`, as one before `n` is (a file written before this rule that
  holds those letters after one backslash reads as the separator). Any other backslash is literal, so Markdown escapes such as
  `\*` are kept as written. When a payload goes back into the text, as when a deletion is
  rejected, its line breaks are written as the rule on line breaks below says.
- The file writes line breaks as its body has them: CRLF when the body has a CRLF, and when it has
  none, as the ledger's lines end, which were written while the body still had its CRLFs, as when
  the last of them are deleted; LF in a file with neither. The body is the file without the ledger
  and its blank line (§5.1), so adding the ledger never changes this. Typed text and the ledger
  take the same line breaks. A new ledger takes the line break that the file had before the edit
  that makes it, so that a change that takes the file's last CRLF out of the body leaves the
  ledger, and with it the file, CRLF.
- **A line break keeps its own kind.** The editor writes it the same as the command line does (it
  edits and decides the file's own text, not its LF-only document: #924). Rejecting a change gives the old text back byte for byte, so
  an LF in a CRLF file comes back as an LF, a CRLF in an LF file as a CRLF, and a CR alone as a CR.
  In a payload, `\n` is a line break of the file's kind, as it always was, so a file of one kind
  needs nothing more, and every file written before reads the same. A break of the other kind is
  written as the kind it is: `\x0d\n` for a CRLF, `\x0d` for a CR alone, and `\x0a` for an LF in a
  file whose line breaks are CRLF. A CRLF right after a CR alone is always `\x0d\n`, so that
  `\x0d` and `\n` never read as one CRLF. A reader gives these back as they are, and the plain `\n`
  in the file's kind as it is when the payload goes back. The file's kind is the one the rule
  above says, taken before the edit that writes the payload: a change that takes the last CRLF of
  the body out of it still leaves the file CRLF, so the `\n`s of its payloads still mean CRLF. Only
  a tool that gives the body a CRLF where it had none, or takes the ledger away, changes what the
  `\n`s of changes already written mean; a break that is written with its own kind never changes.
- **A U+FFFF in the text is written as it is.** A tool keeps `\x0a` (an LF in a CRLF file) apart from
  a U+FFFF of the text by its own means; in the file the two never meet, because `\x0a` is an
  escape and U+FFFF is the character. A file written before this rule has no raw U+FFFF in a
  payload (its writer turned one into `\x0a`), so every such file reads as it did.
- All 271,452 non-empty strings of up to five characters over a 12-character alphabet of the
  characters above round-trip.
- The ledger uses the same escapes, except that a value may span lines (§5.5).

### 2.6 Format changes

A format change records formatting that changed while the words stayed the same. It is a kind of
its own for two reasons. Word records formatting changes as old and new properties ("Formatted:
Bold"), not as deleted and inserted text. And rejecting one must undo only the formatting, even
when other people's changes sit inside the range.

A change is a format change when the plain text of the range is identical before and after. If
the words change too, it is a substitution.

The payload is a list of operations separated by spaces. Each says what changed, and rejecting
applies its inverse:

| Operation                  | Meaning                                                                                       |
| -------------------------- | --------------------------------------------------------------------------------------------- |
| `+bold`, `-bold`           | Strong emphasis added or removed. Also `italic`, `strike`, `code`, `mark`, `sub`, `sup`, `underline` |
| `-bold=SYNTAX`             | The same, when it was written otherwise than the serializer writes it. `SYNTAX` is what stood in front of the text: `**` or `__` for `bold`, `*` or `_` for `italic`, `~~` or `~` for `strike`, and backticks with at most one space after them for `code`. Rejecting writes it back, and its mirror image behind the text. An operation with anything else is kept, and not decided |
| `+link`, `-link=URL`       | Link added; link removed, with what stood between its parentheses, title included             |
| `link=URL`                 | Link target changed; `URL` is the old target as it was written. A title stays as it is        |
| `+html=TAG`, `-html=TAG`   | Inline HTML element added or removed. `-html` records the whole original tag, attributes included |
| `@NAME=OLD`, `@NAME`       | An HTML or pandoc attribute changed (`OLD` is its old value), or added (it was absent)        |
| `+check`, `-check`         | A task checkbox checked or unchecked, as a point change at the end of the item's first line   |
| `-check=X`                 | The same, when the box was written `[X]`                                                      |
| `was=TYPE`                 | Block type changed; `TYPE` is the old type                                                    |
| `was=TYPE=SYNTAX`          | The same, when the old syntax was written otherwise than the serializer writes it (`3. `, `* `) |
| `was=fence=ATTRIBUTES`     | Quarto callout's type or title changed in a `.qmd`; `ATTRIBUTES` is the old text of the opening fence's attributes, a value as above (§3.3, "Quarto callouts") |
| `was=indent=N`             | List item indented or outdented; `N` is the number of spaces that were in front of its bullet |
| `was=indent=N was=ol=SYNTAX` | A numbered item indented to be the first of a new sublist, which is written `1.`; `SYNTAX` is the number it had (`3.\x20`). Rejecting moves it back and writes that number |
| `was=TYPE was=column=N`    | A list item's type changed to one with a wider or a narrower marker (`- ` to `1. `, `1. ` to `- `), and the lines under it moved with its text; `N` is the column its text started at past its bullet's indentation. Rejecting writes the old marker and moves those lines back ("Blocks", below). An `N` wider than the item's marker now (a narrower marker, `was=ol was=column=3` on `- `) is new in #2477. A Redlines from before it reads the list right (the mark is a comment after the marker), accepts the change, and refuses to reject it ("the block was edited since"). The refusal changes nothing: the mark and every line stay. While the mark is pending, it also refuses another type change of the item |
| `align=SPEC`               | Table column alignment changed; `SPEC` is the old delimiter row, a value as above. A point at the end of the header row's last cell (§3.7); other tools write a range around the table |

- Block types: `p`, `h1`–`h6`, `ul`, `ol`, `task`, `quote`, `indent=N`, `callout-TYPE` (an alert's
  old type, below).
- Values are escaped as payloads, and a space inside a value is written `\x20`, so a space only
  ever parts two operations. A reader splits the payload at its spaces first, and then reads the
  escapes of each value.
- The serializer writes formatting in the file's dialect (§9.1), except subscript and superscript,
  which are the tags `<sub>` and `<sup>` in every file type. New emphasis is `*` and `**`,
  strikethrough is `~~`, and code has one more backtick than its text has in a row, with a space
  inside them next to a backtick. Emphasis written with `_` stays as it is.
- **Subscript and superscript** are the first of a short list of inline HTML tags that are formats:
  `<!--fmt m2bd +sub--><sub>2</sub><!--/m2bd-->`. The list is `<sub>` and `<sup>`, built; `<mark>`
  (highlight, `+mark`) and `<ins>` (underline, `+underline`), which §2.2 names and nothing writes
  yet; and `<br>`, the line break of a table cell (§3.7), which is not a format of text. No other tag
  is on it. Any other tag is an inline HTML tag, which shows as written and takes no marker inside
  it (§3.5). What is read as a format is the tag as the serializer writes it: `<sub>`, `</sub>`,
  `<sup>` and `</sup>`, in lowercase, with no attributes and no space in them, so `-sub` and `-sup`
  carry no syntax and rejecting writes the tag back.
  - A closing tag pairs with the nearest opening tag of its name before it that is read as a format
    and has no closing tag yet, in one paragraph, and in one link text or one table cell, as
    emphasis does. A tag with no pair, an escaped tag (`\<sub>`, which is text), a tag in code, in an
    HTML comment, in an image, in a link's address, in math, in a footnote reference, in an entity or
    a shortcode, in a URL or in an attribute block, a pair that crosses another format's syntax, and
    a tag written otherwise (`<SUB>`, `<sub class="x">`) are no format: the text stays as written,
    and turning a format off does nothing to it, with a notice that says so.
  - A format is written only around text whose tags of its name are whole pairs: a stray `</sub>`
    or `<sub>` in the text would pair with the one written, and the change is refused, in words
    that say so ("A <sub> or <sup> tag has no partner here…"). A backslash in front of
    the text, which would escape the opening tag, goes into the pair with the character it
    escapes (`<sub>\b</sub>`); text that ends in a backslash, which would escape the closing tag,
    is refused, as it is for the other formats.
  - Formats nest as they do for emphasis: one around all of another goes outside its syntax, and a
    piece that crosses the edge of a format is cut there. Turning a format off takes the whole run of
    it, and the same tag inside itself (`<sub>a <sub>b</sub></sub>`) is two runs, in a mark each.
    Clear Formatting takes them off with the other formats (`-sub`, `-sup`).
  - A tag takes no marker inside it (§3.1, rule 1), and the markers of a format change stand outside
    its tags, as they stand outside any syntax (the example above). Text typed inside a pair is
    typed text, in an insertion of its own, whose markers may stand against a tag.
- An inline format change stays inside one block. A block format change opens on its own line
  before the block (§3.3) and closes at the end of the block. An alignment change of a table is a
  point, one mark with no closer at the end of the header row (§3.7); its block form, which other
  tools write, opens on its own line before the table and closes on a line of its own below it.
- A range that crosses blocks is one mark per block, and the marks share a `group` (§5.4).
- Every segment of a mark repeats its opener with its own operations (§3.6): rejecting one of them
  needs nothing from the others, which a decision may have taken away.

```markdown
Plain text, then <!--fmt m2bd +bold-->**newly bold**<!--/m2bd--> text.
See the <!--fmt n8fx link=https://old.example-->[guide](https://new.example)<!--/n8fx-->.

<!--fmt q2hw was=p-->

## This paragraph became a heading<!--/q2hw-->
```

**The range.** The syntax goes right against the first and the last character of the text, and the
markers right against the syntax, inside the marks that stand there already. White space at the
ends of a range stays outside. Text that has the format already is left out, and turning a format
off in a part of a run turns it off in the whole run: `**more text**` with `text` selected is
`<!--fmt m2bd -bold-->more text<!--/m2bd-->`. A change inside a construct that takes no marker
covers all of it (§3.5). A change in code, an HTML block or an HTML comment is refused with the error
code `inside-code`, except that code can be turned off in code.

**Other people's changes.** A tracked format change is refused (with Track Changes off it is written
beside them, below) while another person's pending change (an
insertion, a deletion, a substitution, a format change or a split) is in the paragraph, with the
message "Accept or reject the changes in this paragraph first." (`no-legal-placement`), unless the
format's own marks stand beside theirs. An inline format (bold, italic, strikethrough, code,
subscript, superscript, a link, or clearing them) on a selection in one paragraph or cell is
written as its fine form there (#2488). Its
markers and syntax take out or replace nothing of theirs. In their marks it only puts in its own
marks: no deletion or replacement that holds theirs. Every mark of the file stands after it, and
micromark reads the file as its newest view. Every order of deciding the marks of its paragraphs
reads as the newest view and gives one text. `Bo <!--ins b2b2-->his<!--/b2b2--> and y.` with `and`
bold is `Bo <!--ins b2b2-->his<!--/b2b2--> <!--fmt k3x9 +bold-->**and**<!--/k3x9--> y.`. Where that
reads otherwise, the replacement of the unit is written with their marks left out of its old text,
as for a block change (§3.12), if one reads right. A replacement that would hold their change in its
old text, where accepting it would accept theirs, is never written for an inline format: the
change is refused with "This change can't be tracked without taking in the pending changes and
comments next to it." (`no-legal-placement`), and the editor asks to make it without tracking,
which keeps their change pending. Where the change made without tracking can't keep their change
either (the selection reaches into their insertion: `Alpha bra<!--ins b2b2-->vo ch<!--/b2b2-->arlie`
with `charlie` bold; Bold off or Clear on their own pending bold), it is refused with "This change
would take in another person's pending change. Accept or reject it first.", and the editor asks
whether to accept their change and make the format on the text it leaves. This is a selection in
one paragraph or cell: a selection of whole cells is still written as the replacement of the table,
which holds their change (#2527). The
paragraph goes on into the paragraphs that a pending mark in it reaches into, as rejecting a split or
an insertion with a break in it joins two paragraphs. Comments and highlights don't count, and nor
do changes in other paragraphs, though those in the same list, table or block quote are tried with
the change (below). The change of a block that is all your own new text is the exception
(below). Nor does the copy of a move of blocks that holds the paragraph (§3.14): the move's
insertion and its splits stand around the whole block, and deciding the move takes the block, its
syntax with it, to the one place or the other, so an inline format change of text in a moved copy is
a mark of its own there, whoever makes it, the mover too, and rejecting the move takes it back with
the copy (#1517). A block format change in a copy is written as before (another person's as a
replacement of the whole move, the mover's in her copy as typed text), and so is an inline one where
another person's change is in the paragraph as well: a replacement of the whole move. So is a range
that runs into the copy from outside it, as from the item above a moved item, whose first opener
stands at the end of that item: its pieces outside and inside the copy would read otherwise once the
move is rejected. Wherever the copy's own form is refused, the change is written as it was before
it, so that the copy refuses nothing that was written before (the mover's change in a copy that
another person has moved again is typed text in it, as before).

Your own pending changes don't count:

- Text that is all inside your own insertion, or the new text of your own substitution, takes the
  syntax as typed text, with no mark, whatever else the paragraph has: the insertion grows, and
  rejecting it takes the syntax with it. (The copy of a block you moved is no insertion of yours in
  this sense, §3.14.)
- **A block change of a block that is all your own pending insertion**, such as a paragraph you typed
  (`One.\n\n<!--ins k3x9-->\n\n## Title<!--/k3x9-->`) or an item your pending split made and you typed
  in, is an edit of that insertion: the block's new syntax is written in it as Track Changes off
  would write it in the newest view, as typed text, and the change makes no mark of its own.
  Accepting or rejecting the insertion then reads right, because the syntax is part of it. In the
  break of your own split inside the insertion, the syntax stays where it is written, so that an
  indent re-indents the split's break (`- two<!--ins k3x9--><!--split d3x9-->\n  - X<!--/k3x9-->`).
  The rule and its limits (#173):
  - *Which changes.* Every block change: the type (Body, Heading 1 to 6, Quote, Bulleted, Numbered
    and Task List, and the type of an alert, #311; the editor's Quote is a quote level, below, which
    is the change of type for one paragraph), an indent or an outdent, and a box checked. A block that has the type asked already is
    left as it is, with no refusal. Code Block, Table and Horizontal Rule are no block changes: the
    editor writes their syntax as typing, which in your own insertion is typed text too.
  - *Where the caret stands.* Anywhere in the block, on either side of the hidden markers at its
    ends: a selection may end after the closer of your insertion (the End key and a click past the
    end of the line rest in front of it, #434). The block is read by its text, not by the side of a
    marker.
  - *What is all your own.* Every character of the line or lines the change reads or writes is inside
    insertions of yours, or the new text of substitutions of yours (which is typed text too, as above:
    rejecting the substitution gives back its old text, the block change with the rest, and a
    replacement of a list that Tab or Shift-Tab wrote is edited further in place, not replaced again
    inside itself, #1321), the syntax of the block included. A paragraph you typed qualifies, and so
    does any paragraph of a document you typed in one go, which is one insertion with your split
    between its paragraphs: the title, the first of them, as the last. A block that is only partly
    yours, such as words typed in front of or behind older text, or into a heading, an item or a quote
    that was there (its `#`s, bullet or `> ` are older), is a block change with a mark, below; and
    where your insertion starts it, its opener would have to move, so it is refused: "Your new text
    starts this block, and would have to move. Accept or reject your new text and its line breaks
    first." (That is the tracked change: with Track Changes off the type is written around the
    mark, "Track Changes off" below, and the editor asks to make it so, §3.13.) Except for an indent change of a bullet's item outside a quote (not a numbered item, whose number reads otherwise under text, nor a task, whose box would stand before a marker's line) whose text your insertion
    starts, right after the bullet or after your own pending indent change there, with older text
    after it on the item's line (#1444): the
    indentation keeps the bullet, so the opener need not move. Its change's opener stands at the end
    of the item's line and your insertion's alone on the line under it, at the column of the item's
    text, as typing after an indent change writes them (§3.3), and the item's lines, theirs
    included, move together. Indented back to where it was, the change goes with its line break,
    and your insertion's opener comes up after the bullet, its own line break kept; rejecting an
    indent change does the same with whatever opener stands after it, anyone's insertion, deletion,
    substitution, comment or highlight (other block changes are still rejected after it is decided:
    "This change of a block's type can't be rejected while another change starts the block"). Not
    where your insertion is all the item's text: rejecting it would leave an empty nested item,
    which Markdown reads as text or a setext underline, so it is decided first, as before (and the
    editor widens the indent change to the list). So Tab, a letter, Shift-Tab, a letter and Tab at an item's start leave
    one indent change and your insertion, never a replacement of the list. Where the block can't
    change for its own sake, whatever its marks (a heading is one line;
    a line of it would start a block of its own; it is in a list item or a quote), the refusal says
    that, as it does for any block.
  - *Marks near the block.* The marks that stand in its lines, and in the lines between it and the
    text around it, are what decides how the syntax at its start reads. A mark further off, as the
    splits between the other paragraphs of a document typed in one go, decides nothing of it, so
    the number of paragraphs makes no difference. Your own splits stand next to it as typing has
    always had them, and so do comments and highlights inside your insertion, at its start too. A
    change of another person's inside the text, where every order of deciding it reads alike (below),
    doesn't stop it; but not one that holds a line break (words with one deleted or replaced, a
    split of theirs), which could make the block read as a table or a setext heading, or end it, in
    a state that no reading of its lines sees: it is decided first. Nor one that starts the block:
    their deletion of the first word, once rejected, would bring that word back in front of the
    syntax, which would then stand in the middle of a line as text. Those are refused as any block
    with another person's change is: "Accept or reject the changes in this paragraph first." A
    comment or a highlight around your insertion, its opener alone on the line in front of yours,
    starts the block from outside it, and is decided first: "Your new text starts this block, and
    would have to move. Accept or reject your new text and its line breaks first." (tracked; with
    Track Changes off the type is written around both, "Track Changes off" below, and the editor
    asks)
  - *Between the block and the text around it* stand only the markers of the insertion it is in and
    of marks inside it: another mark there could, once decided, bring the block into the text next to
    it, where its syntax would be text. For a change of type, your own split after the block, which
    parts it from the text after it (a paragraph typed in front of one, then Return:
    `<!--ins k3x9-->\n\n## Title<!--/k3x9--><!--split d3x9-->\n\nText`), is no such mark, and may
    stand there: rejecting it takes the break and the prefix of the next line away and joins that
    line to the block's. The lines that follow must read after the block's line as they read after a
    paragraph's. So the joined line is the only line of its block, and the block under the blank
    line after it starts at the left edge (an indented line there would go on a new item, where it
    was code); or the line right under it starts, at the left edge, a block that interrupts a
    paragraph whatever comes before it: a heading, a fence (a backtick fence whose info string holds
    a backtick is no fence), or a bullet, a `1.` or a quote that holds text, a letter or a bracket,
    and no other marker (which starts a list or a quote of its own after a heading and is text in a
    paragraph), and a quote not after a quote, whose lines would go on it. A line of a wrapped
    paragraph, a setext underline, a table's delimiter row and a number other than 1 are none of
    these. A heading changed to another level has no such lines to read. Elsewhere it is refused:
    "Rejecting the line break after your new paragraph would join the text below to it, which this
    change would read otherwise. Accept your new paragraph and its line break first.", and where a
    pending change stands in those lines, "A pending change stands in the lines just below your new
    paragraph, which its line break parts it from. Accept or reject it, your new paragraph and its
    line break first." Any other mark there, anyone's, makes the change a block change, below.
  - *Every order of deciding.* Where only your own splits and comments and highlights stand near the
    block, nothing is tried that typing has not always stood next to. Where another person's change
    or your split after the block does, every order of deciding those marks and the insertion (four
    at most) reads the same as without the change. It is tried on the block and the blocks next to
    it, as any block change is, so the cost does not grow with the file. In each state, every
    decision of the walk, the file reads as the same words, on both readings of CommonMark, in as
    many blocks; so a deletion of another person's that is rejected can't leave the syntax in the
    middle of a line, and a split that is rejected can't join a line to the block's that would read
    otherwise. A decision works with the change exactly where it works without it, rejecting the
    insertion gives back what it did before, the edit makes no mark and leaves the original view as
    it was, and no marker starts a line. The tests judge every state by micromark 4.0.2 with GFM:
    the block changed as asked, every other block as it was, the words the same; for a document
    with more marks than every order can be tried for, in random orders.
  Otherwise the change is a block change, below.
- A format change of your own that is turned back goes away, or loses that operation, and a link of
  your own takes the new target (§3.6).
- Your other pending changes in the paragraph stay, and the change is tried against them, below.

**Overlapping.** Format changes nest as other marks do (§3.6). A mark that a decision can take text or
syntax out of (an insertion, a substitution, another format change) is either all inside the new
mark, with text of the new mark on both sides of it, or the new mark is all inside it, or the range is
cut at its edge, in segments with one id. So the new syntax stands against text that no decision of
that mark takes away, and the markers don't cross:

```markdown
<!--fmt m2bd +bold-->**Hello<!--ins k3x9-->, big<!--/k3x9--> world**<!--/m2bd--> here.
Plain <!--ins k3x9-->**new** <!--/k3x9--><!--fmt m2bd +bold-->**text**<!--/m2bd-->.
```

With `k3x9` your own insertion: the first wraps around it, and in the second, the part in it is typed
syntax. Written around an insertion that starts or ends it, the syntax would be left behind when the
insertion is rejected, as `****` or `** text**`.

- A format change around all of the text of another format goes outside its syntax, and one in part
  of another stays inside it. One that would cross the edge of another format, of the text of a link
  or of a table cell is cut there. A mark inside another's range stands inside its markers:
  `<!--fmt m2bd +bold--><!--fmt n8fx +italic-->***text***<!--/n8fx--><!--/m2bd-->`. Rejecting either
  takes its own delimiters from the run. Removing formats that stand one inside the other with
  nothing between them is one mark (`-bold -italic`). Where text stands between them, as in
  `**a *b* c**`, a mark can't hold another of its own id, so they are two marks in one `group`.
- A format change may hold deletions, and comments and highlights may overlap it (§3.6). A deletion
  that holds a line break cuts it: rejecting the deletion would part the syntax on either side.

**Track Changes off.** A format change writes no mark, and its syntax is typed and deleted text
(§3.10). Another person's pending change in the paragraph (outside a table's cells) doesn't stop it:
the syntax is written beside their change, which stays pending, and every order of deciding the
changes in its block is tried, as for a tracked change (below). The file must read as the same words
in each, and a decision must work exactly where it works without the format; where that fails the
change is refused, "This formatting can't be written next to these pending changes…". So Bold on
words beside Bo's pending insertion, with Track Changes off, bolds them and leaves his insertion to
decide, and Heading 2 on the paragraph makes it a heading with his change in it. In a cell the rule
of the cell still holds ("Bo Chen is in row 2, column 1. Accept or reject it first…"). The syntax
stays outside pending insertions, and syntax that would have to go in the middle of one is refused,
because it would split the insertion, and its new part has no decisions of the old. An inline
format (bold, italic, strikethrough, code, subscript, superscript, Clear Formatting, a link) must
also leave the same blocks after each decision, each change alone and all of them, as the same
decision leaves without it: the words of a block may change, its blocks may not. So Bold around the
whole text of Bo's inserted paragraph, `**<!--ins k3x9-->Text<!--/k3x9-->**`, is refused, since
rejecting it leaves `****`, a thematic break nobody wrote (#2080); the editor then offers to accept
his change and bold the text, §3.13. In the author's own insertion, the editor writes an inline
format as Track Changes on does, inside it as typed text of the insertion, where that makes no mark
and puts no syntax around the insertion or right after the markers that start a line.

A change of a block's type is made too where a pending change or a comment starts the block's
text, anyone's (#1601): an insertion, a deletion or a replacement of its first words, a format
change of them, a comment on them. Nothing of the mark moves. Its opener stands alone after the
block's syntax (§3.3), the new syntax is written in front of the opener in place of the old, and
the carrier after the opener, which is no text, is written as the new type has it: none in a
heading (`## <!--ins k3x9-->New <!--/k3x9-->Text`), a blank line in a paragraph, a line of `>` in a
quote, and in a list item a line break and the column of the item's text, the new marker's (three
spaces under `1. `, two under `- ` and under a task's box). Where one mark's opener stands under
another's, each carrier is written so. These are written as they are, and not as typed text, which
would leave the text of an item in the middle of a list at the old marker's column, out of its item
to a Markdown reader. Every order of deciding the marks in the block must then read as its newest
view does, to a Markdown reader, and so must the file as it is, read whole, or the change is
refused as above. One form reads otherwise: a task in a loose list whose text two marks start, one
opener under the other. In a loose list an item's lines are paragraphs, and the second opener's
line ends the paragraph of the box, which would be text of its own (`[ ]`, then the item's text).
There, and only there, the openers are written one after the other on the line of the box, with
the carrier after the last (`- [ ] <!--del k3x9 Text --><!--ins m7w2-->⏎  New…`), which reads as
its view in every order. What is written after it keeps that form: where an edit or a decision
leaves more than one opener at the start of a task's text, each is given its carrier only where
that reads as the newest view does to a Markdown reader (a tight list); otherwise they stand on the
box's line one after the other and the last carries the line break, as the change of type writes
them. So does a second mark made later at the start of the text, under the first one's carrier
(Bo's deletion of `Text `, then Ada's `New ` typed in front of `here`): its opener goes up to the
box's line, after the first, and has the carrier from then on (#1969). A letter typed in front of the openers and rejected, or Ada's insertion rejected after she
deleted the first letter after it, give back this form. Where the last of them is a comment's or a highlight's, deleting it
would take the line break from the opener before it, and the change is refused: "This formatting
can't be written next to these pending changes: deciding them could leave stray syntax. Accept or
reject them first." Tracked, the list is replaced (§3.12). The block changes exactly where
it would without the mark, and each view is that view with the type changed: with Bo's insertion
`New ` at the start of a paragraph pending, Numbered List writes
`1. <!--ins k3x9-->⏎   New <!--/k3x9-->Text here.`, which is `1. New Text here.` accepted and
`1. Text here.` rejected. What stays refused is a block that a pending change holds whole with its
syntax (an inserted heading: its `#`s are the insertion's), and a block whose type another person's
pending change changed, which is decided first ("A pending change or a comment starts this block,
and would have to move. Decide it first."). Nor is the syntax written in front of an insertion
that holds the whole text of a paragraph, where rejecting it would then leave a block with no text
that rejecting it leaves none of now (`# `, `- `, `- [ ] `, `> ` with nothing after them, #2101;
the lines are counted, not their reading, which a marker left alone can change):
the syntax would stay as a block nobody wrote. In the author's own insertion the syntax goes in
as typed text of it, as with Track Changes on (`<!--ins k3x9-->⏎⏎# My paragraph.<!--/k3x9-->`),
and rejecting it takes the block away whole; where the opener starts the paragraph's line with the
text after it (the older form of §3.3), the opener gets its line first, with Track Changes on or
off, as an inline format gives it, and so does the opener of the author's own substitution; so it
does where the change would be refused otherwise and the block is all the author's own new text. Another person's is decided first ("This
formatting can't be written next to these pending changes…"), which the editor offers to do with
the change, §3.13. A block that rejecting leaves with no text already, an item whose marker or a
heading whose `#`s are not the insertion's, is the block whose type changes, and is left of its new
type.

The block is the same where the selection starts on the line of the opener, before the carrier
(the start of the item's line, a selection from there into the text, or the whole list): it changes
as it does with the caret in its text, or is refused as it is there (#1601). Its text ends where an
item nested in it starts, under one opener or several one after another (`- a⏎  - <!--del…-->⏎
<!--ins…-->⏎    New …here.⏎    - c` keeps `- c` an item of its own). A block step's spaces at the
start of a line are written as they are, never typed: the lines under an item whose marker gets
wider or narrower (`was=column=N`) move by them, and the carrier line of a nested item that a mark starts moves
with the item (`1. one⏎   - <!--ins k3x9-->⏎     New <!--/k3x9-->Text here.`), where typed spaces
would go after the opener and leave the text short of its item. A task's box is not written in front of a mark that
starts an item's text where a line of `-` or `=` under the text makes it a heading (an empty item at
its column, `- a⏎  - `): the carrier's line break would stand in the heading, which the newest view
reads without it ("A pending change or a comment starts this block…"; decided, the mark is gone and
the change is written). Nor, with Track Changes on, in front of the change's own opener, whose
carrier would stand in the heading the same way: the list is replaced as a unit (§3.12), with the
list after it where the new task joins it (`1. a⏎   - ⏎- d`, both lists), but not where the list
holds another person's pending change or comment, which the replacement's old text would take in
and its new text have as plain text. There, and where no replacement reads alike, the change is
refused ("This item's text is a heading, read so from the line under it: a box in front of it can't
be tracked."), and the editor offers to make it with Track Changes off, which writes the box as the
heading's text (#2027).

An item with no text, only its marker, changes with Track Changes off to a bulleted or a numbered
list (#1601): its marker is all there is to change, and it is written as the list's other items are
(`- a⏎- ⏎- c` to `1. a⏎1. ⏎1. c`; a bare `-` gets its space). Only where Markdown reads it as an item
both before and after: the first line of the body, after a blank line, or under an item with the
same container in front of it, past that item's own lines (its text on more lines, a lazy line,
the carriers of the marks that start it, the items nested in it); under an item with another kind
of marker it starts a list of its own, and is an item still. Under a paragraph's line an empty item
can't interrupt the paragraph, and is its setext underline or its text. It changes to a task list
too, and an empty task item, `- [ ] `, to a bulleted or numbered list (C3 of #1899's sweep): to a
Markdown reader `- [ ]` with nothing after it is an item whose text is `[ ]`, and the editor draws
its box, so the box is written and taken away as the marker is, as typing writes it; the item is a
task once it has text. A numbered item after an empty one starts a list of its own (there is no
text to read it into), so an empty item between two numbered ones changes type too
(`1. a⏎- ⏎3. c`). It changes to no other type: a paragraph, a heading or a quote would have no
text ("This block can't change type…"). Tracked, the marker holds no text for a mark to stand
against: the list is replaced as a unit (§3.12), the empty item alone, a part of the list or the
whole list selected. Where the selection touches an empty item (alone, or with items that have
text) and the list's replacement would take a pending change or a comment into its old text,
anyone's, it isn't written: a mark of the person's own is asked about as any block command's is
(make it without tracking, or accept those changes first), and another person's keeps the refusal,
which the editor asks about to make it without tracking. Where that mark starts the empty item (a
deletion of its text, a comment at it) the refusal says what to decide first instead ("Accept or
reject the changes in this paragraph first."). A replacement the list is already in, the person's
own or another's, isn't taken in: the change is written inside it, and it stays pending. An empty
item that the person's own Return just made, their split before it and nothing on its line but its
marker (no mark of any change), changes type as one change with that Return, without a question: the
split stands for the new marker as it did for the old (`- alpha<!--split k3x9-->⏎- [ ] `), and
rejected it takes the item away (#2209). Nor is it written where a pending change beside it would
read otherwise once decided: a deletion that runs into the list, or takes its first item's text,
leaves that item in the list or out of it, and the replacement's opener would part it from the rest;
it is asked about to make it without tracking, or refused, as before. An item already of the type
asked for changes in nothing, also where the marks that start its text keep its block from being
read.

Your own pending change of a block's type is changed in place with Track Changes off too, exactly
as with it on (below, "Blocks"): it stays one change with the first old type, and goes where the
block gets that type back. A heading that is your pending change of a paragraph, made a quote with
Track Changes off, is `> <!--fmt k3x9 was=p-->⏎>⏎> Text<!--/k3x9-->`, and made a paragraph again it
has no mark. Only where the selection holds other blocks too, or the change in place is refused,
is your change decided first, as before ("Accept or reject your other change to this block
first.").

With Track Changes on, where no unit holds the change either, the editor asks whether to make it
without tracking ("Formatting beside pending changes can't be tracked. Make the edit without
tracking?"), and Make Edit writes it as above (§3.13).

**What can't be written.** A format change is refused (`no-legal-placement`) when its result can't be
shown to read right, so that the plain text stays as it was, as above. Before it is written, it is
tried on the block it is in, by itself: the whole list, from its first item to its last, the whole
table, the whole block quote, or the paragraph when it stands alone, and the blocks a mark joins it
to. Out of its block, a line can read otherwise: a nested item indented by four spaces would be code,
and a row with no header row would have no cells. On that block it tries every order of accepting
and rejecting every mark there, the new ones and the others but those apart from it (below), with
every mark left pending on the way, with the comments and highlights and without them. A decision
that one order refuses can work in another. Each state must read as the same words as the same
decisions without this change, all of the block, and once the new marks are rejected, it must have
the same bytes. A decision refused without this change must be refused with it, as nothing shows
what it would come to. Too many marks to try (more than five, or fewer in a long block, marks apart
not counted) is refused too, in words that go by the marks that are tried: when those are the new
marks only, it says to change fewer items at once, as deciding the marks apart would not help. In a
cell of a table, the marks counted are those of the cell (§3.7, "Cells apart"). It is
read on both readings of CommonMark: since 0.31 a symbol such as an emoji is punctuation, and GitHub
does not read it so yet. Emphasis is read as micromark 4.0.2 reads it: each run of `*` or `_` that
can close, left to right, pairs with the nearest run before it that can open, on what is left of the
two after the pairs made before, the rule of three included (`***word** x**y` leaves one `*` before
`word`, and 1 + 2 makes the `**` of `x**y` text); the runs between a pair are then paired among
themselves, as they are left, and are text after that. GFM's strikethrough is read in the same
pass, as micromark with `micromark-extension-gfm-strikethrough` 2.1.0 reads it: a run of one or two
`~` pairs only with a run of its own length; a run of three or more is text; a `*` or `_` next to a
`~` reads as if the `~` were a letter on the other side (a run before a `~` can open, and a run
after it can close); and each kind of run is paired in a pass of its own, the kind that comes first
in the paragraph first, so that a run left over by one pass is text for the other. The runs between
a pair are paired as above, strikethrough first.

**Marks apart.** An inline format change (a format turned on or off, a link, clearing) leaves the
marks of its block that are apart from it pending while it tries the others: words inserted, deleted,
replaced or highlighted in a paragraph of their own, which no decision can make anything but words of
that paragraph. In a list under review that is most of them. A mark is apart when

- it is an insertion, a deletion, a substitution or a highlight that accepting and rejecting decide,
  each part of it on one line, with no carrier, holding no marker of another mark and in no other mark;
- what its decisions bring into the text or take out of it (its text, the old text of a deletion or
  a substitution, the text of a highlight, which its markers stop parting from the text next to it)
  has no line break, backtick, `<`, `>`, backslash, `|` or control character;
- its paragraph is none that the change writes in, and every mark there but a comment is apart;
- every line of that paragraph starts, after its container prefix, with a letter or a digit that no
  marker holds, or for a row of a table under its delimiter row, with the row's `|` (the row then has
  a character other than `|`, `-`, `:` and white space that no mark holds, so that it never reads as
  a delimiter row; no mark is in the header or the delimiter row, and every row of the table starts
  with a `|` that no mark holds, so that the table is one whatever is decided); a line under the
  first has nothing but quote markers and white space in front of it; no line has `<` or `>` after
  its prefix;
- its first line starts a block whatever is decided, as CommonMark reads it: it is the first line of
  the block that is tried, or a blank line that no mark or edit touches is above it, or it is a row,
  or it starts a list item in every decision (below); and so does the line after its last: a blank
  line that no mark or edit touches, a list item in every decision, or, after a row, a row whose `|`
  no mark holds. A line starts a list item in every decision when its prefix and the first character
  of its text are fixed, and a bullet or the number 1 stands less than four columns in, after its
  quote markers; or anything stands less than four columns in right under a blank line that stays
  blank, with no indented code above it; or else the nearest item above it at its column or to the
  left of it, in the same quote, starts one in every decision too, with lines of text (each starting
  with a letter or a digit that no mark holds), items further in and blank lines between, and the
  line stands at that item's marker, or less than four columns past that item's text: right under
  a line of a paragraph, as a bullet or a 1 only, which alone interrupt one, unless an item further
  in is open there. A line under a blank line between them stays in that item's text, and none of
  them is code. Anything else could be more of the paragraph above: a number other than 1 can't
  interrupt a paragraph, nor a line that would be code, and a bare `-` under a line of text is a
  setext underline, a bare `*` more text;
- each run of marks next to one another on those lines stands between characters that no marker
  holds: the one before is neither a backtick nor a backslash, and the one after is no backtick, or
  the line ends there.

A mark touches what its decisions take away or bring back, and a split stands for its break: the
line break, a blank line and the prefix of the next line, which rejecting it takes away. So a split
at the end of the line before a paragraph, or before the blank line above it, touches the paragraph,
and its marks are not apart: rejecting the split would join the paragraph to the block before it.

The block reading of §3.2 reads a list marker right under a line of a paragraph as CommonMark does
where it can tell what holds the paragraph, as CommonMark's containers do. That is the nearest
line above, with no blank line between, that starts an item (also with nothing but markers after
its marker), with the items that line is in; a line above that only looks like an item, and is more
of the paragraph (`  2. b` under `- a`), holds nothing and is passed. Without one, at the start of
the body the paragraph is in no item, and after a blank line or a heading its item's text is no
further in than its first line. As far in as that item's text or further, a bullet or a 1 less than
four columns past it starts an item, and anything else is more of the paragraph: a number other
than 1 can't interrupt a paragraph, nor can a line four columns in, which would be indented code.
Left of that text the line ends the item and is in the item further out that it reaches, or at the
left edge: less than four columns past where that one's text starts, it starts an item whatever its
number, and further in it is more of the paragraph. Where the reading can't tell, it takes a bullet
or a 1 for an item, and another number only on a list it goes on, as before. That leaves these
lines read otherwise than CommonMark reads them: a bare `-` under a line of text, which is a setext
underline; a line under a blank line in a list, whose item the reading can't tell, so that a number
there left of the item's text, which goes on that list, is read as text; a line under a heading, or
in a quote under lines of another depth; and a line under more than eight lines in a row that only
look like items. So a block leaves no mark apart, and every mark is tried, when, as it is written,
a line that the block reading takes as the start of a list item right under a line of a paragraph
is not surely one to CommonMark, by the rule for a list item above, read on the lines as they are, each with the indentation written on it: a list marker with nothing but
markers after it, as an opener alone on a bullet's line (§3.3) or the deletion of an item's text,
stands for text where the markers start, after the spaces written after the marker; one with
nothing at all after it is an item that interrupts no paragraph, and ends at a blank line or at a
line left of its text. A state of the walk with such a line, which a decision made, tries every
mark. The walk, its budget and its words are then those of a format change before marks apart.

Deciding a mark apart takes its markers away and leaves its text, or puts the old text back, and
does nothing else, alike in the block with the change and without it: no marker of it starts a line
or stands alone on one, and what comes or goes starts or ends no code, comment, HTML block or cell.
So its paragraph begins and ends where it does whatever is decided, no line of it starts a block of
its own, and it starts no definition, fence, HTML block, comment or delimiter row and gives no other
row other cells. A decision of a mark apart changes the words of its own paragraph, alike with the
change and without it, and nothing that another paragraph reads as, whatever else is decided; the
reading of emphasis, code and links stays in a paragraph. The states are therefore compared piece by
piece, each paragraph of marks apart and each run of the other paragraphs between them, and pieces
that read the same read the same with the marks apart decided in any way, as what changes in them
changes alike. A paragraph of marks apart reads the same in both only if what it is read with is the
same: its markers, which a reading as code would show, are there to tell. Its markers are also there
to be hidden: while it is pending, a decision that would hide them in code or a comment is refused,
and once it is decided that decision may work. So every mark is tried, as for a block change, when
a paragraph of marks apart is, at some state, not the paragraph it was (not the same segments of
those marks, but for a highlight's, which changes no text; other visible text; or a marker of a
mark that is tried), when the pieces of a state read the same only all together, when the
definitions differ while a paragraph of marks apart has a bracket that one could make a link, or
when a decision refused with and without the change works in both with the marks apart accepted.

When format changes were new, a shortcut of this kind left out the marks of the change's own
paragraph that did not stand right next to its syntax, and tried them only all accepted and all
rejected. It was wrong on both counts: a delimiter far off in the paragraph pairs with the new one
once a deletion next to it is decided, and a decision that one order refuses works in another. Every
mark of the change's own paragraph is tried, as it reads with the change, and every state of the
marks apart is shown to read as the state with them pending.

**Marks apart for block changes.** A change of a block (its type, an item indented or outdented, a
box checked or unchecked) leaves the marks that are apart from it pending too, in a list under
review: words inserted, deleted, replaced or highlighted inside the text of other items, after the
first character of the item's text. A mark is apart from a block change when it is apart as above,
taking the edits of the change as those it makes. A mark that a decision could make reach a line's
start or a line break (one at an item's first character, or one that holds a line break, a backtick,
`<`, `>`, a backslash or `|`) is tried with the change, and counts toward the limit of the marks to
try (rule 5, above): the refusals' numbers are of the marks tried, the new marks among them. So Tab
in a list in which eight words are pending, none of them at an item's first character, is written;
with six that a decision could make reach a line's start it is refused, in the words above, with
Track Changes on, and with seven with it off.

A pending box change (`+check`, `-check`) is apart too, whoever made it, so that a checklist can be
checked item by item, as often as it has items. It is apart when it is the only mark on its item's
line, its point is the end of the line, and the item's text after the box starts with a letter or a
digit. Accepting it takes its marker away, and rejecting it takes the marker away and writes the old
character in the box: neither moves a line start or a line break, the item is a task item with the
same text either way, and the box's character is counted among what can change (it is no character
that a reading of a line start may rely on). A box change that does not meet these is tried with the
change, as before.

The proof of the marks apart above, for an inline change, does not carry over as it stands. An
inline change writes inside a paragraph, and no line starts differently for it. A block change
writes in the lines of its blocks: the syntax at the start of a line (a bullet, a number, a box, a
`#`, a `> `, the indentation of an item and of the items in it), its opener alone on a line or after
the bullet, and its closer at the end of the block. So the reading of the lines around it can
change, and three things are different.

- What the change writes counts as what changes: every edit it makes, in the lines of its blocks,
  those of the items nested in an item it moves and of the items that an outdent makes its children
  included. A paragraph that meets one is not apart. A line whose prefix, or first character, an
  edit writes is no line whose start is known, and the reading of list items (the rule for a list
  item above) takes it for none, wherever it consults it.
- A paragraph is not apart where it stands against a line that the change writes without a line it
  is sure of in between. The paragraph after a written item is apart where its own line starts an
  item whatever stands above it: a bullet, or the number 1, less than four columns in, with its
  prefix and its first character unwritten and unheld; or where it starts a numbered item, with any
  number, less than four columns in, with its prefix and first character unwritten and unheld,
  because what it is read as, an item or more of the paragraph above, depends on the lines above and
  on nothing that a mark apart can change (the proof below); or where a blank line that no mark or
  edit touches is above it. The paragraph before a written item is apart only where such a blank
  line, or such an item, stands after it: a line that the change writes is neither. So the marks of
  the item right above the one that changes are tried, and the others are left pending, those of
  the numbered items under it too.
- A line that no mark tried and no edit holds reads in every state as it was written. Deciding a
  mark of the walk writes only where its own markers stand or where its edits were: accepting takes
  its markers away, and rejecting puts back what its edits took, the old syntax, the old indentation
  and the old marker, in the lines it wrote and no others. So a line that nothing of this holds is
  not written in any state, and a blank line that nothing touches is blank in every state.

Why no decision of the marks apart can change what the walk finds. Take a state of the walk, in
which the new marks and the marks tried are decided in some way and the marks apart are pending, and
a mark apart in it, with its paragraph. (1) Its paragraph begins and ends where it does in every
state. Its first line is the first line of the block that is tried, or follows a blank line that
nothing touches, or starts an item whose prefix and first character nothing writes: such a line is
an item whatever stands above it, unless that makes it code, a fence or an HTML block, and the
change writes none of these (its syntax is the block's own, an opener that closes on its own line,
an item's marker), nor can a state of the marks tried, which the walk reads as it goes. The line
after its last is a blank line that nothing touches, or an item of this kind, which interrupts the
paragraph, or, for a row, a row. A line that reads its start from the lines above it (a line under a
blank line) consults only lines whose prefix no edit writes, down to one that is an item by itself,
so none of what it consults is a line of the change. A numbered item with a number other than 1, the
numbers below the change among them, is read from the lines above it, the lines of the change
included: it starts an item there if a list of its delimiter is open, and otherwise goes on the
paragraph above it, where a number other than 1 can't interrupt one. That reading is the same in
every state of the marks apart, which is all (1) needs of it (for a flat list, below, it is read in one pass over the lines above, once for the list): it consults the lines above, their
prefixes and the shape of their blocks (an item, a blank line, text), and every line of the
paragraphs of the marks apart has a letter or a digit for its first character and holds nothing
that decides a block (a marker, a backtick, `<`, `>`, a backslash, `|`), whatever is decided. So
deciding a mark apart in an earlier item changes none of the lines such a number reads. What does
differ between states is the state of the marks tried and of the new marks (a deleted item, a line
break), and the walk reads that: it reads each state in the file with the change and in the file
without it, and a numbered item that is an item in one and more of a paragraph in the other, or in
either only in some states, has a paragraph that is not the one it was, with other visible text or
the markers of a mark that is tried, and the walk tries every mark (below). The first line of the
region is an item whatever its number, as nothing is above it. (2) Its lines are no line
of a block of the change, and no state of the change writes in one of them: the edits and the
decisions of the change are in the lines of its own blocks. (3) The rest is the proof of the marks
apart above. Deciding a mark apart takes its markers away and leaves its text, or puts back its old
text, so it always works, alike in the file with the change and without it, and changes the words of
its own paragraph, which begins and ends as (1) says, and nothing else. The walk checks each state
as it goes, piece by piece, the paragraphs of marks apart one by one and the runs of the other
paragraphs between them, and where a state reads otherwise than the same state without the change,
or its pieces are alike only all together, it tries every mark instead. The check before the walk
(the change reads as the file without it) is made with the marks apart pending too, so that a line
which the change makes more of the paragraph before it, as lazy text, can't go unseen: the pieces
differ, and the change is refused, as it is for any change.

What the proof doesn't give. Five shapes keep marks tried, and a block change in a list under review
with more than five changes pending is refused for their count, with "The lines below would be read
again." at the end.

- A numbered item with a number other than 1, four columns in or more.
- A numbered item with a number other than 1 that is not the next item of a flat list. A list is flat
  when every line above the item, down to the start of the region, is one of these:
  - an item less than four columns in, with one delimiter (`.` or `)`) and one quoting depth
    (right-aligned numbering, ` 1.` to `10.`, and lists indented one, two or three columns are
    covered, whichever of its siblings an item stands more or less in than);
  - a wrapped line of an item, or any line in the text of the last item (indented to it or more);
  - a blank line, a heading or a rule, which end a list: a list that starts after them, or after the
    start of the region, may start with any number, and so may one after another list and a blank
    line, with whatever delimiter;
  - a paragraph, with no blank line between it and the list: then only a bullet or a 1 starts the
    list, and a number other than 1 is more of the paragraph, so the lines under it are no flat list.
- A numbered item with a number other than 1 in a list that is not flat: nested in another item,
  mixing delimiters with no blank line between (`10.` then `10)`, which Markdown reads as two lists),
  with an item whose own text starts a list or a quote, or under a closed fence, a quote or an HTML
  block, which the reading doesn't look through. Its number is read from the lines above through the
  reading of list items (`listItemAt`), which is sure of it only in the cases its comments name.
- The empty item that Markdown can't hold, which the person's own Tab or Return made (design: block
  editing, "The empty paragraph"), is open and is not in the file. The editor gives a block change
  the document with it, where it is a line that starts no known block (an empty item under a line of
  text), so every mark of the list is tried: the change leaves that item as it is, and a box
  clicked in a list with more than five changes pending while it is open is refused, in the words
  above.
- A line that the editor reads as an item and Markdown as more of the paragraph above (#139).

A numbered list in order (1, 2, 3), in any order, right-aligned or indented, that is flat is covered,
under a paragraph, a heading, a rule or a list and a blank line as at the start of a file: Tab on an
item with ten pending changes below it is written, at about the cost it has in a bulleted list (the
same for twenty). A pending change at the first character of the item above that leaves a space
(`6. {--new --} beta`) no longer reads two ways: in a flat list a number below is the next item
whatever the content column of the item above is.

Bold right after bold would be `****` once accepted. `**` after a letter and in front of punctuation
opens nothing, as in `a**(b)**`. Code around text with syntax in it (`` `*b*` ``, or `` `![a](b)` ``)
would show that syntax as words. Text in an HTML block or an indented code block is not formatted, as
it is not read as Markdown; `inside-code` is the error code. A link is not written around text with a
bracket in it or around a reference, and the address of a reference link can't be changed here. A
change that touches a line of a link reference definition or the first line of a footnote
definition (`[r]: …`, `[^1]: …`) is refused with "This line defines a link.": syntax there would
leave every link that uses it with no definition. A definition is what CommonMark reads as one: a
label, a colon, an address in angle brackets or with no space in it, and an optional title, with
nothing after it on its line. `[Note]: this is important.` is a paragraph, and so is a line under a
definition that is not its title.

**Deciding.** A decision takes the markers away and undoes the operations, and rewrites nothing else
but for the `_` below. In v0.2, accepting all changes does not re-serialize the document: what would
come out wrong is refused when the format change is written. Decisions and views agree exactly:
accepting every change, in any order, gives the newest view, and rejecting every change, in any
order, gives the original view (§8). They are compared as Markdown reads blank lines: a run of two
or more line breaks, with only spaces or tabs between them, counts as one paragraph break (a CRLF as
an LF), and blank lines at the very start and end of a view don't count. Everything else is compared
exactly: whether there is a break between two lines of text at all, a single line break, `>` and
`_`. So a decision that changes the number of blank lines in a fenced code block, or after a fence
left open at the end, or in an indented code block, is not caught. A decision whose result would not equal the view it keeps is
refused, never written, and says to decide the changes next to it first. So a decision leaves
delimiters as they are, also where taking text away brings two runs together or leaves a pair with
nothing between them, as `****` or `[](url)`: the newest view reads them so too. That can happen in
an order that the change didn't make, as when another person deletes the text of a format change,
and is no loss of text.

A format change whose syntax is in a change inside it, as when its text is deleted with its
delimiters, can't be rejected until that change is decided, and says so. Rejecting everything rejects
format changes after the other changes, which brings the syntax back. A format change that it still
can't reject stays pending, and the others are rejected. Rejecting leaves the original view as it was,
and accepting the newest view, as every decision does.

A row that a pending move writes is not in the original view, so there a decision is held to the
view of the file with the moves accepted too: the file reads as it would if the moves were decided
first. That is how text typed against the closing delimiter of a pending bold change (`**x**` and
a `q` typed after it, which is written as the substitution of `x**` by `x**q` inside the change,
the delimiter in its old text) reads alike wherever the row is (#280, #295). Rejecting the bold
change while that substitution is pending is refused in a moved row as it is anywhere, with the
words of every refused decision: decide the changes next to it first. Rejecting the substitution
first, or accepting the bold change, is possible in every order.

- Rewriting `*` as `_`, or any other rewrite that renders the same, is not a change. The
  serializer never makes one.
- A format change also covers deleted text inside its range, as in Word. Rejecting the deletion
  brings the text back with the new formatting.
- Accepting or rejecting must not leave `_` emphasis attached to a letter or digit, which renders
  literally (`re_built_`). If it would, the `_` is rewritten as `*`. The views write the same `*`
  where taking the markers of format changes away leaves the `_` against a letter, so they read as
  the decisions do.

**Blocks.** A change of a block's type is one mark on each block, `was=TYPE`, and the marks of one
change share a `group`. The mark stands where any mark that starts the block stands (§3.3): alone on
the line before a paragraph or a heading, followed by a blank line; after the bullet (and box) of a
list item; and after the `> ` of a block quote. It closes at the end of the block's last line. The
syntax of a heading is the block's, inside the mark. A bullet, a box and a `> ` are the container's:
they stand in front of the opener, and in a quote `> ` starts each of the block's lines. Rejecting
takes away the syntax the block has now and writes the old syntax back; accepting takes the markers
away.

```markdown
<!--fmt q2hw was=p-->

## A heading<!--/q2hw-->

- <!--fmt m2bd was=p-->
  An item<!--/m2bd-->

> <!--fmt n8fx was=p-->
>
> A quote, whose lines
> all start with `> `<!--/n8fx-->
```

- New syntax is the serializer's: `#` headings with one space, `- ` bullets, `1. ` numbers, `- [ ] `
  boxes, and `> ` on every line of a quote. Old syntax written otherwise is kept in the value, after
  the type: `was=ol=3.\x20`, `was=ul=*\x20`, `was=task=-\x20[x]\x20`, `was=h2=##\x20\x20`. So
  rejecting gives back the bytes. A quote whose lines don't all start with `> `, a quote that holds
  a list or another quote, a heading with closing `#`s, a setext heading and a paragraph indented by
  spaces don't change type with a mark. With Track Changes off three of them do, as the person would
  write them: a paragraph of one line indented by one to three spaces (not a tab) loses them, a heading's
  closing `#`s go where text comes before them, and a quote's `>` with no space after it goes as
  `> ` does (`>One` made a paragraph is `One`). Tracked, the first two are a replacement of the
  block (§3.12), which rejecting gives back byte for byte. Each keeps the refusal where a pending
  change stands in the block or in the block after it, whose decisions could read the lines around
  it otherwise, and an indented paragraph of more lines keeps it too: a line under it would be read
  against the new syntax's column (` a⏎    - [ ] c` made a numbered item would nest the box). The end of the block is held to the rule of a closer's place with
  Track Changes off too, since the tracked replacement is written from that change: after a hard
  break's backslash, a closer on a line of its own would end the list the block is in.
- Old syntax must be what its type writes: `[-+*]` and spaces for `ul`, `\d{1,9}[.)]` and spaces for
  `ol`, a list marker, spaces, `[ ]`, `[x]` or `[X]` and spaces for `task`, `#`s of its level and
  spaces for a heading, `>` and at most one space for `quote`, and nothing for `p`. `N` is at most two
  digits, and rejecting refuses an indentation that would make the item an indented code block. A
  value that isn't one of these is kept as written and not decided, as an inline operation's is.
- A paragraph, a heading, a list item or a block quote changes into another of these at the top
  level, when it stands on its own: before it a blank line, the start of the file, or a heading, a
  thematic break or the closing fence of a fenced code block, which take no lazy line, and after it
  a blank line or the end of the file. Markdown would otherwise read the new block into the one
  next to it, as a lazy line. The same holds in the original text, with every pending change
  rejected. A paragraph under a heading, a thematic break or a closing fence is a block of its own,
  also for the marks of other changes (the line is not a line of the block above). With Track
  Changes off, an item of a list at the left edge with no lines under it is taken out of its list
  to be a heading, which starts a block of its own after any line, or a quote, after a blank line or
  at the start of the file (a quote line above would take it in): its bullet goes, the heading's `#`s
  or the quote's `>` take its place, and the items after it start a list again (#1601). Not where a
  number other than 1 follows a quote, which would go on its text, nor a number other than 1 right
  under a line that is no item, which is that line's text. With Track Changes off, such an item is
  also taken out of its list to be a paragraph (Body, #2082), where another item of its list stands
  right above or under it. A blank line goes above it where the line above has text, which would
  otherwise take it in as a lazy line, and one under it where the next item stands, whose list
  starts again. Each half of the list stays as tight as it was: `- a⏎- b⏎- c`, Body at `b`, is
  `- a⏎⏎b⏎⏎- c`. The refusal stays for an item with a block under it in the item (a second
  paragraph, a sublist), which would go with it; for one whose text a lazy line goes on
  (`- a⏎- b⏎--`), which a blank line would cut off; and for an item alone in its list.
  Tracked, the list is replaced where a unit holds the change (§3.12). Its new text may be a
  paragraph between the two halves of the list, or after it, as well as above it, where no other
  person's change is in the list's lines. A block command's replacement (a heading, Body, a
  list's kind, or Quote) never folds a pending change or a comment of the person's own into its new
  text's old text, which rejecting the command alone would lose. A block the person typed whole, its text all their own pending
  insertions, is typed again in its new kind instead: their insertions and line breaks there are
  taken back and the block written as typing it in one go writes it, accepted the Track Changes
  off bytes, rejected the text before they typed it, and every other person's mark beside it left
  live and theirs (`- a<!--ins--><!--split-->⏎⏎fresh<!--/ins-->⏎- b` for Body on an item typed in
  the middle of a tight list; a replacement of the list, its old text the list before the item was
  typed, where no insertion reads alike, as for a numbered item there). Elsewhere it is refused
  ("This change can't be tracked without taking in the pending changes and comments next to
  it."), and the editor asks to make it with Track Changes off, which keeps every mark as it is.
  Where Track Changes off is blocked too (a pending line break of the person's own before the
  item) and every change the replacement would take in is their own, the editor asks to accept
  them first, as the block keys do (§3.13), and Make Edit makes the command tracked on what that
  leaves, or as Track Changes off makes it where no tracked write holds there, which the question
  then says ("The edit won't be tracked."). Where another
  person's change would be taken in, the command is refused: "Accept or reject the changes in
  this list first, or turn Track Changes off." (asking about another person's changes waits for
  #2043).
  A
  heading is one line, so a paragraph of more than one line becomes one with its lines joined: with
  Track Changes off each line goes on the one above it after a space (the white space at the seam,
  a hard break of two spaces among it, and a quote's `> ` go), and tracked, where a format change
  can't give line breaks back, the block is replaced (§3.12), one change whose old text is the
  paragraph. A line that ends in a hard break's backslash would read otherwise joined, and is
  refused: "A heading is one line. Join the lines of this paragraph first." In a block that is all
  your own new text, a line break between its lines that is your own split's isn't joined as typed
  text: rejecting the split joins the lines with no space, which the heading doesn't read as, and
  the join would take the split's decision away. It is a pending line break in the block (below),
  and tracked, the block is replaced, your own changes folded in (§3.12). A quote of more than
  one paragraph doesn't change type.
- A block doesn't change type, indent or quote while a pending change, anyone's and your own
  included, adds or takes away a line break in it or between it and the block before or after it.
  What the block is, and where it ends, would depend on that change. Decide it first (a block that is
  all your own new text is no such block: §2.6, "Your own pending changes don't count"). A change holds
  a line break when its text as a view reads it has one: an insertion's or a substitution's new text
  in the newest view, a deletion's or a substitution's old text in the original view, and a split's
  break. A line break that only carries a marker is in no view, and is not one: typing at the start
  of a paragraph, or replacing its first word, writes such a line. A change that only ends at the
  end of the block before, as a paragraph or a line added there, is not between them. A deletion of
  a whole block that stands right in front of the block is as the blank line it leaves: a break in
  front of the deleted block counts, and the deletion's own does not. A numbered item that doesn't
  start at 1 can't interrupt a paragraph, so for one (now, or in the syntax a change of it keeps), a
  pending change in the lines right above it that touch it, with no blank line between, counts too,
  when in some decision of the changes there it doesn't go on with a numbered list: whether it is an
  item or text depends on them. Those are the changes that hold a line break, or that stand at the
  start of a line, in its indentation or list marker or right at the start of its text, as a
  deletion of a marker does. A blank line that a pending change wrote, or that one stands at, may
  not be there: the lines above it are read too, and so are those above a blank line that a line
  indented more than the item follows (more of an item above, as its second paragraph), or that code
  comes before. In `1. <!--split s3vb-->⏎gamma beta⏎2. delta`, `2. delta` is the list's second item
  with the split rejected, and text of the paragraph `gamma beta` with it accepted. With `1. new`
  typed under `gamma beta` as well, the newest and the original view both read `delta` as an item,
  but with the split accepted and `1. new` rejected it is text. The decisions are read line by line,
  from the top of those lines, keeping each state the list can be in: where such a change stands,
  the reading goes on both ways, the change accepted and rejected, and states that are the same are
  kept once (a state is the list's state and what the reading can see of the line so far, not its
  words, so they are few at each line however many changes stand in it). They are read as
  CommonMark reads them: a blank line keeps an item open for a paragraph indented to its text, an
  item that starts empty takes nothing after a blank line, a heading, a fence or a thematic break
  under an item is no lazy line of it and ends the list (`- - -` is a thematic break, not a bullet,
  and `- -` a bullet holding an empty one, which opens no paragraph), a line indented four columns
  past the item, after a paragraph, is more of the paragraph (as is an item numbered from 2, or an
  empty one), and after code a numbered item from 2 is text. Enter in a list, which leaves an item
  or a line of one, Backspace that joins two items, words typed, and a break above any other block
  change nothing there.
- A block doesn't change where Markdown would then read it otherwise: where a line of it would start
  a block of its own in the new block (a list marker, a `>`, a `#`, a fence, a thematic break or an
  HTML block at its start, as a heading `# 1. Intro` would as a paragraph), where a box at the start of
  its text would make a bulleted or numbered item a task, and where the block after the blank line is
  indented far enough to become the new list item's. That block is read in every decision of the
  pending changes in the lines after the block, as far as the first line with text and no marker,
  accepting or rejecting each in every order (#1827): another person's change of its indentation,
  a paragraph they inserted or deleted in front of it, can bring it to the new item's column in one
  decision while the text as it stands keeps it apart. A line right under a paragraph's text goes on
  with it in every decision, as a lazy line does, and is no block after it.
- An edit on a lazy line that looks like the start of a block (`1.`, `-`, `#`, `>` four columns
  into an item, `2.` under a paragraph) is written as the narrowest replacement that reads alike:
  the line alone where that does, else its paragraph, else the replacement it had before. A
  replacement never takes another person's pending mark in there: where each would hold one in its
  old text, their change is in the edit's way, and the editor asks whether to accept it and make
  the edit (#2445).
- A list item changes between the types of list (`ul`, `ol`, `task`) wherever it is, nested or not,
  except where a numbered item after it and the lines under it would then be read into it. Where
  its marker gets wider (`- ` to `1. `), its text starts a column further in, and the lines under
  it, which would no longer be indented enough to be its own, move with the text, in the same
  change: every line of its own paragraph after the first and every line of the item under it
  that isn't blank gets the columns the marker gained, and the mark closes at the end of the last
  of them. The item's lines are those CommonMark reads as its: the lines at its text's column or
  further in, and a lazy line at any indent that goes on a paragraph of the item (its own or a
  child's), with the lines after it at its text's column again; the item ends at a blank line
  followed by a line short of its text, and at a line short of it that starts a block or follows no
  paragraph. The mark is
  `was=ul was=column=2`, where `N` of `column=N` is the column its text started at past its
  bullet's indentation (the old marker's width). Rejecting writes the old marker and moves those
  lines back; accepting takes the mark away. With Track Changes off the lines move the same way.
  Where they can't move and read as they did, the change is refused, with Track Changes off as on,
  in the old words, "This item can't get a wider bullet: the lines under it would no longer be
  indented enough to be its own.": a lazy line that a reading could take as the underline of a
  heading (`===`, `---`) or, starting with a number, as the next item of the numbered list; a line
  indented with a tab; a `---` or `===` line right under the item's text at its column, which makes
  it a heading; and, tracked, code under the item (a fence's last line takes no closer, and an
  indented code block takes no marker). Where its marker gets narrower (`1. ` to `- `), lines under it that
  stand between the two content columns would be read otherwise (a bullet two columns in, under
  `1. `, is a list of its own, and an item of `- [ ] `; so are a quote, a fence and a line of HTML
  there, each read at the column it starts at, its quote markers included; and a child three
  columns past the text of `1. `, four past that of `- `, would be code): there the new marker
  gets the spaces that keep its text at the old column, `-  ` for `1. `, and nothing under it
  moves. Elsewhere, where the item has lines under it and every one of them starts with the
  spaces the marker lost, they move back with its text, in the same change, as a wider marker moves
  them in (#2477): the mark is `was=ol was=column=3`, rejecting writes `1. ` and moves them in again,
  and a change of type and its way back give the file back byte for byte (`- a⏎  - b`, `1. a⏎   -
  b`, `- a⏎  - b`), so that toggling never walks a sublist into code. A line without those spaces
  (a lazy line at the margin, a line indented with a tab) keeps every line where it stands, as
  before; and where no write that moves them reads alike, they stand where they are, as before.
  Tracked, the move is written only where Track Changes off would write it too, or, where it has
  no write, where the replacement holds no other person's pending change: else they stand where
  they are, as before, and another person's change under the item stays theirs and live (#2480).
  Rejecting moves back only the lines at the narrow marker's text or further in: a line typed
  after the change at the item's end, short of it (`- c`), stays where it was typed. Tracked,
  where the fence that ends them takes no closer, they stand where they are too: the
  item's replacement, accepted, would leave a line of its own after the fence, one blank line more
  at each toggle (#2189). A quote under the item moves with its text both ways, as a sublist does,
  with a wider marker as with a narrower one. A `was=column=N` wider than the item's marker now is new (#2477): a Redlines from
  before it reads the list as every Markdown reader does (the mark is a comment after the marker),
  and accepts the change, but refuses to reject it ("the block was edited since"), and keeps the
  mark and every line as they are; it then refuses another change of the item's type while the
  mark is pending. The lines under it are read so in every decision of the pending changes in them, as for a
  block made a list item (above): where another person's change brings such a line there in one
  decision, the new marker gets the spaces too, and a wider one, which can't move a line the text
  doesn't show there, is refused with the words of a wider bullet (#1827).
  Rejecting writes the old marker back, as for any type. More than four spaces after a marker
  would start code, so an item whose text starts further in than that is refused, and so is a
  numbered item that doesn't start at 1 where nothing shows it is an item (no item of its list
  above it, and no blank line under text that isn't code): a bullet there would start a list where
  the number is read as text. Both say: "This
  item can't get a narrower bullet: lines under it that are not part of it now would be read as
  part of it." A line of text under a line of a child's paragraph, a child's fence and what its
  HTML holds read the same either way, and the marker is the one the serializer writes there. A
  number other than 1 can't interrupt a paragraph, so a lazy `2. a` reads alike in both. A numbered item that doesn't
  start at 1 can't interrupt text: outdenting one right after text is refused, and so is outdenting
  an item that has no item under it when its old sibling, numbered otherwise than 1, would become
  its first child right under its text; and so is outdenting one whose next item at its own
  indentation a pending change empties in some reading of the file (the file, the newest view or the
  original view), which would turn the text into a heading in the readings where it is empty
  (#433); and so is indenting
  one right after text where it would not be the first of a new sublist, unless the sublist above it
  is numbered with the same delimiter, which it joins with the number it has. Indenting one that
  becomes the first of a new sublist writes `1.` (the mark keeps the old number, below). Changing
  one item of a numbered list can renumber the items after it, as Markdown reads them; that is no
  change of their text.
- Its markers go only where §3.1 lets a marker go: not after a backslash at the end of a line, not
  between a hard break and the line end, and not inside a link, a tag or a code span. With Track
  Changes off an indent writes no marker, so this asks nothing of it: an item whose text has a bare
  marker's line under it (`- a⏎  -`, a heading to Markdown, the `-` its setext underline), where
  a closer after the `-` would make the line text, is indented with that line (#1566).
- Indenting a list item moves it, and the lines under it, to the content column of the item before
  it, as that item's child. Outdenting moves it to its parent's column. In a quote (or a quote in a quote) the item is read behind its `>` markers: its indentation and
  `N` are the spaces after them, each line moves by the same number after its own markers, and a
  list whose `>` has no space after it is refused (the lines would need one the quote doesn't have).
  The mark is `was=indent=N`,
  where `N` is the number of spaces that were in front of its bullet, and it stands after the bullet
  and closes at the end of the item's last line, its children included. Rejecting moves every line of
  the mark back by the same number of spaces. The first item of a list isn't indented, and lines
  indented with tabs, or by less than an outdent takes away, are refused. A numbered item that
  doesn't start at 1 and moves in right under the text of the item above it becomes the first
  item of a new sublist, which Markdown reads as text unless it is numbered 1: the item is written
  `1.`, with the same delimiter and spaces, and the same mark keeps the number it had,
  `was=indent=0 was=ol=3.\x20`. Rejecting moves the lines back and writes that number again;
  accepting takes the mark away and keeps `1.`. The change is one change of one list item: its
  view name is Indent, and outdenting it again, with the mark still pending, takes the mark away.
- The region of a block change is the list CommonMark reads, which is what the proof of decisions
  tries: a list ends, across blank lines, where the next item's marker is of another type (another
  bullet character, or `.` and `)`), so a bulleted, a numbered and a task list one after another
  are not one region (a task list written with the same bullet as the list before it is one list).
  Where a pending change stands at either marker, or in the blank lines between them, the two
  are kept as one, as a decision of that change could make them one list.
- Checking a box is a point mark at the end of the item's first line, with no closer, and the box is
  changed in place: `- [x] Buy milk<!--fmt k3x9 +check-->`. Rejecting writes the old box back
  (`-check=X` when it was `[X]`), and accepting takes the marker away. A box in a quote is read behind the
  `>` markers, as an item's indentation is (the box of `> - [ ] milk` or `> > 1. [ ] milk`), and
  is checked and unchecked as any other, at every depth.
- Another person's pending change in the block refuses a block change, as it does an inline one. And
  while another person's block change is pending, an edit that would put a line break (as above, in
  the text a view reads), or the prefix that starts a line (`> `, a list item's indentation), into a
  pending change in that block, or between it and the block before or after it (with the lines right
  above a numbered item, as above, before the edit and after it), is refused: rejecting the block
  change takes the old syntax from the block's lines, which such a change would add or take away,
  and what the block is and where it ends would depend on that change. A line typed after a heading
  is a paragraph of its own, and after a list item more of the item; the lines of a paragraph joined
  to the block's last line would be the same. Decide their change to the block first. As for a block
  change itself, a change that only ends at the end of the block before, or only starts the block
  after, is not between them. Text typed at the start of the block's text, or over its text from
  there, goes behind their opener and its carrier, on whichever side of the hidden markers the caret
  or the range stands (§3.3), so that the block change can still be rejected once the text is
  decided; any other edit that would leave text in front of the opener on its line, or change the
  container's syntax there, is refused, because rejecting the change would no longer find the
  block's syntax there. Typing within a line of the block, at the start of its text too, and
  retyping the text of a block of one line are edits like any other. Three more edits there are
  refused, as rejecting would read the block's lines otherwise: deleting the whole text of a line of
  a block of more than one line; changing the prefix of a line (a heading's `#`s, a bullet or a box,
  `>`); and an edit after which the text of a line starts, after its prefix, with what it didn't
  before: what would start a block of its own (`#` and a space, `>`, a list marker, a fence, a
  thematic break, `|`), white space that makes it code once the change is rejected (four columns:
  four spaces typed in front of a heading's text), or white space that moves an item's content where
  the text follows a bullet in one reading of the change and not the same way in the other (a box is
  text, a number is wider, a paragraph has none) and a block is under the item, a nested list, a
  second paragraph, a quote, a fence or a heading. The space would move those blocks out of the item
  in one reading only. The line is judged as the edit leaves it, whatever was typed, so that two
  edits can't come to what one may not, as `x    ` typed and then the `x` deleted. One space in
  front of a heading's text, which Markdown reads past, and a first word deleted without its space
  under an indent change, which keeps the bullet in both readings, are edits like any other. A block
  change of your own is changed in place: changing the block back to its old type takes the mark
  away, and changing it to a third type keeps the type it was in the payload. A block that another
  pending change or a comment starts, with its opener in front of the block, doesn't change until
  that is decided, and a range over a block that can't change refuses the whole change. In the lines
  right above a numbered item, a change at the start of a line counts as a break does.
- Each item of a list is a mark of its own, and the marks in one list are tried together in every
  order, as above. What limits a change is the number of marks to try, the new ones and the pending
  changes of its region, and a region longer than about a thousand characters counts more, so these
  numbers hold for a short list. An inline format works with four other pending changes in its
  region and is refused with five, and with five items of one list at once and not six ("Change up
  to five items at a time."). A block change has a larger budget, and leaves the marks apart from
  it pending too (Marks apart for block changes, above). Of the marks that it tries, with Track
  Changes on, where it adds a mark to try, it works with five other pending changes in its list
  and is refused with six; with it off, where it adds none, it works with six and is refused with
  seven; a change of up to six items at once is checked, and seven are too many ("Change up to six
  items at a time."). A refusal for too many marks says how many stand in the region and where:
  "There are 7 pending changes in this list, too many to check this change against. Accept or
  reject some of them first."; a box click says "This box can't be changed while 7 changes in its
  list are pending…". Whether a change is in the region counts every pending change there, apart
  or not.
- With Track Changes off, the same syntax is typed and deleted, with no mark.

**Quote levels.** A quote put around blocks, or taken off them, changes no block's type (#1882): a
heading stays a heading, a list a list, code code, and only what holds them changes. It is the
editor's Quote (`{kind: 'quote', on}`, `quote-level.ts`), one command, which puts the blocks of the
selection in a quote, or takes one quote off them where one quote holds all of the selection.

- *On.* The blocks are those of the document's top level that the range touches (a caret touches
  the block its line is in), and of a list at either end of the range only the items it touches,
  with the lists under them: the list is parted around the quote. Every line of the blocks gets
  `> ` in front, and a blank line between them `>`. Tabs that indent a line are written as the
  spaces they stand for, since behind `> ` a tab would reach another column; the lines under the
  fence of a fenced block at the top level keep theirs, which are code. A quote among the blocks is
  a quote in the new one.
- *Off.* The quote is the innermost one that holds all of the range, in a list item or in another
  quote too, and the blocks are those of the quote that the range touches (of a list at either end,
  its items), or all of a quote that holds nothing. Their lines lose that quote's `>` and the one
  space after it (a tab after it is the spaces it stood for, less that one), and so do the quote's
  blank lines next to them: the quote is parted around the blocks, and goes where they were all it
  held. A caret on a blank line of the quote parts it there. A line with no `>` (a lazy line) is
  left as it is, but for one of only `=` or `-`, which out of the quote would underline the line
  above as a heading (`> a⏎===`): its first mark is escaped (`\===`), and it stays text. The type
  line of an alert (`> [!NOTE]`) is its quote's syntax and goes with it, where the alert is at the
  top level and its first block is among the blocks.
- *Deeper* (Tab in a quote, and Indent there, #2388). The quote is the innermost one that holds
  all of the range, and the blocks are its own that the range touches (of a list at either end, its
  items). Each of their lines gets one more `>` and a space after what the quote and its containers
  take of it (`> a` is `> > a`, `- > a` is `- > > a`), `>` alone on a blank line of theirs
  (`>` is `> >`); a tab that indents a line is written as the spaces it stands for, but in fenced
  code, and one right after a `>` stood for the quote's optional space first, so it is that space
  and the rest (`>⇥⇥x`, indented code, is `> >` and seven spaces: `x` stays two columns into its
  code). The type line of an alert (`> [!NOTE]`) stays at its level, and the alert's text goes
  deeper under it: a quote in the alert, not a nested alert, which would be text. A lazy line stays as it is: it goes on the paragraph it went on. A blank line of the quote is
  written between the blocks and a line of the quote with text right before or after them, which
  would otherwise go on the deeper quote's paragraph or start in it. Nothing is written where six
  quotes hold the blocks already: the levels the theme draws. Shallower is *Off*, above. Tracked,
  it is a replacement where no change of kind can say it, below: of the blocks alone, its opener on
  a line of the quote of its own above them (§3.3, `> <!--sub k3x9 Two.-->⏎>⏎> > Two.<!--/k3x9-->`).
  Neither it nor *Off*, tracked, ever writes a replacement that holds a pending mark (#2423). Where
  the blocks hold one, the replacement is parted around it: it ends before the mark and opens again
  after it, the mark left where it stands and live, and each part's old and new text are the lines'
  text on its side of the mark, the line breaks inside a paragraph held in the one replacement, with
  no split, since they are no block break and the old text has them (`> <!--sub p5q6 Cotton
  wicks\n> burn -->⏎>⏎> > Cotton wicks⏎> > burn <!--/p5q6--><!--ins m2bd-->slow<!--/m2bd--> today.`,
  Bo's insertion after Ada's change).
  Where no parting reads right (a mark across the lines' starts, a list's line before the blocks,
  and the shapes of #2533: a heading, a quote in a list item, a callout, Quote off inside another
  person's new text, and blocks of more than 40 lines, where reading every order of the parts' marks
  costs too much),
  the write of the unit that leaves another person's marks out is taken (§3.12), and where none is
  either, the person is asked whether to make the change without tracking, the question naming
  whose pending change it can't keep apart.
- *In a table's cell* Quote takes the table: a table is one of the blocks a quote holds, so the
  command is never grayed there.
- *On an empty line* (as Return leaves one) it writes the quote's `> ` there, as typing it does
  (#170); with Track Changes on, `> Text` with its text selected to type over, since a tracked
  insertion can't end in a bare `> `.
- *A blank line* is kept, or written, between the blocks and what stands right before and after
  them in their container, so that no reader takes a line of one for a line of the other: a quote
  right under text is that text's in pandoc, which starts a quote only after a blank line, and a
  line right under a quote is a lazy line of it. An item taken out of a tight list and put back
  leaves the blank lines, and the list loose.
- *With Track Changes off* the lines are written as they are. Where a marker stands in them (a
  comment on the first word, another person's change at a block's start, stacked marks: the opener
  alone on its line, `> <!--cmt c8d2-->⏎>⏎> One<!--/c8d2--> two.`) and every mark there lies whole
  in the lines, they are written as they are too, where each decision of each of those marks reads,
  in the quoted file, as the quote made after that decision, with no warning more: the marks are as
  decidable in the quote as out of it. Another person's pending change of a block's type isn't: its
  `was=` reads the quote's `>` as the block's type, so rejecting it in the quote would take the block
  out (a heading rejected back in the quote is a heading out of it). Otherwise, and where a mark
  reaches out of the lines, the edits are checked as any untracked edit is (§3.10): every order of
  the pending decisions reads as before, or the edit is refused in its words ("…Accept or reject
  those changes first, or turn on Track Changes.").
- *Tracked, a change of kind wherever one can say it.* Where every block the range touches is a
  plain paragraph at the top level (or, taking a quote off, a quote at the top level that holds one
  plain paragraph), each is the mark of a change of type above, `was=p` or `was=quote`, where that
  writes the same text, as Paragraph › Quote wrote it before Quote was a command of its own. The
  text isn't touched, so a comment, a highlight or another person's change on it stays where it is,
  live, and nothing is struck. Each paragraph is then a quote of its own (`> One⏎⏎> Two`), where
  Track Changes off makes one quote of them: a mark of a change of type changes one block, and a
  `>` line between two of them would belong to no mark, so rejecting both would leave an empty
  quote. Where another person's change in a paragraph leaves no place for the mark, it is the
  replacement that Paragraph › Quote wrote, byte for byte (`quote-level.test.ts`).
- *Tracked, a replacement where no change of kind can say it.* A heading, a list or its items,
  code, a table, a quote in a quote or in an item, a quote of several blocks, a quote with a lazy
  line or no space after its `>`, and an alert: a heading's or a list's type is what stays, and a
  mark of a change of type says the block's type changed (`was=h2` in a quote makes the heading a
  paragraph). Each is one widened replacement (§3.12):
  the edit is made on the newest view, as Track Changes off makes it, and the unit is the blocks
  put in the quote, or the quote the blocks leave, with the block right before or after where a
  blank line is written between. The old text is the unit as it was, so rejecting gives its bytes
  back, and other people's pending changes in the unit are in the old text, as in any replacement.
  A list may become a list, a quote and a list, and a quote a quote, a paragraph and a quote: the
  replacement is kept only where micromark reads its file as the newest view, and where rejecting
  it reads as the original view (tested: `quote-level.test.ts`, on every shape above and on random
  documents with other people's changes, every order of decisions). A replacement whose old and
  new text have the same words on the same lines, each line held by the same quotes or by one more,
  or one fewer, with the same blank lines between them but where a quote starts or ends, and the
  same indent past the quote marks (`quoteLevelChange`; no two paragraphs made one, no code made
  text), is shown as the format change it is: no text struck, none underlined as new, and its card
  says "Quote" or "Removed quote". The markers in its old text of comments, highlights and the
  author's own changes are left out of that comparison. With another person's pending change in its
  old text it is shown as any replacement, and so is one that took the author's own pending
  insertion in as their text.
- *Another person's change that ends at the unit's edge* (their quote's mark on the paragraph
  above, an insertion right after the blocks) is decided with the block next to it, so the unit
  takes that block in too, and holds their mark whole in its old text (§3.12, #107).
- *What isn't tracked is asked about.* More blocks than a replacement holds (eight, §3.12), or
  such a change that no wider unit holds, has no unit: the editor asks "This quote
  can't be tracked here. Make the edit without tracking?" (or "Taking these blocks out of their
  quote can't be tracked here. …", §3.13) and makes it as Track Changes off does on Make Edit. A
  caller that can't ask is told: "These blocks can't be put in a quote as a tracked change here.
  Accept or reject the pending changes next to them first, or quote fewer blocks." Nothing is
  grayed for what holds a block.

**Alerts.** A quote whose first line is a type in brackets, `> [!NOTE]`, is a GitHub alert, and
the editor draws it as a box with an icon and a title. The type is syntax, not words, as bold's
stars are: GitHub's five types (`NOTE`, `TIP`, `IMPORTANT`, `WARNING` and `CAUTION`) are written in
capitals, and any other type that a file has, as `[!info]`, in lowercase, and all are read in any
case. A change of the type is one mark on the whole alert, `was=callout-TYPE`, with the old type in
lowercase, and `was=callout-TYPE=WORD` with the old word as written where the serializer would
write it otherwise (`was=callout-note=note` for `[!note]`). The opener stands alone on the line
before the alert, with a blank line after it, and the closer at the end of the alert's last line,
so that every line of the alert is as it was and every renderer reads an alert (§3.3); the word in
the brackets is the new type.

```markdown
<!--fmt q2hw was=callout-note-->

> [!TIP]
> Useful information.<!--/q2hw-->
```

- Rejecting writes the old word back and takes the markers away, and accepting takes the markers
  away. The new type is any word of lowercase letters, digits and hyphens that starts with a
  letter. A title or a fold mark after the type, which GitHub shows as text, is kept as written.
- Only an alert at the left edge changes type: a quote that every line of starts with `>`, whose
  first line is the type, with a blank line before it (or the start of the file, the end of front
  matter, a heading, a thematic break or a closing fence) and after it (or the end of the file). A quote in a list item
  or in another quote, a quote whose first line is anything else, and a quote with a line of text
  that goes on from it are refused, in words that say what they are. The caret may be in any line
  of the alert.
- It works with the pending changes of the author's own in the alert, and with comments and
  highlights. Another person's pending change in it, and one that adds or takes away a line break in
  or around it, is decided first, as for every block change.
- The author's own change of the type is changed in place: turned back to the old type it goes,
  and changed again it stays one mark, with the first old type. In an alert of the author's own
  pending insertion the type is written plainly, with no mark. With Track Changes off the new type
  is written plainly, the word alone, also where the alert ends in a line that takes no marker at
  its end (a fence, a rule, HTML), which refuses the tracked change.
- A change of the type changes no words (the readings that decisions are held to leave the type
  out), so every order of decisions reads alike.

**Quarto callouts.** In a `.qmd` or `.Rmd` file (§9.1), a div whose opening fence has the class
`callout-note`, `-tip`, `-important`, `-warning` or `-caution` is a callout, drawn in the alert's
box, and its type, and its title (`title="…"`), change as a block format change too. Pandoc takes a
fence only when nothing else is on its line (§3.1, rule 9), so the mark stands outside the fences:
the opener alone on the line before the opening fence, with a blank line after it, and the closer
alone on the blank line after the closing fence. The payload is `was=fence=ATTRIBUTES`, the
opening fence's old attribute text as a value (`{.callout-note}`, with a space written `\x20`),
and the fence has the new attributes.

```markdown
<!--fmt q2hw was=fence={.callout-note}-->

::: {.callout-warning title="Mind the gap"}
Report every ward the same way.
:::
<!--/q2hw-->
```

- Rejecting writes the old attribute text back and takes the markers away; accepting takes the
  markers away. The type is one of the five, `title` is set, changed or taken away (a quote or a
  backslash in it is escaped, a line break is a blank), and everything else on the fence, an id,
  another class, `collapse="true"`, stays as it was written. A bare class (`::: callout-note`) gets
  braces where a title is added. One mark holds a change of the type and of the title together,
  and the author's own change is changed in place, as an alert's is.
- The callout stands between blank lines (or at the start of the body, or under a heading, a
  thematic break or a closing fence), so that the opener and the closer are blocks of their own.
  The attribute text is syntax, as an alert's type is: a change of it changes no words.
- A callout that doesn't stand so (text on the line above it or right after it, or no line break
  after its closing fence) is not refused: the change is written as a whole-block substitution,
  the old callout struck above the new one, as for code (§3.12), and rejecting gives the old callout
  back. Where even that can't be written (another person's pending change on the fence line), the
  editor's menu disables the item and says why; no click is refused.
- A title that comes from the first heading of the body is text, not an attribute: setting a title
  writes `title="…"`, which Quarto takes before the heading.

## 3. Where markers go

Markers sit in Markdown that other programs parse, so they may only go where no renderer changes
how it reads the line. The rules below were checked on 72 cases. All render identically on
GitHub, cmark-gfm, markdown-it (VS Code), micromark, commonmark.js and pandoc, with two
exceptions: pandoc's GFM reader doesn't detect one form of task-list item, and one GitHub alert
form renders as an alert only on GitHub ([research](research/renderers.md)).

### 3.1 Inside a line

Inside a line, a marker sits only at a text boundary: between two characters of ordinary text, or
at the outer edge of a whole inline construct. A marker never goes:

1. inside a code span, autolink, bare URL, `www.` or email link, entity, backslash escape,
   footnote reference, emoji shortcode, math, inline HTML tag, task checkbox, list marker or
   heading `#` sequence. An emoji is one character, which no marker parts, though it may be several
   code points (a flag, a keycap, a skin tone, a family and any other ZWJ sequence, a heart with
   its variation selector) and is two UTF-16 units outside the first plane: a position inside one
   is on the whole of it, as inside an entity, so that a change that starts inside one takes all of
   it as a substitution (`<!--sub k3x9 👨‍👩‍👧-->👨<!--/k3x9-->`). A change that starts or ends between
   the two units of one character takes the whole character, and text typed between them goes
   after it (#1601): half a character in the file is something no tool reads back. A change that
   inserts half of one is refused, in words that say so, since no edit could hold it (the editor
   never makes either; a program that counts in code units can). A shortcode is `:name:` of gemoji's kind: lowercase
   letters, digits, `_` and `-` with a letter among them, `+1`, `-1`, `100` and `1234`, and the
   six names of one letter (`:x:`), whichever of them GitHub knows. The construct is read as it is when pending deletions and replacements are rejected, too: a
   comment's or a highlight's marker never stands between the pieces of an entity, a tag or a link's
   syntax that rejecting them would put together (`&a` deleted, `m`, `p`, `;` deleted is `&amp;`). It
   goes to the construct's nearest edge, the left one when both are as near, and the mark covers the
   whole construct or none of it (#467). Nor does it stand inside a code span that rejecting them
   would put together, where it would be code (`` `x `` replaced by `q`, then `y`, then a comment on
   the closing `` ` ``, is the span `` `xy` `` once the replacement is rejected): the mark takes the
   whole span in, starting in front of the old text that opens it, and a point goes in front of it,
   as for a span of the file's own (#1757). A change inside a replacement's new text is decided on
   its own, so the text is read both with every change rejected and with the changes in a
   replacement's new text rejected and that new text kept (a backtick typed, written as a
   replacement of the block, then deleted inside it, makes a span once the deletion alone is
   rejected); the mark takes in whatever span either reading makes;
2. inside a link destination, title or reference label, between `]` and `(`, or inside the text of
   a collapsed or shortcut reference link (`[text]`, `[text][]`). The text of an inline link is
   fine;
3. directly before `www.`. A change whose closer would stand there, as when text is typed in front
   of the address, takes the whole address into the change, as a substitution of it
   (`see <!--sub k3x9 www.example.com-->xwww.example.com<!--/k3x9--> now`); one whose new text starts
   with an address starts in front of the character before it; and one that leaves no address
   after its opener (the first `w` deleted) is written as it is (#1601). These hold where no
   emphasis delimiter (`*`, `_`, `~`) is near the place or in the change, where the address is no
   `<www.…>` in angle brackets, and where the marker isn't at the start of a line's text (after a
   heading's `#`s or a task item's box, where a space typed would be read as text in the file).
   Elsewhere the fine form refuses the place, and the writer widens the edit to its unit (§3.12);
4. directly after an unescaped backslash. Visible text that ends in a backslash is written `\\`.
   The change takes in what follows instead, so that its closer does not stand there:

   - A change whose text would end in a backslash right in front of its closer takes the text after
     it into its change, as a substitution, so that the closer follows that text. In front of
     a character, that character, which the backslash escapes or stands in front of
     (`One<!--sub k3x9  -->\ <!--/k3x9-->two.`).
   - In front of a line break, the line break and the first word of the next line, past its prefix
     (`> One two<!--sub k3x9 \n> three.-->\⏎> three.<!--/k3x9-->`), past a code span or a whole
     construct that the word is in, and past a backslash that the word ends in, with the character
     after it. At the end of a block, the paragraph break and the next block's first word. At the
     end of the document, where nothing follows, the line break that ends it (§3.4).
   - Your own insertion or substitution that a backslash typed at its end, or a deletion of what
     follows one there, would leave so is changed the same way: the insertion becomes a
     substitution of the same id, and the substitution takes in more. Once its new text is text of
     yours and then its old text, with no backslash at the end of yours, as when you type on after
     the backslash or Backspace takes it, it is an insertion of the same id again, in front of the
     old text.
   - Line breaks typed right after a backslash, as Return or Shift-Return type them (with a hard
     break's backslash, and the next line's prefix, a list item's bullet or number among it), are
     written as they are in the text of the change, with no split, in your own substitution or
     insertion and in a new change (§3.4).

   Nothing can follow in front of a line that is only syntax or takes no closer: a thematic break,
   a setext underline, an empty heading, a fence, a table row, a link reference definition, one of
   CommonMark's seven starts of an HTML block (the seventh, a whole tag alone on its line, only
   after a blank line, or as the first line of a quote or an item, where it is the first block of
   that container and no paragraph goes on), a line that starts with a marker, or indented code.
   The backslash (typed, or left by a deletion) is refused with Track Changes on, in words that say
   so; where another person's marker is what follows, the words name their change. A line that
   starts with an inline tag or an autolink is text, and the change takes in its first word. A
   backslash typed at the end of a link reference definition is refused too, whatever follows. A
   deletion is refused where the next thing is another change's marker.

   No edit leaves a marker right after an unescaped backslash, in the file or in any order of
   decisions. Where the old text of a substitution ends in one and a marker of the edit follows
   its closer, or text that ends in one is replaced by more than one substitution, so that
   deciding the changes in another order gives the backslash back in front of a marker, the edit is
   refused, in words that say so or name the change whose marker it is;
5. where it would change how an emphasis delimiter flanks: on the inner side of `**`, `*` or `~~`
   only when the run's outer neighbor is a space, punctuation or a line edge, and never next to a
   `_` whose other neighbor is a letter or digit. One write puts a delimiter next to a marker on purpose: a delimiter
   typed where another person's change would otherwise be held in a replacement's old text, written
   as a letter would be and only where nothing in the blocks around it can pair with it (§3.12,
   #2087). A renderer reads a marker next to a run as
   punctuation, which can make a run that a letter is on both sides of close where it could also
   open. That is no change when the closer is one of the change's own: a run that closes an
   emphasis that the change's text opens, which the rule of three reads the same with the markers
   as without them, stays where it is typed, so that text ending in `**` before a letter is an
   insertion (`Start <!--ins k3x9-->Hello **there**<!--/k3x9-->middle`, #81). The line around the
   change is read with its markers and without them, and the change is written as it is only where
   the same delimiters pair, and every run that no pair uses up opens and closes as it did; else the
   change takes the character on one side, or on both. A deletion is read the same way, with
   nothing written in its place: deleting the first or last word inside `**`, `*` or `~~` leaves a
   space next to the delimiter in the newest view, where it doesn't flank, but a marker there would
   make it flank, so the deletion takes that space too (`**a b<!--del k3x9  c-->**`, #814).
   Where no space is there to take (the spaces of `a*b_*  c` deleted, which leaves the marker
   between the `*` and the letter, where the run then closes), the deletion takes the character on
   one side, or on both, written again, as typed text does (#1306).
   Text typed or deleted in your own pending insertion or substitution is read the same way, at the
   markers the change has: `_f_` typed key by key after a letter would leave the opener between the
   letter and the first `_`, which then opens an emphasis that the newest view doesn't have. The
   change takes the character on one side, or on both, as a new change there does: the insertion
   becomes a substitution of the same id, and a substitution takes more
   (`x c<!--sub k3x9 aé-->a_f_é<!--/k3x9-->z`, #1306). This is done for a change of one piece on one
   line, outside a table, with no marker in its text and none against the marker that moves, whose
   opener may have a line of its own above the block (§3.3; only its closer moves then). Any other,
   and one with no character to take, is replaced with the unit that holds it (§3.12). A change of
   yours whose markers read otherwise before the edit is written so too, by the next key in it.
   A key at a delimiter that leaves two changes or more in its paragraph, all of them yours, is
   written as typed only where the paragraph reads as its newest view after every order of
   deciding them: deciding one can bring a letter, or the other's marker, against a run that the
   other's text ends in (a letter deleted, `._.___` typed in its place, the deletion rejected:
   the `y` comes back after the run, which the insertion's closer made punctuation to). Else the
   unit that holds the key is replaced, which takes the neighbor change into the one change
   (`<!--sub k3x9 x caéz y-->⏎⏎x caéz ._.___⏎<!--/k3x9-->`, #1926). Where another person's change
   is in the paragraph, the key is written as typed (their changes stay theirs, never taken into
   yours), and so where the paragraph holds more than four changes, or more orders than are read:
   those are a limit of the reading, not a finding. A file that read otherwise in some order
   before the key stays as it was; and where the replacement reads otherwise in the same
   way (its unit holds the key and not the change it reads against), the key is written as typed
   (known, #2036).
   Where another mark stands against the change, with nothing between, its markers and its text
   come and go with its decisions: the change is written as it is typed only where the paragraph
   reads alike in the file and after every order of accepting and rejecting the marks that touch
   it, one after another. Else it takes the character on one side, or on both, if that reads alike
   in every order, but never a character of the text of another person's insertion or
   substitution: that is not the author's to write again (a deletion holds no text, and the change
   may stand behind its marker). Where no way reads alike, the change is refused, in words that name
   the other person's change and ask for it to be decided first. A format change (`fmt`) counts as
   a mark that stands against the change: an insertion right before another person's tracked italic
   that starts with punctuation (`*<sup>`) would read otherwise when it is accepted (`é*<sup>`
   can't open emphasis) than when it is rejected, so it is refused in those words (#484);
6. between a hard break's trailing spaces or backslash and the line end. It goes before them. The
   spaces are those of the newest view, whoever types them: two spaces typed at the end of a line
   that another line follows (or one typed after a space, or next to the spaces of another
   change) are a hard break, so the insertion's closer is not written after them. The change goes
   on past the line break, to the end of the first word of the next line, like any change that
   would end behind the spaces; and a space typed in the author's own insertion that makes two at
   a line's end does the same, instead of extending the insertion in place;
7. on a line that is only syntax (thematic break, setext underline, table delimiter row, fence,
   front-matter delimiter), or after an ATX heading's closing `#`s. A line of `=` or `-` is a setext
   underline only in the container of the line of text above it: under a list item's line and to
   the left of its text, or with fewer quote markers, it would be a lazy line, which no underline
   can be, and `- ` there is the bullet of the next item. For the opener of typed text, a bullet
   that a split's marker stands on after a space (`- <!--split k3x9-->`) is not such a line: the
   file reads it as an item whose first line is the marker, the newest view reads it as the
   underline, and an opener beside the split's marker changes neither reading (§3.4, *Typing under
   a bullet that the view reads as an underline*). A comment or a highlight, which has no text to
   write there, is refused there as on any such line, and so is a marker that follows the dash
   with no space (`-<!--split k3x9-->` is text of the paragraph, not an item);
8. inside an image, in its alt text or source. A changed image is a substitution of the whole
   image. In pandoc files, a figure caption may hold inline marks;
9. inside pandoc's `^x^`, which a `.qmd` or `.Rmd` file may have and keeps as written (§9.1; a
   change there is a replacement of the pair; so is pandoc's `~x~`, in a pandoc file, where one
   tilde is a subscript; in a `.md` file one tilde is GFM's strikethrough, which takes marks); after or inside `{…}`
   attributes; on `:::` lines (a fence line; a change there is a replacement of the div's
   paragraph, and a typed div is one insertion with no marker on a fence line, §9.4); before or
   inside `[!TYPE]`; on a link reference definition line; right after `[^n]: `; between a letter,
   a digit or punctuation and an emoji shortcode; or inside `{{< >}}`, a cross-reference or a citation in the text (`@fig-x`, `@sec-x`, `@smith2020`), a
   citation bracket (`[@a; @b]`, `[-@a]`), the brackets and attributes of a span (`[x]{.mark}`: a marker never stands between them) or `(\#fig:x)`. Four of these are pandoc's alone and
   are held in a file of the pandoc dialect only (§9.1): `^x^`, `~x~`, the `:::` line, and the
   cross-reference and citation. In a `.md` file they are text, and a marker may stand in them. Text typed in front of a word that makes a key with it (`@fig-x` before `42`) takes the rest of the key into the tracked change, so that no marker stands in the key; with Track Changes off, where that can't be done, the person is asked whether to accept the other person's change first (§3.4, an alert comes before a refusal) and the text is typed after it, and where nothing can ask (an agent, the command line) the edit says so, in words that name the ways round (#1074, #1204). A decision that would bring a letter or a digit in front of the marker that starts such a key (a deletion rejected, a replacement's old text given back) is made with that insertion, so that in no order of decisions does a marker stand before a key with a word against it (#1088). GitHub shows a
   shortcode as its emoji only at the start of a text or after white space, and as written after
   anything else: a letter or a digit (`a:tent:`), punctuation (`(:tent:`, `.:tent:`) or another
   shortcode. Redlines draws the same (#388), and a marker never changes which: between that
   character and the shortcode it would leave the shortcode at the start of a text, where it shows
   as the emoji in the file and as written in the newest view. A change whose end would stand there,
   as when text is typed or a word is replaced in front of a shortcode, takes the shortcode into the
   change, as a substitution of it (`Camp <!--sub k3x9 :tent:-->x:tent:<!--/k3x9--> here`), which
   reads alike in every order of decisions. A change whose start would stand there, such as
   deleting the character in front, starts in front of the word that character ends (back to white
   space, a line's prefix, a bracket or another marker), and its end then takes the shortcode in:
   `Say <!--sub k3x9 abc:tent:-->ab:tent:<!--/k3x9--> here` (#1601), where no emphasis delimiter is
   near (as for `www.`, rule 3). Where no such word is there (a marker or a bracket right in front),
   or a delimiter is near, the fine form refuses the place, and the writer widens the edit to its
   unit (§3.12); where a format's edge would stand there (formatting the shortcode alone), the
   format is refused, in words that say so. The
   letter after a shortcode, where GitHub shows the emoji too, is no place of this rule. A pair of
   emphasis around a shortcode (`*:tent:*`) is a construct (above), and the markers stand outside it. The rule is held where a marker is placed: text that an author types or
   edits inside their own pending insertion keeps the markers it has.

A change that would put a marker in one of these places is widened instead, so that the newest and
the original text stay as they are: over the whole construct, as a substitution of it (§3.5), or by
one character where a marker would change how emphasis flanks. A marker also never cuts a run of
`*`, `_` or `~` in two. The editor refuses a change that has no place at all, such as a change
inside the prefix of the first line of the file (`- `, `> `, `##`; every other prefix is changed
together with the break in front of it, §3.4), except the deletion of all of a list marker or a
quote marker there, with its text staying (§3.4), or after a heading's closing `#`s, with the error
code `no-legal-placement`.

### 3.2 Line starts

No line of a paragraph, heading, list item, block quote, footnote, table row or HTML-block
paragraph begins with a marker after its container prefix (indentation, `>`, list bullet,
checkbox) and up to three spaces. A checkbox ends the prefix: what follows it is the task's text,
a bullet or a number as much as a word, so a marker after `- [ ] - ` stands in the line and takes no
carrier (`- [ ] - <!--ins k3x9-->New <!--/k3x9-->Text`, #1980). A file written before in the other
shape, `- [ ] - <!--ins k3x9-->⏎  New <!--/k3x9-->Text here.`, is read by this rule with no edit:
the line break is the insertion's own text, so its newest view is `- [ ] - ⏎  New Text here.`,
which the file reads as, accepting writes that break, and rejecting gives `- [ ] - Text here.` as
before (#2116). This includes continuation and lazy lines. In CommonMark, a line
that starts with `<!--` starts an HTML block: the rest of the line renders as raw text, and in the
middle of a paragraph it splits the paragraph.

- The serializer never breaks a line in front of a marker. It keeps the marker at the end of the
  previous line.
- A change that starts at the beginning of a wrapped line does the same: its marker goes at the end
  of the previous line, and the line break goes into the change. Typing `X ` at the start of the
  second line of `one two⏎three` is `one two<!--sub ID \n-->⏎X <!--/ID-->three`, a substitution of
  the break by itself and the new text, so that both views keep the break.
- Not under the link reference definitions a paragraph starts with: no marker stands on a
  definition's line (rule 9 above), and a marker after its address would leave it no definition,
  every link and picture that uses it with no address. The line under them, in their container,
  is where CommonMark starts the paragraph's own text, and what is typed at its start opens as at a
  block's start (§3.3), the opener alone on its line: `x` typed under `[pic]: picture.png` is
  `[pic]: picture.png⏎<!--ins ID-->⏎⏎x<!--/ID-->` (#1849). A footnote's definition takes the line
  under it as its own text, and a lazy line is outside the definition's container: those go on as
  wrapped lines.
- A deletion of all the text of a wrapped line, a middle or the last line of a paragraph or an
  item, takes the line break in front of the line with it, and no new text brings the break back:
  `one⏎two⏎three` without `two` is `one<!--del ID \ntwo-->⏎three` (#427). The marker stands at the
  end of the line above, and the break after the deleted line stays, as the break between the lines
  that are left, so the block neither parts in two (the empty line that a deletion of the text
  alone leaves is a paragraph break) nor loses a line it still has. The break takes what belongs
  to it: the prefix of the deleted line (`> `, the indentation of an item's lines), and the spaces
  or the backslash that end the line above, which are in the payload (`one\⏎two⏎three` without
  `two` is `one<!--del ID \\\ntwo-->⏎three`: the backslash, then the break, then the line). All the
  spaces go, one as well as two or more: the spaces that end the deleted line itself stay, and a
  single space of the line above would meet them and make a hard break of two. What ends the
  deleted line stays and ends the line above in its place: the paragraph keeps the hard break it
  had before the line below (`one⏎two␠␠⏎three` without `two` is `one␠␠⏎three`, the spaces after the
  marker). Several lines in a row go the same way, with the breaks between them. The newest view
  has the lines that are left, the original has all of them, and other readers read the file as the
  newest view, in every order of decisions. The first line of a block goes the other way, with the
  break after it (§3.4), for no break stands in front of it.
  Only a line of a paragraph of text goes this way. A line of a link reference definition or of a
  footnote's, of a table (also a row with no pipe at its edges, which goes on a table), of code, of
  an HTML block or comment, a fence's line, and the line under a setext heading's underline are
  deleted as they were: the reading of their lines is not the paragraph's, and a marker at the end
  of the line above could stand on a definition's line or in a comment. A tracked deletion also
  leaves the line as it was where the line above ends in an emphasis delimiter (`*`, `_`, `~`: `a
  *⏎middle⏎x* b`), because the marker after the delimiter would open emphasis that the views do not
  read, and where it is the first line under the one that names the type of an alert (`> [!NOTE]`),
  which takes nothing after it; with Track Changes off the line goes in both. A deletion that
  starts at the beginning of a wrapped line and goes on past the end of its paragraph, into the
  blocks after it, and ends where a block does (before a blank line, or at the end of the body),
  starts at the end of the line above too, with Track Changes on, as the refusal of it told the
  person to do (#1601): `one⏎two⏎⏎Next.⏎⏎Third.` without `two⏎⏎Next.` is
  `one<!--del ID \ntwo\n\nNext.-->⏎⏎Third.`, whose views read the blocks after it a blank line
  under `one`, as the text alone deleted leaves them. One that ends inside a block is refused as a
  change whose marker would start a line is (`no-legal-placement`): from the end of the line above,
  it would join the rest of that block to the line.
- A table row that holds a marker is written with a leading `|` (an alignment change's mark
  excepted: it ends a cell and never starts a line).
- A closer alone on a line, with no text after it, starts no line of a paragraph: the line is an
  HTML block that ends on that line. It stands after a closing fence (§3.3), under a grid table's
  last rule (§9.7), and after the line break that a change brings at the end of the document
  (§3.1, 4), which the ledger follows.
- The new text of a substitution that is a whole tag alone on its line, at the start of the file or after a blank line (CommonMark's
  seventh kind of HTML block: an image given a size is written as `<img …>`), has its closer on the
  next line, because a closer after the tag on its line would make the line a paragraph, which the
  newest view doesn't read (#628). That line break is the closer's syntax: the views, accepting and rejecting take
  it away with the closer, and no view has it as text: a document gains no line break from where this marker stands.

A tracked insertion never stands between a list marker and the space after it. A marker with no
space after it (`-` or `2.` alone on its line) is an empty item to Markdown, but `-<!--ins x--> a<!--/x-->`
is a paragraph with a marker's character in it, in a renderer that doesn't know the markers, though the
newest view is an item. Every edit that writes text after a bare marker with a space first (typing,
autocorrect, a paste of plain text, the paste of list items (#510), an agent's insertion through the
library, the `redlines` command or the MCP tools) therefore writes the space first, as untracked
text, and the insertion opens after it, on the line before the text as §3.3 has it for a mark that
starts a block: `- <!--ins x-->⏎  a<!--/x-->`. Accepting gives `- a`; rejecting gives `- `, an empty
item, as the bare marker was. A tab typed there is the marker's separator and is written as typed,
untracked (`-\t<!--ins x-->⏎    a<!--/x-->`), with the lines after the opener indented to the content
column that the tab makes (a tab goes on to the next multiple of four columns, CommonMark), not to a
space's. The bare marker may stand after quote markers and list markers in any order (`- > -`,
`> - -`, `1. > 2.`). A lone space is the space alone, with no mark at all: it reads as the same empty item
in every order of decisions, and there is no change to decide. Text typed with no space first
(`-a`) is text of a paragraph in both views, and is written as it is, `-<!--ins x-->a<!--/x-->`.
The rule applies where the marker is the only thing on its line, but for markers of changes after
it: a marker with text after it (`-x`) is no empty item, and takes the insertion as it was. Tested:
`bare-marker.test.ts` of
`packages/format`, of `packages/editor/src/blocks` and of `packages/agent-tools`, with random lists
that have bare markers (`bareMarkerDocument`, `random-docs.ts`) in the format's and the editor's
walks.

No mark stands right behind a bare marker in any other edit either: a bare marker followed by a
comment is a paragraph with a marker's character in it, whatever the newest view has. The
editor's keys read a bare marker as an empty item, as CommonMark does, and write so. Backspace in
an empty item right under a bare marker (`- a⏎  - b⏎  -⏎-‸`) takes the break and the bare marker
with the item, as it does when the marker above has a space after it (`b<!--del k3x9 ⏎  -⏎-
-->`, tracked, one mark, the item above gone with the break); the deletion never starts behind
the bare marker (`  -<!--del k3x9 ⏎--->`). Return in a bare marker that starts a list of its own
under the text of an item of another kind of list (`1. text⏎-‸`, or a number under a bullet, or
the other delimiter), which the editor's parse takes for a line of that text because it lets no
empty marker interrupt a paragraph, is Return in an empty item: the list ends, as Word ends it,
and the split is not written behind the marker (`-<!--split k3x9-->⏎2. ` read as text of the
item). Where the write for that Return is not known yet (the empty item has a line after it with
Track Changes on, or goes up a level, in the indentation of a marker), it is refused, as it is
for an item with a space, with the words of that refusal. Tested: `bare-keys.test.ts` of
`packages/editor/src/blocks`, and the keys among those of the editor's bare-marker walks.

**A number and a period at the start of an item's text.** `- 1.` is, to CommonMark (micromark
4.0.2: `<ul><li><ol><li></li></ol></li></ul>`), a bullet item that holds an empty numbered list, and
so is `- 1)`, and `1. 2.` a numbered item that holds one (`- [ ] 1.` is text: a box is no list). The editor decides by the keystroke which one the person
means. The digits of an item's first line of text (one to nine) followed by a period or a
parenthesis typed with nothing after the caret are text: the editor writes the delimiter escaped,
`- 1\.` or `- 1\)`, which every reader shows as `1.` (the backslash also reads the same in every
order of decisions: with Track Changes on it is one more letter of the author's insertion). A
period typed before more text (`- 1.5`, written `- 1\.5` if it was typed in that order) is text
the same way. The digits and the delimiter followed by a space, typed in that order, are the
numbered sublist of an item (#512): the space takes the backslash away (with Track Changes on it is
a letter of the author's own insertion, which the deletion only takes back) and the item holds the
numbered list, `- 1. ` (micromark 4.0.2 reads `<ul><li><ol><li></li></ol></li></ul>`; the digits are kept, so
`- 3. ` is a list that starts at 3). The reverse needs no rule: `- ` typed at the start of a
numbered item's text is a bullet list in the item, `1. - `, as it reads. Tab on an item that is the
first of its list is still refused; a numbered item after a bullet list is the first of its own
list, so a numbered sublist under a bullet is made by typing `1. ` in the bullet item, or by Tab
(a nested bullet) and then the convert command (#506). The space after a backslash that the person typed by hand, `1\.`, takes the backslash away the same way. A file that holds `- 1.` as it is, the empty
numbered list, is read as that, and the keys
treat it as an empty item (Return in it goes up a level, as in any empty item). Only the delimiter
typed at the end of the item's first line is escaped: the digits typed in front of an existing
period, Backspace that leaves `1.`, a paste, and a line that goes on under the digits are written
as they are, and read as the empty numbered list. Tested:
`typed-number.test.ts` of `packages/editor/src/blocks`.

**Spaces at the start of an item's text.** CommonMark reads one to four spaces after a list item's
marker as the marker's own, and five or more as one space and an item whose text is indented code
(micromark 4.0.2 reads `-     a` as `<ul><li><pre><code>a`). A space at the start of an item's text
therefore shows in no view, and each one moves the column the item's text starts at: at the fifth
the text turns into code (#1565: Return after `-    two`, then a space and a word, wrote
`-     word`), and before that the item's own blocks under it, indented to the old column, can fall
short of the new one or, when the item was split from one with fewer spaces, reach four past it
and be code (`-   b⏎⏎    -  child`, with a space typed before `b`). Every edit of the text, with
Track Changes on and off (typing, a paste, autocorrect, an agent's insertion through the library,
the `redlines` command or the MCP tools), therefore leaves out the spaces it starts with where the
marker has white space after it already (on either side of the edit, a space or a tab), and keeps
one after a bare marker, which needs it; an edit that is nothing but such spaces writes nothing.
A deletion there, from the start of the text (the first word selected and deleted, or replaced by
spaces), takes the spaces right after it too, which would otherwise start the text (#1639):
`-    two words` without `two` is `-    words`. It takes them only for a deletion that holds text
(a selection of only the marker's own spaces takes no more than it holds), and a deletion that
ends on a later line from the first line of the text leaves that line's indentation only where the
line starts an indented code block of the item (a blank line before it, the deletion ending at the
line's start, and four columns or more past the text's own column, a tab counting to the next tab
stop): `- one⏎⏎      code` without `one⏎⏎` is still code. A lazy line, or one in a quote, loses
its spaces like any other (`- one⏎        lazy` without `one⏎` is `- lazy`).
The rule holds where nothing but the line's containers, the item's marker, white space and the
markers of changes stand before the edit on its line, and the edit may reach on into later lines
(a selection replaced by a space and a word). Where a mark starts the item's text (§3.3: its
opener alone after the marker or a task's box, the text on the next line), an edit with Track
Changes on or off that is nothing but spaces writes nothing in front of the opener or at the start
of the text under it, after a task's box too: there the spaces would stand on the marker's line,
apart from the text, or move the text's column (#1948). Front matter, code, an HTML block and a comment take
every space as typed, and so does Plain (with Track Changes on, a space typed on a line of an
HTML block that holds only a list marker, `<div>⏎-    ‸⏎</div>`, is refused for now, as any change
on a line that is only Markdown syntax: "A line that is only Markdown syntax takes no change."); a file that already holds five spaces is read as it is.
Tested: `item-spaces.test.ts` of `packages/format` and of `packages/editor/src/blocks`, and
`item-spaces.spec.ts` of the journeys.

**White space at the start of a heading's text.** Markdown shows none of the white space between
the `#`s of an ATX heading and its text: `##  42` reads as `## 42` does. The marker of a tracked
change stands after the `#`s and their space, and is the first thing of the heading's text to a
reader of the file, so that a space after it is text: `## <!--del k3x9 gamma--> 42` reads as ` 42`
where its newest view, `##  42`, reads as `42` (micromark 4.0.2). So a tracked edit at the start of
a heading's text leaves out the white space it starts with, as one at the start of an item's text
does, and one that is nothing else writes nothing; a deletion there (the first word selected and
deleted, or replaced by white space) takes the white space right after it too:
`## <!--del k3x9 gamma -->42`, whose newest view is `## 42` (#1608). An agent's edit, compared word
by word, is written the same way: `## gamma 42` to `##  42` is that deletion, not a substitution of
`gamma ` by a space. The rule holds where nothing but the line's containers, the `#`s, white space
and the markers of changes that show no text stand before the edit on its line, for an edit within
the line. After `#`s that have no space yet, the space that makes them a heading is typed as it
is; past the heading's first text every space is text; and front matter, code, an HTML block and a
comment take every space as typed. With Track Changes off no marker is written, the space shows
nowhere, and it stays as typed.

**White space at the start of a paragraph's text beside another person's mark.** Markdown reads no
spaces, fewer than four, at the start of a block's first line after a quote's markers or a task's
box, or at the start of a paragraph outside any list, in front of text that starts no other block.
With Track Changes on such spaces are written as typed, as the author's replacement of the block
where no fine form holds them, except where that write would take any pending mark of another person
(an insertion, a deletion, a substitution, a line break, a comment or a highlight) into the
replacement, or where the edit is refused and such a mark stands in the block: there they are
written as nothing, typed or pasted, as at the start of an item's or a heading's text (#2302); a
word with them is written as before. A block with no such mark keeps the write as typed, so spaces
typed one at a time still reach indented code. A tab, four columns, spaces in front of a list's, a
quote's or a heading's marker, and a paragraph under a list, where the spaces could take it into an
item, are written as before. With Track Changes off every space stays as typed.

A word typed against such a deletion, after it or in front of it, gets the space back at its end:
`## <!--del k3x9 gamma --><!--ins m2bd-->del <!--/m2bd-->42` reads `## del 42`, as the same keys
do with Track Changes off, and the caret comes before the space, so that the word goes on. It is
so for text with no white space at its start or end, typed where only the line's containers, the
`#`s, their white space and the markers of changes that show no text stand before it, right in
front of the heading's text, where the last deletion among those markers ends in white space.

A heading's closing run of `#`s closes it only after white space, and a marker right in front of
it makes it text: `## <!--del k3x9 gamma -->##` reads as a heading whose text is `##`, where its
newest view, `## ##`, is an empty heading. So a deletion (or what is only white space in its place)
that ends right in front of a closing run, and whose text ends in white space, leaves that white
space where it is: the first word taken with its space as above, and the last word deleted with
the space after it, are written `## <!--del k3x9 gamma--> ##` and `## gamma <!--del k3x9 42--> ##`.
Tested: `heading-spaces.test.ts` of `packages/format` (every level, in a quote and an item, with
and without a closing run, one word and several, the first, the last and the only one deleted, by
a person's edit and an agent's) and of `packages/editor`.

A word typed right after that deletion, in front of the closing run, has no fine form: nothing goes
after a heading's text, and its start is the line's syntax. It is the replacement of the heading
(§3.12). In a quote, or in an item, the heading's closer would stand on a line of its own after the
run, inside the container, where no marker may: the unit is the quote or the list that holds it,
with its `>` or its marker, even where that quote or list is the heading's line alone
(`> ## alpha <!--del k3x9 gamma--> ##` and `x` typed: `<!--sub m2bd > ## alpha gamma ##-->⏎⏎> ##
alpha x ##⏎<!--/m2bd-->`). Where a unit's closer would need a line of its own inside its
container after a heading's closing run, a unit of the same lines with another prefix is the next
one tried (#2010); for every other reason a closer needs that line, the ladder goes on as before.
Tested: the same files, every level, in a quote, two quotes, a quote in an item and an item in a
quote, with and without a closing run, after the only word and after more, by Ada's deletion and
Bo's.

Two shapes still read with the space while the change is pending (`docs/hardening.md`): the
author's own replacement of the first word whose new text they then delete,
`## <!--sub k3x9 gamma--><!--/k3x9--> 42`, and files written before this rule.

A numbered line other than `1.` right under the text of a list item (`1. a⏎   2. b`, or `2)`) is a
line of that text, as CommonMark reads it: only a list that starts at 1 interrupts a paragraph, and
micromark 4.0.2 reads `<li>a⏎2. b</li>`. The editor's parse reads a sublist there, because it lets
any numbered item interrupt a paragraph inside a numbered list. The editor's keys read the line as
micromark does: the lines of such items, the ones that follow on the lines right after, up to the
first that starts at 1 or that has a blank line before it, are lines of the paragraph above them,
so Return at the end of `2. b` makes the next item of the list of `1. a` (`1. a⏎   2. b<!--split
k3x9-->⏎2. `), not the item after a sublist's `2.` (which writes a `3.` line that micromark reads as
text), and Tab, Shift-Tab and Backspace act on the item that holds the text. Where micromark reads
a list, the keys are as they were: after a blank line, a list that starts at `1.`, a list that
continues one above it. An empty numbered item, which the file doesn't hold (it is the open item of
the editor's keys), and a numbered line that has a list or other blocks of its own under it, are
not read so yet: the keys treat them by the parse, as before, and no write for them is known
(not widened yet, #497). Tested: `sublist-two.test.ts` of
`packages/editor/src/blocks`, and the editor's walks over lists side by side.

A break typed at the start of a line that goes on a paragraph, right after a line break that a
marker ends the line before (`* a<!--sub k3x9 ⏎  b-->⏎b<!--/k3x9-->`, the caret in front of the
second `b`: Backspace outdented a lazy line of a loose item, and Return follows), would write its
split alone on its line, an HTML block that ends the paragraph and the list it is in, which the
file reads as two lists and the newest view as one (#598). No write that stays at the end of the
line before it is known for the break that the substitution holds, so the break is refused, in the
words of the other break that would leave a marker at the start of a line: "A line break here
would leave a change marker at the start of the new line." Lane R widens it (#497).

### 3.3 Marks that start or end a block

A mark that starts at the beginning of a block puts its opener on the line before the block, with
nothing after it. The opener then means that the mark starts at the block's first character. The
line holds the container prefix and markers, and nothing else: nothing at top level, `> ` in a
block quote, the content indentation in a list item, and never an indented code block's four
spaces. The markers in front of the opener are the closers of marks that end where the block
starts (below).

```markdown
<!--del t6wv Note: -->

The importer ships in April.

- one
- <!--ins k3x9-->
  two<!--/k3x9-->
```

- The line break after the opener, the blank line if there is one, and the container prefix of the
  block's lines (`> `, the content indentation of a list item) belong to the opener, not to the
  text. But the opener of an insertion at top level whose line is right under the last line of a
  table, an image alone, a tag alone that is no block tag or a rule (lines of markers alone between
  them passed over, and the blank line above a deleted row's or column's) has its own line break
  only: the blank line after it is the insertion's text, which opens a paragraph under that block
  (§3.4, #1847). The test is of that line alone, so a setext heading's `---` underline and a
  paragraph's line that starts and ends with a pipe (`|c|`) pass it too, and an opener under them
  is written the same way. They are hidden in every view, and they go with the opener when its mark is accepted,
  rejected or replaced by its payload. The block is the opener's only where its line has the whole
  container prefix, counted in columns as CommonMark counts them (a tab to the next stop of four),
  past a blank line or not: no lazy line goes on a paragraph past a blank line, and the opener's
  own line, a marker alone, is an HTML block, which takes no lazy line either. A block outside the
  container (a heading at the margin after a list, the next item of the list) is no block of the
  opener's, and the opener has no carrier. So another person's deletion of the whole text of an
  item that follows another item (`  - <!--del k3x9 Gamma-->` under `  - Beta`) leaves an empty
  item that ends there, in the file and in its newest view: the heading after the list stays a
  heading, with or without a blank line before it (#1445), and `- One⏎- <!--del k3x9 Two-->⏎- Three`
  reads as three items, the second empty (#1508). Not for the first item of a list right under a
  line of text (its parent's, or a paragraph's) with no blank line after it: Markdown has no empty
  item there (an empty bullet is the setext underline of the text above, #1509), so the line after
  the marker is the opener's carrier as it was, and a decision that would leave that item empty is
  refused (a marker would be left alone on its line before a carrier). That holds for a carrier
  that is read, not for one an edit leaves behind: when the item's marker is typed over (`- `
  made `1. ` or `10. `), or a marker is typed in front of the opener (`- - `), with Track Changes
  off, the column of the item's text moves, and the carrier is written again for the new one,
  wherever the item stands in its list (`- one⏎1. <!--ins k3x9-->⏎   two…`, #1948). Left at the
  old column, the text would be outside the item: an empty item and a paragraph. Text typed in
  front
  of the opener of another person's
  change of the block's type, quote or indent goes behind it, at the start of the block's text
  (§2.6). Marks that start one block stand one after the other, each
  alone on its line. The closers of marks that end where the block starts may stand in front of
  the opener on its line (`<!--/k3x9--><!--del w2rf …-->`), which keeps a closer from starting a
  line of its own. A closer never stands at the start of a line that has text after it. (A closer alone on
  a line, with nothing after it, is allowed: after a closing fence, under a grid table's last rule
  (§9.7), and after the line break that a change brings at the end of the document, §3.1.) An edit
  is widened until none would (§3.2), or refused. A decision that takes away the opener in front
  of a closer (accepting or rejecting the mark, or deleting a thread) leaves no more of them than
  the file had either: the closer of a comment or a highlight goes back to the end of the line
  before, by moving the line break, the blank lines and the prefix to its other side (the mark ends
  by white space earlier, and no view changes); between two blocks, in both views, another closer
  gets a line of its own; where neither is possible, the decision is refused with the error code
  `no-legal-placement`, until the other changes at that place are decided. Nor does a decision
  make a line break the carrier of an opener: when accepting a split leaves the opener of a
  comment or a highlight last on its line, in front of the break of the split, the opener goes
  behind the break (no view changes); for any other mark the decision is refused. Nor does it let
  the carrier of a change's opener reach further than it did, over the blank lines after a marker
  that it takes away, such as the closer of a block change whose text is all deleted: the opener
  would then start the next block, and rejecting its change would join its text to that block.
  Such a decision is refused until the change is decided. An edit does not write the form that
  leaves an opener with a carrier on a line that starts with white space of another change (a space
  typed at the start of the line after a paragraph break inside another person's insertion): the
  carrier would stay or go with the order of decisions. Such an edit is written as a replacement of
  the block (§3.12) (#108).
- At top level, a blank line follows the opener. In a tight list none does, because a blank line
  would make the list loose. A replacement of one line whose old text holds its container's marks,
  where the next line is no blank one, has one line break after the opener
  (`<!--sub k3x9 - # Harbor-->`⏎`# Harbor<!--/k3x9-->`⏎`  Ledger`, §3.12), as the writer has
  always written a line's replacement there; it reads alike.
- For a list item's first block, the opener follows the bullet, and the content starts on the next
  line at the item's content column. A file may hold the older form, the opener with the item's text
  after it on the bullet's line (`- <!--ins k3x9-->bob`). It can read otherwise than its newest view
  in a tight list as in a loose one, since a line that starts with a marker is an HTML block: in a
  tight list the text is raw (`- <!--ins k3x9-->**bob**` keeps its asterisks, and plain text a line
  break, `<li>bob\n</li>`), and in a loose one it is no paragraph (`<li>bob</li>` where the newest
  view has `<li><p>bob</p></li>`). An edit in a list that holds such an opener (its range touches
  the list's lines, or it makes the list loose or tight; Return at the end of such an item's text
  is one, #2504), where the list reads otherwise, its line
  breaks read as §12 reads them, gives each of these openers its line, in this form, with Track
  Changes on or off, where micromark then reads the list as its newest view. Only the list is read,
  and an opener with white space after it, or on a lazy line under a paragraph, stays. The opener
  keeps its id, author and payload, and its change is decided alone as before (#1974). An edit
  anywhere else leaves such an opener as it stands, and a list that no edit touches keeps reading
  otherwise. After such a repair, rejecting the edit gives back the reading of the file's newest
  view, not its bytes: the opener stays on its line. The older form is not one Redlines writes, and
  it is the form that read otherwise; the two forms have the same views and decisions, and giving
  the bytes back would give back a file that reads otherwise.
- An opener can be all of an item's text on the bullet's line, with no text after it: another
  person's deletion of the whole text (`- <!--del k3x9 pw-->`), or their empty insertion, which the
  parse reads as an HTML block too. Text typed after it with Track Changes on leaves the opener alone
  on the bullet's line, byte for byte, and the new text's opener and text go under it at the content
  column, the form above: `- <!--del k3x9 pw-->⏎  <!--ins m7w2-->⏎  x<!--/m7w2-->`. With Track
  Changes off the plain text goes there, under the opener, and their mark is untouched
  (`- <!--del k3x9 pw-->⏎  x`); after their empty insertion the edit is not yet made so (#2570).
  The opener keeps its id, author and payload, and its change is decided alone as before. Rejecting
  the new text gives back the file's bytes, which read as they did (#2546). A markers-only item that
  is the first of a list right under its parent item's text reads otherwise already, and is not
  repaired by this edit (#2569).
- The same older form starts a paragraph at the top level or in a quote:
  `<!--ins k3x9-->My paragraph.<!--/k3x9-->` is an HTML block, which shows its text raw. An inline
  format with Track Changes on that writes its syntax as typed text into the author's own insertion
  right after such an opener (Bold on all of a paragraph they typed) gives the opener, and the
  openers before it on the line, the line of the form above first: `<!--ins k3x9-->⏎⏎**My
  paragraph.**<!--/k3x9-->`, so that the format shows in the file and in every decision, not as the
  characters typed (#2112). The opener keeps its id, author and payload. An opener on a wrapped
  line of a paragraph keeps its place, which a line of its own would part, and a list item's is put
  right as above.
- In a GitHub alert, the opener is appended to the `[!NOTE]` line. A mark that starts at the start
  of the alert's body is written as any mark at the start of a wrapped line is (§3.2): its opener
  goes at the end of the `[!TYPE]` line and the line break is in the change, so that no marker
  starts the body's line and the alert stays one. The blank `>` line that the research found as a
  workaround for the renderers that lose the alert is never written.
- An image alone in its paragraph gets own-line markers with blank lines around them. Any marker
  inside that paragraph stops pandoc from making the image a figure.
- An own-line marker never sits between two lines of one paragraph, heading or table, between
  setext text and its underline, on a blank line inside a list, between list items at less than
  their content indentation, or before front matter. Right after front matter, on the line after
  its closing line, it starts the first block of the body (§3.8).
- Nothing follows `-->` on a marker line. A block's leading spaces go after an own-line marker,
  never before it.

A mark that ends at the end of a block closes at the end of the block's last text line: before an
ATX heading's closing `#`s or its `{#id}`, and on a setext heading's text line, not its
underline. After fenced code, a thematic break or an HTML block, the closer goes on the following
line. After a table, it goes after one blank line; below a table's deletion lines (§3.7) it goes
after one blank line too, in front of the closers that stand there already.

A closing fence may have nothing but spaces after it on its line: with a marker there, the code
block would run on to the end of the file. When the new text of an insertion or a substitution
ends with a fenced code block, the line break after the closing fence, with the prefix of the
fence's lines (the content indentation in a list item, `> ` in a quote), is part of that text,
and the closer stands alone on the next line. A split right after a closing fence stands on that
line too, in front of its break. So it is when the new text ends with an indented code block, where
a closer at the end of the last line would be code, and when a blank line and more text follow the
block in it, where the split of the line break after it would be: the block is one piece of the
typed text, with no split between its lines, and it takes the line break after its last line with
the prefix of its lines, so that the closer or the split stands alone on the next line. Typed text
holds such a block only where that can be told for sure: its lines are indented four spaces past
where the text of their container starts, with blank lines between them, back to a blank line in
the typed text, or to its start at the start of a line that has a blank line or no line above it;
nothing follows the last of them on its line; and a blank line comes after it in the typed text,
or, at its end, in a list or a quote, as after a fence. Other typed text with indented code in it
is refused (`inside-code`), and so is code that the next line with text would go on.

Typed text holds a fenced code block only where it can be told for sure how CommonMark reads it:
the opening fence starts the text of a line, after a container prefix whose content column is
known, and at most three spaces, not a tab. That prefix is quote markers with a space after them,
list markers with the one to four spaces after them that the item's content starts after, or the
container of the line before; an ordered marker numbered other than 1 counts only after a blank
line or an item of its list, because it can't interrupt a paragraph. Every line of the block has
the container prefix, or is blank in the same container (`>` is no blank line in a list); the
closing fence is the opening one's character, at least as long, after at most three spaces, with
nothing after it, also in the text that follows the edit on its line. No line of the code may look
like a fence indented by four columns, which a reader would take otherwise once a decision took the
opening fence away, and the next line with text after the block may not be indented code. Any
other typed text with a line that may be a fence is refused (`no-legal-placement`).

````markdown
Some text<!--ins k3x9--><!--split w8nn-->

```py
print(1)
```
<!--/k3x9-->
````

Accepting keeps that line break: where a line break follows already, the code block has one blank
line more after it. At the top level that changes nothing that is rendered. In a list or a quote a
blank line can make a list loose, the enclosing ones too, so there the block must have a blank line
after it already, or end the text, and is refused otherwise. A split in front of the fence can't
be rejected: the fence would no longer start its line, and its closing fence would open a block
that never ends. It goes with the insertion that holds it, and an editor does not offer to reject
it. Rejecting a split behind the closer while the mark is pending is refused, because the closer would
start a line of text.

### 3.4 Block breaks, splits and joins

A block break (the blank line and prefix between two blocks) is text, and a deletion may contain
it. It is written as `\n\n` followed by the next block's prefix (`## `, `- `, `> `).

**A line of room** is a paragraph that holds only `&nbsp;`: Markdown collapses blank lines, so room
between two paragraphs is written as `a\n\n&nbsp;\n\nb`, which micromark 4.0.2 reads as three
paragraphs, the middle one a no-break space: an empty paragraph to GitHub and other readers (`<br>`
works in fewer of them). Return in the empty paragraph that a Return opened, at the top level, writes one
and opens the next empty paragraph below it; each further Return writes another. Every view of the
editor draws a paragraph of `&nbsp;` alone as an empty line, with the caret before or after it and
never inside the entity. With Track Changes on the line is the author's insertion of a paragraph
like any typed one, the break before it a split of the author's own inside it
(`a<!--ins k3x9--><!--split m2b4-->\n\n&nbsp;<!--/k3x9-->`, as the editor writes what is typed in
the empty paragraph, #1826), and reads the same in every order of decisions. Backspace takes back the Returns one by one, byte for byte. A paragraph that holds
`&nbsp;` with other text, or inside a table cell, a list item or a quote, is ordinary text.

**A paragraph typed below a block.** With Track Changes on, a paragraph typed in the empty
paragraph that Return (or ↓ at the end of the document) opens below a paragraph, a heading, a quote,
an alert or an HTML block (but a tag alone on its line that is no block tag, below) is one insertion
at the end of that block's last line, the break first as a split of the author's own:
`> quoted words<!--ins k3x9--><!--split m2b4-->\n\nx<!--/k3x9-->` (#1826). Rejecting it gives the
file back byte for byte; rejecting only the split joins the text to the line above, as any rejected
split does. Under a callout's marker (`> [!NOTE]`) or a Quarto div's opening fence, with the
callout's text right under it, the editor opens the empty paragraph between them (#2018); Markdown
reads the marker and that text as one paragraph, which a split would leave in the old text of the
change (pandoc reads a div's fence as a line of its own, §9.4, but the paragraph typed there is
written as in any other file: so it reads alike in a plain preview of a `.qmd` too, and only the
first word typed into a callout's body is the plain insertion of §9.4), so what is typed there is
the author's replacement of that paragraph, a blank line either
side of the new one: accepted, it is the file Track Changes off writes, rejected, the file as it
was. Where that paragraph holds another person's pending change or comment, which the replacement
would take into its old text, the editor asks to make the edit without tracking instead. A tag alone is a block tag when its name starts an HTML block whatever follows it
(CommonMark's sixth kind: `<div>`, `</div>`, `<details>`, `<table>` and the like), so a marker after
it changes nothing. Below a table, an image alone in its paragraph (with pandoc's attributes or not),
a tag alone that is no block tag (`<img …>`, `<br>`) or a rule, no split goes on the block's last
line: a split ending a table's last row, rejected with the insertion accepted, would leave the text
after the row's last pipe, a cell past the header's that every reader drops; a marker on an image's
line keeps pandoc from making it a figure (§3.3); a marker after such a tag makes its HTML block a
paragraph while the change is pending; and no marker may follow a rule on its line.

There, as the last block of the file with its line break after it, the paragraph is an insertion
whose opener stands alone on the line right under the block, and whose closer stands alone on the
line after the text (#1847). The block is known by its last line alone, so the same is written
under a setext heading's `---` underline and under a paragraph's line that starts and ends with a
pipe (`|c|`), where the opener on its own line reads alike too:

```
| 1 | 2 |
<!--ins k3x9-->

x
<!--/k3x9-->
```

The opener's line is an HTML block, which ends the table, the paragraph of the image or the tag's
HTML block, so every reader reads the block as it was and the paragraph after it. The opener's
carrier is its own line break only, not the blank line after it, which is the insertion's (§3.3):
accepting the insertion leaves `| 1 | 2 |\n\nx\n`, and rejecting it gives the file back byte for
byte. Elsewhere below these blocks (a block after them, the file's last line with no line break, a
container), the insertion's opener stands alone on a line after a blank line
(`| 1 | 2 |\n\n<!--ins k3x9-->\n\nx<!--/k3x9-->`, #514), and rejecting it leaves the blank lines
around its opener, which read as the one blank line the file had.

**A deletion across blocks** is one mark in the merged block. Deleting from the middle of one
paragraph, across a heading, to the middle of a third paragraph:

```markdown
Alpha one <!--del k3x9 two three.\n\n## Middle heading\n\nGamma four -->five six.
```

The merged block keeps the first block's type, as in Word. Rejecting puts the exact bytes back.

A deletion of whole lines, from the start of a block's line to the start of a later block's, merges
nothing: the lines go, and the block after them keeps its own type, as in Word when whole paragraphs
are deleted with their marks. A write of it that the newest view reads with other line prefixes
than the edit asked for (the deletion of a bullet list and the first item of a numbered list after
it, written from the bullet's text to the next item's, which keeps the bullet and takes the number)
is no write (#438). Where the lines the deletion starts and ends at begin with the same line break (a
selection from the blank line above a block to the blank line under it, or from the end of a line
to the end of another), the same deletion a line break later or earlier leaves the same text: that
one is written, where it makes the newest view the edit asked for and reads alike in every order of
deciding the marks of its paragraphs and the paragraph on either side (#1675). Two line breaks
earlier is tried too, where both ends follow a blank line: from the end of the text above the blank
line, the join form, which keeps the blank line under the deleted lines. The deleted blocks in the
form of §3.3, their opener on a line of its own, are no write where micromark reads the file
otherwise than its newest view, or two orders of deciding leave different texts: that line is an HTML
block, which ends a list that the newest view goes on with after the deleted blocks (a paragraph
between two items of one list), and the item after it would start a list of its own. Otherwise the
unit is replaced (§3.12): a deletion that starts at a line's start or ends on a blank line between
blocks is held by the blocks on both sides of it, which the newest view may read as one. Only where
no unit can be is the change refused with words.

**A join** is a deletion of the break and the second block's prefix:
`Para<!--del j7mm \n\n## -->Heading text`. A change that starts at the first column of a line with
a prefix (`- `, `> `, `## `) and goes on past it changes the text after the prefix, and the prefix
stays: the block keeps its type.

**A deletion of a setext underline** takes the underline whole, with the line break in front of it,
and the blank lines after it stay: `Title<!--del k3x9 \n===-->\n\nNext.` reads as `Title` and
`Next.`, two paragraphs, in the newest view, and rejecting puts the underline back. The break that
holds an underline holds the blank lines after it too, and a change that touches a break takes all
of it; a range that starts after the text above, on its line (at the end of it, or inside it), and
ends where the underline does is the exception, since what follows is the break between the two
blocks that are left. A replacement at the end of the body that ends in front of the spaces or tab
that end the underline counts as ending where the underline does, since those are the text's end
(#2427), where what it types ends on the underline's line; where it goes on past that line, or
the write would read otherwise, the replacement is written as before. The line above has to be words, not another block's (a comment, a fence, a
definition, a rule, front matter: there the break goes with it, as before), and the range does not
start a line (a heading's second line and its underline are written as before, the marker standing
after the first line's break). A range that goes on into the break after the underline (a selection
of the line with its own line break), or takes the block below, takes all of it as before, and one
that starts inside the underline and doesn't take all of it is refused (it would leave a paragraph
where a heading was). The empty bullet that CommonMark reads as the underline of the text above it
(`- one⏎  - ⏎⏎After.`) is such an underline: the editor's Backspace and Delete in it write
`- one<!--del k3x9 \n  - -->\n\nAfter.` and not the join `- oneAfter.` (#441). Where the break in
front of the item is another person's pending split, deleting it takes the whole break, the blank
lines too (the join stays until they decide the split).

**A change inside a prefix** does not touch the line break in front of the block: the digit of a
list item's number replaced by the next (the editor does that to the items below the one Enter is
pressed in), a bullet replaced by another, the `#`s of a heading. A marker can't stand in a
prefix, so the change is a substitution of the break and the prefix by the break and the new
prefix, and the old and the new text are widened by the same text: the break in front, and the
part of the prefix on either side of the change. A closer can't start the line of the block
either, so the substitution goes on to the end of the block's first word:
`Two.<!--sub k3x9 \n5. Switch-->⏎6. Switch<!--/k3x9--> between views.` Rejecting brings back every
byte, and accepting gives the break and the new prefix. Deleting a whole prefix is the same with
only the break as the new text: the line stays a line, of the paragraph above it. When the opener
would stand on the line of an empty item (`5. ` and nothing after it), a line break right after
it would be read as its carrier (§3.3): the change is refused until the item has text. The editor
makes the edits of one keystroke the last one first, so that the item that Enter adds is not there
yet when the numbers after it change, and that order is not refused. The first line of a file has
no break in front of it: a change inside its prefix is refused. A deletion of the whole first line,
when it holds only a list marker (an empty item, as Return in it takes it away), is not a change
inside a prefix: it is the deletion of the line and its break, as anywhere, and the next item's
marker or the next block's text follows on the same line. The format writes it as the join it
reads as, the first item kept and the break and marker after it deleted
(`- <!--del k3x9 \n- -->\n  two.`), which reads as `- two.` in the newest view, gives `- ` and
`- two.` back when rejected, and has one mark, so that every order of decisions reads alike. An
editor that wants the line's place left empty writes its own line breaks in front of the mark, as
they are, and the file never holds them (Return in the empty first item of a list at the start of a
file).

**A deletion that empties the first item of a list right under a line of text** (the text of a
parent item, or a paragraph, with no blank line between) takes the item with it: Markdown has no
empty item there, since an empty bullet is the setext underline of the text above
(`- Alpha⏎  - ` is `<h2>Alpha</h2>`) and an empty number is more of its text. The deletion is
taken back to the end of the line above and on to the end of the item's line, past the markers
and the lines of openers alone that stand on it, so that the item goes with the line break in
front of it, as it does at the end of a list: `- Alpha`, `  - Gamma`, `- Beta` without `Gamma` is
`- Alpha<!--del k3x9 \n  - Gamma-->`⏎`- Beta`, which reads as `- Alpha`⏎`- Beta` in the newest
view, whether `Gamma` went at once or one character at a time. The editor does the same with Track
Changes off. An item that holds more than the deleted text keeps it: more lines of its text, or a block
after a blank line, which comes up to its marker as above (#1510). A list right under its line goes
up with it. Nor where the line break in front of it is in a change (another person's split made
the item: it is theirs to decide), or where the next item of its own list follows right under it
(the deletion joins the two items, as anywhere in a list, since that item would else stand right
under the text). Under a heading, a rule or a fence an empty item is an item, and stays. A deletion
whose write leaves a decision of a mark beside it that empties such an item (Tab on `two`, `new `
typed, then `two` deleted: rejecting the insertion alone leaves the item empty under `one`), where
the file reads an item and the newest view none, is written as a replacement of its unit (§3.12),
so that every order of decisions reads alike (#1509). Only the block the deletion is in is read for it,
with the decisions of its marks one at a time, so that a keystroke costs what its block does. A file that already holds such an item,
written by hand or by an earlier version, reads otherwise in that decision, as it did.

**A change inside a blank line of a break** that replaces its text and takes no line break away is
written the same way: the `>` of the blank line between two paragraphs of a quote replaced by `> `,
as a space typed after it is. A marker can't stand on that line either, so the change is a
substitution of the whole break and the prefix of the block after it, and the new text is that
break as it now is, line breaks and all, so that none of them is lost
(`> One<!--sub k3x9 \n>\n> Two-->⏎> ⏎> Two<!--/k3x9-->`, the closer after the first word as above,
with the changes next to the break as they are, a pending deletion at the end of the first
paragraph, an insertion at the start of the second). Accepting gives the text that was typed, and
rejecting gives every byte back. It was written as the typed text alone before (#358), which lost
both line breaks. Two spaces or more at the end of the line above, which what is typed makes a
hard break (the paragraph goes on), go into the change, in front of the opener, so that they still
end their line for a reader that does not know the markers; where another change stands between
them and the line end, the edit is refused. The underline of a setext heading is a line of the
break: replacing all of it is this too (`---` typed over by `===` leaves `Title⏎===⏎⏎` a heading),
and a change of a part of it is refused (below, under a setext heading). Where the closer or
another change next to the break has no place, the edit is refused, as any edit is. The break of
the author's own pending split is cancelled with its break, and what stays of the break is typed
again with what is typed, its line breaks as splits of their own (`> One⏎>⏎> Two` with `x` typed over
the `>` of the blank line is `> One⏎x⏎> Two`, new splits for both breaks, not raw line breaks in an
insertion; #419). A deletion inside a blank line of a break that takes no line break away, and that
the rule for a quote's blank lines (below) does not know (the `>` of a blank line indented in a list
item, a quote that starts at the blank line, a blank line of the break of a pending split of the
author's own), is the same substitution with nothing typed: the break stays, whole, in the new
text (#447). In the break of another person's split it is told as a pair that must be decided in
order, as any change next to a split is. A change that takes a line break away takes all of the break
(above), and taking the quote markers or the white space out of a blank line is the rule for a
quote's blank lines (below).

**The prefix of the first line, taken away.** A deletion of all of the prefix of the first line of
the body, a list marker or a quote's `>` with the white space after it, where the text of its block
stays on the line (taking the first block of a longer list or quote out of it), is the prefix's
own deletion: its text is the marker, `<!--del k3x9 - -->`, and the opener stands where the marker
was, alone on the line, for the text that stays is the block it starts: the line break and the
blank line after it are its carrier (§3.3), `<!--del k3x9 - -->\n\none\n- two`. Accepting takes the
marker, the opener and its carrier away, `one\n- two`, and rejecting writes the marker back in
their place, `- one\n- two`, so that the original is what the file was, and the newest view reads
as the file does in CommonMark, in every order, with one mark. It is written only where nothing
else could stand against it: with no other marker in front of the text or among the prefix, which
the deletion would join, or the opener would start a line that has text after it. A heading's `#`s
and the first line's indentation alone are not a prefix of this kind, and are refused as before.
A task item's box is part of the prefix (`- [ ] `). The lines below the first, up to the next blank
line, are read three ways, in the file, in the newest view and in the original view (a CRLF file as
the same file in LF), and the rule is written only where nothing there
turns into text of the first line or into its heading: an underline (`===`, `--`), and, because an
empty item (a bullet, or a number of any value) or an item numbered other than 1 can't interrupt a
paragraph, such an item once the first item's marker is gone (`1. one\n2. two` leaves `one\n2. two`,
one paragraph). Such an item is let through only where no marker is on the lines below, so that the
file, the newest and the original view read it alike. A pending deletion that empties an item reads as
an item with text in the file and as an empty item in the view, and is refused, as is any mark on
those lines in front of such an item. Another person's pending insertion on those lines, which adds lines
to the newest view and none to the original, is no reason to refuse where none of the lines is one
of those; a split of theirs is, where the three readings differ, because rejecting it would leave the
indentation of the line after it behind (#291). The first item may follow front matter and the blank
lines after it. Where the line right below the first item is an item numbered other than 1, or an
empty item, the editor's Backspace writes the marker's removal and the blank line that keeps that item
apart as one replacement of the item's line, which no finer form holds: the list is replaced (§3.12),
its new text a paragraph and the rest of the list (`<!--sub k3x9 1. one\n2. two-->`⏎`one`⏎⏎`2. two`),
and every order reads alike (#291). A refusal says that the changes below are to be decided first,
or that the marker can be taken out with Track Changes off. The editor keeps the first item of a
list in its list while a line below it would read as text of it, and says so, except where it writes
that line so that it reads as it did (#1838):

- A line of the item's own text that would underline it once the marker goes (`--`, `===`, `=`: a
  lazy line, at the list's column or indented less than the item's text) is written with a backslash
  in front, which keeps it text: `- one⏎--` leaves `one⏎\--`, read "one --" as before. The item's
  text is read as CommonMark reads it, with every lazy line under it: a task item's
  (`- [ ] one⏎lazy⏎--` leaves `one⏎lazy⏎\--`) and one whose text starts with a mark too. With Track
  Changes on, the marker's removal and the backslash are one change, which the editor writes as a
  replacement of the list at once (§3.12), since its finer form would keep the marker as the prefix
  of the text typed over it (§3.4): `<!--sub k3x9 - one\n-\x2d-->`⏎`one`⏎`\--<!--/k3x9-->`.
- A rule (`---`) indented one to three spaces, short of the item's text, gets the blank line that
  keeps it a rule, as a rule at the item's own column does (above).
- The same holds at the item's last block where it is a paragraph after its first (#2062): the
  item's later blocks leave the list with it, and out of it a lazy `--` or `===` in that paragraph,
  or a rule right under it, would underline it. `- one⏎⏎  more⏎--` leaves `one⏎⏎  more⏎\--`, and
  `- one⏎⏎  more⏎---` leaves `one⏎⏎  more⏎⏎---`. With Track Changes on, the backslashes are one
  replacement of that paragraph's text (`<!--sub k3x9 more\n-\x2d-->`), beside the marker's
  deletion, and the blank line an insertion of a line break, all the key's marks in one `group`
  (§5.4), one decision: no order takes the marker out and leaves the line that would underline the
  paragraph (the second look at #2146). Where the format can't write those
  finer forms as planned (in a quote), the marker's removal and those lines are one replacement of
  the list at once. Where neither is written as planned (a backslash in both paragraphs, a
  backslash and a blank line in the last, lines that move by the item's offset), the item is kept.
  The replacement never writes a mark's marker again as new text: beside a pending change in the
  paragraph it starts after the change's last marker, where text is left on that line
  (`more<!--ins k3x9--> y<!--/k3x9--> and⏎--`), and otherwise the item is kept.
- A rule or an underline under the next item, which then starts a list of its own, stays under it:
  the lines under that item read as they did. With Track Changes on the marker's removal is written
  as a replacement of the list at once.
- With Track Changes on, any other line under the item that would read as more of its text once the
  marker goes, as the finer form writes it, is taken in by a replacement of the list written at once
  (#1952): an item whose underline is its own, which makes it a heading and leaves a heading
  (`- one⏎  ---` gives `<!--sub k3x9 - one\n  -\-\x2d-->`⏎`one`⏎`  ---`⏎`<!--/k3x9-->`, an h2 in
  every order), a sublist with a lazy line under it (`- one⏎  - a⏎--`), a quote's list with a lazy
  line under it (`> - one⏎--`), and the item right under front matter, whose backslashed line is
  written as above. A sublist keeps its indentation as the item's text had it and stays a list
  (`- one⏎    - a` gives `one⏎  - a`); so does a heading item's own underline four columns in or
  more, which out of the list would be text (`- one⏎    --` gives `one⏎  --`, and `- one⏎\t===`
  gives `one⏎  ===`). Beside another person's mark in the list, such an underline keeps the item.
  With a paragraph after the sublist's or the quote's lazy line,
  or right under the heading item's underline, the replacement has no form yet that keeps the blank
  line before it as it was, and the item is kept (#2051). The replacement's new text ends with a
  line break, since its closer stands alone on the line after it (`  ---<!--/k3x9-->` would be no
  underline): in a file that has none at its end, accepting it leaves one there, which the same edit
  with Track Changes off doesn't. It reads the same; only the file's last byte differs.

Where the format would still write the replacement otherwise than the edit reads (it keeps the
marker as the prefix of the new text beside some of another person's marks in the list's lines),
the editor keeps the item in its list, in its words, as before.

Backspace at the start of a quote's first block, which takes its `>` away, follows the same rule,
by the same code (#1979): a lazy line of the block, with no `>` (`--` or a line of `=`, up to three
spaces in), is written with a backslash in front (`> two⏎--` leaves `two⏎\--`), and dashes alone
right under the quote, a rule or one dash (an empty item), get a blank line above them (`> two⏎---`
leaves `two⏎⏎---`, `> two⏎-` leaves `two⏎⏎-`). Dashes between two lines of the quote end it there,
as Markdown reads them (`> one⏎-⏎> two` is a quote, an empty item and a quote, though the editor's
parser reads one quote): they get the blank line, and the quote after them keeps its `>` (#2060). In a list item or another quote the lines are read
after its containers' prefix (`- > two⏎  --` leaves `- two⏎  \--`). Lazy text between the quote and its
dashes is more of the same paragraph, and the dashes past it are kept the same way (`> two⏎more⏎--`
leaves `two⏎more⏎\--`, `> two⏎more⏎---` leaves `two⏎more⏎⏎---`), under any block above. With Track Changes on they are
one replacement, written at once from the block above where there is one. Where the format would
write it otherwise (at the file's start it keeps the quote's `>` as the prefix of the replacement's
text, §3.4), the editor never takes the `>` out without the lines kept: it asks to make the edit
without tracking (§3.13).

Delete at the end of a paragraph right above a quote joins the quote's first text to it and keeps
the same lines as they read, by the same rule (#2056): `Above.‸⏎⏎> two⏎--` leaves `Above.two⏎\--`,
and `Above.‸⏎⏎> two⏎---` leaves `Above.two⏎⏎---`, never a heading; under a heading above too (`# Above.‸⏎⏎> two⏎more⏎--` leaves
`# Above.two⏎more⏎\--`), and under a setext heading, whose underline stays right under the
joined line (`Above.‸⏎===⏎⏎> two⏎more⏎--` leaves `Above.two⏎===⏎more⏎\--`, #2127; where that line
holds a split, the underline goes after the joined lines, as before; with Track Changes on, a
pending change of anyone's in those lines would be taken into the author's replacement, and the
editor asks to make the edit without tracking). With Track Changes on they are
one replacement of the lines, which takes in the line or two after them where its closer would
otherwise stand on a rule in a quote or an item. Where a rule ends the file in a quote or an item,
the closer can only stand on it, and the editor asks to make the edit without tracking (§3.13).

The editor's Backspace
at a first item does not rely on that rule alone. Wherever the item is in the file, with Track Changes
on or off, taking its marker away (the first item of a list at the top level going out of its list,
the first item of a nested list going up a level, and Delete at the end of the paragraph above a
list, which takes the first item's marker into it) waits when the line right below the item holds a
marker of a change and is text of the paragraph above it (an item with no text, a number other than
1, an underline) in some of the ways the file reads and not in all: as it is, as the newest view
reads it and as the original view reads it (an item whose only text is a deletion, which the file
reads as an item and the newest view as an underline of the item's text; an item whose only text is
an insertion, which the original view reads so). Taking the marker out then writes a file that reads
as a heading in some order of deciding, which no reading of the file shows. The words ask for the
change below to be decided first (#292). A nested first item going up a level is also kept where the
line after it and its nested items, which stays where it is, would come to stand under the text of
the last paragraph of them: it is indented far enough to continue the item that holds that paragraph
once the item has moved, and was not where it stood, and it is a number other than 1, an empty item
or an underline (a numbered item, the first of another list in the parent item, one column less
indented than the item, or as deep as the text of its child). The format's own refusal reads the next
item at the item's indentation only, and is not made where it refuses first (tabs, a pending break):
the key says so in the format's words for a numbered item, and in its own for the others.

Taking an item's marker out leaves what is nested in it where it stood, in the file, unless the key
that takes it writes the lines again: a list or a paragraph four columns or more in (`* note⏎    - a`)
is more of the paragraph above it for micromark 4.0.2, or code, and the file would hold an item line
that no reader reads as an item. Backspace at the first item of a list at the top level or in a quote,
and Delete at the end of the paragraph above a list, take the white space of the lines under the item
away by as many columns as its marker and the spaces after it take (or put it in, to the text column of
the block above, for the join), so that those blocks stand where micromark reads them as the items,
quotes and paragraphs they were, and where none would stand four columns in or out of the item that
holds the text, they stay. With Track Changes on the lines are written again as one substitution that holds the old lines, from
the end of the paragraph's last line (or the break above it) through the item's last line, beside the
deletion of the marker (`<!--del k3x9 * -->⏎⏎note<!--sub m2bd \n    - a-->⏎  - a<!--/m2bd-->`): it reads
alike in every order of decisions. A fence or indented code among those lines is not held by a
substitution in an item, so the key is refused in words (not widened yet into a replacement of the
whole item, #497). Shift-Tab in indented code outdents it as it always did, to a paragraph at the end.
Where a line stands right under the code (an item or text), which the paragraph would take in, a
blank line goes under the code with the move, in the code's container (`>` in a quote), so that the
line keeps the block it is in (#1601). Tracked, the move and the blank line are one change from the
first line it outdents through the line break under the code, which the code's lane writes as a
replacement; where no unit holds it, the key asks to make the edit without tracking, in the words of
what can't be tracked. Tested: `nested-keep.test.ts` of
`packages/editor/src/blocks`, and the editor's walks.

**An inserted break** is a `split` point marker at the end of the first block. Rejecting it
removes the break and the next block's prefix. An inserted hard line break is a `split` before the
break syntax; a deleted hard break is a deletion whose payload is the break.

A second hard break right next to one is a line that holds only a backslash, with the containers'
prefix (`One\⏎  \⏎  two` in an item, which micromark reads as `One<br><br>two`; a line of only a
backslash in a paragraph's middle is a hard break, and only at the paragraph's end is it a literal
backslash, #2338). An inserted one can't be a `split`: its marker would start that line, where it
starts an HTML block (§3.3). With Track Changes on it is written as a replacement of the paragraph
(§3.12), or, at the end of a paragraph's text, inside the author's own insertion of the first
break and the line after it (`One<!--ins k3x9--><!--split m2bd-->\⏎  \⏎  x<!--/k3x9-->`). Where the
paragraph, or the item next to it, holds another person's pending change, which the replacement
would take into its old text, the editor asks first whether to accept that change and make the
break; beside another person's comment, whether to make the break with Track Changes off. Where
the next line starts with a letter that is in no mark of theirs, and their mark stands after it,
the editor asks nothing: the old break, or the run of breaks a third press is beside, and that
letter are replaced, with the new break in the replacement's new text, and their mark stays
outside it (`One<!--sub k3x9 \\\nt-->\⏎\⏎t<!--/k3x9--><!--ins m2bd-->w<!--/m2bd-->o.`, #2478); a
break of two spaces stays in that new text as it was, and the new one after it is a backslash.
Where the next line starts with emphasis, a code span, a link, an escape or a marker, or its
letter is in the text of any mark of theirs, their comment or highlight too (rejecting their
insertion would take the author's break with it; a replacement there would take the text their
comment or highlight holds into its old text), the editor still asks. The new break goes where it
goes with Track Changes off, after the break the caret is at, also inside a run. A line break typed right after a hard break's backslash, or
in front of a break of two spaces, where another person has a mark on the break's line or the
next, is written the same way, by any writer: the break and the next line's first letter (an
entity whole) are replaced, and the typed text goes before the break in the new text (#2535).
Both only where the old break is inside one paragraph (not an ATX heading's line, whose backslash
is no break, nor a setext heading's text or a table's header row), the next line its own, with the
same quote marks, starting no block (a heading, an item, a quote, a fence, a table, HTML, a rule),
where no line the typed text makes starts a block either, and, in a quote or an item, where every
line the typed text makes carries the container's marks and more than them: a change
across a block's end, or a line out of the container, would leave one of its marks, decided alone,
with a line that neither view has. Elsewhere the edit is written as before. Hard breaks typed before
text in one change, where a split there would depend on another split, are written as text of
the change (as #1964's lines are). Return right after such a run of breaks takes them all, as it
takes one: no backslash is left at the paragraph's end.

```markdown
The first half.<!--split s3vb-->

The second half.
```

The break is one line break, the blank line after it if there is one, and the prefix of the next
block (`- `, `> `, `## `, or the indentation of a list item's lines: in a quote in a list item, the
next line's `  > `, or its `  ` alone, the white space in front of the quote's markers, as Backspace
leaves it when it takes the `> ` that Enter typed there). Right after the line break, a setext
underline in the container of the split's line, with a blank line after it, is a part of the break
too, with its line break: Return in the middle of a setext heading gives the first half the same
underline, `He<!--split s3vb-->⏎===⏎⏎ad⏎===`, which CommonMark and GitHub read as the heading it is
in the newest view, and rejecting the split takes the underline away with the rest of its break
(review I6). A marker after the underline would make a paragraph of it (§3.1). So a line of `=` or
`-` with a blank line after it, typed or in the text, is never a line of its own behind a split, and
a line break typed in front of a `===` that ends a paragraph, which would make that paragraph a
setext heading, is refused with Track Changes on. So is the join of the block below onto a setext heading, which
would write the underline again behind the joined text, as an insertion whose closer ends the
underline's line, and no order of the marks gives a line of only `=` or `-` there: a renderer reads
that line as text, and the newest view as a heading. A line break typed inside a paragraph is
a split too. At a soft line break, the end of a source line inside a paragraph, a tracked Return
writes its paragraph break in front of the soft one: two inserted line breaks, a split, with the
soft line break after them as it was (`One two<!--split s3vb-->⏎⏎⏎three.`: three line breaks,
which read as one paragraph break). One line break there is not written, since rejecting its split would take the
soft line break with it. Each break in typed text is a split too, but for the breaks inside a fenced code block,
which are its text (§3.5); breaks after the last typed text go behind the insertion that holds it,
so that its closer does not start a line. When the new text of an insertion ends with a line break
of one line (and the prefix of its container) and the next line is a list item, that line break is
the last of the text, and the closer stands alone on the line after it, as after a fence: it is the
line break that parts the item from the text above it with a blank line, which an item numbered
other than 1 needs (`X` and `3. two` on two lines are one paragraph), and rejecting the change takes
it away with the text. It is so where Return on an empty item in the middle of a list leaves an
empty paragraph between two lists, and where Delete joins a paragraph with the first item of a list
numbered from another number (review I5). A line of three or more dashes below it is the same, where the change starts at the line break of the text above (a rule under an item that Backspace takes out of its list: without the blank line the text would underline as a heading, #291). Behind text that is itself an item of that list, where a
blank line would make the list loose, the line break stays what it was. Line breaks alone, with no text typed in them, are written so
too, behind text that is no item of that list (Return on the first item of a list, which is empty): with an item of the list above them
the newest view reads the blank lines as a loose list, and the closer in front of the next item would
end it for every other reader, so there they are refused. Accepting a split
removes the marker. Rejecting it removes the marker and the break, and the original view leaves the
break out.

**Return at the start of an item's text that begins with another person's change.** Where an
item's text starts with another person's pending insertion, substitution or deletion, the split of
Return there stands in front of its opener, which then follows the new item's bullet, where it
starts no line: `- aa`⏎`- <!--split m2bd-->`⏎`- <!--ins k3x9-->Z<!--/k3x9-->bb` (#2406). Their
change stays whole and theirs, and goes down with the item's text. The caret on either side of the
hidden opener is the same place to the eye, and the split is written there from both. Past the
opener, the split stood inside their insertion, and rejecting the author's changes no longer gave
the file back. The same holds where their opener is alone on the item's line with its carrier, as the format
writes a change typed at an item's text start (`- <!--ins k3x9-->`⏎`  Z<!--/k3x9-->bb`): from the
caret before the opener or after the carrier, the split goes in front of the opener. The caret
after the carrier is the same place to the eye, and the edit is made and judged there. Where that
write would take another person's mark in (a callout's first item), the edit is written as before,
and refused. A task's caret after the carrier is still asked about, since the new item's box with
nothing after it reads otherwise (#2500). Where their deletion is all of the item's text, with nothing after it but markers, the split goes after it, and the deletion stays in its item (#2539). Where only spaces stand between their deletions and the item's text (`- <!--del k3x9 pw-->‸ more`), the newest view reads those spaces as the item's prefix, where no marker stands. The split goes past the spaces, behind their deletion, which stays in its item: `- <!--del k3x9 pw--> <!--split m2bd-->`⏎`- more`. That is the same place to the eye. Only their deletions may stand there, and only spaces, not a tab. With a tab, or with another kind of change of theirs there, this rule does not apply, and the break is written as without it. In a task, whose box starts the item's text, a line can't be joined again behind their markers. So the split goes in front of their opener, as above, with the spaces and the text going down with their change. Typed inside the spaces, the split stands where it was typed: `- [ ] <!--del k3x9 pw--> <!--split m2bd-->`⏎`- [ ]  more` (#2586, #2595).

**A blank line and an item in an item's text.** An empty item can't start a list under a line of
text, so Return at the start of the first item of a list that stands under the text of its own
item, which puts an empty item above it, puts a blank line between the text and the new list, and
the item that holds them reads as loose, in the newest view and in the file. It is one insertion at
the end of the line above, the blank line, the indentation and the new item's marker, which the
format writes as one split whose break is all of that
(`- One\n  Beta<!--split k3x9-->\n\n  + \n  + delta`). Written as two changes, the blank line
would be an insertion whose closer stands on it, a line that is no blank line to a reader that
doesn't know the markers, and the item would be tight in the file and loose in the newest view.
As one split the blank line is a line of the file as it is, and rejecting the split takes the blank
line and the item away with it, the item above tight again.

The same holds at the top level for a `-` item (#443): Return at the start of the
first item of a `- ` list right under a line of text, with Track Changes on, is one split of the
same form (`Fruit:<!--split k3x9-->\n\n- \n- apples`). Written as two changes, the blank line
and the new item, an order of decisions that keeps the item and rejects the blank line would put
an empty `-` right under the text, which Markdown reads as the text's underline. A bullet of `+`
or `*`, and a number, read as text there, and keep the two changes. Backspace right after the key
takes it back whole. Shift-Return there is no new item but a line break in the item (#1568), as
it is at the start of any item's text: `- \⏎  apples` (micromark 4.0.2: `<li><br />apples</li>`),
with Track Changes on the item's text replaced (§3.12). In an empty item of any kind it is a line
break in the item too, the marker (and a task's box) given its space first, since a bare marker
with text right after it is no item (§3.3): `- \⏎  x`, `2. \⏎   x`, `- [ ] \⏎  x`, in a quote
`> - \⏎>   x` (#2065). With Track Changes on, between two items, that is the list's replacement
(§3.12), whose old text is the bare marker.

**Tab under the empty item a Return just left (#1202).** Where the author's own Return made an empty
item whose split's break holds a blank line before the next item, Tab on that next item would put
it under an empty item that Markdown ends at the blank line: the file would read it as no child,
the newest view as one. The blank line is part of the author's own pending break, so the Tab takes
it with it and the item stands directly under the empty one (`+ <!--split k3x9-->\n  + alpha`). If
the split is not the author's own, or the line above is no empty item, the key still says why it
does nothing.

**Return next to a hard line break.** An edit that replaces a hard break (a backslash that no
other backslash escapes, or two spaces or more, at the end of a line, with its line break and the
prefix of the next line) by a paragraph break, as Return on either side of it does, is written
whole: kept as the line break the two share, with a split in front of it, it would leave the
backslash as text at the end of a paragraph. A backslash that another escapes (`One\\`) is text,
and no hard break. In the original text the edit is a substitution of the break by the paragraph
break, which goes on to the end of the first word of the next line, and past a whole construct or
a run of emphasis that the word is in, where its closer may stand (§3.1), as a change inside a
prefix does (above): `One <!--sub k3x9 \\\ntwo.-->\n\ntwo.<!--/k3x9-->`, and
`One <!--sub k3x9 \\\n**two**-->\n\n**two**<!--/k3x9-->`. In the break of your own pending split,
the split takes the paragraph break as its break and stays: `One <!--split s3vb-->\n\ntwo.`. Where
the closer has no place on the next line, the edit goes to the rules below, which refuse it. In
another person's pending hard break it is refused until that change is decided: a substitution
after their marker, or a deletion of their break with a split of yours, reads otherwise in some
order of the decisions (rejecting their split leaves the hard break, or takes away yours).

**Keys next to a hard break's backslash.** A change that would start right after a hard break's
backslash (`One\⏎two.`, with a character typed there, or Delete) starts in front of the backslash
instead: the backslash is the first character of its old and its new text, so that rejecting it
gives back the hard break exactly (`One<!--sub k3x9 \-->\x<!--/k3x9-->⏎two.`, and for Delete
`One<!--sub k3x9 \\\nt-->\t<!--/k3x9-->wo.`). Where the backslash is the first text of its line, the
opener in front of it would start the line (§3.2): the key is refused. A backslash typed in front of
a hard break's own (`One‸\⏎two`) is that change: `One<!--sub k3x9 \-->\\<!--/k3x9-->⏎two`. Line
breaks typed right after a backslash, as Return, Shift-Return and Enter in a quote or an item type
them, are text of the change, with no split, in a new change as in your own (§3.1): the change goes
on past the line break that is there, to the end of the first word of the next line, past a code
span that the word is in (`One<!--sub k3x9 \\\ntwo.-->\⏎⏎two.<!--/k3x9-->`, and after a backslash
in the middle of a line `C:<!--sub k3x9 \U-->\⏎U<!--/k3x9-->sers`). Enter in front of a space that
follows a backslash typed in your own change takes the space and types its break in the change's
text; the change then takes in the word after its closer, so that the closer does not start the
line, and so does a break typed between the two backslashes of your own `\\`
(`- One two<!--sub k3x9  x--> C:\⏎- x<!--/k3x9-->`). The two trailing spaces of a hard break take no
marker among them or behind them (§3.1, 6): a change that would stand among them starts in front of
them, and one that would end behind them goes on past the line break, to the end of the first word
of the next line (`One<!--sub k3x9   \ntwo-->\  ⏎two<!--/k3x9-->`).

**A hard break typed behind a pending deletion.** A backslash typed at the end of a line that ends
in the marker of a pending deletion, in front of the line's soft break (Shift-Return with the caret
in front of the marker, which no one sees: the caret steps over a deletion), goes behind the marker
and is the same change as any backslash in front of a line break: it takes the break and the first
word of the next line, `one alph<!--del k3x9 a--><!--sub w8nn \nx-->\⏎x<!--/w8nn--> café`. No
marker is right after the backslash, the deletion's marker is not touched, and rejecting either
change leaves the other as it was, in every order, so that the original view is `one alpha⏎x café`
and the newest `one alph\⏎x café`. The same typed in front of the marker would put the line break
inside the text it ends, in front of the deletion, and is not written.

A hard break beside another person's pending deletion of a block break or a backslash is read in
every order of decisions of the marks within 400 characters of it (`hardBreakBesideDeletionReadsOtherwise`
in `emphasis-orders.ts`): the text each set of decisions comes to must be one, and micromark must read
every state as its newest view. Where some order reads otherwise (rejecting the typed break takes a list
item's indent in one order and not in another, or the quote after it reads otherwise), the unit is
replaced whole (§3.12). The reading has caps, and over them the unit is replaced: more than six marks
near the break, or more than 600 states. A pending deletion of one's own is read the same way, since it
too can be decided apart from the edit (#265).

**A backslash typed at the end of the document.** Where nothing follows, the change takes the
line break that ends the block, and its closer stands alone on the line after the backslash, where
no block follows to read it with, as after a closing fence (§3.3): `One two<!--sub k3x9 \n-->\⏎<!--/k3x9-->`.
A body ends where its ledger begins, and the line breaks that part the two are the ledger's (§2.5), so
a body whose last block ends the text has none to take: the change brings a line break of its own, the
last of its text, and is an insertion: `One two<!--ins k3x9-->\⏎<!--/k3x9-->`. Rejecting it gives back
the text as it was, and the other orders of decisions read the same. The line break that the change
brought goes when its text no longer ends in a backslash (as the substitution that a backslash made
is an insertion again when you type on), and Backspace of the only backslash takes the insertion
away with it. Two other forms were weighed against the oracle (#223): the backslash written as
`\\`, which renders the same, but writes what was not typed, and the next key can't tell it from a
`\\` typed on purpose, to turn it back into one; and the key held back until the next one, which Return,
a change of window, saving and a switch of view would each have to answer. The paragraph breaks and the
next block's first word are taken where a block follows, as before a line break.

The closer alone on the line stands only as the last line of the body. A key that leaves anything
after it in a list item (a bullet, an indented line, a number: Return in an item gives them),
or puts a marker after the prefix of a line, is refused, in words that say so: in a list the
line with the marker is not a blank line to a renderer that does not know the markers, which
would end the item, or the list, or loosen it, where the newest view does not. In a paragraph
or a quote it reads alike, and is written.

**Deleting the break of a split.** Deleting the break of your own pending split (Backspace at the
start of the second half, after Enter) cancels the split, as in §3.6: the marker, the break and the
ledger entry go, and the paragraph is whole again. That is so where the first half is an empty
block, as Enter in front of the first word of a list item or a heading leaves it (`- ` or `## ` and
the marker): no text of that block is deleted, so the block is not deleted with its break (below),
and the item or the heading is whole again. Backspace takes one line break: after Enter
twice, whose break has two, the first Backspace takes one of them and the split stays (below), and
the second cancels it. Deleting the break of someone else's pending split is a join: the deletion
of the break stands right after the split's marker, with the break as its payload
(`One<!--split s3vb--><!--del d3x9 \n\n-->two`). It belongs to the split. The original view leaves
it out, and rejecting the split removes both. Accepting the split leaves the deletion pending.
**Accepting the deletion cancels the split** (#1811): its marker and its ledger entry go with the
deletion's, and the two blocks are one, with no mark. A split with no break stands for nothing, and
would read the next line break written after its marker as its own: text and a line break typed
behind the join, the join accepted and the split then rejected, lost that line break in one order
of decisions and kept it in the other. The deletion that cancels is the one rejecting the split
takes with it: recorded right after the marker, its payload the whole break as the split's line
reads it. Rejecting the deletion gives the split its break back.

**Typing on the line after a break.** Text typed right after the break of your own pending split
becomes one insertion with the split, as if the break and the text had been typed together:
`One<!--ins k3x9--><!--split w8nn-->\nX<!--/k3x9-->two`. So it is right after the bullet or number
that the break wrote, as after Enter at the start of an item's text, at any item of the list:
`- one⏎- <!--ins k3x9--><!--split w8nn-->⏎- X<!--/k3x9-->two` (#143). After another person's split whose break
has a blank line, the text starts a block (§3.3). On a wrapped line after the break of another
person's split, typing is refused until that change is decided.

**Typing in a break.** Text typed right after a split's marker, at the end of its line, goes in
front of the marker, the same place to the eye. Text typed at the start of the line after the break,
in front of that line's prefix, goes after the prefix, as text typed in a prefix does. Text typed
anywhere else in the break of your own pending split, on the blank line of a paragraph break or in
the syntax of a hard break, stays where it is typed: the split is cancelled and its break typed
again with the text, as one insertion, as if the two had been typed together. On the blank line, the
text is a line of the split's block, after the prefix its lines have (`> ` in a quote, the
indentation of a list item's lines). Enter twice in the middle of `One two` and `new` on the blank
line give `One <!--ins k3x9--><!--split w8nn-->\nnew<!--/k3x9--><!--split p3qz-->\ntwo`. Your splits
right behind the break, as Enter three times leaves them, are typed again with it, so that the line
break after the text does not stand right in front of theirs. White space alone typed on the blank
line is a part of the break, which still reads as a blank line. An edit of the break of your own
split after which the break still has a line break, and reads as long as what is written, changes
the break, and the split stays: white space taken out of it (such a space, or a hard break's
spaces), or the prefix of the line after it taken out or made white space, as Backspace right after
Enter does in a quote (it takes the new line's `> ` away) or a list item (it makes the bullet the
item's indentation): `> One<!--split s3vb-->\ntwo.`; or one of the two line breaks of a blank line
taken out, as Backspace after Enter twice does at the start of the second half or on the blank
line: `One<!--split s3vb-->\ntwo`. Where your split stands right behind the break, as Enter three
times leaves it, the break so shortened takes that split's in, as far as it reads, as when a
deletion brings two of your splits together (below). Where the break so edited is line breaks and
white space, or blank lines of the quote its line is in where the quote ends there, that it would
not read as written, as Backspace after Enter at the end of the last item of a list leaves it (the
bullet made the item's indentation, the new line a blank line, of the quote in a quote, which the
break would take with the line break after it), and Enter would write them plain at the
split's place, with a blank line in front of the next block already, blocks around that read the
same with the line breaks as without them (below), or the end of the text, the split is cancelled
and the break stays, plain: a blank line there changes nothing that is rendered, and Backspace takes
its white space and its line break out plain too, leaving the blocks as far apart as the original
has them. Where the next block follows with no blank line and the blocks would read otherwise, the
split is cancelled as before.
Taking the last line break out of the break cancels the split. In another person's break, text
(white space too) can't stand as an insertion of its own: it would part the break, and rejecting
the split would then take one of its line breaks away and leave the other. It is written as a
replacement of the unit that holds the break, their split in its old text (§3.12). With
`One two <!--split k3x9-->⏎⏎three four.`, an `x` typed on the blank line is
`<!--sub w8nn One two <!-\-split k3x9-\->\n\nthree four.-->⏎⏎One two ⏎x⏎three four.<!--/w8nn-->`.
The same holds for lines and blocks typed in another person's break in a list item. Deleting the
text again gives the blank line back: where a deletion brings two of your splits together, the
second right behind the first's break, the first's break takes the second's in, as far as it reads,
and the second's marker goes, or moves behind it with the rest of its break, as Enter makes them.
Deleting such a line together with a line break of it leaves the other line break, as in plain text:
a deletion of nothing but your own pending text and splits writes no marker, wherever it starts.
Where the marker of a comment stands in it, which stays, the deletion is placed as any change is.

**Typing under a bullet that the view reads as an underline.** A line break typed at the start of
the text of a bullet item that stands under a line of text, or under the line of the item it is in,
is never written with its split's marker on the bullet's line (`- one⏎  - <!--split w8nn-->⏎    café 42`):
the file reads that line as an item, and the newest view reads it as the underline of the text above
it, a heading, since an empty item can't interrupt a paragraph (§3.1, rule 7), so the file and the
view would read differently before anything is decided (#443). No placement of the marker fixes that
(any marker on the bullet's line makes it an item for a reader of the file) and the typed break
stays where it was typed. Where a unit holds the change, it is written as a replacement of it (§3.12:
the list, with the text of the break as typed, which reads alike in the file and the view); where none
does, the person is told, in words that say why and what to do: "A line break at the start of this
bullet would read differently in the file than in the document: the empty bullet would turn the text
above it into a heading. Type the text first and then the line break, or decide the other person's
change first." The editor's Return does not write this break either: it writes the empty item above
the list, with a blank line in front of it where the list stands under text (*A blank line and an
item in an item's text*); the break comes from a paste or an agent. A bullet of this kind that a file
already has (another person's split, or a file written before) is read as it was: every order of
deciding the changes reads alike. Words that the author of the breaks types on a
blank line of them are written as at any other item: one insertion that starts on the bullet's line,
in front of the split's marker, which is typed again in it
(`- one⏎  - <!--ins k3x9--><!--split p7qd-->⏎    new words<!--/k3x9--><!--split d3x9-->⏎    ⏎    café 42`,
#143). Every order of deciding the changes reads alike; accepting all gives the newest view and
rejecting all the original. A comment or a highlight there is refused, with the words of every
syntax-only line. Where the bullet is indented by two or three columns past the text above it (or
past the text of the item it stands in), the lines of the break are four columns or more past that
text, which the newest view reads as indented code under the underline, where no marker is read,
and the words are refused, wherever under the bullet they are typed: "The line breaks typed after
this bullet make it read as the underline of the text above it, so what is typed under it would be
indented code, where its markers would not be read. Reject those line breaks first, or turn Track
Changes off." The words are used only where the bullet does underline text (words above it, not a
heading, a rule, a fence, HTML, a table, a definition or front matter, where the empty item that
ends the list is the cause and the generic words for code are told); and not for typed text that has
a line of four columns in it, which is code of its own. (Four columns of white space that are typed
make code of their own, and are refused as any change in code is.) The editor's Return does not
write this break: it writes the empty item above the list, with a blank line in front of it where
the list stands under text (*A blank line and an item in an item's text*), so it comes from a paste
or an agent.

**Enter twice.** A line break typed right after the break of your own pending split makes that
break longer and leaves one split: Enter twice in the middle of a paragraph is one split whose
break is a blank line (`One<!--split s3vb-->\n\ntwo`), and rejecting it brings the paragraph back.
So does a line break typed right in front of that break (Enter at the end of the line above it),
when the two read the same in either order, up to the white space next to their line breaks, as
line breaks alone do. Where the break would not be read as long as it was written (it is a blank
line already, or a bullet follows it), or when the split is another person's, the new break is a
split of its own:

- next to a break that is a blank line already, behind it, on the line after the blank line:
  `One<!--split s3vb-->\n\n<!--split w8nn-->\ntwo`. Where your own split stands there already, its
  break grows instead: Enter twice at the end of the first half of a split paragraph gives
  `One<!--split s3vb-->\n\n<!--split w8nn-->\n\ntwo`, as four Enters in a row do;
- in front of a break that a bullet follows, in front of it, where the bullet keeps the two lines
  apart, or behind it when the new break carries a list number (the editor numbered it for the
  place behind);
- next to another person's break of one line, nowhere: Enter there is written as a replacement of
  the unit that holds the break, their split in its old text (§3.12), as text typed in their break
  is (above): Enter after `One <!--split k3x9-->⏎two` gives
  `<!--sub w8nn One <!-\-split k3x9-\->\ntwo-->⏎⏎One ⏎⏎two<!--/w8nn-->`.

**Two breaks side by side.** A split's break is read when the split is decided, and it takes a
blank line that follows it and the prefix of the line it reads last; how much of that line's
indentation it takes depends on the prefix of the split's own line. Where the marker of another
change stands in the text that reading looks at, deciding that change can make the break read
otherwise, and the same decisions in different orders give different text. A split alone on the
line after another split's break of one line is that: accepted, it leaves a blank line that the
other's break then takes in, and rejecting the other takes away both line breaks. So no edit leaves
a split whose break could read otherwise once the changes next to it are decided:

- a break of one line, followed by a line that starts, behind its quote markers and indentation,
  with another change's marker, unless the split stands alone on its line and every way of deciding
  the changes there reads the break the same (the opener of a block, with its text after it, does);
- a split with no line break right after it, followed by other changes (their markers, and the text
  of an insertion or a substitution) and the syntax of a hard break (spaces, or a backslash), and
  then a line break, as the deletion of its break is when another split stands behind it; or the
  deletion of its break with a change after it that, once the deletion is rejected, makes the break
  it gives back read longer than the one it deleted;
- a change behind the prefix characters of the line the break reads its prefix from, or of the
  split's own line in front of it, that once decided leaves white space or syntax there that makes
  the break read otherwise, as a bullet typed on the line of a split that stands behind a paragraph
  break; and white space that other changes put in front of a split with nothing else on its line,
  as a space typed there;
- other splits in front of the split's own line, one line up after the other: the split whose
  break ends on that line, in front of the split, then the split whose break ends on the line of
  its marker, and so on. Rejecting the nearest k of them takes their line breaks away, and the line
  goes on from the line of the kth one's marker, whose prefix can read the break otherwise. In
  `- one<!--split s3vb-->⏎new<!--split w8nn-->⏎  two`, the second break takes the item's
  indentation of `  two` once the first split is rejected, and leaves it while the first is
  pending; so does the third break of `- one<!--split s3vb-->⏎new<!--split k3x9-->⏎x<!--split
  w8nn-->⏎  two` once the first two are rejected.

Such an edit is refused (`no-legal-placement`), with Track Changes on or off, until that change is
decided, as is Enter where a new split has no other legal form (a hard break's two spaces before a
marker, a line that is only syntax, a marker that would start a line). The rule is counted for each
split: an edit is refused when it gives a split such a break that it did not have, so a file that
has such a pair already, as an older one may, keeps it, and edits elsewhere are not refused for it.

A line break pasted with text at once, at the end of the line above your own paragraph break at the
top level (`new⏎` after `one<!--split k3x9-->⏎⏎two`), is typed behind the break, at the start of the
next paragraph, which is the same text, three line breaks in a row, with no break right next to
another (`one<!--ins m2bd-->new<!--/m2bd--><!--split k3x9-->⏎⏎<!--split n8fx-->⏎two`, #120). In a
list item or a quote the edit is the replacement of the item or the block, where the fine form has no
such place (§3.12), and every order of decisions reads alike. Four things keep the new form out, and
the edit is refused as before: a split that is another person's, a gap behind the split that is not
plain two line breaks, a next line that starts with a space, a tab or `>`, and a file with CRLF line
breaks.

Lines typed at once (a paste) whose splits would be such a pair, both of them the author's and one
of them new, the one depending on the other, are written with the breaks between the lines as text
of the one insertion, not as splits: rejecting the insertion takes them with it, and nothing else
decides them. The breaks in front of the first line and after the last stay splits. Lines pasted
into a bullet typed just before below a paragraph (empty, or at the start, in the middle or at the
end of its text), the second indented as the item's text is, are that
(`text<!--ins m2bd--><!--split p7qd-->⏎⏎- pqa⏎⏎  pqb<!--/m2bd-->`, #1964): written as splits, the
second break takes the item's indentation only while the first is accepted. The same holds where
the bullet is another person's, typed in their pending insertion or after their split (a Return and
`- ` typed in a paragraph, `te<!--split n8fx-->⏎⏎- xt`), and the new split's line goes on under it:
the split depends on their change, whose rejection takes the item's marker away and makes the next
line's indentation text, and the breaks between the pasted lines are text of the author's insertion
(`text<!--ins m2bd--><!--split n8fx-->⏎⏎- <!--/m2bd--><!--ins p7qd-->⏎  pqa⏎⏎  pqb<!--/p7qd-->`,
#2024). Only a split the edit makes, of the author's, that depends on another person's change is
written so; one that depends on the author's own change was already (#1964). Where that write is no
legal form either, or the file reads otherwise than its newest view (a paste whose last line is a
rule or a setext underline, which the insertion's closer behind it makes text), the edit is widened
as before (§3.12).

**Whole-block deletion** uses the same mechanism: a deletion at the start of the following block,
with a payload that ends in `\n\n`. At the end of the document, it is a deletion at the end of the
previous block, with a payload that starts with `\n\n`. A join and a deletion inside a block can
look alike, so:

- the deletion's first own-line segment opens the block (only other whole-block deletions come
  before it) and never starts with `\n\n`; a payload of just `\n\n` in that place is a join;
- its last segment ends with `\n\n`;
- other people's segments between its first and last segments belong to the deleted block;
- an empty segment (`<!--del ID -->`) stands for a paragraph's empty prefix;
- a payload directly after a deleted break starts with the next block's prefix.

The blocks around the deleted ones stay as they are. A deleted block takes its own prefix with it,
so that `## Commands` followed by a paragraph leaves the paragraph a paragraph, and a quote line
leaves no `> ` in front of what comes after. When the block after it is the next item of the same
list or quote, its prefix stays in front of the deletion instead and takes the place of the next
item's, because a marker can't stand between two items:
`- one`, `- two`, `- three` without `- two` is `- one`⏎`- <!--del k3x9 two\n- -->`⏎`  three`. The
break that goes is the one after the blocks, or the one before them when that is the stronger of
the two, so that the last item of a list and the paragraph after it stay a list and a paragraph.
When the deleted block is the first block of an item and the block after it is the same item's
next block, under a blank line and indented to the item's text, the item stays: its marker stays
in front of the deletion, the deletion takes the blank line and the item's indentation, and the
block after becomes the item's first. `- one`, `- two`, `  Three.` (a loose item with a second
paragraph) without `two` is `- one`⏎⏎`- <!--del k3x9 two\n\n  -->`⏎`  Three.`, which reads as
`- Three.` in the newest view. Before, the item's marker went with the text: the block after
became the item above's, or left the list, and the marker's line, an HTML block, parted it from
the item above in the file alone (#1510). The marker goes with the text as before, and the item
with it, where:

- the block after has no blank line in front of it;
- the block's first line would be a thematic break once it follows the marker (`* ***`, which
  outranks the item, and leaves the list);
- the item's text starts with a heading's `#`s or a task box, which stay in front of the opener,
  whose payload can't then hold the blank line;
- the range takes the item's marker too;
- no fine form of the change is written that way: it is written as before, and where that reads
  otherwise than its newest view (micromark), the change is widened (§3.12).

Where the form above isn't taken, the write as before is read too, as any deletion of the whole
text of an item's first line is (#1519): with all its changes pending in micromark, and beside
another person's change on that line or in the block after it, in every order of deciding. A task
item, a rule under the item, or a heading as its first block, which read otherwise that way, are
widened to a replacement of their unit (§3.12). Beside another person's insertion at the end of
the text, it is a replacement of the list that holds the item, their insertion in its old text
(#1943): once theirs is rejected and the deletion accepted, the item's first line is empty, and
CommonMark puts the block under it outside the item, which no fine write reads alike with. Its new
text is what Track Changes off leaves (`- Two more`⏎⏎`  Three.` without `Two` is `-  more`, whose
space moves the item's text, so `Three.` leaves the item), and a list at the top of the document
may become a list and the blocks that leave it. Where the unit holds another person's change that no
write reads alike beside, as their deletion of the block after it with a sibling after that in a
file written before the forms below (its opener at the left edge, between the two items), no
replacement is written: the deletion is refused, in the words that name whose change to decide
first ("This edit can't be tracked beside Bo Chen's change to the block next to it."), with Track
Changes on in the editor as in the library. Such a file is still accepted and rejected byte for
byte.

**Blocks deleted inside a quote or a list, with a block of it on either side.** The opener of
deleted blocks, alone on its line, is an HTML block to every reader that doesn't know the markers.
With the blocks' prefix in its payload it stands at the left edge, where it ends every quote and
list item above it. Where the block in front of the deleted ones and the block after them are in
one quote or list (the last paragraph of a loose item, with an item after it; a paragraph of a
quote, with a heading of the quote after it; a paragraph between two lists, which are one list
without it), the file would read as two quotes or two lists, and its newest view as one. So there,
that is where the first line of the block in front and the line of the block after both start with
white space, a `>` or a list marker, the deletion is written in the first of three forms that
micromark reads as the newest view (#1519):

1. as above;
2. with the break in front of the blocks in place of the one after them, the opener at the end of
   the block in front, as at the end of the text: `- One`, `- Two`, `  Three.`, `- Four` (loose)
   without `Three.` is `- Two<!--del k3x9 \n\n  Three.-->`⏎⏎`- Four`, and `> One`, `> Two`,
   `> ## Four` without `Two` is `> One<!--del k3x9 \n>\n> Two-->`⏎`>`⏎`> ## Four`. Not where the
   break in front holds a setext underline, or the block in front can't hold a marker at its end
   (code, a rule, a table);
3. with the opener on the blocks' line, after the white space and quote markers that the line of
   the block after starts with too, inside the container the two share: under code in an item,
   `  <!--del k3x9 Two\n\n  -->`⏎⏎`  ## Four`.

The same three are tried where the block after the deleted ones shares their container and is
indented code (#1943): without the deleted blocks the code comes up under the block in front, and
after a list it is the last item's text in the newest view, where the first form's opener, on its
line between them, would keep it code. The second form takes it there: `> - a`, `> - b`, `> Para.`,
`>     code` without `Para.` is `> - b<!--del k3x9 \n>\n> Para.-->`⏎`>`⏎`>     code`.

Where none reads alike (the last block of an item under code, an item after it), the change is
widened (§3.12). Before, the first form was written whatever it read as. At the end of the text, a
deletion that takes the break in front of the blocks around another person's mark is read in every
order of decisions; where one reads otherwise, the unit is replaced over what the deletion covers,
which holds their mark whole (#1943): the last paragraph of the file's last item, beside their
deletion of the item's first paragraph, is `<!--sub k3x9 One\n\n- <!-\-del bbbb …-\->\n  Three.-->`
in the item, with `One` as its new text, where the deletion around their marker, once theirs was
rejected, left the author's marker alone on the item's indented line and made the list loose. A view draws the second
form as the blocks it deletes, after the block above, where the opener ends its line, a blank line
follows, and the payload starts with one.

The text deleted a key at a time comes to the same write (#1519): the last character, beside the
author's own pending deletion of the rest of the line (`- T<!--del k3x9 wo-->` and Backspace, or
Delete in front of `o`), takes that deletion in, and the two are written as the deletion of the
whole text at once, in the author's mark (`- <!--del k3x9 Two\n\n  -->`⏎`  Three.`). Before, the
own mark's opener, alone after the marker, was taken for another person's mark cut after a prefix
(#430), no fine form was written, and the list was replaced, with `Three.` out of the item in the
newest view. In a task item, Delete leaves the rest of the text on the line after the box and the
opener (`- [ ] <!--del k3x9 Tw-->`⏎`  o`): the last key is read as the deletion of the item's first
line all the same, and written as the text selected and deleted at once is (#1715). Before, it was
written as the deletion of the whole item, its marker and box with it, and the block under it left
the list.

A task item's box stays in front of the opener, alone on its line as after a bullet (§3.3), and the
next item's text, where it comes up to the box (`- [ ] <!--del k3x9 Two\n- [ ] -->`⏎`  Three`), is
on the line after it. A replacement of a task's text, or of its first block, where no edit is in
front of the box's end, starts after the box too (`- [x] <!--sub k3x9 two-->`⏎`  two`⏎`- [ ] pqa`…,
items that hold code pasted at a task's end, #2043), except over another person's mark or a
comment in the text after the box, which that replacement would hold: only where that write fails,
or isn't tried, or the edit is white space typed right after the box, does the replacement take the
box in, from the bullet's end. Tasks pasted into an empty item that is no task, after another
item, are written with the item's marker again, so that the change holds the marker and the box
stays behind it (`- one<!--sub k3x9 \n- -->`⏎`- [ ] pqa`…): an insertion after the bullet would put
its opener between the bullet and the new box, where a reader with GFM's task lists draws no
checkbox. Pasted at the start of an item after another, they are new items at the end of the
previous one, the item left as it is (`- one<!--ins k3x9--><!--split m2bd-->`⏎`- [ ] pqa`…). In a
list's first item the change would start at the list's start, and be the list's replacement: it is
written so only where no pending mark or comment is in the list, another person's or the author's
own (rejecting the paste would take her earlier words with it), and else as an insertion after the
bullet, which keeps every mark (its box is then drawn as text, #2545). The items go in at the
previous item's end only after a line of its paragraph's text; after a fence, code, a table, a
quote or a nested list, as an insertion after the bullet. Tasks that hold code, pasted into an item
that is no task in a list that holds a task, are typed as text, where the code block is refused as
before (#2545). GFM reads the box and the text on the next line as the item's, and no reader
shows that line break: the suites' oracle reads it as the space of `- [ ] Three` (§12).

**Text typed at the marker of a text that is only deleted blocks** (a table deleted with nothing else
in the file) is written after the marker, never before it: the newest view has nothing there, so
both places read alike, and after the marker the text is a paragraph of its own, below the deleted
blocks, where the editor draws them as they were (#470). Before the marker it would share the
marker's line.

**Under a setext heading,** the break in front of the deleted blocks does not go, for it holds the
heading's underline (above), and the underline is the heading's own: no marker may stand behind it
(§3.1), and a payload that held it would leave the heading's text a paragraph, in the file and once
the deletion is accepted (#372). The last blocks of a text under a setext heading are deleted
without the break in front of them, as the only block of a text is: the opener stands where the
first of them was, alone on its line, the payload is the blocks alone and the blank line above
stays (`Title⏎===⏎⏎<!--del k3x9 Last.-->`). The newest view reads the heading and a blank line
after it, accepting leaves the heading, and rejecting gives every byte back. A range that starts
behind the underline, in the blank lines under it, and goes on into the blocks starts at the first
of them, so that the blank lines stay: the underline is not what it takes. A range that takes part
of the underline, or only the blank lines under it (the join of the block below onto the heading,
which the editor refuses as well), is refused as any change in a line that is only syntax is; one
that starts at the underline or in front of it and takes all of it takes the break with it, as the
person asked. Where blocks follow the deleted ones, the break after them goes with them, even
where it is the stronger of the two, and the break in front of them stays. A deleted setext
heading goes with its underline, which is in the break after it, and so is never left to make a
heading of the block in front of it. Right under the underline, with no blank line
(`Title⏎===⏎Last.`), the line above the block takes no change, and the deletion is refused, as
under a rule or a code fence. The break reads a line of `=` or `-` in the container of the line
above it, with a blank line after it, as that line's underline, whatever the line above is: where
CommonMark makes a rule of it (under an ATX heading, a rule or a fence), the blocks under it are
deleted alone as well, as under a heading.

**Whole-block insertion** puts the opener on its own line before the first new block (§3.3) and
the closer at the end of the last one. Every inserted break inside it is a `split` with the
insertion's id; the opener never implies a break. Otherwise a block whose remaining text is all
someone's insertion would read like a whole-block insertion, and rejecting it would remove a
block that existed before.

```markdown
<!--ins v2pc-->

A new paragraph.<!--split v2pc-->

## A new heading<!--/v2pc-->
```

**There are no empty blocks.** Markdown can't store an empty paragraph, which Word can.

- A split that would leave an empty block isn't written until that block has content. Line
  breaks typed at a block boundary are plain instead: Enter at the end of a paragraph, a heading
  or the last item of a list, on a blank line, in front of the first block or at the end of the
  text writes the line breaks and no mark, where blank lines change nothing that is rendered. Typed at
  the end of a line's text, white space after the last line break is a part of them where it is no
  wider than that line's indentation: the text column of a numbered item (`   `) after its
  paragraph indented by four, as numbered steps are written, is a blank line too. Wider white
  space, or white space in front of text, which could make it code, is no part of them. The original text has them as well. That is not so inside fenced or indented code, an HTML comment
  or a raw-text HTML block, where a blank line is content (markers are not read there, so Enter is
  refused); between the items of a tight list, which a blank line makes loose; and in front of a
  wrapped line that starts with a number other than 1, which is text until a blank line makes it a
  list. There Enter is a split, or refused where a break has no form that keeps the next bullet.
  Where the original text goes on, Enter is a split: in the middle of a block, next to a pending
  split, and in front of a pending deletion of the rest of the paragraph.
- Enter at the end of the last line of a quote, which the editor types as a line break and the
  quote's `> ` (`> > ` in a quote in a quote, `  > ` in a quote in a list item), is plain too, when
  the quote ends there, with a line that has nothing on it or with the text: the new line goes on
  from the line above in its quote, as deep, and is a blank line of the quote, which changes
  nothing that is rendered either. A split can't hold it. Its break would take the blank line after
  it, and with it the line break that ends the new line, which is the one in front of the next
  block: rejecting the split would make that block a line of the quote. So is Enter at the end of
  a paragraph of a quote that a blank line of the same quote follows, as deep, as between two
  paragraphs of the quote (`> one⏎>⏎> two`): the new line stands next to that blank line, and a
  renderer reads the two as one; its markers make no list that the quote is in loose. A line of
  quote markers with no line of its quote right above it, as after a blank line, or deeper than
  the line above, opens a quote of its own, a block that a renderer shows even with nothing in it:
  it is never written plain. Whether a line is in a quote is read from the first line of its block
  down: a `>` at the start of a line in an HTML block or in code is text of that block, and where
  the quote holds an HTML block, a fence or indented code, what a blank line does there is not read
  either; there the edit is tracked as anywhere else. Only a fence or a raw block still open at the
  line is code there, and only the lines that CommonMark starts an HTML block with (a tag of a
  block element, a comment, a declaration, a tag alone on its line) are raw: a quote that holds a
  closed fenced block, or an HTML block that a blank line of the quote ended, or a `<` that is an
  autolink or a tag with text after it, is an ordinary quote, and Enter at the end of its last
  line is plain (#130). At the end of the last item of a list, Enter
  types a bullet, whose line is no blank line, and is a split.
- Backspace over line breaks that were typed plain, and nothing else, takes them out as they were
  put in, with no mark, when the blocks around them stay apart: with a blank line between them, or
  with one line break between two blocks that read the same without a blank line as with one. That
  is what the text means, not what a line looks like: the blocks from the line at the top level
  above them to the one below, read as CommonMark reads them, are the same blocks, of the same
  kinds, with the same text, in the same containers (quotes, with their lazy lines, and list items),
  and the two are not both in list items, whose list a blank line between them makes loose. A
  heading, a fence, a thematic break or a quote after a paragraph keeps apart from it; a quote after
  a lazy line of a quote goes on with that quote, and a line that only looks like a block (a fence
  whose info string has a backtick, `<!` with no comment or letter after it, a tag of its own) is a
  line of the paragraph above. As in CommonMark, only spaces and tabs make a line blank: a line of a
  no-break space, a form feed or other white space is a line of text, and a carriage return alone
  ends a line. Where a mark other than a comment is near, or the reading meets what it does not know
  (a tab, a carriage return alone, an empty item, a link reference definition, a tag alone on its
  line), it is a join, tracked, as anywhere else. Enter and then Backspace leaves the file as it
  was, and is not a join. So does Backspace over the white
  space of a blank line, but for the indentation in front of a quote marker, and over the quote
  markers of a blank line that goes on from the line above in its quote, one quote at a time: at the
  end of a quote, the quote ends a line earlier.
- Taking out a whole run of a quote's blank lines at once, in one edit, is plain too: the line
  breaks, the quote markers and the spaces of lines that have nothing else on them, at the end of
  a line of the quote's text, where the blocks around them read the same without the run as with
  it (the editor's Return in the empty paragraph at the end of a quote, a quote in a quote or in a
  list item, writes them so). Backspace over them one quote at a time is the same text. Where the
  quote goes on after the run, or the first line of it opens a quote of its own, the edit is
  tracked or refused as below. The editor types a paragraph break as its two line breaks at once;
  it is read as Enter twice is.
- Where the quote goes on after such a line, taking its quote markers out parts the quote in two,
  which a reader sees, and no marker can stand in a prefix. Where the line is the quote's only blank
  line there, that is refused. Where it is one of a run of blank lines of the same quote, as deep,
  however the run came to be (Enter at the end of a paragraph of the quote writes one, above; the
  file may have one), and text of the quote follows the run, the parted quote is a substitution of
  the break, from the end of the line above the run to the end of the first word of the line after
  it (behind a heading's `#`s), which must be a plain word for the closer to stand after. Its new
  text is the break as it now is; its old text is the break with the line taken out, which reads
  the run as one line and renders the same, so the original text loses that line, plain:
  `> one<!--sub k3x9 \n>\n> two-->⏎⏎>⏎> two<!--/k3x9-->`. Its opener, the edit and its closer are
  written around the text that stays, so that another part of the same keystroke finds its text in
  the new text, as the editor's third Enter there, which leaves the quote, takes the markers of two
  new lines at once. Backspace on the line break then gives the old text back, and the substitution
  goes (§3.6): Enter and Backspace leave the file as it was. So it goes where the new text comes to
  read as the old one with a run of the quote's blank lines read as one, as after Enter three times
  and the Backspaces, and the new text stays, plain. The quote markers of a line that opens a quote
  of its own are a block, and taking them out is a tracked deletion.
- Text typed on a blank line that has a blank line above it and below it (Enter twice, or Enter on
  a blank line) is a block of its own: a whole-block insertion, with its opener on a line of its
  own (§3.3). On the line right below a paragraph, as after one Enter, it continues that
  paragraph, as in Markdown, and is a substitution of the line break by itself and the text
  (§3.2). After a heading, which is one line, it is a block.
- A line break typed in front of markers is written after them, so that none starts the new line:
  `the <!--ins k3x9--><!--split s3vb-->\nnew` and not `the <!--split s3vb-->\n<!--ins k3x9-->new`.
  With spaces and then a marker after it, a break of one line is refused, and one with a blank
  line gives the marker a line of its own.
- Deleting all of a block's text deletes the block together with one adjacent break. The first
  block of a file, or of the body after front matter (§3.8), goes with the break after it when
  another block follows: blank lines in front of it are no break between blocks. Deleting all
  the text of a block's first line, when more lines follow, takes the line break after it, and the
  next line's text takes its place. Text that is all your own pending insertion is taken away
  instead, as in §3.6, with no block or break of the original deleted, when that leaves the
  insertion nothing, or nothing but your splits, which stay behind the text of the line above: the
  text is as it was before it was typed. The letter typed on the new item after Enter at the end of
  a list item, in one insertion with the split, leaves the new item, empty, as Enter made it; the
  letter typed on the line after a heading, or after Enter twice, a block of its own, leaves the
  line breaks that Enter wrote, with no mark. Where the blocks hold text of another person's pending
  insertion or replacement past their first character, their markers stay in the text, and the
  deletion is written in pieces around them: it takes the break in front of the blocks, with the
  first block's prefix (`- `, `> `), not the one after
  (`Before.<!--del ab12 ⏎⏎The --><!--ins k3x9--><!--del ab12 new-->…`), so that no opener starts a
  line and takes it for its own (§3.3), which would part the block in some order of deciding. It does
  so only behind a line that ends in text a marker may follow (a paragraph, a heading or an item
  with text, a table row: not a fence, a rule, a link reference definition, or an item or heading
  with no text), and not where the break after holds a setext heading's underline; a write in that
  form that reads otherwise is written without it. Elsewhere, and with no block in front, it is
  widened (§3.12) at the top level, unless it takes all the text of the body, and in a container
  the blocks are deleted as above. The other person's marks must each sit within one line (#2401,
  #2471). But where the pieces would leave a prefix that joins two blocks (a range from right after
  a heading's `#`s that reaches a later block's line, or one that ends at a quote's or an item's
  line or in its prefix), the blocks are deleted as blocks, as above, the heading with its `#`s and
  the other person's marks standing on blocks of their own, so that the next block keeps its kind
  (#2532). That form is kept only where each of the author's new marks can be accepted alone and
  rejected alone, as written and after any one decision of the other person's marks: their pending
  substitution or deletion in the heading leaves no such form (accepting the deletion would put a
  marker at the start of a line of a paragraph). There the deletion is written in pieces, as
  above, where its newest view reads as Track Changes off makes it, and is otherwise widened
  (§3.12), or refused where no unit holds it, naming the mark the blocks couldn't be decided
  around, and the editor asks to make it with Track Changes off (#2555). Pieces that keep the next
  block's prefix are not written for a range that takes all a heading's text: they would keep its
  `#`s as well, and the next block's line would be the heading's text, where the heading goes as
  a block.
- Text typed over a range that starts a line's text and holds another person's insertion or
  replacement takes the place of the range's first piece, as its replacement, and the other pieces
  are deleted (`<!--sub ab12 The -->⏎⏎X<!--/ab12--><!--ins k3x9--><!--del cd34 new-->…`): typed
  after the old text, every piece would start the line in some order of deciding (#2401). Only for
  marks within one line, and never next to an emphasis delimiter.
- A replacement that takes away all the text of such a line but keeps the line break after it, as
  an agent's `str_replace` can, asks for a line with nothing but white space on it. Where the closer
  of another person's mark stays on that line, the deletion stands there, as asked. Otherwise its
  marker would be alone on the line and take the line break for its carrier (§3.3). A line of white
  space is a blank line, so the line goes with its break when the next line has the same white
  space in front of its text, which the views read as asked; any other such replacement is refused.
- A block whose only content is pending marks may have no visible text for a while. When its last
  mark is decided and nothing is left, the block goes with its break. If that break is someone
  else's pending split, the split goes too.

**Interactions:**

- Accepting a whole-block deletion also accepts the other deletions inside that block.
- Rejecting a deletion inside a block that someone else deleted whole brings the block back: the
  break-and-prefix part of the other deletion is rejected too, and the editor says so.
- A decision leaves the view it decides toward as it is: accepting leaves the newest text,
  rejecting the original, and dismissing a highlight or deleting a thread both. When a marker that
  goes would let the text next to it be read otherwise, and no form keeps the text, the decision
  is refused (`no-legal-placement`) until the change next to it is decided. That is a `* ` that a
  marker kept from being a bullet, which the break of a split would then take, so that rejecting
  the split took text that is not its own; or a line break that would become the carrier of an
  opener (§3.3).
- Joining or deleting across a block with a pending block-format change is refused until that
  change is decided. So is deleting someone else's pending inserted break together with other
  text; the break alone is a join (above).
- **Replacing everything** (select all, type) is a substitution of everything after the prefix of
  the first block, with the old text, its breaks and the prefixes of the other blocks as payload,
  and the new text as content, each break in it a split: `# <!--sub k3x9 Title\n\nFirst para.-->New
  text<!--/k3x9-->`. The first block keeps its type, as in a deletion across blocks. Typing
  nothing makes it one deletion. Where other people's changes are in it, it is a deletion split
  around them, and an insertion after it (§3.6). Rejecting brings every byte back.
- **An agent's `str_replace` that takes the line break in front of a block and keeps that block's
  marker** (`## `, `> `, `- ` or `1. `) in the new text asks for the marker as text. A deletion
  of the break takes the marker of the block that follows it, so the marker is written again as
  text, in the same change as the break: `two<!--sub s7q7 \n\n## --> ## <!--/s7q7-->Head` reads
  `two ## Head` in the newest view. This holds for each form the edit may be written in (joined,
  whole-block or word by word). Where a change takes such a break, the newest view is checked
  against the text that was asked for (apart from white space around breaks and the numbers of a
  list); if it still reads otherwise the form is refused, and the edit when no form can be written
  (`no-legal-placement`). Edits that take no break in front of a marker are not checked this way.
- **An agent's `str_replace` next to a pending change**, anyone's, leaves it decidable. A change in
  the blocks the edit touches that could be accepted before the edit, or rejected, can be after it.
  The edit is written at the grain of its words; where that would leave a decision impossible, it is
  written as a replacement of the unit that holds the marks (§3.12); where that would too, the edit
  is refused (`no-legal-placement`) and writes nothing.

### 3.5 Atomic content

Some content can't hold markers. A change to it replaces it whole, as a substitution:

- inline: code spans, math, autolinks, footnote references, images, link destinations (link text
  takes marks), inline HTML tags, and HTML comments that aren't Redlines markers;
- blocks: fenced code blocks (R Markdown and Quarto chunks included), display math, raw-text HTML
  elements (`<script>`, `<style>`, `<textarea>`, `<pre>`, `<title>`), Quarto shortcodes
  (`{{< … >}}`) and attribute blocks (`{#fig-plot}`).

A changed code block is a whole-block substitution with the old block as payload, its backticks
escaped so knitr can't run it. The fence holds the newest code, so the document still runs.

This is rule 9. It holds for fenced code (R Markdown and Quarto chunks too), indented code, display
math (`$$x = 1$$` in a paragraph, or a line of `$$`, the math, a line of `$$`, blank lines in it
allowed) and the raw-text elements `script`, `style`, `pre`
and `textarea`, and for an edit of any kind inside the code: a letter, a line break, a deletion, a
replaced selection. The block is written as a block that starts a mark and ends one (§3.3), the
opener alone on the line before it and the closer alone on the line after it:

````markdown
Intro.

<!--sub k3x9 \x60\x60\x60js\nlet a = 1;\n\x60\x60\x60\n-->

```js
let a = 2;
```
<!--/k3x9-->
Next paragraph.
````

- The payload is the whole old block, from its fence to its closing fence (for indented code, the
  lines with their indentation), in the encoding of §2.5. Where a blank line follows the block at
  the top level, the closer stands in that blank line and the payload ends with the block's line
  break, so that both views, the accepted file and the rejected one keep as many blank lines as the
  file had; the example above is that form. Otherwise (the next line is text, or the block is in a
  quote or a list item) the closer stands alone on the line after the closing fence, with the
  container's prefix, and accepting leaves one blank line more, as any closer after a closing fence
  does (§3.3). Rejecting gives the old block back, byte for byte.
- At the end of the document the closer stands alone on the body's last line, right under the
  closing fence (or the last line of indented code), where it could not have shared that line, with
  the ledger or the file's end after it (closers of other replacements alone on their lines may stand
  between). Where the old text ends with no line break, the line break in front of the closer is its
  syntax, as after a tag alone on its line (§3.3): every view and decision takes it with the closer,
  so that the block's own last line break is the one the file keeps after the ledger, or none where
  the file had none (#2019). Where the old text ends in a line break (the file had blank lines after
  the block), the line break in front of the closer is the new text's own, as before. Any other
  closer at the end of the document (after a paragraph, a heading, an item or a table, where it could
  have shared the line, or a Return typed there) reads as it always has. A replacement written inside
  the new text of such a replacement is written as before: every order of deciding the two reads
  alike, and the newest view is the edit made with Track Changes off, but the run of line breaks at
  the file's end can differ by one with the order (known, #2318 places the inner closer). In a quote
  or a list item the
  opener stands on a line of its own with the container's prefix, and every line of the block keeps
  it.
- A fenced block with no closing fence runs to the end of its container, or of the file
  (CommonMark), so that the closer of a substitution would stand inside its code and be read as
  code. The substitution of such a block therefore writes the block with a closing fence, the
  opening fence's character and length, after the container's prefix, as the last line of the
  new text (a block whose new text already ends in a closing line, as ↓ at its end writes it, has
  that one); the payload is the old block as it was, unclosed. Accepting gives the block closed, which every reader reads as the same
  code. Typing, Backspace and Return in it, at its last line (the end of the file or of the
  container) or anywhere else in it, are written so, in a quote and in a list item, in LF and CRLF
  files alike; a following key edits the closed block in the pending substitution, as in any. A
  key whose fine write is refused in the code of such a block in a container (a fence that starts
  an item, `` - ``` ``, where the opener would follow the bullet, at any depth, in a quote or not)
  is written as the replacement of a unit around it (§3.12) whose new text closes the block the same
  way: the closing fence stands after the prefix of the container's content (two spaces in under
  `` - ``` ``, `` >   ``` `` under `` > - ``` ``), as the last line of the code. Only the fence that
  was open before the key, after it: a key that opens another fence, or ends the code, is not
  closed for it, and is refused or asked as before. Never a fence at the top level, which runs to
  the end of the file, nor a unit that reaches the ledger. Never over another person's pending
  change or comment in the unit's old text, which the replacement would fold: the rung is given up,
  and the editor asks to make the edit without tracking (as #2202). Where their pending change holds
  the unit in its new text, the block is left open and the rung is written or given up as it would
  be without the close (a fence closed there read otherwise in some order of decisions): a nested
  item's replacement is written in their change, as before #2284, and a key no rung holds is
  refused as before. A key in the fence's info
  string closes the same block. The replacement is kept only where the block that
  holds it reads as its newest view, line breaks and all (a closer on a line of its own in a tight
  item is a block of its own there); otherwise the unit around it is tried, the item's list or the
  quote that holds it (#2284). There a following key is written as one more replacement of that
  unit, around the pending one, not in it. A block whose last line is its opening fence (nothing after it
  to change) takes no such write, and a block that holds a ledger's head, a ledger that the open
  fence swallowed, neither: both are refused as code is, in the words above. A decision that gives
  an unclosed block back is never refused for it: with no ledger left after it (nothing else in
  the ledger, no comment, no setting such as `tracking` or `history`), the block comes back as it
  was, byte for byte, and the ledger goes with it; where the ledger stays (other marks pending, a
  comment thread, any setting), it would be code after an open block, so the old code is written
  with a closing fence added, the opening fence's character and length, after its indentation and
  container prefix, which every reader reads as the same code. A
  file that ends in such a block and has no ledger yet can't take a tracked change elsewhere
  either, and says so (§5.1, "Close it first").
- The code of a raw-text element is what stands between its opening tag's `>` and its closing tag
  (also on one line: `<title>Docs</title>`); of display math, what stands between its two `$$`.
  A change on a fence's line, in a tag, on a `$$` line outside the two `$$`, is not a change of the
  code, and no marker is ever written inside a block: it is written as a replacement of the block
  (§3.12), which holds the line as the edit leaves it. So is an edit that would end the block (a
  line of the code that closes the fence, `$$` or the closing tag, a line of indented code that is
  not indented, a line without the container's prefix), where the file as the edit leaves it reads
  as the same blocks in every order of decisions; where it doesn't (a closing fence that is cut, or
  one typed in, leaves the rest of the file inside a block or outside one) no unit holds it, and
  the person is asked (§3.13), in the words that were the refusal's ("This would end the code
  block it is typed in."). An edit that crosses a block's edge is an edit of the text around it and
  the block, and is written as the unit that holds both.
- Indented code that someone else's pending deletion of the blank line above it joins to the text
  above (it is code in the original text and text of that block in the newest) is written as a
  replacement of the block, which holds that deletion in its old text, as for a marker in the
  block.
- Against the `$$` of display math, at the exact start of the opening line or the exact end of the
  closing line, only line breaks are written (as the text around the block), with the prefixes of
  the container's lines when the math is in a quote (`\n>\n> `) or a list item; text typed there
  is refused. The line that Return at the end of indented code opens is no part of the block until
  something that is not white space is typed on it; then it is code, and the substitution's payload
  is the block without it.
- Under a closing fence, line breaks are written plain at the top level, in a quote and in a list
  item, in LF and CRLF files alike.
- Further keystrokes of the author in a block that their own pending insertion or substitution
  holds edit the newest code and make no mark: the pending change already holds the block, and its
  payload is still the old block. The same goes for a block inside an insertion of the author's
  that holds more than the block.
- Another person's pending insertion or substitution that holds the block is theirs to decide, and
  an edit of the block is a replacement of the block written inside it (§3.12): a second
  substitution in the new text of a first reads the same in every order of decisions. A marker in
  the block's range, in its fence or tag lines or after the closing tag on its line, is another
  person's mark that the block's replacement takes into its payload (§3.12). A block whose line
  breaks are not all the file's is given back in the file's (§8, every restored text).
- Indented code is changed this way where no marker stands in the block or in the lines between it
  and the text above it, where a change that adds or takes away a blank line would make it code in
  one view and text in the other (§2.1); where one does, the block is written as a replacement
  (§3.12) that holds the marker in its old text. Code that starts an item of a list (`- ```js`),
  and indented code in a list item or a quote, are written as the replacement of the block, with
  the container's prefix on each line, or, where the text the edit leaves no longer stands in the
  item, of the item or the list that holds it (§3.12). With Track Changes off every key works in them as in any code. `pre` and `title` (and the
  other raw-text elements) inside a quote or a list item are not read as raw text yet (#284): the
  scan finds raw text only where it starts at the left edge, so a change there is written as in
  any HTML block, and the promise that no marker goes inside them holds at the top level only. A `title` element is raw
  text like the others, where its closing tag comes before a blank line. Front matter is never
  touched by this rule (§3.8).

In HTML blocks such as `<details>` and `<div>`, markers may go in element content, including at
the start of any line but the block's first. They never go inside a tag or inside `script`,
`style`, `textarea`, `pre` or `title`, and they never add or remove blank lines inside the block.

An ordinary HTML comment is content. Inserting one is an insertion that contains it. Deleting one
is a deletion whose payload holds it, escaped: `<!--del b4rt <!-\- TODO -\->-->`.
Editing inside one is a substitution of the whole comment.

### 3.5.1 Image size and alignment

Markdown's `![alt](src "title")` has no size, so a size is written as an HTML `<img>` tag, which
GitHub and every Markdown reader that passes HTML read. In a `.md` file that is the only way
(`{width=}` there is text). In a pandoc file (`.qmd`, `.Rmd`, §9.1) the size is pandoc's attribute
block, which also keeps pandoc's Word output: `![alt](src){width=300px}`. The rule for the tag
follows; the pandoc block's is under it.

- **The first size.** An image that is given a width becomes the tag, with its attributes in this
  order: `src`, `alt` (left out when empty), `title` (when it had one), `width`, `align`. Their
  values are what the Markdown image meant (backslash escapes and character references read, the
  `<…>` of a destination with spaces taken off) written as attribute values: `&` as `&amp;`, `"` as
  `&quot;`, `<` as `&lt;`. `width` is a whole number of pixels at the theme's own text size, which
  the text size multiplies when the image is drawn, and which never makes an image wider than the
  text column. A tag that is already there keeps every attribute it has, as it wrote it, and a
  width changes where it stands. A height is taken away with a new width, so that the aspect
  follows the width.
- **The image's own size.** An image without a width is as wide as it is, or as the column when
  that is less, and never larger than its own size. Giving it its own size again takes the `width`
  away, and the tag becomes `![alt](src "title")` again **only** when nothing would be lost: its
  attributes are only `src`, `alt` and `title`, the destination has no space, parenthesis,
  backslash, ampersand, angle bracket or line break, and the alt text and the title have nothing that
  Markdown would read as more than text (no `[`, `]`, `\`, `*`, `_`, backtick, `<`, `>`, `&`, `!` or
  line break in the alt text; no `"`, `\`, `<`, `&` or line break in a title; in a table cell, no `|`
  anywhere, which is written `&#124;` in a tag). Any other tag stays a tag, without its width.
- **Alt text.** Giving an image alt text writes it between `![` and `]`, or as a tag's `alt`
  attribute (in the place it had, or after `src`), and leaves every other part of the image as it
  was. The text is one line (whitespace runs are one space); in the brackets a backslash, `[`, `]`,
  `&`, a backtick, `*`, `_` and `<` and `>` are written with a backslash in front, and in a table cell
  `|` too, so that reading the image back gives the text as it was given; in a tag the attribute rules
  above apply. An empty text takes the alt away: `![](src)`, and a tag's `alt=""` (a tag that never had one is left as it is). Under Track Changes it is
  a substitution of the whole image, like any change to an image; it is never refused.
- **Alignment.** An image alone on its line stands at the left, which is the absence of the
  attribute: it is where GitHub, Word and every other reader of Markdown draw an image that says
  nothing, so the editor, the printed page and PDF, the Word export and a copy, the Quick Look
  preview and the website's editor all draw it there (#1866). `align="center"` centers it and
  `align="right"` places it at the right; aligning it at the left takes the attribute away. An
  `align="left"` that a file already has reads as the left and is kept as written, and any other
  value is the left too. Other readers float an image with `align="left"` or `align="right"` to
  that side and do not center one with `align="center"`: a file centers an image for them by
  wrapping it, `<p align="center"><img …></p>`, which is an HTML block that every surface here
  draws centered as well. An image among words is not placed, so the Align commands are disabled
  for it, with that reason in their hint (#633), and an image has no resize handle on the side it
  is anchored to: the left, unless it is centered or at the right.
- **Track Changes.** An image is atomic content (above), and its size is its text: a new size or
  alignment is a substitution of the whole image, `![alt](src)` the old text in the payload and the
  tag the new text (or the other way round), which reads the same in every order of decisions. No
  marker goes inside the tag. Undo takes the change back as one.
- **In a pandoc file.** The attribute block is the `{` right after the image's `)`, with no space,
  up to the next `}`, with no brace, angle bracket or line break inside. It is part of the image,
  atomic content like the rest of it (§3.5): the inline scanner keeps the image's range over it in
  every file type, so that no marker goes inside it. Its `width` is read as pixels (`300`,
  `300px`) or as another size (`50%`, drawn at the image's own size); its other tokens (`#fig`,
  `.class`, `key=value`) are kept as written. The first size writes `{width=Npx}` after the
  image; a new size replaces the `width` token and takes a `height` away; giving the image its
  own size takes the `width` token away, and the block with it when no token is left. A tag that
  holds only `src`, `alt`, `title`, `width` and `height` and is given a width becomes the Markdown
  image with the block; any other tag stays a tag. Pandoc has no alignment: centering an image, or
  placing it at the right, makes it a tag with the width it had, and an image whose block holds
  more than a size (`#fig`) is not aligned, and the person is told so. A figure (an image alone on
  its line whose block has an id that starts `fig-`) is drawn centered with its caption, as Quarto
  prints a figure, and no command places it. Track Changes writes the new size as the substitution of the
  whole image, block included, which reads the same in every order of decisions.
- **A tag alone on a block's first line** is an HTML block (CommonMark's seventh kind), which runs
  on to the next blank line and reads the lines under it as raw HTML. So an image that stands alone
  on the first line of a paragraph with more lines under it is not turned into a tag as it is: the
  paragraph is parted after the image, with a blank line (the container's, in a quote), and that
  is the edit; a marker that follows the image on its line stays where it is, but for the openers
  of changes. It is asked of the parse of the changed text, read without the openers of changes
  (a split, a deletion, a replacement or an insertion) that stand after the image at the end of
  its line, so a tight list's next item, which ends the block, is not parted. Those openers go under
  the blank line, on a line of their own in the container (a quote's `> `, a list item's indent):
  `![a](b.png)<!--split k3x9-->⏎more` becomes `<img …>⏎⏎<!--split k3x9-->⏎more`. After the tag on
  its line they would make the line a paragraph, which the newest view, where the tag is alone,
  doesn't read; on a line of their own they are an HTML block that ends there, as a closer after a
  tag alone is (§3.3), and the line breaks they hold or stand before stay after them (#1332). With
  Track Changes off, a deletion's or a replacement's opener can't be left alone on a line (the
  untracked writer refuses it), and the person is told to accept or reject that change first,
  after which the image is sized. A comment's or a highlight's opener there stays where it is, and
  the file reads otherwise for now (#2022). An image that is the whole text of a setext heading
  can't be a tag on its line (the line would end the heading), and the person is
  told so. With Track Changes on, the image and the paragraph under it are written as a
  replacement of the paragraph (§3.12), which reads the same in every order of decisions.
- **Known: a lone tag in the file.** Where the tag stands alone in its paragraph (an HTML block)
  and Track Changes is on, the closer of the substitution stands after the tag on its line, so that
  micromark reads the file's tag in a `<p>` and the newest view's tag as a block: the same image,
  one paragraph's wrapper apart. The closer belongs on the next line, as it does after an HTML
  block (§3.3); the writer doesn't place it there yet, where another marker follows the closer
  on the tag's line. Where a split follows the image, the replacement stops before the split, and
  the author's own split for the parting would follow the closer on the tag's line. There the
  parting is written in the replacement's new text, and its closer starts the line of the other
  person's split: `<!--sub k3x9 ![a](b.png)-->⏎⏎<img …>⏎⏎<!--/k3x9--><!--split m2bd-->⏎more`.
  Rejecting the replacement gives the file back, and it reads alike in every order (#2005).
  Rejecting the split alone, while the replacement is pending, would start the line it joins with
  the closer, which a reader takes with the rest of the line for HTML. The closer goes to the end of
  that line instead, and the line's text into the old text as well, which then holds what the
  original view reads after the image: `<!--sub k3x9 ![a](b.png)more-->⏎⏎<img …>⏎⏎more<!--/k3x9-->`,
  which rejected gives `![a](b.png)more` and accepted `<img …>⏎⏎more`. So each decision, by either
  person, in either order, goes through (the review of #2086). Not yet where the joined line holds
  a marker: that reject is refused (#2104). Where the other person's insertion follows their
  split (`<!--split m2bd-->⏎<!--ins …-->new <!--/…-->more`), the fold would make that line an HTML
  block, and the closer stays after the tag on its line, as above. Where text follows the image on
  its line and no other person's split does (`![a](b.png)more`, given a size that parts it), only
  the author's own new split would part them, after the closer on the tag's line, and the closer
  can't start the text's line, which a reader would then take for HTML. The paragraph is written
  as one replacement (§3.12), the parting and the text in its new text:
  `<!--sub k3x9 ![a](b.png)more-->⏎⏎<img …>⏎⏎more<!--/k3x9-->` (#2105). It is kept only where
  it reads as its newest view; otherwise the first write stands. An agent's `str_replace` that
  makes this shape is written the same way, as one edit, where its words would collide or read
  otherwise (§3.11). Not yet where the text ends in a closing delimiter at the end of the document
  (`![a](b.png)*more*`): the closer then stands on a line of its own, and the newest view ends
  with one more blank line than the untracked write (#2019's cause); an agent's edit there is
  refused as before.

### 3.6 Nesting

A payload never holds a marker as HTML, because an HTML comment can't contain another: it holds it
encoded (§2.5), and where it decodes to marks, §3.12 reads them. The structure is
as flat as Word's, where a run of text is plain, inserted, deleted, or inserted and then deleted
by someone else.

**An insertion or substitution may contain other people's deletions, substitutions and format
changes.** Rejecting the insertion removes everything inside it.

```markdown
The <!--ins k3x9-->shiny <!--del b4rt very -->new <!--/k3x9-->importer
```

| Action        | Result                                                       |
| ------------- | ------------------------------------------------------------ |
| Accept `k3x9` | The insertion becomes plain text; Bo's deletion stays pending |
| Reject `k3x9` | Everything inside it goes, Bo's deletion included            |
| Accept `b4rt` | "very " is gone from Ada's still-pending insertion           |
| Reject `b4rt` | "very " is back inside Ada's insertion                       |

**Insertions never contain insertions.** Typing inside someone else's insertion splits it around
the new one; typing at its start or end goes before or after it. A mark written in several
segments repeats its kind and id in each segment. Line breaks after the last typed text go into the
second segment, behind its opener, as splits of the new text's author, so that the opener does not
start the line after them: `<!--/k3x9--><!--ins w8nn-->x<!--/w8nn--><!--ins k3x9--><!--split
p3qz-->⏎words<!--/k3x9-->`.

```markdown
The <!--ins k3x9-->shiny <!--/k3x9--><!--ins w8nn-->and fast <!--/w8nn--><!--ins k3x9-->importer<!--/k3x9-->
```

**A deletion or substitution that covers existing marks is split around them,** with one id.
Here Bo deletes a passage that contains Cy's pending deletion, and each can be decided on its own:

```markdown
Ship <!--del b4rt the old --><!--del c2zf legacy --><!--del b4rt exporter -->now.
```

**Comments and highlights** may contain any change marks and may overlap each other, because
their closing markers name their ids.

**Editing your own pending change** changes it in place, as in Word, without a new mark. Typing
at the start or the end of your own insertion extends it, and deleting all of its text removes the
insertion and its ledger entry. (The copy of a block you moved is not your insertion in this
sense: what you do in it is a change of its own, §3.14.) A deletion next to your own deletion joins
it. Deleting text and typing the same text again cancels the deletion. Deleting text from your own substitution until its
new text is its old text again removes the substitution and its ledger entry, and the old text stays
as it was, as when the text typed on the line after Enter at the end of a block is deleted again.
Text taken out of the new text of your own substitution, with no other marker in it, changes that
text where it is, line breaks and prefixes too, and nothing around it is widened, as long as some
of it stays and its closer stays behind text; where that leaves it reading as its old text with a
run of a quote's blank lines read as one line, which renders the same, it goes too, and its new
text stays, plain.
Any other edit in the new text of your own substitution (one segment, no other marker in it or mark
in its old text, no note, group or move), such as a picture aligned again (#2031), writes no
substitution of yours inside it. (Return there still writes a split of yours inside it, as in an
insertion: `<!--sub k3x9 old words-->new <!--split w8nn-->⏎⏎nice words<!--/k3x9-->`.) Where text it
writes gives the old text back, up to the line breaks around it and the blank line its closer's own
line leaves, the substitution and its ledger entry go, and the bytes are as they were before it
(text deleted back to it is the rule above). Otherwise, where it would be written as a mark of its
own, or as a wider replacement that takes yours into its old text, it is written as the one
substitution of the old text by the text it now reads, as the first edit was, with a new id; only
where that write would read otherwise is the first write kept. An edit that is refused stays
refused.
Another person's substitution is not yours: an edit in its new text is a change of yours inside
it.
Replacing text inside someone else's insertion is a substitution inside it, and deleting there is a
deletion inside it. With Track Changes off,
typed text joins no pending change, your own included (§3.10).

**Simplify markup.** When many people rewrite one sentence in turn, it can carry many small
marks. The editor's Simplify markup collapses such a region into one whole-block substitution:
the old blocks as payload and the newest blocks in the file. The marks it replaced are kept in the
ledger under `parts` (§5.4), so their authorship isn't lost. The editor never does this on its
own, because it changes what reviewers can accept piece by piece. The Word importer uses the same
form for revisions that don't map to Markdown. An agent's edit is joined as it is first written
(§3.11), which collapses nothing that was recorded.

### 3.7 Tables

A GFM table can't contain a line that isn't a row. Inserted rows were tested in simulated live
sessions and git merges. Columns, moves and header changes follow the same design but have not been
simulated live yet; every pair of operations on rows and columns by two people was decided in every
order (the pair model), and random tables with three people's operations, edits, format changes and
comments were decided in every order, against micromark 4.0.2 with GFM tables.

Text in cells takes inline marks, as anywhere else.

**What reads as a table.** The reader agrees with micromark 4.0.2 with GFM tables on the whitespace
that leads a line, a header row, the delimiter row and every row below. Leading whitespace is counted
in columns, a tab going to the next multiple of four, so a tab anywhere in it makes four columns or
more. A header row or delimiter row of four columns or more is indented code, and makes no table;
a row of four columns or more ends the table's rows. Spaces up to three, in front of any row, are no
part of its first cell. (Before this, the reader counted a tab as one character and read a delimiter
row led by a tab as a table's, where micromark reads a paragraph.)

**A table typed with Track Changes on.** The editor's Return at the end of a line of cells
(`| a | b |`) alone in a paragraph writes the table's delimiter row and an empty first row, as one
edit. Where the line is the author's own pending insertion, the two rows are written into that
insertion as its text, with no split and no mark of their own: a table is no paragraph, and its
rows are not paragraph breaks. Where the line is anything else (the file's own, or another person's),
Return there is the ordinary Return, a new paragraph, and the line stays a paragraph: with Track
Changes on only Paragraph › Table makes a table. With Track Changes off the rows are written
as typed.

**A table inserted as a whole** (Paragraph › Table with Track Changes on, and a table pasted or
moved, §3.14) is the author's pending insertion, with the paragraph break before it as a split
(§3.4). The rows are one line break apart, as text of the insertion, with no split on each: a row
that ends in a marker is no delimiter row, so a plain reader would read the file as it is, every
change pending, as a paragraph. The last row ends with the closer of the insertion:

```markdown
One.<!--ins k3x9--><!--split s1aa-->

| Name | Age |
| ---- | --- |
| Ada  | 36  |<!--/k3x9-->

Two.
```

Files written before, with a split at the end of each row (`| Name | Age |<!--split s2bb-->`), still
read: the reader and the editor's parse take a marker that ends a row as white space, as below, and
deciding them reads as before.

A marker of a split or the closer of an insertion that ends a line of a table is no cell of that
row, in the reader (`blankTrailingMarkers`: the line read with the marker as white space, the
same length) and in the editor's parse, which draws such a table as the table it becomes once the
insertion is accepted. A plain reader, micromark among them, counts the marker as one more cell,
so the file as written is no table to it until the insertion is decided; every decision reads as
a table or as nothing, as for any pending block. A rule inserted the same way (`---<!--/k3x9-->`)
is read as a rule. The closer of any other mark that ends a row's line is read the same way, so
that the text of a cell a mark ends is the text in front of the closer.

**An inserted row** carries a marker at the start of its first cell, followed by one space:

```markdown
| Fruit                     | Count |
| ------------------------- | ----- |
| Apples                    | 3     |
| <!--ins k3x9 row--> Pears | 5     |
```

- The payload `row` makes this a point form of `ins`, with no closer. An ordinary insertion opener
  never has a payload, so the two can't be confused. In an empty first cell, the marker stands
  alone but for its space: `| <!--ins … row-->  | 5 |`, written with the space the cell's width asks for
  after the marker's own.
- The marker has no position, so a text merge can't attach it to the wrong row.
- The row's own text carries no marks. Every character outside other people's marks belongs to
  the row's insertion, including text its author types later. Other people's typing, deletions
  and format changes in the row are marked as usual, and accepting one leaves its text in the row,
  still pending with the row. Typing at the start of the first cell goes after the marker and the
  one space after it, where the cell's text starts, whether it is typed right after the marker or
  in front of it: accepting the row takes the marker and that space, and a mark between the two
  would leave that space to decide otherwise in some order (#1787). Text typed right after the
  marker, in front of the cell's text, keeps a space after it, so that it reads as typed; a
  deletion or a replacement from the marker leaves the marker's space out, and that space alone
  deleted writes nothing. The same holds for a column's marker in its header cell.
- Accepting the row removes the marker; other pending marks inside stay pending. Rejecting the row
  removes it with everything in it, and a highlight with a marker in it and the other outside the
  row would be left with one: while a row is pending, a highlight is not made across rows or out
  of the table, or in front of the row's marker (the end of "Moving rows", below, has the words).
- A new header row has the marker in its first header cell. The old header becomes body row 1, and
  rejecting the insertion makes it the header again. Making an existing row the header is a move
  to the top.
- **The table's end.** Closers of insertions and splits after the closing pipe of the last row, and
  nothing else, end marks that the whole table stands in: the insertion of a moved table's copy and
  its split (§3.14), or someone's insertion of the table. A comment's or a highlight's closer there
  is the row's, as any annotation in a row is, and so is what stands in front of it. They are the
  table's end, not the last row's. A row inserted below the last one goes in front of them, in
  those marks, so that rejecting the move or the insertion takes it with the table (where a pending
  split in front of the table would strand it there, #1775, it goes after them, as below); a row
  moved there, or the last row moved up, leaves them
  at the end of the table's last line; and a row's old text (a moved or deleted row's payload) is
  the row without them, read on its own where the table is in no original view (#1517). Rows and
  columns kept as deletions below such a table would stand outside those marks: deleting or
  moving a row or a column of another person's moved or inserted table is written as a
  replacement (§3.12), which takes in a moved table's whole move (§3.14), and in a table that is
  your own pending insertion the operation is made in your text, as Track Changes off makes it.

**An inserted column** carries `<!--ins ID col-->` and one space at the start of its header cell.
Its body cells and delimiter cell carry no marks. Rejecting it removes every cell of the column and
its delimiter cell, with everything in them, other people's changes included; accepting it removes
the marker and the one space after it, whatever the cell holds. Columns inserted together share a
group, each with a marker of its own, and a cell is written for each in every row, so that a column
is the same cell in every line. Text typed in the cells of your own inserted column is part of its
insertion too, and writes no marks: rejecting the column removes it.

- A new column follows the table's style: where the rows line up it is three wide, its delimiter
  cell three dashes and its other cells blank, with the marker in the header's making it wider until
  it is accepted (the width a row's marker gives its first cell); otherwise as narrow as the table's
  narrowest column, `|  |` for a cell.
- A row with fewer cells than the header has columns is written no cell for a column beyond its last
  (GFM reads the rest as blank), and one with more keeps them where they are, past the header's
  width.
- A row with no pipe at its edges gets the pipe it needs, plain: a leading pipe in front of a new
  first column, a closing pipe after a new last cell, and a closing pipe where the last cell of a
  row without one is taken out or moved, so that the row still ends in a cell GFM reads as one.
  Rejecting does not take the pipe away: both versions have it, and they read alike.
- The marker of a row inserted and not yet decided stays in the first cell of its row, whichever
  column that is: a column put in front of it, or its first column taken out, moves the marker to
  the new first cell, and accepting or rejecting the column in any order writes the same bytes.
- The marker of a column stands in the header, so the header keeps its place while a column is
  pending: a row can't be inserted above the header, nor the header deleted or moved, and a column
  can't be inserted while the header is itself a pending inserted row, with Track Changes on or off
  ("Accept or reject the column changes in this table first." or "… the row changes …").

**What the rules below hold back is written as a replacement.** Where this section says that an
operation with Track Changes on is refused for another person's pending change, a row or column
that is pending, or a mark that has no place ("Decide it first", "Accept or reject the … changes in
this table first", a marker that can't follow), the operation is made as Track Changes off makes it
on the table as the newest view reads it, and written as the replacement of the table (§3.12), with
other people's pending changes in its old text. A paste that needs more rows or columns than the table has is written the same
way, and an operation on a table in the new text of another person's pending replacement is written
into that text (#726). So is a change of a table's rows, columns or alignment that rejecting a
pending split in front of the table would strand (#1775): a table pasted after a paragraph with
Track Changes on is an insertion with a split in front of it, and accepting the insertion and
rejecting the split joins the header to the paragraph, where the lines are no table and a row's or a
column's mark could not be decided. The operation is written at the grain of a row or a column where
rejecting the split leaves every such mark in a table, as the last row inserted below the table does. A table pasted in the middle of a paragraph has a split after it as well, whose break the table's
replacement can't hold alone (#1804): there the operation is written as the replacement of the
paragraph, the table and the paragraph after it together, with the paste in its old text. So is
an operation that would take the paragraph after such a table into a row's deletion (a row moved
from the last line, which carries the split): a tracked operation leaves the original text as it
was. The words stay for what no unit holds (a table that is the whole text, where
the closer would stand alone on its line; a marker inside an unclosed comment; a row with no
leading pipe; a header alignment while the header's row change is pending), where the person is
asked and the operation or the paste is made without tracking, as §3.13 says (the app asks; a host
with no sheet refuses), for the operations with Track Changes off (§3.10), and for the requests that have no meaning (an index outside the
table, the last row or column, a request that changes nothing).

**Deleted rows and columns** leave the table and are kept in deletions after one blank line below
it, one per line:

```markdown
| Fruit  | Count |
| ------ | ----- |
| Apples | 3     |

<!--del g5nb row=2 \| Pears \| 5 \|-->
```

- A deletion whose payload starts with `row=` or `col=` belongs to the nearest table above it.
  Without the blank line, several renderers read it as another table row, and formatters such as
  Prettier insert the blank line anyway. The block exists only while rows or columns are deleted.
- A row's payload is `row=N` and the row as written. A column's is `col=N` and its cells from top to
  bottom, delimiter cell included (so its alignment comes back), separated by `\n`: each cell as
  written between its pipes, padding included, as it reads with every pending change in it rejected,
  format changes undone as well, so that rejecting the deletion writes the cells back as they were.
  The first cell follows the one space after `N`.
- Positions count the table as written. The header is row 0 and body rows count from 1; neither
  the delimiter row nor deleted rows count. Columns count from 1. A deletion names the position
  the row or column takes when restored. The serializer rewrites positions whenever the table
  changes, and several deletions at one position keep their order.
- **Rule 3, deleting a row with Track Changes on.** Another person's pending changes stay theirs. A
  row with another person's pending change in it, and a row that is another person's pending
  insertion or move, can't be deleted as a row of fine marks, which their decisions would leave
  reading otherwise: the deletion is a replacement of the table (§3.12), with their change in its
  old text, as it was. Your own
  pending row is removed outright, as rejecting it would, and your own pending changes in a row you
  delete fold into the deletion, which keeps the row as it reads with them rejected, as deleting your
  own insertion removes it. Deleting your own moved row removes the row at its new place and leaves
  the old place a plain deletion. With Track Changes off the row goes as text, and what was pending in
  it goes with it.
- **Rule 4, comments in a deleted row.** A comment wholly in a row that is deleted with Track
  Changes on, every marker of it in the text of the row's cells, stays in the deletion, its markers
  in the payload in the payload's encoding (§2.5), as another person's mark stays in a replacement's
  old text (§3.12), and read by the same rule, with the limits it gives for a table:
  `<!--del k3x9 row=2 \| <!-\-cmt c9qf-\->Pears<!-\-/c9qf-\-> \| 5 \|-->`. While the deletion is
  pending, the comment keeps its range: the original view reads the row with the comment on its
  words, as the file before the deletion did, and the newest view has no row, so the comment is on
  deleted text there, as a comment over a pending deletion of words is (§4, #1376). The rule
  below is applied when the deletion is decided, not when it is made (#1475):
  - **Rejecting the deletion** writes the row back from the payload, the comment's markers with it:
    the file before the deletion, byte for byte, the comment on its words.
  - **Accepting it** makes the comment a point comment, where the rule below puts one, with the
    thread's `quote`, so that its note can say what it was on. Where the row after it, in the order
    the review view shows the rows, is itself a deleted row that waits (a deletion line at the same
    position, after this one, that is not the kept copy of a move), the point goes in that
    deletion's payload, at the start of the text of its first cell; for a row that comes back last,
    or one whose next row has no pipe at its start (whose first cell can't take a marker), where
    the row before it is such a deletion, at the end of the text of its last cell. Rejecting
    that deletion then writes the point back where accepting the first one after it would have put
    it, and accepting it passes the point on by the same rule.
  - **Every order** of the deletion's decision and the other decisions in the table reads alike
    (micromark 4.0.2): a decision of another change takes the comment's markers with the row,
    as it takes the rest of the payload. Deleted rows next to one another put the point in the
    same place in every order: with rows 2 and 3 deleted and the comment in row 2, accepting 2 and
    rejecting 3 puts it at the start of row 3, in either order, and accepting both puts it in the
    row that stands after them, in either order. Where the row next to the deleted one is another
    person's inserted row, deciding that row first moves the point with it, as this rule moves a
    comment of any row that leaves, and the words read alike in every order.
  - **Beside a pending move** the place would depend on whether the move is decided first: the row
    that now stands after the deleted one leaves or comes back with the move's decision. So a table
    with a pending move of rows or columns keeps no comment in a deletion: deleting a row there
    makes the comment a point at once, as with Track Changes off (below); and a move made in a
    table whose deletions keep comments makes each of them a point, where accepting its deletion
    would put it now, in the same write as the move. A highlight has no point, and stays kept.
  - **Which comments stay.** Only one with every marker in the text of the row's cells, in a table
    with no pending move (above). One with a
    part outside the row (in another row, or after the row's closing pipe,
    `| 1 | <!--cmt c-->2 |<!--/c-->`), one whose opener stands at the end of the row above (a row
    with no pipe at its start, below), and one whose markers a backtick or a `<!--` elsewhere in the
    row would take into code or a comment once the row is a payload, are not kept: the rule below
    applies to them when the row is deleted, as with Track Changes off.
  - A file written by this rule and opened by a reader made before it (#1475) shows the thread as
    detached (`orphan-thread`) and the markers as the row's text in the original view; rejecting
    the deletion there writes the row back with the markers, which is the file before the
    deletion, and accepting it leaves the thread detached, as a thread whose text was deleted is
    without a point.
  - Resolving the thread keeps its markers in the payload; deleting it takes them out, as it takes
    them out of the text. A reply, a like or an edit of the thread touches no marker.
  - **A highlight wholly in the row** stays in the deletion the same way, its markers in the payload
    (`<!-\-hl h4kz-\->Pears<!-\-/h4kz-\->`), and is on deleted text while the deletion is pending.
    Rejecting the deletion gives it back on its words, byte for byte. Accepting the deletion takes
    it away with the row, and its ledger entry with it: a highlight has no point form, so there is
    nothing for it to become. Dismissing the highlight while the deletion is pending takes its
    markers out of the payload, as deleting a thread does.

  A comment in a row that leaves the table otherwise (the row deleted with Track Changes off, a
  tracked deletion accepted, or another person's pending row rejected; a moved row does not leave:
  it goes back with its comments, "Moving rows", below) becomes a point comment at the start of
  the text of the first cell of the row below, or at the end
  of the text of the last cell of the row above for the last row (and where the row below has no
  pipe at its start, which could not hold the marker, there too). A point at the end of a cell's text
  that ends in an unescaped backslash goes in front of the backslash, since after it the backslash
  would escape the marker and the file would read otherwise than its newest view: the comment moves
  by one character, and nothing is escaped or added (#476; an escaped backslash, an even run of them,
  stays in front of the point). A comment that starts a row with no pipe at its start has its
  opener at the end of the row above, after its text and any closing pipe (below); where the
  comment is all in rows that leave, and the row above stays, that opener is the first of those
  rows', and goes with them: the comment becomes a point where the rule puts one, and the opener is
  taken off the row above. Before, it stayed there with the closer written in front of it, which
  hid it after a closing pipe, and the deletion was refused (#295). A comment with a part that stays
  loses only the part in the row, and one with an end in the row keeps its other end, the end that
  left standing where the point goes. That holds for a row deleted with Track Changes on too, at
  once: a payload holds a mark's opener and closer together or neither (§3.12), so the end in the
  row is moved when the row is deleted, and rejecting the deletion gives the row back without it. A
  highlight has no point form: where a comment would become a point (the row deleted with Track
  Changes off, a tracked deletion accepted, another person's pending row rejected), a highlight
  goes, and so does, at once, one that a tracked deletion can't keep in its payload because a part
  of it is outside the row.
- **Rules 3 and 4 for columns.** A column with another person's pending change in it, and a column
  that is another person's pending insertion or move, is deleted as a replacement of the table
  (§3.12), with their change in its old text; it can be moved, and its changes travel with it. Your own
  pending column is removed outright, deleting your own moved column removes the column at its new
  place and leaves the old place a plain deletion, and your own pending changes in a column you
  delete fold into the deletion. A comment wholly in a cell of a column that is deleted with Track
  Changes on, every marker of it in that cell's text, stays in the deletion, in that cell's text in
  the payload, encoded, and keeps its range while the deletion is pending, as in a row (rule 4):
  `<!--del k3x9 col=2  <!-\-cmt c9qf-\->Count<!-\-/c9qf-\-> \n -\-\-\-\- \n 3     \n 5     -->`.
  Rejecting the deletion writes the column back with the comment's markers, byte for byte where
  the table's rows start and end in a pipe (a column comes back with one at the end of every row, and
  the first column with one at the start); accepting
  it makes the comment a point comment, as below, with its thread's `quote`; every order of the
  decisions reads alike. As in a row, where the column after it (or, for the last, the one before
  it) is a deleted column that waits at the same position, the point goes in that deletion's
  payload, in its cell of the same row, so that deleted columns next to one another put the point
  in the same place in every order. A comment over two cells of the column, or with a marker
  outside the column's cell, is not kept, and becomes a point at once, and so does one in a table
  with a pending move, as in a row (a move made beside a kept one makes it a point in the same
  write). A highlight wholly in a cell of the column stays in the payload the same
  way, comes back when the deletion is rejected, and goes when it is accepted, having no point form
  (rule 4). A comment in a column that leaves the table otherwise (deleted with Track
  Changes off, a tracked deletion accepted, another person's pending column rejected), and the end
  in the column of one with a part outside it (at once, tracked or not, as in a row),
  becomes a point comment at the start of the text of the cell after it in the same row, or at the
  end of the text of the cell before it for the last column (in front of the mark of an alignment
  change that ends that cell, rule 5, and in front of an unescaped backslash that ends the text, as
  for a row); a comment in a moved column moves with it, both ways. A
  comment that starts above the table, on a line of its own because a marker can't
  start the line of a header without a leading pipe, and ends in a column that moves or is deleted,
  would leave its end without its start: the operation with Track Changes on is a replacement of the
  table, which takes the comment's blocks into the unit (§3.12). Another column of the table, and the
  operation with Track Changes off, are written as they were. A table keeps at least one column:
  the operation that deletes the last one is refused ("Delete the table instead."). A decision that
  leaves a table with no column of its original is not (#477): when every column that is left is a
  pending insertion, the table reads as inserted whole, with nothing as its original (the original
  view has no table, and no view throws), and rejecting the last inserted column takes the table
  away, with the blank line after it; a comment in it stays as a point where the table was. Where the
  original column is a pending deletion, rejecting the last inserted column is the deletion of the
  whole table (rule 6) in the mark of that deletion, with the original table as its payload:
  accepting it gives no table, rejecting it the original, as deciding the column's deletion does, in
  either order. Another change pending in the table (a row inserted, moved or deleted, an alignment
  change) stays pending in the payload of that deletion (§3.12), as in the deletion of a table that
  holds another person's changes, and is decided there by its id. Where no unit holds the table with
  those changes in it (it is the whole text, and the closer of a replacement would stand alone), the
  decision is widened to the table's changes, which are all rejected with it. With several deleted columns (maybe
  by different people) no one deletion can carry the table, since accepting it would decide the
  others'; the decision is widened to the table's columns, and rejecting the last inserted column
  rejects those deletions too, which brings the table back with its columns. Nothing is refused, and
  the order of decisions makes no difference (#891). With Track Changes off the columns go from the original as well, so the last column
  that is not pending can't be taken out ("Accept or reject the column changes in this table
  first.").
- **Rule 6, deleting the table.** This is what the operation writes; an edit that merely covers the
  table is §3.4's ordinary deletion and is held to none of these bullets. A table that goes whole
  is a deletion of a block (§3.4): one deletion, in front of the block after the table, or behind
  the block before it when the table ends the text. Its payload is the table as it reads with your
  own pending changes rejected, and its comments are left out. The rule that a table keeps a row is
  for deleting rows: the whole table may go.
  - **Another person's pending changes stay theirs.** The deletion's payload holds the table with
    them in it (§3.12), and so for a row or column that is another person's pending insertion or
    move, or that holds their pending change: the operation is a replacement of the table where its
    fine form is not sound. That is a change in a cell, an inserted or moved row or column, a row or
    column deleted and kept below the table, an alignment change, and a pending change whose text
    holds the table. Comments and highlights are no changes. The operations that rules 2, 3 and 5
    held back ("Decide it first": rows, columns and alignment beside another person's pending
    change) are replacements of the table in the same way, and so is a format change in a cell that
    another person's change holds (`widenedCellFormat`). What no unit holds (a table that is the
    whole text, where the closer would stand alone on its line; a marker inside an unclosed
    comment; a table with a row that has no leading pipe) is refused, in the words it was.
  - **Your own fold into the deletion,** as rejecting them would. A row or column you inserted is
    removed outright, rows and columns you deleted or moved are in the payload as they were, and
    your alignment change is undone. The deletion lines the table kept go with it, and their ledger
    entries. A table that is part of the text of your own pending insertion is taken out of that
    text, with no deletion; when it was all of the text, the insertion goes. A change of yours that
    can't be undone with the table, as a format change that a later edit altered, is refused in the
    same words.
  - **Comments become point comments where the table was,** as in a row that leaves (rule 4): at the
    start of the text of the block after the table, or, where that block can hold no marker, at the
    end of the text of the block before it. A comment with a part that stays loses only the part in
    the table. A highlight has no point form and goes. A comment is a mark in the payload, and one
    that crosses the table's edge takes the block it crosses into the unit (§3.12).
  - **Where the deletion's marker has no place.** The marker stands in front of the block after the
    table, or behind the block before it when the table ends the text. It can't stand in front of a
    code fence, which it would unread, it can't end a code block or a rule, and it can't follow a
    table that starts right under the line above it, with no blank line between, or a heading with
    closing `#`s or attributes (`## Head ##`, `## Head {#intro}`), which takes no change at its end.
    In these shapes the deletion is not refused: it is written as the replacement of a larger unit
    (§3.12), the table with the line above it or the block beside it, that holds the table's old text,
    and it reads alike in every order of decisions (#726). Between indented code above and below
    the table, the unit is the table with both code blocks, which the newest view reads as one code
    block, as with Track Changes off (#1675). Another person's pending change in the
    table is taken into the old text, as above. Only where no unit holds it is the person asked
    (§3.13).
  - **With Track Changes off** the table goes as text, with the changes in it, its deletion lines
    and their ledger entries, and the blank lines after it (the break before it, when nothing
    follows). Its comments become points as above. A comment that has no place so, or runs out of
    the table, keeps a point where the text was, as it does for any text that goes (§3.10).
  - Every order of decisions reads the same, judged against micromark 4.0.2. The newest view has no
    table, and the original has the table as it read with your own changes rejected. Rejecting the
    deletion writes the payload back, and decides nothing else.
- **Order and positions.** The deletion lines are kept in the order of their positions, those at one
  position in the order the rows had. A row is written back at its position when its deletion is
  rejected, in front of the row that is at that position then; the deletions at the same position
  that come after it move down with the rows below it, so that every order of decisions writes the
  rows in the order they had. Deleting a row at index N takes the positions above N up by one;
  writing one at N, inserted, restored or moved, takes those above N, and those of a row at N whose
  line comes after it, down by one. A moved row's deletion counts the table with the row at its new
  place in it, so that taking that row away and writing the deletion back puts the row where it was.
- **Moving rows.** A row (or rows) moved to a boundary of the table (0 above the header, up to the
  number of rows below the last) is written there as the row, in its current text, with the in-row
  marker `<!--ins ID row-->`, and kept below the table as `<!--del ID2 row=N …-->` at its old place
  (the row as it reads with every pending change in it rejected, comments left out); the ledger
  links the two with `move`, each entry naming the other, and rows moved together share a `group`.
  Another person's pending changes in the row travel with it, and so do comments, and what is typed in
  it afterwards, by anyone, is a change like any other, because the row at its new place is a move and
  no row of its own (typing in your own new row is part of the row's insertion, §3.7 above); their pending
  insertion or move can't be moved. A row that is your own pending insertion is moved plainly. A row
  moved to the top is the new header, the delimiter row following it in every state. Accepting a move
  takes the marker and the deletion line away; rejecting it moves the row itself back, with what was
  typed in it since and its comments, and takes the deletion line away. Either half decides both.
  Accepting a change in the moved row (another person's typing, say) writes the kept copy again, as the
  row now reads with the changes still pending in it rejected, so that the original view, and the row
  that rejecting the move gives back, hold the accepted text: the typing travels with the row, either
  half rejects, and accepting the typing and rejecting the move read the same in either order (#475), also when the same decision accepts another move (#890).
  A comment or a highlight in the row goes with it: a range in a cell, a range across two cells or a
  point. At the new place it stands in the row where it stood. Rejecting the move gives the row back
  with it, in the same place, and nothing of it stays behind. The kept copy below the table holds
  none of it (a comment is no change and travels with the moved row; only the deletion of a row or a
  column that is not moved keeps one in its payload, rule 4). A highlight that runs across
  rows, made before the move, is decided the same way: its end in the moving row goes with the row,
  and its other end stays where it is.
  A row with no pipe at its start (a table without outer pipes) is written at its new place with a
  plain `| ` in front of its marker, as an inserted row is, and its deletion keeps the row with the
  same pipe: the pipe is no change, both versions have it, and rejecting the move gives the row back
  at its place reading as it did, whatever has been typed, commented or decided in it since (a mark
  at the start of the row could not stand there without the pipe). A move is never refused once it is made, and
  two kinds are refused when it is made. A row that would be the header, moved to the top, must have
  as many cells as the header has columns ("This row has a different number of cells than the
  header, so the table would stop reading as a table. Make its cells match the header first."),
  tracked or not; a table whose header has another number of cells than its delimiter row is no
  table. A comment that runs from one row of the table into another (and one that starts above the
  table and ends in the header) is carried through a move of rows, as a highlight across rows is: its
  end in the moving row goes with the row, its other end stays where it is, and rejecting the move
  gives the row back with it (#295). Where it can't be carried so that every order of decisions reads
  alike, the move is written as a replacement of the whole table (§3.12), whose old text holds the
  rows as they were: where the move would put the comment's end in front of its start, and for a comment
  that starts a row with no pipe at its start, whose opener is parked at the end of the row above (below).
  And with Track Changes on, a comment that is made while rows are moved or inserted and pending, and
  runs from one row of the table into another, or a
  highlight that would leave one row for another or the table (below), is first widened: its start is taken
  to the text of a row above that is not pending, its end to one below, or past the table to the
  line of text before or after it, so that no decision of a row takes a marker away (§3.12, #726).
  Where no such place holds the markers of a comment made while rows are moved (a row moved to the
  header's place, in a table with no text around it), the comment is anchored inside one row, as
  the old refusal asked ("Decide the move first, or comment inside one row."): on the part of the
  range in the row it starts in, or else in the row it ends in, or in a row between (#1601). Only a
  range that holds no text of any row (pipes and the delimiter row alone) is still refused, naming
  the person who moved the rows. A move of rows made over a comment already in the file that crosses
  rows, where it can't be carried, is refused, naming the comment's author ("Bo Chen's comment runs from one row of this table into the next.
  Delete or resolve it first, or turn off Track Changes."). A comment that starts a row with no pipe
  at its start has its opener at the end of the row above, so it crosses the line break, and moving
  rows beside it could be accepted but not rejected, which is why the move is then a replacement of the
  table (above). For the same reason, adding such a comment in a
  table with a row move pending is anchored inside one row where it can be (above), and else refused,
  naming the person who moved the rows. A highlight is
  refused more widely, as deciding a row takes away or moves the markers in it and a highlight has
  no point form to be left as (a comment becomes one): in a table with a row inserted or moved and
  pending, adding a highlight whose markers are in different rows, or one in a row, or among the
  deleted rows kept under the table, and the other outside it, is refused, naming the person whose
  change it is ("Ada Lovelace's change of rows in this table is pending, and this highlight would
  run from one row into the next, or out of the table. Decide the change first, or highlight
  inside one row."). Highlighting the first cell of a row with no pipe at its start is refused in
  the same table, which puts the opener at the end of the row above, in words that say so, as
  "inside one row" would not help ("... this highlight would start at the end of the row above, as a
  row with no pipe at its start can't hold a marker at its start. Decide the change first, or
  start the highlight after the first cell of the row."). So is one that would start in front of
  the mark of a pending row, at the start of its first cell, or between the mark and the space
  after it, which hides the mark from the table ("... this highlight would start at the very start
  of the first cell of a row that is inserted or moved, where the mark of the row is. Decide the
  change first, or start the highlight at the text of the row."). A highlight inside one row, from the
  text of a cell on, and one over the whole table, from the text before it to the text after it,
  are made, and every decision of the rows is possible with them there. Deleting the header is
  refused in the same two cases (the row that would be the header has another number of cells, or a
  comment's marker after its closing pipe is a cell too many), tracked or not. A
  text merge that took the moved row away leaves only the deletion, which is an ordinary deleted
  row.
- **Moving columns.** A column (or columns) moved to a boundary of the table (0 before the first
  column, up to the number of columns) is written there with its cells as they are now, the header's
  carrying the marker `<!--ins ID col-->`, and kept below the table as `<!--del ID2 col=N …-->` at
  its old place (the column as it reads with every pending change in it rejected); the ledger links
  the two with `move`, each naming the other, and columns moved together share a group. N counts the
  table with the column at its new place in it, so that taking that column away and writing the
  deletion back puts it where it was. Accepting a move takes the marker and the deletion line away;
  rejecting it moves the column itself back, with what was typed in it since and its comments, and
  takes the deletion line away. Either half decides both. Another person's pending changes travel
  with a moved column; their pending insertion or move can't be moved. A column that is your own
  pending insertion is moved plainly. A column deleted or moved in a table with a row shorter than the
  header is made after the cells the short rows lack are written, plain, as typing into a cell a
  row lacks writes them (below): both versions have the pipes, and GFM reads a missing cell and an
  empty one alike, so every order of decisions reads as before. Where a short row is the copy of a
  pending row move, or ends in a marker, its cells are not written (the kept copy would not have
  them, or they would stand outside the change the marker ends): a column it lacks can't be deleted
  (with Track Changes on) or moved ("A row of this table has fewer cells than its header. Fill it in
  first."), and Track Changes writes the operation as a replacement of the table (§3.12). **With Track Changes off, an edit in a cell
  of a pending move's copy (a moved column or a moved row) is written in both halves of the move:**
  the cell at its new place, and the same cell in the kept copy below the table, escaped as the
  payload is. A plain edit changes both views as it says, and the original reads the cell at the old
  place from the kept copy; so accepting the move keeps the text at the new place, rejecting gives
  it back at the old place, and the original view has it. The move is not decided for the person,
  and the key is not refused. If the edit can't be written into both halves so that the move can
  still be decided either way, it is refused: "Bo Chen's move of this column is pending. Decide it
  first, or turn on Track Changes."
- **The header.** A row inserted above the header is the new header, with the marker in its first
  cell, and the old header the first body row; deleting the header makes the first body row the
  header; the delimiter row follows the first row in every state.
- A table keeps at least one row. Deleting the last one, or rejecting the insertion of the last
  one, is refused.
- A text merge can leave a deletion's position stale, so that rejecting it would restore the row in
  the wrong place, although no text is lost. The merge driver recomputes positions (§7.4).

**Other table rules:**

- **Rule 7, a row's outer pipes.** Rows that hold markers have a leading `|` (an alignment change's
  mark excepted: it ends a cell and never starts a line). When a marker has to stand at the start
  of a row that has none, because a change begins in its first cell, the editor writes a plain `| `
  in front of it first, in both versions, so that nothing reads differently. This holds for a row
  with no pipe at all too (the first under the delimiter row, say). A format change in a row
  without one is still refused.
  The same is written when an edit takes all the text of the first cell of a row that has no leading
  pipe, or of the last cell of one that has no trailing pipe (a deletion, tracked or not): the pipe
  beside the cell would become the row's outer pipe, the row would have a cell less, a header one
  too few for the delimiter row, and the table would be none. The editor writes `| ` in front of the
  first cell or ` |` after the last, plain, in both versions, and the table reads as it did with the
  cell empty, in every order of decisions. An edit that takes only part of the text, or replaces it,
  writes nothing.
  The mark of an alignment change that ends the last cell of a header is no text of that cell: in a
  header with no closing pipe, a deletion of all the text writes that pipe, after the mark, at the
  line's end. A header of one cell that holds the mark is looked at as well: a deletion of all the
  text of its cell writes the outer pipe it lacks, plain, in both versions: `| ` in front of the
  cell if it has no leading pipe, ` |` after the mark if it has no closing pipe (an indented header
  gets one leading pipe, not two). So the mark never starts a line, and the header is a header once
  the change is accepted.
  The other markers that stay in a cell are no text either: a comment's marker, and another person's
  pending insertion or deletion (the text of a pending deletion is not in the newest view). A deletion
  that takes all the other text of the last cell of a header with no closing pipe writes that pipe
  beside them, and so does one in the only cell of a header (any header of one cell, not only one that
  holds an alignment change's mark); a body row that is a lone pipe stands for its empty cell and takes
  no pipe (#428).
  A decision never writes a closing pipe: it restores or accepts exactly (docs/hardening.md: all
  rejected gives the original byte for byte), so a hand-made header with no closing pipe that is one
  cell short of its delimiter row once the author's insertion that is all the text of its last cell
  is rejected reads as no table again, as the file did before the insertion. The editor never writes
  that file: a key that empties the cell writes the pipe (above), so the header it leaves is not
  one cell short in either version (#428).
- **A comment's or a highlight's markers in a table with a change pending** stand where no decision
  of that change becomes impossible (#376, #396). A marker after the closing pipe of a header is a
  cell too many, so the end goes in front of the pipe (and in front of a delimiter run that the
  marker would split). When the range as asked would leave a decision of a pending row or column
  change refused (a marker in a stretch that the decision takes out, in front of a column's mark, or
  by a deletion's line below the table), the nearest range whose ends stand elsewhere is written; when
  none does, the range as asked. A comment whose closer stands in a row that a decision takes out,
  while its opener stands in another row, takes its closer to the point where the row was, as its
  opener does.
- **A cell is one line.** Text in a row never holds an unescaped `|` or a line break: a pipe in
  a cell is written `\|`, a line break `<br>`. Text typed into one cell (an edit whose old text lies
  between the pipes of one cell of the header or a body row, and takes none of them) is written so,
  with Track Changes on and off, as the editor writes what goes into a cell: `a|b` typed in `Apples`
  gives `App<!--ins k3x9-->a\|b<!--/k3x9-->les`, and a line break `<br>`. In an item of a list
  written as HTML in a cell (`<ul><li>…</li></ul>`, design §5.8), the editor writes a new item as
  `</li><li>`, and joins two by deleting it: cell text with no pipe and no line break, inserted and
  deleted as any text is, as `<br>` is. A pipe that a backslash in front of it escapes already is
  left. Any other edit that changes a table's lines or the unescaped
  pipes in them, so that it would add a cell, take one away or split a row (a pipe or a line break
  deleted, a line break after a row's closing pipe), is refused: "In a table, write a pipe as \| and
  a line break as <br>." An agent's `str_replace` is held to the rule as it asks: a pipe or a line
  break it writes in a row is a cell or a row it means to make, and is refused in those words, not
  written as text. An edit over the whole table is a change of a block, not of its cells, and is not
  held to this: a deletion of a whole table is the block deletion of §3.4 (rule 6 above), and the
  table is the marker's payload. A row whose cells are all dashes is a row like any
  other; with Track Changes on, only the delimiter row takes no change. With it off, a plain edit
  of the delimiter row is written as any plain edit is (held to the same rule of one line, and it
  can unmake the table, as an edit of any line can unmake what it is). With Track Changes on, a key
  is never written with a pipe or a line break of a row in a change that its author did not type.
  Where the only way to keep a backslash or an underscore apart from a marker beside it would be to
  write the pipe at the edge of a cell again, in a change of its own (a cell with no space between
  its text and its pipe, next to a marker such as a comment point), the key is written as a
  replacement of the table (§3.12): the old table, with its pending marks, is the old text, so every
  order of decisions reads the row alike. Only where no unit holds the replacement is the key refused,
  in the words "This key can't be written here with Track Changes on: it would have to rewrite a
  pipe or a line break of the table next to a pending change, and Markdown would read the row
  otherwise in some order of decisions. Accept or reject the change next to it first, or turn off
  Track Changes." A cell with a space after its text and a closing pipe after that takes the key
  as typed. A row with no closing pipe may refuse it, in these words or in those of §3.1 (rules 4
  and 5).
- **A cell a row lacks.** GFM reads a row with fewer cells than the header as having blank cells
  after its last. The file has no text for them, so there is no place in it to type. Typing into one
  writes the pipes it needs first, plain: both versions have them, as in rule 7, so nothing reads
  differently. It then writes the text as typing in any cell is written, an insertion with Track
  Changes on and plain text with it off. The operation `fillCells` (a row, a column and the text)
  writes both.
  - **The pipes and the text** go after the row's last character. A row with a closing pipe gets
    ` |` for each cell in between and then ` text |`: under a header of three columns, `| 1 |`
    becomes `| 1 | | x |` for an `x` in the third. A row with no closing pipe gets the pipes between
    its cells and none at the end: `| 1 | 2` becomes `| 1 | 2 | x`. A row that is one `|` has one
    empty cell, and an `x` in its first missing cell makes it `| | x`.
  - **With Track Changes on** the `x` is the insertion. Rejecting it leaves `| 1 | |  |`, which
    reads as the row did, in every order of decisions.
  - **With no text** the operation writes the pipes alone, so that the cell is there to put a caret
    in, and every row then ends in a closing pipe: `| 1 | 2` becomes `| 1 | 2 |  |`. The editor
    does this when an input method starts to compose in the cell.
  - **Refused:** a pipe or a line break in the text, as in any cell; a column the table
    lacks ("That part of the table is no longer there."); a cell the row has is written as nothing,
    with no message; the header, and a row the
    table lacks ("That row is no longer there.").
  - **A row at the new place of a move that is not yet decided** (the row with the
    `<!--ins ID row-->` mark, whose old place is kept below the table) would get the pipes in that
    half of the move only, and rejecting the move would give back a row that reads otherwise. So
    the pipes are written in both halves, plain, with Track Changes on or off and by anyone: in the
    row, and in the payload of the deletion that keeps its old place (`row=1 \| 1 \|` becomes
    `row=1 \| 1 \|  \|`). They read alike in both versions, as in rule 7, so a caret put in the
    cell writes no mark. With Track Changes off the text is a plain edit, written in both halves
    of the move as any plain edit there is (Moving columns, above). With Track Changes on the text
    is an insertion in the row alone, which rejecting the move would take away: the table is
    written as a replacement (§3.12), with the move in its old text, for its mover and for anyone
    else, at the end of the file as above another block (#1983). The replacement ends at the
    table's last deletion line: a block after it, past a blank line, is no part of the table, and
    stays out of the old text (#2124).
- The serializer keeps a table's padding style and never re-pads rows it didn't change, so diffs
  stay small.
- An alignment change is a point mark in the header row (`align=SPEC`, rule 5 below). The block
  format change around the table is the form that other tools write.
- A moved row or column is written at its new place with the in-row marker, and as a deletion at
  its old place. The ledger links the two with `move`.
- Below a table, the deletion lines come first, in their order, then the closers of marks that end
  with the table, then a deleted last block or a split, on its own line (§3.4). A row inserted
  below the last row goes above all of them, at the end of that row.
- A new row follows the table's style: padded to line up where every row of the table is, `| a | b |`
  otherwise, with as many empty cells as the header and a leading pipe (rule 7). Nothing else is
  re-padded.
- **Aligning columns (rule 5).** A column's alignment is the colons in its cell of the delimiter row.
  A tracked change of it is one `fmt` mark with no closer, `align=SPEC`, at the end of the text of
  the header row's last cell. `SPEC` is the old delimiter row as written, as a value (§2.6: a space
  is `\x20`, a pipe `\|`), and the delimiter row holds the new alignment. An agent's replacement
  that changes only the delimiter row is not an alignment change: it is refused, with a change
  pending or not ("Changes on a line made only of formatting symbols can't be tracked."). The mark is the table's,
  not its last column's: here Count is centered, and the mark ends the cell of Price, the last
  column.

  ```markdown
  | Fruit  | Count | Price<!--fmt k3x9 align=\|\x20:-\-\-\-\-\x20\|\x20-\-\-\-\-\x20\|\x20-\-\-\-:\x20\|--> |
  | :----- | :---: | ----: |
  | Apples | 3     | 1.20  |
  ```

  - **Where the mark stands.** After the text of the cell and any marks that end it (a comment's
    closer, an insertion's), in front of the cell's padding and its closing pipe; at the line's end
    in a header with no trailing pipe, any spaces after the text staying after the mark; after the
    first space of an empty last cell. No space is added: a space between the text and the mark
    would not come back when the mark is decided.
  - **How it is read.** An `align=` opener is this mark when its value is a delimiter row (cells of
    dashes with a colon at either end, parted by pipes) and no other marker of its id is in the
    file. With a closer it is the range form (below); any other `align=` opener with no closer
    (opened twice, or with a value that is no delimiter row) is an unclosed mark, with a warning,
    and its marker stays text. The text of the mark's cell stops in front of it, as the text of a
    row's first cell starts after the marker of an inserted row, so typing, comments and selections
    stand in front of it. A mark with anything but white space after it in its cell (text, another
    marker) is part of the text, and so is a space between the text and the mark. A reader finds
    the mark in any row of the table, which a text merge can leave it in, and decides it all the
    same. A table whose rows line up once the mark is cut out is padded: the mark is no part of its
    row's width.
  - The new delimiter row is the old one with the colons of the columns changed: each cell as wide
    as it was (a cell of one dash grows by the colons), left `:--`, center `:-:`, right `--:`, none
    all dashes. The cells of columns not changed are not touched.
  - **Deciding it.** Accepting removes the mark. Rejecting writes `SPEC` back as the delimiter row
    and removes the mark. Neither decision changes a byte outside the table's first two lines (a
    mark that a merge left in a body row is cut out of that row), and none touches a line break.
    It is decided after the table's other marks, its columns and the moves of its rows, each on the
    text the ones before leave, so that every order of decisions writes the same bytes. A mark
    whose table has other columns than `SPEC` has, and a mark that no table holds, can be accepted
    and not rejected: "This alignment change can't be rejected: the table has changed since.
    Accept it, or fix the table in Plain."
  - **One change per table.** The author's own pending alignment change is changed in place, the
    mark staying where it is, and is taken away, with its old row written back as it was, when the
    new alignments are the old ones. Another person's pending alignment change refuses yours: "Bo
    Chen's alignment change is pending. Decide it first." A request that changes nothing is
    refused: "The columns are already aligned that way." A merge can leave two alignment changes in
    one table. Each is read and decided as a change of its own: accepting it takes its mark away,
    and rejecting it writes its `SPEC` as the delimiter row.
  - **The header keeps its place while the change is pending,** as it does while a column is,
    because its row holds the mark. A tracked alignment change is refused while the header is
    itself a pending row change (a row inserted above it or moved to the top, or the header deleted
    or moved away): "Accept or reject the row changes in this table first." A row operation that
    touches the header is refused while an alignment change is pending, tracked or not: inserting
    a row above the header, deleting it, moving it, moving a row to the top ("Accept or reject the
    alignment change in this table first."). An agent's edit of the table that does one of these is
    refused the same, and so is one that renames every cell of the header, which reads as the
    header deleted and another row put in. A row operation that leaves the header where it is is
    allowed beside the change, and a tracked alignment change beside it. A plain alignment change
    writes no mark, and is allowed beside any of them.
  - **Alignment and column changes don't mix with Track Changes on,** because `SPEC` keeps the
    whole old delimiter row, a cell for each column the table had, while a deleted or moved column
    keeps its own delimiter cell in its payload: a change of the columns would leave `SPEC` a cell
    short or long in some order of decisions. A tracked alignment change is refused while a column
    is pending insertion, deletion or move ("Accept or reject the column changes in this table
    first."), and every tracked column operation while an alignment change is pending ("Accept or
    reject the alignment change in this table first.").
  - **With Track Changes off** the delimiter row is changed as it says and no mark is written. It is
    allowed beside a pending column change, and the other places that keep the cell are changed too,
    so that a plain edit changes both views (§3.10): the old row of a pending alignment change (so
    that rejecting it keeps what was done, and the change goes when its old and new alignments are
    the same), and the kept copy of a column that is a pending move's, in both halves of the move.
    - A plain edit in a cell of the new rows of a table's replacement (a `sub` whose old text is the
      table's old rows, as a pending alignment change writes it) is written in the same cell of the
      old rows, in the payload, as well as in the text, so that it belongs to both views. The cell is
      found by its place in the row, and the edit by the text and the runs of format syntax
      (`*`, `_`, `~`) around it, not by offsets, since the two cells may differ in syntax alone. It
      is alerted where no old cell corresponds: the delimiter row, a cell with a marker in it, a
      cell that the replacement added or rewrote beyond format syntax, rows that are not as many in
      both copies, text typed that would cut a cell (a pipe, a backtick, a backslash, `<`, a line
      break), and a deletion that takes only part of the syntax of a pair. An edit across rows is no
      edit in a cell, and is written as any other.
    - A plain column operation beside a pending alignment change does to `SPEC` what it does to the
      table's own rows: a deleted column's cell goes, a new column's cell is the delimiter cell it
      has in the table, a moved column's cell moves with it. The mark, with its value written
      again, ends the header's last cell wherever that is afterwards, and a change whose old and new
      alignments are then the same goes, with its entry in the ledger. Rejecting the change then
      writes the original's row for the columns the table has, and the original view reads as the
      operation done to the original (§3.10).
    - The operation is refused ("Accept or reject the alignment change in this table first.") while
      a column is pending too, when `SPEC` has not the table's columns, when the table has a second
      alignment change, which a merge can leave, and beside the range form that another tool wrote.
    - The mark is held to what every edit beside it is held to (below), where the operation writes
      it at the end of another cell than the one it stood in: the operation is refused, in the words
      of those edits, when the mark would be read otherwise there, as written or in some order of
      deciding the changes pending in that cell (a backslash that a rejected deletion brings back in
      front of it, say), and, where more than two changes are pending in that cell, in words that
      name them: "Decide the changes in the cell that would end this table's header first, then
      change its columns."
    - The operation is refused too when the file it would make does not read the change or its
      entry in the ledger. The scan pairs backticks, and the halves of a raw comment, across the
      cells and the rows of a table, so a column that goes or moves can put the mark inside code or
      a comment. The words are those of any change that an edit would hide there ("This edit would
      hide other changes in code or an HTML comment, where they would no longer be read. Accept or
      reject them first, or edit the source in Plain with Track Changes off."; deleting columns says
      "This decision would hide other changes in code or an HTML comment, where they would no longer
      be read. Decide the changes next to it first.", as it does beside any other change).
  - A table keeps its alignment when its columns are inserted (a new column has none), deleted or
    moved: the delimiter cell travels with the column, and a deleted column keeps its own in its
    payload, as above.
  - **Where a marker can't follow.** A tracked alignment change is refused when the end of the
    header's last cell would make Markdown read the mark, or the text in front of it, otherwise.
    That is so after an odd run of backslashes, which would escape the mark's `<`; where §3.1
    allows no marker; next to an underscore (`_b_`, `b_`; §3.1, rule 5); and after a run of `*` or
    `_` that follows punctuation (a full stop, or the `>` that ends a marker) and whose reading the
    mark changes. The mark starts with `<`, which Markdown counts as punctuation, so a run that
    closes an emphasis can then open one too, and the rule of three keeps it from closing an
    earlier run, as in `**a .*`. Ends that Markdown reads alike with the mark are written: `b\\`,
    `*b*`, `b*`, `**b**`, a code span, `[b](c)`, a bare URL, `b~~`, `<b>`, `&amp;`. The words: "A
    marker can't go at the end of this table's header, where Markdown would read it otherwise.
    Change the end of its last cell first, then align." With Track Changes off no mark is written,
    and none of this applies.

    The end of the cell is looked at as it reads with every other change of the file rejected as
    well, which brings back what a deletion or a replacement at its end took out. It is looked at
    in every state that deciding the changes in the cell leaves, one at a time in any order: in
    each, the mark must be read where it stands, its table must be found, and accepting and
    rejecting it must be possible. A decision of another change that the file refuses with the
    mark and allows without it counts as a state that refuses the mark. Up to two other changes in
    the cell are looked at so; with more, the change is refused: "Decide the changes in the last
    cell of this table's header first, then align."

    A mark that the scan would not read as a change is refused too, in the words above: an unclosed
    `<!--` in the cell, or a backtick that the scan pairs with one in another cell, would take it
    into a comment or code.
  - **Edits beside the mark.** What is typed, deleted, replaced, commented or formatted at the end
    of the header's last cell lands in front of the mark, tracked or not, and every order of
    decisions reads alike: `Price<!--ins c2dd-->x<!--/c2dd--><!--fmt k3x9 …-->`. An agent's
    replacement of the text of the cell does the same, and an edit that covers the mark is refused,
    in words, or leaves it pending. So the mark ends the text of its cell, but for a tracked `_` or
    `\` typed at the end of the cell, which is written after the mark, with the cell's padding taken
    out and written again with it, in changes of their own, and for an agent's replacement of all
    the text of the cell by text that ends in a backslash or in blanks, whose insertion is written
    after the mark the same way. That is so where the cell has a space after its text and a closing
    pipe after that; a row with no closing pipe may refuse the key (see "A cell is one line"). The
    mark is read and decided there all the same.

    An edit is refused, in words that name the change, where it would leave the mark, or the text
    in front of it, read otherwise than it was: a plain backslash typed, or left by a deletion,
    right in front of the mark; a delimiter run that then ends the text in front of it and whose
    reading the mark changes (a `*` typed after `**a .`, a deletion that leaves `**a .*` there); a
    comment whose closer would stand between a letter and a run that the mark follows. The words:
    "Bo Chen's alignment change is at the end of this cell, where this edit would make Markdown read
    it, or the text before it, otherwise. Decide it first."

    An edit in the cell that the mark ends, while the cell holds another change besides the mark, is
    held to the walk of every order that the writer of the mark makes (above). It is refused, with
    the same words, where some order of deciding the changes in the cell would leave the mark read
    otherwise or a decision refused, which the file did not have before the edit. An edit that
    would leave more than two other changes in the cell, where it held two or fewer, is refused:
    "Ada Lovelace's alignment change is at the end of this cell, and this edit would leave more
    changes pending in it than can be looked at together. Decide some of them first." A tracked `_`
    or `\` typed there counts as two changes, as it is written. A cell that held more already,
    which a merge can leave, and a state that was unsound before the edit are not refused for what
    was there.

    Nothing is written below the table, so no tracked edit under it, or anywhere outside the mark's
    cell, is refused for the point, and every single decision is possible in every order, which the
    pair model and the random suites hold the format to.
  - **A text merge can leave an alignment change and a column change pending together,** which no
    operation writes. Deciding the columns keeps the mark at the end of the header's last cell,
    whichever column that is afterwards. Rejecting a column so that another cell becomes the last
    (an inserted or moved column that the mark ends, a deleted or moved one written back after it)
    writes the mark at the end of the text of that cell, after the marks that end that text and in
    front of its padding and its closing pipe (which is written after it, plain, where the header
    has none). A cell that stays the last keeps it where it stands, and one that stops being the
    last has it taken off. A mark that a merge left in a row below the header stays at the end of
    its own row's last cell.

    A decision of the columns never rewrites `SPEC`: it is the old row, a cell for each column the
    table had. Rejecting the alignment change is refused while the table has other columns than
    `SPEC` has (the words of "Deciding it", above), and, with a column pending, where writing the
    old row back would change the original text ("This decision would change the original text,
    because a marker that goes lets the text next to it be read otherwise. Decide the changes next
    to it first."). Accepting it is always possible.

    A decision of the columns that would carry the mark to a cell where a backtick, or the half of
    a raw comment, that the scan pairs with another in the table would hide it, is refused as every
    decision is that would hide a change ("This decision would hide other changes in code or an
    HTML comment, where they would no longer be read. Decide the changes next to it first."). It
    is possible once the alignment change is accepted: until then Reject All is refused, and Accept
    All works.
  - **The range form** is a block format change around the table, `align=SPEC`. Other tools write
    it, and Redlines writes only the point. Its opener stands alone on the line before the table,
    with the blank line after it (§3.3), and its closer after one blank line below the table and
    its deletion lines, in front of the closers that stand there already:

    ```markdown
    <!--fmt k3x9 align=\|\x20:-\-\-\-\-\x20\|\x20-\-\-\-\-\x20\|-->

    | Fruit  | Count |
    | :----- | :---: |
    | Apples | 3     |

    <!--del w8nn row=2 \| Pears \| 5 \|-->

    <!--/k3x9-->
    ```

    It is read, shown (§8) and decided as the point is, but for the markers that go with it:
    accepting takes the markers away, the opener with its line break and blank line (§3.3) and the
    closer with the line break and blank line before it, so that nothing else changes; rejecting
    writes `SPEC` back as the delimiter row, so that every byte is as it was. Its own author's
    change is changed in place and keeps its form. A column operation, tracked or not, and a row
    operation on the header are refused while it is pending ("Accept or reject the alignment
    change in this table first."). An opener whose closer is gone is a point that no table holds:
    it can be accepted and not rejected (above).
    - **Edits under the table.** While the range form is pending, a tracked edit on the lines
      between the table's last line (its deletion lines and the closers included) and the first
      character of the next block is refused, in words that name the person: "Bo Chen's alignment
      change to the table above is pending. Decide it first, or turn off Track Changes." The closer
      stands on a line of its own there, and a mark of an edit that shared its line would read
      otherwise in some order of decisions. An edit at the end of the last row is the cell's, and
      an edit further into the next block is its own; neither is refused, nor is any edit with
      Track Changes off. Every single decision of such a file is possible in every order, which the
      pair model and the random suites hold the format to.
- **Rows and columns don't change together,** because a deleted row keeps its cells as written and a
  deleted column its cells top to bottom, so a change on the other axis while it is pending would
  leave it the wrong number of cells. With Track Changes on, a pending change allows:

  | Pending in the table      | Allowed                                           |
  | ------------------------- | ------------------------------------------------- |
  | Rows inserted             | Any row change; inserting columns                 |
  | Rows deleted or moved     | Any row change                                    |
  | Columns inserted          | Any column change; inserting rows                 |
  | Columns deleted or moved  | Any column change                                 |
  | An alignment change       | Any row change that leaves the header where it is |

  Anything else is refused, and the refusal says what to decide first: "Accept or reject the column
  changes in this table first." (or the row changes, or the alignment change). Deleting or moving a
  row is a row change that keeps the row as written, so it is refused with a column pending
  insertion too (rejecting the column would leave the kept row a cell too long). With Track Changes
  off the same pairs are refused where a pending deletion or move would be left the wrong number of
  cells, and the table allows what it allows with Track Changes on otherwise, except that a pending
  alignment change allows column changes too (rule 5 above). The same holds for columns: deleting
  or moving a column with a row inserted is refused with Track Changes on (the kept column would
  lack a cell for the row), and any column change with a row deleted or moved is refused, tracked
  or not ("Accept or reject the row changes in this table first."). With an alignment change pending, a
  tracked column change is refused, and a plain one while a column is pending too, and so is a row
  change that touches the header, tracked or not ("Accept or reject the alignment change in this
  table first."). A tracked alignment change is allowed with any row pending but a change of the
  header, and with a column pending never; one with Track Changes off is allowed with any of them
  (rule 5 above). Decisions are made on the lines of the table in this order: the other marks, then
  the columns, then the moves of rows, then the alignment change, each on the text the ones before
  leave.
- **Cells apart.** A format change confined to the text of one cell is checked against the marks in
  that cell, and not against the marks of the other cells (§2.6, rule 5's count and the check of every
  order). GFM cuts a row into cells at the pipes that no backslash escapes before it reads any inline
  syntax: emphasis, a code span, a link and a bit of HTML can't reach from one cell into another, and
  a `|` inside a code span still ends a cell. The markers of a mark never hold such a pipe (a payload
  writes it as `\|`, §2.6), so a mark that lies wholly in one cell's text, accepted or rejected,
  can't change how any other cell reads, in any order of decisions. What a change in a cell has to
  show is therefore about the cell's marks: that every order of deciding them reads as it would
  without the change, and that rejecting it gives back the bytes. The marks of other cells stay
  pending, the same in the file with the change and in the file without it, and so do those that
  lie in the header row; a mark that crosses a pipe, or lies outside the table, is not apart. The
  table's own marks, the rows and columns pending, the moves and an alignment change, are decided in
  their own tiers (the other marks, then the columns, then the moves of rows, then the alignment
  change, each on the text the ones before leave, as above) and still take part in the check, and a
  decision is still held to the view with the pending moves accepted (the check of a decision in a
  moved row). Where none of them is pending in the table, the lines checked are its header row, its
  delimiter row and the cell's row, which read as they do among any rows, so that the cost of a
  change in a cell does not grow with the table. Two things follow for what a person does. Bold or
  italic over a rectangle of cells (a column, or the whole table) is one change group, a mark for
  each cell, each checked on its own, and any number of cells is no more than that many small
  checks. And a cell that holds another person's change, or is in their inserted or moved row,
  can't be formatted until that is decided, as a paragraph can't, and the refusal says so of the
  cell and the person ("Bo Chen's insertion is in the cell in row 3, column 2. Accept or reject it
  first, then format the cell."); a change in another cell of the row does not matter. The mark of
  an alignment change is one of the marks of the last cell of the header, which it ends, and is
  decided in its own tier. It does not keep that cell from being formatted: its decisions only
  take it away and write the delimiter row, so they can't change how the cell's syntax reads, and
  bold over that cell is made beside it, in front of it. A row without a leading pipe takes no
  format change (the cells of such a row are cut by the line's start, which a mark could change).
  The pair model, a suite of random rectangles over tables with other people's marks, pending rows
  and columns and alignment changes (every order of decisions, judged against micromark 4.0.2), and
  the cases of a pipe in a code span, a cell that is only a marker, CRLF and a table without outer
  pipes hold the format to this.
- A deleted last block, or a split right after a table, goes on its own line below the table,
  after the row and column deletions.
- **An agent's `str_replace` over a table.** When the old and the new text hold the same table, with
  the text around it as it was, the two are compared as tables: rows are matched by their text, so
  an added row is a row insertion (with its cells), a removed one a deletion and a reordered one a
  move, and a row that stays with some cells changed gets word-by-word marks in them, all one group.
  An edit of cells alone is written as any edit in cells is. A replacement that changes rows and
  columns together is refused: "Make the row changes now and leave the column changes until the
  person has decided them." Tables of the same height are compared by their columns in the same way:
  a column added to every row is a column insertion (with its text, which is part of the insertion),
  one taken from every row a deletion, and columns of the same text in another order a move; the
  cells that changed in a column that stays get word-by-word marks. Tables of the same size whose
  columns are not all the same as before are compared by cells.
- Any other structural change is a substitution of the whole table. GFM tables have no merged
  cells.
- Pandoc's `markdown` reader gives a pipe table relative column widths once a line is longer than
  its column limit (72 by default). A marker adds about 20 characters to its row (an alignment
  change's mark holds the old delimiter row: about 20 for each column of its table), so marked
  rows can trigger it. Only the widths change.

The design comes from simulation. An earlier form put an insertion in every cell of a new row.
It lost rows in 9.2% of simulated live table sessions, because its marks broke as soon as someone
else typed in the row. A marker below the table with a row number fixed that, but went stale in
text merges. The in-row marker lost no rows and merges as well as the per-cell form
([tables](research/tables.md), [collaboration](research/collaboration.md)).

### 3.8 Front matter

YAML front matter must come first in R Markdown, Quarto and Jekyll, so nothing goes before it,
inside it, or on its closing line. A change to it has no marker. The ledger records it under
`frontmatter`, one entry per changed key with the old value (§5.4). An edit there with Track
Changes on is made after the alert of §3.13, and leaves no mark. The commands for a comment and a
highlight are disabled in front matter, with the reason in their hint.

Line breaks put at the end of the closing line, such as the empty paragraph Enter opens there, are
the body's, and are written plain; anything else typed there with Track Changes on is asked about
first (§3.13), and made without tracking if the person says so.

The body starts on the line after the closing line, and is read as a file of its own: that line is
the first line of a file, with no line in front of it, and no change takes the line break that ends
the closing line, whether a blank line follows the front matter or not. A mark that starts the
first block puts its opener where §3.3 puts it at the start of a file: in front of a paragraph or a
heading, alone on the line before it with a blank line after it, which is between the closing line
and the block where the block starts right under it; after the bullet of a list item, or the `> `
of a quote. A comment on the first word of a post that starts right under its front matter:

```markdown
---
title: Notes
---
<!--cmt c8d2-->

First<!--/c8d2--> words of the text.
```

The opener takes its line break and blank line with it when the mark is decided, which gives back
the bytes, so the closing line stays as it is in every state, and Pandoc, Quarto, Jekyll and Hugo
read the same front matter. As on the first line of a file, a change inside the prefix of the first
line (`- `, `> `, `##`) is refused (§3.4), a deletion of the whole first block takes the break after
it and never one in front, and the first block changes type as a block at the start of a file does
(§2.6). A reader that doesn't know front matter shows it as text, and reads a closing `...` and the
line under it as one paragraph, which such an opener parts.

Front matter is YAML, not Markdown, and is read as YAML only. A line in it that a Markdown block
would start with, such as a fence or an HTML tag in a block scalar (`description: |` and then a
line of three backticks, or `<div>`), starts no block, and a code span in it ends there: the body
is read from its first line, as a file is, whatever the front matter holds. That goes for HTML
comments too: front matter ends at its closing line, and a `<!--` in it that is not closed before
that line stays inside it, so that it hides nothing in the body, as it does for pandoc, Quarto and
GitHub, which end the front matter at its closing line. A marker that someone
wrote in front matter by hand, which no edit does, is still found there, and reads as it did.

### 3.9 One form per state

The serializer always writes the same bytes for the same state:

- adjacent deletions by the same author in one editing burst merge into one mark;
- a change that covers whole blocks uses the block forms of §3.4;
- whole-block insertions use own-line markers.
- a row inserted into a table is written in the row form of §3.7, in the table's padding style, and
  a column in the column form, a cell in every row, in the same style;
- text typed in a row its author inserted is written plain: it is part of the row's insertion, and
  has no mark of its own (§3.7);
- an alignment change is written as the point of §3.7, one mark with no closer at the end of the
  header row's last cell, and never as the range around the table. Other tools write that range,
  and it is read as it is, with no warning.
- a deletion of all the text of a bold, italic, strikethrough or code span takes its delimiters
  too, so that no `****` or empty code span is left (#584): `**<!--del k3x9 word-->**` is written
  `<!--del k3x9 **word**-->`. Only where that text stands whole in the file, insertions aside
  (`standsWhole` in `emptied-formats.ts`): where another person's pending deletion or another mark's
  marker is in it, or a mark reaches out of it, the format isn't empty in every order of decisions,
  and the delimiters stay as text. The editor's write and the library's ask the same test.

The parser accepts the other valid forms, and warns.

### 3.10 Editing with Track Changes off

With Track Changes off, an edit is an edit of the text itself, as a direct edit is in Word. It
makes no mark and records nobody, and the original text changes with the newest. Typing, pasting,
cutting, Enter, Backspace, Delete, typing over a selection and dropping text all follow these rules.
In a file with full history, such an edit is an `edit` event (§6.2).

**Typed text is never part of a pending change,** anyone's, the editing person's own included.

- At the edge of an insertion or a substitution, it goes outside the mark: after the closer, and
  before the opener. At the start of a substitution's new text, that is in front of its old text,
  as with Track Changes on (§3.6).
- In the middle of an insertion's or a substitution's new text, it splits the mark in two around
  the new text. The part before it keeps the id, and the old text of a substitution. The part after
  it is a new mark of the same kind with a new id (§2.3), and its ledger entry is a copy of the
  first part's: author, time, `note` and `group`, but not `move` or `parts`. A thread about the
  change (`about`) stays with the first part. The second part of a substitution has no old text.
  Typing `fast ` into Ada's `<!--ins k3x9-->new importer<!--/k3x9-->` before "importer" gives

  ```markdown
  We will ship the <!--ins k3x9-->new <!--/k3x9-->fast <!--ins w8nn-->importer<!--/w8nn--> in April.
  ```

  with `w8nn: {by: ada, at: 2026-10-13T22:30Z}` in the ledger, the time of `k3x9`.
- A blank line typed in an insertion splits it the same way, and the second part opens the new
  block on a line of its own (§3.3). Where the first part would end at the start of the block after
  the break of a split inside the mark, it ends in front of the split instead, and the split and its
  break belong to neither part: `Para one.<!--/k3x9--><!--split s3vb-->⏎⏎X<!--ins w8nn-->Para two.`
  Where nothing of the insertion stands before the split, there is no first part: the split stands
  alone, and the part after the typed text keeps the insertion's id. Typing `Q` at the start of the
  item that Ada's tracked Return began, `- <!--ins k3x9--><!--split s3vb-->⏎- x<!--/k3x9-->apples`,
  gives `- <!--split s3vb-->⏎- Q<!--ins k3x9-->x<!--/k3x9-->apples` (#2461).
- A delimiter (`*`, `_`, `~`) typed beside the marker of a comment or a highlight, which are no
  changes to decide, goes where it is typed, and the marker is moved across the run where it stands
  between the delimiter and its neighbour, so that micromark reads the file as it reads the newest
  view (`foo*<!--hl k3x9-->bar<!--/k3x9-->` typed `*` at the end gives
  `foo<!--hl k3x9-->*bar*<!--/k3x9-->`); the range of the comment or highlight takes the run in or
  leaves it out (#1140). Only a marker on the line of the edit is moved, and only across a run that
  holds a character the edit typed, or a run that the edit stands right against on its outer side:
  a letter typed in front of `**` whose inner side holds a comment's opener, which the `|` before it
  let open, would leave the run between a letter and the marker, where it can't open, so the opener
  goes in front of the run (`|**<!--cmt k3x9-->b**<!--/k3x9-->|` typed `é` after the `|` gives
  `|é<!--cmt k3x9-->**b**<!--/k3x9-->|`, #1757). A delimiter typed in the next list item, or in a
  table's separator row, leaves the marker as it was.
- Text typed next to a pending deletion goes where it is typed, before or after the deleted text,
  which the editor shows. A deletion that is all of a block (a paragraph, a heading, a list of one
  item, a quote) is an opener alone on its line, whose carrier takes the blank line after it
  (§3.3), and the newest view has no block there: text typed at its opener, on either side of the
  deleted text and with no line break in it, goes behind the opener and its carrier, at the start
  of the next block's text (`Before.⏎⏎<!--del k3x9 pw-->⏎⏎After.`, `x` typed after `pw`, gives
  `Before.⏎⏎<!--del k3x9 pw-->⏎⏎xAfter.`): past an item's marker and a task's box, a heading's
  `#`s and a quote's `>`s, where the block's text starts with a letter or a digit. White space typed there
  is left out, as at an item's text (§3.2): no view shows it. In front of the opener the text would
  end the carrier's reach and join the blocks, and rejecting the deletion would bring its text back
  in the block after (#2547). Text with a line break in it, and text before anything else (a fence,
  a table, a rule, HTML, indented code, a callout's `[!NOTE]`, a footnote or a link definition,
  `$$`, a div's `:::`, or text that starts with other syntax), is still written in front of the
  opener, which joins them (#2565). Text is never typed between a split and its break: it goes in front of
  the split. Text typed further into the break, on the blank line of a paragraph break, would part
  the break, which rejecting the split could then read otherwise: the edit is refused until the
  split is decided, or made with Track Changes on (§3.4), where your own split is typed again with
  the text. A line break typed there is a blank line more, as in plain text.
- Comments and highlights mark text and change none. Their range takes typed text as it takes any
  text: text typed in it, or at its end, is in it, and text typed at its start is not (§4). Text
  typed in a format change takes the formatting around it. None of them is split.
- A line break is not text of a range, and no marker may start a line (§3.2). Typed text that starts
  with a line break goes after a closer, so that the closer still ends its line; text that ends with
  one, as Enter's does (with the next item's bullet in a list), goes after a closer, an opener or a
  point comment, which would otherwise start the new line or stand on it alone. Enter at the end of
  a commented line gives `note<!--/c8d2-->⏎⏎Next.`, and Enter in front of a comment
  `One <!--cmt c8d2-->⏎two<!--/c8d2-->`; text that starts with a line break and goes on stays in
  front of an opener.

**Deleted text is gone for good,** with what was pending about it, as when a deletion is accepted.
A deletion of all the text of a wrapped line takes the same range as with Track Changes on (§3.2): the
line and the line break in front of it, with the prefix of the line and the spaces or the backslash
that end the line above it. Left in, the empty line would be a paragraph break (#427). The one
exception is all the body of an alert (the lines under its `[!TYPE]` line), deleted from the start
of the text: the line stays with its quote marker, an empty quote line, as every view reads it
(#1112), and the callout keeps its type line and a body line.

- A mark whose text is all deleted goes, with its ledger entry: an insertion, a highlight or a
  format change with nothing left in it, and a split whose break is deleted. A mark that keeps some
  of its text keeps the rest. An insertion that still holds another person's change keeps it, and
  stays.
- A pending deletion whose marker is in the deleted text goes, its old text with it. So does the
  old text of a substitution whose opener is in the deleted text; what is left of its new text stays
  new, as a substitution with no old text.
- A substitution whose new text is all deleted, and not its opener, keeps its old text as a
  deletion with the same id and ledger entry.
- A comment whose range is all deleted becomes a point comment where the text was (§4), and keeps
  its thread. A point comment in the deleted text stays, where the text was.

**Typing over a selection** deletes it and types the new text where the deleted text started: text
typed over all the text of a comment's range is in the range, and text typed over the end of an
insertion goes after it.

**Both views change as the plain edit says.** The newest text is the plain edit of the newest text.
The original text is the same edit of the original text, where the edit is in text that both have:
typed text is in both views, and deleted text that both had is gone from both. Typed text stands in
the original where it was typed, at the place of the mark it was typed in or beside. Deleted new
text was never in the original, and old text deleted with its marker goes from it.

**What has no legal form is refused,** and the file is left as it was. (In the app, an edit that
can't be made without changing the pending changes around it is asked about instead, and made after
the person agrees, as §3.13 says; the refusal is what a host without a sheet, and an agent, get.) Typed text must not leave a
marker where §3.1 to §3.3 allow none, and some edits have no form that keeps it out of a mark: a
single line break typed in front of an insertion or in one, after which a marker of the insertion
would start a wrapped line; text typed at the start of a wrapped line in an insertion, whose closer
would start the line; text typed inside a link, an image or a code span in an insertion; taking out
the blank line between the breaks of two splits, which would leave them side by side (§3.4). Such an
edit, and one that would leave a marker at the start of a line or alone on it, is refused with the
error code `no-legal-placement`; one that would hide other changes in code or an HTML comment, with
`would-hide-marks`. The refusal says what can't be done, names the change in the way ("Bo Chen's
insertion"), and the way around: accepting or rejecting that change first, or, where that is
allowed, making the edit with Track Changes on, which writes it as a change of its own. Two line
breaks side by side are refused with Track Changes on too, so that refusal offers only the first. A
backslash typed, or left by a deletion, right in front of a marker, which would escape it, is
refused with Track Changes off, as it is with it on (§3.1, rule 4), in words that name the change
("A backslash can't stand right in front of the marker of Bo Chen's insertion while Track Changes
is off: other Markdown readers would show the marker as text. Decide Bo Chen's insertion first, or
turn on Track Changes."). An emphasis delimiter (`*`, `_` or `~`) taken out or typed in a paragraph
that holds marks is held to the same reading: where the fine write would make a file that micromark
reads otherwise than its newest view (a marker between a `*` and the text it flanks, as in Bo's
pending `**1**` after a `1` when one `*` is deleted, #265), it is refused with `no-legal-placement`,
and the editor answers with the question of §3.13 (accepting the pending changes in the unit, then
making the edit). That holds only where the smallest unit that holds the edit has a change to accept (§3.13);
beside a comment or a highlight alone the edit is written as it is. In Plain, with Track Changes off, the editor edits the source as written,
markers included.

**Tables.** Inserting rows into a table with Track Changes off writes plain rows, with no marker and
no ledger entry, in the table's padding style (§3.7), and is refused where a pending column deletion
or move would be left the wrong number of cells (the table of §3.7). Deleting and moving rows with
it off takes them out and writes them again as text; what was pending in a deleted row goes, a
moved row's changes go with it, and deleting the row at the new place of a pending move removes the
move's deletion too. Text typed in a row or a column
that is pending insertion is part of that insertion, as §3.7 says, so it goes if the row or column is
rejected: the original has no cell to put it in, and so §3.10's rule that typed text is never part
of a pending change does not hold there.

Aligning columns with Track Changes off changes the delimiter row as it says and writes no mark.
It changes the old row of a pending alignment change the same, so that rejecting the change keeps
what was done, and the change goes when its old and new alignments are the same. Inserting,
deleting and moving columns beside a pending alignment change does to that old row what it does
to the table's delimiter row, so that both views change as the plain operation says (§3.7, rule
5). Text typed at the end of the header's last cell goes in front of the mark of a pending
alignment change.

The ledger is written only when an entry comes or goes. Otherwise it is left as it is, in whatever
form it has, and even when it can't be read.

### 3.11 Changes from a new text

An agent's `str_replace` gives the old text and the new text, not the keystrokes between them
(design §8.3), and the library works out the changes. It compares the two piece by piece, a piece
being a word (a run of letters, digits, combining marks and `_`), a run of white space or one other
character; the pieces that agree at both ends are left out, and the rest is matched as the longest
run of pieces the two texts share. That leaves changes, each a stretch of the old text and the new
text that takes its place. A comparison of more than 4,000,000 pairs of pieces is one change, from
the first piece that differs to the last. Then:

1. **Changes close together are one.** Two changes in one block, with unchanged text between them,
   become one change when that text has no more words than either change has: a change counts the
   words it takes out or the words it puts in, whichever are more, so the text has at most as many
   words as the smaller of the two, and a tie joins; a change of white space only (an unwrapped line
   break) counts for nothing, and joins as far as the change on its other side allows, while two
   of them join over no word. The unchanged text must be plain (below), and
   neither change may reach into a line's prefix (indentation, `>`, a bullet or a number, a box, a
   heading's `#`s; an insertion reaches the character it stands before). The unchanged text then
   belongs to both the old and the new text of the change, and the change counts the words it took
   in. This repeats from the first change on until no two changes can be joined.
2. **A block rewritten is replaced whole.** When rule 1 is done and fewer than half of a block's
   words are left unchanged, in the block as it was and in the block as it becomes alike (each has
   at least one word, and the words that a join took in count as changed, not as left), the
   unchanged text that is left is plain, and every line prefix in the block's old text, as the edit
   quotes it (indentation, `>`s, an item's own marker), comes back unchanged in its new text, line
   by line (the new text may have more lines; a line it lacks was a continuation line like the
   others), the block's changes become one substitution of all of it. Prefixes are no syntax in the
   text that is left, and the first line's own prefix stays out of the substitution. A prefix that
   would change (a list number, a marker, a quote's depth) keeps the block from being replaced
   whole. The substitution is written in the forms of §3.3:
   its opener after a heading's `#`s, after a list item's bullet with the text on the next line,
   after a quote's `> `, inside a cell's pipes, and on a line of its own before a paragraph.
3. **As asked, or as compared.** The joined changes are written only when the newest text then reads
   as the agent asked, compared as a decision's views are (§3.4: a run of blank lines counts as
   one, and blank lines at the start and the end of the body as none), and the original text is as
   it was, byte for byte. Otherwise the changes are written as the
   comparison found them, with the ids they would have had; when that is refused too, the refusal
   is the agent's error. A deletion of all the text of a wrapped line is as asked and takes the
   line break in front of it (§3.2): the plain replacement would leave a blank line, which parts the
   paragraph or makes a list loose.

**A change of blocks is one replacement (#2187).** Before the comparison, the blocks of the newest
text are read as they are and as the agent asks them to be (`readBlocks`, §3.4: each leaf block with
its kind and the containers it is in, and each quote and item where it starts). The blocks the two
share at the start and at the end are left out. If blocks are left on both sides and they differ, in
number or, pair by pair, in kind or in the kinds of the containers they are in, the edit changes
what kind of block something is (an item made a heading), or joins or splits blocks (a two-item list
made one paragraph, a paragraph parted in two). A heading's level is its kind (`readBlocks` reads
`h1` to `h6`), so `# A` made `### A` is one replacement too. Words changed inside one line, in text
that can't change a block (letters, digits, spaces and `.,;!?'"()`, after a letter on a line that
no definition, HTML, fence or `$$` starts), are known to change none without reading the blocks. Such an edit is written as one substitution of the
whole blocks it changes, old blocks to new, as a replacement by rule is (§3.12): the widening ladder
starts at those blocks, from the first one's line inside its quotes to the last one's end, and goes
out to their list or container where they alone don't read as asked. The substitution is the
edit's only mark, and the editor draws its old text as the blocks they were, struck above the new
ones (design §4).

It is written only where all of this holds, and otherwise the edit goes on to the comparison below,
with the same ids, and is written exactly as it would be without this rule (word by word, or
widened by the ladder where that is refused):

- its old text holds no other person's pending change or comment, no change ends at its edges (the
  guard of #808), and none of the agent's own pending changes is folded into it, so that rejecting it
  gives back the file's bytes as they were and accepting it gives the agent's text;
- no pending split or other change of a line break, anyone's, the agent's own included, stands on
  the break above the blocks or the one below them: a split runs on to the text after its break, so
  rejecting it would join its line to the replacement's new text in one order of decisions and to
  its old in another (#2305). Every order of deciding the marks from the block above to the one below
  must give one text, and read as its newest view by micromark, as well. The stretch takes in a
  mark that runs out of it (a split with the break after it, whose blank line starts a block: a split
  in the item above, #2305's review), a few times over; a stretch that can't be read in bounds counts
  as reading otherwise, and the edit is then written word by word, as before;
- it is one substitution, with no marker in its payload, and no other mark inside or next to it;
- the newest text reads exactly as asked, the original text is as it was, byte for byte, and
  micromark reads the file as its newest view (§3.12's gate).

In a long file the blocks are written in a piece of it (#2305): whole blocks around the edit, three
on each side, each end a blank line before a line that starts with a letter, outside code, a comment,
an HTML block that a blank line doesn't end (`<pre>`, `<script>`, `<style>`, `<textarea>`, `<?`, a
declaration, CDATA) and every mark, with the file's ledger after them. The piece's body changes are the file's, and the
file's ledger is written with the piece's new entries. The file with them is then read once, whole,
and must hold every mark it had, read as asked in its newest view and as before in its original, and
be read by micromark as its newest view. Where any of that fails, the file is written whole.

An edit inside blocks that keep their kinds (words, a list number, an item rewritten as an item),
an edit that only adds blocks or only takes them away, and blocks that `readBlocks` can't read (a
tab, a link reference definition, §3.4) are left to the comparison. So is a list rewritten item by
item: its items keep their kind, and each is compared on its own. The six tools and the `redlines`
program write through the same function (`suggestReplaceAsOne`), so they write the same.

Each order of decisions reads alike because there is one decision: accepting gives the newest text
that was checked, and rejecting gives the old blocks, which are the original text, also checked.
Tested: `agent-blocks.test.ts` (the shapes, in and out of a quote and an item, LF and CRLF, beside
another person's mark, and a sweep of random documents with other people's marks, every order).

**Blocks.** A block is a paragraph (also one in a list item or a quote), a heading or a table cell,
and an edit of several blocks is judged block by block. Unchanged text that holds a blank line, or
a line break before a line that starts a block (a list item, a heading, a table row, a quote of
another depth than the line above), ends the block before it and starts the next; the break, with
the next line's prefix, belongs to neither. A line of the same quote goes on its paragraph, as a
wrapped line does, and so does a wrapped list item's next line.
In a table row, a line whose text starts with `|`, each unescaped pipe with the white space around
it ends a cell. A change that holds a block break, in its old or its new text (a paragraph split, or
two joined), or a pipe in a table row, belongs to no block: it is never joined, and the blocks on
either side are never replaced whole; they are compared, and joined by rule 1, on their own.

**Plain** text:

- has no marker in it, a comment's and a highlight's included, and no marker next to it where a
  change would take it in; and it is no part of a pending change, anyone's, the agent's own
  included, so that another person's pending words are never written again as the agent's, and the
  agent's own pending change is changed in place (§3.6). Markers are looked for only in the
  unchanged text that would be taken in: the text the agent asked to change is written as the
  comparison has it. At the two ends of a block replaced whole, what stands outside the block stays
  outside, so a comment on the whole paragraph keeps its range around the substitution;
- ends no block: it has no blank line, and a line break in it only wraps its paragraph, the next
  line having nothing in front of its text but indentation, never a list marker, a quote marker, a
  heading or a table row;
- holds none of `` * _ ` ~ [ ] ( ) < > # | \ ! = + ^ { } $ & @ ``.

So the line breaks of a wrapped paragraph don't keep two changes apart, and the new text's line
breaks are written as typed line breaks are (§3.4).

"The importer reads every file in the folder and writes one record for each line it finds there."
rewritten as "The importer reads each file once and writes a record per line." keeps three of its
eighteen words, and is replaced whole:

```markdown
<!--sub k3x9 The importer reads every file in the folder and writes one record for each line it finds there.-->

The importer reads each file once and writes a record per line.<!--/k3x9-->
```

"in March" to "in April" stays one substitution of the word, and two words fixed far apart in a
sentence stay two.

The marks of one such edit share a `group` when there are several (§5.4). Nothing that was recorded
is collapsed: this is how one edit is first written, as typing over a selection writes one
substitution; Simplify markup (§3.6) is the command that collapses marks already written. A person's
typing is recorded as it is typed and is never joined.

### 3.12 Widened replacements

An edit that can't be written as marks at the grain it was made, so that every order of decisions
reads alike, is written as a substitution of the smallest unit that holds it (below) with the unit
as the old text and the unit as it reads with the edit made as the new text. There is no refusal for
an edit that would read differently in some order of decisions: it is written this way, but for the
guard over other people's marks (below). A
substitution of this kind is written in the forms of §3.3 (a paragraph, a heading, a quote's
paragraph, a list item, a list) and of §3.5 (a code block, display math, raw-text HTML) and §3.7 (a
table), and nothing about its markers differs from theirs. In a pandoc file a grid table is a unit
too, and every tracked edit in one is written this way (§9.7). A table's unit is its rows with the
deletion lines kept below it (§3.7). Below rows kept by a deletion or a move, and no column, it is no
more: the block after them, past a blank line, is a unit of its own, though a line of markers alone
goes with the block after it elsewhere (#2124).

A new text that ends in one line break, in a unit inside a quote or an item (an Enter typed at its
end, next to another person's insertion), is written with the closer before that break: the closer
ends the unit's last line, where one on a line of its own would read as a block of the container.
The break follows the closer as a plain line break, or is the blank line that follows the unit
already, so that no blank line is added to the file. A text that ends in two or more line breaks, a
delimiter, a risky line or an atomic block, or that is only line breaks, keeps the closer rule below
(`widen.ts`, `tryRung`).

A replacement's closer alone on the body's last line takes the line break in front of it only as
§3.5 says for a code block at the end of the document (#2019, `closerRange` in `blocks.ts`): right
under a closing fence or a line of indented code at the top level (past closers alone on their
lines), with the ledger or the file's end after it, and with an old text that ends with no line
break. Then the unit's new text ends with its own last line break, which the file keeps after the
ledger, and the one in front of the closer is the closer's. Every other closer reads as before, byte
for byte: one after a line it could have shared (a paragraph, a heading, an item, a table, a
definition), where the line break in front of it may be typed text; one whose old text ends in a line
break; and an insertion's, whose line break in front is inserted text. The writer writes what it
wrote before. An edit that writes a replacement inside the new text of one whose closer takes its
line break is written too; every order reads alike, and only the line breaks at the file's end can
differ by order (#2318 is the writer's change that will place the inner closer).

Quote taken off a paragraph inside the new text of another person's change replaces the unit
that holds it, a whole quote, but the whole lines its old and its new text begin with alike stay in
front of it, in the other person's text: Quote taken off the paragraph under a heading in their
quote leaves the heading's line theirs, with their words in it. The lines are compared with the
prefix of the opener's line (a container's `>` or an item's indent) in front of the old text's first
line, and the file's own line breaks. The replacement starts on the line after the lines kept, its
opener on a line of its own after that prefix, or at the end of the last line kept where the line
after the opener would otherwise be a lazy line of the block above. It is kept only where every mark
stands after it, the original view and the newest view read as the whole unit's do, micromark reads
the file as its newest view, and every order of deciding the marks of its paragraphs reads alike;
elsewhere the replacement of the unit stands (#2002). No other block command reaches it.

A bare line break typed inside list items or quotes (as an agent's edit sends it, with none of
the containers' indents or `>` marks after it) is written as typed. Where that write would replace
a unit whose old text holds another person's pending change, or is refused, the break is written
with the line's continuation prefix after it instead, but only where the two read alike in the
newest view, in plain CommonMark: in a paragraph, where the bare line is a lazy line of the same
paragraph (#2371). The prefixed write is kept only where it folds nothing, every other person's
mark still a mark of the file, and the file reads as its newest view; it reaches an indented line of
a paragraph at the top level too, where the two writes are the same paragraph. On a heading's, a code block's or a table row's line, right after an item's
marker, at a line's start, or before text that starts a block, the bare line leaves the item or the
quote and the prefixed one would not: the break is written as typed there, or refused, as before.

A unit that ends in a fenced block, in a tight item with a sibling item right after it, has no
line of its own for its closer: a line there would loosen the list, and no blank line is there to
take. Its replacement widens to the list (#2311), and another person's change in a later item of
the list is in its old text. A closer after the next item's first word would keep that change out,
and the first write would be sound, but the next item would then hold the replacement's closer and
not its opener: deleting that item's first word, or moving, indenting or numbering the item,
could then only fold the replacement into the later change's old text, or ask, where with the
whole list replaced each of those edits is written inside its new text. The whole-list write
stays until a first-word deletion in front of another person's closer has a sound form that
starts no line with a marker, and the list commands can leave a replacement that straddles their
item out. (Nor is every next item's first word a place: after a marker and five columns or more,
it is indented code, and a closer after it would be code text to every reader.)

Whether a new text ends in indented code is read from the new text itself, not only from the
unit's old prefix (#1482). An outdent moves an item, and the code under it, less deep than the
unit's container: its last line is code when it stands four columns or more past the content of
the nearest item of the new text that holds it, after a blank line. A closer at the end of that
line would be code. Where the old prefix's reading missed it (the code is what moved) and nothing
but blank lines and the code stands under the item's line, the closer stands alone on the next
line, at that item's content column, as after a fence; any other such end is no place for a closer
at that rung. That line is then a line of the newest view, so the closer has a place there only where a
blank line follows the unit already; with text right after the code, the unit is not written at
that rung, and the next one decides. A list whose container holds any blocks, at the top of the
document or in quotes and nothing else, may become several lists in its new text (an outdent out of
a nested list splits its parent), or a paragraph followed by lists (its first item out of the list,
#291), or lists with paragraphs after them, and indented code between those (text that a Return
took out of a nested item, #2291; code is never the last of them, where the closer would follow
it), so the list around the item takes the change there, its closer
after the text that follows the code; that write is kept only where micromark reads its file as
the newest view, since a closer alone at the margin in front of the next item of the list would
start a new list there. The columns are counted after the quote markers in a quote (a CRLF break
included), and after every marker of a line of items (`- - x` is two items, the inner one's
content after both), but for a thematic break (`- * * *` is one item that holds a rule). The opener's scaffold, a blank
line or none, follows the tightness that the new text gives what is left of the container, which
the outdent may change: the gate reads it both ways and keeps the one that reads as intended.
Such a list is a rung of its own after the blocks of its first item whose lines are the same as its
own, not the same rung tried again, for an edit that takes the item's marker out: no block in the
item holds it, and the list does (a heading item, or an item with a sublist under its text, #1952).
An edit inside the item keeps the rungs it had.
Backspace at the start of the text of a list's first item, under another block, takes the item's
marker out (#2202). Where the item's text then reads as a heading (its next line an underline, three
spaces in at most, or its first line `#` marks), the fine write would be a replacement that starts at
the end of the block above and ends in the new heading's text, `Intro.<!--sub k3x9 \n\n- Harbor-->`,
whose old text is a break, a marker and a word and not the item: every order reads right, but
nothing could draw the old item as a struck block above the new heading. The item's unit is
replaced instead, as the same key writes it at the file's first block. Under a code fence or a rule,
where the fine write is refused (its marker would stand on the fence's or the rule's line), the item
is replaced the same way. Only where that replacement is small and folds nothing
(`fine-crossing.ts`): the item is its list's first (the line of text above it is no list's, and
not a quote's right above it), it is in no quote, and the stretch from the blank line before the
block above to the end of the item's list holds no marker and at most 600 characters. Anywhere else
the fine write stays as it was, and under a fence or a rule the editor asks to make the edit without
tracking, as before; with another person's change or comment in that stretch, in words that say
why ("This change can't be tracked without taking in the pending changes and comments next to it."),
and Make Edit keeps their marks. It is never the question whether to accept their change, which
accepting would let the replacement be written: no answer of this key decides another person's
change.
A line of two dashes or more and nothing else right under a paragraph's line (`one`⏎`  ---`, three
spaces in at most) is the paragraph's underline, as micromark reads it: the heading is one unit with
its underline, as with `===`, and no rule stands apart from it (`- - -` stays a rule). A single dash
there stays the open empty item (#139), which micromark also reads as an underline.

Items written on an empty line one blank line below a list that they join (lines of more than one
item, the first at the column of an item of the list, in the same quote, with the same kind of
marker: `-`, `*` or `+`, or a number's `.` or `)`, and no line between them out of that quote) are written as a replacement of the list's last
item, the blank lines with it (#2215): an insertion's opener alone on its line between them would
be an HTML block that ends the list for a reader that doesn't know the markers, and changes how
loose it reads. Lines that don't join it (numbers below bullets, another bullet, a quote) start a
block of their own, and are written as an insertion, as typed, by the editor and the format library
alike. The replacement's old text is the last item and the blank lines; its new text adds the
items; the block after the list is not in it. Where that unit can't be written, the list's own
unit is tried, unless another person's change is in the block after the items, which it would take
in; the author's own pending change there may be taken into the replacement, as any of hers may.
Not this case: items that end in a line break, items past two blank lines, one item alone, lines
below indented code (no list's), and a list that holds a change's marker, whose replacement would
hold that change in its old text. No write on this path takes in another person's change or
comment; where each would, the write is the one it was before, except that a container's
replacement that would take it in (a quote whose next block holds their change) is not written
(#2329). So for blocks typed or pasted on a blank line between two blocks, which neither holds,
or on the empty line right under a block, where the replacement of the blocks around them would
take in another person's change (#2320). There the blocks are written, before anything is asked,
as the first of these that holds:

- below a list that holds a change's marker, the replacement of the list's last item with the
  blank lines and the items, where the other person's change stands apart from it: outside its old
  text, and every order of deciding theirs and it reads alike;
- an insertion of the author's that starts at the end of the last line of the block above, the
  blank lines and the blocks inside it (`- two<!--ins k3x9--><!--split m2b4-->\n\n- pqa<!--/k3x9-->`),
  as a paragraph typed below a block is (§3.4). It is kept only where it takes in or moves none of
  their changes, the file reads as its newest view, that view reads as the edit made where it was
  typed, and every order of deciding the marks around it reads alike. Where that can't be read
  (more than four marks there, more than 100 states, or a mark that runs out of the stretch read),
  it is not kept. Where the blocks end in a line break, the same without it is tried. The
  empty line the blocks were typed on stays under them: no insertion can take it;
- the blocks without their last line break, where they were put, as the fine write writes them,
  with none of their changes in it, on the same terms (below a definition or a table, where an
  insertion after its last line would end it);
- a replacement of the blank stretch the blocks were put in, and nothing more, by the text Track
  Changes off writes there: from the end of the block above to the blocks (a quote's own `\n>\n> `
  under a list that holds their change), or on past them to the next block (the blank lines after
  a table's last row); then the blocks written in front of the next block, as a replacement of that
  block by the blocks and it (below a definition whose title holds their change). Each holds none
  of their changes in its old text, and is kept on the same terms as the insertion (#2435). Where
  the replacement can't end where the stretch does (its closer would stand in front of a quote's
  `>`, or start a line), it takes in more of the blank lines, white space and `>` only, with the
  text Track Changes off writes in them; where the writer refuses it even so, the stretch's own text
  is replaced alone, and the end its old and new text share stays after the closer
  (`> - two<!--sub k3x9 \n-->⏎- pqa⏎> - pqb<!--/k3x9-->>`, blocks pasted in front of a quote's `>`).
  Each new mark decided alone leaves every line as its old or its new text. Blocks put inside
  another person's replacement or comment are asked about: a mark of the author's there stands
  inside theirs, where deciding theirs first is refused, or starts a line (#2435's review, round 3).

These writes and their checks are worked out on the text near them, and placed back in the file:
the one-line items of the list above between its first item and its last three, and the text above
it and below the blocks past a blank line, are left out where they hold no marker, no definition
and nothing that could open a block a blank line doesn't end (HTML, a fence, math, a div, indented
code). A list of 5,000 items costs what a list of five does.

Where none holds, their change is in the edit's way, and the editor asks, as on a definition's
lines. Only these edits reach over blank lines into a unit.

The same holds where the new text ends the quote or the item its first line stands in (#1518): a
line break before a quote line's `>` or right after it, or a `>` deleted, ends the quote, and the
new text's last line, `>     two`, stands in a new quote with no item around it, where its
indentation is code. The new text is read with the unit's prefix in front of its first line, as
CommonMark and micromark read code in their containers, and a closer at the end of a line of code
is no place at that rung either. No rung in the quote has a place for one; the quote itself is the
rung that holds it, at the top of the document, whose closer stands alone on the line after the
code, where the quote has ended. A quote whose lines are the same as its list's, or its paragraph's,
is a rung of its own after them, not the same rung tried again. Before #1692 the closer was written
after the code, which micromark showed as text, and #1692 refused such an edit. Where a block
follows the quote past a blank line (a paragraph, another quote), the closer standing in that blank
line would have the paragraph go on from the closer's line; it stands on a line of its own before
the blank line then, which stays, and the payload ends with the quote's last line.

A change of what holds whole blocks (a quote put around them or taken off them, §2.6 "Quote
levels") is a replacement by rule, as code is, and not a fine write that was refused. Its ladder
starts at the blocks themselves, with the syntax of their own first line (a quote's `>`, an item's
bullet), not at the text inside them: the run of sibling units that the blocks cover, or the one
unit whose own syntax the edit changes (the quote taken off its blocks, not the paragraph in it).
The new text need not be one unit of the kind the old one was: a list parted around a quote is a
list, a quote and a list. Every such write is kept only where micromark reads its file as the newest
view, and it says nothing when written (`widen`'s `blocks`).

A delimiter (`*`, `_`, `~`) typed, taken out or pasted beside another person's marks is read in every
order of deciding the marks of its paragraph (four at most), and the unit is replaced where one of
three things holds: the fine write reads otherwise in some order (a run pasted with an HTML tag beside
a delimiter, `ordersReadOtherwiseNear`); two orders leave different texts, a stray blank line in one
(a delimiter at the seam of a paragraph made of their insertion, or beside their deletion, with the
paragraph's break written as block syntax, `ordersDifferNear`, #1136); or their pending italic is in
the paragraph and the fine write reads otherwise than the view, which spells that italic with `*`
and pairs it with the typed run where the file keeps `_`: the new text of the replacement is the
view's, `x ca*f*` with the run typed, and the old text keeps their mark (#1136). A unit that ends the
body takes the view's last delimiter into its new text. An edit at the end of the file's last line
is in that line's unit, whatever markers the line ends in: its point is the one in front of them,
before the ledger (#1306; it was read as past the ledger, so that such an edit had no replacement,
and was written as its fine form whatever that read as, or refused). A table's last row at the end
of the file keeps what it did (#1983). Where no unit holds it and the fine write is
refused (a run typed inside their italic, or after it, which would change how it reads), the
refusal stays, in words that say what to do. The three tests are read only where a delimiter stands
in a paragraph that holds a mark.

The engine is `widen` in `packages/format` (`widen.ts`, `widen-units.ts`): the parser, the decisions
and the views read the replacements it writes, and the writers that refuse today call it one unit at
a time: the tables have (`table-widen.ts`: the operations of §3.7 and a format change in a cell),
and so have the lists (`edits-widen.ts`, `widen-scope.ts`: a typed, pasted or key edit and a format
or block change in a list item, which `trackedEdits` and `trackedFormat` write as a replacement of
the item or the list when no fine form reads alike in every order, and keep their refusal when
another person's mark ends at the unit's edge, #107), and so have the blocks (the same two, in a
paragraph, a heading or a quote) and code (a typed, pasted or key edit in a fenced or indented
block, display math or raw text, and a key that moves the lines under an item that leaves its
list, with the same guard).
Until a writer calls it, it still refuses, in the words of its own section.

Every place that refuses has one of four tiers (`refusals.ts`, which a test holds to it): the edit
is **widened** (this section), or **asked** about and made untracked (§3.13), or its command is
**disabled** with a hint, or, only where every write would leave the file wrong or the request has no
meaning, the refusal is **kept**. The kept ones are an unreadable ledger, a file that ends inside code or a
comment that is never closed, new text that holds Redlines markup, an unknown id, and an agent's text
that matches nothing or several places, and, under the guard below, an edit whose unit holds another
person's pending mark.

**A hard break next to a deleted break** (§3.4) is written as a replacement of the unit where some
order of decisions reads otherwise, by the editor and by an agent's edit (`suggestReplace`), which
retries the unit when the fine form says no way of writing reads alike (#265).

**Block syntax.** A fine write at a block's syntax (a tag's `>`, a heading's space, right behind a
bare marker) or in indented code above a list line is read with micromark first. If the file would
read differently than the newest view, the unit is replaced whole instead, together with the block
after it where nothing else holds the edit, and an HTML block's or a bare marker's closer is written
after a blank line (#597, #588, part of #601; a shape of #601 is not covered). A line break typed in
front of text that four or more columns of white space start after a quote's `>` and its space
(tabs counted to their stops, as CommonMark counts them)
(`  >     ‸r` in a quote in an item), leaves that line blank: a fine write whose markers stand on
it, after the white space of code, reads otherwise in some order of decisions, and is no write. The unit is
replaced; where none holds the edit (most often another person's change in it, or a blank line
typed in a quote in a quote), the edit is asked about (#1765). A line break typed right after the
white space that starts a line of a container (`    ‸beta`, an item's later paragraph or a nested
item's) is read the same way: its split stands alone on that line, a block of the item, and the
text after the break, which the white space stays behind, can leave the list. The list then reads
otherwise than its newest view (a tight list made loose by that block), and the unit is replaced.
Where that replacement would take another person's pending change into its old text, the edit is
asked about instead, and is made without tracking only if the person agrees (#2291). A line break
in a nested item's text whose text after it, at the first column, ends the list (`  - b t‸wo`, with
`    c` under it) makes the item's indented paragraphs code in the newest view: another person's
change there would be hidden in code, by the fine write and by the unit's replacement alike, and
only a write that takes their change in reads right. The writer answers `would-hide-marks`, and the
editor asks whether to accept that change first and then tracks the edit ("This edit would hide Bo
Chen's pending change inside code. Accept it and make the edit?"). The answer names the marks
(`EditError.marks`), wherever they are in the item's indented rest (a second paragraph, a later
sub-item), and Make Edit accepts those. A line break alone before the item's text (`  - ‸b two`)
is held to the same: the replacement that would take their change into its old text is no write.
A change of theirs further down, past the list, is not in the way, and the edit is written as in a
file without it. The rest is read on its own, from the block that holds the edit to the end of the
indented lines, so the key costs the size of its list, not of the file. A list marker
typed in the item that Return opened (`- pw bo⏎- ‸` and `*`, an item that holds an empty item,
which a marker beside the `*` would make a paragraph) has no fine write either, and the list is
replaced. Another person's pending change above it is held in the replacement's old text, which
accepting it settles, every order reading alike (#2325): written so. Their comment or highlight
there would be lost when the replacement is accepted: the key is asked about, in words that
name their comment ("This change can't be tracked without taking in Bo Chen's comment next to
it."), and is made without tracking only if the person agrees (#2462). A table's cells keep their
own rule (§3.12).

**The unit** is a paragraph, a heading, an alert, a definition, a list item (its content, with the
bullet outside), a list, a code block or a table. The edit is written as the replacement of the
smallest of them that holds it and for which the file reads as its newest view with the replacement
pending, the original view is what it was, no marker stands at the start of a line that it didn't,
the lists are as tight as they were, and both decisions of the replacement can be made. A file that
already reads otherwise than its newest view somewhere (another person's pending deletion that
empties an item, which a reader takes as no item; another person's pending deletion of a table's
row or column, whose line below the table is a block of the file and none of the view) is held to
the shape of its lists only where the replacement touches it: each top-level block of the file and
of the view is compared with its words, the runs where the two differ are the file's differences,
and the replacement may leave each of them, or mend it, and must add none; micromark's reading of
the file with the replacement is held the same way, run by run against the newest view, so that a
closer the shapes allow but micromark reads as text (in indented code) is not written (#1372).
Otherwise of
the next larger one: a block, then its list item, its list, and the quote that holds it. A block of
one line (a heading, or a paragraph in a quote, an item in a quote too) whose container's marks the
edit takes off (Backspace in front of a heading's `#` in a quote or an item, or at a paragraph's
start in a quote), where another person has a mark after it, to the end of its top-level block
(`topBlockEnd`: the rest of the quote or the list, a tight next item, a list right under the quote,
or a separate quote after a blank line), is first tried from its line's start, the quote marks or
the bullet in its old text (`<!--sub k3x9 > # Harbor-->`⏎⏎`# Harbor<!--/k3x9-->`⏎`>`⏎`> Ledger
<!--ins q7tz-->two<!--/q7tz-->.`; where the next line is no blank one, the opener is followed by
one line break, as for any line's replacement: `<!--sub k3x9 - # Harbor-->`⏎`# Harbor<!--/k3x9-->`⏎`
Ledger <!--ins q7tz-->two<!--/q7tz-->.`): the quote's or the item's replacement would hold their
mark in its old text, where it is no longer theirs to decide (#2496). It is not tried past a loose
next item or a lazy line, where the key asks as before. For a paragraph two quotes deep, the
newest view keeps the next line's `> >` where the plain edit makes it `> `; micromark reads the two
alike, in every order of decisions, since a `>` ends the paragraph. Not so a paragraph taken out of
a quote into the item that holds it, where the quote's next line is its mark alone: the key leaves
a blank line there, and the line's replacement the mark, so the item would read tight. A unit holds
every mark it touches whole: a comment, a highlight or a change that starts in the unit and ends
outside it takes the blocks it spans into the unit. A half of a move of blocks (§3.14) takes in the
whole move: its other half, its splits, and the text after each split's break, which deciding the
split keeps or takes away, so that the move is decided in the old text as it is in the file (#1517).
Where no unit holds the whole move, the unit that holds the edit is written, and the move's link is
dropped (§3.14). A unit of more than eight top-level blocks
(`WIDEN_MOST_BLOCKS`) is not written, and the edit is not tracked (§3.13). Where the edit is in the
new text of someone else's substitution, the unit is a unit of that new text, written inside it:
the old text of the second is the new text of the first, and the first's marks stand around it.
Accepting the first leaves the second pending; rejecting the first takes the second with it.

**Definitions.** An edit on the lines of a link reference definition, as the newest view reads
them (its label's lines, a label going on over a line break as CommonMark allows, its address or
its title on a line of its own, its line break), whose fine
write would leave a marker on one of them (rule 9 of §3.1) or read otherwise than the newest view,
is a replacement of the unit that holds it: `[pic]: picture.png` with its last letter deleted is
`<!--sub ID [pic]: picture.png-->⏎⏎[pic]: picture.pn⏎<!--/ID-->`, the closer alone on the line
after the definition, standing in the blank line after it as for any atomic block (or joining a
line of other closers alone there, where another person's change that holds the definition ends),
so that the newest view gains no line, in a quote or an item too (where the closer can't stand alone in the
container, the quote or the item is replaced whole). The pictures and links that use its label
keep their address in every order of decisions (#1997). Another person's pending change is never
taken into the replacement's old text there: the ladder's unit without the block beside it is tried,
and where every unit holds their change (their insertion of the definition, their text under it in
its paragraph), the edit is asked about (to be made untracked, or, where that would part their
change too, whether to accept their change first), and with Track Changes off the person is asked
to decide theirs first, since the text typed would part their change around the definition. Text typed at
the start of an indented line under the definitions opens on a line of its own, as at the line's
start (§3.2, #1849).

**Delimiters.** A fine write that replaces, deletes or types an emphasis delimiter (`*`, `_`, `~`), or
stands right against one, in a paragraph that holds a marker, is read with micromark first (`atDelimiter`
in `widen.ts`). Typing over one `*` of another person's pending bold `**`, or a pasted run next to their
pending split, can write a file that micromark reads otherwise than the newest view; the paragraph is
replaced whole instead (#299, #265). A list's `*` bullet that the edit deletes is no
delimiter: a `*` in a line's container syntax (at most three spaces, block quote markers no further in
than three spaces, then bullets), with a space or a tab after it, can neither open emphasis nor close
it, and the Return that leaves a `*` list right after the author's own split is written at its
grain, as for a `-` list (#1961). A `*` that the edit types is still a delimiter. So are a `*`
beside the edit, where a marker or a typed letter can let it open or close emphasis, a `*` at a
line's end and each `*` of a rule. Where another person's mark ends at the unit's edge (a pending
split's break or deletion of one), the unit is tried with the block beside it, which holds the mark
whole, before the refusal below applies. The edge is the unit's with the line breaks, white space and
quote marks (`>`) that carry no text beside it, so that a quote's blank line `>` between the split and
the unit is no gap; and a unit that can't be written in an item's first line (a quote's paragraphs,
which start on the item's marker line) is tried again as the quote whole. Typing at the start of the
line after another person's split (`## x`, `- x`, `> x`, `1. x`, a letter or a space), and a block
change of that line (heading, bullet, quote, number), are written this way: the substitution holds
the split in its old text, and every order of decisions reads alike (#107, #276).

A change that, to keep its markers clear of a delimiter run, takes in the letters beside it never goes
in through the marker of another person's pending format change into its text, which would write
their bold or italic again outside their mark. Where it would, the write that takes the text in is
read in every order of decisions of the marks of its paragraph (`ordersReadOtherwiseNear` in
`widen.ts`; only that paragraph is read in each state, with the ledger, so the cost does not grow with
the file): if any order reads otherwise than its newest view, the unit is replaced whole instead;
where all read alike, the fine write stays (#265). The reading has caps, and over any of them the unit
is replaced, which is always sound: more than four marks in the paragraphs, more than 100 states, or a
mark that runs out of them past three rounds of taking the paragraphs it spans in. An edit across a
line break is no letter beside a run and is not read this way, and a table's cell is read by the rule
that follows.

In a table's cell the same holds for every order of decisions (#490). When someone types or pastes text in a
cell of a table that holds changes, and the text has a `*`, `_`, `~` or `\` in it, or the edit stands right
against one of them, the file is read as it stands and after each accept and each reject of the table's
changes (`readsOtherInDecisions`, `table-delimiter.ts`). If one of those readings differs from the newest
view, and the file before the edit had none that did, the table that holds the cell is replaced.

A comment or a highlight whose start or end stands against one of those characters is placed the same
way as beside a pending row change: at the nearest range whose ends cut no delimiter run in any
decision (`besideDelimiter` in `table-settle.ts`; a backslash counts there as `*`, `_` and `~` do), and
as asked when none does. A change that holds the whole table, another person's replacement of it, is one
of the decisions read. An untracked edit that cuts a delimiter of a pending bold is not widened: it is no
tracked write.

**The old text holds other people's marks.** The old text of a replacement may hold another
person's pending marks, in a table's cells and elsewhere: they stay in the payload, and every
order of accepting and rejecting the replacement and the marks in it reads alike (#808). The one
refusal that stays is for a mark of theirs that ends at the unit's edge without being in it, as a
split's break right in front of the unit or an insertion right after it (`touchingOthers` of
`widen`), where the block beside the unit (see Delimiters) does not hold it either: it is decided
with the block next to it, the replacement would not read as the original in some order (#107),
and the edit is not written. A change that holds the unit in its new text is
no neighbour: the unit is written inside it. For a grid table (§9.7), another person's insertion, comment or highlight around all of it, at the
top of the document, with its opener on a line of markers of its own above the table and its closer
on one under it or further down, is no neighbour either: the table is written without those lines, inside the mark, which
stays whole and theirs (§3.6; #2278). Where a write holds another person's marks in its old text and
another write of the same edit leaves them out, the writer writes that one: a block command's unit
alone (#2411); a key's insertion placed further on or back where it gives the same text, as a line
break and its prefix typed at a line's end, which repeat the ones already there, written as a split
beside their mark; or a key's unit alone, as the item's first lines where a line break loosens a
tight item (#2383, #2448); or, for an emphasis delimiter that rule 5 of §3.1 lets no form write
next to a marker, the write a letter gets there, with the delimiter in the letter's place (#2087):
only for one run of one delimiter (`*`, `_` or `~`), and only where no `*`, `_`, `~` or backtick
stands in the blocks around it, markers and payloads included, so that it has nothing to pair with
in any order. An insertion that holds a hard break's line break (a backslash's) is never placed
further on. A later key near a delimiter written so is written as the hold below where it would
pair with it across another person's marker.
It is kept only where every mark stands outside a payload after it, it leaves the original view as
it was, it reads as the first write's newest view, a reader reads the file as its newest view, and
every order of deciding it and the marks around it gives one text that reads as its newest view;
elsewhere the write below stands. Where every other condition holds but those marks are more than
the orders are read for, another person's mark (never the writer's own) on one line whose texts and
neighbours are letters, digits and spaces, after a letter of its line, not next to the edit, and on
a line with no `<`, `[`, `&`, `@` or `www.` in front of it, is decided first: the stretch is read
with all such marks accepted and again with all of them rejected, the rest in every order each
time, and the write is kept only where both read alike. Digits alone in front of it could start a
list item (`123456789.`), and a tag, link, entity or autolink could take it in; after a letter, on
such a line, no block or span starts or ends at it. The rest of this paragraph is what
is written. Marks in a payload are written in the payload's
encoding (§2.5): `<!--ins k3x9-->` is `<!-\-ins k3x9-\->`. A decoded payload's marker is a mark
when its id has a ledger entry (a thread, for a comment) and stands nowhere else in the file, its
opener and closer are in the same payload, and payloads nest at most three deep
(`MOST_PAYLOAD_DEPTH`). Otherwise it is text, and the parser says so (`payload-mark`). The payload
of a deleted row or column (`row=`, `col=`, §3.7, rule 4) is read the same way, with two limits:
only comments and highlights are marks there, any other marker being text (and said to be), and in
a column's payload, whose cells are one to a line once its line breaks are decoded, a mark's
markers must all be in one cell; one split across two cells is text. The entries
of such marks stay in the ledger. Your own pending changes in the unit are not kept: they fold into
the replacement, as rejecting them would. Comments and highlights are no changes, and stay in the
payload, whoever's they are.

- Rejecting the replacement writes the decoded payload, marks included, where the replacement was:
  the file as it was before the edit, byte for byte but for the file's line breaks (§8). Where the
  marks in the old text can't stand at the top level as they are (a deletion line of a row, with text
  typed after the replacement's end on its line), the rejection is widened to them: they are rejected
  first, in the old text, and the decision is not refused (#936). The two spaces of a hard break typed at a line's end, where another person's mark starts the next line, are written this way: a substitution whose old text holds that mark.
- Accepting it leaves the new text. The marks in the payload go with the old text, with their
  entries; a highlight goes. A comment in it stays on the words it was on, where the new text has
  them unchanged (#1313): the old text as the newest view reads it and the new text are the same up
  to the comment's end, or from its start on, so that the edit was elsewhere, and each marker
  stands as it stood, at the start of a line's text or in it, at its end or before more of it. Its
  markers are written there as they were, an opener alone on its line before a block's text with
  the line break after it (§3.3). Otherwise (the edit changed its words, or the line a marker stands
  on, or the comment is in an old text inside the old text), where a marker may not stand there by
  §3.1 to §3.3 and not one character further out in the new text either (the text next to it is
  other than it was: a letter typed after the `*` its closer stood before, where the closer would
  keep the `*` from closing, `*b<!--/c-->*q`, #1995; a `*` typed after the `*` it stood after goes
  after the run, `*two**<!--/c-->`, and the comment keeps its words), and
  where the decision would read otherwise with the markers there, it becomes a point comment at the
  start of the new text, as for
  a deleted block (§3.4, §3.7). Where the new text starts with lines that hold nothing but splits
  (and containers' prefixes), and then plain text at the opener's column, the point comment stands
  before that first line of text instead, alone on a line of its own, as an opener of a block's first
  character does (§3.3): in place of the opener it would stand alone on a line that accepting the
  split leaves with nothing under it, which reads otherwise, and the split could be decided in no
  state (walk seed 563, #1321). Where the text after the splits starts a block of its own (a
  heading, a list item, a fence, a tag, a table, a rule) or is indented past the opener's column
  (code), the comment stays in place of the opener: rejecting the split takes that syntax away, and
  a comment's line in front of it would keep it.
- Accepting or rejecting a mark in the payload decides it in the old text, as it would be decided
  in the file, and writes the payload again; the new text is not touched. It is refused exactly when
  it would be refused in the file. Accept all and reject all decide the replacement, and reject all
  rejects the marks that come back with it. Deleting the thread of a comment in the payload takes
  its markers out of the old text the same way (§4, `deleteThread`, #1753).
- Every order of these decisions reads alike: the old text is, after any decisions, what deciding
  them in the file before the edit would have left, and rejecting the replacement gives that;
  accepting it gives the new text whatever was decided.

**Editing it.** The author's further edits in the new text are made in place, with no mark (§3.6).
When the new text is the unit as it reads with the marks of the old text accepted, the replacement
is removed, and the unit is as it was, with those marks pending. Another person's edit in the new
text is written as a mark in it where a fine mark reads alike in every order, and else as a
replacement of a unit of the new text, written inside the first replacement's text (above).

**In a list** the edit is made on the newest text as Track Changes off makes it (Return, Tab,
Shift-Tab, a change of the list's type, Backspace at the start of an item), and the unit is the
list item, or the list where the item's form can't be written (a tight list takes no blank line
before a closer, and an edit that makes an item two or takes its text out of the list changes the
list). The lines before and after the unit stand in its container, so a list unit's own looseness
says nothing of them: they are blank only where the item that holds it is loose. A line that
Markdown reads as the item's own indented code, or as an HTML block that runs to the next blank
line, is code, and no unit is written around it. A person's pending split or change that stops the
fine write is kept in the old text.

**In a block** (a paragraph, a heading, an alert, a quote's paragraph) a typed, pasted or key edit,
and a change of the block's type, that no fine form writes so that every order of decisions reads
alike is the replacement of the block, or of the quote that holds it. This takes the places where
the fine forms refused today: a type typed in front of a block after another person's break, a join
or a split next to another person's change, a join that has to write text again that holds another
person's mark, a block change beside pending changes, and a join of a block whose text another
person deleted, where the guard over other people's marks (above) lets the replacement be written. A key whose fine form the format accepts, although a reader of the file reads it
otherwise than the newest view (the join of a paragraph onto a setext heading, at the top level, and
the blank line that keeps a numbered item apart, in a list or a quote), is written as the
replacement at once (`widenedFirstEdits`). Display math, code and raw HTML are the code's (§3.5),
not the block's, and a join onto a setext heading inside a list or a quote is still refused.

**The closer** stands at the end of the new text's last line, except where a marker there would
read otherwise: after a closing fence, a table, a bare list marker or an emphasis delimiter or
backslash that ends the new text, it stands alone on the line after, with the container's prefix,
and at the top level, where a blank line follows, in that blank line, with the payload ending in the
unit's line break (§3.5). In a `.qmd` a `:::` line is a risky line, a div's fence that no marker may
follow (§3.1, rule 9), but for a bare `:::` that ends a unit starting a list item and closes no div
opened in the item's lines before it: pandoc reads that line as text, and the closer ends it as it
ends any text (`- <!--sub k3x9 one-->⏎  one⏎  :::<!--/k3x9-->`). Alone on the line after, inside a
tight item, the closer would be a block the newest view lacks (#1777). A fence in an item opens
and closes only divs in the item, so the item's lines tell. An opening fence that ends such a unit is
text too where nothing of the item follows the unit (no line of the item, nor a line the paragraph
could take lazily): no fence closes it, and pandoc reads a div that no fence closes as text
(`  ::: {.callout-tip}<!--/k3x9-->`, #1789). Where more of the item follows, a fence there may close
it, and the closer stays alone on the line after. A unit inside an item or a quote that ends in a
div's closing fence that pandoc reads as one (the div, or the paragraph that ends its body) has its
closer alone on the line after the fence, behind the container's prefix, where micromark reads the file as its
newest view; elsewhere a unit around it is written (§9.4, #1994).

**With Track Changes off** an edit that can't be made without deciding other people's pending
changes in its unit is made after an alert (§3.13), and decides them: the unit is written as the
edit makes it from the newest text, which accepts those changes.

Every order of decisions reads the same, judged against micromark 4.0.2 with GFM
(`widen-random.test.ts`, `widen-pairs.test.ts`).

### 3.13 Untracked edits

An edit that can't be tracked, and that no unit holds, or that is in front matter or in Plain while
Track Changes is on, is made without tracking after the person is asked, and leaves no mark and no
ledger entry. In a file that keeps its full history it is an `edit` event, as every edit with Track
Changes off is (§3.10, §6.2). An agent's edit is never made so: it is refused, with words for the
agent.

Every refusal of a tracked edit that a replacement of a unit is tried for (a mark that can't stand
where the edit is, code, a pending change that a mark would change) is such an edit: none of them is
refused where the edit can be made without tracking (#1601). The refusals that stay are those that no
write sets right: an unreadable ledger, a file that ends inside unclosed code or a comment, Redlines'
own markup in the new text, and an author nobody named. Another person's pending change in the
edit's way (their line break taken in or changed with other text, their changes the edit would hide
in code) is theirs to accept, not to edit around without tracking: the person is asked whether to
accept it, and the edit is tracked after (below, "With Track Changes on"). An edit that can't be made without tracking
either is refused in the same words, so that nobody is asked a question whose yes would be refused.
A block key (Return, Shift-Return, Backspace, Delete, Tab and Shift-Tab, and Indent and Outdent)
that Track Changes refuses asks the same, in the words of its refusal ("Taking this item out of its
list can't be tracked. Make the edit without tracking?"), where the key makes an edit with Track
Changes off: Make Edit makes that edit. As for typing, one answer holds for five seconds for any
key that asks in the same words, so a second Backspace that is refused for the same reason in that
time, on another item, is made at once. Where the key does nothing with Track Changes off either (the
first item of a list has no item above it to go under), the refusal stands.

The question is a sheet whose title says what can't be tracked and asks: "Changes on a ::: line can't
be tracked. Make the edit without tracking?" Its first sentence is the refusal's own words, which
say what can't be tracked and never what to decide first; in front matter it is "Changes in front
matter can't be tracked.", and in Plain "Changes in Plain can't be tracked.". A line under it says
why front matter and Plain take no mark, and for every other edit what Make Edit does ("Without
tracking, the edit leaves no change to accept or reject."); then "Don't ask again in this document",
Cancel and Make Edit. Return and Escape are Cancel; Make Edit is a click or ⌘↩. The edit waits for the
answer, whether it is a key, a paste, a drop or an input method's composition (which is asked about
when it ends), and is made if the document is still the one it was made against, and dropped if not.
One answer holds for the edits that follow in the same run (the same reason and the same title, no
pause of five seconds), so that a word typed on a `:::` line is one question. "Don't ask again" is the
app's, kept for the file by its path and never in the file, so that somebody else who opens it is
asked. Where the host has no sheet, such an edit is refused as before, in the same words. One "Don't
ask again" covers every question of an edit that can't be tracked: a person who has said it doesn't
want any of them asked.

**With Track Changes off** an edit that §3.10 refuses, because it can't be made without changing the
pending changes around it, is asked about in the same way, with its own title, "Making this edit
accepts Bo Chen's 2 pending changes in this paragraph. Make the edit?", Cancel and Make Edit, and no
"Don't ask again" (#1601). The pending changes in the smallest unit that holds the edit (§3.12), the
person's own and other people's, are accepted, and the edit is made on the text that results, as one
step, so that one Undo gives back the file as it was. Where accepting those doesn't let the edit be
made, one change of the unit right before it is tried alone, the nearest first, then one of the unit
right after; then each of them with the unit's own; only then all of the unit before or after, alone
and with the unit's own, and last all of them. So the smallest set is accepted, and nothing that
isn't in the edit's way: another person's line break at the end of the paragraph before is in the
way of a heading typed at the start of this one (#107), and is accepted alone, while another change
in that paragraph, or in this one, stays pending. A blank line between two units is a paragraph
break's own (#111), with no unit of its own. The title then says where they are: "next to this
paragraph", or "here" on a blank line. Where the refusal says what the edit would do to them, the
title does too: "This edit would hide Bo Chen's pending change inside code. Accept it and make the
edit?" for a backtick that would make code of them, and "This edit would accept a pending change
whose author is unknown in this paragraph. Make the edit?" for a change that no ledger entry names.
It is asked only where those units hold a change to accept: comments and highlights are not changes,
and an edit beside them alone is written without a question, or refused, as a backslash in front of
a comment's marker is. Rejecting is never chosen for the person. It is asked every time, since no
answer to it stands for the next edit: the changes are gone after the first. Where accepting them
doesn't let the edit be made either, the refusal stands as before. The same words are used for an
input method's composition, asked about when it ends.

**With Track Changes on** an edit that another person's pending change is in the way of, which no
unit holds either (their line break taken in or changed together with other text, or their changes
that the edit would hide in code), is asked about in the same way, never made without tracking: "This
edit would take in Bo Chen's pending line break. Accept it and make the edit?" Make Edit accepts the
changes around it, as above, and tracks the edit on the text that results, as one step.

**A deletion at a line's text start inside another person's pending insertion or replacement**
whose fine write would take their change into the author's old text (#2472): their first word on
the line deleted in front of their closer (`- a <!--ins n8fx-->is`⏎`- bee<!--/n8fx--> cat`). There
the rest of the line would start with their closer, which makes the line an HTML block. It is
written as a deletion of the line break and the word inside their text, and the author's own line
break after their closer: `- a <!--ins n8fx-->is<!--del p2bd \n- bee--><!--/n8fx--><!--split k3x9-->`⏎`-  cat`.
The two are one suggestion, in one group, decided together: alone, the split would leave the line
reading `- a is cat`, and the deletion an item of the word alone. Where several of their closers
stand after the word (a person's insertion inside another's), the split goes after the last of
them that the fine write would take: `…more<!--del p2bd \n- bee--><!--/k3x9--><!--/n8fx--><!--split m2bd-->`.
Their marks stay where they were, and rejecting the author's two changes gives the file back.
Where that write doesn't read as the newest view in every order of decisions, or the closer has
other text before it on the line (`a <!--ins n8fx-->is`⏎`bee cat<!--/n8fx-->`), the editor asks to
accept, first, only the changes the edit would take, by name: "This edit would take Cy Diaz's
pending change into yours. Accept it and make the edit?" Every other mark stays as it was. With
Track Changes off the closer would start the line too. A move's copy is taken whole with its other
half, as before (#1517), and so is an edit that takes all of their text. Not yet covered (#2472,
its next steps): the soft-wrapped line with their closer at its end, still asked, where a deletion
inside their text and the author's replacement of the space after it with a line break would do;
and, still written as before, which takes their change in too, text typed or pasted at that place
and the same deletion in front of another person's comment or highlight closer.

**A split at the end of a line of quote marks only, inside the insertion that brings its line**
(#2526): a paragraph typed under an empty item in a quote, on either of two blank lines, is written as
the author's insertion opened at the end of the blank line above and their split right after its
opener (`> -`⏎`><!--ins d4nj--><!--split thgm-->`⏎`> x<!--/d4nj-->`⏎`>`⏎`> two`). The two are one
suggestion, in one group, decided together, as the pair above is: alone, the split would leave the
insertion's opener alone on its line once accepted, and at the start of the text's line once
rejected. Deciding either of their ids decides both, in the editor and on the
command line.

A block key (Return, Shift-Return, Backspace, Delete, Tab, Shift-Tab) that is refused is asked about
the same way, with Track Changes on or off, where accepting the pending changes around the caret
(in the same order: its unit, then the units next to it) lets the key be made: Delete before an item
whose only text is Bo Chen's deletion, Tab in an empty item that his line break made. Make Edit
accepts them and makes the key on the text they leave, tracked with Track Changes on, as one step.
This question comes before the one of making the key without tracking: a change whose acceptance
lets the key be made was what it was refused for. Where accepting doesn't let the key be made (an
item emptied under a line of text still reads as that text's underline), the refusal stands. A key
that the format, not the editor, would refuse with Track Changes on is asked about the same way where
another person's change is near it: Backspace at a file's first item, whose line Bo Chen's split ends
(`- one<!--split k3x9-->`⏎`- two`), asks to accept the split, and Make Edit takes the item out of its
list, tracked (#1862).

### 3.14 Moving blocks

A move of whole blocks to another place among their siblings (⌥↑ and ⌥↓, a drag to a drop line) is
written with no mark of its own: it is the deletion of the blocks where they stood and the insertion
of the same text where they land, which every edit can already be written as, with one `group` on
the marks (§2.2), so that they are accepted or rejected together, and every order of deciding them
reads alike, like any deletion and insertion. Accepting both gives the blocks at the new place,
rejecting both at the old. (Rows and columns of a table are moved by `move` links; they are not
blocks of the document's own flow, §3.7.)

Where the move is written as insertions and deletions (the fine form, not the widened substitution
below), the ledger links them as it links the halves of a moved row: each insertion's entry names
the first deletion of the group in `move`, and each deletion's names the first insertion. The link
changes no reading and no decision: every order of deciding reads as it did, and the group still
decides the marks together, so that a half of a move that has a group (unlike a half with none, §3.7)
is decided like any mark. What it adds is that a reader can tell a move from an insertion and a
deletion that happen to share text: Redlines names it `Moved block` on one card, draws the new
place with a double underline and strikes the old place's text (or picture, or ghost table) with
two lines, as the two places of a moved row, after Word's marks for a move. A move written as a
widened substitution is a replacement, and is drawn as one: one line through its old text.

A link whose partner is gone is ignored, and dropped when the ledger is next written: the block moved
again, or deleted at its new place, leaves the first deletion's `move` naming a mark that no longer
exists, as a deleted moved row does (§3.7). A deletion typed right next to the old place is a
deletion of its own, as beside any other deletion with a link: it is no longer taken into the move's
deletion.

- **The unit.** A move takes a run of siblings under one parent, as `widen-units.ts` reads them: a
  paragraph, a heading, a code block, a table, a quote or a list at the top of the file, a block of
  a quote, an item of a list. A caret in a paragraph moves the paragraph; in an item, the item with
  what is nested in it; in an item's own nested list or quote, the unit there; a selection that
  covers a whole list, quote or item moves it, and one across several siblings moves them all. A
  block moves among its own siblings only: an item stays in its list, and a block in its quote.
  Nothing moves above the first sibling or below the last, and the command says so.
  A fenced code block that nothing closes holds the rest of its container, so it has nowhere to go
  as it is: the move writes its closing fence first (on the block's last line when that is empty,
  and on a new line under it otherwise, in the opening fence's container syntax), tracked with
  Track Changes on, and moves the closed block, in one step to undo (#1203). Where the closed block
  would have nowhere to go either (it is the only block), nothing is written.
- **The text.** The moved text is the newest view of the blocks, with the break that the siblings
  have between them, with one blank line at most: a second blank line between them (as the two
  line breaks a tracked Return at a soft line break writes, §3.4) is not carried into the moved
  text. Ordered lists keep their written numbers.
- **The blocks' own marks go with them (#1569).** Where the blocks hold marks wholly inside them
  (another person's insertion, deletion, replacement, comment or highlight, or the mover's own), the
  copy carries them: the move is written as it would be of the blocks as the original view reads
  them, a deletion at the old place whose old text is that and an insertion at the new, and the marks
  are put back live in the copy, the move's insertion split around an insertion (§3.6). That is the
  shape of a move whose copy someone edits afterwards, and it is decided so (Changes in the copy,
  below): rejecting the move puts everything back exactly, accepting it leaves the marks pending at
  the new place, and the marks stay their authors', decided on their own. A mark of the blocks' own
  starts in their text and ends there, or with the markers right after their last text on its line
  (a deletion of their last words). The write is kept only where it is decided so: the copy reads as one that carries its marks, rejecting the move gives the
  body back byte for byte, accepting it gives the file's own text moved, marks and all, and the
  original view is the file's. It isn't tried, and the move is written by the rules below, where a
  mark reaches out of the blocks, starts or ends at the copy's edge (an insertion there stands beside
  the move's insertion, #1517), belongs to a group (an earlier move, a table's rows or columns) or is
  a split or a format change, and where the blocks' own move has no fine form (an item moved to the
  top of its list, a table moved past a fence).
- **When a fine write isn't sound.** The same text can be written by the siblings that the run passes
  moving the other way (the same file when accepted), and if neither is sound the move is widened to
  the blocks from the old place to the new, one substitution that keeps others' changes in its
  old text (§3.12). A move that reaches more blocks than a widened edit may is not refused: the
  person is asked first, and the move is made as plain edits, untracked, as Word does (§3.13).
  So is a move that leaves two lists side by side (a paragraph between them moved away, or a list
  moved up to one): the newest view reads them as one list and the marker between them in the file
  reads two, so no fine write is tried, and where no unit passes either, the person is asked (#883).
- **A table's rows are not split (#1279).** A table moves, to any gap, as other blocks do: the deletion
  at the old place holds the table's lines, the insertion at the new place wraps the whole table, and
  the break that sets it apart is one split before it (on the previous block's line, or after it at
  the end of the file), so that the blocks the move passes are not touched, and another person's
  changes in them stay pending, decided only by their author. The rows inside the insertion are one
  line break apart as text of the change, with no split on each: a row that ends in a marker is not a
  delimiter row, and the file with the move pending would read the table as a paragraph. The same
  holds for any text written with Track Changes on that holds the rows of a table, typed, pasted or
  moved, whether the table is a block of its own or in a list item or a quote. At the top of the
  file the opener of the insertion stands alone on the line before the table, as §3.3 has it, and
  the closer alone after it. Judged by micromark (`block-move-table.test.ts`, with a paragraph's
  move beside it for the count of decisions refused, and `block-move-table-bo.test.ts`, which passes
  another person's insertion, deletion, substitution, comment and split): every order of accept and
  reject reads alike, rejecting Ada's move gives the body back byte for byte, and accepting it
  leaves the other person's marks as they were. A table has no limit on how many blocks it passes.
  Where no fine form reads alike, a table is never widened across another person's pending changes,
  since a replacement that holds them in its old text would turn them into plain text when it is
  accepted: the person is asked first and the move is made untracked (§3.13), as for any edit no unit
  can hold. (A format change of another person's in a block the move passes is such a case; a table
  that holds another person's change is moved as the next rule says.)
- **Where the copy can't carry them, a block that holds a pending change stays where it is
  (#1373).** A table that holds another person's pending change, and any block that holds a pending
  change of no group, anyone's, is moved as the blocks it passes moving the other way, to where the table was, put in on either
  side of the break there: the same file once accepted, one change of the mover's (a deletion and
  an insertion in one group, linked as a move), and nothing in the table is touched. Their change
  stays theirs, at its place, and is decided on its own; accepting or rejecting the move never
  decides it, and every order of the decisions reads alike. The table itself is never deleted and
  written again, which would leave their change in the deleted text and its newest text in the
  copy, and accepting the move would then decide it. The write is kept only where its card decides
  it as one change: rejecting its group gives the file back byte for byte, and accepting it gives the
  plain move. Where no such write is known, another block is written by the rules below, and a
  table that holds another person's change asks first, as above (#1463): since its copy carries
  their change, that is left for a table moved past a fence, where a table with no marks is widened
  too, for the blocks it passes holding a pending change where the copy can't carry it, and for a
  a widened move that reaches the copy of a move that carries marks, whatever block moves: a
  replacement that took in that copy would hold it in no old text.
- **A second move among the mover's own pending move** is one move from where the blocks stood
  before it, with one card. Where the mover moves blocks again among the siblings of a pending move of
  her own, and that move's copy carries marks or another mark lies among the blocks the two moves
  reach, her move is taken back (its copy at the old place again, with its marks), and the order she
  asks for is reached from there: by no move at all, where it is the order before (a move back, the
  copy moved back to the old place or a block moved back past it), the first move taken back; by one
  move of a run of the blocks, those she moved where they can be, written by the rules above. It is
  kept only where every other mark is still a mark there, which no move from the old place would
  decide; otherwise, and where the order is no one move from the old one, the move is written as any
  other. Any move is kept as a fine write only where its card decides it as one change (a write into
  an earlier move's insertion is not), and a fine write that touches the copy of a move that carries
  marks is not used, since that move's decisions read it otherwise in some orders: such a move is
  widened, or asked about where no unit holds it, as a block moved past a list item whose copy
  carries another person's change is (the review of #1617, where rejecting a second move written
  into the first left a heading glued to the paragraph).
- **Pending changes in the blocks.** Where the blocks a move takes out hold a pending change (an
  insertion, deletion, replacement, split or format change, whoever made it) that neither rule above
  writes, the move is written as the widened replacement at once: the fine write would put the deletions among the markers of
  another person's insertion, a mark on each line, and those read otherwise when some are decided
  and others not (#1052). Where no unit holds the replacement, the fine write is tried after it.
- **Changes in the copy (#1463).** The copy at the new place is the insertion of a move, and what
  anyone does in it afterwards is a change of its own, as in a moved row (§3.7): typing, deleting,
  replacing, comments and inline format changes stand in the copy as marks, live, the move's
  insertion split around an insertion (§3.6). That holds for the mover too: the copy is no insertion
  of hers to extend or take text out of, or to take an inline format's syntax as typed text (§2.6), and nor
  are the move's splits, so that what she types there is not taken back by rejecting the move, and
  the kept copy stays the copy as the original view reads it. A format change of text in the copy is
  written so where the copy holds the whole range and no other person's change is in its paragraph
  (#1517): the move's insertion and splits around the block are not in its way (§2.6), and the walk
  of its decisions leaves the move pending, since either half decides the whole move and takes the
  block, syntax and all, to one place or the other. Elsewhere it is written as before (§2.6). Where the copy
  holds such marks, and the kept copy (the deletion's old text) is the copy as the original view
  reads it, with the break that set it apart before or after it (and, for a list item, the bullet of
  the next item), the move is decided as a moved row is:
  - either half decides the whole move, its splits with it;
  - rejecting it takes the copy itself back to the old place, in place of the deletion, with the marks
    in it as they are, and what the kept copy holds around it: the marks stay pending, and theirs,
    and the move never decides them;
  - accepting it takes the deletion and the move's markers away, and leaves the marks in the copy
    pending at the new place;
  - accepting a change in the copy writes the kept copy again, as the copy then reads with what is
    still pending in it rejected, so that the original view, and the copy that rejecting the move
    gives back, hold the decision (#475). The pieces of the move's insertion are one again around
    what stands between them, an accepted insertion of theirs, a comment, a highlight or a deletion,
    and split again around another insertion only, which no insertion holds (§3.6). An insertion
    that stands right between two pieces is decided, either way, with the move's closer in front of
    it and its opener after it, so that no marker of the move is left where its opener stood (at
    the start of an item's text, say). Every order of the decisions reads alike, in a file with LF
    or CRLF line breaks.
  - **The copy's edges (#1517).** Typing at the copy's very first or last character, by anyone, the
    mover included, is written beside the move's insertion, as at the edge of any insertion that
    isn't the typist's own (§3.6), and is the copy's all the same: an insertion of no group whose
    pieces stand right against the move's insertion, one after another, on the copy's lines (back
    from a first opener that has no carrier of its own, and on from the last closer) is in the copy,
    with what stands between its pieces, so that the copy is the same whichever of them is decided
    first. Only typing at the copy's own start or end is its edge: the run back from the first opener
    starts the copy's block (its first opener has a carrier, or nothing but a container's prefix
    stands before it on its line), and the run on from the last closer ends it (nothing but markers
    after it on its line). Text typed at the end of a list item next to a moved item's copy (whose
    first opener stands at the end of the item above, before the move's split) is that item's, and
    so is text at the start of the block after the copy, whatever is decided first (the review of
    #1647). Rejecting the move takes it back with the block, pending. Accepting it, the move pending,
    makes its markers the move's insertion's, joined to the pieces they meet, so that its text is the
    copy's text and the kept copy is written again with it.

  A copy with no marks in it is decided as an insertion and a deletion, which reads the same. So is a
  copy whose kept copy says otherwise (text the mover typed into it as her own insertion, as earlier
  builds wrote it, at its edges too), and one whose marks can't stand at the old place as they are
  (the decision would change the original view): there the marks in the copy go with its insertion,
  as in any insertion. A comment or a highlight across the copy's edge, at its start or its end, is
  no part of the copy (#1517): it stays where it is, as an annotation does on text that a decision
  takes away, and keeps its end outside the copy, so that rejecting the move leaves it on the text
  outside, and the copy goes back without its marker, carrying the other marks in it. (Before, such
  a comment made the move an insertion and a deletion, and rejecting it took another person's change
  in the copy away with the copy; with one across the end, two orders read otherwise.) Where such a
  note is all that touches the copy, the copy is decided as an insertion and a deletion, but either
  half still decides the whole move: a comment from a moved table's last cell out past it ends after
  the move's split, and with the halves decided apart its markers would be left around the split
  alone, which no decision could take. A deletion
  across the copy's start joins the block before it to the copy, and neither half of it could stand
  once the move is decided otherwise: it is widened over the whole move, as one across the end is
  (below). Where no unit holds the whole move, it is written at its grain, and the copy, which holds
  a change reaching out of it, is decided as an insertion and a deletion: either half still decides
  the whole move, and accepting a change in the copy still writes the kept copy again, so that every
  order reads alike, but rejecting the move takes the copy away with what is in it. The same holds
  after the deleting person typed in the copy (#1818): their insertion splits the move's in two in
  the file, and folds into their replacement, whose old text holds the move whole. Tested:
  `block-move-copy-edges.test.ts` (a comment and a highlight across the start and the end of a
  paragraph moved down and up, with another person's typing in the copy, and from a moved table's
  last cell out past it, alone or with another person's deletion in the copy; a deletion across the
  copy's start and of the break before it, first or after typing in the copy, and of the break
  that starts a moved list item's copy; LF and CRLF; in every order, exactly) and the keys' own,
  `move-copy-join.test.ts` (⌫ at the copy's start, ⌦ before it, first or after typing in the copy).
  - **An edit widened over the copy (#1517).** A replacement (§3.12) that takes in the copy takes in
    the whole move: the kept copy, the copy, the move's splits and the text after their breaks, with
    the blocks between them. Deleting the whole copy, a block format change in it (and an inline one
    where another person's change is in its paragraph too), deleting a row or a column of a moved
    table, and a deletion across the copy's start or its end (⌫ at the copy's start, ⌦ at the end of
    the block before it, which join the two; for a list item's copy, whose opener and split stand at
    the end of the item above, the break after them) are written so. The move stands in
    the old text with its link, decided there as in the file: rejecting the replacement gives it
    back pending, and accepting it takes the move with the old text, so the block is never left at
    both places. Where no unit holds the whole move (more than eight blocks, `WIDEN_MOST_BLOCKS`, or
    no unit passes), the unit that holds the edit is written, and the move's link is dropped: the
    two are an insertion and a deletion from then on, since no decision in the old text could reach
    the kept copy. While the replacement is pending, its new text is what the newest view reads,
    whatever is decided in the old: rejecting the move there doesn't take the block back to the old
    place until the replacement is rejected too. An edit written inside the copy, as in a moved row,
    which the move would carry back, is left in #1517: another person's block format change (heading, quote, list; the mover's is typed text in her copy), a whole-copy deletion.
    Moving a row or a column of a moved table is written so too: its old place would be kept below the
    table, after the move's closer and split, outside the copy (§3.7, "The table's end"). A row inserted in a
    moved table, below its last row too, and a column inserted in it are written in the copy, and the
    move carries them back.

  Tested: `block-move-carried.test.ts`
  (another person's insertion, deletion and substitution in a moved table, up and down; their
  insertion, deletion, substitution and comment in a moved paragraph, and the mover's own, inside the
  copy and at its edges; another person's typing at the edges of a paragraph, a table and an item,
  and a third person's insertion in it; a comment, a highlight, a third person's insertion and deletion on and in their
  insertion; a list item; the file's last block, moved up; a paragraph and a table in a CRLF file; in
  every order, exactly) and `block-move-carried-random.test.ts` (moves of paragraphs, headings,
  tables, lists and quotes, edited in the copy by another person or by the mover, and again, nested,
  by a third, judged by micromark), `block-move-copy-format.test.ts` (a word made bold in a moved
  paragraph, the file's last block, a heading, a list item and a table's cell, moved down and up, by
  another person and by the mover, LF and CRLF: rejecting the move from its card gives the file the
  same change makes before the move, byte for byte; in every order, exactly), and
  `block-move-widened.test.ts` (the whole copy deleted, a row and a column of a moved table deleted,
  a deletion across the copy's end, and a move past more blocks than a replacement holds; in every
  order, exactly).

  **A deletion out of a list item's copy past its end (#1831).** A paragraph's copy ends past its
  break, which the mover inserted, so a deletion from inside it past its end has no fine form and is
  widened over the whole move (above). A list item's copy ends at its text's end, before the line
  break, and the fine form of the same deletion, one half in the copy and one after it, is a write
  the format accepts: once another person's change is in the copy, which the move then carries, it
  read otherwise in some orders (rejecting the move took the half in the copy back with the copy and
  left the half after it to join what stood there). A deletion that starts in a moved copy, after its
  first opener, and runs past its last closer across a line break is widened over the whole move
  too, with or without a change in the copy, as for a paragraph, and the keys write the same. Where
  no unit holds the whole move, the fine form stands as before. Tested:
  `block-move-item-end.test.ts` (a list item moved down and up, with nothing, another person's
  typing or their deletion in the copy, the deletion by them or by the mover, LF and CRLF: one
  replacement, every order alike, exactly, and rejecting it gives the file before the deletion with
  the deleter's own changes rejected) and the keys' own, `move-item-end.test.ts` (⌫ over the copy's
  end, first or after typing in the copy).
- **What the move must not break.** A fine write that puts a marker right after a tag alone on its
  line (CommonMark's seventh kind of HTML block, a picture given a size) or a thematic break is not
  used: the line would read as a paragraph, and a closer there goes on the next line (§3.5). The next way is tried, then
  the widened one. A move writes a blank line above a list where it makes an item that
  can't start a list under a line of text the first of its siblings (an empty item, or a number other
  than 1), and between an HTML block and the block it is put beside (an HTML block takes the next line
  as its own); the blank line is the only text a move writes outside its marks. A plain move of text
  with pending changes carries them with it, as it does comments (the file's own text is taken out
  and put in). A code block whose fence nothing closes has no place to go, since it holds the blocks
  after it wherever it stands: the command is disabled and says why (#1103).
- **Track Changes off.** The same two edits are made plain, and the moved text is the file's own,
  markers included, where the blocks hold a comment or a highlight: its markers go with it, so a
  comment stays on the words it was on, and no marker is left alone on a line where it would split
  a list (#1052). The text goes as it is written, taken out of the old place and put in at the new,
  not typed (typed text may hold no markup). Where a mark reaches out of the blocks, the move is
  written as typed text, and the marks that reach out keep a point where the text was.

### 3.15 HTML with a Markdown twin

A block of HTML of one of these shapes has an exact Markdown form, its **twin**, and a command that
changes the block's structure (a heading's level, Tab in a list, a row or a column) converts it first.
The text of the HTML is edited as it is written, with no conversion.

| HTML (a top-level block, on its own lines)                                    | Twin                 |
| ----------------------------------------------------------------------------- | -------------------- |
| `<h1>` to `<h6>`, no attributes, one line of inline content                   | `#` to `######`      |
| `<hr>`, `<hr/>`, `<hr />`                                                     | `---` (`***` under a line of text) |
| `<pre><code>` with plain text, the five entities of code only                 | a fence, longer than any run of backticks in the code |
| `<blockquote>` of lines of inline content, or of `<p>`s of it                 | `>` lines (`>` alone between paragraphs) |
| `<ul>`, `<ol>` (`start` only), `<li>` of inline content, with nested lists    | `-` and `1.` items, nested by their marker's width |
| `<table>` with a header row of `<th>`, rows of `<td>`, and `align` kept per column | a pipe table with its delimiter row |

**Exact** means the twin renders as the HTML did in GitHub's renderer (micromark 4.0.2 with GFM): the
same elements, text and attributes, apart from what HTML itself ignores (white space between tags,
the `thead` and `tbody` that rows sit in, the paragraph Markdown puts in a quote). To be sure of it,
text is carried over only when no character in it means anything to Markdown: letters, numbers,
spaces and `. , ; : ' " ? ! % ( ) + - / = ^ { } #` and entities, plain inline tags (`b`, `i`, `code`,
`a`, `br` and the like, with plain attributes) in pairs, and no address that Markdown would link
(`www.`, `http:`), no `*`, `_`, `` ` ``, `[`, `]`, `\`, `|`, `~`, `$`, `@` or `<` that starts anything
else, no line that starts like another block (`#`, `-`, `+`, `>`, `1.`), and no `#` at the end. A list
that isn't numbered from 1, a table and a numbered sublist need a blank line above, or a line of text
would swallow them. Anything more than the twin has (an attribute, a span, a caption, a `<p>` in an
item, a pending change or a comment in the block, a block in a quote or an item) is **no twin**.

With Track Changes **on** the conversion is a substitution (§3.4) of the block's lines by the twin,
one change whose ledger entry has a `note` that names it ("Converted the `<h2>` heading to
Markdown"): accepting it gives the Markdown, rejecting it gives back the HTML. A block change can't
start at a pending change, so a command that can say what it makes of the twin (a heading's level)
is written into the same substitution; any other command runs after the conversion, and says why when
it is refused. With Track Changes **off** the block is replaced. Where there is no twin the command is
disabled, and its hint says why.

## 4. Comments

A comment thread is anchored in the body and stored in the ledger under the same id.

- **Anchors:** `<!--cmt ID-->text<!--/ID-->` for a range, `<!--cmt ID-->` alone for a point. A
  range that spans blocks is written as one segment, its opener in the first block and its closer
  in the last, so that moves, deletions and decisions keep it whole. A reader also takes one segment
  per block with the same id, which other tools may write. It may contain any marks and
  overlap other comments and highlights. A range of whole blocks, from the first column of a
  paragraph, item, quote or heading to the first column of the next block, starts at the text
  after the prefix (`- `, `> `, `## `) and ends where the last block's text ends. A range that
  starts on a blank line, one with nothing on it but its container's prefix (a quote's `>`, an
  item's indentation), starts where the text above it ends, as at the start of any line; at the
  start of the body, and under another blank line, where no text is right above it, it starts at
  the text of the block below: an opener alone on the blank line would take its line break for its
  carrier (§3.3). A range that reaches into the ledger, as select all does by ending at the end of
  the file, ends where the body does, for a comment's as for a highlight's: no anchor is written in
  the ledger or after it (§5.1), and a point at the very end of the file is at the end of the body.
  **An end that falls in an HTML block** (a `<div>` and its lines, a `<!-- note -->`, in the body, in
  a quote or in a list item) is widened, not refused: the range starts at the block's first
  character if it starts inside the block, and ends at the block's last if it ends inside it, and
  a point inside the block becomes the whole block. The block is one thing to the person, drawn
  rendered with its raw text hidden, and a marker inside its lines would be text of the block.
  The opener of a range that starts a block has a line of its own (§3.3). Highlights do the same.
  The blocks are read as CommonMark reads the text without its markers; a text that the reader
  doesn't know (one with tabs or a lone carriage return) is not widened.
  **An end that falls in a code span** is widened the same way (#1601): the range starts at the
  span's first backtick, or ends after its last, and a point inside it goes in front of it, as the
  refusal of it told the person to do. Only a span with no backtick and no `*`, `_` or `~` right
  outside it is so widened, whose edges every reader agrees on and where a marker changes no
  emphasis. Anywhere else the end is refused as before (`inside-code`), and so is an anchor whose
  markers micromark reads in code, or that would stand between two backticks, which would pair
  the spans of a run otherwise. A closer after a table row's last pipe is no code: micromark drops
  it from the row, as a cell past the header's, and the format reads it there (§3.7), whatever
  backticks the file holds. Highlights do the same.
  An edit that makes a code span over part of an anchor widens the anchor the same way, whoever's
  it is (#2493): Code over part of another person's highlight or comment moves their opener to the
  span's first backtick and their closer after its last (an opener that then starts a block's text
  has a line of its own, with a blank line after it, §3.3), and the format is written beside the
  anchor, tracked or not; the editor says so ("Bo Chen's highlight now covers all of the code.").
  Their entry is not written: the same id, author and time. Rejecting the format leaves the anchor
  grown, on the words as they were. Where §5 widens no such end (a backtick or `*`, `_` or `~`
  right outside the span), or the file already has their marker starting a line of text
  (`line-start-marker`), the edit is refused in words that name their highlight or comment.
  A range that ends right after the closing `_` of emphasis that ends the body has no place for
  its closer: a marker there would change how the `_` flanks (§3.1, rule 5), and the next place is
  past the ledger. It is refused, with the error code `no-legal-placement` and "There is no place
  for the markers of this comment."; the text inside the underscores can be anchored.
- **Highlights** (§2.2) are anchored as comments are, and have no thread:
  `<!--hl ID-->text<!--/ID-->`, a range that may span blocks, with its entry in `marks` (§5.4).
  Making one changes no text. Its ends are placed as a comment's are (above, and §3.1 to §3.3,
  at the end of the body too), and it is refused where a comment's anchor is, in words about
  highlights: in code or an HTML comment, where its markers
  would not be read (`inside-code`, "A highlight can't be made inside code or an HTML comment, …"),
  in front matter (`front-matter`, "A highlight can't be made in front matter yet. Select text in
  the body instead."), where no place keeps the text as it reads (`no-legal-placement`, with the
  reason, and "Select other text to highlight."), and across rows of a table, or out of it, while a
  row is inserted or moved and pending in it, where its ends can't be taken to rows that are not
  pending first (§3.7). A highlight has no point form, and covers text: a range that covers no
  text that reads in the newest view, once its ends are placed, is refused with the error code
  `empty-range` ("Select some text to highlight."). That is a point, the line breaks between two
  blocks, markers alone (the opener or the closer of an insertion, a comment's anchor, a
  highlight's), or a deletion alone, whose old text is in no view. A range that holds a deletion
  and text is made, and covers the deletion. (Dismissing a highlight over markers alone would not
  give the file back: over a comment and a deletion alone, it would leave the comment a point.)
  Accepting or rejecting a highlight, which dismisses it and leaves the text, takes it away again.
- **Typing** at the end of a comment's range extends it. Typing at its start doesn't. A highlight's
  range takes typed text the same way, with Track Changes on or off. A line break is not text of
  the range: Enter at its end goes after the closer, and in front of it after the opener, so that
  no marker starts a line (§3.10). But where the opener ends its line, a range that starts with the
  line break (`- one<!--cmt c3c3-->`⏎`- two<!--/c3c3-->`), Enter that makes a new item goes in front
  of the opener: the new item stays outside the range, and the opener follows its bullet
  (`- one`⏎`- <!--cmt c3c3-->`⏎`- two<!--/c3c3-->`), where it starts no line (#1570). Before, the new
  item was in the range. Where the items under the opener's line are nested deeper
  (`- one<!--cmt c3c3-->`⏎`  - two<!--/c3c3-->`), the opener after the new item's bullet would take
  its line break (§3.3) and bring the nested item up onto the new item's line; the opener goes to
  the first nested item instead, alone after its marker (after its box, for a task item, where GFM
  reads the box), with that item's text on the next line
  (`- one`⏎`- `⏎`  - <!--cmt c3c3-->`⏎`    two<!--/c3c3-->`): the new item stays outside the range,
  which now starts where the nested items do, with Track Changes on (beside the new item's split)
  and off. A marker of a comment or a highlight moved is no change to decide.
- **A comment about a change,** like Word's comment on an insertion, has `about: ID` in the
  ledger and a point anchor right after the mark, so it keeps its place when the mark is accepted
  or rejected.
- **Comments on deleted text stay.** When all the text a comment covers is deleted and the
  deletion is accepted, or a covered insertion is rejected, the thread becomes a point comment at
  that place. The ledger keeps the covered text in `quote`, recorded when the comment is created,
  as the newest view shows it (without markers or deleted text); recording it when the range
  empties would make the result depend on the order of decisions. Word
  deletes such comments. Redlines keeps them, and shows them as "On deleted text". Word export
  anchors them to the nearest surviving word, because Word has no empty ranges. A comment that
  covers only part of the removed text keeps the rest of its range, and a range of a comment that
  has several loses only the segment that covered nothing. A range that covers no text (nothing, or
  only markers), in text that a decision removes on both sides of it, is emptied with that text: a
  comment's becomes a point comment there, and a highlight goes. Its closer would otherwise stay
  behind its opener where the removal leaves them, which can be the start of a block, where each
  would need a line of its own.

  ```markdown
  <!--cmt c8d2--><!--del b4rt Uptime target is 99.9%.--><!--/c8d2-->
  ```

- **Replies** are one level deep, in conversation order, as in Word.
- **Likes** are the reaction Word keeps. Other reactions are allowed; Word export keeps only the
  likes.
- **Resolved is a state.** A thread with `resolved` is resolved. Replying to a resolved thread in
  the editor reopens it by removing `resolved`, as Google Docs does. A resolve and a reply made at
  the same time, live or in a merge, leave the thread resolved, and the editor flags the newer
  reply.
- **Assignment,** as in Word: `assigned` names a person and `done` marks the task complete.
- **Mentions** are `@handle` in comment text, at the start or after a space or punctuation, where
  the handle is in `people`. Anything else, such as an email address, is plain text. Mentioning
  someone adds them to `people`, and the editor shows the mention as `@Display Name`. Mentions
  never go in the body: in pandoc files, `@key` in the body is a citation.
- **Edits** to a comment or a reply are allowed only to its author and are not tracked. `edited`
  holds the time of the last one, on the thread for its first comment and on the reply for a
  reply. An edit changes the text and `edited`, and nothing else in the file.
- **Deleting** is its author's too, and is not tracked. A reply is deleted on its own. The author
  of a thread's first comment deletes the thread: its replies, whoever wrote them, and its anchor,
  whose text stays. An anchor in the old text of a pending replacement (§3.12) goes from that old
  text, at any depth, as it would go from the file before the edit, and the new text is not
  touched: rejecting the replacement afterwards gives the file before the edit without the
  comment, and no marker of a thread that is gone comes back (#1753).
- **Edits and deletions meet the same way wherever they meet.** In a session, and in a merge
  (§7.4), a comment's or a reply's `text` and `edited` are taken together, from the side whose
  `edited` is later (with no edit on one side, from the side that edited). A deletion beats an
  edit made against the same text, of a thread or of a reply: the comment is gone, as someone
  meant it to be. A thread that the other side changed otherwise (a new reply, a like, a resolve)
  stays, as any change against a removal does.
- **A thread leaves the file** only when someone deletes it. A thread whose anchor is gone, for
  example after a hand edit, is kept and shown as detached until someone deletes it, or attaches
  it again: its anchor is then written on the text chosen, as a new comment's is, under the
  thread's own id, and `quote` becomes that text. Nothing else in the thread changes, and a
  marker of its id left in the text without its pair goes in the same edit. A thread is detached
  only when no anchor of it is anywhere (the parser warns `orphan-thread`): one anchored in the
  old text of a pending replacement is not (§3.12). It stays with that replacement and comes back
  with it if the replacement is rejected, and it is never attached again.

## 5. The ledger

### 5.1 Placement

The ledger is one HTML comment at the end of the file, after a blank line. It starts with
`<!-- redlines` on its own line, ends with `-->` on its own line, and holds a YAML mapping, like
front matter in R Markdown and Quarto.

- The word `redlines` comes first, so other tools don't mistake the comment for their own. Marp,
  for one, reads a leading YAML comment as slide settings.
- The ledger appears with the first tracked change, comment or setting, and is removed when
  nothing is left in it. Redlines writes the settings only when it saves a file for another
  reason (§5.6), and the view is one that never keeps a ledger: a file with no ledger gets none for
  it, and a ledger left with nothing but a view is removed. Turning Track Changes on makes no ledger
  either: the first tracked change does, and `tracking: everyone` goes in with the next save.
- The file's last line break stays its last. The ledger goes in front of it, after a blank line
  of two line breaks, also in a file with no text, where the blank line keeps what is typed first
  apart from the ledger; a file without a final line break ends with `-->`. The ledger's lines end in the file's line break (§2.5), and
  so do the two of its blank line, except after a body that ends in a CR alone: there they are
  two CRLFs, because an LF would make one CRLF of that CR and itself for a CommonMark reader.
  The blank line is written with a new ledger only: writing the ledger again leaves the blank
  line that is there as it is, whatever its line breaks, but for CRs alone (below).
- Removing the ledger takes away just what adding it put in, its blank line and the comment, and
  leaves the rest of the file as it was (§9.2). What rejecting a change puts back is the change's
  own: the line breaks of its old text are written as §2.5 says.
- A reader takes as the ledger's own the two LFs or two CRLFs in front of it, or the one LF or
  CRLF that a tool may leave (§9.5). A CR in front of them is the body's, a line break of its
  own. The line break after `-->` is the body's, so a file written before this rule, whose ledger
  always ended with a line break, reads as a body that had one.
- A `<!-- redlines` comment that a CR alone precedes, or whose first line ends in a CR alone, is a
  ledger that can't be read, as one with a merge conflict in it is: Redlines changes nothing in
  it, and writes no second ledger beside it. The editor wrote such ledgers before in files whose
  first line break is a CR. It still reads them, and with the next edit writes them again with the
  line breaks above.
- A ledger whose YAML builds, through its aliases, a value that holds itself, where the reader
  reads that value, can't be read either: no reading of it ends. The value can hold itself through
  an alias inside it (`bcdf: &x {by: ada, self: *x}`, `wobble: &x [[*x]]`), or through an anchor
  set in a key and named in a value (`wobble: &x {? &k {v: *x} : 1, other: *k}`). Redlines changes
  nothing in it, as above, and reading it says the ledger is damaged. A map that is a key is read
  as text, so a key that names the map it stands in (`&x {? *x : 1}`) is read as before, and so is
  such a value where the reader takes only text: in a setting, a version, a mark's `at` or note, and
  a reply's text or `likes`. A mark's `by` and a person's name are no such places: a value there
  that is not text is a damaged ledger, whether it holds itself or not.
- Text after the ledger is tolerated, though the editor never puts any there. It stays where it
  is: the ledger is written again in place, and removing the ledger leaves that text after the
  body. A change that another tool makes there stays there, and has its entry in the ledger in
  front of it, the file's last.
- Documents joined by Quarto includes or knitr child documents can contain several ledgers, one
  for each part. A marker reads the first ledger after it, and a marker after the last ledger
  reads the last, so each part keeps its authors and times. A mark's entry, and a comment's
  thread, are read from that ledger only: an entry that stands in a ledger in front of its
  marker is not read for it, and the mark shows with no author or time, as one with no entry
  does (§2.4). The settings (`tracking`, `view`, `history`) and the keys of a later version are
  the last ledger's, and people are everyone that any ledger lists, the last ledger's entry for a
  handle first. Redlines writes a new change's entry into the first ledger after its marker, a
  person new to that ledger with it, and leaves the other ledgers as they are, so that the parts
  can be split apart again and each is the file it was. A ledger left with no mark, comment or
  setting by a decision goes with its blank line, as the only ledger of a file does. The views
  (§8) show none of them. The editor always writes one ledger when it starts a file's.
- The ledger never goes in front matter. A `<!-- redlines` comment inside code is not a ledger
  (§2.1).
- A `<!--` with no `-->` of its own, anywhere in the text, opens a comment that runs to the first
  `-->` after it, and in a file with a ledger that is the ledger's own. A reader (and every other
  renderer) then finds no ledger and no marks, though the ledger is in the file. Redlines refuses
  every edit that writes a change or a ledger in such a file, a tracked edit or a table operation, and says the file ends inside a code block or comment that never closes ("Close it, then try again."), so that the file keeps exactly
  one ledger, and the `<!--` stays text until its owner closes or removes it. Once the comment is
  closed, or removed, the ledger is read again and edits write as they always do.

### 5.2 Keys

```yaml
# If git shows a merge conflict in this block, keep both sides. The order of entries doesn't matter.
version: 1
tracking: everyone
view: redlines
history: full
people:
  ada: {name: Ada Lovelace, email: ada@example.org, accounts: [github:ada-l]}
  alex-kim: {name: Alex Kim, email: alex.kim@example.org}
  alex-kim-2: {name: Alex Kim, email: akim@law.example, org: Example Law}
  claude-ada: {name: Claude, agent: true, for: ada}
marks:
  m4vf: {by: alex-kim, at: 2026-10-13T22:31Z, move: n5vt}
  p7qd: {by: claude-ada, at: 2026-10-13T22:32Z, group: g2rs, note: Matches the roadmap}
  n5vt: {by: alex-kim, at: 2026-10-13T22:31Z, move: m4vf}
comments:
  c8d2:
    by: ada
    at: 2026-10-13T22:36Z
    about: p7qd
    resolved: ada 2026-10-13T22:41Z
    likes:
      - alex-kim-2 2026-10-13T22:39Z
    replies:
      - id: r5tw
        by: claude-ada
        at: 2026-10-13T22:37Z
        text: |-
          The tiers are in the appendix.
    text: |-
      Can we settle this before the review, @claude-ada?
      \
      See the pricing table.
frontmatter:
  - {key: title, by: ada, at: 2026-10-13T22:42Z, was: Launch}
```

| Key           | Holds                                                                                              |
| ------------- | -------------------------------------------------------------------------------------------------- |
| `version`     | The format version, `1`                                                                            |
| `tracking`    | `everyone`: everyone who opens the file in Redlines starts with Track Changes on (§5.6)            |
| `view`        | `clean`, `redlines` or `simple`: the view the file opens in, as last saved (§5.6)                  |
| `history`     | `full`: the file keeps its own history (§6). Absent means `current`                                |
| `people`      | Handles and the people they stand for (§5.3)                                                       |
| `marks`       | Each mark's author and time, and its extras (§5.4)                                                 |
| `comments`    | Comment threads (§4, §5.4)                                                                         |
| `frontmatter` | Pending changes to the YAML front matter (§3.8)                                                    |

Defaults are never written. Unknown keys are kept and ignored, so later versions can add fields.
A ledger whose `version` is a whole number above `1` was written by a later Redlines. It is never
downgraded: it is read with one warning (not one for each field it has that this version doesn't
know), its number and its unknown fields are kept as they were read, and every write puts the same
`version` back. A `version` that is `0`, or not a number, is read with a warning, and the next write
puts `version: 1`.

### 5.3 People

- `people` maps a handle (§2.4) to a person. Fields: `name` (required; what Word shows), `email`,
  `org`, `accounts` (stable ids such as `github:ada-l`, used to
  match the same person across documents; Word's account ids are never written by the import), `aliases` (other names seen on
  import), `agent: true` and `for: HANDLE` for an agent acting for a person, `members` for a team
  that can be mentioned, and `deleted: true` for someone who left; their handle stays.
- A handle is derived from the email's local part, or else from the name, with `-2`, `-3` appended
  on a clash. Two people with the same name get different handles (`alex-kim`, `alex-kim-2`). The
  editor shows the `org` or email when names collide, and Word export appends the `org`, because
  Word identifies authors by name only.
- Renaming someone changes only `name`. Handles never change. The same person found under two
  handles, for example after a merge, keeps the older one and records the other in `aliases`.

### 5.4 Marks, threads and front matter

- **`marks`** has one entry per mark, in document order: `by` and `at` (§2.4), plus the extras
  below when the mark has them. An entry whose mark is no longer in the body is ignored, and removed
  on the next save. A mark without an entry is shown with the author `unknown`, and the parser
  warns.
  - `note`: the author's reason for the change. Agents always give one. When an author edits
    their own pending mark in place (§3.6) and gives a note, the new note replaces the old one; an
    edit with no note leaves it.
  - `group`: the id of a group of marks that are decided together, such as all edits from one
    agent run. A group can hold several edits, each with its own `note`; what is decided together
    is the marks of the group that have the same author and the same `note` (or all have none), so
    each note's marks are one suggestion, and a mark with no `group` is one on its own. Comments are
    not part of one. A client shows a suggestion as one card and accepts or rejects all its marks in
    one step, or none of them when one can't be decided. A decision asked of one mark of a
    suggestion by its id (the command line's `accept` and `reject`, an agent's or a script's) is
    the decision of the whole suggestion: its marks may read right only together (#2161). The
    library's own `accept` and `reject` of one id decide one mark, but for the pair a deletion at a
    line's text start in front of another person's closer is written as (§3.4, #2472): one
    author's deletion whose old text starts with a line break, and a split of the same group, and
    of nothing else, right after the closers that follow it. Either id decides both, as a move's
    halves are decided together.
  - `move`: the id of the other half of a move, a deletion and an insertion that the editor shows
    as "Moved" and Word export writes as `w:moveFrom` and `w:moveTo`.
  - `parts`: for a substitution made by Simplify markup, a literal copy of the marked-up region it
    replaced (§3.6).
- **`comments`** has one entry per thread, keyed by id, in the document order of the anchors.
  Fields, in this order: `by`, `at`, `about`, `edited`, `resolved` (`handle time`), `assigned`,
  `done`, `likes` (a list of `handle time`), `reactions`, `replies` (a list of `id`, `by`, `at`,
  `edited`, `text`), `quote`, `text`. The lists that grow come before the text, so changes made on different
  branches land on different lines (§7.3).
- **`frontmatter`** lists pending changes to front matter, one entry per key: `key`, `by`, `at`,
  and `was`, the old value, absent when the key is new.

### 5.5 YAML rules

The ledger is YAML 1.2, written so that YAML 1.1 readers such as PyYAML and R's `yaml` read the
same values.

- Its first line is a fixed YAML comment for whoever resolves a merge conflict, a person or an AI:
  `# If git shows a merge conflict in this block, keep both sides. The order of entries doesn't matter.`
  (§7.3). Readers ignore it, and the serializer always writes it.
- Readers keep every value a string and reject duplicate keys: the JavaScript `yaml` package with
  `schema: 'failsafe'`, js-yaml with `FAILSAFE_SCHEMA`, PyYAML's `BaseLoader` plus a duplicate
  check, and R's `yaml` with string handlers. The settings `tracking`, `view` and `history`, which
  a merge that keeps both sides can leave twice (§7.3), are the exception: a reader takes each from
  its last line, and the next write puts one.
- Keys are ids, handles and fixed names, none of which YAML can read as another type. They are
  written as they are, without the payload escapes. A key that is not made of letters, digits, `-`
  and `_`, or is a word such as `no`, is written in double quotes. A `--` in a key is written
  `-\x2d`, a YAML escape, so that `--` never appears in the ledger.
  A line break in a key is written `\n` (or `\r`), and U+2028 and U+2029 `\u2028` and `\u2029`, since a key is on one line.
- The text of a comment and of a reply, and the quote a comment keeps of the text it covered, is
  always a literal block (`|-`). Text a person types may
  start with `@`, contain `: ` or ` #`, or say `No`; as a plain or flow scalar, each of these broke
  or changed the value in every parser tested.
- Other strings, a mark's `note` among them, are written inline: the entry of a mark is one line in
  flow style (§5.4, §5.7). A string is plain when it starts with a letter or `_`, holds only
  letters, digits, spaces and the punctuation `_ . @ / + ( ) = ! ' \ | * & % $ ~ ^ < > ; : -`, has
  no `: `, and no `:` or space at its end, and is not a word such as `no` (§2.4). Any other string is
  quoted, because a `,`, `?`, `[`, `]`, `{`, `}` or `#` would end it early in some parser. Times
  are minute-precision strings, written plain (§2.4).
- Values use the payload escapes (§2.5), except that a value may span lines inside a literal block.
  A blank line inside a value is written as a line holding only `\`, because some Markdown tools end
  an HTML comment at a blank line, and a line holding only a literal `\` is written `\\`.
- A literal block takes its indentation from its first line, so spaces at the start of that line
  are written `\x20`. Control characters, which YAML can't hold, are written `\xHH`.
  A backslash right before a control character is written `\\`, so that its `\x` escape doesn't pair
  with it. A line of only spaces and tabs is written with each of them as `\x20` or `\x09`, because
  Markdown tools count such a line as blank and formatters trim it; the reader gives the spaces
  back, with no rule of its own.
- Because values never contain `--`, `-->` can't appear inside the ledger. The ledger never uses
  YAML document markers (`---`).

### 5.6 Settings

- **`tracking: everyone`** works like Word's Track Changes "For Everyone": everyone who opens the
  file in Redlines starts with Track Changes on, under a notice that says so.
  - Redlines records it when the file is saved, as it records the view (below), and not when Track
    Changes is switched. Turning Track Changes on or off in Redlines changes no byte of the file
    and makes no edit, so it never makes a document edited, has no step for Undo, and a document
    that was only switched asks nothing when it is closed. The save that the document needs for
    another reason writes the setting as it was chosen last: `tracking: everyone` goes into the
    ledger when Track Changes is on, and the line is taken out when it is off, so that someone who
    turns it on, makes a change, saves, and opens the file again, or sends it to someone else,
    finds it on, as Word saves Track Changes in the document.
  - Recording it changes that one line, a new line after `version`'s or the line taken out, and no
    other byte of the ledger: a Save never rewrites what a person didn't touch, whatever tool or
    version wrote it. An agent's edits and the `redlines` command line leave it as it is.
  - **It is never a reason for a ledger.** A plain file gets none when Track Changes is turned on,
    nor when it is saved with it on: the first change that is tracked gives the file the ledger
    that holds it (§5.1), and the setting goes in with it at the next save. A ledger that holds
    nothing else doesn't take it, and turning it off in a file whose ledger holds nothing but it
    removes the ledger (§5.1), so the file is as it was.
  - A choice is recorded only if a person made it in the window, and not a window's Track Changes
    that came from Preferences' start for new documents, or from a file that asked for it: a file
    that is opened is as it says, a file that is reloaded and asks for it drops any choice (the
    window follows the file), and a choice that a reloaded file doesn't contradict is kept for the
    next save: a window that has it on while the file no longer asks keeps it on, and records it.
  - A file whose ledger can't be read (§5.1) or whose end is inside a code block or a comment that
    is never closed can have Track Changes turned on, since turning it on writes nothing. No tracked
    change can be written there, so each edit is refused as it is with Track Changes on in any
    file, and says why; the save never fails for the setting, and leaves the ledger as it is.
  - A plain file can't enforce it. It is a default, like Word's Lock Tracking without a password.
    Hosts with real permissions enforce roles themselves.
  - Word export writes it as `w:trackRevisions`, and import reads it back.
  - The value is a word because YAML 1.1 readers read `on` as `true`.
  - A window that reloads the file because it changed on disk reads the setting again: a file that
    newly carries `tracking: everyone` turns Track Changes on, under the same notice, and nothing
    is to be written, since the file asks already. One that no longer carries it leaves
    Track Changes as the window has it, so that nobody's tracking is switched off under them.
- **`view: clean`, `view: redlines` or `view: simple`** is the view the document opens in, the one
  it was in when it was last saved: Clean; Redlines' full markup; or Redlines' simple look, the
  text of Clean with a change bar beside each changed line and the comments kept (design §5.3).
  Redlines opens the file in it, in place of the markup view that the person has remembered, which
  opens the files that have redlines and record none.
  - **Only a document that has redlines opens in it:** pending changes, highlights or comments.
    A new document, a plain Markdown file and a file whose ledger holds nothing to show, such as one
    that only records how it was left, open in Clean, whatever view was used last and whatever the
    ledger says, since there is nothing for another view to show. A file that gains redlines is
    saved with its view, and opens in it.
  - Clean, Redlines and Simple are written. Plain never is: nobody wants a document to open as
    source, and a save made in Plain leaves the view the file had.
  - Switching views never changes the file, and so never makes a document edited. The view is
    written when the file is written for another reason, a Save, so reading a document changes
    nothing and its history stays quiet. An agent's edits, and the `redlines` command line, leave
    it as it is. Recording it changes that one line, its value or a new line after `tracking`'s or
    `version`'s, and no other byte of the ledger: a Save never rewrites what a person didn't touch,
    whatever tool or version wrote it.
  - A view alone is no reason for a ledger. A plain file gets none for it, a ledger that holds
    nothing else doesn't take it, and one left with nothing but a view is removed (§5.1). In a
    file with no changes or comments, Clean, Redlines and Simple look the same anyway, except that
    only the full markup draws ordinary HTML comments (design §5.3), and it opens in Clean.
  - A value other than these three is dropped with a warning, as an unknown `tracking` is.
  - Other readers keep their own rules: an agent's run in a comment always suggests, and a preview
    of the file, such as Quick Look's, always shows it Clean. Word has no setting for it: its
    `w:view` is the page layout (Print, Web, Draft), not how markup is shown.
- **No owners list.** Permissions belong to hosts, not to files.
- **Per-person state never goes in the file:** mode, zoom and text size, the markup view a person
  has remembered, filters, comment drafts, folds, the last version someone saw, and presence. The
  two settings above are the exceptions: they belong to the document, and anyone who saves it
  records them.

### 5.7 Layout

Saving the same state always writes the same bytes, and diffs stay small:

- keys in the order of §5.2;
- `people` sorted by handle, one line each, in flow style, with the fields in the order of §5.3;
- `marks` in document order, one line each, in flow style, with the fields `by`, `at`, `group`,
  `note`, `move`, `parts` in that order;
- `comments` in document order;
- the field order of §5.4 inside each thread;
- fields that a version doesn't know come after the known ones in their person, mark entry, thread
  or reply, and top-level keys that it doesn't write itself, such as `frontmatter`, come after
  `comments`, all in the order they were read.

## 6. History

### 6.1 Pending changes and history

Pending changes are flat, as in Word. Each pending mark is a property of a range of the current
text: inserted, deleted, replaced, reformatted, or inserted and then deleted by someone else.
Nothing nests deeper (§3.6). This model only covers what is pending. Once a change is accepted or
rejected, the text it belonged to may be gone, and Word keeps no record of it.

Redlines therefore has two modes, set by the ledger's `history` key:

- **Current,** the default. The file holds the current text and the pending changes, and a decided
  change leaves the file. If the file is in git, earlier versions are in git, one per commit.
- **Full** (`history: full`). The file also keeps a log of every edit, from which every earlier
  version can be rebuilt byte for byte, without git. Contract negotiations and regulated documents
  need this.

The history is a log of edits, not a set of properties, so replaying it never depends on the flat
model. A prototype rebuilt every earlier version of every branch from the final file alone,
including after real git merges: 54,324 versions in 410 merge trials ([research](research/history.md)).

### 6.2 Save blocks

Each save adds one HTML comment block between the body and the ledger. Shortened:

```markdown
<!-- redlines-history xz89 after:xgns from:bcp94ft4 to:k6sq7x62
xz89.1 ada 2026-10-14T08:15Z accept cd9x | @646:<!-\-sub cd9x 30-\-> | @648:<!-\-/cd9x-\-> | x cd9x {by: bo, at: 2026-10-13T14:02Z}
xz89.4 ada 2026-10-14T08:16Z edit | @140+7:Ltd.
xz89.6 ada 2026-10-14T08:20Z new pp5q | @1689+73
end xz89 -->
```

- **The header** names the save with a new random id (from the mark-id alphabet). `after:` lists
  the save or saves it started from, so the history is a graph, not a numbered list; a
  document-wide counter would collide on every branch, as sequential ids do. `from:` and `to:` hash
  the document before and after the save.
- **Blocks are sorted by id** and never change after the save. Every line starts with the block's
  id, so git can't line up two blocks on a shared line.
- **Events** are one line each, in the order they happened: `ID.N BY TIME OP ARGS | ITEMS`. The
  order comes from line order and `after:`, never from times.

| Op                                          | Meaning                                                                  |
| ------------------------------------------- | ------------------------------------------------------------------------ |
| `new`, `revise`                             | A mark created, or its author changing their own pending mark            |
| `accept`, `reject`                          | Decisions, including groups and both halves of a move                    |
| `edit`                                      | An untracked change, made directly or outside Redlines                   |
| `collapse`                                  | Simplify markup; the stored text is the substitution's `parts`           |
| `cmt`, `reply`, `like`, `resolve`, `person` | Threads and people                                                       |
| `merge`, `checkpoint`                       | Kinds of save, written by the merge driver or the editor                 |

- **Items are undo-only patches,** `@POS[+LEN][:TEXT]`: the event inserted `LEN` characters at
  `POS` and removed `TEXT`. `x ID {…}` records a mark's ledger entry as it was before the event, so
  stepping back restores it, and `was VALUE` records a replaced `resolved`.
- **One event per editor command,** grouped the way undo steps are, except that an agent's run,
  one step to undo, stays an event per edit, each `str_replace`, `comment` and `reply` its own.

In the example, `xz89.1` is Ada accepting Bo's substitution; the line keeps the markers it removed
and the mark's ledger entry.
`xz89.4` is Ada's direct edit: 7 inserted characters at position 140, replacing "Ltd.". `xz89.6` is
a new mark, stored by length only, because its text is still in the body.

### 6.3 Nothing current is copied

Every piece of text is stored once: in the body while it is current, and in the history from the
event that removed it.

- A decision stores the markers it removed, word for word, and the mark's ledger entry.
- A `new` event stores only lengths, plus its author and time, which replay checks against the
  mark's ledger entry. This repeats about 23 bytes per mark and catches a hand-edited author.
- Comment text and people are only in the ledger. Comment edits are not recorded.

### 6.4 Positions

Positions count Unicode code points from the start of the body, with CRLF read as LF. Code points
count the same in every language; the editor, which counts UTF-16 units, converts at its boundary.
Removed text uses the payload escapes (§2.5), with `\|` between items.

### 6.5 Replay and merges

Replay starts from the current file and undoes events in reverse order, so positions stay valid.
It never depends on matching text.

A single list of positions can't survive a merge, because positions refer to each branch's own
text. The reader replays the graph of saves instead. It gives every character that ever existed
an identity, follows it through both branches, and keeps a character at a merge unless a branch
deleted it. Every version is checked against the stored hashes.

- A clean plain-git merge needs nothing more. The next save names both parents in `after:`.
- A conflict between history blocks only is resolved by keeping both sides. That was right in all
  72 such conflicts in testing.
- After a prose conflict resolved by hand, `redlines repair` records the resolution as a `merge`
  save, using git's parents. Without git, the editor writes a `checkpoint`.
- The merge driver writes a `merge` save itself.

### 6.6 Integrity

On open, the editor compares the document with the newest `to:` hash. A mismatch means an edit
made outside Redlines. The editor records it as an `edit` event, from git's copy or its own last
save, or writes a `checkpoint`. The hashes detect accidental and outside edits. They are not
signatures.

### 6.7 Compaction and size

- `redlines compact --keep N` deletes the oldest save blocks. Kept blocks don't change, so
  compaction merges cleanly with concurrent work. It never removes a pending `collapse`.
  `redlines compact --all` returns the file to current mode.
- A 50-save negotiation of a 247 KB contract, with 3,804 events, added 271 KB of history (78 KB
  gzipped, as git stores it), about 71 bytes per event. Opening the current state took 7.3 ms
  instead of 6.8 ms, because the ledger can be read without touching the history. The editor
  suggests compaction when the history outgrows the body.
- Word has no equivalent. Word export writes the current state only.

## 7. Merging

### 7.1 What must hold

Redlines files are shared through git, shared folders and email. In git, a merge must never
corrupt a file silently, and every conflict that isn't in the prose must have a mechanical
resolution, so that a person, an AI or a tool can apply it without judgment. (Live sessions don't
merge: a server orders their edits; see [design.md](design.md).)

### 7.2 Plain git

- **Markers sit on the lines they change.** A mark's kind, id and old text are in its markers, so
  branches that edit different paragraphs touch different lines of the body.
- **The ledger is laid out for merging:** one line per mark and per person, marks and threads in
  document order, people sorted, and a thread's growing lists before its text. Additions from two
  branches often land in different places.
- **Random ids don't collide** (§2.3).

Every new mark still adds a line to the ledger, so parallel work often conflicts there. Measured
with plain git, with branches that edit different paragraphs, so that only the ledger can conflict
([research](research/ids-and-ledger.md)):

| Scenario                                                                         | Merges with a conflict |
| -------------------------------------------------------------------------------- | ---------------------- |
| Two reviewers each add 20 marks                                                  | 47%                    |
| A reviewer adds marks and comments while the owner accepts, rejects and resolves | 30%                    |
| Two branches each add 3 marks, a comment and a reply to a large document         | 1%                     |
| Three branches, merged one after another                                         | 78%                    |
| One agent working in three sessions at once                                      | 67%                    |
| Two branches each add a new person                                               | 97%                    |

When two branches edit the same paragraph, the prose itself conflicts in most merges (59–100%),
whatever the format does. Those conflicts need judgment, as in any text file.

### 7.3 Keeping both sides

A conflict in the ledger is resolved by keeping both sides:

- **Order carries no meaning.** Every entry is keyed by a unique id or handle, and the serializer
  rewrites the canonical order (§5.7) on every save. A merge that keeps every entry from both sides
  is correct in whatever order it leaves them.
- **Stale entries are harmless.** If one branch accepted or rejected changes, keeping both sides
  can bring back their ledger entries. An entry whose mark is no longer in the body is ignored and
  removed on the next save (§5.4).
- **The ledger says so.** Its first line tells whoever resolves the conflict, a person or an AI, to
  keep both sides (§5.5).

In the tests, keeping both sides gave the right result in every ledger conflict, apart from those
stale entries and one rare case: two different people given the same handle on two branches. That
leaves a duplicate key, which the merge driver and the editor repair by renaming the newer handle;
since markers carry no handles, the rename touches only the ledger. A second such case is
two branches that saved the document in different views (§5.6): keeping both sides leaves two
`view` lines. A reader takes the last (§5.5) and the next write puts one: either is right, because
the setting only records how the document was last saved. In GitHub's conflict editor, keeping both sides means deleting the three
conflict-marker lines.

### 7.4 Resolving conflicts automatically

- **The merge driver.** `redlines merge-driver install` adds `*.md merge=redlines` (and the same for
  `.qmd` and `.Rmd`) to `.gitattributes`, and the driver's command to the clone's git config. Git
  requires the second step on every clone, so that cloning a repository can't make anyone run its
  code. The driver merges the body with git's own three-way merge, and the rest by meaning:
  - the ledger as sets keyed by id or handle: additions from both sides, field-by-field merges of
    changes to the same entry, then the canonical layout (§5.7). Times only break ties, such as a
    resolve and a reply made in the same minute. A comment's text and `edited` go together, and a
    deletion of a comment or a reply beats an edit of it (§4);
  - history blocks by union, plus a `merge` save;
  - duplicate ids and handles renamed, and table deletion positions recomputed (§3.7).

  In 80,511 simulated merges, the prototype left no ledger conflicts and no silent mis-merges.
  Only prose conflicts remained. The same code runs in the editor when it brings in commits, and in
  hosts that merge on their servers.
- **Redlines itself.** When it opens a file whose ledger holds git conflict markers, it keeps both
  sides and tidies the ledger, and writes the result when you save. The ledger is inside an HTML
  comment, so the file still renders while the conflict is open. Conflicts in the prose are shown
  for you to resolve.
- **AI assistants** that resolve merge conflicts follow the ledger's first line.
- **GitHub's, GitLab's and Bitbucket's merge buttons** never run custom merge drivers. A pull
  request with a ledger conflict is resolved by one of the above, or by deleting the conflict
  markers in GitHub's conflict editor.

### 7.5 Where the author and time go

The author and time could also go in each marker: `<!--ins k3x9 ada 2026-10-13T22:30Z-->new <!--/k3x9-->`
instead of `<!--ins k3x9-->new <!--/k3x9-->`. A new mark would then add nothing to the ledger, and
fewer merges would conflict. With plain git, and branches on different paragraphs:

| Where the author and time are                         | Two reviewers, 20 marks each | Reviewer and owner | Three branches |
| ----------------------------------------------------- | ---------------------------- | ------------------ | -------------- |
| In the ledger, entries sorted by id                   | 100%                         | 99%                | 100%           |
| In the ledger, entries in order of creation           | 100%                         | 50%                | not measured   |
| In the ledger, entries in document order (this spec)  | 47%                          | 30%                | 78%            |
| In the marker                                         | 0%                           | 0%                 | 43%            |

The format keeps them in the ledger anyway:

- **Markers stay short,** by about 20 characters each, so the raw file and its diffs stay readable.
- **The ledger conflicts either way.** New people, comment threads and merges of three branches
  conflict in the ledger even with authors and times in markers, so the keep-both-sides rule is
  needed in any case. Once it exists, more frequent conflicts cost little.
- **Merge conflicts are more and more often resolved by tools:** the driver, the editor, and AI
  assistants, for which the rule is mechanical.

The costs are more conflicts with plain git, and a mark and its ledger entry that can drift apart
after a hand edit. Drift is handled: stale entries are ignored and removed, and a mark without an
entry shows the author `unknown`. Ordering entries by time instead of by document position wouldn't
help, because every new entry would go to the end of the list, where entries from two branches
always meet.

### 7.6 Shared folders

Dropbox, iCloud Drive, OneDrive and Google Drive don't merge. When two people change the same file
at once, they keep both copies. Redlines can compare the two copies and show the differences as
tracked changes (design.md).

## 8. Views

The library derives three read-only views of a document. None is ever stored.

- **Newest:** the text with every pending change accepted, without markers or ledger. Renderers
  show this, and the editor's Clean view shows it formatted. Accept-all export writes it as plain
  Markdown.
- **Original:** every pending change rejected. Format changes are undone after the other changes,
  as rejecting all of them does, and one inside another before the one around it: the old syntax as
  it was written, the old indentation, the old box. One that can't be undone keeps its text as it
  is. Restored text has the file's line breaks, as rejecting writes it. A replacement's old text
  is read as it would be with its own marks rejected too (§3.12).
- **Review:** the newest text with pending changes in CriticMarkup notation, each followed by its
  id and author in brackets. Language models know CriticMarkup from their training data, so this is
  the view agents read:

  ```text
  We will ship the {++new ++}[k3x9 ada]importer in {~~March~>April~~}[p7qd claude-ada], after the {==security review==}{>>[c8d2 bo] Who signs off on the security review?<<}.{-- The old exporter stays as it is.--}[w2rf bo]
  ```

  A replacement whose old text holds other people's marks (§3.12) is written as a substitution of
  the old text as it reads with their changes accepted by the new text, and a note names them, so
  that an agent can decide them by id:
  `{~~Fast importer ships April.~>## Fast importer ships April.~~}[r2zd ada]{>>[r2zd ada] Its old text holds [k3x9 bo] and [w2rf bo]<<}`.

  A format change is named by the operations that rejecting it undoes: its text highlighted and a
  note after it, `{==**newly bold**==}{>>[m2bd ada] Formatted: +bold<<}`. A block's change puts
  the note after the block's text (`## Plan{>>[q2hw ada] Formatted: was=p<<}`), and a box's stands
  where its marker does. One inside another's highlight is named in the note of the outermost
  highlight it is in, once, however deep, and each segment of a change is named where it is: bold
  on `alpha beta` and then italic on `beta gamma` give
  `{==**alpha *beta***==}{>>[m2bd ada] Formatted: +bold; [n8fx ada] Formatted: +italic<<} {==*gamma*==}{>>[n8fx ada] Formatted: +italic<<}`.
  One that accept and reject don't decide is shown as its text, and so is one that has only its
  syntax left, with no change in it (`****`, two backticks, `[](url)`). Such a change can only be
  accepted, and a person isn't offered to reject it.

  A comment is written as `{>>[id author] text<<}` after the text it covers. Each reply to the
  thread follows it as a comment of its own, in the order of the ledger, with the thread's id and
  the author of the reply, so an agent answers with that id:

  ```text
  the {==security review==}{>>[c8d2 bo] Who signs off?<<}{>>[c8d2 ada] The CTO does.<<}
  ```

  A resolved thread (§4) ends with one more comment, by whoever resolved it, with the time:
  `{>>[c8d2 bo] Resolved: 2026-10-14T11:00Z<<}`, after the replies. A reader that knows only the
  form without replies or without this line sees comments by `[id author]` as before and ignores
  the ones it doesn't expect; a thread that is open has no such line. Replying to a resolved
  thread reopens it (§4), so the line is gone from the next view.

  An inserted row (§3.7) is in the newest view without its marker and the space after it, and in the
  original view not at all, its line break with it; the positions of the table's deleted rows move
  up. In the review view each cell of the row that has text is inserted text, and a note follows the
  row (another person's change inside a cell stands between pieces of its inserted text, `{++Plu++}{++x++}[m2bd bo]{++ms++}`,
  as CriticMarkup has no change inside another):

  ```text
  | {++Plums++} | {++7++} |{>>[k3x9 ada] Inserted row<<}
  ```

  Accepting an inserted row removes the marker and the one space after it, whatever the cell holds
  (what follows must not decide, or deciding the row and a change in its cell would write different
  bytes in different orders), and a new row is written with that space, so the cell is as wide as
  its neighbors'. Rejecting it removes the row with everything in it, other
  people's changes included, and the line break before it, and moves the positions of the table's
  deleted rows up. A new header is rejected by writing the delimiter row after the next row, which
  becomes the header. Comments in the row become point comments (§3.7, rule 4).

  A deleted row (§3.7) is in the newest view not at all, its line and the blank line before the
  deletion lines gone with it when it was the last, and in the original view at its position, the
  inserted rows and the new places of moves gone. In the review view it is written back at its
  place, each cell that has text deleted text, with a note after it (a deleted first row stands under
  the header, whose place is kept); a moved row's notes say where from and to:

  ```text
  | {--Pears--} | {--5--} |{>>[g5nb bo] Deleted row<<}
  | {++Plums++} | {++7++} |{>>[k3x9 ada] Moved row from row 4<<}
  | {--Plums--} | {--7--} |{>>[w8nn ada] Moved row to row 2<<}
  ```

  Accepting a deleted row takes its line away, and the blank line before the deletion lines when it
  was the last; rejecting it writes the row back at its position and takes the line away. Accept all
  and Reject all decide rows and deletions with the other changes.

  An inserted column (§3.7) is in the newest view without its marker and the space after it, and in
  the original view not at all, its pipe in every line with it; a deleted column is in the newest
  view not at all, and in the original view at its position, its cells written back in every line,
  the inserted columns and the new places of moves gone. In the review view an inserted column's
  cells are inserted text and a note follows the text of its header cell, a deleted column is
  written back at its place with its cells as deleted text and its note after its header's, and a
  move's notes say where from and to:

  ```text
  | Fruit | {++Count++}{>>[k3x9 ada] Moved column from column 3<<} | {--Price--}{>>[w8nn ada] Moved column to column 2<<} |
  ```

  Accepting columns removes the markers and the deletion lines; rejecting them takes inserted
  columns out of every line, writes deleted columns back at their positions and moves a moved column
  back. Accept all and Reject all decide columns with the other changes.

  An alignment change of a table (§3.7) is in the newest view as the new delimiter row, without its
  mark (and, for the range form, the blank line before its closer), and in the original view as the
  old one. The original view keeps the mark at the end of the header's last cell while it rejects
  the columns, and then undoes it there. In the review view the note stands where the mark stands,
  as a box's does, and names what changed:
  `| Fruit  | Count | Price{>>[k3x9 ada] Formatted: column Count centered (was default)<<} |`. A
  column is named by its header cell as the newest view shows it, with the markers of every change
  in the cell removed, and by its number (`column 2`) when nothing of the cell shows. The closer of
  the range form is replaced by the note, on a line of its own after the table.

Agents edit the newest view, and the library turns their edits into tracked changes in their name
(design.md). CriticMarkup is never used for storage.

## 9. Files and other tools

### 9.1 File types and dialects

- A Redlines file keeps its extension: `.md`, `.markdown`, `.qmd` or `.Rmd`. A new extension would
  lose GitHub's rendering and every Markdown, R Markdown and Quarto tool.
- **Two classes of file, decided by the last extension (lowercase) and never by the content.**
  Markdown files (`md`, `markdown`, `qmd`, `rmd`) hold tracked changes, comments and a ledger. Only
  a Markdown file has a ledger, markers or a review: for any other file the library is not called.
  The Plain-only class is text and code, which an editor opens in Plain alone, with no Clean or
  Redlines view, no Track Changes and no ledger:

  | Group           | Extensions                                                                                                                    |
  | --------------- | ----------------------------------------------------------------------------------------------------------------------------- |
  | Text            | `txt`, `text`, `log`                                                                                                          |
  | Data and config | `json`, `jsonc`, `yaml`, `yml`, `toml`, `ini`, `cfg`, `conf`, `env`, `csv`, `tsv`, `xml`, `plist`                             |
  | Web             | `html`, `htm`, `css`, `scss`, `less`, `js`, `mjs`, `cjs`, `jsx`, `ts`, `mts`, `cts`, `tsx`, `svg`                             |
  | Code            | `py`, `rb`, `go`, `rs`, `swift`, `java`, `kt`, `c`, `h`, `cc`, `cpp`, `hpp`, `cs`, `php`, `lua`, `r`, `sql`, `sh`, `bash`, `zsh`, `ps1` |

  The table is written once in each of `apps/desktop/src/file-names.ts`, `src-tauri/src/project.rs`,
  `packages/cli/src/plain-only.ts` and the app's `document-types.plist`, and tests hold them equal.
  A Plain-only file is read and written as text, byte for byte (§5's line endings and final newline
  are for Markdown): a `<!-- redlines` or a `<!--ins` in it is text, whatever it looks like, and
  saving never adds a ledger or records a view or Track Changes. The `redlines` command line prints
  such a file as it is and refuses every command that makes or decides a mark ("not a Markdown
  document").
- `.md` files are written in GitHub Flavored Markdown: `<mark>`, `<ins>` for underline,
  `<img width>`, `<dl>`, GitHub alerts.
- `.qmd` and `.Rmd` files are written in pandoc's Markdown: `[x]{.mark}`, `{width=}`, `{#id}`,
  Quarto callouts.
- Subscript and superscript are `<sub>` and `<sup>` in every file type (§2.6). pandoc's `~x~` and
  `^x^` would not read the same in both dialects: a single `~x~` is strikethrough on GitHub, and
  `^x^` shows there as text. pandoc reads the tags as raw HTML, which its Word output drops
  ([research](research/syntax.md)), so a `.qmd` or `.Rmd` file rendered to Word through pandoc
  loses them; Redlines' own Word export keeps them (§10). A `~x~` or `^x^` that a `.qmd` or `.Rmd` file already has is kept as written:
  Redlines never writes either, never turns one into a tag, and doesn't read it as subscript or
  superscript. In a pandoc file `~x~` and `^x^` (no space inside) are atoms that no marker may
  enter (§3.1, rule 9); in a `.md` file a single `~x~` is read as GFM does, as strikethrough.
- **The dialect is a parameter of an edit.** The caller names it from the file's name
  (`dialectOfName`: `qmd` and `rmd` are pandoc's, every other name GitHub's) in the edit's context
  (`EditContext.dialect`, `UntrackedContext.dialect`), and it is GitHub's when left out. Rules that
  only pandoc has are held in a pandoc file alone: no marker on a `:::` fence line, in an `@fig-x`
  or `[@a; @b]` token, or in `^x^`, and a typed div is one insertion (rule 9, §9.4); no marker in a
  grid table, whose edits are fitted to its grid (§9.7). The same text
  in a `.md` file is text, which takes marks as any other. The library reads the file's text in both
  alike, so the views, decisions and the ledger don't depend on the dialect.
- Emoji are the character itself in every file type. Shortcodes (`:tent:`) don't render in pandoc,
  Quarto or VS Code, so Redlines never writes one: choosing an emoji after a colon writes the
  character. A shortcode that a file already has is kept as written, and is one character for a
  change (§3.1, rules 1 and 9).
- Both read every common variant, and the serializer never rewrites syntax it didn't change.
- `.txt` files are Plain-only: a `*` or `_` in a log or a note is not Markdown to its author. A
  `.txt` file that an earlier version of Redlines gave a ledger keeps it, as text that nothing
  reads, and Redlines never changes it.
- MDX is not supported: MDX can't compile HTML comments.
- A file is a Redlines file if it contains Redlines markers or a `<!-- redlines` ledger. Tools that
  need a media type can use `text/markdown; variant=redlines` (RFC 7763 allows a `variant`
  parameter).

### 9.2 Untouched files

A file changes only when its content does.

- Opening a file never writes it. Saving without edits leaves it byte for byte the same.
- A file whose changes are all decided and whose threads are all deleted is plain Markdown again.
- Defaults are never written: no `history: current`, no empty `people`.
- Untouched parts of a file are never reformatted: no re-padded tables, no changed line endings,
  no added final newline.

### 9.3 How other tools show a Redlines file

| Tool                                                                  | What it shows                                                                         |
| --------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| GitHub, VS Code's preview, Hugo, Docusaurus 3, other CommonMark renderers | The newest version                                                                |
| Pandoc, R Markdown, Quarto                                            | The newest version. Comments are dropped from Word, PDF and plain-text output         |
| Pandoc with the Redlines filter                                       | The newest, original or markup view, and Word files with tracked changes (§11)        |
| Jekyll and GitHub Pages                                               | The newest version. Payloads escape Liquid's tags (§2.5)                              |
| Editors that show HTML comments as text, and Google Docs' Markdown mode | Every marker and the ledger, as text. Saving keeps them; Google Docs also reformats the file (§9.5) |
| Marp                                                                  | The newest version, with every marker and the ledger in the speaker notes             |
| MDX                                                                   | A compile error                                                                       |

### 9.4 R Markdown, Quarto and knitr

- Rendering needs no extra tools. knitr leaves HTML comments in place and pandoc drops them, so a
  marked-up `.Rmd` or `.qmd` renders the newest version.
- Code keeps running. Markers never appear inside chunks, inline R code, chunk options (`#|`
  lines), front matter, math, shortcodes or cross-reference labels, and a chunk's fence always
  holds its newest code. Chunk options are kept byte for byte.
- Includes. `{{< include _part.qmd >}}` alone on a line is expanded as text before the file is
  parsed, so no marker stands on that line. A comment on it, or whose end falls on it, has its
  opener alone on the line before and its closer alone on the line after, each with its line
  break as syntax, as a block change's marks have theirs (§3.3); every view reads the file as it
  was, and deleting the thread gives the bytes back.
- A comment or a highlight whose range starts or ends on a `:::` fence line is widened, not refused:
  a range that reaches out of the div, or lies only on its fences, takes the whole div, with its
  opener alone on the line before the opening fence and its closer alone on the line after the
  closing fence (on the blank line there, where one follows, so that no line break is added); a
  range inside the div with an end on a fence, or starting at the first column of the body, is
  pulled in to the body, its opener alone on the line under the opening fence and its closer alone on
  the line above the closing fence. Every view reads the file as it was, and deleting the threads
  gives the bytes back in every order.
  In a quote or a list item, at any depth, each of these lines starts with the white space and the
  quote markers of the line its marker stands beside, so that it is a line of the same quote and
  item (`  <!--cmt k3x9-->` under `  ::: {.callout-note}`, `> <!--/k3x9-->` under `> :::`): at the
  left edge it is an HTML block, which ends both for every other reader, and leaves the div or its
  closing fence outside them. The line break in front of such a closer and its prefix are its
  syntax, as the line break alone is at the left edge, and the body's first column is the one after
  the prefix its first line shares with the fence (#1704). A fence is read where the editor draws a
  div: after its quote markers, indented by three columns at most past the text of the item it is
  in. Closers that end with the body stand one under the other above the closing fence, and each is
  read with its line break. A file written before, with these markers at the left edge, is read as
  it was. Where the closing fence is a lazy line of the paragraph above it, in a list or a quote
  that is the body (`  - two⏎  :::`), the closer stands at the end of that paragraph's text instead:
  on a line of its own it would end the list or the quote, and leave the fence outside it. A body
  that starts with a heading takes the opener in the heading, after its `#`s
  (`## <!--cmt k3x9-->Title`), as anywhere: Quarto takes that heading for the callout's title, and
  a line of its own in front of it would cost the callout its title. A range that ends in the
  prefix of a line of the body, or at its first column, as a triple-click's line and its line
  break do, ends at the end of the text of the line with text above it, behind a hard break's
  syntax: a closer at the start of the line's text would make the rest of the line HTML. On the
  body's first line that leaves a point (a comment on a bullet alone is a point comment).
- Fenced divs (`:::`, callouts, columns, tabsets) and cross-references. Pandoc takes a fence only
  when nothing else is on its line, and reads `@fig-x`, `@sec-x` and `[@a; @b]` as one key, so
  these are held in a file of the pandoc dialect (§9.1), where a marker never stands on a `:::`
  line or inside a reference (§3.1, rule 9); in a `.md` file they are text. An edit that touches
  a fence line is a replacement of the unit that holds it (§3.12), the div's paragraph or the
  whole div, and an edit that touches a reference is one of the whole reference (a deletion of all
  of it is a deletion, and text typed next to it stands outside it). Text typed at the start of a
  div's body, on the line right under its opening fence (a callout's empty line, or in front of its
  text), is a plain insertion, its opener alone on the line under the fence as at a block's start
  (§3.3: `::: {.callout-note}`⏎`<!--ins k3x9-->`⏎⏎`Hi <!--/k3x9-->Body.`). Pandoc reads the fence as a
  line of its own, and so does the judge of a pandoc file (§12), so that line parts nothing that
  pandoc reads as one; a CommonMark reader, for which the fence is text, reads the fence and the
  body as two paragraphs there (#2268). Only at the line's text, though: an edit inside the line's
  white space or quote markers, or in front of a bullet or a quote marker that starts the body, is
  written as before #2268, and so is one where the body's first line is, or becomes by the edit, a
  heading, which Quarto takes for the callout's title and which a line of its own in front of it
  would cost (#2286). A first word typed key by key that starts with `#` reads as a heading at its
  first key and is written so (at the top level, asked about before it is made without tracking,
  as before #2268), where pasted whole (`#1 priority`) it is the plain insertion. Nor is it an
  insertion of its own in the run of an opener that already stands alone under the fence (another
  person's insertion at the body's start): on that opener's line, on the blank line under it, in
  the white space and quote markers in front of its text or at its start, the edit is written as
  before, since rejected, an opener in front of theirs would leave theirs starting the line. And
  an edit that takes in a line of the fences of such a div, or the line break after one, is written
  as before, asked about where it was: under pandoc's reading of the fences it would be widened over
  them, the other person's opener held in the author's replacement (#2286). Before #2268 the edit
  was written as a replacement of the fence and the body's first paragraph, and it still is under a fence indented into a list item right under the
  item's text (no blank line between), where the blank line under the opener would loosen a tight
  list; there, text typed into an empty callout is asked about before it is made without tracking,
  as it was.
  A bare line break typed in a div's body inside a list item (as an agent's edit sends it, with
  none of the item's indent after it) puts its new line at the left edge, a lazy line of the
  paragraph. Where that write would replace a unit whose old text holds another person's pending
  change, or is refused, the break is written with the line's indent after it instead, which reads
  as the same paragraph: a split beside their mark, two items deep as one item deep (#2371). The
  same holds for a bare break on any line inside list items or quotes, in every dialect (§3.12).
  In a list item or a quote, where the unit ends in the div's closing fence, the closer stands alone
  on the line after the fence behind the container's prefix, as after a code fence (`  :::` then
  `  <!--/k3x9-->`), and the newest view keeps that line as a line of spaces, which reads as the
  blank line after it. In a tight item that line would be a block that the newest view lacks, so a
  unit around the item is written (the list, its closer at the left edge); in a quote the line would
  stay in the newest view as a line of the quote, so the whole quote is written, its closer after
  it (#1994). Each of these writes is kept only where micromark reads the file as its newest view.
  A div typed with Track Changes on, from its opening fence to the end of the typed text, is one insertion with no `split`
  marker inside; its closer stands alone on the line after the closing fence, as after a code
  fence (§3.3). This holds at the top level of the file, at the start of a paragraph too (where the
  typed text ends with its blank line and text follows: the breaks typed after the last text stay
  behind the closer, as after a code fence, #1169), and in a quote (also one in a list item or in
  another quote), the closer standing alone on the line after the closing fence behind the quote's
  prefix (`> :::` then `> <!--/k3x9-->`), as in a fenced code block (#1234). In a list item the closer alone on a line inside a tight
  item is an HTML block after the item's text, which renders a line break that the newest view does not
  have, so the closer is written where it reads alike (#1234). A div typed after a blank line (a
  further paragraph of the item, which makes it loose in every state) is one insertion that takes all
  the typed text before the fence with it, with no `split`, so that no state has the div glued to the
  text before it, and its closer stands in the item behind the item's prefix (`- one<!--ins k3x9-->⏎⏎
  ::: {.callout-tip}⏎  A.⏎  :::⏎  <!--/k3x9-->`). Any other div (first in an item, or right under its
  text) is one insertion whose closer stands at the prefix of the outermost list's parent, which is
  empty at the top level and the quote's `> ` in a quote, as a quote's closer does: outside the list
  (`- one<!--ins k3x9--><!--split m4zp-->⏎  ::: {.callout-tip}⏎  A.⏎  :::⏎<!--/k3x9-->`), and it reads alike
  where nothing of the list follows the item. Where more of the list follows, the list is replaced
  (§3.12: `<!--sub k3x9 - one⏎- two-->⏎- one⏎  :::…⏎- two<!--/k3x9-->`). Where no list holds it
  (a line of the div that leaves the item, which has no form), the person is asked before it is made
  without tracking, "A div in a list item can't be tracked here, since more of the list follows it.
  Make the edit without tracking?" (§3.13), and an agent, which can't be asked, is told the same
  words. In a list in a quote the item's lines have the quote's markers and the item's indentation
  after them (`>     ` under `>   - `), and the typed div is read after all of it, so that its fence
  starts its line's text, as outside a quote (#1300); the splits before the div still stand for the
  quote's markers alone, as everywhere. A blank line with fewer of the quote's markers ends the quote
  and the list in it, so the closer stands at the quote's prefix there whatever follows. A lone fence
  line typed in an item (`- one` and `⏎  :::`) that closes no div opened above it in the item is text
  to pandoc too, and takes the closer at its end (`- one<!--ins k3x9--><!--split m4zp-->⏎  :::<!--/k3x9-->`):
  behind the bullet of the line the typing started on the closer would start an item nobody typed,
  and alone behind the item's indentation it would leave a line of spaces in the newest view. One
  that closes a div opened above it in the item stands as a typed div does, its closer outside the
  list, or in the item after a blank line, or the list replaced (#1300).
- knitr runs code it finds inside HTML comments, in payloads and in the ledger alike, so both
  escape every backtick (§2.5). This was verified with knitr 1.51.
- No Redlines comment starts with `#`, which Jupytext's cell markers and Quarto's editing comments
  use.
- The visual editors of RStudio and Quarto keep HTML comments, but rewrite the whole file in
  pandoc's style when they open it, loosen tight lists that use the list-item opener (§3.3), push
  markers to line starts with their `column` and `sentence` wrap settings, and show markers as
  code. Edit Redlines files in source mode; `editor: source` in `_quarto.yml` makes that the
  default. Plain `pandoc -t markdown` turns markers into visible code, and `github_document` and
  `md_document` re-wrap at 72 columns unless given `--wrap=preserve`.

### 9.5 Formatters and other editors

- **Safe:** Prettier with `proseWrap: "preserve"` (its default), remark-stringify, mdformat without
  `--wrap`, and markdownlint's `--fix`.
- **Not safe:** anything that re-wraps prose, because it pushes markers to line starts (§3.2).
  Prettier also rewrites `*` emphasis as `_` next to a marker; the rule in §2.6 repairs the result
  when a change is decided.
- **Google Docs' Markdown mode** keeps every marker and the ledger, but an edit there rewrites the
  whole file. It removes the blank line before a line that starts with a marker or the ledger, puts
  `&nbsp;` paragraphs around a table's deletion block, escapes GitHub alerts (`\[\!NOTE\]`),
  re-pads tables with explicit left alignment, and drops the final newline. The parser accepts all
  of this. On its next save, the serializer puts the markers back where §3 places them and leaves
  everything else as Google Docs wrote it. It offers to remove `&nbsp;` paragraphs next to a
  deletion block, but never removes them on its own.
- **Converting** a Redlines file into a Google Doc drops every marker and the ledger: every change
  is silently accepted and every comment lost ([research](research/ecosystem.md)).

### 9.6 Hidden is not removed

Markers are hidden, not removed. A renderer that passes HTML through publishes deleted text and
comment threads in the page source; GitHub strips them. Marp exports them into speaker notes.
When a document leaves review, publish the newest view.

### 9.7 Grid tables

A grid table is pandoc's (`grid_tables`): rules of `+---+`, lines of `| a | b |`, a header rule of
`=`, colons in a rule for alignment, and cells that hold blocks and may span rows and columns. Only
a `.qmd` or `.Rmd` file has one (§9.1). In a `.md` file the same lines are a paragraph, as GitHub
reads them, and nothing in this section applies.

pandoc reads a grid table by position: it follows the rules and bars around each cell, so every line
must be equally wide, with its bars under the pluses of the rules. A marker in a cell makes its line
longer, and so does one typed letter:

```
+---------+---------+          +---------+---------+
| Fruit   | Notes   |          | Fruit   | Notes   |
+=========+=========+          +=========+=========+
| Apples  | - red   |          | Apples<!--ins k3x9-->x<!--/k3x9-->  | - red   |
+---------+---------+          +---------+---------+
```

pandoc makes another table of the lines on the right: it can't follow the row's bars, so the row's
cells run together into one, with the bars as text, and with a marker in the cell the header goes
the same way (the Quarto check's guards, [research](research/quarto-check.md), show what Quarto
1.11.9 makes of each). So:

- **A grid table holds no marker,** and every edit in or beside one leaves it a grid table, in the
  file and in both views. This is tested, not proved (`grid-table.test.ts`, which also draws edits at
  random): what is written is read back by the library's own reader of grid tables, `trace` in
  `grid-read.ts`, which finds cells as pandoc does, from each corner right along the rule, down the
  bars, and left and up again, and which takes no grid that leaves a part of itself in no cell
  (pandoc does, and misreads it). The Quarto check ([research](research/quarto-check.md)) has pandoc
  itself read what was written.
- **What is read as one.** Lines at the first column, between two blank lines or the ends of the
  text (the line under them may also be a line of closers alone, where a mark around the table
  ends, below), each starting and ending with `+` or `|`, with no tab: the first a rule of dashes, the last a
  rule, all equally wide, whose rules and bars close every cell and leave no part of the grid in no
  cell and no row without a line. Width is counted as pandoc counts it, a character at a time: an
  East Asian wide character and an emoji drawn as one (Unicode's emoji presentation: 🚀, ✅, ⭐) are
  two columns, a combining mark, a joiner and the emoji selector none, any other character one. Lines
  right under a line of text are that paragraph's, for pandoc as here. A table that has a marker on
  one of its lines already is not read: an edit in it is written as an edit of any text.
- **In a list item or a quote** (#1999), a table is read the same after the container's prefix:
  every line of it starts with the same prefix, the quote's markers (`> `), the item's indent (the
  column the item's text starts at, after its bullet or number), or both, and the blank lines around
  it are blank after their prefix (in a quote, `>` alone). An indent is the item's only where the
  first line above the table that is indented less is that item's line: a table indented with no
  item above it, or past the item's text, is not read, and an edit in it is written as before.
  Everything below holds for such a table, its lines fitted after the prefix and the prefix kept on
  every line, the new lines too. A mark's opener stands after the prefix on a line of its own, with
  a blank line of the container under it (`>` in a quote); its closer stands on the blank line under
  the table after the part of the prefix that line has, with what it lacks: a quote's `>`, whose
  one space may be left out, and a list item's indent, which may not, since a closer at the first
  column would end the list. Where the line under the table is empty and the container ends there
  (a quote always does, its lines needing their `>`; a list item does when what comes next is
  neither its text nor an item), that line stays, so the container ends where it did, and the
  closer stands on a line of its own above it, in the container, with its prefix (`>` alone in a
  quote, the item's indent in an item): a `>` on the empty line would join the quote to the next
  one, and a closer at the first column, right under the container's last line, would be taken into
  the container by pandoc's lazy lines, with the text after it. Removed, it leaves a blank line of
  the container there, which reads the same, and is not the byte it was. So, too, where the blank
  line under a table in a list item is empty and the item goes on, the closer's line has the item's
  indent, and when the mark is decided or the thread deleted that line stays as a blank line of
  spaces. A tracked replacement there takes that blank line into its old text, so that rejecting it
  gives the line back and accepting it leaves one blank line, never one more; under a table that
  ends its item, the empty line stays under the closer. A tracked edit in a quote's table is written
  as a replacement of the whole quote, the unit that holds it. Where the table ends the quote, the
  replacement's closer stands on the quote's last line (or a line of the quote of its own under it)
  and the empty line after the quote stays; the old text gives up its last line break, which the
  closer's line stands for. Rejecting gives the file back byte for byte, and accepting leaves one
  blank line of the quote more, once. A quote whose line above the table is empty (not `>`), and a
  quote in a quote, have no unit that holds the replacement: the edit is refused (`GRID_TRACK`), and
  the editor asks to make it untracked.

  Not read, and an edit in them written as before, its markers in the cells (which pandoc then
  reads otherwise): a table that is an item's first child (`- +---+`), a table with the next item
  right under it and no blank line between them, a quote's table with a lazy line (one with no
  `>`), a tab at the item's content column, and a table in a quote in a quote with a line of the
  outer quote under it (`> > +---+`, then `>`).
- **Text typed in a cell is fitted to the grid.** It goes in at the caret, and the spaces after the
  cell's text take it up, one space staying in front of the bar. Where there is no room, the column
  is made wider on every line of the table, by more of the rule (in front of its colon, if it has
  one) or by spaces. A tab is written as four spaces. Deleted text gives its room back as spaces: a
  column is never made narrower. A space typed onto the padding, and padding deleted, change no
  character and move the caret.
- **A line break in a cell** (Return, or pasted lines) starts the next line of the cell, at the
  indent of the line it was typed in: the cell's lines under it move down, into the cell's empty last
  lines if it has them, and otherwise the row gets a line more above the cell's bottom rule, with the
  bars that pass there. Whether pandoc then reads two paragraphs or one in the cell is the cell's
  Markdown, as anywhere.
- **Text typed at the edge of a line** goes into the cell there: in front of a line's first bar, at
  the start of its first cell's text; after its last bar, at the end of its last cell's text (Return
  there starts the cell's next line). Backspace or Delete on a bar, a plus or a line break of the
  table, and a selection of rules, bars and line ends alone, take nothing: the caret moves, as it does
  over the blank line beside a table.
- **A deletion or a replacement across cells, lines or rules** takes the text of the cells it covers
  and leaves the grid: the text becomes spaces, what is left of the last line's text moves to where
  that text began (left indented, it could read as code), and what was typed over the selection goes
  where the first of its text was. Whole lines deleted that leave a grid table (a row with its rule)
  are deleted as selected, and so is text in one line that leaves each of its bars and pluses
  where it was (an agent's change of a row's words). Any other deletion is fitted, even where what
  it would leave reads as some other grid: from the middle of a rule to the same column of the next
  line, the text of the cells it covers goes and the rule stays.
- **A selection from the text beside a table into it, or out of it,** is two edits: the text outside
  is deleted as any text is, the blank line between it and the table kept, and the cells it covers
  in the table are emptied as above. What was typed over it goes where the selection began: in the
  text, or in the first cell it took. A whole table, alone or with text around it, is deleted or
  replaced as any block. With Track Changes on, it is one replacement of the text and the table.
- **With Track Changes on, the edit is a replacement of the whole table** (§3.12), the table as it
  was as the old text and the fitted table as the new, in the block form of §3.3: the opener alone on
  a line above the table, with a blank line between it and the table, and the closer alone on the
  line under the table's last rule, in place of the blank line there, as after a closing fence
  (§3.3). A closer after the blank line would leave its own line as a second blank line when the
  change is decided, one more under the table with every change accepted; in its place, accepting
  gives the file that the edit makes with Track Changes off, byte for byte. pandoc ends a grid table
  at its last rule, and the line of closers is an HTML block of its own. Where a line of closers
  alone stands right under the table already (another person's mark around it), the closer goes at
  the start of that line, and the line break above it into the old text, so that deciding the
  replacement leaves no line of its own (#2278). A later edit by the same person in the new table is part of that replacement and adds no
  mark. Accepting gives the fitted table and rejecting the table as it was, since the mark is one
  substitution of a block.
  Another person's pending change is never in its old text, where accepting it would decide theirs,
  and neither is their comment or highlight unless it stands in the new text too (#2278). Their
  insertion, comment or highlight around the table, its opener on a line of its own above it and
  its closer on a line of its own under it or further down (at the end of the paragraph under the
  table, where the library writes a comment from a cell to there), stays around it, and the
  replacement is written inside it (§3.12); their change in the block beside the table, which a
  blank line parts from it, stays out, and the table alone is replaced where every order of
  deciding the two reads alike. Where neither holds (the table in a quote or an item inside their
  mark, or an order that reads otherwise), the edit is refused (`GRID_TRACK`) and the editor asks
  to make it untracked.
- **Beside a grid table, the same holds** (#2289). In a file with a grid table, a tracked edit (typed,
  deleted, pasted, an agent's) or a format change (not the quote command, and not a block move or a
  format of several ranges at once) that writes a replacement or a deletion, in the blocks beside
  the table (the ones the write touches, and the block right before and after them; the table in
  their text or in the old text of a pending change there), and whose replacement would take another
  person's pending change into its old text, or their comment or highlight that its new text no
  longer holds, is written as above: the edit as this section fits it beside the table (the blank
  line kept; a block typed at a rule's end goes past the blank line, or at the rule's end as a
  replacement of the table that holds it apart), then the unit alone, inside their insertion,
  comment or highlight around it, their change beside it left out where every order reads alike.
  The table stands in the file and in both views. Where no such write exists, the edit is refused
  with `GRID_TRACK`, and the editor asks to make it untracked, which keeps their changes. Where the
  edit made untracked removes their highlight or comment, or changes the text of a pending change
  of theirs, `GRID_TRACK` says so and names them ("Making it without tracking also removes Bo
  Chen's highlight.", "… also changes the text of Bo Chen's pending replacement."), and the
  question offers it in those words. Where the edit made untracked would lose a pending change of
  theirs (a deletion of a paragraph that holds it), or part it into two marks of theirs, it is
  refused with "This edit beside a grid table would take in another person's pending change.
  Accept or reject it first.", and the editor asks whether to accept it, naming whose it is, then
  makes the edit tracked (as for another person's line break, §3.12); the edit made untracked is
  never offered there. Where the edit made
  untracked is refused too, nothing is asked: the refusal stands. Elsewhere, and two blocks or more
  from a table, the old text of a replacement may hold another person's marks (§3.12).
- **Several edits at once in one table** (an agent's change of two words of it) are fitted one after
  another, the last first, each to the table as the ones after it left it, and written as one
  change of the table.
- **With Track Changes off, the fitted lines are written as they are.** In a table that is the new
  text of a pending insertion or replacement, the typed text would be that change's, so the edit is
  refused in words that name the change and say to accept or reject it first, as §3.10 does beside
  any pending change.
- **The blank line beside a table is kept.** A deletion that would join a table to the text above or
  below it leaves the blank line, and text typed right at a table's first or last line starts or ends
  with one. A tracked edit that starts at a table's end, or on the empty line beside it, is written
  on the far side of that line's break where that reads the same, so that its markers stand away
  from the table. After every write, each table in or
  beside the edit is looked for in the file as written; where a marker would stand on a line of a
  table or right against it, the edit is written as the replacement above instead.
- **A comment or a highlight with an end in a table is anchored on the whole table:** its opener
  alone on a line in front of the table with a blank line after it, as §3.3 writes a mark that
  starts a block, and its closer alone on the line under the table, in place of the blank line
  there, as a replacement's is; so no marker stands in a cell, every view reads the file as it was,
  and deleting the thread or dismissing the highlight gives the file back byte for byte. An end in
  the white space at a table's edge (a selection to the start of the line under it, or a quote's `>`
  there) is the table's, and so is an end that the usual rules move to a table's edge (from the
  marker of the list item under it, say): it is placed as an end in the table is.
  A comment quotes the words that were selected, not the table. A range that only starts or ends at
  the edge of a table, or in the white space beside it, the rest outside it, is placed outside it.
- **A format change of text in a table** (bold, italic, code, a link) is made on each line of each
  cell it covers as on a paragraph of that line's text, and the delimiters are fitted to the grid as
  typed text is. One from the text beside a table into a cell, or out of one, is made on the text as
  anywhere and on the cells as here. With Track Changes on it is a replacement of the table (and of
  the text beside it that the change takes in).
- **What is refused,** each with its row in the ledger of refusals (`refusals.ts`):
  - text typed in a rule (a `+---+` or `+===+` line), where no cell is: "The rules of a grid table
    can't be typed in: the table would be misread. Type in a cell." Any character there leaves a
    line that pandoc misreads, and no cell is on the line to take it.
  - a tracked change in or right beside a table that is not written as the replacement, or whose
    replacement would leave a marker against the table, or take another person's change in: "A change
    in or beside a grid table can't be tracked here.", after which the editor asks whether to make the edit without tracking. The writer that
    is asked for the fine forms alone (`fineEdits`) says it for every edit in a table, and the
    editor, or the writer of an agent's edit (§3.11), then writes the replacement; a keystroke at
    several carets is not written as a replacement anywhere (§3.12), and is asked about.
  - a comment or a highlight on a table that ends the text with no line break after it, where its
    closer has no line: "A comment or a highlight can't be anchored in this grid table: its mark
    needs a line under the table." Adding the line break would change the text that every view
    reads.
  - an edit whose fitted table does not read back as one (none is known), and edits made at once
    that take each other's text: "This edit would leave a grid table that is misread, so it isn't
    made."

A change of blocks (a heading, a list) on a line of a table is written as before (#1901). Nothing
here draws a grid table: it is shown as its lines.

## 10. Word

Pending changes map onto Word's revisions
([Word export](word-export/README.md), [import](word-export/import.md)):

| Redlines                 | Word (OOXML)                                                                         |
| ------------------------ | ------------------------------------------------------------------------------------ |
| Insertion, deletion      | `w:ins`, `w:del`                                                                     |
| Substitution             | `w:del` then `w:ins`, with the same author and time                                  |
| Inline format change     | `w:rPrChange`                                                                        |
| Block format change      | `w:pPrChange`                                                                        |
| Table alignment change   | `w:pPrChange` on the paragraph of each cell in the column                            |
| Inserted or deleted row  | `w:ins` or `w:del` in the row's properties                                           |
| Inserted column          | `w:cellIns`                                                                          |
| Deleted column           | `w:cellDel` where Word accepts it, otherwise deleted runs and a comment              |
| Move                     | `w:moveFrom` and `w:moveTo`                                                          |
| Split, join              | An inserted or deleted paragraph mark                                                |
| Comment thread           | A comment with replies, resolved state and durable ids, in Word's comment parts      |
| `tracking: everyone`     | `w:trackRevisions`                                                                   |
| `view`                   | Not exported. Word's `w:view` is the page layout; how markup is shown is its own state |
| People                   | Author names, with the `org` appended when names collide                             |
| History                  | Not exported. Word keeps no history                                                  |

- Export writes `compatibilityMode` 15. Every reply gets its own range and reference mark.
- Import reads UTC times from `w16du:dateUtc` and `w16cex:dateUtc`. Word for Mac writes `w:date`
  in local time with a misleading `Z`, so it is only a fallback.
- For round trips, export stores the original Markdown and the ledger in a custom XML part
  (`customXml/redlines-source.xml`) and in bookmarks named `_rl_…`, which Word keeps.

## 11. The pandoc filter

A pandoc Lua filter, packaged as a Quarto extension and a small R package, brings Redlines to the
render button that R Markdown and Quarto users already use. It adds:

- a `redlines` render option: `edited` (the default, the same as rendering without the filter),
  `original` (every change rejected), or `markup`, in which HTML output shows changes and
  comments;
- Word output with real tracked changes, through pandoc's `.insertion` and `.deletion` spans;
- a second implementation of this spec, run against the same fixtures (§12).

Pandoc parses each marker as raw HTML, so the filter works on pandoc's document tree and reads the
ledger with pandoc's own YAML parser. A prototype, [`redlines.lua`](pandoc-filter/redlines.lua),
turns insertions, deletions and substitutions into Word tracked changes with their authors and
dates. It reads them from the ledger, as this spec stores them, but under an older key
(`changes`), so it doesn't yet read files written to this spec.

Still to do:

1. Read the `marks` key instead of `changes`, and leave out the date when a mark has none.
2. Decode the escapes, and parse payloads as Markdown.
3. Handle markers that pandoc reads as raw blocks: openers at block starts, whole-block changes,
   row and column deletions.
4. Recurse into insertions, so nested deletions survive.
5. In the default view, strip every mark and the ledger. Emit tracked-change spans only for Word
   or in the markup view.
6. Turn raw `<br>` into a line break, and warn about HTML lists in pipe-table cells, which pandoc
   deletes.

Pandoc's Word writer has no comment replies, resolved state, likes, moves or formatting revisions.
Full-fidelity Word files come from Redlines' own exporter; the filter serves the render pipeline.
R users can still get full fidelity: the R package can run the TypeScript exporter through the
`V8` package, without Node.

## 12. Conformance

- The format library ships conformance fixtures: documents with their expected views, decisions
  and warnings. Every implementation, the TypeScript library and the pandoc filter alike, runs
  them.
- The placement rules of §3 come with 72 render cases, checked on GitHub, cmark-gfm, markdown-it,
  micromark, commonmark.js and pandoc.
- The widened replacements of §3.12 are held by `widen-random.test.ts`, `widen-pairs.test.ts` and
  `payload-marks.test.ts`: every order of decisions of the replacement and of the marks in its
  payload reads alike, judged against micromark 4.0.2 with GFM.
- A parser returns the views (§8), the marks as ranges (possibly in several segments), the people
  and threads, and warnings: unknown keys, duplicate ids, markers at a line start, segments whose
  kinds disagree, marks without ledger entries, ledger entries without marks, and threads without
  anchors.
- The test oracle, micromark 4.0.2, reads GitHub Flavored Markdown tables and strikethrough, as
  the file is read (§9.1): a table is one block whose cells, row by row, the tests compare, so that
  every allowed edit to a table's text can be judged by how the cells read. It compares the HTML
  without the comments and without white space that no reader shows: before a line break or a
  closing tag, the line break after an item's opener (`- <!--ins k3x9-->`⏎`  a`), and the line
  break after a task item's box there (`- [ ] <!--ins k3x9-->`⏎`  a`, read as `- [ ] a`, #1519).
  In a file of the pandoc dialect (§9.1) the judge reads each fence line of a closed div (§9.4) as a
  line of its own, as pandoc does: as a thematic break, behind the line's quote markers and white
  space, so that it ends the paragraph above it and takes no line below it. micromark alone would
  read a fence as a line of the paragraph around it. Every check of a pandoc file is made in this
  reading, the writer's at run time (`asJudged` in `micromark-read.ts`) and the suites' (`readAs`);
  a GitHub file's `:::` lines are text, read as micromark reads them (#2268).
- Markup that breaks these rules, for example after a bad merge, is reported, shown with a warning
  and otherwise treated as text, so the document still opens.

## 13. Open questions

1. **What the history hashes cover.** They should cover a canonical form of the ledger, so that a
   change of layout doesn't break old hashes.
2. **Shorter times in history events,** such as `08:15` when the date matches the save's, would
   save about 15% of the history's size, at some cost in readability.
3. **Two owners editing the same spot directly on two branches.** The merge driver keeps both
   edits in a fixed order. Should that be a conflict instead?
4. **Not yet tested:** front-matter changes in full history; Word import into full history (Word
   doesn't record the order of its changes); live sessions with several authors in full history;
   and table column changes, alignment changes, moves and header changes in live simulation.
5. **Likes in Word round trips.** Word stores likes in `commentsExtensible.xml`; whether they
   survive a round trip is untested.
6. **Full history with authors and times in the ledger.** The history prototype kept them in
   markers. Decision events now also store the mark's ledger entry (§6.2); that variant hasn't been
   run yet.
7. **Live sessions with a ledger entry per mark.** The live-session simulations kept authors and
   times in markers. With an entry per mark, concurrent edits also touch the ledger. The entries
   form a set, so the server can treat concurrent additions to the ledger as independent, but the
   simulations need a rerun.

## Appendix: prior art

| Project | Where changes live | Metadata | What Redlines takes from it |
| ------- | ------------------ | -------- | --------------------------- |
| Microsoft Word (OOXML) | Revision properties on runs, paragraphs, rows and cells; comments in separate parts | Author and date per revision; threads, resolved state and likes in extension parts | The model for pending changes (§6.1, §10) |
| Google Docs | Suggestions and comments in its own document model; exported to `.docx` as tracked changes and comments | Author and time | The review workflow, together with Word's |
| [CriticMarkup](https://github.com/CriticMarkup/CriticMarkup-toolkit) | Inline delimiters such as `{++ ++}`, visible wherever unsupported | None | The notation of the review view (§8), never storage |
| [Pandoc](https://pandoc.org/MANUAL.html#track-changes) | Spans: `[text]{.insertion author="…" date="…"}`, and comment spans | Author and date; comments without replies or resolved state | The pandoc filter's Word output (§11) |
| [alevi/redline](https://github.com/alevi/redline) | A sidecar JSON file | Comments anchored by quoted text plus surrounding context | Quoted text for comments on deleted text (§4) |
| Syrus Design Docs | Database rows, anchored by hidden HTML comments | In the database | Hidden comment anchors; the Syrus plugin translates between the two |
| [trackdown](https://claudiozandonella.github.io/trackdown/) | Google Docs, with code chunks removed before upload | Google Docs suggestions and comments | Keeping code out of prose review |
| [redoc](https://github.com/noamross/redoc) | Word, with code chunks in hidden styles | Lost on the way back | Carrying code through a Word round trip, for the importer |
