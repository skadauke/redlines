// The first-launch onboarding (#1206, design §5.11a), in two parts for two windows. The first run's
// own window (#2350) runs its screens, which need the app's install commands (#2351): a welcome in
// the website's words, three questions (you, your agents and the skill, Finder and Terminal: each
// install the app's own command, each skippable), and the offer to try it in a real document. The
// document window then runs the tour, a thing of its own (#1871), a short walk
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
  /** The app's icon, shown on the welcome; none where the page has none to show. */
  icon?: string;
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
  /**
   * Opens Welcome to Redlines for the tour: in this window, where it holds nothing yet, and then
   * resolves true; in a window of its own where this one holds the person's text, which runs the
   * tour there, and then resolves false and the tour shows nothing here.
   */
  openWelcome(): Promise<boolean>;
  /**
   * What the first three cards point at, when it is drawn: the Redlines pen, the views button, and
   * the parts of the change the third card asks about (each ringed). A card with nothing to point
   * at stands in the middle of the window, with no arrow, as the last does.
   */
  anchors: Record<Exclude<TourKey, 'done'>, () => readonly HTMLElement[]>;
  /** The keys the cards name, as the person sees them (⌥⌘]), from the window's shortcuts. */
  keys: {
    /** Review › Next Change, or null when the person took its key away. */
    nextChange: string | null;
  };
  /** Calls `changed` after each edit and each change of what the window shows; returns its stop. */
  watch(changed: () => void): () => void;
  /** How many changes in the document are the person's own. */
  ownChanges(): number;
  /** The view the window shows. */
  view(): TourView;
  /** Whether the change the third card points at is still to be accepted or rejected. */
  undecided(): boolean;
  /**
   * How many changes by others the document holds: the third card also goes on when the person
   * decides another one than it points at, so that it never waits for good.
   */
  othersChanges(): number;
  /**
   * Puts the caret right before the change the third card points at, and scrolls it into view, so
   * that Next Change goes to it, wherever the person typed.
   */
  toChange?(): void;
  /** The person's name, which their changes are signed with. */
  name(): string;
  /** Puts away what the tour's steps opened (Review Changes), as the last card shows. */
  tidy?(): void;
  /** Gives the keyboard back to the editor. */
  restoreFocus(): void;
}

/**
 * How the first run's window ended: `finished` on Try It, when the tour follows; `skipped` on Skip
 * Setup from any screen, or on New Empty Document.
 */
type WelcomeEnd = 'finished' | 'skipped';

/** Where the app writes the Redlines skill for each agent it writes it for (agents/skills.rs). */
const SKILL_FOLDERS: Record<string, string> = {
  claude: '~/.claude/skills',
  codex: '~/.agents/skills',
};

/** The questions, counted; the welcome and the offer to try it aren't (#2351), and the tour that
 * follows has its own count (#1871). */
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
    text: 'Bo suggested a change here. Hover over it and choose **Accept** or **Reject**{nextChange}.',
  },
  {
    key: 'done',
    title: 'You’re all set',
    text: 'Mention **@Claude** in a comment (⌥⌘M) and it answers in the thread. Press **⇧⌘P** to find any command. This document stays in **Help › Welcome to Redlines**.',
  },
];

/**
 * The tour's own key for Next while a card waits and the keys are in the document: ⌥⌘Return.
 * ⌥Return is the editor's (a new block, and a line break in a table cell), and no menu row or
 * editor key has this one.
 */
export const TOUR_NEXT_KEY = '⌥⌘↩';

/** Whether a key press is the tour's Next. */
function isNextKey(event: KeyboardEvent): boolean {
  return (
    event.key === 'Enter' && event.altKey && (event.metaKey || event.ctrlKey) && !event.shiftKey
  );
}

/** How long a card shows that its step is done before the next card comes. */
export const TOUR_GO_ON_MS = 1200;
/** How long after a card comes its words are put in the spoken region: after the page has it. */
export const TOUR_SPEAK_MS = 100;

/** A line of text, with each word between `**` in a `<strong>`. */
function rich(text: string): (string | HTMLElement)[] {
  return text
    .split(/\*\*(.+?)\*\*/)
    .map((part, at) => (at % 2 ? el('strong', undefined, part) : part))
    .filter((part) => part !== '');
}

/**
 * Runs the first run's screens (#2351): the welcome, the three questions (you, your agents, Finder
 * and Terminal) and the offer to try the app. Resolves `finished` on Try It, which the tour follows,
 * and `skipped` on Skip Setup from any screen or on New Empty Document.
 */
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

    // The answers so far, kept when the person goes Back and forth; each is saved when its screen's
    // Continue is pressed.
    const answers = {
      name: deps.identity.name,
      handle: deps.identity.handle,
      /** Whether the handle is the person's own, not the one the name gives. */
      ownHandle:
        deps.identity.handle !== '' && deps.identity.handle !== deriveHandle(deps.identity.name),
      /** Whether the caption that says where the two came from still holds. */
      fromHolds: true,
      color: deps.color,
      agent: deps.defaultAgent,
      skill: true,
      installs: { quickLook: true, commandLine: true } as Record<
        'quickLook' | 'commandLine',
        boolean
      >,
    };
    /** What the skill's install said, when it failed: the next screen says it. */
    let skillProblem: string | null = null;

    /**
     * The frame every screen shares: its place among the three questions (none for the welcome and
     * the last screen), its title, its words, and the buttons, with Skip Setup at the left unless
     * the screen gives its own. Esc is `onEscape`; Return, where no button or swatch has the keys, is
     * `onEnter`.
     */
    const frame = (screen: {
      step?: number;
      title: string;
      detail?: string;
      body: HTMLElement[];
      buttons: HTMLButtonElement[];
      left?: HTMLButtonElement;
      centered?: boolean;
      onEscape: () => void;
      onEnter?: () => void;
    }) => {
      const content = el('div', 'rl-onb-content');
      if (screen.step) content.append(el('div', 'rl-onb-step', `${screen.step} of ${STEPS}`));
      const heading = el('div', 'rl-sheet-title rl-onb-title', screen.title);
      heading.id = 'rl-onb-title';
      content.append(heading);
      if (screen.detail) content.append(el('div', 'rl-sheet-detail', screen.detail));
      content.append(...screen.body);
      let left = screen.left;
      if (!left) {
        // An ordinary button like the ones at the right, apart from them.
        left = button('Skip Setup');
        left.addEventListener('click', () => end('skipped'));
      }
      left.classList.add('rl-onb-skip-all');
      const row = el('div', 'rl-sheet-buttons');
      row.append(left, ...screen.buttons);
      sheet.replaceChildren(content, row);
      sheet.classList.toggle('rl-onb-centered', screen.centered === true);
      sheet.dataset['step'] = String(screen.step ?? 0);
      // A field that is still hidden (the agents' list, until they are found) can't take the keys.
      const field = [...sheet.querySelectorAll<HTMLElement>('input[type="text"], select')].find(
        (f) => !f.closest('[hidden]'),
      );
      if (field) field.focus();
      else screen.buttons.at(-1)?.focus();
      backdrop.onkeydown = (event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          screen.onEscape();
        } else if (event.key === 'Enter' && screen.onEnter) {
          // Return on a button presses it, and on a swatch chooses it; it doesn't go on.
          const target = event.target instanceof Element ? event.target : null;
          if (target?.closest('button, select, .rl-colors, input[type="checkbox"]')) return;
          event.preventDefault();
          screen.onEnter();
        } else if (event.key === 'Tab') {
          // The sheet is modal: the keyboard stays in it and reaches its buttons (#1868).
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

    const back = (to: () => void) => {
      const b = button('Back');
      b.addEventListener('click', to);
      return b;
    };

    // The welcome: what the app is, in the website's words, and nothing asked yet.
    const welcome = () => {
      const start = button('Get Started', true);
      start.addEventListener('click', you);
      const body: HTMLElement[] = [];
      if (deps.icon) {
        const icon = el('img', 'rl-onb-icon');
        icon.src = deps.icon;
        icon.alt = '';
        body.push(icon);
      }
      const line = el('p', 'rl-onb-tagline', 'The most beautiful Markdown editor. ');
      line.append(el('strong', 'rl-onb-accent', 'See every change.'));
      body.push(
        line,
        el(
          'p',
          'rl-onb-lede',
          'What you see is the document. When a colleague or an agent edits it, every change shows who made it, for you to accept or reject, and all of it stays in the plain Markdown file.',
        ),
        el('p', 'rl-onb-note rl-onb-ahead', 'Three short questions, then a document to try it in.'),
      );
      frame({
        title: 'Welcome to Redlines',
        body,
        buttons: [start],
        centered: true,
        onEscape: () => end('skipped'),
        onEnter: you,
      });
      // The icon goes first, above the title.
      const icon = sheet.querySelector('.rl-onb-icon');
      if (icon) sheet.querySelector('.rl-onb-content')?.prepend(icon);
    };

    // 1. You.
    const you = () => {
      const name = el('input', 'rl-sheet-field');
      name.type = 'text';
      name.value = answers.name;
      name.setAttribute('aria-label', 'Name');
      name.placeholder = 'Your name';
      const handle = el('input', 'rl-sheet-field');
      handle.type = 'text';
      handle.value = answers.handle;
      handle.setAttribute('aria-label', 'Handle');
      handle.placeholder = 'handle';
      handle.spellcheck = false;
      handle.autocomplete = 'off';
      // Where the two came from, under them, until either is edited (#1869). Nothing when they
      // start empty: then nothing was filled in. Each field is described by it, so VoiceOver reads
      // it with the field. Edited, it would no longer be true: it goes, and with it the fields'
      // tie to it, but keeps its line, so that the buttons don't move under the typing.
      const from =
        deps.identityFrom && (name.value || handle.value)
          ? el('div', 'rl-onb-note rl-onb-from', deps.identityFrom)
          : null;
      if (from) {
        from.id = 'rl-onb-from';
        if (answers.fromHolds) {
          for (const input of [name, handle]) input.setAttribute('aria-describedby', from.id);
        } else from.classList.add('is-gone');
      }
      const edited = () => {
        answers.fromHolds = false;
        if (!from || from.classList.contains('is-gone')) return;
        from.classList.add('is-gone');
        for (const input of [name, handle]) input.removeAttribute('aria-describedby');
      };
      // The handle follows the name until the person writes one of their own.
      name.addEventListener('input', () => {
        if (!answers.ownHandle) handle.value = deriveHandle(name.value);
        answers.name = name.value;
        answers.handle = handle.value;
        edited();
      });
      handle.addEventListener('input', () => {
        answers.ownHandle = true;
        answers.handle = handle.value;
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
      const sample = el('div', 'rl-color-sample');
      const showSample = () => {
        sample.style.setProperty('--rl-swatch', `var(--rl-author-${answers.color})`);
        sample.replaceChildren(
          'Your changes will look like ',
          el('ins', undefined, 'this'),
          ' and ',
          el('del', undefined, 'this'),
          '.',
        );
      };
      const picker = createColorPicker({
        value: answers.color,
        onChange: (next) => {
          answers.color = next;
          showSample();
        },
      });
      showSample();
      const colorRow = el('div', 'rl-onb-label');
      colorRow.append(el('span', undefined, 'Your color'), picker.element, sample);
      fields.append(colorRow);
      const next = button('Continue', true);
      const go = (save: boolean) => {
        if (save) {
          if (name.value.trim()) {
            deps.saveIdentity(
              name.value.trim(),
              toHandle(handle.value) || deriveHandle(name.value),
            );
          }
          deps.saveColor(answers.color);
        }
        agents();
      };
      next.addEventListener('click', () => go(true));
      frame({
        step: 1,
        title: 'Sign your changes',
        detail:
          'Your name goes on every change and comment you make, so the people you work with can tell who did what.',
        body: [fields],
        buttons: [back(welcome), next],
        // Esc goes on without saving, as Skip did.
        onEscape: () => go(false),
        onEnter: () => go(true),
      });
    };

    // 2. Your agents: the ones found, which one answers, and the skill, which is theirs.
    const agents = () => {
      const found: { list: OnboardingAgent[] | null } = { list: null };
      const list = el('div', 'rl-onb-agents');
      list.hidden = true;
      const pick = el('label', 'rl-onb-pick');
      const select = el('select', 'rl-sheet-field');
      select.setAttribute('aria-label', 'Answers when no agent is named');
      // Kept as it is chosen, so that Back and Continue come back to it.
      select.addEventListener('change', () => {
        answers.agent = select.value;
      });
      pick.append(el('span', undefined, 'Answers when no agent is named'), select);
      pick.hidden = true;
      const skill = installRow(
        'skill',
        'Teach them Redlines',
        'Installs the Redlines skill for the agents found, so they keep changes and comments when they edit a Markdown file outside Redlines.',
        answers.skill,
      );
      skill.item.hidden = true;
      skill.box.addEventListener('change', () => {
        answers.skill = skill.box.checked;
      });
      // It says what is found as it is found, for VoiceOver too, and holds the keys until then.
      const note = el('div', 'rl-onb-note', 'Looking for agents on this Mac…');
      note.setAttribute('role', 'status');
      note.tabIndex = -1;
      const next = button('Continue', true);
      // Continue waits for the agents: before they are found it would go on with nothing chosen
      // and nothing installed.
      next.disabled = true;
      let busy = false;
      const go = (save: boolean) => {
        if (busy) return;
        if (save && found.list === null) return;
        const agentsFound = found.list ?? [];
        if (save && agentsFound.length) {
          answers.agent = select.value;
          deps.saveDefaultAgent(select.value);
        }
        if (
          !save ||
          !agentsFound.some((agent) => Object.hasOwn(SKILL_FOLDERS, agent.id)) ||
          !answers.skill ||
          deps.agentsUnavailable
        ) {
          extras();
          return;
        }
        // The skill installs as Continue is pressed: it writes a few files, and the next screen
        // says so only when it failed.
        busy = true;
        next.disabled = true;
        skill.result.textContent = 'Installing…';
        void deps.install
          .skills(agentsFound)
          .catch(failed)
          .then((done) => {
            busy = false;
            skillProblem = done.ok ? null : done.line;
            if (!ended && sheet.dataset['step'] === '2') extras();
          });
      };
      next.addEventListener('click', () => go(true));
      frame({
        step: 2,
        title: 'Your agents',
        detail:
          'Mention an agent in a comment, or ask it about what you selected. It answers in the document, and its edits are changes in its own name.',
        body: [list, pick, skill.item, note],
        buttons: [back(you), next],
        onEscape: () => go(false),
      });
      note.focus();
      /** The agents are known: Continue goes on, and takes the keys if the note had them. */
      const settled = () => {
        next.disabled = false;
        if (document.activeElement === note || !sheet.contains(document.activeElement)) {
          if (pick.hidden) next.focus();
          else select.focus();
        }
      };
      void deps.agents().then(
        (all) => {
          if (ended || sheet.dataset['step'] !== '2') return;
          found.list = all;
          if (all.length === 0) {
            settled();
            note.textContent =
              deps.agentsUnavailable ??
              'No agent was found on this Mac. Redlines runs Claude, Codex and OpenClaw agents: add one any time in Preferences › Agents.';
            return;
          }
          list.replaceChildren(
            ...all.map((agent) => {
              const row = el('div', 'rl-onb-agent');
              row.append(
                el('span', 'rl-onb-agent-name', agent.name),
                el('span', 'rl-onb-agent-where', 'Found on this Mac'),
              );
              return row;
            }),
          );
          list.hidden = false;
          select.replaceChildren(
            ...all.map((a) => {
              const option = el('option', undefined, a.name);
              option.value = a.id;
              return option;
            }),
          );
          select.value = all.some((a) => a.id === answers.agent)
            ? (answers.agent as string)
            : (all[0]?.id ?? '');
          // With one agent there is nothing to choose: it answers.
          pick.hidden = all.length < 2;
          // Only Claude and Codex take the skill: with neither found there is nothing to offer.
          const takers = all.filter((agent) => Object.hasOwn(SKILL_FOLDERS, agent.id));
          skill.item.hidden = !!deps.agentsUnavailable || !takers.length;
          // Where the skill is written, for the agents found.
          const folders = takers.map((agent) => SKILL_FOLDERS[agent.id]!);
          if (folders.length) {
            skill.text.textContent = `Writes the Redlines skill to ${folders.join(' and ')}, so that the agents keep changes and comments when they edit a Markdown file outside Redlines. An older copy is kept beside it.`;
          }
          note.textContent =
            'OpenClaw, or another kind of agent: Preferences › Agents › Add Agent…';
          settled();
        },
        () => {
          if (ended || sheet.dataset['step'] !== '2') return;
          found.list = [];
          note.textContent = 'Couldn’t look for agents. Preferences › Agents has them.';
          settled();
        },
      );
    };

    /** A row of a checkbox, its title and its line, and a line for what its install said. */
    function installRow(key: string, title: string, text: string, checked: boolean) {
      const item = el('label', 'rl-onb-install');
      item.dataset['install'] = key;
      const box = el('input');
      box.type = 'checkbox';
      box.checked = checked;
      box.setAttribute('aria-label', title);
      const words = el('span', 'rl-onb-install-words');
      const result = el('span', 'rl-onb-install-result');
      result.setAttribute('role', 'status');
      words.append(
        el('span', 'rl-onb-install-title', title),
        el('span', 'rl-onb-install-text', text),
        result,
      );
      item.append(box, words);
      const textEl = words.querySelector<HTMLElement>('.rl-onb-install-text')!;
      return { item, box, result, text: textEl };
    }

    // 3. Finder and Terminal: the two installs left, each said in a line.
    const extras = () => {
      const rows: { key: 'quickLook' | 'commandLine'; title: string; text: string }[] = [
        ...(deps.quickLook
          ? [
              {
                key: 'quickLook' as const,
                title: 'Quick Look preview',
                text: 'Press Space on a document in Finder to see it with its changes. Its icon shows its first page.',
              },
            ]
          : []),
        {
          key: 'commandLine',
          title: 'The redlines command',
          text: 'Lets programs and agents in Terminal work on Redlines files.',
        },
      ];
      const made = rows.map((row) => ({
        ...row,
        ...installRow(row.key, row.title, row.text, answers.installs[row.key]),
      }));
      const list = el('div', 'rl-onb-installs');
      list.append(...made.map((row) => row.item));
      const install = button('Install and Continue', true);
      // With nothing checked there is nothing to install: the button says what it does.
      const label = () => {
        install.textContent = made.some((row) => row.box.checked && !row.box.disabled)
          ? 'Install and Continue'
          : 'Continue';
      };
      for (const row of made) {
        row.box.addEventListener('change', () => {
          answers.installs[row.key] = row.box.checked;
          label();
        });
      }
      // Both already on: the row says so and asks for nothing (#1872).
      const quickLook = made.find((row) => row.key === 'quickLook');
      if (quickLook && deps.quickLookOn) {
        void deps.quickLookOn().then(
          (on) => {
            if (!on || busy || ended) return;
            quickLook.box.disabled = true;
            quickLook.box.checked = true;
            quickLook.result.textContent = 'Already on.';
            label();
          },
          () => {},
        );
      }
      const problem = skillProblem
        ? el(
            'div',
            'rl-onb-note rl-onb-failed',
            `The Redlines skill: ${skillProblem}${skillProblem.includes('Preferences') ? '' : ' Preferences › Agents can try it again.'}`,
          )
        : null;
      let busy = false;
      let done = false;
      const go = () => {
        if (busy) return;
        if (done) {
          ready();
          return;
        }
        const chosen = made.filter((row) => row.box.checked && !row.box.disabled);
        if (!chosen.length) {
          ready();
          return;
        }
        busy = true;
        install.disabled = true;
        void (async () => {
          for (const row of chosen) {
            row.result.textContent = 'Installing…';
            const said = await deps.install[row.key]().catch(failed);
            row.result.textContent = said.line;
            row.result.classList.toggle('rl-onb-failed', !said.ok);
          }
          // The results stay in view until the person goes on.
          busy = false;
          done = true;
          install.textContent = 'Continue';
          install.disabled = false;
          install.focus();
        })();
      };
      install.addEventListener('click', go);
      const before = back(agents);
      frame({
        step: 3,
        title: 'Finder and Terminal',
        detail:
          'Two things Redlines can add to this Mac. You can add either later in Preferences › General.',
        body: [list, ...(problem ? [problem] : [])],
        buttons: [before, install],
        onEscape: () => !busy && ready(),
      });
      label();
    };

    // The offer: the document to try it in, or an empty one.
    const ready = () => {
      const tryIt = button('Try It', true);
      tryIt.addEventListener('click', () => end('finished'));
      const empty = button('New Empty Document');
      empty.addEventListener('click', () => end('skipped'));
      const paper = el('div', 'rl-onb-paper');
      paper.setAttribute('aria-hidden', 'true');
      // Two lines of the document, each with a change in its author's color and its bar.
      const line = (author: number, words: (string | HTMLElement)[]) => {
        const p = el('p', 'rl-onb-paper-bar');
        p.style.setProperty('--rl-onb-author', `var(--rl-author-${author})`);
        p.append(...words);
        return p;
      };
      paper.append(
        el('div', 'rl-onb-paper-title', 'Welcome to Redlines'),
        line(2, [
          'The changes',
          el('ins', undefined, ' and comments'),
          ' live inside the plain file…',
        ]),
        line(3, [
          'so it opens ',
          el('del', undefined, 'in every Markdown editor'),
          el('ins', undefined, 'anywhere'),
          '.',
        ]),
        el('p', 'rl-onb-paper-turn', 'Your turn: type anywhere.'),
      );
      frame({
        title: 'Try it in a real document',
        detail:
          'A short document is ready, with changes and a comment in it. Four small things to try, about a minute. It stays in Help › Welcome to Redlines.',
        body: [paper],
        buttons: [tryIt],
        left: empty,
        centered: true,
        onEscape: () => end('skipped'),
        onEnter: () => end('finished'),
      });
    };

    const failed = (error: unknown): InstallResult => ({
      ok: false,
      line: error instanceof Error ? error.message : String(error),
    });

    welcome();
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
  // Where the person's text is in this window, the tour is in a window of its own.
  if (!(await deps.openWelcome().catch(() => true))) return;
  await new Promise<void>((resolve) => {
    let card: HTMLElement | null = null;
    let targets: readonly HTMLElement[] = [];
    let key: TourKey = 'pen';
    let at = 0;
    let stopWatching: () => void = () => {};
    let goOn: ReturnType<typeof setTimeout> | undefined;
    let speak: ReturnType<typeof setTimeout> | undefined;
    // What a screen reader says as each card comes, since the keys stay in the document (#2351).
    // The region is in the page, empty, before anything is said in it: one made and filled at once
    // is not always read.
    const spoken = el('div', 'rl-tour-spoken');
    spoken.setAttribute('aria-live', 'polite');
    deps.container.append(spoken);
    const ring = (on: boolean) => {
      for (const target of targets) target.classList.toggle('rl-tour-target', on);
    };
    const leave = () => {
      clearTimeout(goOn);
      clearTimeout(speak);
      stopWatching();
      stopWatching = () => {};
      ring(false);
      targets = [];
      card?.remove();
      window.removeEventListener('resize', place);
      document.removeEventListener('scroll', place, true);
    };
    const end = () => {
      leave();
      spoken.remove();
      document.removeEventListener('keydown', onEscape);
      document.removeEventListener('keydown', onNext, true);
      deps.restoreFocus();
      resolve();
    };
    // Esc ends the tour wherever the keyboard is, unless something took it first (a menu, a card)
    // or an input method is composing.
    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      event.preventDefault();
      end();
    };
    // ⌥⌘Return goes on, as Next does, before the document can take it.
    const onNext = (event: KeyboardEvent) => {
      if (!isNextKey(event) || event.isComposing) return;
      event.preventDefault();
      event.stopPropagation();
      next();
    };
    document.addEventListener('keydown', onEscape);
    document.addEventListener('keydown', onNext, true);

    /**
     * What the card points at now: still in the page, found again if the page drew it anew, and
     * drawn (a part of a change that is gone, or not drawn, gives no place).
     */
    const shown = (): readonly HTMLElement[] => {
      // Not drawn when the card came (scrolled out of the drawn part), or drawn anew since.
      if (key !== 'done' && (!targets.length || targets.some((target) => !target.isConnected))) {
        ring(false);
        targets = deps.anchors[key]().filter((target) => target.isConnected);
        ring(true);
      }
      return targets.filter((target) => {
        const rect = target.getBoundingClientRect();
        return rect.width > 0 || rect.height > 0;
      });
    };

    /**
     * Under what it points at, the card's arrow over its middle; above it where there is no room
     * under it, the arrow on the card's lower edge. The third card stands under the paragraph that
     * holds the change, so that it covers none of the change. With nothing to point at, in the
     * middle of the window, with no arrow.
     */
    function place(): void {
      if (!card) return;
      const width = card.offsetWidth || 300;
      const height = card.offsetHeight;
      const now = shown();
      card.classList.toggle('rl-tour-card-free', !now.length);
      if (!now.length) {
        card.style.left = `${Math.max(12, (window.innerWidth - width) / 2)}px`;
        card.style.top = `${Math.max(12, (window.innerHeight - height) / 2)}px`;
        return;
      }
      const rects = now.map((target) => target.getBoundingClientRect());
      const top = Math.min(...rects.map((r) => r.top));
      const first = rects[0]!;
      const middle = first.left + first.width / 2;
      const block = key === 'change' ? now[0]!.closest<HTMLElement>('.cm-line') : null;
      const bottom = block
        ? block.getBoundingClientRect().bottom
        : Math.max(...rects.map((r) => r.bottom));
      const left = Math.max(12, Math.min(middle - width / 2, window.innerWidth - width - 12));
      const above = bottom + 12 + height > window.innerHeight - 12 && top - 12 > height;
      card.classList.toggle('rl-tour-card-above', above);
      card.style.left = `${left}px`;
      card.style.top = `${above ? top - 12 - height : bottom + 12}px`;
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
      const shownAt = at;
      goOn = setTimeout(() => {
        if (at === shownAt) next();
      }, TOUR_GO_ON_MS);
    };

    const show = () => {
      leave();
      const item = TOUR[at]!;
      key = item.key;
      const last = item.key === 'done';
      const cardEl = el('div', `rl-tour-card${last ? ' rl-tour-card-last' : ''}`);
      cardEl.setAttribute('role', 'dialog');
      cardEl.setAttribute('aria-label', item.title);
      cardEl.dataset['tourCard'] = item.key;
      // The tour counts its own cards: it is no step of the setup (#1871).
      const count = el('div', 'rl-onb-step', `${at + 1} of ${TOUR.length}`);
      const title = el('div', 'rl-sheet-title', item.title);
      const words = item.text.replace(
        '{nextChange}',
        deps.keys.nextChange ? `, or press **${deps.keys.nextChange}** and then **A**` : '',
      );
      const text = el('div', 'rl-sheet-detail');
      text.append(...rich(words));
      // What the person has done of the step, said as it is done.
      const progress = el('div', 'rl-tour-progress');
      progress.setAttribute('role', 'status');
      const buttons = el('div', 'rl-sheet-buttons');
      const skip = button('Skip Tour');
      const forward = button(last ? 'Done' : 'Next', true);
      skip.addEventListener('click', end);
      forward.addEventListener('click', next);
      buttons.append(...(last ? [forward] : [skip, forward]));
      // While the keys are in the document, the card says which keys are its buttons'.
      const hint = last ? null : el('div', 'rl-tour-keys', `${TOUR_NEXT_KEY} Next · Esc Skip Tour`);
      cardEl.append(count, title, text, progress, ...(hint ? [hint] : []), buttons);
      deps.container.append(cardEl);
      card = cardEl;
      // The change in view, with the caret before it, for the keys the card names.
      if (item.key === 'change') deps.toChange?.();
      targets = last ? [] : deps.anchors[item.key as Exclude<TourKey, 'done'>]();
      ring(true);
      place();
      window.addEventListener('resize', place);
      // The card follows what it points at as the document scrolls.
      document.addEventListener('scroll', place, true);
      const say = `${item.title}, ${at + 1} of ${TOUR.length}. ${words.replaceAll('**', '')}${hint ? ` ${TOUR_NEXT_KEY} for Next, Esc to skip the tour.` : ''}`;
      speak = setTimeout(() => {
        spoken.textContent = say;
      }, TOUR_SPEAK_MS);

      /** The step is done: a line that says so, read as it comes, and the next card. */
      const said = (strong: string, rest: string) => {
        const line = el('div', 'rl-tour-done');
        line.append('✓ ', el('strong', undefined, strong), rest);
        progress.append(line);
        place();
        done();
      };
      if (item.key === 'pen') {
        const before = deps.ownChanges();
        stopWatching = deps.watch(() => {
          if (deps.ownChanges() <= before || progress.childElementCount) return;
          said('That’s your change', `, in your color, signed ${deps.name()}.`);
        });
      } else if (item.key === 'views') {
        // A tick for each view, as it is seen; Redlines only once the other two have been. Each
        // says whether it was seen in words too, for a screen reader.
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
            if (!seen.has(tick.dataset['view'] as 'clean') || tick.classList.contains('is-seen'))
              continue;
            tick.classList.add('is-seen');
            tick.append(el('span', 'rl-tour-spoken', ', seen'));
          }
          if (seen.size === 3) done();
        };
        stopWatching = deps.watch(look);
      } else if (item.key === 'change') {
        const before = deps.othersChanges();
        // Bo's change, or another that the person decided instead: the card goes on either way.
        const decided = () => {
          if (progress.childElementCount) return;
          if (deps.undecided() && deps.othersChanges() >= before) return;
          said('Decided', '. The document keeps what you chose.');
        };
        stopWatching = deps.watch(decided);
        // Decided already, before the card came: it says so, and goes on.
        decided();
      }
      // The keyboard stays in the document while a card waits for what is done there.
      if (last) deps.tidy?.();
      if (last) forward.focus();
      else deps.restoreFocus();
    };
    show();
  });
}
