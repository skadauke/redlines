---
title: Build 23 test document
tags:
  - test-drive
  - build-23
---
# Build 23 test document

This file is built for the Build 23 Test Drive. Every step starts here, so nothing needs to be made first. Ada and Bo have left changes and comments in it<!--ins jmcc-->, and some of them are still pending<!--/jmcc-->.

## The plan

We will ship the sync in <!--sub qjjs May-->June<!--/qjjs-->, <!--cmt jw53-->after the security review<!--/jw53-->. Two windows show one document, and each person's caret has a name and a color. Support will answer questions <!--sub sqst within two days-->within one business day<!--/sqst-->. <!--ins r5h9-->The chat panel keeps every Ask. <!--/r5h9--><!--del d4js Nobody has asked for PDF import yet.-->

We review the plan every Monday. Before the beta ships, we review the plan once more, with the security team in the room.

## Two windows

This line is for typing a word at its end, in one window.

This line is for striking a word, in the other window.

## Comments

### Your own comments

Three threads: <!--cmt w8b7-->this sentence carries your own comment, with your own reply under it<!--/w8b7-->. <!--cmt dx34-->This one carries your comment, and Bo has replied to it.<!--/dx34--> <!--cmt gm5k-->This one carries Bo's comment, with a reply by Ada.<!--/gm5k-->

### Many comments

In short, <!--cmt mszf-->the importer reads a file in one pass<!--/mszf-->, <!--cmt t5z5-->keeps every tracked change<!--/t5z5--> and <!--cmt b7t9-->every comment<!--/b7t9-->, and <!--cmt znxq-->writes the ledger last<!--/znxq-->, so that <!--cmt dfmc-->a file cut short loses nothing that came before<!--/dfmc-->.

The paragraphs under this one are here to scroll beside. A paragraph with five comments has more cards than lines, so the cards have to find their places near the text they belong to.

Another paragraph to scroll past. It says little, and says it at some length, so that the margin beside it has room for the cards above to run into.

A third paragraph to scroll past, and the last of them.

### Deleted text

Bo is cutting a sentence that has a comment on it.<!--del cv4m  --><!--cmt rnr9--><!--del cv4m The old wording was hard to follow.--><!--/rnr9-->

Ada added a sentence<!--ins v66p-->, and <!--cmt hq3z-->Bo commented on her new words<!--/hq3z--><!--/v66p-->.

## Lists

- Import of .docx files
- Import of Google Docs through .docx
  - Suggestions kept as tracked changes
  - Comments kept as comments<!--ins pxwn-->
  - Replies kept too<!--/pxwn-->
- A sample file to try it on

1. Write the importer
2. Review it with security
3. Ship the beta<!--ins n5vp--> to twenty teams<!--/n5vp-->

- [ ] Draft the release notes
- [x] Check the sample file

### Paste source

- Ship to the pilot teams
  - Collect their notes
- Write the release notes

### Paste target

- Plan the beta
- Plan the launch

## Caret

- First item, to indent with Tab
- Second item, to indent and outdent
- Third item, to indent and outdent

## Fruit

Fruit for the week:
- apples and pears
- cherries

## Split

Bo broke this paragraph here <!--split fhh5-->

and this is the second half.

## Outdent

- Alpha
  - Beta
  - <!--del k9w9 Gamma-->

## Owners

| Milestone | Owner | Date |
| --- | --- | --- |
| Security review | Ada | March 20 |
| Beta | Bo | April <!--sub ctbw 6-->3<!--/ctbw--> |
| Launch | Bo | <!--cmt vms5-->April 15<!--/vms5--> |

## Roadmap

| Quarter | Theme | Lead |
| --- | --- | --- |
| Q1 | Review | Ada |
| Q2 | Sync | Bo |
| Q3 | Quarto | <!--sub j2kt Ada-->Bo<!--/j2kt--> |
| Q4 | Word | Ada |
| Q5 | Chat | Bo |
| Q6 | Agents | Ada |

A paragraph under the Roadmap table: the table is dragged past the Picture section, to the gap above “Third block to drag”.

## Picture

<!--sub xrhv ![A pencil sketch of the red caret](sketch.png)-->

<img src="sketch.png" alt="A pencil sketch of the red caret" width="435">
<!--/xrhv-->

<img src="sketch.png" alt="A pencil sketch, resized" width="320">

## Blocks

First block to drag, a paragraph.

Second block to drag, a paragraph.

Third block to drag, a paragraph.

## Copy out

The **bold** word, some `inline code`, and a plan that Bo changed<!--ins z6qk--> twice<!--/z6qk-->. The formula $a^2 + b^2 = c^2$ sits in the line, and this one stands alone:

$$ E = mc^2 $$

- First item
  - Nested item
- [ ] A checklist item

| Left | Centered | Right |
| :--- | :---: | ---: |
| a | b | c |

> A quote, and a line of code under it.

```js
const total = items.length;
```

A line that breaks here<br>and goes on, a <x>made-up tag</x> around two words, and the key <kbd>Esc</kbd>.

![A pencil sketch](sketch.png)

## Callout

- Paste target, an item of a list

Copy these three lines, the first with its two spaces, and paste them at the end of the item above:

```text
  ::: {.callout-tip}
A tip, with a lazy line.
  :::
```

## Spelling

The word Zorblax is in no dictionary. This sentence has a error in it.

## Long selection

A selection in this section runs over many blocks, so that the window has to scroll while it is made.

First of the long paragraphs. It says very little, and it says it at some length, so that each paragraph is a block of its own and a selection has to cross every one of them without leaving any behind.

- A list in the middle of the long text
- With three items
- So that it is not only paragraphs

Second of the long paragraphs. A little more, about the same, and nothing in it matters.

> A quote in the long text, which a selection crosses as well.

Third of the long paragraphs. It is here to be crossed, and for no other reason, and it ends here.

| One | Two |
| --- | --- |
| Cell | Cell |

![The sketch again, in the long selection](sketch.png)

```js
const crossed = true;
```

Fourth of the long paragraphs. Nothing here either, and the window keeps scrolling past it.

Fifth of the long paragraphs. The same again, to make the section tall enough that the selection goes off the screen.

Sixth of the long paragraphs. The same again, once more.

Seventh of the long paragraphs. The last.

## Pictures

Ten pictures, each in its own file, to scroll past while they load.

![Picture 1](pictures/picture-01.png)

![Picture 2](pictures/picture-02.png)

![Picture 3](pictures/picture-03.png)

A paragraph between the pictures, short.

![Picture 4](pictures/picture-04.png)

![Picture 5, narrow](pictures/picture-05.png)

<img src="pictures/picture-06.png" alt="Picture 6, at 320 wide" width="320">

![Picture 7](pictures/picture-07.png)

A second short paragraph between the pictures.

![Picture 8, narrow](pictures/picture-08.png)

![Picture 9, wider than the column](pictures/picture-09.png)

![Picture 10](pictures/picture-10.png)

## Print

This section is for the print step. The list below is long, and its nested items run over most of a page, so that a page break falls inside it.

- The plan for the beta, with its steps under it:
  - Write the importer for .docx files
  - Read Google Docs through their .docx export
  - Keep suggestions as tracked changes
  - Keep comments as comments, with their replies
  - Read the authors' names from the file
  - Map each author to a person in the ledger
  - Keep the dates of every change
  - Keep the formatting changes that Word tracks
  - Show a progress bar for big files
  - Write the ledger at the end, in one piece
  - Test the importer on twenty real files
  - Fix what those twenty files show
  - Review the importer with the security team
  - Write the help page for importing
  - Ship it to the pilot teams
  - Collect their notes for a week
  - Fix the three worst of their problems
  - Ship it to everyone
- The plan for the launch, which is short:
  - Write the release notes
  - Tell the pilot teams first

> A quote that holds a list:
>
> - its first item
> - its second item

After fixing the office’s affluent waffle, the first flight left on time, and nobody noticed the button. The letters fi, fl, ff, ft, ti and tt in this sentence are the ones that a PDF can write as one glyph. Search the PDF for “office”, “affluent” and “waffle” to see them found.

## The end

Last paragraph of the document. An empty paragraph follows it, which should not make a blank last page when the document is printed.

&nbsp;

<!-- redlines
# If git shows a merge conflict in this block, keep both sides. The order of entries doesn't matter.
version: 1
tracking: everyone
view: redlines
people:
  ada: {name: Ada}
  bo: {name: Bo}
  claude-ada: {name: Claude, agent: true, for: ada}
  cy: {name: Cy}
marks:
  jmcc: {by: ada, at: 2026-11-29T09:00Z}
  qjjs: {by: ada, at: 2026-11-29T09:00Z, note: The date moved}
  sqst: {by: bo, at: 2026-11-29T09:01Z}
  r5h9: {by: bo, at: 2026-11-29T09:01Z}
  d4js: {by: bo, at: 2026-11-29T09:01Z}
  cv4m: {by: bo, at: 2026-11-29T11:05Z, note: "Cut: the sentence says nothing"}
  v66p: {by: ada, at: 2026-11-29T09:02Z}
  pxwn: {by: bo, at: 2026-11-29T09:03Z}
  n5vp: {by: ada, at: 2026-11-29T09:03Z}
  fhh5: {by: bo, at: 2026-11-29T09:04Z}
  k9w9: {by: bo, at: 2026-11-29T09:04Z}
  ctbw: {by: ada, at: 2026-11-29T09:05Z}
  j2kt: {by: ada, at: 2026-11-29T09:05Z}
  xrhv: {by: bo, at: 2026-11-29T09:06Z}
  z6qk: {by: bo, at: 2026-11-29T09:06Z}
comments:
  jw53:
    by: bo
    at: 2026-11-29T09:10Z
    quote: |-
      after the security review
    text: |-
      Is the review done by then?
  w8b7:
    by: cy
    at: 2026-11-29T09:11Z
    replies:
      - id: jkhv
        by: cy
        at: 2026-11-29T09:12Z
        text: |-
          And a reply of my own, to edit or delete.
    quote: |-
      this sentence carries your own comment, with your own reply under it
    text: |-
      My own comment: edit it, then delete it.
  dx34:
    by: cy
    at: 2026-11-29T09:13Z
    replies:
      - id: whq8
        by: bo
        at: 2026-11-29T09:14Z
        text: |-
          Bo's reply: deleting the comment asks first, since I replied.
    quote: |-
      This one carries your comment, and Bo has replied to it.
    text: |-
      My comment that Bo replied to.
  gm5k:
    by: bo
    at: 2026-11-29T09:15Z
    replies:
      - id: ww7d
        by: ada
        at: 2026-11-29T09:16Z
        text: |-
          Ada's reply. Neither of these is yours, so neither has a menu.
    quote: |-
      This one carries Bo's comment, with a reply by Ada.
    text: |-
      Bo's comment.
  mszf:
    by: ada
    at: 2026-11-29T09:20Z
    replies:
      - id: pfx4
        by: bo
        at: 2026-11-29T09:21Z
        text: |-
          One pass is right. Two passes doubled the time on the big files.
      - id: x7fj
        by: claude-ada
        at: 2026-11-29T09:22Z
        text: |-
          The importer reads the file once. The second pass only checks the ledger it wrote.
    quote: |-
      the importer reads a file in one pass
    text: |-
      Is one pass enough for a file with tracked changes inside tables? Word writes a table's changes after the table, in some versions, and then the importer would have to look back. We saw this in the files from the pilot. If it happens, the ledger is written before the table's changes are read, and they are lost.
  t5z5:
    by: bo
    at: 2026-11-29T09:23Z
    replies:
      - id: tp7h
        by: ada
        at: 2026-11-29T09:24Z
        text: |-
          Every one, with its author and date.
    quote: |-
      keeps every tracked change
    text: |-
      Even the formatting changes?
  b7t9:
    by: cy
    at: 2026-11-29T09:25Z
    quote: |-
      every comment
    text: |-
      And the replies.
  znxq:
    by: ada
    at: 2026-11-29T09:26Z
    quote: |-
      writes the ledger last
    text: |-
      So a crash halfway writes no ledger at all.
  dfmc:
    by: bo
    at: 2026-11-29T09:27Z
    replies:
      - id: q8c2
        by: ada
        at: 2026-11-29T09:28Z
        text: |-
          It loses the ledger, though.
      - id: tb4c
        by: bo
        at: 2026-11-29T09:29Z
        text: |-
          The text is kept, and that is what matters most.
    quote: |-
      a file cut short loses nothing that came before
    text: |-
      Is that true for the ledger too?
  rnr9:
    by: ada
    at: 2026-11-29T11:05Z
    quote: |-
      The old wording was hard to follow.
    text: |-
      Ada's comment on the sentence Bo is cutting. Accept his deletion and see what this card says.
  hq3z:
    by: bo
    at: 2026-11-29T09:31Z
    quote: |-
      Bo commented on her new words
    text: |-
      Reject Ada's insertion and see what this card says.
  vms5:
    by: bo
    at: 2026-11-29T09:33Z
    quote: |-
      April 15
    text: |-
      Is this date firm?
  h5x8:
    by: bo
    at: 2026-11-29T09:32Z
    quote: |-
      A sentence that is no longer in the document.
    text: |-
      This thread has lost its text altogether, so it sits at the end of the document.
-->
