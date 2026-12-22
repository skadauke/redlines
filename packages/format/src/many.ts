// Calls over arrays that can be as long as a document is (#2258): a spread passes each item as an
// argument, and a few hundred thousand of them overflow the stack (in Node at about 120,000).
// These take an array of any length. The editor uses these same functions, through the index.

/** Appends every item of `items` to `target`, in order. `target` itself doubles, as with a spread:
 * its items are read before the first is pushed, so the loop never runs over what it adds. */
export function pushAll<T>(target: T[], items: Iterable<T>): void {
  for (const item of items === target ? target.slice() : items) target.push(item);
}

/** The least of `values`: Infinity for none, as `Math.min()` gives. */
export function minOf(values: Iterable<number>): number {
  let least = Infinity;
  for (const value of values) least = Math.min(least, value);
  return least;
}

/** The greatest of `values`: -Infinity for none, as `Math.max()` gives. */
export function maxOf(values: Iterable<number>): number {
  let most = -Infinity;
  for (const value of values) most = Math.max(most, value);
  return most;
}
