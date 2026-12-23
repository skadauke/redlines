// The keys of a menu that opens from a button (#2391): which entry a key goes to, the same in every
// such menu, so that they can't drift apart. The app's toolbar menus (apps/desktop/src/ui/menu.ts)
// and Add Agent…'s menu (plugins/agents) both read them here.

/**
 * The entry a key on the closed menu's button opens the menu at: ↓ the first, ↑ the last. `null`
 * for any other key, which the button keeps. A menu with no entries opens at none.
 */
export function openingEntry(key: string, count: number): number | null {
  if (key !== 'ArrowDown' && key !== 'ArrowUp') return null;
  if (count === 0) return -1;
  return key === 'ArrowDown' ? 0 : count - 1;
}

/**
 * The entry a key in the open menu goes to, from the entry at `at` (-1 when none has the focus): ↓
 * the next and ↑ the one before, round from the last to the first and back; Home the first and End
 * the last. `null` for any other key, which the menu doesn't take.
 */
export function movedEntry(key: string, at: number, count: number): number | null {
  if (count === 0) return null;
  switch (key) {
    case 'ArrowDown':
      return (at + 1) % count;
    case 'ArrowUp':
      return at <= 0 ? count - 1 : at - 1;
    case 'Home':
      return 0;
    case 'End':
      return count - 1;
    default:
      return null;
  }
}
