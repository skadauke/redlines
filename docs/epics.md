# Closing an Epic

An Epic is done when `scripts/epic-close.mjs` says so (#1858). It holds every closing step in one
list, and each step proves itself: where a script can look, it looks; where only a person or an
agent can judge, it wants a link to what was seen. Nothing takes a tick on someone's word.

Epic #1563's issue was closed from memory, with its Test Drive unpublished, the journeys run in one
look of four and most of the clean-up still to do. The steps were written down, but in five places,
and nobody went through all of them. This list replaces those five, and the postmortem issue's
checklist is printed from it.

## Running it

From a checkout, with `gh` signed in (Node 24, no install):

```sh
node scripts/epic-close.mjs <epic>            # what is done, with its proof, and what is left
node scripts/epic-close.mjs <epic> --json     # the Epic's state, for the Epic page
node scripts/epic-close.mjs <epic> --checklist
```

It exits 1 while any step isn't done. The list itself is `--checklist` (or `STEPS` in the script);
it isn't copied here, so that it is written in one place.

**Proving a step that a person judges** (the opening sweep, the docs sweep, the matrix, the Quick
Look check, the look review, the Test Drive walk and page, the tidying, the memory, the
postmortem's findings, rules and scorecard row):

```sh
node scripts/epic-close.mjs <epic> --prove walk <link> --note "26 of 29 steps; 3.6 can't be driven"
node scripts/epic-close.mjs <epic> --prove test-drive <link> --file <the page's source>
node scripts/epic-close.mjs <epic> --waits walk "the Test Drive needs the Mac's screen for 20 minutes"
```

- The proof is a comment on the Epic's issue, with its data in an HTML comment. Only comments by the
  repository's owner are read: anyone else's that looks like a proof is ignored.
- A link into the repository must lead somewhere (an issue, a comment, a pull request, a run, a
  file); a docs or matrix proof that is a pull request into the Epic counts once it has merged.
- The Quick Look check and the look review are seen at a commit, which the one who saw them says:
  `--sha <commit>`, or the clean checkout `--prove` runs in. The script never fills in the Epic's
  head for them, and GitHub must know the commit. A proof of other code doesn't count, unless only
  inert files (below) changed since.
- A proof is dated by its comment's last edit: an old comment edited later counts from the edit.
- The walk and the Test Drive page count only when written after the test build; the page's source
  must name the build's commit, as its build tag does.
- `--waits` says that a step waits on Stephan, and what for. A later `--prove` of the step replaces
  it.

**Recording the journeys:** run every journey in all four looks on the dev Mac, in a clean checkout
of the finished code, then record the run there:

```sh
JOURNEYS_PROJECTS=all pnpm journeys
node scripts/epic-close.mjs <epic> --record journeys
```

It reads Playwright's report (`apps/desktop/journeys/test-results/results.json`, or `--report` inside
the same checkout's `apps/desktop/journeys`) and the checkout's commit. It holds the report against
the suite's own list at that commit (`playwright test --list` with every look, as a sweep runs it,
without `@long`), journey by journey and look by look. It refuses:

- a checkout with uncommitted changes, or a report older than the commit;
- a partial run: a journey of the list absent from the report (a `-g`, a spec file, a look left
  out, a run cut short) or skipped.

The proof records how many journeys were listed and how many passed, passed on a second try,
failed, were skipped or were absent, and the step is done only when every listed journey passed in
all four looks. A journeys proof without these counts is none.

**What the script reads for itself** is read on GitHub each time, never taken from a comment:

- the test build counts only when its signing, notarizing and checking steps ran (a dispatch
  without the release secrets passes, unsigned, and isn't one);
- the postmortem counts only as the workflow's own issue, with the scorecard's numbers in it;
- main is green only from runs that finished in the 24 hours after the merge, at least one;
- a read that fails leaves its step "not seen", never done.

**Writing and closing:** `--write` writes the list, ticked from the proofs, into the postmortem
issue, between `<!-- epic-close:list -->` and its end mark. `--close` closes the Epic's issue (with
the whole list and its proofs as the last comment), its milestone and the postmortem, and does
nothing while any step isn't done. Nothing else ticks a box or closes the Epic: not the postmortem
workflow, and not a coordinator. `--dry-run` prints what either would send.

## The order of the steps

Each step names the steps that come before it. Until the final PR merges, a step whose steps before
it aren't all done is "later", whatever it would be on its own: at the Epic's opening its head is
main's commit, and a full run or the budgets of that commit say nothing about the Epic's code.
Once the final PR has merged the code stands, and each step is what it is.

A run or a proof at a commit before the head counts as the head's when GitHub's comparison shows
only inert files changed between them: `docs/`, `website/`, the size budgets (which the final PR's
own checks hold at its head), the Markdown at the root and the READMEs. Not every `.md`: the
sample document is drawn by the journeys, and the skill's text is tested.

## Every hour, by itself

While an Epic is open, the check runs every hour on the dev Mac, whatever a chat is doing:

```sh
scripts/epic-close-hourly.sh <epic>
```

It runs the check with `--hourly`, which is `--write` and `--close` and two more things:

- **The Epic page's data**, the `--json` state, goes to `epic-close.json` in the coordinator's
  ledger of the Epic (the folder under the main checkout's `.superpowers/sdd/` whose `epic.txt`
  holds the Epic's number, or `--ledger`).
- **It wakes the coordinator** when a step is missing and nothing is working on it, and says once
  what waits on Stephan (`epic-close-said.json` remembers what was said). Both are appended to
  `epic-close-wake.md` in the ledger. A step that is under way (a run in progress, a lane that
  pushed in the last 90 minutes), that waits (on main's 24 hours, on Stephan), or that comes later
  wakes no one.

To schedule it (nothing installs this for you), one line of `crontab -e`:

```
23 * * * * EPIC_CLOSE_LOG=<ledger>/epic-close.log <checkout>/scripts/epic-close-hourly.sh <epic>
```

The script adds Homebrew's folders to the schedule's bare PATH. It needs `gh auth token` to work
from the schedule: if it doesn't there, run the same command from a scheduled task of the Claude
app instead, which runs in the signed-in session. Remove the line when the Epic is closed.

The coordinator keeps one watcher on the wake file, which returns when it grows:

```sh
f=<ledger>/epic-close-wake.md; n=$(wc -c < "$f" 2>/dev/null || echo 0)
until [ "$(wc -c < "$f" 2>/dev/null || echo 0)" -gt "$n" ]; do sleep 60; done; tail -n 40 "$f"
```

## The Epic page's data

`--json` prints the Epic's state; the hourly run writes the same to `epic-close.json`. The page
(#1897) is built from it, and nothing on it is typed by hand.

| Field | What it is |
| --- | --- |
| `schemaVersion` | The shape's version, now 1: a page checks it, and a renamed field raises it |
| `epic`, `title`, `url`, `open`, `repo`, `branch` | The Epic's issue and its branch, `epic/<n>`; `open` is null when the issue couldn't be read |
| `generatedAt` | When the state was read |
| `head` | The finished code the steps are judged on: the final PR's head, else the branch's |
| `done`, `stepsDone`, `stepsTotal` | Whether every closing step is done, and how many are |
| `milestone`, `finalPr`, `postmortem` | Each with its number or title, link and state; null when there is none yet |
| `scope` | Every issue of the milestone, but the Epic's and the postmortem: `number`, `title`, `url`, `state`, `lane`, `size` and `risk` (its `Size:` line, #1824), `needsStephan`, and the pull requests that name it (`prs`: `number`, `url`, `state`, `draft`, and `fixes`, whether it closes the issue or is only "Part of" it) |
| `scopeCounts` | How many issues are in each state |
| `lanes` | Each lane: `id`, `name`, `model`, the scope's `issues` in its row of the Epic's table, its `open` pull requests, how many `merged`, what it does `now`, and `lastActive` |
| `steps` | Every closing step in order: `id`, `phase` and `phaseTitle`, `title`, `kind` (`looks` or `seen`), what it `wants`, its `state`, and its `proof` and `link`, or what is `missing` and what it `waitsOn` (`time` or `stephan`). A `later` step's `missing` names the steps it waits for: ``after `scope` `` |
| `lastFullRun` | The newest full CI run: `sha`, `state`, `url`, `at`, and whether it is `ofHead` |
| `needsStephan` | What waits on Stephan: the milestone's open issues labelled `needs-stephan`, the ledger's `needs-stephan.md` lines, and the steps that wait on him |
| `usage` | The last line of the ledger's `usage.txt`, which the coordinator writes; null without it |
| `ledger` | The ledger's lines as they are: `lanePrs` (`lanes.md`), `fixes` (`fixes.md`), `needsStephan` |
| `warnings` | What couldn't be read from GitHub this time; the steps it decides say "not seen". When the ground itself (the Epic's issue, milestone or pull requests) couldn't be read, its error comes first and every step is "not seen": the state is still printed and written, so the page shows `generatedAt` and why |

**An issue's state:**

- `waiting`: open, and no open pull request names it.
- `in a lane`: an open draft names it, and no review has read it yet.
- `in review`: an open pull request names it, and a review has read it (the ledger's `reviews/`
  has its file) or it is marked ready.
- `merged on the Epic`: fixed by a merged lane PR (`Fixes #N`), and the final PR hasn't merged.
- `on main`: closed, fixed by a merged lane PR, after the final PR merged.
- `closed`: closed as not planned or a duplicate, and no lane PR fixes it.
- `without a PR`: labelled `fixed-on-epic`, or closed as done, and no merged lane PR fixes it. A
  label or a close is no proof, so the scope isn't done while one is: name the PR with
  `Fixes #N`, close it as not planned, or move it out of the milestone with a comment.

**A step's state:**

- `done`, with its proof.
- `missing`: not done, and nothing works on it.
- `running`: under way.
- `waiting`: on time or on Stephan.
- `unseen`: what decides it couldn't be read.
- `later`: steps before it aren't done.

**What a lane does now** is its open pull requests, else the next issue of its row that waits, else
"what is left waits on Stephan" or "its queue is done". It last did something at the newest of its
pull requests' changes and of the commits on its branches on the Mac that the Epic's branch doesn't
have.

## What it doesn't see

- Work no one has pushed or committed: a lane busy on its first change shows nothing yet.
- Whether what a link shows is enough: a proof's link is taken for what it says. It is checked to
  exist, to be the owner's, and to be of the right code and time, not read.
- Runs on GitHub's own Macs for the journeys: only a run recorded from the dev Mac counts, as the
  rules say.
- A proof typed by hand in the owner's name: every proof is an owner's comment, and the owner's
  account is trusted. `--record` and `--prove` check what they can before they write; a comment
  written without them is checked only for its fields.
- Weekly usage: only what the coordinator writes to `usage.txt`.
- Clean-up anywhere but the Mac it runs on, and anything there but worktrees, branches, reviewers'
  refs (`refs/rv/`) and processes. Scratch folders, the package store and sessions are a proof.
- A full CI run of an earlier commit counts only when it was dispatched on the Epic's branch;
  a scheduled run counts by the `ci-full` status of the head.
- A lane branch on GitHub is kept, by design, while an open pull request of ours comes from it.
