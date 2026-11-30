// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { attachSuggestion, fitField } from './field.ts';

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

/** A field whose text is `lines` lines of `line` px, as the browser would lay it out. */
function laidOut(line: number, padding = 4) {
  const field = document.body.appendChild(document.createElement('textarea'));
  vi.spyOn(window, 'getComputedStyle').mockReturnValue({
    fontSize: '13px',
    lineHeight: `${line}px`,
    paddingTop: `${padding / 2}px`,
    paddingBottom: `${padding / 2}px`,
  } as CSSStyleDeclaration);
  // The text's own height is fractional at a zoom; `scrollHeight` rounds it.
  vi.spyOn(field, 'scrollHeight', 'get').mockImplementation(() => {
    const text = field.value;
    const lines = text === '' ? 1 : text.split('\n').length;
    return Math.round(lines * line + padding);
  });
  return field;
}

describe('fitField (#1380)', () => {
  it('fits its text at every zoom, rounded up, and shows no scroll bar until its most lines', () => {
    // A line of 18.85 px is 14.5 px text at 1.3 at 100%; at 80%–200% zoom it scales with it.
    for (const zoom of [0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2]) {
      const line = 18.85 * zoom;
      const field = laidOut(line);
      field.value = 'One line';
      fitField(field, 6);
      expect(parseFloat(field.style.height)).toBeGreaterThanOrEqual(field.scrollHeight);
      expect(field.style.overflowY).toBe('hidden');
      expect(field.style.overflowX).toBe('hidden');
      vi.restoreAllMocks();
      field.remove();
    }
  });

  it('scrolls up and down, never across, past its most lines', () => {
    const field = laidOut(20);
    field.value = Array.from({ length: 9 }, (_, i) => `Line ${i}`).join('\n');
    fitField(field, 6);
    expect(field.style.height).toBe(`${6 * 20 + 4}px`);
    expect(field.style.overflowY).toBe('auto');
    expect(field.style.overflowX).toBe('hidden');
  });

  it('is as high as its placeholder while it is empty, so that a suggestion isn’t cut off', () => {
    const field = laidOut(20);
    field.placeholder = 'One\nTwo';
    fitField(field, 6);
    expect(field.style.height).toBe(`${2 * 20 + 4}px`);
    expect(field.value).toBe('');
  });
});

describe('a suggestion in the field (#1380)', () => {
  const press = (field: HTMLElement, key: string, init: KeyboardEventInit = {}) => {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init });
    field.dispatchEvent(event);
    return event;
  };

  function setup() {
    const field = document.body.appendChild(document.createElement('textarea'));
    const changed = vi.fn();
    const typed: string[] = [];
    field.addEventListener('input', () => typed.push(field.value));
    const suggestion = attachSuggestion(field, { placeholder: () => 'Ask a follow-up', changed });
    return { field, suggestion, changed, typed };
  }

  it('shows in gray as the empty field’s placeholder, with Tab named', () => {
    const { field, suggestion, changed } = setup();
    expect(field.placeholder).toBe('Ask a follow-up');
    suggestion.set('Who signs the loan?');
    // The suggestion alone, in the placeholder's gray, with no word about the key (#1591): a
    // screen reader is told that Tab takes it, as it was.
    expect(field.placeholder).toBe('Who signs the loan?');
    expect(field.getAttribute('aria-description')).toBe(
      'Suggested: Who signs the loan?. Press Tab to use it.',
    );
    expect(suggestion.shown).toBe('Who signs the loan?');
    expect(changed).toHaveBeenCalled();
  });

  it('is drawn lighter than a placeholder only while it shows (#1591)', () => {
    const { field, suggestion } = setup();
    // The attribute the styles draw the tertiary gray by (text-contrast.node.test.ts names them).
    const lighter = () => field.hasAttribute('data-suggestion');
    expect(lighter()).toBe(false);
    suggestion.set('Who signs the loan?');
    expect(lighter()).toBe(true);
    field.value = 'W';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    expect(lighter()).toBe(false);
    field.value = '';
    field.dispatchEvent(new Event('input', { bubbles: true }));
    // Put away by typing, it stays away: the field's own placeholder shows, in its own gray.
    expect(field.placeholder).toBe('Ask a follow-up');
    expect(lighter()).toBe(false);
    suggestion.set('Who holds the lien?');
    expect(lighter()).toBe(true);
    press(field, 'Escape');
    expect(lighter()).toBe(false);
    suggestion.set('When is it due?');
    press(field, 'Tab');
    expect(field.value).toBe('When is it due?');
    expect(lighter()).toBe(false);
  });

  it('is taken into the field by Tab, which stays in the field', () => {
    const { field, suggestion, typed } = setup();
    suggestion.set('Who signs the loan?');
    const tab = press(field, 'Tab');
    expect(tab.defaultPrevented).toBe(true);
    expect(field.value).toBe('Who signs the loan?');
    expect(field.selectionStart).toBe(field.value.length);
    // The field hears it as typing, and the suggestion is spent.
    expect(typed).toEqual(['Who signs the loan?']);
    expect(suggestion.shown).toBeNull();
    field.value = '';
    field.dispatchEvent(new Event('input'));
    expect(field.placeholder).toBe('Ask a follow-up');
  });

  it('goes on Esc, which goes on to close the bubble, and on typing', () => {
    const { field, suggestion } = setup();
    suggestion.set('Who signs the loan?');
    const esc = press(field, 'Escape');
    expect(esc.defaultPrevented).toBe(false);
    expect(field.placeholder).toBe('Ask a follow-up');
    suggestion.set('And the Borrower?');
    field.value = 'W';
    field.dispatchEvent(new Event('input'));
    field.value = '';
    field.dispatchEvent(new Event('input'));
    expect(suggestion.shown).toBeNull();
    expect(field.placeholder).toBe('Ask a follow-up');
  });

  it('leaves Tab to move on when none shows, when the field has text, or with a modifier', () => {
    const { field, suggestion } = setup();
    expect(press(field, 'Tab').defaultPrevented).toBe(false);
    suggestion.set('Who signs the loan?');
    expect(press(field, 'Tab', { shiftKey: true }).defaultPrevented).toBe(false);
    field.value = 'Mine';
    expect(press(field, 'Tab').defaultPrevented).toBe(false);
    expect(field.value).toBe('Mine');
  });

  it('shows a new suggestion after one was put away', () => {
    const { field, suggestion } = setup();
    suggestion.set('Who signs the loan?');
    press(field, 'Escape');
    suggestion.set('When is it due?');
    expect(suggestion.shown).toBe('When is it due?');
    suggestion.set(null);
    expect(field.placeholder).toBe('Ask a follow-up');
  });
});
