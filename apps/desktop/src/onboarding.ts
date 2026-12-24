// The first-launch onboarding (#1206, design §5.11a), in two parts for two windows. The Welcome mode
// of the Preferences window runs the setup's three screens, which need the app's install commands:
// you (name and handle), your agent, and the extras (three installs, each the app's own command and
// each skippable). The document window then runs the tour, a thing of its own (#1871), a short walk
// through the Welcome to Redlines document that points at the pen, the views button, the command
// palette (⇧⌘P), the sidebar and the report button (#1873).
// Neither owns storage or a command: everything goes through `WelcomeDeps` and `TourDeps`, so the
// windows and the tests give them theirs.

import { deriveHandle, toHandle } from './handle.ts';
import { createColorPicker } from './ui/color-picker.ts';
import './ui/onboarding.css';

export interface OnboardingAgent {
  id: string;
  name: string;
}

/** What an install said: whether it worked, and one line for the row. */
export interface InstallResult {
  ok: boolean;
  line: string;
}

export interface WelcomeDeps {
  /** The window's element the sheet is attached to. */
  container: HTMLElement;
  /** What the fields start with: what Preferences hold, else git's. */
  identity: { name: string; handle: string };
  /**
   * Where `identity` came from, said under the fields (#1869): absent when it is what Preferences
   * hold, or when the app found nothing. It goes once either field is edited, when it is no
   * longer true.
   */
  identityFrom?: string;
  saveIdentity(name: string, handle: string): void;
  /** The author color of your changes now, 1 to 8: the first, red, until you pick another (#1316). */
  color: number;
  saveColor(color: number): void;
  /** The agents found on this Mac. */
  agents(): Promise<OnboardingAgent[]>;
  /**
   * Why no agent can run on this system (agents-available.ts): the agent step says it, and the
   * skill isn't offered.
   */
  agentsUnavailable?: string;
  defaultAgent: string | null;
  saveDefaultAgent(id: string): void;
  /** Whether there is a Quick Look preview to turn on (only the app can say). */
  quickLook: boolean;
  /**
   * Whether the Quick Look preview and Finder's thumbnails are both on already (#1872): the row then
   * says so, and installs nothing. Resolves false where the app can't tell.
   */
  quickLookOn?: () => Promise<boolean>;
  install: {
    skills(agents: readonly OnboardingAgent[]): Promise<InstallResult>;
    quickLook(): Promise<InstallResult>;
    commandLine(): Promise<InstallResult>;
  };
  /** Gives the keyboard back to the window's own content. */
  restoreFocus(): void;
}

/** The cards of the tour, in order (#2351): three that wait for something done, and the last. */
type TourKey = 'pen' | 'views' | 'change' | 'done';

/** The views, as the tour counts them: the simple look is Redlines' own. */
export type TourView = 'clean' | 'simple' | 'redlines' | 'raw';

export interface TourDeps {
  /** The window's element the cards are attached to. */
  container: HTMLElement;
  /** Opens Welcome to Redlines in this window, where it holds nothing yet. */
  openWelcome(): Promise<void>;
  /**
   * What the first three cards point at, when it is drawn: the Redlines pen, the views button, and
   * the change the third card asks about. A card with nothing to point at stands in the middle of
   * the window, with no arrow, as the last does.
   */
  anchors: Record<Exclude<TourKey, 'done'>, () => HTMLElement | null>;
  /** Calls `changed` after each edit and each change of what the window shows; returns its stop. */
  watch(changed: () => void): () => void;
  /** How many changes in the document are the person's own. */
  ownChanges(): number;
  /** The view the window shows. */
  view(): TourView;
  /** Whether the change the third card points at is still to be accepted or rejected. */
  undecided(): boolean;
  /** The person's name, which their changes are signed with. */
  name(): string;
  /** Gives the keyboard back to the editor. */
  restoreFocus(): void;
}

/** How the Welcome mode ended: through its three screens, or skipped from any of them. */
type WelcomeEnd = 'finished' | 'skipped';

/** The setup's screens; the tour that follows has its own count (#1871). */
const STEPS = 3;

function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className?: string,
  text?: string,
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function button(label: string, primary = false): HTMLButtonElement {
  const b = el('button', `rl-sheet-button${primary ? ' rl-sheet-default' : ''}`, label);
  b.type = 'button';
  return b;
}

/**
 * The cards of the tour, in order (#2351). A word between `**` is drawn bold. The first three each
 * wait for the person to do what they say, and go on by themselves once it is done; Next goes on
 * without it.
 */
const TOUR: readonly { key: TourKey; title: string; text: string }[] = [
  {
    key: 'pen',
    title: 'Make a change',
    text: 'Track Changes is on. Type a few words anywhere in the document.',
  },
  {
    key: 'views',
    title: 'Switch views',
    text: 'Click here and try **Clean**, the text as it will read, and **Plain**, the Markdown itself. Then come back to **Redlines**.',
  },
  {
    key: 'change',
    title: 'Accept or reject',
    text: 'Bo suggested a change here. Hover over it and choose **Accept** or **Reject**.',
  },
  {
    key: 'done',
    title: 'You’re all set',
    text: 'Mention **@Claude** in a comment (⌥⌘M) and it answers in the thread. Press **⇧⌘P** to find any command. This document stays in **Help › Welcome to Redlines**.',
  },
];

/** How long a card shows that its step is done before the next card comes. */
export const TOUR_GO_ON_MS = 1200;

/** A line of text, with each word between `**` in a `<strong>`. */
function rich(text: string): (string | HTMLElement)[] {
  return text
    .split(/\*\*(.+?)\*\*/)
    .map((part, at) => (at % 2 ? el('strong', undefined, part) : part))
    .filter((part) => part !== '');
}

/** Runs the first three screens. Resolves when they end, finished, or skipped from any screen. */
export function runWelcome(deps: WelcomeDeps): Promise<WelcomeEnd> {
  return new Promise((resolve) => {
    const backdrop = el('div', 'rl-sheet-backdrop');
    const sheet = el('div', 'rl-sheet rl-onb');
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-modal', 'true');
    sheet.setAttribute('aria-labelledby', 'rl-onb-title');
    backdrop.append(sheet);
    deps.container.append(backdrop);
    let ended = false;

    const end = (how: WelcomeEnd) => {
      if (ended) return;
      ended = true;
      backdrop.remove();
      deps.restoreFocus();
      resolve(how);
    };

    /** The frame every screen shares: its place, its title, its body, and the buttons. */
    const frame = (
      step: number,
      title: string,
      detail: string,
      body: HTMLElement[],
      buttons: HTMLButtonElement[],
      onSkip: () => void,
    ) => {
      const place = el('div', 'rl-onb-step', `${step} of ${STEPS}`);
      const heading = el('div', 'rl-sheet-title rl-onb-title', title);
      heading.id = 'rl-onb-title';
      // The screen's words scroll in a window too short for them, and the buttons stay in view
      // under them (#1323).
      const content = el('div', 'rl-onb-content');
      content.append(place, heading, ...(detail ? [el('div', 'rl-sheet-detail', detail)] : []));
      content.append(...body);
      // An ordinary button like the two beside it, at the left, apart from them.
      const skipAll = button('Skip Setup');
      skipAll.classList.add('rl-onb-skip-all');
      skipAll.addEventListener('click', () => end('skipped'));
      const row = el('div', 'rl-sheet-buttons');
      row.append(skipAll, ...buttons);
      sheet.replaceChildren(content, row);
      sheet.dataset['step'] = String(step);
      // A field that is still hidden (the agents' list, until they are found) can't take the keys.
      const field = [...sheet.querySelectorAll<HTMLElement>('input, select')].find(
        (f) => !f.hidden,
      );
      if (field) field.focus();
      else buttons.at(-1)?.focus();
      backdrop.onkeydown = (event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          onSkip();
        } else if (event.key === 'Tab') {
          // The sheet is modal: the keyboard stays in it and reaches its buttons, and never the
          // Preferences under it, where a focused field would show no outline at all (#1868).
          // A stop is drawn: hidden by an attribute or by a style, its own or a box's around it
          // (#2193), it is no stop.
          const shown = (node: HTMLElement) => {
            for (let at: HTMLElement | null = node; at && at !== sheet; at = at.parentElement) {
              if (at.hidden) return false;
              const style = getComputedStyle(at);
              if (style.display === 'none' || style.visibility === 'hidden') return false;
            }
            return true;
          };
          const stops = [
            ...sheet.querySelectorAll<HTMLElement>('input, select, button, [tabindex]'),
          ].filter(
            (node) =>
              node.getAttribute('tabindex') !== '-1' &&
              !(node as HTMLButtonElement).disabled &&
              shown(node),
          );
          if (!stops.length) return;
          event.preventDefault();
          // From a stop, the next; from what isn't one (a swatch of the group that isn't the chosen
          // one, #2193), the stop after it in the sheet, or before it, never the first or the last.
          const active = document.activeElement as HTMLElement | null;
          const at = active ? stops.indexOf(active) : -1;
          const after =
            at >= 0 || !active || !sheet.contains(active)
              ? -1
              : stops.findIndex(
                  (stop) =>
                    (active.compareDocumentPosition(stop) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0,
                );
          const to =
            at < 0 && after >= 0
              ? event.shiftKey
                ? after - 1 < 0
                  ? stops.length - 1
                  : after - 1
                : after
              : event.shiftKey
                ? at <= 0
                  ? stops.length - 1
                  : at - 1
                : (at + 1) % stops.length;
          stops[to]?.focus();
        }
      };
    };

    // 1. You.
    const you = () => {
      const name = el('input', 'rl-sheet-field');
      name.type = 'text';
      name.value = deps.identity.name;
      name.setAttribute('aria-label', 'Name');
      name.placeholder = 'Your name';
      const handle = el('input', 'rl-sheet-field');
      handle.type = 'text';
      handle.value = deps.identity.handle;
      handle.setAttribute('aria-label', 'Handle');
      handle.placeholder = 'handle';
      handle.spellcheck = false;
      handle.autocomplete = 'off';
      // The handle follows the name until the person writes one of their own.
      let own = deps.identity.handle !== '' && deps.identity.handle !== deriveHandle(name.value);
      // Where the two came from, under them, until either is edited (#1869). Nothing when they
      // start empty: then nothing was filled in. Each field is described by it, so VoiceOver reads
      // it with the field. Edited, it would no longer be true: it goes, and with it the fields'
      // tie to it, but keeps its line, so that Skip and Continue don't move under the typing.
      const from =
        deps.identityFrom && (name.value || handle.value)
          ? el('div', 'rl-onb-note rl-onb-from', deps.identityFrom)
          : null;
      if (from) {
        from.id = 'rl-onb-from';
        for (const input of [name, handle]) input.setAttribute('aria-describedby', from.id);
      }
      const edited = () => {
        if (!from || from.classList.contains('is-gone')) return;
        from.classList.add('is-gone');
        for (const input of [name, handle]) input.removeAttribute('aria-describedby');
      };
      name.addEventListener('input', () => {
        if (!own) handle.value = deriveHandle(name.value);
        edited();
      });
      handle.addEventListener('input', () => {
        own = true;
        edited();
      });
      const fields = el('div', 'rl-onb-fields');
      const label = (text: string, input: HTMLElement) => {
        const l = el('label', 'rl-onb-label');
        l.append(el('span', undefined, text), input);
        return l;
      };
      fields.append(label('Name', name), label('Handle', handle));
      if (from) fields.append(from);
      // The color your changes and comments are drawn in, picked from the theme's eight (#1316).
      let color = deps.color;
      const sample = el('div', 'rl-color-sample');
      const showSample = () => {
        sample.style.setProperty('--rl-swatch', `var(--rl-author-${color})`);
        sample.replaceChildren(
          'Your changes will look like ',
          el('ins', undefined, 'this'),
          ' and ',
          el('del', undefined, 'this'),
          '.',
        );
      };
      const picker = createColorPicker({
        value: color,
        onChange: (next) => {
          color = next;
          showSample();
        },
      });
      showSample();
      const colorRow = el('div', 'rl-onb-label');
      colorRow.append(el('span', undefined, 'Your color'), picker.element, sample);
      fields.append(colorRow);
      const next = button('Continue', true);
      const skip = button('Skip');
      const go = (save: boolean) => {
        if (save) {
          if (name.value.trim()) {
            deps.saveIdentity(
              name.value.trim(),
              toHandle(handle.value) || deriveHandle(name.value),
            );
          }
          deps.saveColor(color);
        }
        agent();
      };
      next.addEventListener('click', () => go(true));
      skip.addEventListener('click', () => go(false));
      frame(
        1,
        'Who are you?',
        'Your name and handle go on the changes and comments you make, so the people you work with can tell who did what.',
        [fields],
        [skip, next],
        () => go(false),
      );
      backdrop.addEventListener('keydown', (event) => {
        // Return on a swatch chooses it, as a button does; it doesn't go on.
        if (event.target instanceof Element && event.target.closest('.rl-colors')) return;
        if (event.key === 'Enter' && sheet.dataset['step'] === '1') {
          event.preventDefault();
          go(true);
        }
      });
    };

    // 2. Your agent.
    const agent = () => {
      const found: { list: OnboardingAgent[] | null } = { list: null };
      const select = el('select', 'rl-sheet-field');
      select.setAttribute('aria-label', 'Default agent');
      const note = el('div', 'rl-onb-note', 'Looking for agents on this Mac…');
      const next = button('Continue', true);
      const skip = button('Skip');
      const go = (save: boolean) => {
        if (save && found.list?.length) deps.saveDefaultAgent(select.value);
        setup();
      };
      next.addEventListener('click', () => go(true));
      skip.addEventListener('click', () => go(false));
      // Hidden until the agents are found: the screen opens with Continue focused.
      select.hidden = true;
      frame(
        2,
        'Your agent',
        'An agent such as Claude or Codex answers when you @mention it in a comment or ask it a question.',
        [select, note],
        [skip, next],
        () => go(false),
      );
      void deps.agents().then(
        (list) => {
          if (ended || sheet.dataset['step'] !== '2') return;
          found.list = list;
          if (list.length === 0) {
            note.textContent =
              deps.agentsUnavailable ??
              'No agent was found on this Mac. You can add one later in Preferences › Agents.';
            next.disabled = true;
            return;
          }
          select.replaceChildren(
            ...list.map((a) => {
              const option = el('option', undefined, a.name);
              option.value = a.id;
              return option;
            }),
          );
          select.value = list.some((a) => a.id === deps.defaultAgent)
            ? (deps.defaultAgent as string)
            : (list[0]?.id ?? '');
          select.hidden = false;
          // The list takes the keys as it shows, unless the person has moved them on.
          if (document.activeElement === next || !sheet.contains(document.activeElement)) {
            select.focus();
          }
          note.textContent =
            list.length > 1
              ? 'Change it any time in Preferences › Agents.'
              : 'Found on this Mac. Preferences › Agents has its settings.';
        },
        () => {
          note.textContent = 'Couldn’t look for agents. Preferences › Agents has them.';
          next.disabled = true;
        },
      );
    };

    // 3. The extras: their list says what each is, with no line under the title (#1871).
    const setup = () => {
      const rows: { key: 'skills' | 'quickLook' | 'commandLine'; title: string; text: string }[] = [
        ...(deps.agentsUnavailable
          ? []
          : [
              {
                key: 'skills' as const,
                title: 'The Redlines skill',
                text: 'Teaches the agents on this Mac to read and write Redlines files.',
              },
            ]),
        ...(deps.quickLook
          ? [
              {
                key: 'quickLook' as const,
                title: 'Quick Look preview',
                text: 'Shows a document’s changes when you press Space on it in Finder, and its first page as its icon.',
              },
            ]
          : []),
        {
          key: 'commandLine',
          title: 'The redlines command',
          text: 'Lets a program or an agent in Terminal work on Redlines files.',
        },
      ];
      const checks = new Map<string, HTMLInputElement>();
      const results = new Map<string, HTMLElement>();
      const list = el('div', 'rl-onb-installs');
      for (const row of rows) {
        const item = el('label', 'rl-onb-install');
        const box = el('input');
        box.type = 'checkbox';
        box.checked = true;
        box.setAttribute('aria-label', row.title);
        checks.set(row.key, box);
        const words = el('span', 'rl-onb-install-words');
        const result = el('span', 'rl-onb-install-result');
        result.setAttribute('role', 'status');
        results.set(row.key, result);
        words.append(
          el('span', 'rl-onb-install-title', row.title),
          el('span', 'rl-onb-install-text', row.text),
          result,
        );
        item.append(box, words);
        list.append(item);
      }
      // Both already on: the row says so and asks for nothing (#1872).
      const quickLookBox = checks.get('quickLook');
      if (quickLookBox && deps.quickLookOn) {
        void deps.quickLookOn().then(
          (on) => {
            if (!on || busy || ended) return;
            quickLookBox.disabled = true;
            quickLookBox.checked = true;
            results.get('quickLook')!.textContent = 'Already on.';
          },
          () => {},
        );
      }
      const install = button('Install and Continue', true);
      const skip = button('Skip');
      let busy = false;
      skip.addEventListener('click', () => {
        if (!busy) end('finished');
      });
      install.addEventListener('click', () => {
        if (busy) return;
        busy = true;
        install.disabled = true;
        skip.disabled = true;
        void (async () => {
          const found = await deps.agents().catch(() => []);
          for (const row of rows) {
            const box = checks.get(row.key);
            // A box that is off, or that says it's done already, installs nothing.
            if (!box?.checked || box.disabled) continue;
            const result = results.get(row.key)!;
            result.textContent = 'Installing…';
            const done =
              row.key === 'skills'
                ? await deps.install.skills(found).catch(failed)
                : await deps.install[row.key]().catch(failed);
            result.textContent = done.line;
            result.classList.toggle('rl-onb-failed', !done.ok);
          }
          // The results stay in view until the person goes on.
          install.textContent = 'Continue';
          install.disabled = false;
          install.onclick = () => end('finished');
          busy = false;
        })();
      });
      frame(3, 'Extras', '', [list], [skip, install], () => !busy && end('finished'));
    };

    const failed = (error: unknown): InstallResult => ({
      ok: false,
      line: error instanceof Error ? error.message : String(error),
    });

    you();
  });
}

/**
 * Runs the tour (#2351): opens Welcome to Redlines, then one card at a time asks the person to make
 * a change, to switch views and back, and to accept or reject Bo's change, each going on by itself
 * once it is done, and ends with a card of what else there is. Next goes on at any time; Skip Tour
 * and Esc end it. The keyboard stays in the document while a card waits, so that the person can
 * type and choose; the last card takes it, for Done. Resolves when the tour ends.
 */
export async function runTour(deps: TourDeps): Promise<void> {
  await deps.openWelcome().catch(() => {});
  await new Promise<void>((resolve) => {
    let card: HTMLElement | null = null;
    let target: HTMLElement | null = null;
    let at = 0;
    let stopWatching: () => void = () => {};
    let goOn: ReturnType<typeof setTimeout> | undefined;
    const leave = () => {
      clearTimeout(goOn);
      stopWatching();
      stopWatching = () => {};
      target?.classList.remove('rl-tour-target');
      card?.remove();
      window.removeEventListener('resize', place);
    };
    const end = () => {
      leave();
      document.removeEventListener('keydown', onEscape);
      deps.restoreFocus();
      resolve();
    };
    // Esc ends the tour wherever the keyboard is, unless something took it first (a menu, a card).
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      end();
    };
    document.addEventListener('keydown', onEscape);

    /**
     * Under what it points at, the card's arrow over its middle; above it where there is no room
     * under it, the arrow on the card's lower edge. With nothing to point at, in the middle of the
     * window, with no arrow.
     */
    function place(): void {
      if (!card) return;
      const width = card.offsetWidth || 300;
      const height = card.offsetHeight;
      const rect = target?.getBoundingClientRect();
      card.classList.toggle('rl-tour-card-free', !rect);
      if (!rect) {
        card.style.left = `${Math.max(12, (window.innerWidth - width) / 2)}px`;
        card.style.top = `${Math.max(12, (window.innerHeight - height) / 2)}px`;
        return;
      }
      const middle = rect.left + rect.width / 2;
      const left = Math.max(12, Math.min(middle - width / 2, window.innerWidth - width - 12));
      const above = rect.bottom + 12 + height > window.innerHeight - 12 && rect.top - 12 > height;
      card.classList.toggle('rl-tour-card-above', above);
      card.style.left = `${left}px`;
      card.style.top = `${above ? rect.top - 12 - height : rect.bottom + 12}px`;
      card.style.setProperty('--rl-tour-arrow', `${Math.round(middle - left)}px`);
    }

    const next = () => {
      if (at >= TOUR.length - 1) end();
      else {
        at += 1;
        show();
      }
    };
    /** The step is done: the card says so a moment, then the next comes. */
    const done = () => {
      clearTimeout(goOn);
      const shown = at;
      goOn = setTimeout(() => {
        if (at === shown) next();
      }, TOUR_GO_ON_MS);
    };

    const show = () => {
      leave();
      const item = TOUR[at]!;
      const last = item.key === 'done';
      const cardEl = el('div', `rl-tour-card${last ? ' rl-tour-card-last' : ''}`);
      cardEl.setAttribute('role', 'dialog');
      cardEl.setAttribute('aria-label', item.title);
      cardEl.dataset['tourCard'] = item.key;
      // The tour counts its own cards: it is no step of the setup (#1871).
      const count = el('div', 'rl-onb-step', `${at + 1} of ${TOUR.length}`);
      const title = el('div', 'rl-sheet-title', item.title);
      const text = el('div', 'rl-sheet-detail');
      text.append(...rich(item.text));
      // What the person has done of the step, said as it is done.
      const progress = el('div', 'rl-tour-progress');
      progress.setAttribute('role', 'status');
      const buttons = el('div', 'rl-sheet-buttons');
      const skip = button('Skip Tour');
      const forward = button(last ? 'Done' : 'Next', true);
      skip.addEventListener('click', end);
      forward.addEventListener('click', next);
      buttons.append(...(last ? [forward] : [skip, forward]));
      cardEl.append(count, title, text, progress, buttons);
      deps.container.append(cardEl);
      card = cardEl;
      target = last ? null : deps.anchors[item.key as Exclude<TourKey, 'done'>]();
      target?.classList.add('rl-tour-target');
      place();
      window.addEventListener('resize', place);

      if (item.key === 'pen') {
        const before = deps.ownChanges();
        stopWatching = deps.watch(() => {
          if (deps.ownChanges() <= before || progress.childElementCount) return;
          const line = el('div', 'rl-tour-done');
          line.append(
            '✓ ',
            el('strong', undefined, 'That’s your change'),
            `, in your color, signed ${deps.name()}.`,
          );
          progress.append(line);
          place();
          done();
        });
      } else if (item.key === 'views') {
        // A tick for each view, as it is seen; Redlines only once the other two have been.
        const seen = new Set<'clean' | 'raw' | 'redlines'>();
        const ticks = (['clean', 'raw', 'redlines'] as const).map((view) => {
          const tick = el(
            'span',
            'rl-tour-tick',
            { clean: 'Clean', raw: 'Plain', redlines: 'Redlines' }[view],
          );
          tick.dataset['view'] = view;
          return tick;
        });
        progress.append(...ticks);
        const look = () => {
          const view = deps.view();
          const as = view === 'simple' ? 'redlines' : view;
          if (as === 'redlines' && !(seen.has('clean') && seen.has('raw'))) return;
          if (seen.has(as)) return;
          seen.add(as);
          for (const tick of ticks) {
            tick.classList.toggle('is-seen', seen.has(tick.dataset['view'] as 'clean'));
          }
          if (seen.size === 3) done();
        };
        stopWatching = deps.watch(look);
      } else if (item.key === 'change') {
        const decided = () => {
          if (deps.undecided() || progress.childElementCount) return;
          const line = el('div', 'rl-tour-done');
          line.append(
            '✓ ',
            el('strong', undefined, 'Decided'),
            '. The document keeps what you chose.',
          );
          progress.append(line);
          place();
          done();
        };
        stopWatching = deps.watch(decided);
        // Decided already, before the card came: it says so, and goes on.
        decided();
      }
      // The keyboard stays in the document while a card waits for what is done there.
      if (last) forward.focus();
      else deps.restoreFocus();
    };
    show();
  });
}
