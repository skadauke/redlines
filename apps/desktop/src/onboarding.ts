// The first-launch onboarding (#1206, design §5.11a), in two parts for two windows. The first run's
// own window (#2350) runs its screens, which need the app's install commands (#2351): a welcome in
// the website's words, three questions (you, your agents and the skill, Finder and Terminal: each
// install the app's own command, each skippable), and the offer to try it in a real document. The
// document window then runs the tour, a thing of its own (#1871), a short walk
// through the Welcome to Redlines document that points at the pen, the views button, the command
// palette (⇧⌘P), the sidebar and the report button (#1873).
// Neither owns storage or a command: everything goes through `WelcomeDeps` and `TourDeps`, so the
// windows and the tests give them theirs.

import { SIDEBAR_SLIDE_MS } from './ask-keeping.ts';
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

/** The stops of the tour, in order. */
type TourKey = 'pen' | 'views' | 'palette' | 'sidebar' | 'report';

export interface TourDeps {
  /** The window's element the cards are attached to. */
  container: HTMLElement;
  /** Opens the Welcome to Redlines document in this window. */
  openWelcome(): Promise<void>;
  /**
   * What the tour rings, when it is drawn. A card with no anchor stands in the middle of the
   * window, with no arrow: the palette has no button, and opens there. `sidebarTabs` is what the
   * sidebar's card points at, beside the sidebar, so that it covers neither Files nor Chat; the
   * sidebar's button is ringed.
   */
  anchors: Record<TourKey | 'sidebarTabs', () => HTMLElement | null>;
  /**
   * The sidebar, which the sidebar's and the report button's stops open (#1873): `show` opens it at
   * a view, and `restore` puts it back as it was before the tour opened it.
   */
  sidebar?: {
    show(view: 'files' | 'chat'): void;
    restore(): void;
  };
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

/** Preferences › Agents' note on Claude Code, which lists its plugin's copy beside this one. */
export const SKILL_TWICE =
  'If you also installed the Redlines plugin in Claude Code, Claude Code lists the skill twice (redlines and redlines:redlines): keep one, either this copy or the plugin.';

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
 * The cards of the tour, in order. A word between `**` is drawn bold. The sidebar's card shows
 * Files, then after `SIDEBAR_FILES_MS` Chat; the report button is in the sidebar's foot, so the
 * sidebar stays open for its card and is put back after it.
 */
const TOUR: readonly {
  key: TourKey;
  title: string;
  text: string;
  /** What the arrow points at, beside it, when it isn't what is ringed. */
  beside?: 'sidebarTabs';
}[] = [
  {
    key: 'pen',
    title: 'The Redlines pen',
    text: 'Turns Track Changes on and off. While it is on, every edit you make is a change somebody can accept or reject.',
  },
  {
    key: 'views',
    title: 'Views',
    text: '**Clean** shows the text as it will read, **Redlines** shows every change, and **Plain** shows the Markdown itself.',
  },
  {
    key: 'palette',
    title: 'The command palette',
    text: 'Press **⇧⌘P** and type to find any command or setting by name.',
  },
  {
    key: 'sidebar',
    beside: 'sidebarTabs',
    title: 'The sidebar',
    text: 'Shows the **Files** of the document’s folder, and **Chat**, where your questions to agents are kept.',
  },
  {
    key: 'report',
    title: 'Report a problem',
    text: 'Writes a GitHub issue for you to send, with the app’s build, your system and what went wrong, and your document’s text only if you choose to add it.',
  },
];

/** How long the sidebar's card shows Files before it shows Chat. */
const SIDEBAR_FILES_MS = 1500;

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
      // What Claude Code shows beside its plugin's copy, as Preferences › Agents says it.
      const twice = el('span', 'rl-onb-install-text rl-onb-twice', SKILL_TWICE);
      twice.hidden = true;
      skill.result.before(twice);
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
        if (!save || !agentsFound.length || !answers.skill || deps.agentsUnavailable) {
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
          skill.item.hidden = !!deps.agentsUnavailable;
          // Where the skill is written, for the agents found.
          const folders = all.flatMap((agent) => {
            const folder = SKILL_FOLDERS[agent.id];
            return folder ? [folder] : [];
          });
          if (folders.length) {
            skill.text.textContent = `Writes the Redlines skill to ${folders.join(' and ')}, so that the agents keep changes and comments when they edit a Markdown file outside Redlines.`;
          }
          twice.hidden = !all.some((agent) => agent.id === 'claude');
          note.textContent =
            'OpenClaw, or another kind of agent: Preferences › Agents › Add Agent…';
          settled();
        },
        () => {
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
          'A short document is ready, with changes and a comment in it, and a few cards show you around. It stays in Help › Welcome to Redlines.',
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
 * Runs the tour: opens the Welcome document, then one card at a time points at the pen, the views
 * button, the command palette, the sidebar and the report button. Resolves when the last card is
 * done or the tour is skipped.
 */
export async function runTour(deps: TourDeps): Promise<void> {
  await deps.openWelcome().catch(() => {});
  await new Promise<void>((resolve) => {
    let card: HTMLElement | null = null;
    let target: HTMLElement | null = null;
    let at = 0;
    /** Whether the tour opened the sidebar, which it puts back when it leaves its two stops. */
    let sidebarShown = false;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const later = (ms: number, run: () => void) => timers.push(setTimeout(run, ms));
    const leave = () => {
      for (const timer of timers.splice(0)) clearTimeout(timer);
      target?.classList.remove('rl-tour-target');
      card?.remove();
      window.removeEventListener('resize', place);
    };
    const restoreSidebar = () => {
      if (!sidebarShown) return;
      sidebarShown = false;
      deps.sidebar?.restore();
    };
    const end = () => {
      leave();
      restoreSidebar();
      deps.restoreFocus();
      resolve();
    };
    /** What the arrow points at, beside it: the sidebar's tabs, as the sidebar's card has it. */
    let besideOf: HTMLElement | null = null;
    /**
     * Under the anchor, the card's arrow over its middle; above it where there is no room under it
     * (the report button is at the window's foot), the arrow on the card's lower edge; to the right
     * of what it points at beside it, the arrow on its left edge. With no anchor, in the middle of
     * the window, with no arrow.
     */
    function place(): void {
      if (!card) return;
      const width = card.offsetWidth || 300;
      const height = card.offsetHeight;
      const side = besideOf?.getBoundingClientRect();
      card.classList.toggle('rl-tour-card-right', !!side);
      if (side) {
        const middle = side.top + side.height / 2;
        const top = Math.max(12, Math.min(middle - 24, window.innerHeight - height - 12));
        card.style.left = `${Math.min(side.right + 12, window.innerWidth - width - 12)}px`;
        card.style.top = `${top}px`;
        card.style.setProperty('--rl-tour-arrow', `${Math.round(middle - top)}px`);
        return;
      }
      const rect = target?.getBoundingClientRect();
      if (!rect) {
        card.classList.add('rl-tour-card-free');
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
    /** Points at the anchor of the stop, which may be drawn only now (the sidebar's foot). */
    const aim = (item: (typeof TOUR)[number]) => {
      target?.classList.remove('rl-tour-target');
      target = deps.anchors[item.key]();
      target?.classList.add('rl-tour-target');
      besideOf = item.beside ? deps.anchors[item.beside]() : null;
      place();
    };
    const show = () => {
      leave();
      const item = TOUR[at]!;
      const inSidebar = item.key === 'sidebar' || item.key === 'report';
      if (!inSidebar) restoreSidebar();
      else if (deps.sidebar && (item.key === 'sidebar' || !sidebarShown)) {
        sidebarShown = true;
        deps.sidebar.show('files');
      }
      const cardEl = el('div', 'rl-tour-card');
      cardEl.setAttribute('role', 'dialog');
      cardEl.setAttribute('aria-label', item.title);
      // The tour counts its own cards: it is no step of the setup (#1871).
      const count = el('div', 'rl-onb-step', `${at + 1} of ${TOUR.length}`);
      const title = el('div', 'rl-sheet-title', item.title);
      const text = el('div', 'rl-sheet-detail');
      text.append(...rich(item.text));
      const buttons = el('div', 'rl-sheet-buttons');
      const last = at === TOUR.length - 1;
      const skip = button('Skip Tour');
      const next = button(last ? 'Done' : 'Next', true);
      skip.addEventListener('click', end);
      next.addEventListener('click', () => {
        if (last) end();
        else {
          at += 1;
          show();
        }
      });
      buttons.append(...(last ? [next] : [skip, next]));
      cardEl.append(count, title, text, buttons);
      deps.container.append(cardEl);
      card = cardEl;
      aim(item);
      window.addEventListener('resize', place);
      // The sidebar slides in: point again once it is in, and show Chat after Files for a moment.
      if (inSidebar) later(SIDEBAR_SLIDE_MS, () => aim(item));
      if (item.key === 'sidebar' && deps.sidebar) {
        later(SIDEBAR_FILES_MS, () => {
          deps.sidebar?.show('chat');
          // The chat takes the keyboard when it shows: the card keeps it.
          next.focus();
        });
      }
      next.focus();
      cardEl.onkeydown = (event) => {
        if (event.key === 'Escape') end();
      };
    };
    show();
  });
}
