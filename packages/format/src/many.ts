// Calls over arrays that can be as long as a document is (#2258): a spread passes each item as an
// argument, and a few hundred thousand of them overflow the stack (in Node at about 120,000).
// These take an array of any length. The editor uses these same functions, through the index.

/** Appends every item of `items` to `target`, in order. `target` itself doubles, as with a spread:
 * its items are read before the first is pushed, so the loop never runs over what it adds. */
export function pushAll<T>(target: T[], items: Iterable<T>): void {
  for (const item of items === target ? target.slice() : items) target.push(item);
}

/** `target.splice(start, count, ...items)`, for `items` of any length: takes out `count` items at
 * `start` (counted from the end when below 0, as with splice), puts `items` there, and gives what it
 * took out. A fractional `start` or `count` is cut toward zero first, as splice cuts it. */
export function spliceAll<T>(target: T[], start: number, count: number, items: Iterable<T>): T[] {
  const list = Array.from(items);
  const from = Math.trunc(start) || 0;
  const at = from < 0 ? Math.max(target.length + from, 0) : Math.min(from, target.length);
  const removed = target.splice(at, Math.max(Math.trunc(count) || 0, 0));
  const tail = target.splice(at);
  pushAll(target, list);
  pushAll(target, tail);
  return removed;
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
