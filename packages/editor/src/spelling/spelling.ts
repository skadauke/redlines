// Spelling and grammar, drawn by the editor (#1391). The host's checker gives the verdicts: the
// system's on the Mac (with grammar and the person's learned words), a bundled dictionary in the
// website's embed. The editor sends it the prose of the blocks in view (prose.ts), and draws what
// it finds as marks of its own: a red dotted line under a misspelled word, a blue one under a
// grammar mistake. Being decorations, they move with the text as it is edited and scrolled, which
// the browser's own underlines did not; the browser's check-while-typing is off wherever a checker
// is given (smart-typing.ts).
//
// The suggestions come with the verdict, for every word in view, so a right-click has them at once
// (`spellingAt`). The answers are kept by the text of the block, so scrolling back, or an edit in
// another block, asks nothing again. A word being typed isn't marked until the caret leaves it.
// Ignore Spelling is this editor's alone; Learn Spelling also asks the checker to keep the word.

import {
  type EditorState,
  type Extension,
  Facet,
  type Range as Ranged,
  StateEffect,
  StateField,
} from '@codemirror/state';
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
} from '@codemirror/view';
import type { SpellChecker, SpellingFlag, SpellingIssue } from '../api.ts';
import { docPos, proseUnits, type ProseUnit } from './prose.ts';

/** How long the editor waits after an edit before it asks, and after a scroll. */
export const AFTER_EDIT_MS = 400;
export const AFTER_SCROLL_MS = 120;
/** The most blocks one question carries. */
const MAX_UNITS = 60;
/** The most block texts whose answers are kept. */
const MAX_KEPT = 2000;
/** The longest block text a checker is sent, in UTF-16 units: a longer one is left unchecked. */
const MAX_TEXT = 20_000;

/** The answers kept for one editor: the checker's issues by the text of the block. */
export type SpellingCache = Map<string, readonly SpellingIssue[]>;

interface Marked {
  from: number;
  to: number;
  flag: SpellingFlag;
}

/** The flags of these blocks, in place of what they had. */
const setFlags = StateEffect.define<{
  blocks: readonly { from: number; to: number }[];
  marks: readonly Marked[];
}>({
  map: (value, changes) => ({
    blocks: value.blocks.map((b) => ({
      from: changes.mapPos(b.from, -1),
      to: changes.mapPos(b.to, 1),
    })),
    marks: value.marks
      .map((m) => ({ ...m, from: changes.mapPos(m.from, 1), to: changes.mapPos(m.to, -1) }))
      .filter((m) => m.from < m.to),
  }),
});
/** A word, or a grammar stretch, the person ignored or learned: never flagged again in this editor. */
const ignoreWord = StateEffect.define<string>();

function decorate(marks: readonly Marked[]): Ranged<Decoration>[] {
  return marks.map((m) =>
    Decoration.mark({
      class: m.flag.kind === 'spelling' ? 'rl-spelling' : 'rl-grammar',
      flag: m.flag,
    }).range(m.from, m.to),
  );
}

/** The words ignored or learned in this editor. */
const ignoredField = StateField.define<ReadonlySet<string>>({
  create: () => new Set(),
  update(words, tr) {
    let next: Set<string> | null = null;
    for (const effect of tr.effects) {
      if (effect.is(ignoreWord) && !words.has(effect.value)) {
        next ??= new Set(words);
        next.add(effect.value);
      }
    }
    return next ?? words;
  },
});

/** The words the person ignored or learned in this editor: never flagged, nor corrected as typed. */
export function ignoredWords(state: EditorState): ReadonlySet<string> {
  return state.field(ignoredField, false) ?? new Set();
}

/** The flags drawn: mapped through edits, and dropped where an edit touches them. */
const flagsField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(flags, tr) {
    let next = flags.map(tr.changes);
    if (tr.docChanged) {
      tr.changes.iterChangedRanges((_fromA, _toA, fromB, toB) => {
        next = next.update({
          filter: (from, to) => to < fromB || from > toB,
          filterFrom: fromB,
          filterTo: toB,
        });
      });
    }
    for (const effect of tr.effects) {
      if (effect.is(setFlags)) {
        for (const block of effect.value.blocks) {
          next = next.update({
            filter: (from, to) => to <= block.from || from >= block.to,
            filterFrom: block.from,
            filterTo: block.to,
          });
        }
        next = next.update({ add: decorate(effect.value.marks), sort: true });
      } else if (effect.is(ignoreWord)) {
        const word = effect.value;
        next = next.update({
          filter: (_from, _to, deco) => {
            const flag = (deco.spec as { flag?: SpellingFlag }).flag;
            return flag?.word !== word;
          },
        });
      }
    }
    return next;
  },
});

/**
 * Where the person is typing a word: the caret right after the text typed, while it stays there.
 * The word there isn't marked until the caret leaves it, as the Mac marks a word only once it is
 * ended.
 */
const typingField = StateField.define<number | null>({
  create: () => null,
  update(at, tr) {
    const { main } = tr.state.selection;
    if (tr.docChanged && tr.isUserEvent('input') && main.empty) return main.head;
    if (at === null) return null;
    const mapped = tr.changes.mapPos(at);
    return main.empty && main.head === mapped ? mapped : null;
  },
});

/** The flags as drawn: all of them but the one at the word being typed. */
const drawnFlags = EditorView.decorations.compute([flagsField, typingField], (state) => {
  const flags = state.field(flagsField);
  const at = state.field(typingField);
  if (at === null) return flags;
  return flags.update({
    filter: (from, to, deco) =>
      !(from <= at && at <= to && (deco.spec as { flag?: SpellingFlag }).flag?.kind === 'spelling'),
    filterFrom: at,
    filterTo: at,
  });
});

/** The marks of a block from the checker's issues: in the document, without the ignored words. */
function marksOf(
  unit: ProseUnit,
  issues: readonly SpellingIssue[],
  ignored: ReadonlySet<string>,
): Marked[] {
  const marks: Marked[] = [];
  for (const issue of issues) {
    if (!(issue.from >= 0 && issue.to > issue.from && issue.to <= unit.text.length)) continue;
    const word = unit.text.slice(issue.from, issue.to);
    if (ignored.has(word)) continue;
    const from = docPos(unit, issue.from, 1);
    const to = docPos(unit, issue.to, -1);
    if (from === null || to === null || to <= from) continue;
    marks.push({
      from,
      to,
      flag: {
        kind: issue.kind,
        word,
        suggestions: issue.suggestions.filter((s) => s && s !== word).slice(0, 8),
        ...(issue.message ? { message: issue.message } : {}),
      },
    });
  }
  return marks;
}

/** Keeps `issues` for `text`, forgetting the oldest once there are too many. */
function keep(cache: SpellingCache, text: string, issues: readonly SpellingIssue[]): void {
  cache.delete(text);
  cache.set(text, issues);
  if (cache.size > MAX_KEPT) {
    const oldest = cache.keys().next();
    if (!oldest.done) cache.delete(oldest.value);
  }
}

/**
 * Asks the checker about the blocks in view, after a pause, and draws the answers. Also exported
 * for the tests, which have no layout: `check(view, from, to)` asks about the blocks of a range.
 */
class SpellingPlugin {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private destroyed = false;
  readonly view: EditorView;
  readonly checker: SpellChecker;
  readonly cache: SpellingCache;

  constructor(view: EditorView) {
    this.view = view;
    const config = view.state.facet(configFacet);
    this.checker = config?.checker ?? { check: (texts) => Promise.resolve(texts.map(() => [])) };
    this.cache = config?.cache ?? new Map<string, readonly SpellingIssue[]>();
    this.schedule(0);
  }

  update(update: ViewUpdate): void {
    if (update.docChanged) this.schedule(AFTER_EDIT_MS);
    else if (update.viewportChanged) this.schedule(AFTER_SCROLL_MS);
  }

  private schedule(ms: number): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      const { from, to } = this.view.viewport;
      void this.check(from, to);
    }, ms);
  }

  /** Asks about the blocks of `from`–`to` that have no answer yet, and draws them all. */
  async check(from: number, to: number): Promise<void> {
    if (this.destroyed) return;
    const { state } = this.view;
    const units = proseUnits(state, from, to).filter((unit) => unit.text.length <= MAX_TEXT);
    const known = units.filter((unit) => this.cache.has(unit.text));
    const unknown = units.filter((unit) => !this.cache.has(unit.text));
    this.draw(state, known);
    for (let i = 0; i < unknown.length; i += MAX_UNITS) {
      const asked = unknown.slice(i, i + MAX_UNITS);
      let answers: readonly (readonly SpellingIssue[])[];
      try {
        answers = await this.checker.check(asked.map((unit) => unit.text));
      } catch {
        return;
      }
      if (this.destroyed) return;
      asked.forEach((unit, n) => keep(this.cache, unit.text, answers[n] ?? []));
      // Text that changed while the checker read it is asked about again after the next pause.
      if (this.view.state.doc !== state.doc) return;
      this.draw(state, asked);
    }
  }

  private draw(state: EditorState, units: readonly ProseUnit[]): void {
    if (!units.length || this.view.state.doc !== state.doc) return;
    const ignored = state.field(ignoredField);
    const marks = units.flatMap((unit) => marksOf(unit, this.cache.get(unit.text) ?? [], ignored));
    this.view.dispatch({ effects: setFlags.of({ blocks: units, marks }) });
  }

  destroy(): void {
    this.destroyed = true;
    if (this.timer !== null) clearTimeout(this.timer);
  }
}

/** The checker and its kept answers. */
const configFacet = Facet.define<
  { checker: SpellChecker; cache: SpellingCache },
  { checker: SpellChecker; cache: SpellingCache } | null
>({ combine: (values) => values[0] ?? null });

const spellingPlugin = ViewPlugin.fromClass(SpellingPlugin);

/**
 * The editor's spell check with `checker`, keeping its answers in `cache`, which outlives the
 * extension when spell check is switched off and on again.
 */
export function spelling(checker: SpellChecker, cache: SpellingCache): Extension {
  return [
    configFacet.of({ checker, cache }),
    ignoredField,
    flagsField,
    typingField,
    drawnFlags,
    spellingPlugin,
  ];
}

/** Asks the spell check of `view` about the blocks of `from`–`to` now: for the tests. */
export function checkNow(view: EditorView, from: number, to: number): Promise<void> {
  const plugin = view.plugin(spellingPlugin);
  return plugin ? plugin.check(from, to) : Promise.resolve();
}

/** The flag at `pos`, a word or a stretch the checker found, with where it is; null where none. */
export function spellingAt(
  state: EditorState,
  pos: number,
): (SpellingFlag & { from: number; to: number; learnable: boolean }) | null {
  const flags = state.field(flagsField, false);
  if (!flags) return null;
  let found: (SpellingFlag & { from: number; to: number }) | null = null;
  flags.between(pos, pos, (from, to, deco) => {
    const flag = (deco.spec as { flag?: SpellingFlag }).flag;
    if (!flag || from > pos || to < pos) return;
    // A misspelled word before a grammar stretch around it.
    if (!found || (flag.kind === 'spelling' && found.kind === 'grammar'))
      found = { ...flag, from, to };
  });
  if (!found) return null;
  const learnable = !!state.facet(configFacet)?.checker.learn;
  return { ...(found as SpellingFlag & { from: number; to: number }), learnable };
}

/** Never flags `word` again in this editor. */
export function ignoreSpelling(view: EditorView, word: string): void {
  if (!view.state.field(ignoredField, false)) return;
  view.dispatch({ effects: ignoreWord.of(word) });
}

/** Adds `word` to the checker's dictionary, and flags it no more. */
export function learnSpelling(view: EditorView, word: string): void {
  const checker = view.state.facet(configFacet)?.checker;
  ignoreSpelling(view, word);
  void Promise.resolve(checker?.learn?.(word)).catch(() => {});
}
