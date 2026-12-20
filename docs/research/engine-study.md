# The engine: is a refactor due?

Status: a study, December 2026, for Epic #1899 (#1898). It changes no code. Everything counted
here was counted on `epic/1899` at `9b2765cbd`, as described under
[Method](#method-and-limits). It folds in #1822 (a Lean 4 model), #315 (what should be a plugin)
and #20 (shared helpers).

Stephan asked, after build 24's Test Drive: is the engine a hodgepodge of rules kept working by
tests, should it think in blocks and elements, is a Lean or TLA+ model worth it, and should syntax
such as emoji be plugins?

## Summary

**The short answer.** Partly yes, and in one place above all. The engine is in good order where it
has one general rule: how a change is written into the file as a mark, how it is decided, and what to do
when a fine write would be wrong (replace the smallest unit that holds the edit). It is a
hodgepodge where it has to know **what kind of block a line is and what that block sits inside**.
That knowledge is written out again in each place that needs it, and it is where the bugs are. A
rewrite isn't due. Two smaller things are: write the tables down and test against them, and then
give the engine one reader of blocks instead of eight.

**The engine in numbers**

| | |
| --- | --- |
| Age | 10 weeks (first commit 2026-10-14), 5,960 commits |
| The format library and the editor core | 105,822 lines of source in 243 files; 136,099 lines of tests |
| The largest file | `track.ts`, which writes a tracked edit: 7,225 lines, 184 functions, 721 `if`s, changed in 262 commits |
| Readers of Markdown's structure in the format library | 8, each of which says in its header that it is not a Markdown parser, and most list what they don't read |
| Places that recognize a list marker by a pattern of their own | 144 lines in 28 files of the format library, 59 lines in 23 files of the editor |
| Places that give up on a fine write and fall back | 165 of the 296 refusals listed in `refusals.ts` |
| Tests | 10,517 in 765 files; 76 files draw random documents; 431 distinct issues are named in the format's and the editor's tests |
| Rules with a written proof | 2 (hardening.md), both prose |

**What the bugs say.** I read the 84 engine bugs of the last three Epics' milestones (#1339, #1563
and #1899's intake) and sorted them by cause.

| Cause | Bugs | Of them in a list item or a quote |
| --- | ---: | ---: |
| **Reading:** the engine's idea of what a line is differed from Markdown's (a marker written into what Markdown reads as code, an emptied item read as a heading) | 22 | 18 |
| **Boundary:** a key, a paste or a click at a block's edge had no rule, or the wrong one | 14 | 10 |
| **Marks and orders:** the write was right in the file and wrong beside other people's marks, or in some order of decisions | 14 | |
| **Written twice:** two paths for one rule, and they disagreed | 2 | |
| Drawing and layout (scrolling, selection, carets, pictures) | 23 | |
| Other (flaky tests, speed, clipboard) | 9 | |

So 36 of 84 (43%) are the two kinds a model of blocks would address, and 28 of those 36 are about
what happens inside a list item or a quote. 14 (17%) are the kind a proof tool is good at.

**The model Stephan describes is the right one, and simpler than it sounds.** Markdown has three
classes of block: those that hold text (a paragraph, a heading, a table cell), those that hold raw
characters (code, an HTML block, front matter) and those that hold other blocks (a list item, a
quote, a footnote, a `<details>`). A container holds every kind of block; I checked all 13 kinds in
each with micromark and all read. "This isn't always allowed" is true of Redlines, not of Markdown:
of 12 kinds of block put in a list item and in a quote, the editor draws 16 of 24 as outside one.
Of the other eight, two are a decision (a table in a container stays source), two a stated limit
(an HTML block is drawn only at the top level) and four were never built, because each container
was taught each block one pair at a time (#1904, filed).

**Proofs.** Not Lean now. The part Lean could model in a week, the decision rules, is the stable
part (`decide.ts`: 64 commits, against 262 for `track.ts`), and an October study already found that
the abstract model of changes is order-independent by construction: every failure was in how the
file encodes it. The encoding's bugs are about how CommonMark reads a line, and proving anything
there needs CommonMark itself formalized. What gives the benefit that matters here (every case
has exactly one answer) at far lower cost is **proof by enumeration**: a finite table with a row
for every case, and a test that fails on a missing row. TLA+ fits one thing, the session protocol for several people, and should wait for it.

**Plugins.** Emoji is already a plugin for its names and its list, and its syntax is still in the
core, in 21 files. That is right in part: the format library must place a marker correctly with no
plugin loaded (the command line, agents, Quick Look), so what a construct *is* can't be removable.
What it looks like and which keys and menus it has can. Elements (emoji, citations, formulas) are
nearly pluggable today, because the core finds them in one function. Blocks (callouts) aren't until
the block model exists.

## The options

| | What | Cost | Risk | What it buys |
| --- | --- | --- | --- | --- |
| **A** | Leave the engine as it is | None now | The same bugs at the same rate: about 12 an Epic of the reading and boundary kinds, most in lists | Nothing |
| **B** | Write the tables down, as data, and test against them: what may hold what; what each key, click and paste does at each kind of block's start, middle, end and when empty, in and out of a container | One lane for about a week: 8 to 12 pull requests, no engine code changed | Low. Tables rot unless a test reads them, so the tests are generated from the tables | Finds the gaps now (an hour of enumerating found 7 for this study, and two places where the design says two things). Every later fix has a row to be held to. The matrix that exists (207 rows in a design note) becomes checked |
| **C** | Move the engine onto the model in steps, behind the same tests: (1) one reader of blocks in the format library, replacing the eight; (2) the keys read a block's traits from the table instead of testing kinds one by one; (3) a block is drawn by its kind, whatever holds it | Step 1: one format lane for an Epic, 15 to 25 pull requests. Steps 2 and 3: about as much again, spread over the Epic after | Medium. `track.ts` is where a regression costs most. Each step is run against the old code on the same random documents, as `widen.ts` was when it came in | Removes the largest cause of bugs (22 of 84) at its root, and makes a new kind of block a row and not a tour of 28 files |
| **D** | Rewrite on a tree model of the document | Months; 136,099 lines of tests encode 431 issues' worth of cases | High. A tree with a serializer can't keep the file byte for byte, which the format promises (a rejected change gives the bytes back, a table is never re-padded) | A clean containment model, at the cost of the product's main promise |

**Recommended: B now, then step 1 of C as a spike with a way out.** B is cheap, finds bugs at once
and is the specification C needs. For C, start with one of the eight readers (`indented-code.ts`,
528 lines, with its known gaps written in its own header): build the one reader, move that one
caller onto it, and measure what it removed, what it found and what a keystroke costs. Go on only
if it found bugs and kept the cost gate. Not A, because the data says the cause is structural. Not
D.

**For Stephan to decide**

1. B in this Epic or the next? (It needs no decision of design, only a lane.)
2. The spike of C's step 1 as the next Epic's first format lane?
3. #1822's Lean spike: drop it, or keep it for after B as one bounded week on the decision rules
   only? I recommend dropping it until B and C's step 1 have run.

---

## 1. What the engine is today

### Parts and sizes

| Part | Source files | Source lines | Test lines |
| --- | ---: | ---: | ---: |
| `packages/format` (the file format: marks, writers, decisions, tables) | 91 | 49,109 | 70,779 |
| `packages/editor` (the editor core) | 152 | 56,713 | 65,320 |
| of it `blocks/` (the keys that write blocks) | 24 | 12,568 | 19,913 |
| of it `tracked/` (typing under Track Changes, drawing marks) | 28 | 11,768 | 13,799 |
| of it `preview/` (drawing Markdown) | 38 | 12,459 | 9,930 |
| of it `table/` | 24 | 6,763 | 11,112 |
| of it `clipboard/` | 6 | 3,027 | 2,433 |
| `plugins/*` (14 plugins) | 121 | 40,184 | 47,085 |
| `apps/desktop/src` | 130 | 34,408 | 32,410 |
| `packages/collab` and `collab-sim` (sessions) | 34 | 6,976 | 2,726 |

25 of the 243 source files of the format library and the editor are over 1,000 lines, and hold
45,133 of their 105,822 lines. The five largest: `track.ts` 7,225, `formatting.ts` 3,271,
`tracked/decorations.ts` 2,488, `tracked/typing.ts` 2,396, `format-blocks.ts` 2,306.

The specs are prose: `docs/format.md` is 5,523 lines and names 114 issues, `docs/design.md` 3,985
lines and 194 issues. The source names issues at about the same density: one reference every 83
lines in the format library (264 distinct issues), one every 132 in the editor (199).
`track.ts` alone names 58.

### Where a rule is written once

These are general, and it shows in how seldom they change:

- **What a mark is and how it is found** (`scan.ts`, `parse.ts`, the payload's encoding): 19 commits
  to `scan.ts` in ten weeks.
- **The two views,** newest and original (`views.ts`).
- **Deciding:** accept and reject (`decide.ts`, 1,348 lines, 64 commits, 9 of the 296 refusals).
- **Widening** (`widen.ts`, 1,996 lines): the one fallback. An edit that no fine form writes soundly
  is written as a replacement of the smallest unit that holds it, and a gate checks the result with
  micromark before it is kept. Every writer shares it.
- **Where a marker may not stand inside a line** (`hitsIn` in `inline.ts`): one function lists the
  constructs of a paragraph that take no marker (a link's address, a picture, an entity, an emoji,
  a footnote mark). The format reader uses the same list.
- **The refusal policy:** one table (`refusals.ts`) gives every refusal its tier, and a test fails on
  a new one.
- **The judge:** micromark 4.0.2, in one oracle that the suites share.

The architecture this adds up to is worth saying plainly, because it is not a hodgepodge:
*try the fine form; check the result by reading it; if it reads wrong in any order, widen; if no
unit holds it, ask.* The general rule catches what the particular ones miss.

### Where a rule is written per case

**The fine forms.** `track.ts` is a chain of particular cases in front of that general rule. Its
184 functions have names like `pastLoneDeletion`, `underUnderliningBullet`, `takingEmptiedItem`,
`startsBlockInEmptyItem` and `makesThematicBreak`, each with the number of the issue it was written
for. 165 of the 296 listed refusals are of the `widen` tier: places where a fine writer found a
shape it couldn't write and handed it on. Each is a case someone met.

**Reading blocks.** The format library has no model of a document's blocks. It works on the text,
and each module reads as much structure as it needs with patterns of its own:

| Reader | Lines | What it says of itself |
| --- | ---: | --- |
| `blocks.ts` | 1,575 | "This is not a Markdown parser: it knows prefixes, bullets, quotes, ATX headings, fences, rules and table rows." |
| `scan.ts` | 1,015 | "This is not a Markdown parser. It knows fenced blocks, code spans and ordinary HTML comments, and nothing else" |
| `inline.ts` | 1,011 | "This is not a Markdown parser: it finds links, images, autolinks, entities, tags, escapes…" |
| `format-reader.ts` | 758 | "It is not a Markdown parser" |
| `table.ts` | 720 | "in a few lines of its own and not through a Markdown parser" |
| `indented-code.ts` | 528 | "This is not a Markdown parser"; "Known gaps… a link reference definition is read as a line of a paragraph" |
| `widen-units.ts` | 459 | "It is not a Markdown parser: it knows quotes, list items by their indentation, fenced and indented code, raw-text HTML, tables and the rest as paragraphs" |
| `block-read.ts` | 341 | "It is not a Markdown parser"; it reads as CommonMark does and gives nothing for a tab, an empty item, a table and eight other shapes |

Beside them, the editor reads the document with a ninth reader, the incremental parser its drawing
needs (39 source files ask it), and `blocks/structure.ts` has a function, `formatReading`, whose
whole job is to say whether that parser and `block-read.ts` agree on a block: `agrees`, `differs`
or `unread`. micromark, the judge, is a tenth, and runs in the app too, as widening's gate.

Counted by pattern: a list marker is recognized in 144 lines of 28 files of the format library and
59 lines of 23 files of the editor; a code fence in 59 lines of 20 files and 31 of 19; a heading's
`#`s in 50 of 19 and 21 of 14; a quote's `>` in 37 of 14 and 20 of 11. The format library and the
editor hold about 1,570 regular expressions between them.

There are as many vocabularies as readers. A block's kind is one of 9 in the editor's keys
(`BlockKind`), one of 11 for a format command (`BlockType`), one of 6 for widening (`UnitKind`),
one of 6 for HTML twins, 7 for Word import, and so on: at least seven lists, no two the same.

**The keys.** `blocks/` (11,370 lines without its harness) tests a block's kind 117 times and a
syntax node's name 103 times. There is a matrix for Return and Backspace, 207 table rows in
`docs/superpowers/specs/2026-11-10-block-editing-design.md`, and the tests play 230 sets of scripted
rows on the real editor. But the matrix is prose that no test reads, and it has no rows for clicks
and arrows, which are a list of sentences.

**Prose that says two things.** A rule written per case in prose can disagree with itself.
`docs/design.md` §5.8 says Return and ⇧Return in a table cell write `<br>`; §5.14 said "A heading
and a table cell are one line in Markdown: Shift-Return is refused inside them." The code follows
§5.8 (`table/keys.ts`, and a test holds it). The same §5.14 said both that Return again in the
empty paragraph writes a line of `&nbsp;` and that "Return in an empty paragraph does nothing".
This pull request corrects both sentences.

**One small copy.** #20's last item still stands: `tracked/decorations.ts` declares its own
`CONTAINER_PREFIX`, character for character the one `blocks.ts` exports. It is harmless today and
is what "written twice" looks like before the two drift.

### What only tests hold

Everything but two rules. hardening.md counts two written proofs, both prose arguments, one of
which had a shortcut that was "wrong on both counts". The rest is *tested*: 5,213 tests in the
format library and the editor, 197 of them with an issue's number in their title, in 420 files of
which 318 name an issue. 76 test files draw random documents; the key walks play random keys; one
review's differential run covered 10,451 documents and 571,930 decisions.

That is a lot of holding, and it works: of the 84 bugs below, 9 are labelled as found by a review
or a deep run before a person met them, and hardening.md lists what isn't held. What tests can't
do is say that a case was never thought of. The random documents draw the shapes someone taught
the generator; hardening.md says it itself: "A shape that no random document draws is a shape
nothing has tested."

### The bugs of the last three Epics, by cause

The 84 are every issue labelled `bug`, in the milestones of Epics #1339, #1563 and #1899, whose
title or labels put it in the format, the editor or the tables (the two this study filed in #1899
left out). I sorted each by its title and the start of its body.

| Cause | #1339 | #1563 | #1899 | All |
| --- | ---: | ---: | ---: | ---: |
| Reading | 7 | 10 | 5 | 22 |
| Boundary | 2 | 6 | 6 | 14 |
| Marks and orders | 1 | 9 | 4 | 14 |
| Written twice | 0 | 1 | 1 | 2 |
| Drawing and layout | 10 | 8 | 5 | 23 |
| Other | 2 | 3 | 4 | 9 |

- **Reading (22):** #1300, #1306, #1372, #1445, #1482, #1508, #1509, #1510, #1515, #1518, #1519,
  #1551, #1565, #1608, #1639, #1704, #1715, #1765, #1766, #1777, #1789, #1849. Typical: a widened
  outdent "writes its closer at the end of indented code, which shows it as text" (#1482); Return
  after an item with four spaces writes five, "which Markdown reads as code" (#1565); "the scanner
  reads a header with the wrong cell count… otherwise than micromark" (#1766). All but four are in
  a list item or a quote.
- **Boundary (14):** #291, #1356, #1371, #1566, #1568, #1579, #1652, #1713, #1838, #1848, #1862,
  #1876, #1877, #1886. Typical: pasting a list item into an empty item writes `- - text` (#1566,
  and again in build 24 as #1876); a list pasted into an empty item "at depth 3" is refused where
  depths 1 and 2 work (#1652); ↓ at the document's end after a picture in a list item types at the
  document's start (#1848). Ten are in a list item.
- **Marks and orders (14):** #295, #438, #1135, #1136, #1444, #1463, #1475, #1569, #1570, #1753,
  #1757, #1818, #1827, #1847. Typical: a deletion across a moved copy's start reads otherwise in
  some orders (#1818). About three are gaps in the decision rules themselves (#1463, #1475,
  #1847); the rest are writes that the rules then decide as written.
- **Written twice (2):** #1567 (pasted list lines come out right with Track Changes off and wrong
  with it on), #1836 (one path of a highlight draws fresh ids where "the other paths" replay them).

The sorting is one reader's judgment from titles and first paragraphs, and a second reader would
move a few. The shape wouldn't change: reading and boundary bugs are the largest group that a
change of design can reach, and they gather in containers.

## 2. A model of blocks and elements

### The kinds

**Blocks**, in three classes by what they hold:

| Class | Holds | GitHub's Markdown | Quarto adds |
| --- | --- | --- | --- |
| Text blocks | elements | paragraph; heading (one line); table cell (one line) | |
| Raw blocks | characters, read as they are | fenced code; indented code; HTML block; front matter | display formula; code chunk; raw block |
| Empty blocks | nothing | rule; link definition | an include line; a shortcode alone on its line |
| Containers | blocks | list item; quote; alert (a quote at the left edge); footnote; `<details>` and `<div>` with blank lines inside | div (callout, columns, tabs); a grid table's cell; definition |

A list holds only items, and a table only rows of cells: they are the frames of their containers
and text blocks.

**Elements**, in two classes:

| Class | GitHub's Markdown | Quarto adds |
| --- | --- | --- |
| Pairs around text | bold; italic; strikethrough; link; `<sub>`, `<sup>` and the other inline tags; code span (which holds raw characters) | highlight; `[text]{.class}` |
| Atoms: one unit, nothing goes inside | picture; web address; entity; emoji shortcode; footnote mark; hard line break and `<br>`; a backslash escape | citation; cross-reference; inline formula; shortcode; an attribute `{#id}` |

A picture alone on its line is a paragraph that holds one atom; the editor treats it as a block for
its keys, which the model can say as a trait of that paragraph.

### What may hold what

For GitHub's Markdown I put each of 13 kinds of block inside each container and read the result
with micromark 4.0.2 and GFM:

| Inside → | list item | quote | footnote | `<details>` | HTML `<td>` with blank lines | table cell | heading |
| --- | --- | --- | --- | --- | --- | --- | --- |
| A second paragraph, heading, list, task item, quote, fenced code, indented code, table, rule, HTML block | yes, all | yes, all | yes, all | yes, all | yes, all | no | no |
| Elements (a picture, formats, inline HTML) | yes | yes | yes | yes | yes | yes | yes |

So Markdown's rule of containment is three lines: a container holds any block, at any depth; a text
block holds elements only; a raw block holds characters. (#1867 has the long form for table cells.)
Quarto's is the same with more containers (from pandoc's manual and Quarto's documentation, not
run: neither is on the dev Mac).

The hard part of Markdown isn't what may hold what. It is the arithmetic of standing inside: how
many columns a line must be indented to stay in an item, that a fifth space after a marker turns
the text into code, that an empty item ends at a blank line and can't interrupt a paragraph, that a
line starting with `<!--` is an HTML block that takes no lazy text. Those are the rules behind the
18 reading bugs in containers, and they are CommonMark's, written down exactly once, in its spec.
The engine restates parts of them in 28 files.

**Redlines today.** The same 12 kinds, drawn by the editor in a list item and in a quote (a
journey on `epic/1899`; the pictures are in the pull request):

| Block | In a list item | In a quote |
| --- | --- | --- |
| Heading, bullet list, numbered list, task item, indented code, rule | as outside | as outside |
| Quote | as outside | its text, with no second bar |
| Fenced code | as outside | a code box that shows the quote's `>` marks |
| Picture | as outside | its source |
| HTML block | its source | its source |
| Alert | a plain quote, as GitHub reads it | its source |
| Table | its source (decided, design §5.8) | its source (decided) |

16 of 24 are drawn as GitHub reads them. Two are a decision, two a stated limit (design §5.2
draws an HTML block only at the top level, #689), and four were never built (#1904). The table
cell, a container in Quarto and in HTML, has three gaps of its own (#1900, #1902, and grid tables,
#1901). Drawing a code block in a list item took its own issue (#1551) and its own code; nothing
made it follow for a quote.

### What a key does at a boundary, as a table

Today's matrix has a section for each kind of block and rows for each place in it. With the
classes above most rows follow from a few traits of the block, not from its name:

| Trait | Values | Who has which |
| --- | --- | --- |
| Holds | elements, characters, blocks, nothing | the classes above |
| Lines | one, or many | one: heading, table cell |
| Syntax in front | none; once (`## `); on each line (`> `); a marker, then an indent | |
| May be empty in the file | yes or no | no: paragraph. Yes: item, heading, quote |
| What Return at its end makes | the same kind, or a paragraph | the same: item. A paragraph: the rest |

A sketch of the table those traits give, its rows taken from design §5.14 and the block-editing
note:

| The caret is | Return | ⇧Return | ⌫ at the start | Typing a marker | A click |
| --- | --- | --- | --- | --- | --- |
| In a text block's text | two blocks | a line break; in a one-line block, `<br>` (cell) or refused (heading) | — | text | the caret, in the text |
| At a text block's end | an empty block of the follow-on kind | the same | — | text | |
| In an empty block that can be empty, in a container | leaves the container by one level | | takes the block away | text | |
| In the empty paragraph Return opened | at the top level, a line of `&nbsp;` and the next empty paragraph; in a container, out by one level | | takes the Return back | `# `, `- `, `> ` make that block | |
| At the start of a block's text | an empty paragraph above | as Return (in an item: a break in the item) | joins the block above, which keeps its kind; in an item, first takes the marker off | | ← from here goes to the end of the text above in one press |
| Beside a raw or empty block | an empty paragraph beside it | | moves the caret to it, never joins text into it | | selects it, or lands in its characters |

This is a sketch to show the shape: six rows by trait where the design note has seven sections by
name. The real table is option B's work, and the 207 rows that exist are where it starts. Its test
is generated: every kind of block, at its start, middle and end and when empty, at the top level
and in each container, for each key, with Track Changes on and off, must have a row, and each row
is played as the script rows are played today. A missing row is a red test. That is the property
Stephan asks a proof for (every case has exactly one answer) held by enumeration.

### How far today's code is from it

- **The editor's keys are close.** `blocks/structure.ts` already gives a `Block` with its kind, its
  containers and their depths, its text and its syntax, and one trait as data (`NO_TEXT`, the kinds
  that take no text). The keys then test kinds by name, 117 times. Moving them to traits is step 2
  of option C and changes how the code is written, not what it does.
- **The elements are close.** `hitsIn` is one list of what takes no marker, and
  `structure.ts` has one list of what is open at a position. A new atom is a line in each.
- **The format library is far.** It has no `Block` at all: eight readers, seven vocabularies. This
  is step 1 of option C, and the largest part.
- **Drawing is per pair,** as the table above shows.

## 3. Proofs

### What exists

Five properties (hardening.md): every edit reads the same in every order of decisions; widen
rather than refuse; no line starts with a marker; a keystroke stays cheap; every state a session
confirms reads as its newest view. Two rules have prose proofs. The rest is held by the random
suites, the walks, a pair model for tables (every pair of operations by two people, in every
order), differential runs against main, and micromark as judge.

### What Lean 4 would prove (#1822)

Lean proves things about a model written in Lean. It doesn't read TypeScript. So the questions are
what to model, and whether the bugs live there.

- **The decision rules** (`decide.ts`, 1,348 lines) are what #1822 proposes to model first, and a
  week is a fair estimate: by Cedar's proportions (1,700 lines of model and 5,700 of proof for
  15,700 lines of code) perhaps 200 lines of model and 700 of proof. But `edit-model.md` did this
  in October with a reference model and property tests, and found: "In the character model,
  accept and reject are order-independent by construction. Every failure came from how the file
  encodes the model, never from the model itself." A Lean proof would confirm that. The numbers
  since agree: `decide.ts` changed in 64 commits against `track.ts`'s 262, and about 3 of the 84
  bugs are gaps in a decision rule.
- **The writers** are where the bugs are, and they are about 25,000 lines whose correctness means
  "the file reads, to a CommonMark parser, as its newest view does". To prove that, Lean needs
  CommonMark's reading as a formal object. A CommonMark parser written in Lean exists, which would
  let a model be *run* against it. Proving "for every file" over a real Markdown parser, with lazy
  lines and interruption rules, is research, not a spike. Cedar could do it because its language
  was designed to be proved about. Markdown wasn't.
- **Differential testing** of a Lean model against the TypeScript is the practical half of Cedar's
  method. Redlines already does its equivalent with a stronger judge: the real micromark, on random
  documents, in every order. A second implementation in a language nobody on the project reads
  would have to find what 76 random suites don't, and pay for a toolchain and a nightly job.

What Lean's discipline gives for free is totality: a function that must answer every case won't
compile with one missing. That is worth having, and option B's generated table gives it for the
part of the engine where cases are actually missing, in the project's own language and test runner.

**Cost, had it been run here:** Lean 4 through `elan` (about 1 GB), the CommonMark parser in Lean,
Plausible, a small JSON command around `accept` and `reject`, and a CI job on Linux. None was
installed for this study, so no model was written. **Recommendation:** don't start it now. If it is
still wanted after B, keep #1822's own bounds (one week, the decision rules only, stop if it finds
nothing the suites don't) and expect it to confirm.

### What TLA+ would prove

TLA+ and its model checker explore every interleaving of a small system of steps. The engine has
no interleavings: one edit, one write. What Stephan calls order dependence is confluence, which the
random suites test by trying every order.

The one place with real interleavings is a live session: several people, an authority, edits in
flight (`packages/collab`, 2,617 lines; the fifth property). There TLA+ is the right tool, and a
model of the protocol with two people and three edits is a few days' work. `collab-sim` already
runs seeded sessions over the real writers with an oracle, so it would check the protocol's design,
not the code. **Recommendation:** when the session protocol is designed for a network (the
multiuser work), write its TLA+ model before the code. Not for this question.

### Against the random suites

| | Finds a case nobody thought of | Says every case has an answer | Cost | Fits |
| --- | --- | --- | --- | --- |
| Random suites, as today | only shapes the generator draws | no | in place | writers, orders |
| A table with generated tests (option B) | yes, by listing | yes, for what is listed | a week | keys, clicks, containment |
| One reader held to micromark (option C, step 1) | removes the class | n/a | an Epic | reading |
| Lean model of the decisions | unlikely (already by construction) | yes, for the model | a week, plus upkeep | 3 of 84 bugs |
| Lean proof of the writers | yes | yes | research | not now |
| TLA+ of the session protocol | yes, interleavings | n/a | days | multiuser, later |

## 4. Plugins

### What a plugin is today

14 plugins, 40,184 lines. The API (`packages/plugin-api`, 555 lines) gives a plugin a manifest
(commands, settings, views), the host's capabilities (files, clipboard, print, agents), and the
editor, to which it adds CodeMirror extensions. It has no way to add syntax: nothing in it reaches
the format library.

Emoji shows what that means. `plugins/emoji` (2,319 lines) has the names and the list after a
colon. That a shortcode is one character for a change, and drawn as its emoji, is in the core: 41
lines in 11 files of the format library and 68 lines in 10 files of the editor.

### What could leave the core

| Syntax | Lines that know it in the format library | In the editor | Class |
| --- | --- | --- | --- |
| Emoji shortcodes | 41 in 11 files | 68 in 10 files | atom |
| Formulas | 34 in 6 | 202 in 35 | atom, and a raw block |
| Citations and cross-references | 14 in 4 | 177 in 16 | atom |
| Callouts and divs | 185 in 21 | 484 in 39 | container |
| Tables | 7,644 in 17 files of their own | 6,763 in 24 | container of one-line text blocks |

Two halves have to be told apart.

- **What a construct is** (how to find it, whether it is an atom, a pair or a block, what it may
  hold, whether a marker may stand inside it) decides where the format library writes a marker.
  The library runs with no plugins: in the command line, for agents, in Quick Look, in Word
  export. A file's soundness can't depend on which plugins a window has. So this half can't be
  removable. It can be **a registry inside the core**: one entry per kind, with its traits, read by
  the reader, the writers, the keys and the drawing. That is the block model of section 2 said as
  an API, and it is what makes a new construct one entry.
- **What it looks like and offers** (drawing, a picker, menu commands, keys of its own, settings)
  can be a real plugin, as emoji's list is.

For the three atoms the core half is nearly a registry already (`hitsIn`), so they could move soon:
an `element` entry with a finder and `atom: true`, and the plugin brings the drawing. It would move
about 110 to 240 lines each out of 20 to 40 files, which is tidiness, not a new capability.
Callouts and tables wait for the block model. Tables stay in the format library whatever happens
(#315 says so too).

**What the plugin API would need,** once the model exists:

- `defineElement({ name, dialects, find, atom | pair, draw })`
- `defineBlock({ name, dialects, opens, closes, holds, lines, prefix, followOn, draw })`
- the boundary table read by trait, so a new block gets its keys from its entry
- a rule that entries the format library needs are built in, and only their editor half can be
  turned off

**Recommendation:** don't build a syntax plugin API as its own project. It falls out of option C's
step 2. Use emoji as its first test.

### The embed's size (#315)

#315 measured the website embed at 423 KB of JavaScript gzipped. Its budget is now 696 KB
(`apps/website-embed/size-budget.json`, set at the end of Epic #1563), 65% more. #315's three cheap
candidates don't depend on the model and are still open: the HTML, JavaScript and CSS grammars
that the Markdown language loads (11% then), the YAML parser that only the ledger reader uses
(7%), and loading the table layer, the agents and the review bar when they are first needed. This
study didn't measure sizes again. They are a lane of their own, and I'd run it soon: the model
won't shrink the bundle, and step 1 of option C adds a reader before it removes eight.

## 5. The options in detail

### A. Leave it

The engine works, the suites are deep, and hardening.md is honest about what isn't held. The cost
of leaving it is the rate: 36 reading and boundary bugs in three Epics, 28 of them in containers,
each fixed with a function and a test for its shape. Build 24's Test Drive brought the double
bullet back (#1876) after build 23's fix of it (#1566).

### B. The tables, as data, tested

1. **Containment:** the table of section 2 as a data file, and a generated test that puts every
   kind in every container, reads it with micromark, draws it, and holds the editor to the table.
   It would have listed #1551, #1904 and #1902 on its first run.
2. **Boundaries:** the matrix moved from prose to data (kind, place, container, key, Track Changes
   → the file and the caret), generated into script rows; a test that every combination has a row
   or a stated reason for none. Clicks, arrows and paste get rows for the first time.
3. **The vocabularies:** one list of block kinds and one of element kinds, exported from the format
   library, with the seven existing lists typed as subsets of it. No behavior changes.
4. **The design's sections on blocks and keys** rewritten around the tables, so that §5.8 and §5.14
   can't say two things.

About a week of one lane, in 8 to 12 pull requests. It changes tests and documents, and types in
item 3. Expect it to file 10 to 30 issues, because it finds what it lists.

### C. Onto the model, in steps

1. **One reader.** A module in the format library that gives the blocks of a text as CommonMark
   reads them (kind, containers, the columns of each prefix, the text's range), held to micromark by
   a random suite, and total: no shape it "gives nothing" for. `block-read.ts` is its seed, and
   micromark's own tokens are the other way to build it (micromark is already in the app, as
   widening's gate). Then the eight readers move onto it one at a time, each move run against the
   old code on the same random documents (`differential.node.test.ts` is the kept form of that
   run). Each move will find shapes where the old reader was wrong: those are fixes, with tests.
   The risk is the cost of a keystroke (the fourth property), so the reader must work on the few
   lines around an edit, as `formatReading` does today.
2. **Traits.** Block and element kinds get their traits as data (the registry of section 4); the
   keys, the writers' choice of unit and the refusals read traits. The boundary table of B is the
   specification.
3. **Draw by kind.** The preview draws a block by its kind inside any container.

Step 1 is one format lane for an Epic. It starts with a spike: one reader moved (`indented-code.ts`),
and three numbers: lines removed, bugs found, a keystroke's cost. Stop if it finds nothing or
breaks the cost gate.

There is a precedent in this repository. `widen.ts` came in exactly this way: written beside the
writers, with a header that said "Nothing calls this yet", proved against main on a fixed corpus,
then taken up by the table, list, block and code writers one issue at a time (#657, #797, #813,
#810).

### D. A rewrite

A document tree with a schema gives containment for nothing, and it is how most rich-text editors
are built. It is wrong here for one reason: the file is the document. Redlines promises that a
rejected change gives the bytes back, that a table is never re-padded, that markup nobody touched
is never rewritten. A tree that is serialized on save can't promise that without carrying the
source text along, at which point it is today's engine with a second representation to keep in
step. The 136,099 lines of tests are also the only record of 431 issues' worth of decided cases,
and they are written against today's text-level interfaces.

## 6. What was folded in

- **#1822 (Lean 4):** answered in section 3. Recommendation: not now; if wanted later, its own
  bounds hold.
- **#315 (plugins and the embed's size):** the plugin question is answered in section 4; the size
  candidates are still open and independent, and worth a lane.
- **#20:** one item is left, the editor's copy of `CONTAINER_PREFIX`
  (`packages/editor/src/tracked/decorations.ts`). It is a two-line change for any editor lane, and
  option B's item 3 would take it with the rest.

## Method and limits

- **Sizes** are lines of `.ts` files, tests and test helpers apart, without generated or vendored
  code. **Pattern counts** are lines that hold a regular expression matching the usual spelling of
  each marker; they undercount, since a pattern spelled another way isn't seen.
- **The bugs** are the 84 issues labelled `bug` in three milestones whose title or labels put them
  in the format, the editor or tables; sorted by one reader from titles and first paragraphs.
- **Containment** in Markdown was run: micromark 4.0.2 with GFM, 13 kinds of block in 7
  containers. In Quarto it is from pandoc's manual and Quarto's documentation. **Pandoc, Quarto and
  Lean were not run:** none is on the dev Mac. To run them: `pandoc --list-extensions=gfm` and
  `-f markdown -t native` on the same probes; for Lean, the list in section 3.
- **What the editor draws** is from two throwaway journeys on `epic/1899`, in the light look only.
- **Costs** are estimates in lanes and pull requests, from how this project has worked so far.
  Nothing in options B to D was tried, so none of them is measured.
- The study filed what it found: #1900, #1901 and #1902 (table cells, with #1867) and #1904 (blocks
  in a quote).
