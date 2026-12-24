// How the scan reads fences in a quote that starts a list item (#2385), and the reads kept apart
// for each answer. No imports: every module that keeps reads registers here as it loads.

/** Whether the scan reads fences in a quote that starts a list item (#2385); not in a write that
 * `asBeforeQuotedItemFences` makes. */
let quotedItemFences = true;

/** What swaps the reads that the scan's answer went into (the scans, parses and views kept of the
 * last few texts) with those kept for the other answer: a read made with one answer is never found
 * with the other, and each answer keeps its own, for the next key to find (the review of #2385). */
const swappers: (() => void)[] = [];

/** Has `swap` called wherever the scan's way of reading changes (`asBeforeQuotedItemFences`). */
export function swapOnReadChange(swap: () => void): void {
  swappers.push(swap);
}

/** A swapper for a list of reads, which keeps the other answer's in a list of its own. */
export function swapList<T>(live: T[]): () => void {
  const other: T[] = [];
  return () => {
    const kept = live.slice();
    live.length = 0;
    for (const item of other) live.push(item);
    other.length = 0;
    for (const item of kept) other.push(item);
  };
}

/** A swapper for a map of reads, which keeps the other answer's in a map of its own. */
export function swapMap<K, V>(live: Map<K, V>): () => void {
  let other = new Map<K, V>();
  return () => {
    const kept = new Map(live);
    live.clear();
    for (const [key, value] of other) live.set(key, value);
    other = kept;
  };
}

/** Whether the scan reads fences in a quote that starts a list item (#2385). */
export const readsQuotedItemFences = (): boolean => quotedItemFences;

/** `run`, with the scan reading no fence in a quote that starts a list item, as it did before
 * #2385: a key that its writers wrote soundly then keeps those bytes (format §3.5). */
export function asBeforeQuotedItemFences<T>(run: () => T): T {
  if (!quotedItemFences) return run();
  for (const swap of swappers) swap();
  quotedItemFences = false;
  try {
    return run();
  } finally {
    quotedItemFences = true;
    for (const swap of swappers) swap();
  }
}
