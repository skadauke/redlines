// Spelling and grammar, drawn by the editor (#1391). The host's checker gives the verdicts: the
// system's on the Mac (with grammar and the person's learned words), a bundled dictionary where
// the system has none. The editor sends it the prose of the blocks in view (prose.ts), and draws
// what it finds as marks of its own: a dotted line under a misspelled word, and under a grammar
// mistake in another color. Being decorations, they move with the text as it is edited and
// scrolled, which the browser's own underlines did not; the browser's check-while-typing is off
// wherever a checker is given (smart-typing.ts).
//
// The answers are kept by the text of the block, so scrolling back, or an edit in another block,
// asks nothing again. A checker that is slow to work out a misspelled word's guesses gives the
// word without them, and the editor asks for them apart, word by word, as soon as the word is
// drawn, so that a right-click has them by then (`spellingAt`), or waits for them only if it
// comes first (`spellingSuggestions`). A word being typed isn't marked until the caret leaves it.
// Ignore Spelling is this editor's alone; Learn Spelling also asks the checker to keep the word,
// and forgets every answer that held it.

import { syntaxTree } from '@codemirror/language';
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
const AFTER_EDIT_MS = 400;
const AFTER_SCROLL_MS = 120;
/** The most blocks one question carries. */
const MAX_UNITS = 60;
/** The most block texts, and words, whose answers are kept. */
const MAX_KEPT = 2000;
/** The longest block text a checker is sent, in UTF-16 units: a longer one is left unchecked. */
const MAX_TEXT = 20_000;
/** How much of the block before a word is sent with it for its guesses, in UTF-16 units. */
const CONTEXT = 300;

/**
 * What one editor keeps of its checker's answers, which outlives the extension when spell check is
 * switched off and on again, and a document opened again: the issues by the text of the block,
 * and the guesses for a misspelled word by the word.
 */
export interface SpellingCache {
  answers: Map<string, readonly SpellingIssue[]>;
  guesses: Map<string, readonly string[]>;
}

export const createSpellingCache = (): SpellingCache => ({
  answers: new Map(),
  guesses: new Map(),
});

/** A flag as it is drawn: with the block's text before the word, for its guesses. */
interface Flag extends SpellingFlag {
  before: string;
}

interface Marked {
  from: number;
  to: number;
  flag: Flag;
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

/** What is ignored: a misspelled word, or a grammar mistake's text, each of its own kind. */
const ignoredKey = (kind: SpellingFlag['kind'], text: string) => `${kind}\u0000${text}`;

/** A word, or a grammar stretch, the person ignored or learned: never flagged again in this editor. */
const ignoreWord = StateEffect.define<{ kind: SpellingFlag['kind']; text: string }>();

const flagOf = (deco: Decoration) => (deco.spec as { flag?: Flag }).flag;

function decorate(marks: readonly Marked[]): Ranged<Decoration>[] {
  return marks.map((m) =>
    Decoration.mark({
      class: m.flag.kind === 'spelling' ? 'rl-spelling' : 'rl-grammar',
      flag: m.flag,
    }).range(m.from, m.to),
  );
}

/** The words and grammar stretches ignored or learned in this editor, by `ignoredKey`. */
const ignoredField = StateField.define<ReadonlySet<string>>({
  create: () => new Set(),
  update(keys, tr) {
    let next: Set<string> | null = null;
    for (const effect of tr.effects) {
      const key = effect.is(ignoreWord) ? ignoredKey(effect.value.kind, effect.value.text) : null;
      if (key !== null && !keys.has(key)) {
        next ??= new Set(keys);
        next.add(key);
      }
    }
    return next ?? keys;
  },
});

/** Whether the person ignored or learned `text`, of `kind`, in this editor. */
export function isIgnored(state: EditorState, kind: SpellingFlag['kind'], text: string): boolean {
  return state.field(ignoredField, false)?.has(ignoredKey(kind, text)) ?? false;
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
        const { kind, text } = effect.value;
        next = next.update({
          filter: (_from, _to, deco) => {
            const flag = flagOf(deco);
            return !(flag?.kind === kind && flag.word === text);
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
    filter: (from, to, deco) => !(from <= at && at <= to && flagOf(deco)?.kind === 'spelling'),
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
    if (ignored.has(ignoredKey(issue.kind, word))) continue;
    const from = docPos(unit, issue.from, 1);
    const to = docPos(unit, issue.to, -1);
    if (from === null || to === null || to <= from) continue;
    marks.push({
      from,
      to,
      flag: {
        kind: issue.kind,
        word,
        before: unit.text.slice(Math.max(0, issue.from - CONTEXT), issue.from),
        ...(issue.suggestions
          ? { suggestions: issue.suggestions.filter((s) => s && s !== word).slice(0, 8) }
          : {}),
        ...(issue.message ? { message: issue.message } : {}),
      },
    });
  }
  return marks;
}

/** Keeps `value` for `key`, forgetting the oldest once there are too many. */
function keep<T>(kept: Map<string, T>, key: string, value: T): void {
  kept.delete(key);
  kept.set(key, value);
  if (kept.size > MAX_KEPT) {
    const oldest = kept.keys().next();
    if (!oldest.done) kept.delete(oldest.value);
  }
}

/** Forgets every answer that flagged `word`, and its guesses: it is spelled right now. */
function forgetAnswers(cache: SpellingCache, word: string): void {
  for (const [text, issues] of cache.answers) {
    if (issues.some((issue) => text.slice(issue.from, issue.to) === word)) {
      cache.answers.delete(text);
    }
  }
  cache.guesses.delete(word);
}

/**
 * Asks the checker about the blocks in view, after a pause, and draws the answers, then asks for
 * the guesses of the misspelled words drawn without them.
 */
class SpellingPlugin {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private destroyed = false;
  /** The guesses being asked for, by word. */
  private readonly guessing = new Map<string, Promise<readonly string[]>>();
  readonly view: EditorView;
  readonly checker: SpellChecker;
  readonly cache: SpellingCache;

  constructor(view: EditorView) {
    this.view = view;
    const config = view.state.facet(configFacet);
    this.checker = config?.checker ?? { check: (texts) => Promise.resolve(texts.map(() => [])) };
    this.cache = config?.cache ?? createSpellingCache();
    this.schedule(0);
  }

  update(update: ViewUpdate): void {
    if (update.docChanged) this.schedule(AFTER_EDIT_MS);
    else if (update.viewportChanged) this.schedule(AFTER_SCROLL_MS);
    // The parse went further: blocks it hadn't reached when the last check read the tree, as on a
    // Mac too busy to parse a document while it opens, are prose to check now (#2113). What was
    // asked about already is answered from the cache.
    else if (syntaxTree(update.startState) !== syntaxTree(update.state)) {
      this.schedule(AFTER_SCROLL_MS);
    }
  }

  private schedule(ms: number): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      const { from, to } = this.view.viewport;
      void this.check(from, to);
    }, ms);
  }

  /**
   * Asks about the blocks of `from`–`to` that have no answer yet, and draws them all. A checker
   * may answer fewer blocks than it was asked about, when its time ran out: the rest are asked
   * about again.
   */
  async check(from: number, to: number): Promise<void> {
    if (this.destroyed) return;
    const { state } = this.view;
    const units = proseUnits(state, from, to).filter((unit) => unit.text.length <= MAX_TEXT);
    const known = units.filter((unit) => this.cache.answers.has(unit.text));
    let unknown = units.filter((unit) => !this.cache.answers.has(unit.text));
    this.draw(state, known);
    while (unknown.length) {
      const asked = unknown.slice(0, MAX_UNITS);
      let answers: readonly (readonly SpellingIssue[])[];
      try {
        answers = await this.checker.check(asked.map((unit) => unit.text));
      } catch {
        return;
      }
      if (this.destroyed) return;
      const answered = asked.slice(0, Math.max(0, Math.min(answers.length, asked.length)));
      answered.forEach((unit, n) => keep(this.cache.answers, unit.text, answers[n] ?? []));
      // Text that changed while the checker read it is asked about again after the next pause.
      if (this.view.state.doc !== state.doc) return;
      this.draw(state, answered);
      // A checker that answered none is asked again at the next pause, not now.
      if (!answered.length) return;
      unknown = unknown.filter((unit) => !this.cache.answers.has(unit.text));
    }
  }

  private draw(state: EditorState, units: readonly ProseUnit[]): void {
    if (!units.length || this.view.state.doc !== state.doc) return;
    const ignored = state.field(ignoredField);
    const marks = units.flatMap((unit) =>
      marksOf(unit, this.cache.answers.get(unit.text) ?? [], ignored),
    );
    this.view.dispatch({ effects: setFlags.of({ blocks: units, marks }) });
    // The guesses of the words drawn without them, one word at a time.
    void (async () => {
      for (const { flag } of marks) {
        if (this.destroyed) return;
        if (flag.kind === 'spelling' && !flag.suggestions) {
          await this.guesses(flag.word, flag.before).catch(() => []);
        }
      }
    })();
  }

  /** The guesses for `word`: kept, being asked for, or asked for now. */
  guesses(word: string, before: string): Promise<readonly string[]> {
    const kept = this.cache.guesses.get(word);
    if (kept) return Promise.resolve(kept);
    const suggest = this.checker.suggest?.bind(this.checker);
    if (!suggest) return Promise.resolve([]);
    let asking = this.guessing.get(word);
    if (!asking) {
      asking = Promise.resolve(suggest(word, before)).then(
        (found) => {
          const guesses = found.filter((s) => s && s !== word).slice(0, 8);
          keep(this.cache.guesses, word, guesses);
          this.guessing.delete(word);
          return guesses;
        },
        (error: unknown) => {
          this.guessing.delete(word);
          throw error;
        },
      );
      this.guessing.set(word, asking);
    }
    return asking;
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

/** The flag at `pos` with where it is, or null; `guess` is called for the flag's word, if any. */
function flagAt(state: EditorState, pos: number): (Flag & { from: number; to: number }) | null {
  const flags = state.field(flagsField, false);
  if (!flags) return null;
  let found: (Flag & { from: number; to: number }) | null = null;
  flags.between(pos, pos, (from, to, deco) => {
    const flag = flagOf(deco);
    if (!flag || from > pos || to < pos) return;
    // A misspelled word before a grammar stretch around it.
    if (!found || (flag.kind === 'spelling' && found.kind === 'grammar'))
      found = { ...flag, from, to };
  });
  return found;
}

/**
 * The flag at `pos`, a word or a stretch the checker found, with where it is; null where none.
 * Its suggestions are the ones known by now: none yet (`undefined`) for a word whose guesses are
 * still being asked for (`spellingSuggestions`).
 */
export function spellingAt(
  state: EditorState,
  pos: number,
): (SpellingFlag & { from: number; to: number; learnable: boolean }) | null {
  const found = flagAt(state, pos);
  if (!found) return null;
  const config = state.facet(configFacet);
  const suggestions = found.suggestions ?? config?.cache.guesses.get(found.word);
  return {
    kind: found.kind,
    word: found.word,
    from: found.from,
    to: found.to,
    ...(found.message ? { message: found.message } : {}),
    ...(suggestions ? { suggestions } : {}),
    learnable: found.kind === 'spelling' && !!config?.checker.learn,
  };
}

/** The suggestions of the flag at `pos`, asked for if they aren't known yet; null where none. */
export function spellingSuggestions(
  view: EditorView,
  pos: number,
): Promise<readonly string[]> | null {
  const found = flagAt(view.state, pos);
  if (!found) return null;
  if (found.suggestions) return Promise.resolve(found.suggestions);
  const plugin = view.plugin(spellingPlugin);
  return plugin ? plugin.guesses(found.word, found.before) : Promise.resolve([]);
}

/** Never flags `text` again in this editor, as a misspelled word or as the grammar mistake. */
export function ignoreSpelling(
  view: EditorView,
  text: string,
  kind: SpellingFlag['kind'] = 'spelling',
): void {
  if (!view.state.field(ignoredField, false)) return;
  view.dispatch({ effects: ignoreWord.of({ kind, text }) });
}

/**
 * A word learned, here or in another window: flagged no more, and every answer that flagged it
 * forgotten, so that no check made before brings it back.
 */
export function forgetSpelling(view: EditorView, word: string): void {
  const config = view.state.facet(configFacet);
  if (config) forgetAnswers(config.cache, word);
  ignoreSpelling(view, word);
}

/** Adds `word` to the checker's dictionary, and flags it no more. */
export function learnSpelling(view: EditorView, word: string): void {
  const checker = view.state.facet(configFacet)?.checker;
  forgetSpelling(view, word);
  void Promise.resolve(checker?.learn?.(word)).catch(() => {});
}
