# The demo

*The demo, about 15 minutes in four parts, written down so that every build is checked against it. The agents part is the demo Stephan approved in the v0.2 design ([the spec's "The demo"](../superpowers/specs/2026-11-04-v0.2-design.md#the-demo)); the other three came with #1606. Where the app does something differently now, a note under the step says so.*

The audience is someone building products at OpenAI or Anthropic. The demo works when it runs on the
presenter's Mac, from an installed release build, start to finish, twice in a row.

| Part | What | Time |
| ---- | ---- | ---- |
| 1 | The idea: the website | 3 min |
| 2 | The tour: [tour.md](tour.md) and [tour.qmd](tour.qmd) | 5 min |
| 3 | How it is built: three slides | 3 min |
| 4 | Agents on the code: [line-endings.md](line-endings.md) | 4 min |

## Before it

- Claude Code updated and signed in, and Codex installed and signed in.
- A checkout of this repository, with this folder in it. Put it back as it was before every run (see
  "After it").
- **Let Redlines read the project.** The first time an agent is mentioned in a folder, Redlines asks
  what it may read there, once, and the answer holds for every agent (Claude and Codex are not asked
  apart). Either answer it in a rehearsal in the checkout, or set Preferences › Agents › Agents may
  read to Its project (the git repository), which asks nothing, so that the demo itself never stops
  for a question.
- One rehearsal of all four parts in that checkout.
- Finder open on `docs/demo`, for Quick Look; Word installed, for the round trip.

## Part 1: the idea (the website, 3 minutes)

Open redlines.md in the browser.

1. **The big idea.** Scroll the first screen. *Say:* "People and AI now write in the same documents,
   and they need one format to share: changes and comments that live in the file, so that any editor,
   any agent and git can read them."
2. **The editor on the page.** Make an edit in the hero editor, accept it, reject another. *Say:*
   "This is the real editor, running in the page."
3. **The comparison.** Scroll to the comparison with other tools and read the first four rows: tracked
   changes stored in the Markdown file, changes and comments that merge in git, AI agents that suggest
   changes in their own name, and Quarto files to Word with tracked changes. *Say:* "The tools you know
   have tracked changes, but not in a plain file, and not for an agent. Only here is the change in the
   file, so a pull request can carry it." Then the rows the others share, to show Redlines is not
   missing the basics.

## Part 2: the tour (5 minutes)

Open `docs/demo/tour.md` from Finder or with ⌘O. Its sidebar (⌃⌘S) shows the folder it is in.

1. **Two people's changes.** The document is a launch plan that Ada wrote and Bo went through. *Say:*
   "Every color is a person. These are Ada's, these are Bo's, and this one is Claude's, in Ada's name."
   Hover a change to show its card, with who and when. Switch the view (View button) between Redlines,
   Clean and Plain, and say what each is for.
2. **A comment with replies.** Click the margin note on "We keep every edit." *Say:* "Bo asked, Ada
   answered, and Claude added a line. The whole thread is in the file too."
3. **Edit it yourself.** Turn on Track Changes (the pen at the top right, or ⇧⌘E), change a word, and
   add a comment with ⌥⌘M, posted with ⌘↩. *Say:* "My change is mine, in my color."
4. **Accept and reject.** In §3, accept Bo's change and reject Ada's, from the card, or in order with
   Review › Review Changes. *Say:* "The change is decided and the marks are gone from the file. Git keeps what it was."
5. **The round trip to Word.** In `tour.md`, File › Export to Word…, saved next to it, and open
   it in Word: the same changes and comments, with their authors. Make a change in Word, save, and
   choose File › Open .docx… in Redlines. *Say:* "Reviewers who live in Word are still in the
   conversation."
6. **Quick Look.** In Finder, select `tour.md` and press Space. *Say:* "Anyone can see the document
   with its changes, even without the app."
7. **A Quarto page.** Open `tour.qmd` in the sidebar. *Say:* "A companion page in Quarto. Callouts are
   boxes, columns are columns, `@fig-flow` is a link, and the citations come from `tour.bib`, the
   page's own bibliography. Changes work in all of it." Make one tracked edit in a callout.

## Part 3: how it is built (3 slides, 3 minutes)

The coordinator makes the slides. Each is one minute:

1. **The idea behind it.** The format: changes and comments as plain text in the Markdown file, so
   that people, agents and git share one document.
2. **The stack and why.** What was chosen for the editor, the app and the agents, and what each
   choice buys.
3. **The workflow.** How the project is built with agents: lanes, pull requests that are reviewed
   and checked, and a Test Drive on every build, designed and refined together.

## Part 4: agents on the code (4 minutes)

Open [line-endings.md](line-endings.md): a design doc in a code repository. It renders as it should:
headings, tables, code with quiet syntax colors, images. They should be able to picture it as a pane
in Claude or Codex.

> Now: the doc is `docs/demo/line-endings.md`, opened from Finder or with ⌘O.

1. **Edit and comment.** Turn on Track Changes, make an edit, leave a comment. Bold something from
   the keyboard.

   > Now: Track Changes is the pen at the top right, or ⇧⌘E. A comment is ⌥⌘M on a selection,
   > posted with ⌘↩. Bold is ⌘B, and with Track Changes on it is a tracked change too.

2. **Ask an agent.** Write "@Claude does the importer handle CRLF? If not, fix this section." A
   status line shows what Claude is doing ("Searching the importer", "Editing §3"). Then a reply
   of a few words appears in the thread ("CRLF handled in importer.ts:42. Fixed §3."), and a
   tracked change in Claude's color appears in the doc. Click `importer.ts:42` in the reply, and
   that file opens at that line. Accept the change. Then do the same with @Codex.

   > Now: write the comment on a sentence of §3, "How the editor does it". Typing `@Cl` opens the
   > list of agents, and Return picks Claude. The repository has no `importer.ts`: the importer is
   > `loadFile`, and the true answer cites `packages/editor/src/line-breaks.ts:169`, where it splits
   > the file at CRLF, CR and LF. The importer handles CRLF, so the agent's change makes §3 say
   > where, rather than fixing it. The cited file opens in a new window, in Plain, at that line.
   > Accept the change from its card (hover it or click it), or from Review › Review Changes.

## After it

Put `docs/demo` back as it was, so that the next run starts from the same documents:

```sh
# either
git restore --source=HEAD -- docs/demo
# or, which also removes what a run added (a .docx, a copy)
docs/demo/reset.sh
```

## The journey

Part 4 runs as a journey in WebKit, `apps/desktop/journeys/tests/demo.spec.ts`, with the
development page's scripted Claude and Codex (`apps/desktop/src/dev-agents.ts`, `?demo`) in place of
the real agents. They answer as the real ones should, and `apps/desktop/src/demo.node.test.ts`
holds that answer to this repository's code. The journey takes a screenshot at each step, and fails
when a step refuses (a notice other than Track Changes' own), asks (a question, an alert or a
sheet), flickers (the status line shown more than once in a run) or shows raw markup.

It runs on every Epic's branch and before every Test Drive, in all four looks. From the root of a
checkout, the demo alone (it is tagged `@demo`):

```sh
pnpm journeys -g @demo                         # the light look
JOURNEYS_PROJECTS=all pnpm journeys -g @demo   # all four looks
```

The scripted agents hold each status line until the journey has seen it, so a busy machine can't
make it miss one; every wait is for the page's state, never for a time.

Step 1 is the website's, which its own checks cover (`website/`, `npm run test:e2e`). What the
journey can't show, the real agents and the installed build, is the Test Drive's first section.
