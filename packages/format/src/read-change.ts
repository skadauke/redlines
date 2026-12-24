// How the scan reads fences in a quote that starts a list item (#2385), and what forgets the reads
// made with the other answer. No imports: every module that keeps reads registers here as it loads.

/** Whether the scan reads fences in a quote that starts a list item (#2385); not in a write that
 * `asBeforeQuotedItemFences` makes. */
let quotedItemFences = true;

/** What forgets the reads that the scan's answer went into (the scans, parses and views kept of
 * the last few texts): a read made with the other answer must not be found. */
const forgetters: (() => void)[] = [];

/** Has `forget` called wherever the scan's way of reading changes (`asBeforeQuotedItemFences`). */
export function forgetOnReadChange(forget: () => void): void {
  forgetters.push(forget);
}

/** Whether the scan reads fences in a quote that starts a list item (#2385). */
export const readsQuotedItemFences = (): boolean => quotedItemFences;

/** `run`, with the scan reading no fence in a quote that starts a list item, as it did before
 * #2385: a key that its writers wrote soundly then keeps those bytes (format §3.5). */
export function asBeforeQuotedItemFences<T>(run: () => T): T {
  if (!quotedItemFences) return run();
  for (const forget of forgetters) forget();
  quotedItemFences = false;
  try {
    return run();
  } finally {
    quotedItemFences = true;
    for (const forget of forgetters) forget();
  }
}
