// The tip that points at the sidebar's Chat tab (#1378): a card of the onboarding tour's look, with
// its arrow on the tab and the tab ringed, saying that every ask is kept there. It takes no focus,
// for the person is writing; OK, Esc, or a press anywhere else (the tab too) puts it away. It follows the tab while
// the window changes size.

import './onboarding.css';

export interface ChatTip {
  close(): void;
}

export interface ChatTipOptions {
  /** The Chat tab, where the tip points; null when the sidebar has none. */
  anchor: () => HTMLElement | null;
  /** Where the card is put: the window's own layer, as the tour's cards are. */
  container: HTMLElement;
  text: string;
  /** Called once, when the tip goes. */
  closed?: () => void;
}

export function showChatTip(options: ChatTipOptions): ChatTip | null {
  const anchor = options.anchor();
  if (!anchor) return null;
  const doc = anchor.ownerDocument;
  const win = doc.defaultView ?? window;

  const card = doc.createElement('div');
  card.className = 'rl-tour-card rl-chat-tip';
  card.setAttribute('role', 'note');
  card.setAttribute('aria-live', 'polite');
  const text = doc.createElement('div');
  text.className = 'rl-sheet-detail';
  text.textContent = options.text;
  const buttons = doc.createElement('div');
  buttons.className = 'rl-sheet-buttons';
  const ok = doc.createElement('button');
  ok.type = 'button';
  ok.className = 'rl-sheet-button rl-sheet-default';
  ok.textContent = 'OK';
  // A press on OK leaves the keyboard where it was.
  ok.addEventListener('mousedown', (event) => event.preventDefault());
  buttons.append(ok);
  card.append(text, buttons);

  /** Under the tab, the card's arrow over the tab's middle, inside the window. */
  const place = () => {
    const rect = anchor.getBoundingClientRect();
    const width = card.offsetWidth || 300;
    const middle = rect.left + rect.width / 2;
    const left = Math.max(12, Math.min(middle - width / 2, win.innerWidth - width - 12));
    card.style.left = `${left}px`;
    card.style.top = `${rect.bottom + 12}px`;
    card.style.setProperty('--rl-tour-arrow', `${Math.round(middle - left)}px`);
  };

  let open = true;
  const close = () => {
    if (!open) return;
    open = false;
    card.remove();
    anchor.classList.remove('rl-tour-target');
    ok.removeEventListener('click', close);
    anchor.removeEventListener('click', close);
    doc.removeEventListener('keydown', onKey, true);
    doc.removeEventListener('pointerdown', onPress, true);
    win.removeEventListener('resize', place);
    options.closed?.();
  };
  // Esc puts the tip away, and is left to whatever else it means; so does a press anywhere else.
  const onKey = (event: KeyboardEvent) => {
    if (event.key === 'Escape' && !event.isComposing) close();
  };
  const onPress = (event: Event) => {
    if (!(event.target instanceof Node) || !card.contains(event.target)) close();
  };

  ok.addEventListener('click', close);
  anchor.addEventListener('click', close);
  doc.addEventListener('keydown', onKey, true);
  doc.addEventListener('pointerdown', onPress, true);
  win.addEventListener('resize', place);
  anchor.classList.add('rl-tour-target');
  options.container.append(card);
  place();
  return { close };
}
