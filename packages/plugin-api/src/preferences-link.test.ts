// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { preferencesLinked, type PreferencesLinkTarget } from './preferences-link.ts';

/** `fragment` in a paragraph, as a sentence is drawn. */
function drawn(fragment: DocumentFragment): HTMLParagraphElement {
  const p = document.createElement('p');
  p.append(fragment);
  return p;
}

describe('a Preferences setting named in a sentence (#1879)', () => {
  const SENTENCE = 'To stop being asked, set Agents may read in Preferences › Agents.';

  it('is a link that opens the pane at the setting, and the sentence reads as it did', () => {
    const open = vi.fn<(place: PreferencesLinkTarget) => void>();
    const p = drawn(preferencesLinked(SENTENCE, open, { setting: 'Agents may read' }));
    expect(p.textContent).toBe(SENTENCE);
    const link = p.querySelector('button');
    expect(link?.textContent).toBe('Preferences › Agents');
    expect(link?.type).toBe('button');
    expect(link?.className).toBe('rl-prefs-link');
    expect(link?.getAttribute('aria-label')).toBe('Open Preferences › Agents at Agents may read');
    // A button, never a link that navigates.
    expect(p.querySelector('a')).toBeNull();
    link?.click();
    expect(open).toHaveBeenCalledWith({ pane: 'agents', setting: 'Agents may read' });
  });

  it('opens the pane alone when the sentence names no setting, for each pane', () => {
    for (const [name, pane] of [
      ['General', 'general'],
      ['Appearance', 'appearance'],
      ['Editor', 'editor'],
      ['Agents', 'agents'],
      ['Shortcuts', 'shortcuts'],
    ] as const) {
      const open = vi.fn<(place: PreferencesLinkTarget) => void>();
      const p = drawn(preferencesLinked(`See Preferences › ${name}`, open));
      const link = p.querySelector('button');
      expect(link?.getAttribute('aria-label')).toBe(`Open Preferences › ${name}`);
      link?.click();
      expect(open).toHaveBeenCalledWith({ pane });
    }
  });

  it('is its own action inside something that acts on a click', () => {
    const outer = vi.fn();
    const p = drawn(preferencesLinked(SENTENCE, () => {}));
    p.addEventListener('click', outer);
    p.querySelector('button')?.click();
    expect(outer).not.toHaveBeenCalled();
  });

  it('takes the look of the links around it', () => {
    const p = drawn(preferencesLinked(SENTENCE, () => {}, { className: 'rl-live-line-log' }));
    expect(p.querySelector('button')?.className).toBe('rl-prefs-link rl-live-line-log');
  });

  it('is plain text where Preferences can’t be opened, or no pane is named', () => {
    const none = drawn(preferencesLinked(SENTENCE, undefined));
    expect(none.textContent).toBe(SENTENCE);
    expect(none.querySelector('button')).toBeNull();
    for (const text of ['Preferences › Sound', 'Open Preferences.', '<b>Preferences</b>']) {
      const p = drawn(preferencesLinked(text, () => {}));
      expect(p.textContent).toBe(text);
      expect(p.querySelector('button, b')).toBeNull();
    }
  });
});
