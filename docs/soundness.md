# How an edit is checked before it is written

For contributors who are new to the format. [hardening.md](hardening.md) says what the format is
built to hold, what holds each property and what is known not to hold; this page is the walk that
comes before it: what happens to one tracked edit, from the key to the file, what each step checks
and what it doesn't, and what you run to show that a change loosens nothing. The page for readers
is on the website, at `/sound/` (`website/src/app/sound/page.tsx`).

## The walk of one edit

1. **The fine write.** `trackedEdits` (`packages/format/src/track.ts`) writes the edit as marks at
   the grain it was made: an insertion, a deletion or a substitution around the words that
   changed, placed by the rules of [format.md §3](format.md#3-where-markers-go) (no marker at a
   line start, §3.2; block breaks, splits and joins, §3.4; atomic content, §3.5; tables, §3.7).
   What it checks:
   - `selfCheck`, its last check, compares the newest view with the edit made to the newest view
     (up to white space that Markdown ignores; letters and digits, and where the edit takes no
     line break away, where the line breaks fall among them: hardening.md, *What isn't held*), and
     the original view with the file's.
   - In some places `readsOtherMicromark` reads the stretch of the written file with micromark
     against its newest view (one reading, not every order).
   - Beside delimiters and other people's marks (#265, #1926 and the others in hardening.md's
     delimiters bullet), `ordersReadNear` (`widen.ts`) reads the paragraph in every order of
     deciding its marks, at most `MOST_NEAR_MARKS = 4` marks and `MOST_STATES = 100` states; past
     either, the answer is `unread`, and the unit is replaced.

   The fine write never accepts or rejects what it wrote.
2. **The widen.** Where the fine write is refused with a refusal of the `widen` tier
   (`refusals.ts`), or one of the reads above finds that it reads otherwise, the edit is made on
   the newest view, as Track Changes off would make it, and `widen`
   (`packages/format/src/widen.ts`, through `edits-widen.ts`) writes it as one substitution of the
   smallest unit that holds it: a paragraph, a heading, a list item, a list, a quote, a code block,
   a table ([format.md §3.12](format.md#312-widened-replacements)). The units are tried from the
   smallest up (`tryRung`). Other people's pending marks in the unit stay in the substitution's
   old text, in their names.
3. **The gate.** Each rung is kept only if it passes `failure()` in `widen.ts`. The file is read
   with the substitution pending, and:
   - its warnings (a marker at a line start, an unclosed mark, a missing ledger entry, and the
     others listed there) must not grow;
   - its newest view must be the text intended;
   - where the shape of its top-level blocks differs from the intended text's, the difference
     must be one the file already had, and then micromark must read no new run otherwise than the
     newest view (`shapeDifferences`, `readTokens`); where the shapes agree, micromark is not run;
   - its original view must be the file's;
   - accepting the substitution must give the intended text, and rejecting it must not be refused.

   The gate decides only the substitution, not the marks in its old text in every order: that is
   what the tests are for.
4. **Ask, don't refuse.** Where no unit passes, `widen` throws `Untrackable`, and the editor asks
   whether to make the edit without tracking ([format.md §3.13](format.md#313-untracked-edits));
   an agent or the command line, which can't be asked, is told why. The one refusal kept on purpose
   is the guard over another person's mark that ends at the unit's edge (`touchingOthers`, #107;
   the paragraph *The guard* under [hardening.md, *What isn't held*](hardening.md#what-isnt-held)).
   Don't add a refusal: `refusals.node.test.ts` fails on a refusing place with no tier in
   `refusals.ts`.

## What the tests hold

5. **Every order of decisions, within bounds.** The oracle is `packages/format/src/oracle.ts`.
   `expectSound` decides every mark of a file in every order it can be decided in (a decision that
   would hide another change is refused until its neighbour is decided, format §2.1, §3.4) and
   holds that the orders that make the same decisions end in one text, and that none gets stuck; `expectEveryOrderRead` holds that
   every file on the way reads, by micromark 4.0.2 with GFM
   ([format.md §12](format.md#12-conformance)), as its newest view does; `expectWidened` holds a
   widened write to that and to giving the file back when it is rejected. These walk every order
   with no bound, so the suites that call them keep their documents small. The editor's walks
   (`decisionProblems` in `packages/editor/src/blocks/script.ts`) walk every order of a file of at
   most `DECISION_LIMIT = 6` marks and 800 characters, and sample orders (seeded) in a larger one.
   Not every suite is judged by micromark: `join-random` is not, and `ordersDifferNear` compares
   the states exactly (hardening.md, *The random suites*). Two arguments are written as proofs,
   marks apart ([format.md §2.6](format.md#26-format-changes)) and cells apart (§3.7); everything
   else is tested ([hardening.md, *The written rules*](hardening.md#the-written-rules-and-the-proofs-that-exist)).
6. **The random suites.** Seeded generators (`random-docs.ts`) draw documents with other people's
   insertions, deletions, substitutions, comments and highlights, and the `*-random`, widen and walk
   suites edit them and hold the results to the oracle
   ([hardening.md, *The random suites*](hardening.md#the-random-suites-packagesformatsrc) and
   [*The block walks*](hardening.md#the-block-walks-packageseditorsrcblocks)). Each suite reads its
   draw count from `REDLINES_FUZZ` through `fuzzCount`; CI runs the defaults (some are 300 already,
   `widen-random`'s among them). Reviewers of a change to `track.ts`, `widen.ts` or the editor's
   keys run the suites that draw through it at 300.
7. **The differential.** A change to how an edit is written is run against its base on the same
   random documents, and every case where the two disagree is sorted: sound before and wrong after
   (which must be none), sound before and refused or asked after, wrong before and sound after, and
   so on. The reviewer's scripts are their own, not in the repository; the counts go in the pull
   request ([hardening.md, *Differential runs*](hardening.md#differential-runs-against-main)). A
   change that adds a writer and calls it nowhere can use `differential.node.test.ts` instead: its
   digest is worked out on the base, then the branch is run against it (no digest is kept in the
   repository, and without either variable the test is skipped).

## Commands

From the repository root, one test file per argument:

```sh
# The suites a widen or a key goes through, at 300 draws
REDLINES_FUZZ=300 pnpm exec vitest run --maxWorkers=1 packages/format/src/widen-random.test.ts
REDLINES_FUZZ=300 pnpm exec vitest run --maxWorkers=1 packages/format/src/list-widen.test.ts
REDLINES_FUZZ=300 pnpm exec vitest run --maxWorkers=1 packages/format/src/block-widen.test.ts
REDLINES_FUZZ=300 pnpm exec vitest run --maxWorkers=1 packages/format/src/format-apart.test.ts
REDLINES_FUZZ=300 pnpm exec vitest run --maxWorkers=1 packages/editor/src/blocks/open-leave.test.ts
REDLINES_FUZZ=300 pnpm exec vitest run --maxWorkers=1 packages/editor/src/blocks/walk.test.ts

# Every suite that reads REDLINES_FUZZ, on GitHub's runners (#586)
gh workflow run deep.yml --ref <branch> -f fuzz=300

# A failure again, from its seed, in a suite that reads REDLINES_SEED (hardening.md says which)
REDLINES_SEED=<n> pnpm exec vitest run packages/format/src/table-cols-random.test.ts

# The digest of a writer added and called nowhere: worked out on the base, then the branch run against it
REDLINES_DIGEST=print pnpm exec vitest run packages/format/src/differential.node.test.ts
REDLINES_DIFFERENTIAL_DIGEST=<digest> pnpm exec vitest run packages/format/src/differential.node.test.ts
```

The list of suites is `grep -rlE 'REDLINES_FUZZ|fuzzCount' packages apps plugins --include='*.test.ts'`.
Before adding a rule, read [hardening.md, *How to add a rule*](hardening.md#how-to-add-a-rule).
