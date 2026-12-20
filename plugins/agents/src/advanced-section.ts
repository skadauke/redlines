// Advanced, folded, in Preferences › Agents (#1382): what is for setting up and fixing, which most
// people never open: the folder of agent logs, where each program is and what installs one that is
// not there, where each agent's skill file is, and the OpenClaw agents added by command, with the
// form that adds one. Closed, it says what is in it; nothing in it is needed for an agent to work
// once it is signed in.
// Its classes are the Preferences window's (apps/desktop/src/preferences/preferences.css).

import type { AgentCard } from './agent-card.ts';
import type { OpenClawConnection } from './openclaw/connection.ts';
import type { OpenClawSection } from './openclaw-pane.ts';
import { button, el } from './pane-dom.ts';
import type { AgentsPaneDeps } from './pane-types.ts';

export interface AdvancedOptions {
  deps: AgentsPaneDeps;
  alive: () => boolean;
  /** The agents Redlines runs itself, in the order of the list. */
  /** Redlines' own agents, each with its program's name (Claude Code), which Advanced is about. */
  cards: readonly { id: string; name: string; program: string; card: AgentCard }[];
  openclaw: OpenClawSection | undefined;
  /** The guided connections, as they were last looked at. */
  connections: () => readonly OpenClawConnection[];
  /** The other agents (Agent Client Protocol), where the host keeps a list. */
  others: HTMLElement | undefined;
}

const CLOSED = 'Logs, program paths, install commands, skill files.';
const OPEN = 'For setting up and fixing; most people never open this.';

/** A line of Advanced: what it is, its value in the code font, and a button. */
function line(label: string, value: string | HTMLElement, action?: HTMLElement): HTMLElement {
  const root = el('div', 'rl-pref-arow');
  const text = typeof value === 'string' ? el('span', 'rl-pref-acode', value) : value;
  root.append(el('span', 'rl-pref-alabel', label), text);
  if (action) root.append(action);
  return root;
}

function subhead(text: string): HTMLElement {
  return el('h3', 'rl-pref-subsection', text);
}

/** The section, and a way to draw what it lists again when an agent's state changes. */
export function advancedSection(options: AdvancedOptions): {
  element: HTMLElement;
  refresh: () => void;
} {
  const { deps } = options;
  const root = el('details', 'rl-pref-advanced');
  const summary = el('summary');
  const hint = el('span', 'rl-pref-advanced-hint', CLOSED);
  summary.append(el('span', 'rl-pref-advanced-title', 'Advanced'), hint);
  const body = el('div', 'rl-pref-advanced-body');
  root.append(summary, body);
  root.addEventListener('toggle', () => {
    hint.textContent = root.open ? OPEN : CLOSED;
  });

  // The logs: a folder the app opens.
  const logsButton = button('Show Agent Logs');
  const problem = el('div', 'rl-pref-note');
  logsButton.addEventListener('click', () => {
    problem.textContent = '';
    deps.openLogs().catch(() => {
      if (options.alive()) problem.textContent = 'Couldn’t open the logs.';
    });
  });
  const logs = el('div');
  logs.dataset['advanced'] = 'logs';
  logs.append(
    subhead('Logs'),
    line(
      'Agent logs',
      el('span', 'rl-pref-note', 'What each agent was sent and said, in a folder.'),
      logsButton,
    ),
    problem,
  );

  const lists = el('div');
  let drawn = '';

  /** Draws what depends on the agents' states, when it differs from what is drawn. */
  const refresh = () => {
    // What Advanced says, and nothing it doesn't: a chip that says Checking… redraws nothing here.
    const facts = options.cards.map(({ id, name, program, card }) => {
      const { found, version, path, install } = card.summary();
      return { id, name, program, skill: card.skillFolder(), found, version, path, install };
    });
    const others = options.openclaw?.agents() ?? [];
    const connected = options.connections();
    const key = JSON.stringify([facts, others, connected.map((c) => [c.handle, c.url])]);
    if (key === drawn) return;
    drawn = key;
    const blocks: HTMLElement[] = [];

    // Programs: where each one is, and which version.
    const programs = el('div');
    programs.dataset['advanced'] = 'programs';
    programs.append(subhead('Programs'));
    for (const fact of facts) {
      // The programs are named as they are installed (#1870): Claude Code, not the agent.
      const check = button('Check Again', `Check ${fact.program} again`);
      const card = options.cards.find(({ id }) => id === fact.id)?.card;
      check.addEventListener('click', () => card?.check(true));
      const value =
        fact.found === true
          ? [fact.path, fact.version].filter((part) => part !== undefined).join(' · ')
          : fact.found === false
            ? 'Not found on this Mac'
            : 'Checking…';
      programs.append(line(fact.program, value, check));
    }
    blocks.push(programs);

    // What installs a program that isn't there.
    const missing = facts.filter((fact) => fact.install !== undefined);
    if (missing.length > 0) {
      const installs = el('div');
      installs.dataset['advanced'] = 'install';
      installs.append(subhead('Install commands, for a program not found'));
      for (const fact of missing) {
        const command = fact.install as string;
        let copy: HTMLElement | undefined;
        if (deps.copy) {
          const made = button('Copy', `Copy the command that installs ${fact.program}`);
          made.addEventListener('click', () => {
            void deps.copy?.(command).then(
              () => {
                if (options.alive()) made.textContent = 'Copied';
              },
              () => {},
            );
          });
          copy = made;
        }
        installs.append(line(fact.program, command, copy));
      }
      blocks.push(installs);
    }

    // Where each agent's copy of the Redlines skill is.
    const withSkill = facts.filter((fact) => fact.skill !== undefined);
    if (withSkill.length > 0) {
      const skills = el('div');
      skills.dataset['advanced'] = 'skills';
      skills.append(subhead('Skill files'));
      for (const fact of withSkill) skills.append(line(fact.name, `${fact.skill}/SKILL.md`));
      skills.append(
        line(
          'Backups',
          el(
            'span',
            'rl-pref-note',
            'Update keeps the old file as SKILL.md.bak, then .bak.1, .bak.2 …',
          ),
        ),
      );
      blocks.push(skills);
    }

    // The OpenClaw agents the person added: where each one's Gateway and token file are.
    if (others.length > 0 || connected.length > 0) {
      const claws = el('div');
      claws.dataset['advanced'] = 'openclaw';
      claws.append(subhead('OpenClaw connections'));
      for (const agent of others) {
        const where = el('span', 'rl-pref-acode');
        where.append(`Token file: ${agent.tokenFile}`, el('br'), `Gateway: ${agent.url}`);
        claws.append(line(agent.name, where));
      }
      for (const connection of connected) {
        claws.append(line(connection.name, `Gateway: ${connection.url}`));
      }
      blocks.push(claws);
    }
    lists.replaceChildren(...blocks);
  };

  body.append(logs, lists);
  if (options.openclaw) {
    const form = el('div');
    form.dataset['advanced'] = 'openclaw-form';
    form.append(subhead('Add an OpenClaw agent by command'), options.openclaw.advanced);
    body.append(form);
  }
  if (options.others) {
    const form = el('div');
    form.dataset['advanced'] = 'others';
    form.append(subhead('Other agents'), options.others);
    body.append(form);
  }
  refresh();
  return { element: root, refresh };
}
