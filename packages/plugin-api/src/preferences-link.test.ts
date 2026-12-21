// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import { preferencesLinked, type PreferencesLinkTarget } from './preferences-link.ts';

/** `fragment` in a paragraph, as a sentence is drawn. */
function drawn(fragment: DocumentFragment): HTMLParagraphElement {
  const p = document.createElement('p');
  p.append(fragment);
  return p;
}

const BEFORE = 'To stop being asked, set Agents may read in ';
const MAY_READ: PreferencesLinkTarget = { pane: 'agents', setting: 'Agents may read' };

describe('a Preferences setting named in a sentence (#1879)', () => {
  it('is a link that opens the pane at the setting, and the sentence reads as it did', () => {
    const open = vi.fn<(target: PreferencesLinkTarget) => void>();
    const p = drawn(preferencesLinked(BEFORE, MAY_READ, '.', open));
    expect(p.textContent).toBe(`${BEFORE}Preferences › Agents.`);
    const link = p.querySelector('button');
    expect(link?.textContent).toBe('Preferences › Agents');
    expect(link?.type).toBe('button');
    expect(link?.className).toBe('rl-prefs-link');
    expect(link?.getAttribute('aria-label')).toBe('Open Preferences › Agents at Agents may read');
    // A button, never a link that navigates.
    expect(p.querySelector('a')).toBeNull();
    link?.click();
    expect(open).toHaveBeenCalledWith(MAY_READ);
  });

  it('names each pane by its own words, and opens it alone when no setting is named', () => {
    for (const [pane, name] of [
      ['general', 'General'],
      ['appearance', 'Appearance'],
      ['editor', 'Editor'],
      ['agents', 'Agents'],
      ['shortcuts', 'Shortcuts'],
    ] as const) {
      const open = vi.fn<(target: PreferencesLinkTarget) => void>();
      const link = drawn(preferencesLinked('See ', { pane }, '', open)).querySelector('button');
      expect(link?.textContent).toBe(`Preferences › ${name}`);
      expect(link?.getAttribute('aria-label')).toBe(`Open Preferences › ${name}`);
      link?.click();
      expect(open).toHaveBeenCalledWith({ pane });
    }
  });

  it('never makes a link of words in the text around it, whoever wrote them', () => {
    // An agent's name in the words before: they stay text, and the link is the app's own.
    const open = vi.fn<(target: PreferencesLinkTarget) => void>();
    const before = 'Redlines can’t keep Preferences › General to one folder. ' + BEFORE;
    const p = drawn(preferencesLinked(before, MAY_READ, ' <b>Preferences › Shortcuts</b>', open));
    const links = [...p.querySelectorAll('button')];
    expect(links.map((link) => link.textContent)).toEqual(['Preferences › Agents']);
    expect(p.querySelector('b')).toBeNull();
    links[0]?.click();
    expect(open).toHaveBeenCalledWith(MAY_READ);
  });

  it('is its own action inside something that acts on a click', () => {
    const outer = vi.fn();
    const p = drawn(preferencesLinked(BEFORE, MAY_READ, '.', () => {}));
    p.addEventListener('click', outer);
    p.querySelector('button')?.click();
    expect(outer).not.toHaveBeenCalled();
  });

  it('takes the look of the links around it', () => {
    const p = drawn(preferencesLinked(BEFORE, MAY_READ, '.', () => {}, 'rl-live-line-log'));
    expect(p.querySelector('button')?.className).toBe('rl-prefs-link rl-live-line-log');
  });

  it('is plain text where Preferences can’t be opened', () => {
    const p = drawn(preferencesLinked(BEFORE, MAY_READ, '.', undefined));
    expect(p.textContent).toBe(`${BEFORE}Preferences › Agents.`);
    expect(p.querySelector('button')).toBeNull();
  });
});
