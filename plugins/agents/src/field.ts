// The question fields of Ask's bubble and the chat panel (#1380): how high they are, and the next
// question they suggest.
//
// A field is as high as its text, up to its most lines, and only past them does it scroll, up and
// down and never across. Its height is read from `scrollHeight`, a whole number of pixels, while
// the text's own height at a zoom or a text size is fractional: a field set to the rounded height
// with the browser's own `overflow` could show both scroll bars around one line. So the height is
// rounded up, and the field takes `overflow: hidden` until its text passes its most lines.
//
// The suggestion is the field's placeholder, in its gray, while the field is empty: Tab takes it
// into the field, and Esc or typing puts it away. It is the suggestion alone, with no word about
// the key (#1591): a screen reader is told that Tab takes it (`aria-description`). While one
// shows, Tab never leaves the field. With none, what Tab does is the host's: the chat's field lets
// it move on, and Ask's bubble keeps it in the field (`bubble.ts`).

/**
 * Sizes `field` to its text, or to its placeholder while it is empty (a suggestion that would
 * otherwise be cut off), up to `maxLines` lines; past them it scrolls, up and down only.
 */
export function fitField(field: HTMLTextAreaElement, maxLines: number): void {
  const shown = field.placeholder;
  const style = (field.ownerDocument.defaultView ?? window).getComputedStyle(field);
  const font = parseFloat(style.fontSize) || 13;
  const line = parseFloat(style.lineHeight) || font * 1.4;
  const padding = (parseFloat(style.paddingTop) || 0) + (parseFloat(style.paddingBottom) || 0);
  field.style.overflowX = 'hidden';
  field.style.height = 'auto';
  const borders = field.offsetHeight - field.clientHeight;
  // The placeholder's height, while it is what shows: the field is measured holding it.
  const empty = field.value === '' && shown !== '';
  if (empty) field.value = shown;
  const content = field.scrollHeight;
  if (empty) field.value = '';
  const most = Math.ceil(line * maxLines + padding);
  const height = Math.min(Math.ceil(content), most);
  field.style.height = `${height + Math.max(0, borders)}px`;
  field.style.overflowY = content > most + 1 ? 'auto' : 'hidden';
}

interface Suggestion {
  /** Offers `text`, or none. A new suggestion shows again after one was put away. */
  set(text: string | null): void;
  /** The suggestion that shows now, or null. */
  readonly shown: string | null;
  destroy(): void;
}

/**
 * Gives `field` a suggestion: its placeholder, `placeholder()` when none shows. `changed` is
 * called when what shows changes, for the host to size the field again.
 */
export function attachSuggestion(
  field: HTMLTextAreaElement,
  options: { placeholder: () => string; changed?: () => void },
): Suggestion {
  let offered: string | null = null;
  let putAway = false;
  const shown = () => (offered !== null && !putAway && field.value === '' ? offered : null);
  const paint = () => {
    const text = shown();
    const want = text === null ? options.placeholder() : text;
    if (field.placeholder !== want) {
      field.placeholder = want;
      options.changed?.();
    }
    if (text === null) field.removeAttribute('aria-description');
    else field.setAttribute('aria-description', `Suggested: ${text}. Press Tab to use it.`);
    // A suggestion is drawn lighter than a placeholder, in the tertiary gray (#1591).
    field.toggleAttribute('data-suggestion', text !== null);
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing || event.keyCode === 229) return;
    const text = shown();
    if (text === null) return;
    const plain = !event.shiftKey && !event.altKey && !event.metaKey && !event.ctrlKey;
    if (event.key === 'Tab' && plain) {
      // The suggestion, into the field, with the caret at its end; Tab stays in the field.
      event.preventDefault();
      field.value = text;
      field.setSelectionRange(text.length, text.length);
      putAway = true;
      field.dispatchEvent(new Event('input', { bubbles: true }));
      paint();
    } else if (event.key === 'Escape' && plain) {
      // The suggestion goes, and the Esc goes on to whatever else it means: it closes Ask's bubble
      // at one press, as it does with no suggestion.
      putAway = true;
      paint();
    }
  };
  const onInput = () => {
    if (field.value !== '') putAway = true;
    paint();
  };
  field.addEventListener('keydown', onKey);
  field.addEventListener('input', onInput);
  paint();
  return {
    set(text) {
      const next = text?.trim() || null;
      if (next !== offered) {
        offered = next;
        putAway = false;
      }
      paint();
    },
    get shown() {
      return shown();
    },
    destroy() {
      field.removeEventListener('keydown', onKey);
      field.removeEventListener('input', onInput);
    },
  };
}
