# How Redlines keeps your file sound: a draft for the website

**A draft of a page's words, not a page.** It is for Stephan to read. `website/` is one page with no
sitemap and no way to hold an unlisted page, and a page added to it is deployed when it is merged;
so this stays here, as Markdown, until it has been read. It is for readers and adopters.
[hardening.md](hardening.md) is the contributors' version, with the files and switches. Every number
below is counted on `epic/1899` as of 20 December 2026 or taken from a merged pull request's own
checks, and the pull request that carries this draft says where each came from. Where a sentence
says *proved*, the format's specification has a written argument; everywhere else it says *tested*.
The only comparisons are with Word and Google Docs.

---

## A plain file, and what that is meant to give

A Redlines document is an ordinary Markdown file. Every change and comment in it is an HTML
comment, which publishing tools, previews and notebooks hide, so they show the newest version of the
document and nothing else. The format is designed so that:

- Every change and every comment has its author and its time, as in Word.
- Two branches that edit different paragraphs conflict only in the block at the end of the file that
  lists the people and the marks, and keeping both sides resolves it. Such conflicts are common:
  measured with plain git, anywhere from 1% to 97% of merges, depending on how much each branch
  adds.
- The file keeps working when another tool touches it. Not every tool is safe, and the
  specification says which: anything that re-wraps prose pushes markers to line starts; an editor
  that rewrites the whole file when it opens it does the same and loosens some tight lists;
  converting a file into a Google Doc drops every marker, so that every change is accepted and every
  comment lost; and a renderer that passes HTML through publishes the hidden text.
- There is one file. No sidecar, no database.

A raw file with pending changes is not meant to be pleasant to read. The document comes first;
changes are read in Redlines.

## What can go wrong when changes live in a plain file

Word keeps its changes in a format and a place of its own, so a change can't alter how the text next
to it reads. A Markdown file has no such wall. It is read by many programs, by rules written for
plain text, and a tracked change is itself text that those rules read. Three things that a
character can do:

- **A marker at the start of a line changes what the line is.** Markdown reads a line that begins
  with an HTML comment as a different kind of block, and the rest of the line stops being a
  paragraph.
- **A blank line changes a list.** A blank line between two items turns a tight list into a loose
  one, which is drawn with more space, and a change that brings one in alters the document's
  look without altering one word.
- **The order of decisions.** Every pending change can be accepted or rejected, some only once the
  one next to it is decided. If accepting A and then rejecting B reads one way, and the other order
  reads another, the document depends on who clicked first.

Each has come up in the building of Redlines, in many shapes, and the rest of this page is what is
done about them.

## What Redlines is built to hold about every edit

These are what the tests aim at, not a promise that nothing breaks: the exceptions found so far are
listed at the end, and a known exception is a bug.

**1. The document is meant to read the same in whatever order its changes are decided.** Redlines
is built to write an edit only where every order of accepting and rejecting gives the same words,
and "the same" is judged by an independent Markdown reader (micromark 4.0.2, with the usual
extensions for tables and strikethrough), not by us.

**2. When an edit can't be written the usual way, it is meant to be written another way, or to
ask.** Redlines does not guess and does not tidy. Where no small, in-place form of an edit reads the
same in every order, it writes the smallest whole unit that holds the edit (a word, a list item, a
block, a table row) as one replacement, with anyone else's pending changes kept in the text it
replaces. Where no unit can be written, it asks before making the edit without tracking, as Word
does. A key that does nothing and says nothing is a bug.

**3. No line of a paragraph, heading, list item, quote or table row is meant to begin with a
marker.** A marker that opens a change at the start of a block stands alone on the line before it,
which Markdown reads as a block that ends on that line; nowhere else is a line to begin with one.

**4. Typing is meant to stay fast.** A keystroke in a long document with many changes may take at
most twice what the same key took before the block keys were written, and that bound is tested on
documents of 16 KB and 150 KB with 200 changes.

**5. When several people edit at once, every confirmed state is meant to be a sound file.** A seeded
simulation of live sessions, run over the editor's own writers, checks each confirmed state: the
markup is valid, the body reads as the newest view, no word is lost, duplicated or credited to the
wrong person, and nothing decided comes back.

## How each is checked

**A second reader, not ours.** The judge of every check is micromark, a Markdown reader written by
other people. For a file Redlines wrote, the check reads it, takes every change in, and compares
what the reader sees with what Redlines shows; then it accepts and rejects the changes one at a
time, in every order, and compares again. A disagreement is a failure, whatever our own reading
says.

**Random documents, not chosen ones.** The checks run over documents drawn by machine: blocks with
other people's insertions, deletions, replacements, comments and highlights, a ledger, front matter,
and the same for tables and lists. A failure can be repeated from its seed, and a deeper run draws
more documents. A hand-written test finds the case somebody thought of; a drawn one finds the shape
nobody did.

**Walks of keys.** A walk plays Return, Backspace, Tab, typing, Undo, an agent's edit and a decision,
from random places in random documents, with Track Changes on and off. After each step it asks what
no key may break: an empty paragraph written into the file, a stray blank line, a marker at the start
of a line, the order of decisions, Undo, the caret. A walk that finds something becomes the smallest
script that shows it, and stays as a test with the fix.

**The same edit, old version against new.** A change to how an edit is written is run by a reviewer
against the previous version on the same random documents, and every decision where the two disagree
is looked at. The numbers below, of #297 and #277, are such runs.

**Widening.** Instead of refusing an edit that no small form can write soundly, Redlines widens it:
the smallest unit that holds the edit is written as one replacement. Accepting it gives the new unit
and rejecting it gives the old one back, the same in every order. A bold over many table cells, Return
at the start of the first item of a nested list, and an edit in code that starts a list item are
written this way.

**The refusals ledger.** Every place in the code that refuses an edit has a row in one file, with
what becomes of it and why. Of 298 such places, 167 are widened instead, 56 gray out a command that
never makes sense, 10 ask first, 25 are kept as refusals and 40 are notices that are no refusal. The rule
is that no refusal is added: a test reads the sources and fails when a place that refuses has no row,
so that a new refusal is a red test until it is widened, asked about or disabled. A refusal that
stays is kept only where every way of writing would leave the file wrong, and it says why in words
that name the cause. These are the words of one that is kept on purpose, when another person's
pending change ends exactly at the edge of the unit:

> *This edit would change how Bo Chen's insertion reads, so it can't be tracked.*

The reason is that a heading typed right after another person's pending break would read as a heading
in one order of decisions and as plain text in another. Where an edit would accept someone's pending
change on the way, Redlines says so, and asks first: *"Making this edit accepts Bo Chen's 1 pending
change in this paragraph. Make the edit?"*

**Speed.** Typing is timed on every change against numbers recorded before the block keys existed,
and a machine that is busy for a moment retries a timing before it counts as failing.

**The app itself.** Layout, the system's selection and input methods are not in the automatic tests;
each of them has a check that runs in the app's own web view, and some are only found by using the
app, by hand.

**A review that tries to break it.** A change to how an edit is written is reviewed by someone who did
not write it, whose job is to break it. The findings are fixed in rounds, and each round is reviewed
again on what it changed.

## The evidence, in numbers

Each of these is from the checks of a merged pull request, and says what was compared with what. They
were run once, at the time, by the reviewer; the ordinary test runs do not repeat them.

- **571,930 single decisions** on 10,451 random documents with pending row moves, run against the
  previous version (#297). The new version refused 42 decisions that the old one had written; in
  every one of them the old result read differently in some order, or reached a dead end.
- **66,587 probes** (pastes of delimiter runs and other keys next to another person's pending
  insertions, substitutions and deletions), judged by micromark in every order of decisions (#277):
  none newly wrong, 5,081 newly sound, 812 newly refused, and over 23,000 of the old version's wrong
  writes refused now.
- **40,000 list layouts**: a test holds every line that the reading of lists is sure is an item to
  micromark's reading; it draws 4,000 layouts each time it runs, and its checks ran it over 40,000
  (#288).
- **14,755 cases** of random edits and block changes beside a file that already reads otherwise than its
  newest view (#1441): 1,594 were written, and none read worse than the file did.
- **Live sessions:** on 627 derivations over seeded sessions, the editor wrote what the format library
  writes, byte for byte, but for one that drew other ids. Not one session of 960 ended with copies
  that differed.

What is *proved* is smaller, and written out in prose in the format's specification: two places,
that a format change can be tried against the marks of its block with the marks that are *apart* from
it left out (plain words, with no line break, backtick, `<`, `>`, backslash or `|`, on lines that
start with a letter or a digit that no marker holds, and more), and that a format change inside one
table cell can be checked against that cell's marks only. They are arguments, checked by review and
by the tests, and the specification records an earlier shortcut in one of them that was wrong.
Everything else here is *tested*.

## What isn't covered

We would rather say it than have you find it.

- **Silent wrong writes found so far.** In a few shapes Redlines still writes something that reads
  differently from what it shows. Each is an open issue with its case, and each is a bug. The list is
  what has been found, not a count of what is there:
  - A run of text pasted next to another person's HTML tag, or across a letter, can read differently
    in some order of decisions (#1135).
  - A change's marker between a letter and a run of underscores can make the file read emphasis that
    the newest view does not have, and a decision among one author's own changes can leave that shape
    behind (#1306, #1926).
  - An agent's edit that deletes the first word of a heading and keeps its space writes a heading
    that reads with a leading space where the view has none (#1608).
  - Deleting a list item's first paragraph beside a rule, a task box, a heading or another person's
    deletion can write a file that does not read as its view, or is refused; a few shapes beyond that
    are listed in #1519 and #1943.
- **Blank lines that nothing reads.** Rejecting a paragraph typed under a table, a picture, a tag or
  a rule at the end of a file leaves blank lines after the block (#1847). They are drawn as nothing.
- **A replacement has a size.** A unit of more than eight blocks is not written as one replacement:
  the edit is asked about and made without tracking.
- **The refusals that stay.** A few edits are refused where every way of writing would leave the
  file wrong, such as one beside another person's change that ends exactly at the unit's edge, or a
  comment or highlight at the start of a callout's body in a list item (#1704).
- **The reading of lists and quotes is where the bugs are.** Of 84 engine bugs in the last three
  rounds of work, 36 (43%) were the engine misjudging how Markdown would read a line, or what a key at
  a block's edge should do, most of them inside a list item or a quote. The engine predicts how
  Markdown will read what it is about to write, and checks the result only behind guards. That is the
  part under study.
- **Live sessions.** The simulation counts sessions that end with a file whose body does not read as
  the newest view: in its table of 60 sessions per row, 5% to 12% did, in the writers it was run on
  then; its causes are named in the notes. The numbers are those of research notes from October, and
  they have not been rerun for this page. The specification lists what is not yet tested: live
  sessions with several authors in the full history, Word import into the full history, and table
  column changes, moves and header changes in a live simulation.
- **Other tools.** What a formatter, an editor that rewrites the whole file, or a renderer does to
  the file is the tool's, and the specification says which are safe.
- **Layout and typing.** What is drawn, the system's selection and input methods are only seen in the
  app, by hand.

The pull requests record how each change was reviewed: a review by someone who did not write it,
whose job was to break it, and fix rounds.

*For how this is kept up, and how to add a rule without loosening one, see
[the contributors' notes](https://github.com/skadauke/redlines/blob/main/docs/hardening.md).*
