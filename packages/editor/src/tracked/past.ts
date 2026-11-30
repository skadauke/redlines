// The tracked display past the end of a tree cut short (#1423). A transaction parses again for at
// most 20 ms of the clock (CodeMirror's `Work.Apply`), and keeps a tree that stops short of the text's
// end when that runs out, as on a slow machine. Drawing the text past that end again, from a tree that
// doesn't reach it, would draw it whole, and draw it as the text stands; the display there is kept
// instead, mapped, as the trees that drew it read it, and is drawn again as the parse reaches it,
// only where the parse reads it otherwise than they did.
//
// The display past the tree's end is a list of stretches, in order, from the tree's end to the
// text's: each one drawn by a tree (whose blocks it shows, with the changes since), or read as it
// stands (a window drawn past the tree's end, where no tree was).

import type { ChangeDesc, ChangeSet } from '@codemirror/state';
import type { SyntaxNode, Tree } from '@lezer/common';

/** A stretch of the display past the tree's end, and what drew it. */
export interface Past {
  readonly from: number;
  readonly to: number;
  /** The tree that drew it, or null where it is read as the text stood. */
  readonly tree: Tree | null;
  /** The changes from that tree's text to the text now. */
  readonly changes: ChangeSet;
}

/** More stretches than this, and the display is drawn whole. */
export const MAX_PAST = 24;

const inverses = new WeakMap<ChangeSet, ChangeDesc>();

/** The changes back from the text now to a stretch's tree's text. */
function inverse(past: Past): ChangeDesc {
  let found = inverses.get(past.changes);
  if (!found) inverses.set(past.changes, (found = past.changes.invertedDesc));
  return found;
}

/** The stretches after `changes`, each over the same text it was. */
export function mapPast(past: readonly Past[], changes: ChangeSet): Past[] {
  return past.map((stretch) => ({
    from: changes.mapPos(stretch.from, 1),
    to: changes.mapPos(stretch.to, 1),
    tree: stretch.tree,
    changes: stretch.tree ? stretch.changes.compose(changes) : changes,
  }));
}

/** The stretches with `from`–`to` read as it stands, as a window drawn there reads it. */
export function overlaid(
  past: readonly Past[],
  from: number,
  to: number,
  changes: ChangeSet,
): Past[] {
  if (from >= to) return [...past];
  const result: Past[] = [];
  for (const stretch of past) {
    if (stretch.to <= from || stretch.from >= to) result.push(stretch);
    else {
      if (stretch.from < from) result.push({ ...stretch, to: from });
      if (stretch.to > to) result.push({ ...stretch, from: to });
    }
  }
  result.push({ from, to, tree: null, changes });
  return result.sort((a, b) => a.from - b.from);
}

/**
 * The stretches from `start` on, but those a deletion took whole, and those next to each other that
 * one tree drew taken as one.
 */
export function trimmed(past: readonly Past[], start: number): Past[] {
  const result: Past[] = [];
  for (const stretch of past) {
    if (stretch.to <= start || stretch.to <= stretch.from) continue;
    const kept = stretch.from < start ? { ...stretch, from: start } : stretch;
    const previous = result.at(-1);
    // One tree drew both, through the same changes since: they are one stretch.
    if (previous && previous.tree === kept.tree && previous.to >= kept.from) {
      result[result.length - 1] = { ...previous, to: Math.max(previous.to, kept.to) };
    } else result.push(kept);
  }
  return result;
}

/** Whether `from`–`to` is in a stretch a tree drew, with its text as that tree read it. */
export function readBefore(past: readonly Past[], from: number, to: number): boolean {
  const stretch = past.find((item) => item.from <= from && to <= item.to);
  return !!stretch?.tree && !inverse(stretch).touchesRange(from, to);
}

/** A block of a stretch's tree, where it is now. */
export interface PastBlock {
  name: string;
  from: number;
  to: number;
}

/**
 * The blocks the stretches' trees drew, where they are now, whose text is as the trees read it: from
 * `pos` on, or (`back`) those that end before it, nearest first.
 */
export function* pastBlocks(
  past: readonly Past[],
  pos: number,
  back: boolean,
): Generator<PastBlock> {
  const order = back ? [...past].reverse() : past;
  for (const stretch of order) {
    if (!stretch.tree) continue;
    if (back ? stretch.from >= pos : stretch.to <= pos) continue;
    const inv = inverse(stretch);
    const at = back ? Math.min(pos, stretch.to) : Math.max(pos, stretch.from);
    const was = inv.mapPos(at, back ? -1 : 1);
    const top = stretch.tree.topNode;
    let node: SyntaxNode | null = back ? top.childBefore(was) : top.childAfter(was - 1);
    for (; node; node = back ? node.prevSibling : node.nextSibling) {
      const from = stretch.changes.mapPos(node.from, 1);
      const to = stretch.changes.mapPos(node.to, -1);
      if (back ? to <= stretch.from : from >= stretch.to) break;
      if (from < stretch.from || to > stretch.to) continue;
      if (stretch.changes.touchesRange(node.from, node.to)) continue;
      yield { name: node.name, from, to };
    }
  }
}

/**
 * Where `tree` reads `from`–`to` otherwise than the stretches that hold it drew it: all of a stretch
 * read as it stood, and in one a tree drew, each block of `tree` that isn't one of that tree's (the
 * same kind, from the same place to the same place, over text as it was).
 */
export function differing(
  tree: Tree,
  past: readonly Past[],
  from: number,
  to: number,
): [number, number][] {
  const found: [number, number][] = [];
  for (const stretch of past) {
    const [a, b] = [Math.max(from, stretch.from), Math.min(to, stretch.to)];
    if (a >= b) continue;
    if (!stretch.tree) {
      found.push([a, b]);
      continue;
    }
    const inv = inverse(stretch);
    const before = stretch.tree;
    for (let node = tree.topNode.childAfter(a); node && node.from < b; node = node.nextSibling) {
      const old = inv.mapPos(node.from, 1);
      const same =
        !inv.touchesRange(node.from, node.to) &&
        (() => {
          const was = before.topNode.childAfter(old);
          return (
            was !== null &&
            was.from === old &&
            was.name === node.name &&
            was.to === old + (node.to - node.from)
          );
        })();
      if (!same) found.push([node.from, node.to]);
    }
  }
  return found;
}
