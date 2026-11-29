# The demo

*The beta demo, written down so that every build is checked against it. The steps and their words are
the demo Stephan approved in the v0.2 design ([the spec's "The demo"](../superpowers/specs/2026-11-04-v0.2-design.md#the-demo)).
Where the app does something differently now, a note under the step says so.*

The audience is someone building products at OpenAI or Anthropic. The demo works when it runs on the
presenter's Mac, from an installed release build, start to finish, twice in a row.

## Before it

- Claude Code updated and signed in, and Codex installed and signed in.
- A checkout of this repository, with [line-endings.md](line-endings.md) in it: the design doc the
  demo opens.
- One rehearsal in that checkout. An agent asks once, the first time it is mentioned in a folder,
  what it may read there; the rehearsal answers it, so the demo itself never stops for a question.

## The steps

1. **The website** (redlines.md) argues that humans and AI need a shared document format.

2. **Open a design doc in a code repo.** It renders beautifully: headings, tables, code with quiet
   syntax colors, images. They should be able to picture it as a pane in Claude or Codex.

   > Now: the doc is `docs/demo/line-endings.md`, opened from Finder or with ⌘O. Its sidebar
   > (⌃⌘S) shows the repository it is in.

3. **Edit and comment.** Turn on Track Changes, make an edit, leave a comment. Bold something from
   the keyboard.

   > Now: Track Changes is the pen at the top right, or ⇧⌘E. A comment is ⌥⌘M on a selection,
   > posted with ⌘↩. Bold is ⌘B, and with Track Changes on it is a tracked change too.

4. **Ask an agent.** Write "@Claude does the importer handle CRLF? If not, fix this section." A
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

## The journey

Steps 2 to 4 run as a journey in WebKit, `apps/desktop/journeys/tests/demo.spec.ts`, with the
development page's scripted Claude and Codex (`apps/desktop/src/dev-agents.ts`, `?demo`) in place of
the real agents. They answer as the real ones should, and `apps/desktop/src/demo.node.test.ts`
holds that answer to this repository's code. The journey takes a screenshot at each step, and fails
when a step refuses (a notice other than Track Changes' own), asks (a question, an alert or a
sheet), flickers (the status line shown more than once in a run) or shows raw markup.

It runs on every Epic's branch and before every Test Drive, in all four looks. From the root of a
checkout, the demo alone (it is tagged `@demo`):

```sh
pnpm journeys -- -g @demo                         # the light look
JOURNEYS_PROJECTS=all pnpm journeys -- -g @demo   # all four looks
```

(The `--` keeps pnpm from reading `-g` as its own option.)

The scripted agents hold each status line until the journey has seen it, so a busy machine can't
make it miss one; every wait is for the page's state, never for a time.

Step 1 is the website's, which its own checks cover (`website/`, `npm run test:e2e`). What the
journey can't show, the real agents and the installed build, is the Test Drive's first section.
