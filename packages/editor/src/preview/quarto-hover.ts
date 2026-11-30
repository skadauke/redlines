// The cards of cross-references and citations (#1355), as Quarto's HTML shows them with
// `crossrefs-hover` and `citations-hover`: a pointer at rest on `@fig-sketch` shows the figure it
// points to, and on `[@knuth1984]` the full reference, after the pause that a link's hint takes
// (links.ts). Under the card's text, "⌘-click to go" says how to get there, where there is a place to
// go. A press, a key, a scroll or an edit puts the card away; a plain click still puts the caret in
// the link to edit it.

import { type Extension, StateEffect, StateField } from '@codemirror/state';
import {
  EditorView,
  showTooltip,
  type Tooltip,
  ViewPlugin,
  type ViewUpdate,
} from '@codemirror/view';
import { clickName } from './links.ts';

/** What a link's card shows, built when it shows: its body, and whether ⌘-click goes anywhere. */
export interface LinkCard {
  body: HTMLElement;
  goes: boolean;
}

/** The card of each drawn reference or citation, which its widget sets in `toDOM`. */
export const linkCards = new WeakMap<HTMLElement, (view: EditorView) => LinkCard | null>();

/** How long the pointer rests on a link before its card shows, in ms: a link's hint's pause. */
const DELAY = 400;

/** The card shown: where its link starts, and what it shows. */
interface Shown {
  pos: number;
  build: (view: EditorView) => LinkCard | null;
}

const setCard = StateEffect.define<Shown | null>();

const cardField = StateField.define<Shown | null>({
  create: () => null,
  update(value, tr) {
    const set = tr.effects.findLast((effect) => effect.is(setCard));
    if (set) return set.value;
    // The text moved: the link may be gone, or elsewhere.
    return tr.docChanged ? null : value;
  },
  provide: (field) =>
    showTooltip.from(field, (shown): Tooltip | null =>
      shown
        ? {
            pos: shown.pos,
            above: true,
            // As a link's hint: a link on the first lines would otherwise show no card.
            clip: false,
            create(view) {
              const dom = document.createElement('div');
              dom.className = 'rl-xref-card';
              // What it says is the link's own description already (its `aria-description`), so
              // it isn't read twice, as a link's hint isn't.
              dom.setAttribute('aria-hidden', 'true');
              const card = shown.build(view);
              if (card) {
                dom.append(card.body);
                if (card.goes) {
                  const hint = document.createElement('div');
                  hint.className = 'rl-xref-card-hint';
                  hint.textContent = `${view.state.facet(clickName)} to go`;
                  dom.append(hint);
                }
              }
              return { dom };
            },
          }
        : null,
    ),
});

/** The drawn reference or citation an event's target is in, if it has a card. */
function linkOf(view: EditorView, target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  const link = target.closest<HTMLElement>('.rl-xref, .rl-cite');
  return link && view.contentDOM.contains(link) && linkCards.has(link) ? link : null;
}

const hover = ViewPlugin.fromClass(
  class {
    private over: HTMLElement | null = null;
    private timer: ReturnType<typeof setTimeout> | undefined;
    private readonly view: EditorView;

    constructor(view: EditorView) {
      this.view = view;
      view.scrollDOM.addEventListener('mousemove', this.move);
      view.scrollDOM.addEventListener('mouseleave', this.leave);
      view.scrollDOM.addEventListener('mousedown', this.leave, true);
      const page = view.dom.ownerDocument;
      page.addEventListener('scroll', this.leave, true);
      page.addEventListener('keydown', this.key, true);
    }

    update(update: ViewUpdate) {
      if (update.docChanged) this.release();
    }

    destroy() {
      const { scrollDOM } = this.view;
      scrollDOM.removeEventListener('mousemove', this.move);
      scrollDOM.removeEventListener('mouseleave', this.leave);
      scrollDOM.removeEventListener('mousedown', this.leave, true);
      const page = this.view.dom.ownerDocument;
      page.removeEventListener('scroll', this.leave, true);
      page.removeEventListener('keydown', this.key, true);
      clearTimeout(this.timer);
    }

    private readonly move = (event: MouseEvent) => {
      const link = linkOf(this.view, event.target);
      if (link === this.over) return;
      this.forget();
      if (!link) return;
      this.over = link;
      this.timer = setTimeout(() => {
        const build = linkCards.get(link);
        if (this.over !== link || !build || !link.isConnected) return;
        // A card of the review, or a link's hint, is showing: two on one place would cover each
        // other.
        if (this.view.state.facet(showTooltip).some(Boolean)) return;
        const pos = this.view.posAtDOM(link);
        this.view.dispatch({ effects: setCard.of({ pos, build }) });
      }, DELAY);
    };

    private readonly leave = () => this.forget();

    /** A key puts the card away, but for the one held to ⌘-click. */
    private readonly key = (event: KeyboardEvent) => {
      if (!['Meta', 'Control', 'Shift', 'Alt'].includes(event.key)) this.forget();
    };

    private release() {
      clearTimeout(this.timer);
      this.over = null;
    }

    private forget() {
      this.release();
      if (this.view.state.field(cardField, false)) {
        this.view.dispatch({ effects: setCard.of(null) });
      }
    }
  },
);

/** The card in the interface's card look, as a link's hint and the notifications are. */
const theme = EditorView.baseTheme({
  '&light .cm-tooltip.rl-xref-card, &dark .cm-tooltip.rl-xref-card': {
    border: '1px solid var(--rl-rule)',
    borderRadius: '8px',
    backgroundColor: 'var(--rl-card)',
    boxShadow: 'var(--rl-shadow)',
    color: 'var(--rl-ink)',
    padding: '10px 12px',
    maxWidth: 'min(28rem, 90vw)',
    fontFamily: 'var(--rl-font-ui)',
    fontSize: 'var(--rl-size-ui)',
    lineHeight: '1.4',
    pointerEvents: 'none',
  },
  '.rl-xref-card-title': { fontWeight: '600' },
  '.rl-xref-card-text': { color: 'var(--rl-ink-2)', marginTop: '4px' },
  '.rl-xref-card-entry + .rl-xref-card-entry': { marginTop: '6px' },
  // A table's first rows: the header in the ink, the cells in the card's gray, each on its rule, cut
  // short where a cell is long (the card has one width).
  '.rl-xref-card-table': {
    width: '100%',
    marginTop: '6px',
    borderCollapse: 'collapse',
    tableLayout: 'fixed',
    fontSize: 'var(--rl-size-ui-small)',
  },
  '.rl-xref-card-table th, .rl-xref-card-table td': {
    padding: '2px 8px 2px 0',
    textAlign: 'left',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    borderBottom: '1px solid var(--rl-rule)',
  },
  '.rl-xref-card-table th': { fontWeight: '600', color: 'var(--rl-ink)' },
  '.rl-xref-card-table td': { color: 'var(--rl-ink-2)' },
  '.rl-xref-card-more': {
    marginTop: '4px',
    fontSize: 'var(--rl-size-ui-small)',
    color: 'var(--rl-ink-2)',
  },
  '.rl-xref-card-image': {
    display: 'block',
    maxWidth: '100%',
    maxHeight: '220px',
    margin: '0 auto 6px',
    borderRadius: '4px',
  },
  '.rl-xref-card-math': { textAlign: 'center', padding: '4px 0' },
  '.rl-xref-card-tex': { fontFamily: 'var(--rl-font-mono)' },
  '.rl-xref-card-hint': {
    marginTop: '8px',
    fontSize: 'var(--rl-size-ui-small)',
    color: 'var(--rl-ink-2)',
  },
});

/** The cards of cross-references and citations, shown on hover. */
export function linkCardsOnHover(): Extension {
  return [cardField, hover, theme];
}
