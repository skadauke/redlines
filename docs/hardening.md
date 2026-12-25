# How the format is kept sound

For contributors. It says what a Redlines file is built to hold, what holds each property, what is
known not to hold, and how to add a rule without loosening one. [soundness.md](soundness.md) walks
one edit through the checks, and the page for readers and adopters is on the website, at `/sound/`.

A Redlines file is a Markdown file first. Its changes and comments are HTML comments in the text; a
ledger, one more HTML comment at the end, lists the people, each mark's author and time, the
comment threads and the settings; and a file that keeps its full history has a comment for each
save between the two ([format.md](format.md) §1.3). Anything that edits it, a keystroke, an agent, a
merge, has to leave a file that every Markdown reader still reads as the document it shows. That is
easy to promise and easy to break by a character: a marker in front of a line turns it into an HTML
block, a blank line turns a tight list loose, and a pending change that is decided in another order
reads another way.

## The five properties

What the format and the editor are built to hold, in one sentence each. They are what the tests try
to break, not a promise that nothing breaks: where a gap has been found it is listed under *What
isn't held*, and a gap is a bug.

1. **Every edit Redlines writes is meant to read the same in every order its pending changes can be
   decided in.** Each pending change can be accepted or rejected, some only once a neighbour is
   decided (a decision that would hide another change is refused, and says which to decide first:
   §2.1, §3.4; one decision takes a second mark with it, below); the words the file reads as must not depend on the order, and are judged by micromark
   4.0.2 with GFM tables and strikethrough, the oracle of the suites ([format.md](format.md) §12), and
   not by eye.
   In a `.qmd` or `.Rmd` file, and only there, the judge reads a closed div's `:::` fence lines as
   lines of their own, as pandoc does, where micromark alone would read them as lines of the
   paragraph around them (format §12, #2268): what a pandoc file is held to is its reading by
   pandoc there, and not by a CommonMark reader, for which the fence is text.
2. **Redlines is meant to widen rather than refuse, and ask before an untracked edit.** An edit that
   no fine form can write soundly is written as a replacement of the smallest unit that holds it,
   with other people's pending changes in its old text (except on a link reference definition's
   lines, where theirs stays theirs and a narrower unit is tried, then the person asked: #1997),
   or, where no unit can be written, made
   without tracking after the person is asked ([format.md](format.md) §3.12, §3.13). One
   exception: a list command that touches an item with no text never takes a pending change or a
   comment into its list's replacement, anyone's; it is asked about instead (§2.6, #2179). A refusal is
   kept only where every write would leave the file wrong (an unreadable ledger, forged markup, an
   agent's quote that is not there), in words that name the cause. Where another person's mark ends
   at the unit's edge (the guard of #808 and #107, below), no replacement is written: the editor asks
   whether to make the edit without tracking, as for any edit that no unit holds, and an agent is
   refused (#1601). So too where a replacement would take another person's change or comment into
   its old text, as Backspace taking a heading item out of its list under a fence would (#2202):
   the question is to make the edit without tracking, which keeps their marks, never to accept
   theirs so that the replacement can be written. A key that
   does nothing and says nothing is a bug. `refusals.node.test.ts` holds it: every place in the sources that refuses an
   edit has a tier in `refusals.ts`, and a new one is a red test.
   Typing a reference or a citation next to another person's insertion in a `.qmd`, with Track Changes
   off, is one such case (#1204): the marker would cut the key in two, so the format can't write it as
   it is and refuses with words that name the ways round; the editor, which can ask, turns that into the
   question of accepting their change first, and types after the answer (an alert, before any refusal).
   With Track Changes on it is written, the change taking the rest of the key in. The words are what
   an agent or the command line, which can't ask, is told.
3. **No line of a paragraph, heading, list item, quote, footnote or table row begins with a
   marker.** In CommonMark a line that starts with `<!--` starts an HTML block, which changes how
   the rest of the line reads, so a marker stays at the end of the previous line
   ([format.md](format.md) §3.2). Some markers stand alone on a line by design, each an HTML block
   that ends on that line: the opener of a mark that starts at a block's first character, on the
   line before the block, with the closers of the marks that end there in front of it (§3.3), and a
   closer after a closing fence (§3.2). And inside an HTML block's own content a marker may start a
   line (§3.5).
4. **A keystroke is meant to stay within twice what it cost before the block keys were written.**
   Typing, Return and Backspace, in a long document with many pending changes, may take at most
   twice what the same key took in the build that the numbers were recorded from (main at
   `4ca53fc`, where the keys were CodeMirror's own, inside Redlines' tracked layer), plus a
   millisecond for noise, on test documents of 16 KB and 150 KB with 200 changes, scaled to the
   machine by a calibration (`cost.test.ts`, below).
5. **Every state a session confirms is meant to be a file that reads as its newest view, with what
   each person wrote in it once, in their name, and the same in every copy.** Several people edit one
   file at once, through an authority or, in a simulation, with none. The check is the session
   oracle of `packages/collab-sim`, run over the editor's own writers (`real.ts`): at every confirmed
   state the markup and the ledger are valid and the body reads as the newest view does; no word is
   lost, swallowed, duplicated or misattributed; no edit is left untracked and nothing decided or
   deleted comes back; a decision moves only its own mark; every comment and reply is in the ledger
   once; every copy has the authority's text at every version. Nothing in it is a promise: the
   numbers are in [research/collaboration.md](research/collaboration.md#the-sessions-over-the-editors-own-writers),
   and the gaps under *What isn't held*.

## What holds them

### The written rules, and the proofs that exist

`docs/format.md` holds every rule that places a marker, and the spec decides where code and spec
disagree. *Proved* is said only where it has a written argument, and there are two places. They are
arguments in prose, checked by review and by the suites below, not by a machine, and the spec
records one earlier shortcut in them that was "wrong on both counts" (§2.6):

- **§2.6, marks apart.** A format change is tried, before it is written, on the block it is in:
  every order of accepting and rejecting every mark there, the new marks and the others but those
  *apart* from it. A mark is apart when no decision can make it anything but words of its own
  paragraph: an insertion, deletion, substitution or highlight of text with no line break,
  backtick, `<`, `>`, backslash or `|`, on lines that start with a letter or a digit that no
  marker holds, and so on (the section has the whole condition). Marks apart stay pending and are
  neither tried nor counted; more than five marks to try (fewer in a long block) is refused, in
  words that go by the marks tried. The section has one argument for inline changes and a second for
  block changes in a list under review, and *what the proof doesn't give*: five shapes (three of
  numbered items, the open empty item, and a line the editor reads as an item that Markdown reads as
  more of the paragraph above, #139) keep their marks tried, and the change is refused for their
  count past five.
- **§3.7, cells apart.** A format change inside one table cell is checked against that cell's marks
  only.

**The every-order reading by groups (#2589).** `ordersReadNear` (`widen.ts`) reads, for a write,
every order of deciding the marks near it, and stops at four marks and a hundred states. Marks that
can't change each other's reading are now decided group by group (`orders-groups.ts`), the sum of
their states and not the product, each group held to the bounds alone. The groups are the blocks
between blank lines and, in a table, its cells. A mark that runs over two blocks or two cells
joins them, and so do a split (the blocks it parts), a move's two halves and a group of the ledger.
That the groups are apart is not assumed; the proof obligation is met in every state that is read:
- every block of the stretch reads alone as it reads after and before each kind of block (a
  paragraph, an item of each list, a quote, indented code, a table), a blank line between
  (`stands`): no fence, comment or HTML block left open, no list a later block goes on, no line
  that goes on an earlier one;
- no block holds a reference definition, which blocks elsewhere read;
- the stretch reads as its blocks;
- a state of a group changes no text outside its blocks;
- a state of some cells keeps the table's shape: its rows, its delimiter row and the pipes of
  each row, as it is and as its newest view (GFM parts a row into cells at its pipes before it
  reads any cell).

Where all of these hold, the stretch reads as its blocks in every combination of the groups'
states, so reading each group's states with the others as they stand reads every state there is.
Where one fails, the reading gives up the groups, and every mark is decided together with the old
bounds. `orders-groups.test.ts` holds it:
- marks that interact are one group: two marks in a cell, a split and the text it parts, a move's
  two halves;
- a mark across a cell edge, an inserted `- ` above an indented block, a deleted fence closer and
  a deleted reference definition read as every mark together does;
- blocks that don't stand apart (an open fence, a list, an indented line, a definition, an open
  comment, indented code) are refused;
- drawn files with up to eight marks of Bo's own tracked edits, over paragraphs, lists, quotes,
  fences, tables, definitions, indented code and setext headings: the groups never say `alike`
  where every mark decided together, with the bounds lifted, says `otherwise`.

The other rules are rules, and where they are built they are held by tests; the word for that here
is *tested*: §3.2 (line starts), §3.4 (block breaks, splits and joins), §3.5's rule 9 (content that
can't hold a marker, such as code, is changed whole, as a substitution with the old block as its
payload), §3.1's rule 9 for pandoc's `~x~` and `^x^` (atoms in `.qmd` and `.Rmd` files, #370), and
§3.7's agreement with micromark on what a table is.

**A decision that takes a second mark with it.** Accepting the deletion of a pending split's whole
break, recorded right after the split's marker (a join), cancels the split (§3.4, #1811). The split
had nothing left to decide: with its break deleted, accepting or rejecting it reads the same, so the
property is not loosened. Left pending, a split with no break read the next line break written after
its marker as its own, which a later edit could put there. `their-break-typed.test.ts` holds it: the
join accepted, rejected, and the split rejected with it, in a paragraph, a hard break, a quote and a
list item, and a deletion that is not the whole break, which cancels nothing.

**A paragraph under the last block, with its opener right under it.** A paragraph typed below a
table, an image alone, a tag alone that is no block tag or a rule, as the last block of the file,
has its opener alone on the line right under the block and its closer alone on the line after the
text (format §3.4, #1847). The rule that makes it hold is in the parse, not the writer: such an
opener's carrier is its own line break, so the blank line after it is the insertion's, and accepting
and rejecting both take what the edit wrote and nothing more. The parse passes over lines of markers
alone, and the blank line above a deleted row's or column's, as the views do, so that deciding them
leaves the carrier as it was. The writer (`paragraphUnderBlock` in `track.ts`) and the editor
(`opensAtEnd` in `typing.ts`) ask the same question (`opensUnderBlock` in `parse.ts`), so the editor
sends the writer only a paragraph it writes this way. `under-block.test.ts` holds the writer, the
carrier and the deleted row, with LF and CRLF; `picture-down.test.ts` holds each block typed in the
editor, the file and every order of decisions, and the rows of `<div>` and `<details>`, whose split
is sound.

### The random suites: `packages/format/src`

`random-docs.ts` has the seeded generators: `randomDocument` (blocks with other people's insertions,
deletions, substitutions, comments and highlights, a ledger, front matter), `listDocument` and
`adjacentListsDocument` (plain words in the shapes lists take, with no marks), and `seeded` and
`fuzzCount`. `randomDocument` takes `dialect: 'pandoc'` for Quarto documents (divs and callouts, includes, code chunks, citations, cross-references, shortcodes, `~x~` and `^x^`); `pandoc-random.test.ts` edits, comments, highlights and decides over them and holds every construct pandoc reads by its own grammar whole (#220). The `*-random.test.ts` suites, and others, draw documents or tables from them or from
generators of their own, and each says in its header what it holds: usually that every order of
decisions reads alike, that all accepted is the newest view and all rejected the original; the table
suites and `first-prefix-random` also judge what is written by micromark's reading, and
`join-random`, which holds the join of an agent's edit to what the word form writes, does not. A
failure repeats from its seed. To try more:

```sh
REDLINES_FUZZ=300 pnpm exec vitest run packages/format/src/<suite>.test.ts   # more documents
REDLINES_SEED=<n> pnpm exec vitest run packages/format/src/table-cols-random.test.ts   # from one seed
```

`definitions.test.ts` draws edits on the lines of link reference definitions (a title, an address
in angle brackets or on a line of its own, in a quote and a list item, LF and CRLF, another person's
insertion above) and holds that no marker stands on a definition's line (`markedDefinitionLines`),
that micromark reads the file as its newest view and every order of decisions alike (#1997).

`code-substitution-random.test.ts` draws keys in code in every container after other people's
changes. Its second case draws fenced code that no fence closes as the last block of a list item,
a nested item, an ordered one, a quote's item and an item's later block, which a key widens to a
replacement that closes it (format §3.5, #2284): every order of decisions reads alike, and
rejecting everything gives the file before the key.

A shared Mac can't hold a deep draw. `gh workflow run deep.yml --ref <branch>` (`-f fuzz=300`, and
`-f suites='<files>'` for some) runs every suite that reads `REDLINES_FUZZ` (or calls `fuzzCount`) at
that count, one job per suite, on GitHub's runners (#586); nothing else runs it. In the `collab-sim`
suites `REDLINES_FUZZ` is the number of sessions in all, spread over the cells (#1130).

`REDLINES_SEED` starts the seeded suites (`table-*-random`, `format-apart`, `wrapped-line`, `track`
and others that read it) at one seed.

The tables have a **pair model** besides: every pair of operations on rows and columns by two
people is decided in every order (`table-pairs.test.ts`, [format.md](format.md) §3.7). A tracked
alignment change, one mark at the end of the header row, is among the operations (#281), and
`table-cols-random`, `table-format-random` and `table-rows-random` draw it with other people's
marks, rows and columns around it: every order of deciding it reads alike, and the pair model,
`table-cols-random` and `table-rows-random` fail on a decision of it that is refused.

A move of blocks that hold marks writes the copy carrying them (format §3.14, #1569): the move of
the blocks as the original view reads them, then the marks put live in the copy, which is the shape
`moved-blocks.ts` decides as a moved row. What holds it is that the writer keeps the write only
where it is decided so (`carriesAsAMove` in `block-move.ts`: the copy is read as carried, rejecting
the move gives the body back byte for byte, accepting it the file's own text moved, the original
view the file's), and otherwise writes the move as before. `block-move-carry.test.ts` holds every
order alike, exactly, for another person's insertion, deletion, replacement, comment and highlight
in a moved paragraph, table, list item and heading, up and down, with either half rejecting the
whole move and his decision kept by rejecting it, and his deletion of a block's last words, whose
marker stands after its last text. A widened move that reaches a carried copy asks instead, since
its old text would hold the copy in no form. A second move among the mover's own pending move is
one move from the old place (`moveAgain`: the first taken back, the order reached from there by one
move or none, kept only where every other mark stays a mark). Every fine write of a move is kept only
where its card decides it as one change (`decidesAsAMove`), and none that touches a carried copy
(`touchesCarried`): the review of #1617 found a second move written into the first one's insertion,
whose rejection glued a heading to the paragraph, and its differential probes (1,073 single moves,
344 sequences, 414 random documents, against epic/1563) hold that no move sound there is written
wrong here; `block-move-carry.test.ts` holds the sequences it found, decided by cards in every order.

Where the copy can't carry them, a block that holds a pending change (a table another person's) is
moved by moving the blocks it passes the other way, and is never itself deleted and written again
(format §3.14, #1373): the fine write of the block's own move left their change in the deleted text
and its newest text in the copy, so that accepting the move decided it. `block-move-table-held.test.ts` moves such a table, with their
insertion, deletion or substitution in a cell, up and down past one and two blocks, and holds every
order of the two changes alike, their row as they left it once the move is accepted, and the body
back byte for byte on rejecting the move from its card (`rejectMarks` of its group), the cases #1463
listed (blocks passed with pending changes, a rule or an HTML block passed, the table first or last,
moved up to a heading) and the one that still asks (a fence passed); the
writer keeps a move only where its card decides it as one change (`decidesAsAMove`), which is what
found two moves in a row tangling (the review of #1459). `block-move-random.test.ts` draws such
tables among paragraphs, headings, lists, HTML blocks, other people's changes and the mover's own,
moves the table to any gap and then again, and holds each card to give its file back byte for byte.
It found the fine write putting the move's markers after a picture's tag at the end of the file,
which made it a paragraph in every move, marks or not: a fine write that marks a tag's line is not
used (`marksBlockLine`, which holds a thematic break's line to the same).

A move of blocks whose copy another person then edits is decided as a moved row is (format §3.14,
#1463): rejecting the move takes the copy back with their marks in it, and accepting a change in the
copy writes the kept copy again. What holds it is that the kept copy is the copy as the original view
reads it: `moved-blocks.ts` decides a move so only where that is so, and where the copy can't go back
without changing the original view (`commitEdit`'s check of the view a decision keeps), the move is
decided as an insertion and a deletion. Either half decides the whole move wherever a change in the
copy can write the kept copy again, so that no half is decided before it apart from the other. A
replacement that takes in a half of a move takes in the whole move, its splits and the text after
their breaks (`movesOf` in `widen.ts`, #1517): a split decided in an old text that ends at its marker
kept the break that the same decision in the file took away, so that one order read otherwise than
another. Only where no unit holds the whole move is the unit that holds the edit written, and the
move's link dropped (`unlinkTakenMoves`). `block-move-carried.test.ts` holds every order alike, exactly, for another person's
insertion, deletion, substitution and comment in a moved table and paragraph, the mover's own,
marks on and in their insertion, a list item, the file's last block and CRLF files, and
`block-move-carried-random.test.ts` draws moves of paragraphs, headings, tables, lists and quotes
with an edit in the copy by another person or by the mover, whose edits there are changes of their
own (`track.ts`), and now and then a third person's comment, deletion or insertion nested in it: no
warnings, the original view unchanged by the edits and by rejecting the move, their marks kept by
it, and every order alike where the marks are few. Text typed at the copy's first or last character
stands beside the move's insertion and is read as the copy's (`edgeInsertions` in `moved-blocks.ts`,
#1517); what holds it is that the copy is read piece by piece, so that an insertion split around
another at the edge is in the copy before either is decided and after, and accepting one makes its
markers the move's insertion's (`acceptEdge`). The random suite found the order that read otherwise
when the copy was read by whole insertions (seed 17: rejecting Bo's split insertion first left Cy's
alone at the edge). A comment or a highlight across the copy's edge is no part of the copy
(`carriedMoves` leaves it out of `live`, and the decision leaves its marker where it stands, as for
any annotation on text a decision takes away), so the move still carries the rest. Where such a note
is all that touches the copy, `carriedMoves` with `reaching` still finds the move, so that either
half decides the whole: the review's differential found a comment from a moved table's last cell
out past it, which ends after the move's split, left around the split alone (and stuck) when the
halves were decided apart. A deletion across the copy's start is widened over the whole move
(`joinsIntoCopy` in `track.ts`, read by `readsOtherAtBoundary`, which both the library and the keys
ask), and so is the break that starts a list item's copy, after the opener and split at the end of
the item above. After the deleting person typed in the copy, their insertion splits the move's in two
in the file; `widenedAtOnce` judges a held mark's pieces as the replacement's old text holds them,
where that insertion has folded and the move's is whole again (#1818: before, the split kept the
replacement from being written, and the deletion written at its grain read otherwise in some
orders). `block-move-copy-edges.test.ts` holds them. The differential over seven shapes (a paragraph, a
heading, a list item, a list, a quote, a table and a paragraph of two lines; moved down and up; LF
and CRLF; comments and highlights, with a reply and a resolve, across the copy's start and end; and
deletions across its start, the break before it and its end; with nothing, another person's typing
or their deletion in the copy beforehand) found no write sound before and wrong after, and 72 that
read two ways or got stuck before and read alike now; lane W19's differential of deletions around
the copy (six kinds, seven shapes) found the 12 of #1818 sound now and none worse. A deletion from
a list item's copy past its end, with another person's change in the copy, replaces the whole move
(#1831: it was unsound, and `block-move-item-end.test.ts` holds it). What another person writes
in the copy that the move can't carry back yet (an edit that would be written inside the copy,
which is widened over the whole move instead) is listed in #1517.

An inline format change in the copy is a mark there too (#1517): the move's
marks are not in its way (`copyHolding` in `formatting.ts`), and its walk of decisions leaves the
move pending (`carriersOf`), which, decided in a slice of the file, would see one half without the
other. What holds it is `block-move-copy-format.test.ts`, every order alike, exactly, and the card's
rejection giving the file the same change makes before the move, byte for byte; its differential
(896 format changes in moved paragraphs, headings, items, quotes and tables' cells, by the mover
and others, with their insertions beside it, LF and CRLF) found no write sound before and unsound
after. What another person writes in the copy that the move can't carry back yet (an edit that would
be written inside the copy, which is widened over the whole move instead, and a mark across its
edge) is listed in #1517.

In a moved table, the move's closer and split end the last row's line; they are
the table's end (`tableTail` in `table-rows.ts`; closers of insertions and splits only, a comment's
or a highlight's closer being the row's), so that a row inserted below the last one goes in
front of them, in the copy, and moving rows leaves them at the end. Where a split in front of the
table would strand that row (a table pasted after a paragraph, #1775), it goes after them, as before. Moving the last row used to take
them along, and write the row's old text from the original view, which has no copy (another line of
the file came out). A row or a column moved there would be kept below the table, outside the copy,
and is widened (`keepsBelowTail` in `table-ops.ts`); `block-move-table-ops.test.ts` holds both,
every order alike, exactly.

A **grid table** of pandoc, in a `.qmd` or `.Rmd` file, is read by position, which no marker in a
cell and no longer line survives ([format.md](format.md) §9.7, #1901). `grid-table.test.ts` holds
that an edit in or beside one leaves it a grid table: its cases (typing into the padding and past
it, Return, a paste of lines, a deletion across a rule, spans, colons, wide characters, a later key
by the same person and by another, several edits at once, an agent's change of words, the empty
lines beside the table, a tracked edit accepted and the edit made untracked, byte for byte, edit
after edit, and a comment or a highlight on the table, its views and its removal), and a random suite that puts
one or two of the cases' tables (plain, with spans, with colons and wide characters) in a document,
with `\n` or `\r\n`, and makes up to five edits in, across and beside them, tracked and
untracked, by two people in turn, never through the middle of a marker. After every edit the table must be
one in the file, in the newest view and in the original view, the original view must be as it was
for a tracked edit, and every order of decisions must read alike where there are four marks or
fewer. The judge is not micromark, to which a grid table is a paragraph: it is the reader of
`grid-read.ts`, which follows the rules and bars around every cell. pandoc itself reads such
files in the Quarto check (`apps/desktop/scripts/quarto-check.ts`, the probe "a grid table"), in CI,
where Quarto is installed.

### The session harness: `packages/collab-sim`

Seeded live sessions over the real format library, with an oracle that runs on every confirmed
state (the fifth property). `real.ts` derives each person's intent with the editor's own writers:
typing, deleting and replacing go through a headless editor's tracking filter, and formats,
comments, replies and decisions through `writeFormat`, `writeReview` and `guardDecision`.
`real.test.ts` holds, in CI, that on the text an intent was made on the editor writes what the
format library writes (byte for byte, but for ids when it widens an edit), and that sessions with an
authority and with none settle and converge. A deep run is off CI:

```sh
REDLINES_REAL=60 REDLINES_REAL_OUT=real.json pnpm exec vitest run packages/collab-sim/src/real.test.ts
```

### Differential runs against main

`packages/format/src/differential.node.test.ts` is the run kept in the repository for a change that
adds a writer and calls it nowhere: a digest of what the existing writers, decisions and views write
over a fixed corpus of random documents, which a branch must give as main does. R1's engine did
(150 documents, one digest).

A change to how an edit is written is run by its reviewer against main on the same random documents,
and every decision where the two disagree is looked at. Those scripts are the reviewer's own, kept in
the reviewer's scratch folder and not in the repository (#276 says so of the probes it reports), and
CI runs the suites at their default counts only: the numbers are in the pull request, and are not
re-run. For the change that made a bold change, a row move and a typed edit read alike in every order
(#297), the review's differential covered 10,451 random documents with pending row moves, 571,930
single decisions: the branch refused 42 decisions that main wrote, and in every one of them main's
result read otherwise in some order, or reached a dead end.

An agent's change of blocks written as one replacement (format §3.11, #2187, #2305) is held by
`agent-blocks.test.ts`:
- a random suite over edited and random documents: every change of blocks written whole reads as
  asked, rejected gives the file's bytes back, and reads alike in every order;
- rows for a pending split, the agent's own, beside the blocks, and in the item above them, in a
  quote, in an item and with CRLF;
- rows that hold a write in a piece of a long file to the file's own write, byte for byte, with the
  edit after or inside each HTML block that a blank line doesn't end;
- a random suite that holds the quick answer for words changed inside a line to the answer read
  from every block.
The review's differential compared the writer with the Epic's over 5,348 agent edits: nothing that
was sound became wrong or refused.

### A change on disk under unsaved edits: `packages/editor/src/tracked`

`outside-change.test.ts` holds what a window brings in when its file changes on disk under unsaved
edits (#1352): random documents with every kind of mark, plain edits of their words made elsewhere,
now and then an agent's suggestion, and an unsaved suggestion of the person's. What comes in reads
as the file does (its newest view), has no more problems than it, reads as its newest view by
micromark (the text after front matter, which micromark doesn't know), and rejecting what came in
gives back what was saved; placed under the person's edit (`rebaseAgentEdit`), it reads as its
newest view with no more problems than either side. Half the time the person's edit, a deletion or
a replacement, is of the words the file's writer changed too: where the window takes such a
placing (`placedWhole`, the window's own check), no marker stands inside another, every mark of
the file's is there, and rejecting them gives back the person's view (#1620: a deletion on both
sides was once written into the payload of the other's). The plain edits are written by the agent
path (`suggestReplace`), so what holds an agent's edit holds them.

### The block walks: `packages/editor/src/blocks`

`walk.test.ts` plays seeded walks of keys (Return, Backspace, Tab, typing, ⌘Z, an agent's edit, a
decision) from random places in the random documents, with Track Changes on and off. `script.ts` is
the harness: `runScript` plays a script on a real editor, through its keymaps, and
`invariantProblems` reads what no key may break from the result. A walk is held to the invariants
that its starting document holds: a hidden caret, an empty paragraph in the file, a stray blank
line, micromark's reading of the file against the newest view, structural warnings, more markers at
a line start than before, the order of decisions, Undo, the caret in an open empty paragraph, the
history, and the file's text (`getDoc()` is the document with the open line taken back, each line
and the ledger once: #439; a file with a CR is left out of that one, since its line endings come
back as the file has them). A refusal is allowed in a walk, and a break of one of those is not, except in one
form of Return that has a row of its own (no seed of the Stage 2 walks is skipped by name now:
`KNOWN_STAGE_1`, which held seeds 46 and 130 of #258, is empty). `walk-248.test.ts` also skips 'list-reads' for a step that takes a character out of a list marker
with the caret inside the marker and Track Changes off (`editedMarker`, seed 1140 of #292, `3.‸ ship`
and Backspace): that is the person editing the syntax, the next numbered item reads as text of the
line as Markdown reads it, and the tracked key is refused. A key that takes a marker away from the
caret at an item's text, or an outdent, is held to it. A script row (`scriptRows`, for the findings in `walk-seeds.test.ts` and the suites of keys) is
held further: to no refusal that it does not name, and to the rule that a skipped invariant that now
holds fails; and a script of a single Return must be taken back by Backspace. `REDLINES_FUZZ=200`
plays 200 walks of each kind; they run in Node's default heap since #286 was fixed (they had run out
of memory at that count), and take a few minutes. A walk that finds something becomes the smallest
script that shows it, in `walk-seeds.test.ts`, with the fix.

### The tables of boundaries: `packages/editor/src/blocks/boundaries`

What a key does at a block's edge is written as data, a row for each place, and the tests are made
from the rows (#1898, option B of the [engine study](research/engine-study.md)). A place is a kind
of block (a paragraph, a heading, a bullet, a numbered item, a task), the container it stands in (the
top level, a list item, a quote) and where the caret is (the start, the middle or the end of its
text, or an empty block); `places.ts` writes the document of each. A family is a key and the places
it covers, and its table is a list of rows: at this place, the keys give this file, with a letter
typed last to show where the caret went, and the refusal they meet, if one is meant.
`boundaries.test.ts` plays every row with Track Changes off, where the file is the row's, and on,
where the newest view is the row's file and the original view the file before, so a key that does
otherwise with Track Changes on is a red row. Both are held to every invariant of the script suite.
A family must have exactly one row for each of its places: a place with no rule is a red test, and
that is how the table says every case has one answer. Beside the kinds in their containers, each
family has a row for each odd place of `ODD_PLACES`: the document's start and end, a document of one
line, a callout's first line, a code block's first line, a table cell, an item after a picture, and
the text after a hidden closer, the author's own or another person's. A row that is a bug today
holds, under `known`, its issue and what the keys give now, byte for byte, with its refusal, and
the test holds that: so it goes red when the behavior changes either way, fixed or broken another
way. When a fix turns it red, take the `known` mark off the row in the same pull request, which
then fixes the issue; when something else does, the row says what changed.

The families so far are ⇧↩ (#1568) and ← to a block's start (#1579). To add a family, write its rows
file and add it to `FAMILIES`; to add a dimension (a kind, a container, a place), add it to
`places.ts`, and every family's test then asks for the rows it now lacks; an odd place is one line
of `ODD_PLACES`. Write a row from what the design says; where it says nothing and the answer is a
matter of taste, write today's and file the question for a decision (#2021 is the first); where
today's is wrong, write the right row, file the bug and mark the row with it and with what it
gives today.

### The cost gates

`cost.test.ts` measures what the keys cost on a 16 KB and a 150 KB document with 200 marks, against
numbers recorded from main at `4ca53fc`, before `blocks/` existed, when the keys were CodeMirror's
own. The file's header says how: the same file runs in a checkout whose keys are CodeMirror's own,
with `REDLINES_COST=record`, which prints the numbers; on today's main it would measure the block
keys against themselves, and the file's imports are newer than that commit, so recording them again
means carrying the file back to a build like it. A key may take at most twice what that build's
took. `hidden.test.ts` holds the hidden lines' pass to a linear cost (4,000 lines of markers may
take at most eight times what 1,000 take: linear is four, quadratic sixteen), and
`preview/long-document.test.ts` holds the drawing, and a keystroke, in long documents with deleted
blocks and tables to bounds that are a multiple of the markdown parse of the document alone.
`held()` retries a timing over its bound twice, with its yardstick timed again beside it, so that a
busy machine fails a bound only when it keeps failing. Where a timing has a yardstick of the same
kind (the hidden lines' pass at two sizes; a key in code and a key in a paragraph of the same
document), the two take turns, so that a runner slowed for a few seconds slows both alike. A
yardstick of another kind tracks the timing less well on CI: a key in code varied by 19 % from run
to run against the markdown parse and by 11 % against a key in a paragraph. These run only with
`REDLINES_COST=check` (AGENTS.md says when CI sets it).

No regex reads a run of markers lazily inside a repeated group (#2629): there a marker can end at
any later `-->`, and a line the regex doesn't match is tried in every way of splitting it, twice
the work for each marker touching the one before it; a replay session of four people never ended
on one such line. The rule of #1570 (Return under a comment over nested items) now reads each
marker to its first `-->`, as a reader does, and so no longer takes a deletion's text for "openers
at the end of the line" and moves a comment's opener past its own closer. Every other such regex
keeps its old reading, written in one pass: a run of markers is one stretch from the first `<!--`
to the last `-->`, which the code around it was written and tested against (a move's copy is found
by it, for one). `marker-runs.test.ts` fails on a lazy marker (`.`, `[^]`, `[\s\S]` or a class)
in a group repeated by `*`, `+` or `{n,}` anywhere in `packages/format/src`, and holds the rule of
#1570 to twice the work for twice the markers (always, not only with `REDLINES_COST`);
`marker-reading.test.ts` holds what each reading writes. Not yet changed: `LINE_LEAD` in
`fine-crossing.ts` and the fence openers' regex in `track.ts` (#2632, listed in the test), and
seven regexes in `packages/editor` (#2630).

### The system WKWebView checks: `apps/desktop/src/*-check.ts`

happy-dom lays out nothing, and the app's page is drawn by WKWebView. The block keys, the tables,
deleted and replaced blocks, the Simple view, printing, zoom, the toolbar and Ask, and one document in
two windows each have a check that runs in the page (`block-check.ts`, `table-check.ts`,
`struck-check.ts`, `simple-check.ts`, `print-check.ts`, `zoom-check.ts`, `palette-check.ts`,
`sync-check.ts`). `VITE_BLOCK_CHECK=1 pnpm dev` in `apps/desktop` serves one in a browser, and
`pnpm tauri dev` runs it in WKWebView; the block, table and struck checks end with a
`... done <n> passed, <n> failed` line. They are no part of CI and no step of
[releasing.md](releasing.md): they are run by hand, and the pull request says when. A layout,
selection or input-method problem is only found by running them, or by using the app.

### How changes have been reviewed

There is no written review policy; this is what the pull requests show. A change to how an edit is
written is reviewed by someone who did not write it, whose job is to break it: write probes against
main, mutate the code, run the suites at more draws. The findings are fixed in rounds, and each round
is re-reviewed on what it changed, and the pull request says what each round found. In #277, which
made keys next to backslashes and emphasis closers written where they had been refused, a review
found a window that read short of a far opener; its re-review found a widening into another person's
text and a Return case; two fix rounds and two re-reviews followed. The re-review's own probe of the
branch against main, judged by micromark in every order of decisions, ran 66,587 cases: none newly
wrong, 5,081 newly sound, 812 newly refused, and over 23,000 of main's wrong writes refused now. In
#288 (Tab in numbered lists under review, among other things), the new list-layout test of
`format-apart.test.ts` held every line that the reading of list items is sure is an item to
micromark 4.0.2's reading; it draws 4,000 layouts by default, and its checks ran it over 40,000.

## How to add a rule

1. **Write it in `docs/format.md`, with its argument.** Say where the marker goes, what each order of
   decisions reads, and what is refused and in what words. Where you can write a proof, write it;
   where you can't, say "tested" and name the suite. If the code and the spec disagree, the spec
   decides: change it deliberately.
2. **Make a random suite draw it.** Add the shape to a generator, or write a suite of its own, so that
   every order of decisions of what the new rule writes is tried, with other people's marks around
   it. A shape that no random document draws is a shape nothing has tested.
3. **Hold it to micromark.** The judge is micromark 4.0.2 with GFM, on the file and on every decision
   of it (`newestView`, `originalView`, `accept`, `reject`), and not your reading of the spec.
   Where the judge reads part of the file for its cost (`stretchOf` for a key, `ordersReadNear`
   for the orders near a write), the part must read alone as it does in the file: it is cut at
   blank lines and starts at a container's own line, never on an indented line past a blank one
   (an item's later paragraph or a nested item), however far up that line is. A false
   "otherwise" there widens a write that needed none, and can fold another person's pending
   change into it (property 2); a false "alike" lets a wrong write through (property 1). The rows
   that hold it are in `indented-stretch.test.ts` and `loose-items-random.test.ts` (#2182, #2204).
4. **Widen where no form reads alike.** The edit is a replacement of the unit that holds it
   (`widen.ts`), not a refusal, and a form that reads alike in most orders only is not a form. Don't
   add a refusal: `refusals.node.test.ts` fails on one with no tier.
5. **If it is a key, keep it cheap,** and add a row to the cost gate.
6. **If it is drawn or measured, add a check for WKWebView.**
7. **Have it reviewed** by someone who will try to break it.

## What isn't held

**Silent wrong writes, and changes that can't be decided, found so far.** Each is an open issue with
its case; each is a bug. The list is what has been found, not a count of what is there.

- A tracked letter typed inside a reference link's label (`See [foo] here.`, `[food]: …` elsewhere)
  is written inside the brackets, where the file reads no link and the newest view reads one: the
  narrowed reading says so since #2165, and nothing writes otherwise yet (the review of #2162, M1).
  Typing beside another person's pending text right above or under a definition can still split
  their insertion, or leave a newest view a line off: the review of #2165 drew 42,282 edits on and
  beside definitions, and 2,530 of them read otherwise, at the Epic and since.
  `definitionLines` (`definitions.ts`) misses a definition right after indented code, and takes
  definition-like lines in an HTML comment or `<pre>` that spans blank lines for definitions: the
  review of #2165 found 12 of 4,228 narrowed reads that disagree with the whole body's, 4 of them
  wrongly safe, all after indented code. Return inside a definition's address, in a quote that is
  another person's pending insertion, is refused with "A change at the start of this line can't be
  tracked" (14 rows in that review; a broken file before #2165), where asking to accept their
  change first would do; Return in the middle of a label, in a quote or an item with another
  person's change in it, is asked about (16 rows). In 1 MB with 5,000 definitions a key beside
  another person's mark costs more than before #2165 (a deletion of `*` there about 0.7 s more, on
  a key that took 2.3 s); at 100 definitions the difference is within noise.

- A Return (or any edit that writes a replacement) inside the new text of a replacement of code
  that ends the document, whose closer takes the line break in front of it (format §3.5, #2019), is
  written as before: the writer puts the inner closer on a line of its own above the outer one, and
  every order reads alike as CommonMark reads it, but the trailing line breaks of the file differ
  by one with the order of deciding the two (63 of the 10,640 rows of #2310's review, all indented
  code; pinned as known in `code-end.test.ts`). The writer's change is #2318.

- In a `.qmd` or `.Rmd` file, text typed on the line right under a div's opening fence is a plain
  insertion with its opener alone on that line (format §9.4, #2268), which the judge of a pandoc
  file reads as pandoc does. A CommonMark reader, which takes the fence for text, reads the fence
  and the body's first paragraph as one paragraph in the newest view and as two in the file: a plain
  Markdown preview of a `.qmd` reads every such write otherwise than its newest view (583 of 583 in
  the review's rows), where before #2268 it read them alike. Pandoc reads them alike, as the judge
  does, which takes a fence line for a thematic break (`asJudged`): it takes any line of three
  colons and more with text after them for an opening fence, looser than pandoc, which wants
  attributes or one word. Not at a heading, which Quarto takes for the callout's title: that edit
  is written as before (#2286).
- Backspace at the start of a heading item's text (`- Harbor`⏎`  ---`) under another block is
  written as a replacement of the item only where it is its list's first, outside a quote, with no
  marker in the list and the block above and 600 characters at most (#2202, format §3.12).
  Anywhere else it keeps the fine write, whose old text is the break, the marker and a word: every
  order of decisions reads right, but the old item is not drawn as a struck block above the new
  heading.

- A raw line break typed at the start of a bullet item's text under a line of text is written as a
  replacement of its unit where that reads alike in the file and the view, and is otherwise an alert
  (#443, #1098). Left: typing before a deletion that empties a bullet.
- The editor's parse reads a numbered line (other than 1) or an empty marker right under a list item
  as a lazy line of the item's paragraph, where CommonMark reads a list. Backspace at the first
  item of a list now reads the line below it as the file does (`ownLines` in `blocks/joins.ts`) and
  writes the blank line that keeps it apart (#446); the keys of Return, Tab and Shift-Tab read such
  a line as the text it is since #600 (format §3.2). At the first line of the file with Track
  Changes on, the marker's removal and that blank line are written as a replacement of the list
  (#291), above a rule (`---`, which would underline the text as a heading) as well, with Track
  Changes off too; the key still refuses where another person's change is in the item's lines, as
  beside any other person's change.
- Rejecting an edit gives the file back byte for byte, but where the edit's placement gave another
  person's opener in the older form (`- <!--ins k3x9-->bob`, which reads otherwise than its newest
  view, or would after the edit, as where the edit makes the list loose) its own line (format §3.3,
  #1974): rejecting gives back the newest view's reading with the opener on its line, and does not
  bring the form that read otherwise back. A list with such an opener that no edit touches keeps
  reading otherwise.
- The last check (`selfCheck`) compares letters and digits, and where the edit takes no line break
  away, where the line breaks fall among them: a line break that an edit lost between lines of
  digits or markers is seen (#418). A deletion inside a blank line of a break, and a replacement
  inside the blank line of the break of the author's own pending split, are written as a
  substitution that keeps the break, so that every order of decisions reads as typed (#447, #419).
- A space at the start of a heading's text that a pending change's marker stands in front of
  (#1608, narrowed). New edits leave it out (format §3.2), but two shapes still read with a leading
  space while the change is pending: the author's own replacement of the first word whose new text
  they then delete (`## <!--sub k3x9 gamma--><!--/k3x9--> 42`; every form that takes the space
  leaves a decision that reads so), and files written before the rule (`## <!--del k3x9 gamma-->
  42`). Their decisions read right.
- Delimiters beside another person's marks (#265, #1135, #1136, #1140). A delimiter beside a
  comment's or a highlight's marker, with Track Changes off, is written with the marker moved across
  the run, so that the delimiter stands against its word in the file as in the view; a run typed at
  the seam of a paragraph made of their insertion, or a deletion's, is written as the replacement of
  the paragraph where the fine form leaves other texts in some orders (`ordersDifferNear`); a run
  pasted next to their bold with an HTML tag in it is replaced where its orders read otherwise.
  Code over part of their highlight or comment moves its marker to the code span's edge, as §5
  places an anchor whose end falls in code, and is written beside it where every order reads
  right (`codeOverTheirAnchor`, #2493). The
  insertion `_f_` between letters (`x ca<ins _f_>é`), whose own file reads the underscores as
  emphasis where its view does not (the marker is punctuation to the run), is a file no key writes
  since #1306: text typed or deleted in the author's own pending change is read at its markers as a
  new change's is, and the change takes a letter beside it (`ownEmphasisTakes`,
  `own-emphasis.test.ts`), and an edit at the end of the file's last line has its paragraph to be
  replaced with. A file that holds that insertion already reads so until its author types in it,
  and a run pasted next to it stays a limit of the oracle, not of the write: rejecting the paste
  gives that file back. A key at a delimiter that leaves two changes or more in its paragraph, all of
  the writer's, is read in every order of deciding them (at most four, `ordersReadNear`, whose
  `unread` is no finding), and replaced as the unit where one reads otherwise (a letter
  deleted, `._.___` typed in its place, the deletion rejected; #1926,
  `changesReadOtherwiseInOrders`, `own-emphasis.test.ts`, whose fuzz now holds every order of every
  session). Left: where the unit that holds the key doesn't hold the change it reads against (an
  own substitution whose opener has a line of its own, an insertion at the paragraph's end), the
  replacement reads otherwise as the fine write does, and the key is written as typed (#2036; 2
  sessions in 800, against 12). A delimiter beside their pending italic
  (`x ca<fmt +italic>_f_`) is replaced
  as the paragraph at the ten positions of the review, its new text spelling the italic with `*` as
  the view does; typed inside their italic or right after it, the key is refused as before ("This
  would change how their format change reads"), and a pasted `</sub>*` just before its closing `_`
  is still written as the fine form, which reads otherwise.
- `pre` and `title` inside a quote or a list item are not read as raw text, so markers can go in them
  ([format.md](format.md) §3.5).
- Blocks deleted in a list or a quote beside another person's change. Since #1941 and #2095 they
  are held (#1519 and #1943 are fixed; format §3.4, `deleted-blocks-container.test.ts`,
  `loose-item-delete.test.ts`): the deletion is written so that its opener's line ends neither the
  quote nor the list; the text of an item's first paragraph deleted beside their insertion at its
  end is a replacement of the list, their insertion in its old text (`sameFrame` in `widen.ts`);
  and a deletion at the end of the text written around their mark is read in every order of
  decisions, and replaced as the unit where one reads otherwise (`endDeletionReadsOtherwise` in
  `track.ts`). Left: the same deletion beside their deletion of the block after it, with a sibling
  after that, in a file written before that deletion's opener left the left edge, is refused in
  words that say whose change to decide first (such a file is still accepted and rejected byte for
  byte); and files that already hold an opener at the left edge between two items, or another
  person's widened replacement with an empty item under the text, which new edits no longer write,
  are not checked (both #2277).
- Keys beside another person's pending change that Epic #2199's reviews found and left, each an
  open issue. Their mark folded into the author's change, or a file that reads otherwise in some
  order of decisions: at an item's text start or in an item that holds only their change (Return,
  Shift-Return, a letter or a space after their mark or their empty insertion, a task's box typed
  there; #2602, #2595, #2557, #2556, #2549, #2546, #2566, #2567, #2569, #2544), in a quote (a
  space, a letter on a blank line, a raw break and prefix typed mid-line, lines pasted into their
  bullet; #2576, #2554, #2578, #2518), at a setext heading or a hard break (#2513, #2583, #2535),
  a selection's deletion or Bold over their insertion, their whole move or their cells (#2579,
  #2591, #2592, #2527, #2531), code items pasted beside them (#2545), a space then a Tab that
  makes indented code (#2543), and a number their insertion splits (#2524). With Track Changes
  off, a letter at their deletion of a whole paragraph still joins it to some blocks after it
  (#2565), a letter after their empty insertion that is all of an item's text is refused (#2570),
  and a few keys still ask about their change (#2536). Found earlier and still open: a
  comment carried into a replacement's new text (#2129), table-align-random at seeds 7 and 31
  (#2130), their split beside a sized image (#2104), a comment's point after rows are rejected
  (#2044), and sizing an image whose line ends in their comment's opener (#2022).

**The guard: the refusal that widening keeps (#808, #107).** The engine that replaces refusals
(`widen.ts`, format §3.12) is called by the writers for tables (#657, #863), lists (#797), blocks
(#813) and code (#810), and an edit that no unit can hold, or that is in front matter or in Plain, is
asked about before it is made untracked (#714, #730, format §3.13). A replacement's old text may hold
another person's pending marks: they stay in the payload, and every order of accepting and rejecting
them and the replacement reads alike (the random suites hold it: `widen-random.test.ts`,
`block-widen.test.ts`, `typing-order.test.ts`, the walks, and `agent-probe.test.ts`, which counts the
edits that stay refused; `quote-level.test.ts` for a quote put around blocks or taken off them,
#1882, a replacement by rule whose new text may be blocks of another kind than the old). The first guard of #808 refused every such replacement; the failures it
was made for (typing-order seeds 12 and 27, the block move of `walk.test.ts`) were in the harness,
which decided only the marks that were in the file at the start, not the marks that a decision frees
(`sampleDecisions` of `blocks/script.ts`); with that fixed, no order of decisions fails.
One refusal is kept on purpose. When another person's mark ends at the unit's edge without being in
it (a split's break right in front of the unit, an insertion right after it), `widen` reports it
(`touchingOthers`) and the writers (`edits-widen.ts`, `table-widen.ts`) keep the refusal the fine writer had: that
mark is decided with the block next to it, and a heading typed after another person's split, in an
insertion of its own, would read `## xbeta` in one order and `xbeta` in another (#107). Before that
refusal applies, the block beside the unit is tried, which holds the split in the old text of one
substitution (across a quote's blank `>` line too, and as the whole quote in an item), and that is
what typing and a block change after a split write. What is left is a cost, not a hole: the edit
is not written, so nothing is silently wrong. The tests that pin it say `(#107)` in their comments
(`issues.test.ts`, `code-substitution.test.ts`).

A block command (a type, a list, Quote) whose replacement would hold another person's marks in its
old text first tries the unit alone, never the block beside it, which leaves them out
(`theirsKeptOut` in `edits-widen.ts`, #2411): kept only where every mark stands outside a payload
after it, micromark reads it as its newest view, and the stretch from the block before it gives one
text in every order (`ordersReadNear`, `ordersDifferNear`). The callers (`formatting.ts`,
`table-widen.ts`) keep that write only where it folds no pending change or comment of the person's
own into its old text either (`foldsOwn`, #2186): rejecting the change alone would lose it.
`block-theirs-out.test.ts` holds it against the writes before it. A key whose write would hold
them tries the same insertion where it gives the same text and then the unit alone, held by the
same checks and by the original view's being unchanged (`keptOut` in `kept-out.ts`, #2383, #2448);
`callout-theirs-out.test.ts` holds it against the writes before it.

Also not held:

- A unit of more than eight top-level blocks (`WIDEN_MOST_BLOCKS`) is not written; the edit is asked
  about and made untracked, and in an embed with no asker a table operation that no tracked write
  holds is made untracked without a question, where typing refuses (#863).
- With `REDLINES_FUZZ=400`, a whole-table deletion beside a pending move or comment can still end
  with "a marker would be left alone on its line" (the random table test names it; #863).
- A join onto a setext heading inside a list or quote is still refused (`SETEXT_JOIN`, tiered `widen` in `refusals.ts`, so it is a gap, not a policy): the block's
  replacement does not read right there yet (#813). The caret after a widened join onto a setext
  heading is one character off in rare numbered joins.
- A widened table cell format leaves the selection in the old text (`hidden-caret`, skipped in
  `cells-marks.test.ts` with the reason; #657).
- Asks and refusals where a sound tracked write exists, found by Epic #2199's reviews: the
  every-order check reads at most four nearby marks and then asks (`MOST_NEAR_MARKS`, #2589); a
  quote level changed with Track Changes on (#2533); a key on a lazy line that looks like a
  block's start (#2606); a replacement of an item's first line up to their mark (#2575); a break
  beside a hard break, by a comment on the first word, a lone CR or inline syntax (#2538). Costs:
  the stretch that `readsOtherMicromark` and widening read gives up on a fence inside a container
  and on a CRLF file, and reads the whole file (#2561, #2553), and leaves out an insertion's opener
  alone on its line under a list (#2615). Keys that do nothing and say nothing: spaces at the
  start of an item's first line (#2577), Shift-Tab on a top-level item (#2620). In the editor:
  Undo after Return in the paragraph ⌘↩ opened in an item leaves a stray line (#2584), Return in
  the paragraph Shift-Return opened under a callout's head takes the callout's text out (#2585),
  a deleted empty heading is drawn inline (#2506), and the website's demo, which can't ask, shows
  a question as a refusal (#2594).

`refusals.ts` says which of the refusals in the sources is widened, asked about, disabled or kept,
and the test that holds it fails on a new one. What is not held of the engine itself: a replacement
is found by a reader of lines that knows quotes, items, fences, indented code, raw text and tables,
and not every Markdown form (a table that interrupts a paragraph, display math with a blank line in
it, setext headings in a container; HTML blocks of types 1 to 5 in `widen-units.ts`); where its gate
(the views, the shape of the lists, the two decisions of the replacement) does not catch what
micromark reads otherwise, the random suites are what does (`widen-random.test.ts`,
`widen-pairs.test.ts`, `payload-marks.test.ts`, and `list-widen.test.ts`, `block-widen.test.ts` and
the table suites through `expectWidened` in `oracle.ts`: every edit that the fine form refuses is
written, reads alike in every order, and rejects back). A file that already reads otherwise than its
newest view somewhere (another person's pending deletion that empties an item, or a table's row or
column) is held to its gate only where an edit touches it. The shape of the lists is compared as the
runs of top-level blocks, each with its words, where the file and the view differ, and a replacement
must add no run (`shapeDifferences` and `noNewDifference` in `widen.ts`), nor may micromark's reading
of the file add one (`readTokens`, after a review found closers read as text in indented code); the editor's check of a
key's plain write (`readsWorse` in `packages/editor/src/blocks/read-check.ts`) compares, stretch by
stretch, where each reading differs from its view. Before #1372 one such difference refused every
Tab, and every widening, in the whole file. What holds it: `tab-tracked.test.ts`, a walk of Tab,
Shift-Tab and typing over lists (with sub-items, and beside an emptied item), in which every written
key reads alike in every order and no worse than the file did, stretch by stretch; and
`list-widen.test.ts`, a replacement beside one or two such places, before, after and on both sides.
The gate's runs were checked by a review's probe of about 10,000 random edits and block changes
beside such places (#1441): with the reading check, none of the 1594 written of 14,755 reads worse
than the file did.

**Grid tables (#1901).** What §9.7 holds is held for a grid table at the first column, in a list
item or in a quote, with blank lines around it, and for typing, deleting, pasting and replacing text. Not held:

- A change of blocks (a heading, a list) on a line of a table is written as on any text, and leaves
  lines that pandoc misreads. The same goes for a table that has a marker on a line already: an
  edit in it is written as before. A table in a list item or a quote is read (#1999), but one in an
  item whose indent the library can't tie to the item's line above it is not.
- In a list item whose blank line under a table is empty, a mark that ends under the table leaves
  the item's indent on that line when it goes: a blank line of spaces, which reads the same, and
  is not the file byte for byte (§9.7). Under a table that ends its quote or its item, a mark's
  closer stands on a line of the container of its own, above the empty line that ends it, and
  leaves a blank line of the container there when it goes; accepting a tracked edit in such a
  quote's table leaves one too, once (§9.7).
- Five shapes pandoc reads as a table in a list item or a quote are not read, and an edit in them
  writes its markers in the cells: a table that is an item's first child, one with the next item
  right under it, a quote's table with a lazy line, a tab at the item's content column, and a table
  in a quote in a quote with a line of the outer quote under it (§9.7). A tracked edit in a quote's
  table is a replacement of the whole quote, and is refused (`GRID_TRACK`, the editor asks) where
  the quote has an empty line above the table or is in a quote.
- A tracked edit in a table inside another person's insertion, comment or highlight (one that runs
  on to the end of the paragraph under the table too) is written inside it, and one beside their change in the next block replaces the table alone (#2278), at the
  first column. In a quote or an item inside their mark, the edit is refused (`GRID_TRACK`, the
  editor asks): no replacement there leaves their mark out of its old text.
- Beside a table (#2289), a tracked edit or format change whose replacement would take another
  person's pending change in is written around it (`grid-beside.ts`); `grid-beside.test.ts` holds
  it on six shapes at every offset around the table, and no random suite draws it yet. Not held:
  a write two blocks or more from the table, which takes their change in as §3.12 lets it in any
  file; the quote command, a block move and a format of several ranges beside the table; an
  untracked deletion across their markers (the question names what it does to their highlight,
  comment or pending text, and never offers a write that parts their change in two, #2467); an edit into the table's own text, whose ask
  (`GRID_TRACK`) is older and whose untracked answer may lose their change; a table the reader
  misses (an opener right above it, or their insertion of a table written with a split marker on
  every line), where nothing is checked; and a refusal where the edit made without tracking is
  refused too, so that nothing is asked (a letter at the end of their closer's line, a format in
  their insertion). An agent, which can't be asked, is refused there in the same words.
- The reader was written after the way pandoc finds cells, and was checked against pandoc only by
  the Quarto check's probe, which has emoji in its cells. Width is counted a character at a time,
  as pandoc counts it; an emoji made of several characters (a skin tone, a joiner, a flag) is
  counted that way too, and no probe has shown that pandoc agrees.
- A deletion over two lines of one cell takes the text and leaves both lines, the second empty: the
  lines are not joined, and a row never loses a line.

**What the spec names.** [format.md](format.md) §13 lists what is not yet tested, among it Word
import into full history and live sessions with several authors in full history. §7 says what
merging gives: a conflict in the ledger is resolved by keeping both sides, with a stale entry that
is ignored and a duplicate handle that is renamed as the exceptions, and with plain git, parallel
work often conflicts there. §9 says what other tools do to the file: formatters that re-wrap prose
push markers to line starts, editors that rewrite the whole file when they open it push them there
too and loosen some tight lists, converting a file into a Google Doc drops every marker and the
ledger (every change is accepted and every comment lost), MDX can't compile the comments, and a
renderer that passes HTML through publishes the hidden text.

**What only the app can show.** Layout, the system's selection and input methods, and the animation
of a card are not in happy-dom; the WKWebView checks cover some of them, by hand.

**Timings on a loaded machine.** The cost gates compare with recorded numbers scaled by a calibration,
and a machine that is busy for a moment can still fail one. A failure that passes alone is noise,
and is reported as such, not skipped.
