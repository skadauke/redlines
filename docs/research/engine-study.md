# The engine: is a refactor due?

Status: a study, December 2026, for Epic #1899 (#1898). It changes no code. Everything counted
here was counted on `epic/1899` at `9b2765cbd` (the format library and the editor core counted the
same at `4374641b6`), as described under [Method](#method-and-limits). It folds in #1822 (a Lean 4
model), #315 (what should be a plugin) and #20 (shared helpers).

Stephan asked, after build 24's Test Drive: is the engine a hodgepodge of rules kept working by
tests, should it think in blocks and elements, is a Lean or TLA+ model worth it, and should syntax
such as emoji be plugins?

**Words used here**

- **The newest view:** the document with every pending change taken in. It is what the editor
  shows.
- **A fine write:** an edit written into the file as marks exactly where it was made.
- **Widening:** where a fine write would be wrong, the smallest unit that holds the edit (a
  paragraph, a list item, a list) is written as one replacement instead.
- **Reads otherwise:** a Markdown parser reads the file as written differently from its newest
  view. The judge is micromark 4.0.2 with GitHub's extensions.
- **A lane:** one agent working through a queue of issues, a pull request for each.
  **A lane-day:** what one lane lands in a day. Measured on the last two Epics it is 3 to 7 pull
  requests of about 250 to 300 added lines each (94 pull requests by 14 lanes in one day; 186 by
  49 lane names in two days). An Epic has taken one or two days.

## Summary

**The short answer.** Partly yes, and in one job above all. The engine is in good order where it
has one general rule: how a change is written into the file as a mark, how it is decided, and what
to do when a fine write would be wrong (widen). It even has the right general rule for
soundness: *write, read the result back, compare it with what the person sees, widen if they
differ.* It is a hodgepodge in one job: **predicting how Markdown will read what it is about to
write.** Reading the result back with micromark is too slow to do on every key in a list, so the
check runs only behind guards, and each guard is a pattern written for a case someone met. Most
of the reading bugs are where no guard stood, or where a pattern answered wrong. A rewrite isn't
due. Two smaller things are: write the tables of
keys and containment down and test against them, and give the engine a reader of blocks that is
cheap enough to check every write.

**The engine in numbers**

| | |
| --- | --- |
| Age | 10 weeks (first commit 2026-10-14), 5,960 commits |
| The format library and the editor core | 105,822 lines of source in 243 files; 136,099 lines of tests |
| The largest file | `track.ts`, which writes a tracked edit: 7,225 lines, 184 functions, 721 `if`s, changed in 262 commits (merges not counted) |
| Readers of Markdown in the format library | 8, of which 5 read blocks, 2 read what is inside a line, and 1 finds the marks. Seven say in their header that they are not a Markdown parser |
| Places that recognize a list marker by a pattern of their own | 144 lines in 28 files of the format library, 59 lines in 23 files of the editor |
| Yes-or-no functions that predict how a write will read | about 30 in `track.ts` and `widen.ts`; the one that decides whether to check a write is 62 lines and, with its comment, names 10 issues |
| Places that give up on a fine write and widen | 167 of the 298 entries of `refusals.ts` (141 in the format library) |
| Tests | about 10,500 in 766 files; 76 files draw random documents; 431 distinct issues are named in the format's and the editor's tests |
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

So 36 of 84 (43%) are the two kinds a model of blocks could address. For each of the 36 I then
asked what would have caught it ([the list](#would-it-have-been-caught)):

| What would have caught it | Of 36 | Of the 22 reading | Of the 14 boundary | Of the 9 met in a Test Drive |
| --- | ---: | ---: | ---: | ---: |
| A row in a table of keys, clicks, pastes and containment (option B) | 10 | 1 | 9 | 7 |
| Reading every fine write back, with a reader that answers every shape (option C, step 1) | 10 | 10 | 0 | 0 |
| One reader in place of a pattern that answered wrong (option C, step 2) | 4 | 4 | 0 | 0 |
| Perhaps | 4 | 3 | 1 | 1 |
| Neither | 8 | 4 | 4 | 1 |

These counts are one reader's judgment of each issue, and the two for option C are ceilings: at
most 10 for step 1 (12 if two doubtful ones under "Perhaps" count), at most 4 more for step 2.
Nothing was built to try them, and the spike of step 1 is the cheap way to measure its number.

Three things follow. The tables and the reader catch different bugs: together at most 24 of 36,
and neither alone more than 14. The tables catch what a person meets (7 of the 9 bugs from Test
Drives); the reader catches what reviews and random runs already catch before a person does, at a
pull request each (by each issue's own words, none of the 10 was first met by a tester). And the
10 are narrow: five are **an item whose text was deleted** and three are **code indented inside
an item or a quote**, the two shapes the format library's block reader says in its header that it
does not read. The two doubtful ones are of those shapes too.

**The model Stephan describes is the right one, and simpler than it sounds.** Markdown has three
classes of block: those that hold text (a paragraph, a heading, a table cell), those that hold raw
characters (code, an HTML block, front matter) and those that hold other blocks (a list item, a
quote, a footnote). A container holds every kind of block: I put 12 kinds in each of the three,
in five placements, and read them with micromark. Where the block carries its container's prefix
it is inside in 140 of 144 cases, and all four exceptions are indented code (which can't interrupt
a paragraph). "This isn't always allowed" is true of Redlines, not of Markdown: of
the 12 kinds in a list item and in a quote, the editor draws 16 of 24 as outside one. Of the other
eight, two are a decision (a table in a container stays source), two a stated limit (an HTML
block is drawn only at the top level) and four were never built, because each container was
taught each block one pair at a time (#1904, filed).

**Proofs.** Not Lean first. The case for it is real: for the one project that works this way,
writing proofs found 4 bugs and running the model against the code found 21 more, some of them
places where the specification said two things (#1822). But the part of Redlines that a first
week could model, the decision rules, is the stable part (`decide.ts`: 64 commits against 262 for
`track.ts`; about 3 of the 84 bugs), and an October study found the abstract model of changes
order-independent by construction. The bugs are in how the file encodes a change, and they are
about how CommonMark reads a line. What gives the benefit that matters here (every case has
exactly one answer) at far lower cost is **proof by enumeration**: a finite table with a row for
every case, and a test that fails on a missing row. TLA+ fits one thing, the session protocol for
several people, and should wait for it.

**Plugins.** Emoji is already a plugin for its names and its list, and its syntax is still in the
core, in 21 files. That is right in part: the format library must place a marker correctly with no
plugin loaded (the command line, agents, Quick Look), so what a construct *is* can't be removable.
What it looks like and which keys and menus it has can. Elements (emoji, citations, formulas) are
nearly pluggable today, because the core finds them in one function. Blocks (callouts) aren't until
the block model exists.

## The options

Costs are in lane-days and are estimates: nothing in B, C or D was built. "Would have caught" is
the count above.

| | What | Cost | Files and tests it touches | Of the 36, would have caught | What it would not fix | Risk |
| --- | --- | --- | --- | --- | --- | --- |
| **A** | Leave the engine as it is | 2 to 4 lane-days an Epic, every Epic: about 12 reading and boundary bugs, a pull request each. Three of them a build reach the tester | None | 0 | Everything goes on at today's rate | None new |
| **B** | Write the tables down as data and generate tests from them: what may hold what, and what each key, click and paste does at each kind of block's start, middle, end and when empty, in and out of a container | 2 to 4 lane-days: 9 to 13 pull requests. Then a pull request for each gap it lists (expect 10 to 30) | New data files and generated tests; the block-editing note (181 rows in 13 tables) and design §5.8 and §5.14; the 7 lists of kinds, as types. No engine code, no existing test moved | 10: 9 of the 14 boundary bugs, 1 of the 22 reading, 7 of the 9 from Test Drives | 21 of the 22 reading bugs; the marks-and-orders bugs; anything it doesn't list (another person's mark at the caret, depth 3, an odd spelling of a block, a run of keys). It lists gaps; it fixes none | Low. A table rots unless a test reads it, so the tests are generated from it |
| **C, step 1** | Read every fine write back. Make the block reader (`block-read.ts`) answer for every shape, starting with an emptied item and code in an item; after each fine write compare the blocks of the file with the blocks of its newest view; widen where they differ; then take out the per-issue guards it replaces | 1 to 2 lane-days as a spike: 3 to 5 pull requests | `block-read.ts` (341 lines), the guard chain in `track.ts`, `widen.ts`; 1 test file imports the reader; the tests of the 10 issues the guards name are the yardstick | At most 10 of the 22 reading bugs (12 with the two doubtful ones) | The boundary bugs (0 of 14); misreadings inside a line (#1306, #1608); marks and orders; drawing | Medium. It is in `track.ts`. It may widen writes that were sound, which makes larger marks to review |
| **C, step 2** | Move the other block readers onto that one: widening's units, the indented-code reader, the reading functions of `blocks.ts`, and the yes-or-no predictions. Four readers become one | 4 to 6 lane-days, one lane at a time in `track.ts`, so two or three Epics long | 45 source files (33 use a reading function of `blocks.ts`, 7 widening's units, 5 the indented-code reader); 13 test files import the readers directly | At most 4 more of the reading bugs, 3 of them only once the reader knows Quarto's fences | The same as step 1. The table reader, the two readers of a line and the mark scanner stay as they are | Medium to high: the most files in the most-changed code |
| **C, steps 3 and 4** | The keys read a block's traits from B's table instead of testing kinds by name; a block is drawn by its kind, whatever holds it | 3 to 6 lane-days | `blocks/`: 17 files with 121 tests of a kind and 87 of a node's name. `preview/`: 38 files. The 230 sets of scripted rows stay as they are; journey baselines are drawn again | None directly. Step 4 closes the 6 drawing gaps of containment | Reading, marks and orders | Low to medium: behavior shouldn't change, and the scripted rows say whether it did |
| **D** | Rewrite on a tree model of the document | Not estimated. All 243 source files and 420 test files of the two packages are written against text | Everything | None by itself: a tree still has to be written as text that reads back, and that is where the 22 are | Reading | High. A tree that is serialized on save can't keep the file byte for byte, which the format promises |

C's reader is the middle path between today's engine and D. It gives a tree of blocks whose nodes
point into the text, read from the file when needed and never written back, and edits stay
patches of the text. That is a tree model without a serializer, so the file's bytes are kept.

**Recommended: B first, and the spike of C's step 1 beside it or right after.**

- **Why B first.** It would have listed 7 of the 9 bugs that reached a Test Drive, it costs the
  least, and it touches no engine code, so nothing waits for it and it can't break a file. Its
  table of keys is also the specification that C's step 3 reads.
- **Why not C first.** Its bugs are real soundness bugs, the kind the format exists to prevent.
  But by their issues' words none of its 10 was first met by a tester: reviews, lanes and random
  runs found them, and each cost one pull request. That is a smaller pain than a tester's, and the change is in the
  file where a regression costs most.
- **Why the spike all the same, and why now aimed here.** B and the spike share no file, so they
  can run side by side. The spike is small because most of it exists: the check exists
  (micromark, behind guards), the cheap reader exists (it reads a 40-item list in 0.05 ms where
  micromark takes 9.7), and what is missing is that the reader gives no answer for the two shapes
  that 8 of the 10 bugs have. The spike also measures the 10, which is a ceiling until then. Its yardstick is not "did it find bugs" but **how many of the
  per-issue guards can be deleted with the tests of their issues still green**, and what a key
  then costs. Go on to step 2 only if guards go and the cost gate holds.
- **Not A,** because the cause is structural: 28 of the 36 are in a list item or a quote, and
  build 24 brought back the double bullet (#1876) that build 23 had fixed (#1566).
- **Not D.**

**For Stephan to decide**

1. B in this Epic? (It needs no decision of design, only a lane, and touches no engine code.)
2. The spike of C's step 1: in this Epic beside B, or as the next Epic's first format lane? It
   needs the guard chain in `track.ts` to itself while it runs.
3. #1822's Lean spike: drop it, or keep it for after B as one bounded week on the decision rules
   only? I recommend parking it until B and the spike have run; section 3 names the proof its
   first week would try.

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

The specs are prose: `docs/format.md` is 5,523 lines and names 114 issues, `docs/design.md` about
4,000 lines and 194 issues. The source names issues at about the same density: one reference every 83
lines in the format library (264 distinct issues), one every 132 in the editor (199).
`track.ts` alone names 58.

### Where a rule is written once

These are general, and it shows in how seldom they change:

- **What a mark is and how it is found** (`scan.ts`, `parse.ts`, the payload's encoding): 19 commits
  to `scan.ts` in ten weeks.
- **The two views,** newest and original (`views.ts`).
- **Deciding:** accept and reject (`decide.ts`, 1,348 lines, 64 commits, 9 of the 298 entries of the
  refusal table).
- **Widening** (`widen.ts`, 1,996 lines): the one fallback. An edit that no fine write holds soundly
  is written as a replacement of the smallest unit that holds it, and the result is read with
  micromark where a guard says it may read otherwise. Every writer shares it.
- **Where a marker may not stand inside a line** (`hitsIn` in `inline.ts`): one function lists the
  constructs of a paragraph that take no marker (a link's address, a picture, an entity, an emoji,
  a footnote mark). The format reader uses the same list.
- **The refusal policy:** one table (`refusals.ts`) gives every refusal its class (widen, ask,
  disable, keep), and a test fails on a new one.
- **The judge:** micromark 4.0.2, in one oracle that the suites share.

The architecture this adds up to is worth saying plainly, because it is not a hodgepodge:
*try the fine write; check the result by reading it; if it reads wrong in any order, widen; if no
unit holds it, ask.* The general rule catches what the particular ones miss, wherever it is run.

### Where a rule is written per case

**The fine writes.** `track.ts` is a chain of particular cases in front of that general rule. Its
184 functions have names like `pastLoneDeletion`, `underUnderliningBullet`, `takingEmptiedItem`,
`startsBlockInEmptyItem` and `makesThematicBreak`, each with the number of the issue it was written
for. The refusal table has 298 entries: 40 are notices, which the file says are no refusals, and
167 of the other 258 are of the `widen` class, places where a writer found a shape it couldn't
write finely and handed it on (141 in the format library, 18 in the editor, 8 in plugins). Each is
a case someone met.

**The check that exists, and its guards.** The general rule for soundness is in the code:
`readsOtherMicromark` (`widen.ts`) reads the file a write would make and its newest view with
micromark and says whether they differ. It is not run on every write, because of what it costs:

| The text around the edit | micromark, one reading | The format library's block reader (`readBlocks`) |
| --- | ---: | ---: |
| A paragraph of one sentence (100 characters) | 0.10 ms | 0.002 ms |
| A paragraph of six sentences (600 characters) | 0.43 ms | 0.003 ms |
| A tight list of 10 items (1,000 characters) | 1.5 ms | 0.014 ms |
| A tight list of 40 items (4,000 characters) | 9.7 ms | 0.053 ms |
| A tight list of 120 items (12,000 characters) | 31 ms | 0.14 ms |

A tracked keystroke costs the format library 0.5 to 0.7 ms in a 16 KB file and 3 to 4.5 ms in a
150 KB one. The check as the engine runs it reads the stretch between blank lines two to four
times: it took 0.3 to 0.9 ms in a one-sentence paragraph, 5 ms in a 10-item list, 31 to 47 ms in
a 40-item list and 114 to 128 ms in a 120-item list. (Measured for this study on a heavily
loaded Mac; the ratios hold, the milliseconds are high. Reading the whole file took 0.1 to 0.4 s
at 16 KB and over a second at 150 KB; the code's own comment says 380 ms for 100 KB.) So in a
paragraph the check costs about what the write does, and in a list ten to a hundred times more.
What a check with `readBlocks` would add to a key is not measured: it also has to build the
newest view of the stretch, and each state of the decisions near it. The table says only that
the reading itself is no longer the cost.

That is why the check stands behind guards. `atBlockBoundary` says of itself: "Only these are
read by micromark… so that a keystroke elsewhere costs what it did." `readsOtherAtBoundary`
(`track.ts`), which the editor asks before a fine write, is the chain of them: 62 lines, 10 `if`s,
and 10 issues named in it and its comment (#588, #597, #601, #1104, #1136, #1509, #1517, #1519,
#1765, #1831), each a
shape where a write had read otherwise, each with a pattern that recognizes the shape and only
then runs the check. `track.ts` and `widen.ts` hold about 30 yes-or-no functions whose comments
say they tell how a text will read (`riskyEnd`, `riskyByPrefix`, `emptiesItemInDecisions`,
`takesItemFirstLine`, `breakAfterIndent` among them). When a fix needed more than a guard it
became a module for its shape: `emptied-item.ts` (263 lines, for #1508 and #1509) and
`item-spaces.ts` (152 lines, for #1565 and #1639).

This is the hodgepodge, and it is one thing: **a pattern stands where a reading should.** The
second column of the table is why it needn't. `block-read.ts` (341 lines, since 6 November,
changed in 4 commits, its `readBlocks` called from three files) reads blocks only, a hundred to two hundred times
faster than micromark, and its own random suite holds it to micromark. But it gives no answer
("undefined") for twelve shapes its header lists, among them "an empty list item" and "an item
whose text is indented as code", and it knows neither GitHub's tables nor Quarto's fences. I gave
it 13 edge shapes taken from the bugs' reports: it read 7 as micromark does and gave nothing for
6 (`- ` alone, `-` and five spaces, `-` and a tab, an empty item between two others, an empty
item with indented text under a blank line, a lazy `--` after a loose item).

**Reading blocks.** The format library has no model of a document's blocks. It works on the text,
and each module reads as much structure as it needs with patterns of its own. Eight modules read
Markdown. Five read blocks, two read what is inside a line, and one finds the marks:

| Reader | Reads | Lines | Source files that import it (in the format library, elsewhere) | Test files |
| --- | --- | ---: | ---: | ---: |
| `blocks.ts` | blocks: a line's kind, its prefix, a list's state | 1,575 | 43, 12 (33 of the 55 use a reading function, the rest only its line helpers) | 11 |
| `block-read.ts` | blocks: a few lines as CommonMark reads them | 341 | 7, 1 | 1 |
| `widen-units.ts` | blocks: the units widening replaces | 459 | 5, 2 | 0 |
| `indented-code.ts` | blocks: where indented code is | 528 | 5, 0 | 1 |
| `table.ts` | blocks: a table's rows; and its cells | 720 | 24, 8 | 40 |
| `inline.ts` | inside a line: where a marker may not stand | 1,011 | 17, 1 | 5 |
| `format-reader.ts` | inside a line: emphasis, code spans, links | 758 | 11, 0 | 3 |
| `scan.ts` | the marks, skipping code | 1,015 | 22, 0 | 4 |

Seven of the eight say "not a Markdown parser" in their headers, and most list what they don't
read. `block-read.ts`: "gives nothing for" a tab, an empty item, an item indented as code and
nine other shapes. `indented-code.ts`: "Known gaps… a link reference definition is read as a line
of a paragraph". `widen-units.ts`: "it knows quotes, list items by their indentation, fenced and
indented code, raw-text HTML, tables and the rest as paragraphs".

One reader of blocks would stand in for four of them: `block-read.ts`, which is its seed,
`widen-units.ts`, `indented-code.ts` and the reading functions of `blocks.ts`. It would not
replace the table's reader, which is the table's own model, nor the two readers of a line, nor the
mark scanner, though the scanner could ask it what is code (#1766 was the scanner's own reading
of a table). Two more readers of blocks stay whatever happens: the editor's incremental parser,
which its drawing needs (39 source files ask it), and micromark, the judge. So the count of
block readers goes from seven to four, not from eight to one. `blocks/structure.ts` already has a
function, `formatReading`, whose whole job is to say whether the editor's parser and
`block-read.ts` agree on a block: `agrees`, `differs` or `unread`.

Counted by pattern (the patterns are under [Method](#method-and-limits)): a list marker is
recognized in 144 lines of 28 files of the format library and 59 lines of 23 files of the editor; a
code fence in 59 lines of 20 files and 31 of 19; a heading's `#`s in 50 of 19 and 21 of 14; a
quote's `>` in 37 of 14 and 20 of 11. The format library and the editor hold about 1,570 regular
expressions between them.

There are as many vocabularies as readers. A block's kind is one of 9 in the editor's keys
(`BlockKind`), one of 11 for a format command (`BlockType`), one of 6 for widening (`UnitKind`),
one of 6 for HTML twins, 7 for Word import, and so on: at least seven lists, no two the same.

**The keys.** `blocks/` (11,370 lines without its harness) tests a block's kind by name 121 times and
a syntax node's name 87 times, in 17 files. There is a matrix for Return and Backspace, 181 rows in 13 tables of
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
which had a shortcut that was "wrong on both counts". The rest is *tested*: about 5,200 tests in
the format library and the editor (counted as `it(` and `test(` calls in the source, so a test
that a loop generates counts once), in 420 files of which 318 name an issue. 76 test files draw random documents; the key walks play random keys; one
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

### Would it have been caught?

For each of the 36 reading and boundary bugs I read the issue and the pull request that fixed it
(25 have one; 11 are open) and asked three questions. Would a row of option B's tables have
listed it, as B is described in section 5? Would reading the write back have stopped it: do the
file as written and its newest view differ in their blocks, or does a mark stand inside code?
Was the cause a pattern that answered "what does Markdown read here" wrongly, where one reader
would have answered right?

- **A row of B's tables (10).** #1551 (a code block and an alert in a list item: a containment
  row). #1371, #1566 and #1876 (a list pasted into an empty item; #1876 itself asks for the
  enumeration: "pasted into an empty item, at an item's start, middle and end; one item and
  several; Track Changes on and off"). #1568 (⇧Return at an item's start with Track Changes on).
  #1579 (← at a heading's start). #1848 (↓ after a picture in a list item at the document's end).
  #1877 (Delete on whole rows of a table). #1886 (a picture pasted into the open line of an item).
  #1356 (a click on a chip or a formula), if the click rows cover the atoms.
- **Reading the write back (at most 10).** An item whose text was deleted: #1508, #1509, #1510,
  #1519, #1715. Code indented in an item or a quote: #1482, #1518, #1765. And #1300 (a callout in
  a list two levels inside a quote) and #1515 (an outdent over a pending indent). For #1509 and
  parts of #1519 and #1765 the check has to read each state the pending decisions can leave, as
  `ordersReadOtherwiseNear` does today for up to four marks. Each of the 10 says that micromark
  reads the written file otherwise than its newest view; that a check built on `readBlocks`
  would see every one of those differences is the ceiling, not a result.
- **One reader in place of a pattern (4 more).** #1704 (an indented `:::` isn't read as the start
  of a block, so a comment is refused), #1766 (the scanner's own reading of a table's header),
  #1777 and #1789 (`riskyByPrefix` "takes any `:::` line in a `.qmd` for a fence"). Three of the
  four need a reader that knows Quarto's fences, which `block-read.ts` doesn't. The same kind of
  cause is named in three of the 10 above: #1300 ("the tokenizer doesn't know the inner
  indentation"), #1482 (`riskyEnd` "reads the new text's last line with the unit's *old* prefix")
  and #1518.
- **Perhaps (4).** #1565 (Return copies an item's four spaces and adds one, which makes code: a
  reader that gives an item's text column would have handed the writer the right prefix, but the
  check wouldn't have caught it, since the file and the view agree that it is code). #1639, the
  same shape from a deletion: its newest view is code, and the check catches it only if the file
  as written is not. #1445: the bug as reported is the drawing of an item that another person's
  deletion emptied; the issue adds that the file reads otherwise than its newest view, which the
  check would have stopped at the write that made the deletion, if the engine made it. #291
  (Backspace at a file's first item compares prefixes by their length).
- **Neither (8).** #1306 and #1608 are inside a line (an emphasis run beside a marker, a heading's
  first space). #1372 lacked a widened form. #1849 is drawing, and an existing check found it.
  #1652 is at depth 3, one level beyond the table. #1713 and #1862 need another person's mark at
  the caret, a dimension the table doesn't have. #1838 waits for a decision about lazy lines.

Who found them, by each issue's own words: the tester met 9 of the 36 in a Test Drive (#1371,
#1372, #1565, #1566, #1568, #1579, #1876, #1877, #1886), three a build. Seven of those are among
B's ten. (#1356 names a Test Drive document only as where to look at its fix.) None of the 10
says a person met it first: reviews and lanes' own runs found them. #1445 was seen in a
journey's pictures of a Test Drive document.

One more thing these say. Five of the 10, and #1445, are the emptied item, and October's study of the edit model
ranked what broke its property tests: "1. Empty paragraphs. Word has them; Markdown can't hold
one." The empty block has been the hard case since before there was an editor.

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

For GitHub's Markdown I put each of 12 kinds of block (a heading, a bullet list, a numbered list,
a task item, a quote, an alert, fenced code, indented code, a table, a rule, an HTML block, a
picture alone on its line) into a list item, a quote and a footnote, in five placements, and read
the result with micromark 4.0.2 and GFM: 180 probes.

| The block stands | In a list item | In a quote | In a footnote |
| --- | --- | --- | --- |
| Second, after a paragraph and a blank line | all 12 inside | all 12 | all 12 |
| First, on the marker's own line (`- ## Head`, `> - a`) | all 12 | all 12 | 11: indented code there is text |
| Second, right under the paragraph, no blank line | 11: indented code joins the paragraph | 11, the same | 11, the same |
| Two levels deep (an item in an item, a quote in an item, an item in a footnote) | all 12 | all 12 | all 12 |
| On a lazy line: right under the paragraph, without the container's prefix | only the picture, which is text of the paragraph; every other kind ends the container | the same | the same |

A table cell and a heading hold elements and no block, in every placement (#1867 has the long
form for cells). `<details>` and an HTML table's `<td>` look like containers on GitHub, but not
to the parser: a blank line ends the HTML block, what follows is read as Markdown at the top
level, and the browser nests it. So they aren't in the table.

So Markdown's rule of containment is three lines: a container holds any block, at any depth; a text
block holds elements only; a raw block holds characters. Quarto's is the same with more
containers (from pandoc's manual and Quarto's documentation, not run: neither is on the dev Mac).

The hard part of Markdown isn't what may hold what. It is the arithmetic of standing inside, and
the probes show only its plain cases. The rest is where the bugs are: how many columns a line
must be indented to stay in an item, that a fifth space after a marker turns the text into code
(`-` and five spaces reads as code in an item), that an empty item ends at a blank line (`- `,
a blank line and indented text read as an empty item and a paragraph outside it) and can't
interrupt a paragraph (an empty sub-item right under a line of text makes that line a heading),
that a line starting with `<!--` is an HTML block that takes no lazy text. Those are CommonMark's
rules, written down exactly once, in its spec. The engine restates parts of them in 28 files.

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
name. The real table is option B's work, and the 181 rows that exist are where it starts. Its test
is generated: every kind of block, at its start, middle and end and when empty, at the top level
and in each container, for each key, with Track Changes on and off, must have a row, and each row
is played as the script rows are played today. A missing row is a red test. That is the property
Stephan asks a proof for (every case has exactly one answer) held by enumeration.

### How far today's code is from it

- **The editor's keys are close.** `blocks/structure.ts` already gives a `Block` with its kind, its
  containers and their depths, its text and its syntax, and one trait as data (`NO_TEXT`, the kinds
  that take no text). The keys then test kinds by name, 121 times. Moving them to traits is step 3
  of option C and changes how the code is written, not what it does.
- **The elements are close.** `hitsIn` is one list of what takes no marker, and
  `structure.ts` has one list of what is open at a position. A new atom is a line in each.
- **The format library is half way.** It has a `BlockRead` (a kind, its containers, its text) from
  a reader that is fast and held to micromark, and that gives no answer for twelve shapes. Beside
  it stand four other readers of blocks and seven vocabularies. Making the one total is step 1 of
  option C; moving the others onto it is step 2, the largest part.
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

**The case for,** as #1822 makes it. Cedar, the one project known to work this way, keeps a
readable model in Lean beside its production code, proves its key properties, and runs millions
of random inputs through both. Writing the proofs found 4 bugs, one of them a case that never
ended, which testing was unlikely to hit. Running the model against the code found 21 more, and
some of those were places where the specification could be read two ways, settled by changing
the specification. Three things in #1822 lower the cost for Redlines. Veil, a framework in Lean
for systems that move from state to state, checks a property on all small cases before anyone
proves it, and "edits and decisions" is such a system. lean-markdown is a CommonMark and GitHub
Markdown parser in Lean that passes both official test suites, so "reads as its newest view" can
be stated, and run, inside Lean. And agents now do much of the routine proof work, so Stephan
would review the model's rules and not the proofs.

What that buys that Redlines doesn't have: a second statement of the rules, written from
`docs/format.md` and not from the code. The random suites hold the code to micromark and to
itself; nothing holds it to the specification, and this study found two places in the design
where the prose says two things just by reading two sections side by side. Most of Cedar's yield
(21 of 25) came from the model being run against the code, not from the proofs.

**The proof a first week would attempt,** on a model of marks over a run of characters with
`accept` and `reject`, as #1822 bounds it:

1. For any document and any two orders of the same decisions on its pending marks, the texts
   that result are equal (the first property of hardening.md), checked first on every document
   of up to four marks, then proved.
2. The two prose proofs of hardening.md (marks apart, format §2.6; cells apart, §3.7) as
   theorems. One of them already had a shortcut that was "wrong on both counts".
3. The model run against the TypeScript `decide` on random documents and orders.

**The case against starting there.**

- **The decision rules are the stable part.** `decide.ts` changed in 64 commits against
  `track.ts`'s 262, and about 3 of the 84 bugs are gaps in a decision rule (#1463, #1475, #1847).
  `edit-model.md` built a reference model in October and found: "In the character model, accept
  and reject are order-independent by construction. Every failure came from how the file encodes
  the model, never from the model itself." I expect the first theorem to hold, which is a
  prediction: no model was written for this study. That model lives outside the repository and
  isn't run against today's code.
- **The writers are where the bugs are,** and they are about 25,000 lines whose correctness means
  "the file reads, to a CommonMark parser, as its newest view does". With lean-markdown a model
  could be run against a real parser. Proving it "for every file" over CommonMark's rules for
  lazy lines and interruption is research, not a spike. Cedar could do it because its language
  was designed to be proved about. Markdown wasn't.
- **Running a model against the code** is the half of Cedar's method that found most. Redlines
  does its equivalent for the writers with a stronger judge: the real micromark, on random
  documents, in every order. For the decision rules it has nothing of the kind in the
  repository.

What Lean's discipline gives for free is totality: a function that must answer every case won't
compile with one missing. That is worth having, and option B's generated table gives it for the
part of the engine where cases are actually missing, in the project's own language and test runner.

**What it would take:** the Lean toolchain, lean-markdown, Plausible or Veil, a small command
around `accept` and `reject` that speaks JSON, and a nightly job on Linux. None was installed for
this study. The size of a model of the decision rules, by Cedar's proportions (1,700 lines of
model and 5,700 of proof for 15,700 lines of code), would be some 150 lines of model and 500 of
proof for `decide.ts`'s 1,348; that is a proportion, not a measurement.

**Recommendation:** not before B and the spike of C's step 1, which reach more of the bugs
(at most 20 of the 84, against about 3 of the 84). After them, the spike is worth its week as #1822 bounds it
(the decision rules only; stop if it finds nothing the suites don't), and the thing to watch is
item 3 and the ambiguities in `docs/format.md` it turns up, more than the proofs.

### What TLA+ would prove

TLA+ and its model checker (TLC, which runs on Java; neither is installed here) explore every
order in which the steps of a small system can interleave. The engine has no interleavings: one
edit, one write. What Stephan calls order dependence is the question whether deciding the same
changes in another order gives the same text, and the random suites test that by trying every
order.

The one place with real interleavings is a live session: several people, an authority, edits in
flight (`packages/collab`, 2,617 lines; the fifth property). There TLA+ is the right tool. A
model of the protocol with two people and three edits is, by my estimate and nothing firmer, a
few days' work. `collab-sim` already runs seeded sessions over the real writers with an oracle,
so the model would check the protocol's design, not the code. **Recommendation:** when the
session protocol is designed for a network (the multiuser work), write its TLA+ model before the
code. Not for this question.

### Against the random suites

| | Finds a case nobody thought of | Says every case has an answer | Cost (an estimate) | Reaches |
| --- | --- | --- | --- | --- |
| Random suites, as today | only shapes the generator draws | no | in place | writers, orders |
| A table with generated tests (option B) | yes, by listing | yes, for what is listed | 2 to 4 lane-days | 10 of the 36: keys, clicks, pastes, containment |
| Reading every write back with a total reader (option C, step 1) | yes: it needs no one to think of the case | n/a | 1 to 2 lane-days for the spike | at most 10 of the 36: reading |
| Lean model of the decisions, run against the code | perhaps: where the specification says two things | yes, for the model | a week by #1822's bound, plus a toolchain and a nightly job | about 3 of 84, and the specification |
| Lean proof of the writers | yes | yes | research | not now |
| TLA+ of the session protocol | yes, interleavings | n/a | a few days (unsourced) | multiuser, later |

## 4. Plugins

### What a plugin is today

14 plugins, 40,184 lines. The API (`packages/plugin-api`, 555 lines) gives a plugin a manifest
(commands, settings, views), the host's capabilities (files, clipboard, print, agents), and the
editor, to which it adds CodeMirror extensions. It has no way to add syntax: nothing in it reaches
the format library.

Emoji shows what that means. `plugins/emoji` (2,319 lines) has the names and the list after a
colon. That a shortcode is one character for a change, and drawn as its emoji, is in the core: 51
lines in 11 files of the format library and 68 lines in 10 files of the editor.

### What could leave the core

| Syntax | Lines that know it in the format library | In the editor | Class |
| --- | --- | --- | --- |
| Emoji shortcodes | 51 in 11 files | 68 in 10 files | atom |
| Formulas | 24 in 6 | 160 in 35 | atom, and a raw block |
| Citations and cross-references | 14 in 4 | 179 in 16 | atom |
| Callouts and divs | 182 in 21 | 476 in 39 | container |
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
about 120 to 190 lines each out of 20 to 40 files, which is tidiness, not a new capability.
Callouts and tables wait for the block model. Tables stay in the format library whatever happens
(#315 says so too).

**What the plugin API would need,** once the model exists:

- `defineElement({ name, dialects, find, atom | pair, draw })`
- `defineBlock({ name, dialects, opens, closes, holds, lines, prefix, followOn, draw })`
- the boundary table read by trait, so a new block gets its keys from its entry
- a rule that entries the format library needs are built in, and only their editor half can be
  turned off

**Recommendation:** don't build a syntax plugin API as its own project. It falls out of option C's
step 3, the traits. Use emoji as its first test.

### The embed's size (#315)

#315 measured the website embed at 423 KB of JavaScript gzipped. Its budget is now 696 KB
(`apps/website-embed/size-budget.json`, set at the end of Epic #1563), 65% more. #315's three cheap
candidates don't depend on the model and are still open: the HTML, JavaScript and CSS grammars
that the Markdown language loads (11% then), the YAML parser that only the ledger reader uses
(7%), and loading the table layer, the agents and the review bar when they are first needed. This
study didn't measure sizes again. They are a lane of their own, and I'd run it soon: the model
won't shrink the bundle, and option C adds to a reader before it removes three.

## 5. The options in detail

### A. Leave it

The engine works, the suites are deep, and hardening.md is honest about what isn't held. The cost
of leaving it is the rate: 36 reading and boundary bugs in three Epics, 28 of them in containers.
25 are fixed, by 24 pull requests, each with a function and a test for its shape; at 3 to 7 pull
requests a lane-day that is 2 to 4 lane-days an Epic. Nine reached the tester. Build 24's Test
Drive brought the double bullet back (#1876) after build 23's fix of it (#1566).

### B. The tables, as data, tested

1. **Containment:** the table of section 2 as a data file, and a generated test that puts every
   kind in every container in the five placements, reads it with micromark, draws it, and holds
   the editor to the table. It would have listed #1551, #1904 and #1902 on its first run.
2. **Boundaries:** the matrix moved from prose to data (kind, place, container, key, Track Changes
   → the file and the caret), generated into script rows; a test that every combination has a row
   or a stated reason for none. Clicks, arrows and paste get rows for the first time, and the
   click rows cover the atoms (a formula, a chip) as well as the blocks.
3. **The vocabularies:** one list of block kinds and one of element kinds, exported from the format
   library, with the seven existing lists typed as subsets of it. No behavior changes.
4. **The design's sections on blocks and keys** rewritten around the tables, so that §5.8 and §5.14
   can't say two things.

9 to 13 pull requests, 2 to 4 lane-days. It adds data files and generated tests, changes two
documents and, in item 3, the types of seven lists. It moves no existing test and changes no
engine code. Expect it to file 10 to 30 issues, because it finds what it lists; fixing those is
the same work option A does, found sooner and all at once.

What it leaves: every bug that isn't a row. Five of the 14 boundary bugs needed a dimension the
table doesn't have (another person's mark at the caret, a third level of nesting, a decision not
yet made). Each dimension multiplies the rows, so the table should grow by the bugs it misses,
not by guessing.

### C. Onto the model, in steps

1. **Read every fine write back** (the spike). Three parts:
   - `readBlocks` answers for an emptied item and for code indented in an item, the two shapes
     of 8 of the 10 bugs, held to micromark by its random suite. Then for the rest of its
     twelve.
   - After each fine write in a list item or a quote, the blocks of the file as written are
     compared with the blocks of its newest view, and no mark may stand in a raw block. Where
     another person's pending mark is near, each state the decisions can leave is compared, as
     `ordersReadOtherwiseNear` bounds it today. A difference widens the edit.
   - The per-issue guards of `readsOtherAtBoundary` are taken out one at a time, and the tests
     their issues added are run.

   Three numbers, fixed before it starts: how many of the guards go with their issues' tests
   still green; what a key then costs in a 40-item list, against the cost gate; and how many
   writes of a random run are widened that were sound before, since a wider mark is more for a
   reviewer to read. Stop if no guard can go or the cost gate fails. This yardstick doesn't
   depend on finding a new bug, and it is aimed at the shapes of the bugs, not at a file with
   few (`indented-code.ts`, which an earlier draft of this study named, says its own gaps are
   met "about once in thirty thousand texts").
2. **One reader of blocks.** Widening's units, the indented-code reader, the reading functions of
   `blocks.ts` and the yes-or-no predictions move onto it, each move run against the old code on
   the same random documents (`differential.node.test.ts` is the kept form of that run). Up to
   45 source files import what moves, and 13 test files. The reader has to learn GitHub's tables
   and Quarto's fences on the way: 3 of this step's 4 bugs are in `.qmd` files. It works on the
   few lines around an edit, as `formatReading` does today.
3. **Traits.** Block and element kinds get their traits as data (the registry of section 4); the
   keys, the writers' choice of unit and the refusals read traits. The boundary table of B is the
   specification. In `blocks/`, 17 files test a block's kind by name 121 times.
4. **Draw by kind.** The preview (38 files) draws a block by its kind inside any container.

Step 1 is 1 to 2 lane-days, step 2 another 4 to 6 with one lane at a time in `track.ts`, steps 3
and 4 another 3 to 6. All are estimates.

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
step. It also wouldn't touch the reading bugs: a tree's changes still have to be written as
marks in Markdown text that reads back as the tree, which is the job the 22 bugs are in. The
form of a tree that does fit is C's reader: read from the text, pointing into it, never written
back. The 136,099 lines of tests are also the only record of 431 issues' worth of decided cases,
and all 420 test files are written against today's text-level interfaces.

## 6. What was folded in

- **#1822 (Lean 4):** answered in section 3, with the case for it, the proof its first week would
  try and why it comes after B and the spike. Its own bounds hold.
- **#315 (plugins and the embed's size):** the plugin question is answered in section 4; the size
  candidates are still open and independent, and worth a lane.
- **#20:** one item is left, the editor's copy of `CONTAINER_PREFIX`
  (`packages/editor/src/tracked/decorations.ts`). It is a two-line change for any editor lane, and
  option B's item 3 would take it with the rest.

## Method and limits

- **Sizes** are lines of `.ts` files, tests and test helpers apart, without generated or vendored
  code. **Commits** to a file are counted without merges (`track.ts` 262, or 350 with them).
  **Tests** are `it(` and `test(` calls in the source, so a test that a loop generates counts
  once; the number that run is higher.
- **Pattern counts** are lines of source (no tests) that hold a regular expression literal in
  which one of these spellings appears. A list marker: `[-*+]` in any order of the three,
  `\d{1,9}[.)]` or `\d+[.)]`. A fence: `` `{3 ``, `~{3`, ```` ```+ ```` or `~~~`. A heading:
  `#{1,6}`. A quote: `[ \t]*>`, `\s*>` or `(?:>[ `. They undercount, since a pattern spelled
  another way isn't seen. The lines that know a syntax (section 4) are lines that match
  `emoji|shortcode`; `formula|katex|math` as a word, in lower case; `citation|cross-?ref|cite`;
  `callout|div|:::`. The yes-or-no functions "that predict how a write will read" are the
  functions of `track.ts` and `widen.ts` that return a boolean and whose comment has "micromark",
  "reads", "read as" or "Markdown" in it: 18 of 66 and 13 of 26. That is a rough net.
- **Importers** of a reader are files with an `import` from its file (in the format library) or
  an import of one of its exported names from `@redlines/format` (elsewhere).
- **The refusal table** was counted by its entries: 298, of which widen 167, disable 56, info 40,
  keep 25, alert 10.
- **The bugs** are the 84 issues labelled `bug` in three milestones whose title or labels put them
  in the format, the editor or tables, as the milestones stood on 20 December before this study
  filed its own; lanes have filed more since. They were sorted by one reader from titles and first
  paragraphs. **The retro-count** read each of the 36 issues' whole text and the files its fixing
  pull request changed; it is one reader's judgment too, and "would have caught" is a claim about
  code that doesn't exist. Whether a tester met a bug is from the issue's own words.
- **The timings** were run for this study in a throwaway test, on the dev Mac while twenty lanes
  were working on it (a load of 45 on 16 cores), each the best of several runs. The write and the
  check were timed on 120 seeded keystrokes in documents of 16 KB and 150 KB made of one shape of
  block; the two readers on one block of each shape. Trust the ratios, not the milliseconds.
- **Containment** in Markdown was run: micromark 4.0.2 with GFM, 12 kinds of block in 3
  containers and 5 placements, and 13 edge shapes from the bugs' reports given to `readBlocks`
  too. On the 120 plain probes `readBlocks` answered all but one; its answers there were not
  compared block by block with micromark's (its own suite does that on random texts). In Quarto,
  containment is from pandoc's manual and Quarto's documentation. **Pandoc, Quarto, Lean and TLA+
  were not run:** none is on the dev Mac. To run them: `pandoc --list-extensions=gfm` and
  `-f markdown -t native` on the same probes; for Lean, the list in section 3.
- **What the editor draws** is from two throwaway journeys on `epic/1899`, in the light look only,
  with each block second in its container after a blank line.
- **Costs** are estimates in lane-days, from the pace of the last two Epics. Nothing in options B
  to D was built, so none of them is measured.
- The study filed what it found: #1900, #1901 and #1902 (table cells, with #1867) and #1904 (blocks
  in a quote).
