// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { LiveLine } from '../runs.ts';
import { type Bubble, type BubbleView, createBubble } from './bubble.ts';
import { fakeLayout } from './fake-layout.ts';
import type { AskTurn } from './session.ts';

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
  document.head.replaceChildren();
});

const noop = () => {};
const CLAUDE = { id: 'claude', name: 'Claude' };
const CODEX = { id: 'codex', name: 'Codex' };

function make(): Bubble {
  const bubble = createBubble({
    submit: noop,
    close: noop,
    stop: noop,
    consent: noop,
    dismiss: noop,
    makeComment: noop,
    openWindow: noop,
    copy: noop,
    has: () => true,
    show: noop,
    resized: noop,
    focusDocument: noop,
  });
  document.body.append(bubble.el);
  return bubble;
}

const view = (over: Partial<BubbleView> = {}): BubbleView => ({
  turns: [],
  pending: null,
  line: null,
  draft: '',
  canOpenWindow: false,
  ...over,
});
const turn = (question: string, answer: string, agent = CLAUDE): AskTurn => ({
  question,
  answer,
  agent,
});
const running = (status: string): LiveLine => ({
  kind: 'running',
  agent: 'claude',
  agentName: 'Claude',
  status,
});

const exchangeOf = (bubble: Bubble) => {
  const found = bubble.el.querySelector<HTMLElement>('.rl-qa-exchange');
  if (!found) throw new Error('No exchange');
  return found;
};

/** The changes made to `target`'s children, however deep, until it is stopped. */
function watch(target: Element) {
  const records: MutationRecord[] = [];
  const observer = new MutationObserver((list) => records.push(...list));
  observer.observe(target, { childList: true, subtree: true });
  return {
    async changes() {
      await new Promise((resolve) => setTimeout(resolve, 0));
      observer.disconnect();
      return {
        records,
        removed: records.flatMap((record) => [...record.removedNodes]),
        added: records.flatMap((record) => [...record.addedNodes]),
      };
    },
  };
}

describe('the bubble’s exchange', () => {
  it('is a polite live region', () => {
    const bubble = make();
    expect(exchangeOf(bubble).getAttribute('aria-live')).toBe('polite');
  });

  it('says an answer used the web, and only then (#529)', () => {
    const bubble = make();
    bubble.render(
      view({
        turns: [{ ...turn('Is it true?', 'Yes [1].'), web: true }, turn('And this?', 'No.')],
      }),
    );
    const notes = [...exchangeOf(bubble).children].map(
      (block) => block.querySelector('.rl-qa-web')?.textContent ?? null,
    );
    expect(notes).toEqual(['Used the web for this answer.', null]);
  });

  it('names, over each answer, the agent that gave it', () => {
    const bubble = make();
    bubble.render(
      view({
        turns: [turn('What is a lien?', 'A claim.', CLAUDE), turn('Agreed?', 'Yes.', CODEX)],
      }),
    );
    const names = [...bubble.el.querySelectorAll('.rl-note-name')].map((n) => n.textContent);
    expect(names).toEqual(['Claude', 'Codex']);
    // Each in the turn of its own answer.
    const blocks = [...exchangeOf(bubble).children];
    expect(blocks.map((block) => block.querySelector('.rl-note-name')?.textContent)).toEqual([
      'Claude',
      'Codex',
    ]);
    expect(blocks.map((block) => block.querySelector('.rl-qa-answer')?.textContent)).toEqual([
      'A claim.',
      'Yes.',
    ]);
  });

  it('shows a question that waits with no name, as there is no answer to put it over', () => {
    const bubble = make();
    bubble.render(view({ pending: 'What?', line: running('Starting…') }));
    expect(exchangeOf(bubble).textContent).toBe('What?');
    expect(bubble.el.querySelector('.rl-note-name')).toBeNull();
    // An empty question is shown as what it asks.
    bubble.render(view({ pending: '  ', line: running('Starting…') }));
    expect(exchangeOf(bubble).textContent).toBe('Explain this in the context of the document.');
  });

  it('changes nothing in the exchange for a tick of the run’s status', async () => {
    const bubble = make();
    const first = turn('What is a lien?', 'A claim [1].\n\nSources:\n[1] "x"');
    bubble.render(view({ turns: [first], pending: 'And?', line: running('Reading') }));
    const exchange = exchangeOf(bubble);
    const before = [...exchange.children];
    const answerBefore = before[0]?.querySelector('.rl-qa-answer');
    const seen = watch(exchange);
    // A new array of the same turns, as the session makes one, and a new status.
    bubble.render(view({ turns: [first], pending: 'And?', line: running('Searching') }));
    bubble.render(view({ turns: [first], pending: 'And?', line: running('Thinking') }));
    const { records } = await seen.changes();
    expect(exchange.children).toHaveLength(before.length);
    before.forEach((node, at) => expect(exchange.children[at]).toBe(node));
    expect(exchange.children[0]?.querySelector('.rl-qa-answer')).toBe(answerBefore);
    // Not a node of it was touched, so nothing is said again.
    expect(records).toEqual([]);
    // The line itself did change, in place.
    expect(bubble.el.querySelector('.rl-live-line-text')?.textContent).toBe('Thinking');
  });

  it('adds a new question after the earlier turns, and its answer to it, and takes nothing away', async () => {
    const bubble = make();
    const first = turn('What is a lien?', 'A claim.');
    bubble.render(view({ turns: [first] }));
    const exchange = exchangeOf(bubble);
    const firstBlock = exchange.children[0];
    const seen = watch(exchange);

    bubble.render(view({ turns: [first], pending: 'Who holds it?', line: running('Starting…') }));
    const waiting = exchange.children[1];
    expect(waiting?.textContent).toBe('Who holds it?');

    const second = turn('Who holds it?', 'The Lender.', CODEX);
    bubble.render(view({ turns: [first, second] }));
    const { removed, added } = await seen.changes();

    // The first turn is the node it was; the question that waited is the node that was answered.
    expect(exchange.children).toHaveLength(2);
    expect(exchange.children[0]).toBe(firstBlock);
    expect(exchange.children[1]).toBe(waiting);
    expect(waiting?.querySelector('.rl-qa-answer')?.textContent).toBe('The Lender.');
    expect(waiting?.querySelector('.rl-note-name')?.textContent).toBe('Codex');
    expect(waiting?.querySelectorAll('.rl-qa-question')).toHaveLength(1);
    // The region was only added to: the waiting turn, then what answered it.
    expect(removed).toEqual([]);
    expect(added).toContain(waiting);
    expect(
      added.some((node) => node instanceof HTMLElement && node.classList.contains('rl-qa-answer')),
    ).toBe(true);
    expect(added.some((node) => node === firstBlock || firstBlock?.contains(node))).toBe(false);
  });

  it('takes away the question that was stopped, and nothing else', () => {
    const bubble = make();
    const first = turn('What is a lien?', 'A claim.');
    bubble.render(view({ turns: [first], pending: 'And?', line: running('Starting…') }));
    const exchange = exchangeOf(bubble);
    const firstBlock = exchange.children[0];
    expect(exchange.children).toHaveLength(2);
    bubble.render(view({ turns: [first] }));
    expect(exchange.children).toHaveLength(1);
    expect(exchange.children[0]).toBe(firstBlock);
    // And another question after it is a new turn.
    bubble.render(view({ turns: [first], pending: 'Again?', line: running('Starting…') }));
    expect(exchange.children).toHaveLength(2);
    expect(exchange.children[1]?.textContent).toBe('Again?');
  });

  it('draws again, from the first turn that is not the one it shows, what is not as it was', () => {
    const bubble = make();
    const one = turn('One?', 'One.');
    const two = turn('Two?', 'Two.');
    bubble.render(view({ turns: [one, two] }));
    const exchange = exchangeOf(bubble);
    const [oneBlock, twoBlock] = [...exchange.children];
    const other = turn('Other?', 'Other.', CODEX);
    bubble.render(view({ turns: [one, other] }));
    expect(exchange.children).toHaveLength(2);
    expect(exchange.children[0]).toBe(oneBlock);
    expect(exchange.children[1]).not.toBe(twoBlock);
    expect(exchange.children[1]?.textContent).toContain('Other.');
    expect(twoBlock?.isConnected).toBe(false);
    // Nothing at all: all taken away.
    bubble.render(view());
    expect(exchange.children).toHaveLength(0);
  });

  it('shows an answer that has no unsafe HTML in it, whatever the answer says', () => {
    const bubble = make();
    bubble.render(view({ turns: [turn('What?', '<img src=x onerror=alert(1)> and <b>bold</b>')] }));
    expect(exchangeOf(bubble).querySelector('img, b')).toBeNull();
    expect(exchangeOf(bubble).textContent).toContain('<img src=x onerror=alert(1)>');
  });
});

describe('the bubble’s suggested next question (#1380)', () => {
  it('shows the last answer’s suggestion in the empty follow-up field, and Tab takes it', () => {
    const bubble = make();
    document.body.append(bubble.el);
    // Before an answer the field explains on Return, and suggests nothing.
    bubble.render(view());
    const field = bubble.el.querySelector('textarea')!;
    expect(field.placeholder).toBe('Ask about this, or press Return');
    bubble.render(view({ turns: [{ ...turn('Q', 'A lien is a claim.'), next: 'Who holds it?' }] }));
    expect(field.placeholder).toBe('Who holds it?');
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    field.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(true);
    expect(field.value).toBe('Who holds it?');
    expect(bubble.written).toBe(true);
  });

  it('keeps Tab in the field with no suggestion, and leaves Shift-Tab to reach the agent’s menu', () => {
    // "Tab should not switch the focus to the model selector": Stephan, on #1380.
    const bubble = make();
    document.body.append(bubble.el);
    bubble.render(view({ turns: [turn('Q', 'A lien is a claim.')] }));
    const field = bubble.el.querySelector('textarea')!;
    expect(field.placeholder).toBe('Ask a follow-up');
    const tab = new KeyboardEvent('keydown', { key: 'Tab', bubbles: true, cancelable: true });
    field.dispatchEvent(tab);
    expect(tab.defaultPrevented).toBe(true);
    expect(field.value).toBe('');
    const back = new KeyboardEvent('keydown', {
      key: 'Tab',
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    field.dispatchEvent(back);
    expect(back.defaultPrevented).toBe(false);
    // The row, with the agent's menu and Ask, comes before the field in the keyboard's order, so
    // that Shift-Tab reaches them; the field is drawn above it.
    const composer = bubble.el.querySelector('.rl-qa-composer')!;
    expect(composer.firstElementChild?.classList).toContain('rl-note-box-row');
    expect(composer.lastElementChild).toBe(field);
    expect(document.getElementById('rl-qa-style')?.textContent).toMatch(
      /\.rl-qa-composer > textarea \{ order: -1; \}/,
    );
  });

  it('puts the suggestion away on Esc, which still closes the bubble at one press', () => {
    const bubble = make();
    document.body.append(bubble.el);
    bubble.render(view({ turns: [{ ...turn('Q', 'A.'), next: 'And then?' }] }));
    const field = bubble.el.querySelector('textarea')!;
    const esc = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    field.dispatchEvent(esc);
    expect(esc.defaultPrevented).toBe(false);
    expect(field.placeholder).toBe('Ask a follow-up');
  });
});

describe('the bubble’s agent menu (#507, #1379)', () => {
  const MODELS = [
    { id: 'opus', name: 'Opus' },
    { id: 'sonnet', name: 'Sonnet' },
  ];
  const choice = (model?: string) => ({ agent: CLAUDE, models: MODELS, model });
  const agents = [
    { ...CLAUDE, state: { found: true, signedIn: true }, models: MODELS },
    { ...CODEX, state: { found: true, signedIn: true } },
  ] as unknown as BubbleView['agents'];

  it('shows the agent and its model at the lower left', () => {
    const bubble = make();
    bubble.render(view({ choice: choice('sonnet'), agents }));
    const row = bubble.el.querySelector('.rl-note-box-row');
    const who = row?.firstElementChild;
    expect(who?.classList).toContain('rl-qa-who');
    expect(who?.classList).toContain('rl-agent-button');
    expect(who?.textContent).toBe('Claude· Sonnet');
  });

  it('picks the agent and its model in one menu, and gives the keyboard back to the field', () => {
    const picked: [string, string | undefined | null][] = [];
    let listed = 0;
    const bubble = createBubble({
      submit: noop,
      close: noop,
      stop: noop,
      pick: (agent, model) => picked.push([agent, model]),
      listAgents: () => listed++,
      consent: noop,
      dismiss: noop,
      makeComment: noop,
      openWindow: noop,
      copy: noop,
      has: () => true,
      show: noop,
      resized: noop,
      focusDocument: noop,
    });
    document.body.append(bubble.el);
    bubble.render(view({ choice: choice(), agents }));
    bubble.el.querySelector<HTMLButtonElement>('.rl-qa-who')!.click();
    expect(listed).toBe(1);
    const rows = [...document.querySelectorAll<HTMLButtonElement>('.rl-agent-row')];
    expect(rows.map((row) => row.querySelector('.rl-agent-item-name')?.textContent)).toEqual([
      'Claude',
      'Codex',
    ]);
    rows[0]!.dispatchEvent(new Event('pointerenter'));
    [...document.querySelectorAll<HTMLButtonElement>('.rl-agent-model-row')][1]!.click();
    rows[1]!.click();
    expect(picked).toEqual([
      ['claude', 'opus'],
      ['codex', null],
    ]);
    expect(document.activeElement).toBe(bubble.el.querySelector('textarea'));
    bubble.destroy();
    expect(document.querySelector('.rl-agent-menu')).toBeNull();
  });

  it('shows nothing before the agent is known, and is off while the agent works', () => {
    const bubble = make();
    bubble.render(view());
    expect(bubble.el.querySelector<HTMLElement>('.rl-qa-who')?.hidden).toBe(true);
    bubble.render(view({ choice: { agent: CLAUDE, models: [], model: undefined } }));
    expect(bubble.el.querySelector<HTMLElement>('.rl-qa-who')?.hidden).toBe(false);
    bubble.render(view({ choice: choice(), pending: 'Q' }));
    expect(bubble.el.querySelector<HTMLButtonElement>('.rl-qa-who')?.disabled).toBe(true);
  });
});

describe('the bubble’s least height (#1589)', () => {
  const answered = view({ turns: [turn('When does it ship?', 'In April, after the review.')] });
  /** A line of the bubble's text at the theme's own size is 19, and two are held of the answer. */
  const TWO_LINES = 38;
  const PADDING = 9;
  /** The question over two lines and the agent's name, 62 high, then an answer of seven lines. */
  const TURN = { block: 62 + 126, answerAt: 62, answer: 126 };

  /** A bubble with an answer, laid out as `parts` say, and measured as it is when it changes. */
  function laidOut(parts: Parameters<typeof fakeLayout>[1], view = answered) {
    const bubble = make();
    bubble.el.style.paddingBottom = `${PADDING}px`;
    bubble.render(view);
    const chrome = fakeLayout(bubble.el, parts);
    bubble.render(view);
    return { bubble, chrome };
  }
  const floor = (px: number) => `min(${px}px, calc(100vh - 32px))`;

  it('holds its field, its agent row, the question, the agent’s name and two lines of the answer, however small it was made', () => {
    // The exchange is squeezed away (`shown` 0) in a box made too small for it, as Stephan saw.
    const { bubble, chrome } = laidOut({
      all: 188,
      shown: 0,
      actions: 28,
      composer: 80,
      turn: TURN,
    });
    expect(bubble.el.style.minHeight).toBe(floor(chrome + PADDING + 62 + TWO_LINES));
  });

  it('holds the same when its answer is shown at its full height, which it never exceeds', () => {
    const { bubble, chrome } = laidOut({
      all: 188,
      shown: 188,
      actions: 28,
      composer: 80,
      turn: TURN,
    });
    expect(bubble.el.style.minHeight).toBe(floor(chrome + PADDING + 62 + TWO_LINES));
  });

  it('counts the two lines from the answer, whatever is above it: a question of three lines', () => {
    const { bubble, chrome } = laidOut({
      all: 206,
      shown: 0,
      actions: 28,
      composer: 80,
      turn: { block: 80 + 126, answerAt: 80, answer: 126 },
    });
    expect(bubble.el.style.minHeight).toBe(floor(chrome + PADDING + 80 + TWO_LINES));
  });

  it('holds the whole of an answer of one line', () => {
    const { bubble, chrome } = laidOut({
      all: 80,
      shown: 0,
      actions: 28,
      composer: 80,
      turn: { block: 62 + 18, answerAt: 62, answer: 18 },
    });
    expect(bubble.el.style.minHeight).toBe(floor(chrome + PADDING + 62 + 18));
  });

  it('holds a question that waits for its answer, up to three lines of it', () => {
    const waiting = () => view({ pending: 'What?', line: running('Reading the document') });
    const long = laidOut(
      {
        all: 100,
        shown: 0,
        live: 24,
        composer: 0,
        turn: { block: 100, answerAt: null, answer: 0 },
      },
      waiting(),
    );
    expect(long.bubble.el.style.minHeight).toBe(floor(long.chrome + PADDING + 57));
    const short = laidOut(
      { all: 30, shown: 0, live: 24, composer: 0, turn: { block: 30, answerAt: null, answer: 0 } },
      waiting(),
    );
    expect(short.bubble.el.style.minHeight).toBe(floor(short.chrome + PADDING + 30));
  });

  it('holds only its field and agent row before there is an exchange', () => {
    const { bubble, chrome } = laidOut({ all: 0, shown: 0, composer: 80 }, view());
    expect(bubble.el.style.minHeight).toBe(floor(chrome + PADDING));
  });

  it('grows as what it holds does: a field of more lines, a live line', () => {
    const parts = { all: 188, shown: 120, actions: 28, composer: 80, turn: TURN };
    const { bubble, chrome } = laidOut(parts);
    expect(bubble.el.style.minHeight).toBe(floor(chrome + PADDING + 62 + TWO_LINES));
    // The person types a longer question: the field is 40 higher, and the bubble must be too.
    const taller = fakeLayout(bubble.el, { ...parts, composer: 120 });
    bubble.el.querySelector('textarea')!.dispatchEvent(new Event('input', { bubbles: true }));
    expect(bubble.el.style.minHeight).toBe(floor(taller + PADDING + 62 + TWO_LINES));
    expect(taller).toBe(chrome + 40);
    // The agent starts on the next question: a live line of two lines' height, and the question
    // that waits is the newest turn.
    const working = view({ turns: answered.turns, pending: 'And then?', line: running('Reading') });
    bubble.render(working);
    const live = fakeLayout(bubble.el, {
      all: 188,
      shown: 120,
      live: 36,
      composer: 0,
      turn: { block: 30, answerAt: null, answer: 0 },
    });
    bubble.render(working);
    expect(bubble.el.style.minHeight).toBe(floor(live + PADDING + 30));
  });

  it('follows the text size, as every length of the bubble does', () => {
    const { bubble } = laidOut({ all: 188, shown: 0, actions: 28, composer: 80, turn: TURN });
    // The note scale is 2: a line is twice the theme's own. happy-dom reads no custom property
    // from a style, so the one that is read is said.
    vi.spyOn(window, 'getComputedStyle').mockReturnValue({
      getPropertyValue: (name: string) => (name === '--rl-note-scale' ? '2' : ''),
      paddingBottom: `${PADDING}px`,
    } as unknown as CSSStyleDeclaration);
    const chrome = fakeLayout(bubble.el, {
      all: 188,
      shown: 0,
      actions: 28,
      composer: 80,
      turn: TURN,
    });
    bubble.render(answered);
    expect(bubble.el.style.minHeight).toBe(floor(chrome + PADDING + 62 + TWO_LINES * 2));
  });

  it('counts the two lines from the lines the answer is laid out in, where it can: a short first paragraph and the margin under it', () => {
    const { bubble, chrome } = laidOut({
      all: 188,
      shown: 0,
      actions: 28,
      composer: 80,
      turn: TURN,
    });
    const answer = bubble.el.querySelector<HTMLElement>('.rl-qa-answer')!;
    // The answer starts at 68 (6 of padding, and 62 of the question and the name above it). One
    // paragraph of a line (68–86), the next 6 under it, of two lines (92–110, 110–128): the second
    // line ends 42 from the answer's top, not 38.
    const lines = new Map<string, DOMRect[]>();
    answer.replaceChildren(
      ...['Yes.', 'In April, after the review.'].map((text) => {
        const p = document.createElement('p');
        p.textContent = text;
        return p;
      }),
    );
    lines.set('Yes.', [{ top: 68, bottom: 86, height: 18 } as DOMRect]);
    lines.set('In April, after the review.', [
      { top: 92, bottom: 110, height: 18 } as DOMRect,
      { top: 110, bottom: 128, height: 18 } as DOMRect,
    ]);
    vi.spyOn(Range.prototype, 'getClientRects').mockImplementation(function (this: Range) {
      return (lines.get(this.startContainer.textContent ?? '') ?? []) as unknown as DOMRectList;
    });
    bubble.render(answered);
    expect(bubble.el.style.minHeight).toBe(floor(chrome + PADDING + 62 + 42));
  });
});

describe('the bubble’s field when the bubble is made narrower (#1589)', () => {
  /** Drags the right edge of the bubble by `dx`. */
  function dragRight(bubble: Bubble, dx: number): void {
    const grip = bubble.el.querySelector<HTMLElement>('.rl-qa-edge-right')!;
    const at = (type: string, x: number) =>
      grip.dispatchEvent(
        new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: 100 }),
      );
    at('pointerdown', 100);
    at('pointermove', 100 + dx);
    at('pointerup', 100 + dx);
  }

  it('is as high as its text again at the new width, so that a suggestion that now wraps is not cut off', () => {
    const bubble = make();
    bubble.render(view({ turns: [{ ...turn('Q', 'A.'), next: 'Who decides when it ships?' }] }));
    const box = bubble.el.querySelector('textarea')!;
    // happy-dom reads a unitless line height as pixels: the field's own is said.
    box.style.lineHeight = '20px';
    // At this width the suggestion is one line; at the next it is two.
    let wrapped = 24;
    Object.defineProperty(box, 'scrollHeight', { configurable: true, get: () => wrapped });
    bubble.render(view({ turns: [{ ...turn('Q', 'A.'), next: 'Who decides when it ships?' }] }));
    expect(box.style.height).toBe('24px');
    wrapped = 48;
    dragRight(bubble, -40);
    expect(box.style.height).toBe('48px');
  });
});

describe('the bubble’s first-run question at a large text size (#1595)', () => {
  const asking: LiveLine = {
    kind: 'asking',
    agent: 'moby',
    agentName: 'Moby',
    folder: '/Users/ada/code/redlines',
    readLimit: 'machine',
    readOnly: true,
    toolbox: false,
  };

  it('holds its class while the question is up, which lets the question scroll, and for no other line', () => {
    const bubble = make();
    bubble.render(view({ pending: 'What?', line: asking }));
    expect(bubble.el.classList.contains('rl-qa-asking')).toBe(true);
    expect(bubble.el.querySelector('.rl-qa-live .rl-ask')).not.toBeNull();
    bubble.render(view({ pending: 'What?', line: running('Thinking…') }));
    expect(bubble.el.classList.contains('rl-qa-asking')).toBe(false);
    bubble.render(view({ turns: [turn('What?', 'It is.')] }));
    expect(bubble.el.classList.contains('rl-qa-asking')).toBe(false);
  });
});

describe('the bubble’s question of changes outside the selection (#1593)', () => {
  const asked = view({
    turns: [turn('Use the same wording everywhere.', 'The same phrase is in two more paragraphs.')],
    reach: {
      agentName: 'Claude',
      handle: 'claude-ada',
      count: 2,
      quotes: ['first passage', 'second passage'],
    },
  });

  /** A bubble that says what was answered to the question. */
  function asking() {
    const answers: string[] = [];
    const bubble = createBubble({
      submit: noop,
      close: noop,
      stop: noop,
      consent: noop,
      dismiss: noop,
      makeComment: noop,
      openWindow: noop,
      copy: noop,
      has: () => true,
      show: noop,
      resized: noop,
      focusDocument: noop,
      answerReach: (answer) => answers.push(answer),
    });
    document.body.append(bubble.el);
    return { bubble, answers };
  }
  const card = (bubble: Bubble) => bubble.el.querySelector<HTMLElement>('.rl-qa-reach');

  it('asks under the answer how many paragraphs the agent wants to change, and offers Allow and Only the Selection', () => {
    const { bubble, answers } = asking();
    bubble.render(asked);
    expect(card(bubble)?.hidden).toBe(false);
    expect(card(bubble)?.textContent).toContain('Claude wants to change 2 more paragraphs. Allow?');
    expect(card(bubble)?.textContent).toContain(
      'They are outside your selection. Changes stay suggestions you can reject.',
    );
    const buttons = [...card(bubble)!.querySelectorAll('button')];
    expect(buttons.map((button) => button.textContent)).toEqual(['Allow', 'Only the Selection']);
    buttons[0]!.click();
    buttons[1]!.click();
    expect(answers).toEqual(['allow', 'selection']);
    // It follows the answer in the exchange, and comes before the follow-up field.
    const at = (name: string) =>
      [...bubble.el.children].findIndex((child) => child.classList.contains(name));
    expect(at('rl-qa-exchange')).toBeLessThan(at('rl-qa-reach'));
    expect(at('rl-qa-reach')).toBeLessThan(at('rl-qa-composer'));
  });

  it('draws its dot in the agent’s color, as the document does, and gray where that is not known', () => {
    const { bubble } = asking();
    bubble.render(asked);
    expect(bubble.el.querySelector('.rl-qa-reach-title')?.classList).toContain('rl-author-0');
    bubble.render({ ...asked, agentColor: 3 });
    expect(bubble.el.querySelector('.rl-qa-reach-title')?.classList).toContain('rl-author-3');
    expect(bubble.el.querySelector('.rl-qa-reach-title')?.classList).not.toContain('rl-author-0');
  });

  it('says one paragraph for one, and goes when there is no question', () => {
    const { bubble } = asking();
    bubble.render({
      ...asked,
      reach: { agentName: 'Codex', handle: 'codex-ada', count: 1, quotes: ['passage'] },
    });
    expect(card(bubble)?.textContent).toContain('Codex wants to change 1 more paragraph. Allow?');
    bubble.render({ ...asked, reach: null });
    expect(card(bubble)?.hidden).toBe(true);
  });

  it('keeps the actions away while it asks, and gives them back', () => {
    const { bubble } = asking();
    bubble.render(asked);
    expect(bubble.el.querySelector<HTMLElement>('.rl-qa-actions')?.hidden).toBe(true);
    bubble.render({ ...asked, reach: null });
    expect(bubble.el.querySelector<HTMLElement>('.rl-qa-actions')?.hidden).toBe(false);
  });

  it('never takes the keyboard from the field', () => {
    const { bubble } = asking();
    bubble.render(view({ turns: asked.turns }));
    bubble.focusField();
    const field = bubble.el.querySelector('textarea')!;
    expect(document.activeElement).toBe(field);
    bubble.render(asked);
    expect(document.activeElement).toBe(field);
  });
});

describe('the bubble’s top edge takes hold of it (#1590)', () => {
  /** A bubble that says where it is moved to, and whose place is `left`, `top`. */
  function movable(left = 300, top = 120) {
    const moved: { left: number; top: number }[] = [];
    const bubble = createBubble({
      submit: noop,
      close: noop,
      stop: noop,
      consent: noop,
      dismiss: noop,
      makeComment: noop,
      openWindow: noop,
      copy: noop,
      has: () => true,
      show: noop,
      resized: noop,
      moved: (at) => moved.push(at),
      focusDocument: noop,
    });
    bubble.el.style.left = `${left}px`;
    bubble.el.style.top = `${top}px`;
    document.body.append(bubble.el);
    bubble.render(view());
    return { bubble, moved };
  }
  const grip = (bubble: Bubble) => bubble.el.querySelector<HTMLElement>('.rl-qa-grip')!;
  const pointer = (target: EventTarget, type: string, x: number, y: number, button = 0) =>
    target.dispatchEvent(
      new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y, button }),
    );

  it('has a strip along the top, which is no control and is not read out', () => {
    const { bubble } = movable();
    expect(grip(bubble)).not.toBeNull();
    expect(grip(bubble).getAttribute('aria-hidden')).toBe('true');
    expect(grip(bubble).parentElement).toBe(bubble.el);
    expect(document.getElementById('rl-qa-style')?.textContent).toMatch(
      /\.rl-qa-grip \{[^}]*cursor: grab;/,
    );
  });

  it('says where the bubble goes, from where it is, by how far the pointer went', () => {
    const { bubble, moved } = movable(300, 120);
    pointer(grip(bubble), 'pointerdown', 500, 130);
    pointer(window, 'pointermove', 530, 110);
    pointer(window, 'pointermove', 560, 95);
    pointer(window, 'pointerup', 560, 95);
    expect(moved).toEqual([
      { left: 330, top: 100 },
      { left: 360, top: 85 },
    ]);
  });

  it('says nothing for a press and no move, and nothing after the pointer is let go', () => {
    const { bubble, moved } = movable();
    pointer(grip(bubble), 'pointerdown', 500, 130);
    pointer(window, 'pointerup', 500, 130);
    pointer(window, 'pointermove', 600, 200);
    expect(moved).toEqual([]);
  });

  it('is not taken hold of by another button than the main one', () => {
    const { bubble, moved } = movable();
    pointer(grip(bubble), 'pointerdown', 500, 130, 2);
    pointer(window, 'pointermove', 600, 200);
    expect(moved).toEqual([]);
  });

  it('shows the grabbing hand while it is held, and no text is selected as it moves', () => {
    const { bubble } = movable();
    expect(bubble.el.classList).not.toContain('rl-qa-moving');
    pointer(grip(bubble), 'pointerdown', 500, 130);
    expect(bubble.el.classList).toContain('rl-qa-moving');
    pointer(window, 'pointerup', 500, 130);
    expect(bubble.el.classList).not.toContain('rl-qa-moving');
    const style = document.getElementById('rl-qa-style')?.textContent ?? '';
    expect(style).toMatch(/\.rl-qa-moving[^{]*\{[^}]*cursor: grabbing;/);
    expect(style).toMatch(/\.rl-qa-moving \{[^}]*user-select: none;/);
  });

  it('hangs the close button’s hint from the bubble’s right edge, so that it never reaches past it', () => {
    // Its hint is centered over the button, which is 3 px from the edge: hidden, it is still laid
    // out, and next to the window's edge it made the page scroll across.
    const rule = /\.rl-qa-close \.rl-hint \{([^}]*)\}/.exec(
      (movable(), document.getElementById('rl-qa-style')?.textContent ?? ''),
    )?.[1];
    expect(rule).toContain('left: auto;');
    expect(rule).toContain('right: 0;');
    expect(rule).toContain('transform: none;');
  });

  it('keeps the keyboard where it was: a press on the strip does not take it from the field', () => {
    const { bubble } = movable();
    const down = new PointerEvent('pointerdown', { bubbles: true, cancelable: true, button: 0 });
    grip(bubble).dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
  });
});

describe('the bubble’s list of the changes the agent suggested (#1593)', () => {
  const listed = view({
    turns: [turn('Can you tighten this?', 'Shorter, and it keeps the date.')],
    changes: { agentName: 'Claude', pending: 1, decided: null },
  });

  /** A bubble that says what the buttons of the list did. */
  function listing() {
    const calls: string[] = [];
    const bubble = createBubble({
      submit: noop,
      close: noop,
      stop: noop,
      consent: noop,
      dismiss: noop,
      makeComment: noop,
      openWindow: noop,
      copy: noop,
      has: () => true,
      show: noop,
      resized: noop,
      focusDocument: noop,
      decideChanges: (decision) => calls.push(decision),
      showChange: () => calls.push('show'),
    });
    document.body.append(bubble.el);
    return { bubble, calls };
  }
  const section = (bubble: Bubble) => bubble.el.querySelector<HTMLElement>('.rl-qa-changes');
  const title = (bubble: Bubble) =>
    section(bubble)?.querySelector('.rl-qa-changes-title')?.textContent;

  it('says how many changes there are, offers Accept, Reject and Show, and says that Undo takes them back', () => {
    const { bubble, calls } = listing();
    bubble.render(listed);
    expect(section(bubble)?.hidden).toBe(false);
    expect(title(bubble)).toBe('1 suggested change');
    const buttons = [...section(bubble)!.querySelectorAll('button')];
    expect(buttons.map((found) => found.textContent)).toEqual(['Accept', 'Reject', 'Show']);
    for (const found of buttons) found.click();
    expect(calls).toEqual(['accept', 'reject', 'show']);
    expect(section(bubble)?.textContent).toMatch(
      /Claude’s change is a tracked change in the text\. (⌘Z|Ctrl\+Z) takes it back\./,
    );
  });

  it('says them for several, and for another agent', () => {
    const { bubble } = listing();
    bubble.render({ ...listed, changes: { agentName: 'Codex', pending: 3, decided: null } });
    expect(title(bubble)).toBe('3 suggested changes');
    expect(section(bubble)?.textContent).toMatch(
      /Codex’s changes are tracked changes in the text\. (⌘Z|Ctrl\+Z) takes them back\./,
    );
  });

  it('draws its dot in the agent’s color, as the document does, and gray where that is not known', () => {
    const { bubble } = listing();
    bubble.render(listed);
    expect(section(bubble)?.querySelector('.rl-qa-changes-title')?.classList).toContain(
      'rl-author-0',
    );
    bubble.render({ ...listed, agentColor: 2 });
    expect(section(bubble)?.querySelector('.rl-qa-changes-title')?.classList).toContain(
      'rl-author-2',
    );
  });

  it('draws Accept and Reject with their icons, as the rail does, and Show quietly', () => {
    const { bubble } = listing();
    bubble.render(listed);
    const [accept, reject, show] = [...section(bubble)!.querySelectorAll('button')];
    expect(accept?.querySelector('svg')).not.toBeNull();
    expect(reject?.querySelector('svg')).not.toBeNull();
    expect(show?.querySelector('svg')).toBeNull();
    expect(show?.classList).toContain('rl-qa-changes-show');
  });

  it('comes after the answer and before the follow-up field, and is not there without changes', () => {
    const { bubble } = listing();
    bubble.render(view({ turns: listed.turns }));
    expect(section(bubble)?.hidden).toBe(true);
    bubble.render(listed);
    const at = (name: string) =>
      [...bubble.el.children].findIndex((child) => child.classList.contains(name));
    expect(at('rl-qa-exchange')).toBeLessThan(at('rl-qa-changes'));
    expect(at('rl-qa-changes')).toBeLessThan(at('rl-qa-composer'));
    bubble.render({ ...listed, changes: null });
    expect(section(bubble)?.hidden).toBe(true);
  });

  it('says what was done once none is left to decide, and that Undo takes it back', () => {
    const { bubble } = listing();
    bubble.render({
      ...listed,
      changes: { agentName: 'Claude', pending: 0, decided: 'accepted' },
    });
    expect(title(bubble)).toBe('Accepted');
    expect(section(bubble)?.querySelectorAll('button')).toHaveLength(0);
    expect(section(bubble)?.textContent).toMatch(/(⌘Z|Ctrl\+Z) takes it back\./);
    bubble.render({
      ...listed,
      changes: { agentName: 'Claude', pending: 0, decided: 'rejected' },
    });
    expect(title(bubble)).toBe('Rejected');
    // Nothing left and nothing done (decided elsewhere, or taken back): nothing is shown.
    bubble.render({ ...listed, changes: { agentName: 'Claude', pending: 0, decided: null } });
    expect(section(bubble)?.hidden).toBe(true);
  });

  it('is drawn again only when it changes, and never takes the keyboard from the field', () => {
    const { bubble } = listing();
    bubble.render(listed);
    bubble.focusField();
    const field = bubble.el.querySelector('textarea')!;
    expect(document.activeElement).toBe(field);
    const first = section(bubble)?.querySelector('button');
    bubble.render(listed);
    expect(section(bubble)?.querySelector('button')).toBe(first);
    first?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    expect(document.activeElement).toBe(field);
  });

  it('is a named group for a screen reader, which reads it when it changes', () => {
    const { bubble } = listing();
    bubble.render(listed);
    expect(section(bubble)?.getAttribute('role')).toBe('group');
    expect(section(bubble)?.getAttribute('aria-label')).toBe('Suggested changes');
    expect(section(bubble)?.getAttribute('aria-live')).toBe('polite');
  });
});
