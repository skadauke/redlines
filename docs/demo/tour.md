# Launch plan for the notes app

*A plan two people have worked on in turn. Ada wrote it, Bo went through it, and Claude suggested a change in Ada's name. Every change and comment is in this file, as plain text, and nothing here needs an app to read it. It is the document the tour opens.*

## 1. The goal

We ship the notes app<!--ins f3kd--> to the first hundred teams<!--/f3kd--> in March. The first release does three things<!--del g7bn  and a fourth--> well: it opens a note at once, it keeps every edit, and it <!--sub h2pw works offline-->syncs without a conflict<!--/h2pw-->.

The promise: <!--cmt c4wm-->We keep every edit, even the ones nobody accepted<!--/c4wm-->. That is the promise to the people who write in it, and the rest of the plan follows from it.

Ada's wording is plain on purpose: a <!--fmt j6rs +bold-->**launch date**<!--/j6rs--> in a plan should be easy to find, and the sentence around it should not shout.

## 2. Who does what

| Owner | Work                                  | When     |
| ----- | ------------------------------------- | -------- |
| Ada   | The importer and the first-run guide  | February |
| Bo    | The review of the guide               | February |
| Both  | The beta with the first hundred teams | March    |

The beta starts <!--hl m5dv-->on the first Monday of March<!--/m5dv-->, after the guide has been read once by someone who did not write it.

> A plan that nobody can change is a plan that nobody reads.

## 3. Deciding

Two changes in this file wait for you. Bo suggested the first, to make the promise sound less like a threat:

We will <!--sub n9xc never lose-->always keep<!--/n9xc--> a note that someone typed.

Ada suggested the second, and it is the one to reject, because it promises what the first release does not do.<!--ins p3fh--> The app also writes the notes for you.<!--/p3fh-->

Accept the first and reject the second, from the cards beside the text, from the review bar, or from Review › Review Changes. Each goes through the file the same way, and the file shows what it was before.

## 4. Word

Send this file to someone who uses Word, by choosing File › Export to Word. The changes and the comments arrive as Word's own tracked changes and comments, with their authors and their times. When it comes back, with File › Open .docx…, what the reviewer changed is in the document as changes by name, and nothing of what Ada and Bo did is lost.

## 5. Quick Look

In Finder, select this file and press Space. The preview shows the document with its changes drawn in each person's color and its comments in the margin, without opening Redlines.

## 6. The same in Quarto

[tour.qmd](tour.qmd) is the same plan as a Quarto page, with callouts, columns, cross-references and citations. Open it in the sidebar (⌃⌘S).

<!-- redlines
# If git shows a merge conflict in this block, keep both sides. The order of entries doesn't matter.
version: 1
people:
  ada: {name: Ada Lovelace, email: ada@example.org}
  bo: {name: Bo Chen, email: bo@example.org}
  claude-ada: {name: Claude, agent: true, for: ada}
marks:
  f3kd: {by: ada, at: 2026-11-30T09:10Z}
  g7bn: {by: bo, at: 2026-11-30T09:20Z}
  h2pw: {by: claude-ada, at: 2026-11-30T09:25Z, note: "Sync is what we are building, offline is not the promise"}
  j6rs: {by: bo, at: 2026-11-30T09:21Z}
  m5dv: {by: ada, at: 2026-11-30T09:12Z}
  n9xc: {by: bo, at: 2026-11-30T09:30Z, note: "A promise should say what we do"}
  p3fh: {by: ada, at: 2026-11-30T09:32Z}
comments:
  c4wm:
    by: bo
    at: 2026-11-30T09:40Z
    replies:
      - id: r6tq
        by: ada
        at: 2026-11-30T09:44Z
        text: |-
          Yes, even those. A change is kept until someone decides it.
      - id: s8dg
        by: claude-ada
        at: 2026-11-30T09:46Z
        text: |-
          The format keeps it in the file itself, so a copy of the file is a copy of the history.
    quote: |-
      We keep every edit, even the ones nobody accepted
    text: |-
      Is this true of the first release, or only of the plan?
-->
