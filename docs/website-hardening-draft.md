# How Redlines keeps your file sound: a draft for the website

**A draft of a page's words, not a page.** It is for the owner to read. The site (`website/`) is one
page with no sitemap and no way to hold an unlisted page, and a page added to it is deployed when it
is merged; so this stays here, as Markdown, until it has been read. It is for readers and adopters.
[hardening.md](hardening.md) is the contributors' version, with the files and switches. Every number
was counted in the repository on 20 December 2026 or taken from a merged pull request's own checks,
and the pull request that carries this draft says where each came from, down to the section.
Where a sentence says *proved*, the format's specification has a written argument; everywhere else
it says *tested*. The only comparisons are with Word and Google Docs.

*Before it becomes a page, remove this paragraph.*

---

## A plain file, and what that is meant to give

A Redlines document is an ordinary Markdown file. Every change and comment in it is an HTML
comment, a piece of text that most programs that show Markdown leave out. So most tools show the
newest version of the document and nothing else. The format is designed so that:

- Every change and every comment has its author and its time, as in Word.
- Copies of a file can be merged. A copy that two people work on in parallel is a *branch* in git,
  the program many projects use to keep versions of files, and bringing two branches together is a
  *merge*. The people and the marks are listed in one place, the **ledger**, a comment at the end of
  the file. Two branches that edit different paragraphs can conflict only in the ledger, and they
  often do.
- How often depends on what the branches do. Measured with plain git, a conflict came up in 1% of
  merges where two branches each added three changes, a comment and a reply to a large document.
  It came up in 97% where two branches each added a new person.
- A conflict in the ledger is resolved by keeping both sides. In the tests that gave the right result
  every time, with exceptions that are harmless or repaired. A stale entry, for a change that the
  other branch had decided, comes back. It is ignored and removed on the next save.
- Two branches that saved the document in different views leave two lines for the view, and the last
  is read. Two different people given the same handle on two branches leave a duplicate. Redlines
  repairs it by renaming the newer handle.
- The merge tool Redlines provides resolves the ledger by itself. In 80,511 simulated merges, a
  prototype of it left no ledger conflicts and no silent mistakes. Only conflicts in the prose
  remained. When two branches edit the same paragraph, the prose conflicts in most merges, as it
  does in any text file.
- The file keeps working when another tool touches it, but not every tool is safe. A tool that
  re-wraps prose pushes markers to the start of lines. An editor that rewrites the whole file when it
  opens it does the same, and loosens some tight lists. Converting a file into a Google Doc drops
  every marker and the ledger, so every change is accepted and every comment is lost. A renderer
  that passes HTML through publishes the hidden text, so when a document leaves review, publish the
  newest view. MDX can't compile the comments, so it is not supported.
- There is one file. No sidecar, no database.

A raw file with pending changes is not meant to be pleasant to read. The document comes first;
changes are read in Redlines.

## What can go wrong when changes live in a plain file

In Word, a comment is kept in a part of the file of its own, and a change is a mark around the text
it covers, not text in the document's body. In a Markdown file, a change is text in the same file,
and Markdown's own rules read it.
Three things that one character can do:

- **A marker at the start of a line changes what the line is.** A marker is the piece of text that
  opens or closes a change. Markdown reads a line that begins with an HTML comment as a different
  kind of block, and the rest of the line stops being a paragraph.
- **A blank line changes a list.** A blank line between two items turns a tight list into a loose
  one, which is drawn with more space. (A list is *tight* when its items sit close together, and
  *loose* when they are spaced apart.) A change that brings one in alters how the document looks
  without altering a word.
- **The order of decisions.** Every pending change can be accepted or rejected, and some only once
  the one next to it is decided. If accepting A and then rejecting B reads one way, and the other
  order reads another, the document depends on who clicked first.

Each has come up in the building of Redlines, in many shapes. The rest of this page is what is done
about them.

## What Redlines is built to hold about every edit

These are what the tests aim at. They are not a promise that nothing breaks: the exceptions found so
far are listed at the end, and a known exception is a bug.

**1. The document is meant to read the same in whatever order its changes are decided.** Redlines
is built to write an edit only where every order of accepting and rejecting gives the same words.
"The same" is judged by an independent Markdown reader (micromark 4.0.2, with the usual additions
for tables and strikethrough), not by us.

**2. An edit that can't be written the usual way is meant to be written another way, or to ask.**
Redlines does not guess and does not tidy. Where no small form of an edit reads the same in every
order, it writes the smallest whole unit that holds the edit as one replacement. A unit is a word, a
list item, a block or a table row. Anyone else's pending changes stay in the text that is replaced.
Where no unit can be written, it asks before making the edit without tracking. A key that does
nothing and says nothing is a bug.

**3. No line of a paragraph, heading, list item, quote or table row is meant to begin with a
marker.** A marker that opens a change at the start of a block stands alone on the line before it.
Markdown reads that as a block that ends on that line. Nowhere else is a line to begin with one.

**4. Typing is meant to stay fast.** A keystroke in a long document with many changes may take at
most twice what the same key took before the block keys were written. A test holds that bound, on
documents of 16 KB and 150 KB with 200 changes.

**5. When several people edit at once, every confirmed state is meant to be a sound file.** A
simulation of live sessions checks each confirmed state. The markup must be valid, the body must read
as the newest view, no word may be lost, duplicated or credited to the wrong person, and nothing
decided may come back. It does not yet hold every time: see the end.

## How each is checked

**A second reader, not ours.** The judge of the checks is micromark, a Markdown reader written by
other people. For a file Redlines wrote, the check reads the file, takes every change in, and compares
what the reader sees with what Redlines shows. Then it accepts and rejects the changes one at a
time, in every order, and compares again. A disagreement is a failure, whatever our own reading says.

**Random documents.** Machines draw the documents. They hold blocks with other people's insertions,
deletions, replacements, comments and highlights, a ledger and front matter (the settings block at
the top of a file), and the same for tables and lists. Each draw starts from a saved number, called a
seed, so that a failure can be repeated exactly, and a deeper run draws more documents.

**Walks of keys.** A walk plays Return, Backspace, Tab, typing, Undo, an agent's edit and a decision,
from random places in random documents, with Track Changes on and off. After each step it asks what
no key may break: an empty paragraph written into the file, a stray blank line, a marker at the start
of a line, the order of decisions, Undo, the caret. A walk that finds something becomes the smallest
script that shows it, and stays as a test with the fix.

**The same edit, old version against new.** A change to how an edit is written is run by a reviewer
against the previous version on the same random documents. Every decision where the two disagree is
looked at. The numbers below for #297 and #277 are such runs.

**Widening.** Instead of refusing an edit that no small form can write soundly, Redlines widens it.
The smallest unit that holds the edit is written as one replacement. Accepting it gives the new unit,
and rejecting it gives the old one back, the same in every order. A bold over many table cells,
Return at the start of the first item of a nested list, and an edit in code that starts a list item
are written this way.

**The list of refusals.** Every place in the code that refuses an edit has a row in one file, with
what becomes of it and why. There are 298 such places. Of them, 167 are widened instead, 56 gray out
a command that never makes sense, 10 ask first, and 25 stay refusals. The other 40 are notices, which
are not refusals. The rule is that no refusal is added. A test reads the sources and fails when a
place that refuses has no row, so a new refusal is a red test until it is widened, asked about or
disabled. A refusal stays only where every way of writing would leave the file wrong, and it says why,
in words that name the cause.

One refusal is kept on purpose: when another person's pending change ends exactly at the edge of the
unit. A heading typed right after another person's pending break would read as a heading in one order
of decisions and as plain text in another. A person typing is asked whether to make the edit without
tracking. An agent, or the command line, which can't be asked, is told:

> *This edit would change how Bo Chen's insertion reads, so it can't be tracked.*

Where an edit would accept someone's pending change on the way, the person is asked first: *"Making
this edit accepts Bo Chen's 1 pending change in this paragraph. Make the edit?"*

**Speed.** Typing is timed against numbers recorded before the block keys existed. The timing tests
run in the full test run that is scheduled every two hours, and when someone starts it, but not on
every change, because a busy machine can't time them. A timing that goes over its bound is retried
twice before it counts as failing.

**The app itself.** Layout, the system's selection and input methods can't be tried in the
automatic tests. Each has a check that runs in the app's own window, and some problems are only
found by using the app, by hand.

**A review that tries to break it.** A change to how an edit is written is reviewed by someone who did
not write it, whose job is to break it. The findings are fixed in rounds, and each round is reviewed
again on what it changed.

## The evidence, in numbers

Each of these is from the checks of a merged pull request, and says what was compared with what. They
were run once, at the time, by the reviewer. The ordinary test runs do not repeat them.

- **571,930 single decisions** on 10,451 random documents with pending row moves, compared with the
  previous version (#297). The new version refused 42 decisions that the old one had written. In
  every one of them the old result read differently in some order, or reached a dead end.
- **66,587 test edits** (pastes of runs of `*` or `_` and other keys next to another person's pending
  insertions, replacements and deletions), judged by micromark in every order of decisions (#277).
  None was newly wrong, 5,081 were newly sound, and 812 were newly refused. Over 23,000 of the old
  version's wrong writes are refused now.
- **40,000 list layouts** (#288). A test holds every line that the reading of lists is sure is an
  item to micromark's reading. It draws 4,000 layouts each time it runs, and its checks ran it over
  40,000.
- **14,755 cases** of random edits and block changes beside a file that already reads otherwise than
  its newest view (#1441). 1,594 were written, and none of those read worse than the file did.
- **Live sessions.** On 627 edits made in seeded sessions, the editor wrote what the code behind
  the command line writes, byte for byte, but for one that drew other names for its changes. Not one
  of 960 sessions ended with copies that differed.

What is *proved* is smaller, and written out in prose in the format's specification. There are two
places.

- The first is that a format change can be tried against the marks of its block, with the marks that
  are *apart* from it left out. A mark is apart when it is plain words with no line break, backtick,
  `<`, `>`, backslash or `|`, on lines that start with a letter or a digit that no marker holds, and
  more.
- The second is that a format change inside one table cell can be checked against that cell's marks
  only.

They are arguments, checked by review and by the tests. The specification records an earlier shortcut
in one of them that was wrong. Everything else here is *tested*.

## What isn't covered

- **Silent wrong writes found so far.** In a few shapes Redlines still writes something that reads
  differently from what it shows. Each is an open issue with its case, and each is a bug. The list is
  what has been found, not a count of what is there.
  - Text pasted next to another person's HTML tag, or across a letter, can read differently in some
    order of decisions (#1135).
  - A change's marker between a letter and a run of underscores can make the file read emphasis that
    the newest view does not have. A decision among one author's own changes can leave that shape
    behind (#1306, #1926).
  - An agent's edit that deletes the first word of a heading and keeps its space writes a heading
    that reads with a leading space where the view has none (#1608).
  - Deleting a list item's first paragraph beside a rule, a task box, a heading or another person's
    deletion can write a file that does not read as its view, or is refused. A few more shapes are
    listed in #1519 and #1943.
- **Blank lines that nothing reads.** Rejecting a paragraph typed under a table, a picture, a tag or
  a rule at the end of a file leaves blank lines after the block (#1847). They are drawn as nothing.
- **A replacement has a size.** A unit of more than eight blocks is not written as one replacement.
  The person is asked, and the edit is made without tracking.
- **The refusals that stay.** A few edits are refused where every way of writing would leave the file
  wrong. One is an edit beside another person's change that ends exactly at the unit's edge. Another
  is a comment or highlight at the start of a callout's body (a boxed note) in a list item (#1704).
- **The reading of lists and quotes is where the bugs are.** A study of
  84 bugs in Redlines' engine over the last three rounds of work sorted them by cause. In 36 of them
  (43%) the engine had misjudged how Markdown would read a line, or what a key at a block's edge should
  do. Most of those were inside a list item or a quote. The engine predicts how Markdown will read
  what it is about to write, and checks the result only in some cases. That is the part under study.
- **Live sessions.** The simulation's table runs 60 sessions per row. In it, 5.0% to 11.7% of
  sessions ended with a corrupted file. The body did not read as the newest view, or a typed word was
  credited to the wrong person (the notes name these two causes). Between 0.0% and 6.7% confirmed
  invalid markup at some point. These are the numbers of research notes from October, and they have
  not been run again for this page.
- **Not yet tested.** The specification lists live sessions with several authors in the full
  history, Word import into the full history, and column changes, moves and header changes of tables
  in a live simulation.
- **Other tools.** What a formatter, an editor that rewrites the whole file, or a renderer does to
  the file is the tool's. The specification says which are safe.
- **Layout and typing.** What is drawn, the system's selection and input methods are only seen in the
  app, by hand.

The pull requests record how each change was reviewed.

*For how this is kept up, and how to add a rule without loosening one, see
[the contributors' notes](https://github.com/skadauke/redlines/blob/main/docs/hardening.md).*
