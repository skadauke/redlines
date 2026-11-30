// Whole characters (#312). A character outside the first plane (an emoji, most often) is two UTF-16
// units. An edit that starts or ends between them would write a lone surrogate, which a file can't
// hold and no tool reads back, and a marker can't stand between them: it takes the whole character
// instead (#1601), as the person meant. Typing half of one is refused, in words: no edit could hold
// it. The editor never makes such an edit; a program that counts in code units can.

import { EditError } from './errors.ts';
import type { TextChange } from './types.ts';

const isHighSurrogate = (unit: number) => unit >= 0xd800 && unit <= 0xdbff;
const isLowSurrogate = (unit: number) => unit >= 0xdc00 && unit <= 0xdfff;

/**
 * `edit` on whole characters: a deletion or a replacement that starts or ends between the two
 * code units of a character takes the whole character, and text typed between them goes after it.
 * Throws an `EditError` where the edit types half of a character.
 */
export function wholeCharacters(text: string, edit: TextChange): TextChange {
  const splits = (at: number) =>
    at > 0 &&
    at < text.length &&
    isHighSurrogate(text.charCodeAt(at - 1)) &&
    isLowSurrogate(text.charCodeAt(at));
  for (let i = 0; i < edit.insert.length; i++) {
    const unit = edit.insert.charCodeAt(i);
    if (isHighSurrogate(unit) && isLowSurrogate(edit.insert.charCodeAt(i + 1))) i++;
    else if (isHighSurrogate(unit) || isLowSurrogate(unit)) {
      throw new EditError(
        'This change would write half a character: an emoji, and any other character outside the first plane, is two code units. Type it whole.',
        'no-legal-placement',
      );
    }
  }
  if (!splits(edit.from) && !splits(edit.to)) return edit;
  // Typed between the two units: after the character.
  if (edit.from === edit.to) return { ...edit, from: edit.from + 1, to: edit.to + 1 };
  return {
    ...edit,
    from: splits(edit.from) ? edit.from - 1 : edit.from,
    to: splits(edit.to) ? edit.to + 1 : edit.to,
  };
}
