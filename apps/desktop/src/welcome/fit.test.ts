// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { forwardKeys, naturalBottom } from './fit.ts';

describe('the first run’s window', () => {
  it('hands Escape and Tab pressed outside the card to it', () => {
    document.body.innerHTML =
      '<p id="words">Words</p><div class="rl-sheet-backdrop"><button id="a">A</button></div>';
    forwardKeys(document);
    const backdrop = document.querySelector('.rl-sheet-backdrop')!;
    const heard: string[] = [];
    backdrop.addEventListener('keydown', (event) => {
      heard.push(
        (event as KeyboardEvent).key + ((event as KeyboardEvent).shiftKey ? '+shift' : ''),
      );
      event.preventDefault();
    });
    const press = (target: Element | Document, key: string, shiftKey = false) => {
      const event = new KeyboardEvent('keydown', {
        key,
        shiftKey,
        bubbles: true,
        cancelable: true,
      });
      target.dispatchEvent(event);
      return event.defaultPrevented;
    };
    // From the body (a click on the card's words puts the focus there).
    expect(press(document.body, 'Escape')).toBe(true);
    expect(press(document.getElementById('words')!, 'Tab', true)).toBe(true);
    // Other keys are left to the page.
    expect(press(document.body, 'a')).toBe(false);
    // Inside the card the backdrop hears it once, as it always did.
    press(document.getElementById('a')!, 'Tab');
    expect(heard).toEqual(['Escape', 'Tab+shift', 'Tab']);
  });

  it('measures the card as tall as it would be with nothing scrolling', () => {
    document.body.innerHTML = '<div class="rl-onb"><div class="rl-onb-content"></div></div>';
    const card = document.querySelector<HTMLElement>('.rl-onb')!;
    const content = card.querySelector<HTMLElement>('.rl-onb-content')!;
    card.getBoundingClientRect = () => ({ bottom: 500 }) as DOMRect;
    Object.defineProperty(content, 'scrollHeight', { value: 620, configurable: true });
    Object.defineProperty(content, 'clientHeight', { value: 400 });
    expect(naturalBottom(card)).toBe(720);
    Object.defineProperty(content, 'scrollHeight', { value: 400, configurable: true });
    expect(naturalBottom(card)).toBe(500);
  });
});
