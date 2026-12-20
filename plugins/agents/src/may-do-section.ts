// What agents may do, in Preferences › Agents (#1382, #1594): how much of the folder an agent may
// read, whether agents may use the web, and the answers remembered for folders. These are for every
// agent; what is of one agent alone is in its sheet.
// Its classes are the Preferences window's (apps/desktop/src/preferences/preferences.css).

import type { AgentAccess } from '@redlines/plugin-api';
import { privacyMessage } from './blocked-message.ts';
import { button, el, row, uniqueId } from './pane-dom.ts';
import type { AgentsPaneDeps, AgentsPaneSettings } from './pane-types.ts';
import { ALL_AGENTS } from './reach.ts';
import { forgetting, narrowerAccess, readableAgain, readableAgainText } from './widened.ts';

/** What Agents may read offers, in order: the first time asks, and the others hold without asking. */
const ACCESS: readonly [AgentAccess, string][] = [
  ['ask', 'Ask the first time'],
  ['document', 'Only the document'],
  ['folder', 'Its folder'],
  ['project', 'Its project (the git repository)'],
  ['everything', 'My home folder'],
];

const ANSWERS = {
  folder: 'May read the folder',
  everything: 'May read the folder and the home folder',
  document: 'This document only',
  no: 'Not allowed',
} as const;

/** What a remembered answer of an agent with no toolbox says: it reads nothing, it is sent. */
const ANSWER_SENT = 'May be sent the document and its comment thread';

/**
 * What the home folder choice means, said plainly, as the choice is made: what it opens and leaves
 * out, that writes don't change, the risk of what someone else wrote in a document, and that macOS
 * will ask (Documents, Desktop, Downloads and iCloud Drive are protected folders).
 */
const HOME_NOTE =
  'Agents can read related files anywhere in your home folder, such as a reference document in ' +
  'another project. Hidden files and folders and ~/Library are left out, except the cloud ' +
  'folders in it (iCloud Drive, Dropbox, Google Drive, OneDrive and Box). A folder whose name has ' +
  'one of the characters * ? [ ] { } ! " or \\ is left out too, and an agent is told of the first ' +
  '30 folders, though it can read the others if you name one. Agents change only the ' +
  'document. Text in a document that someone else wrote, such as a comment, a reply or deleted ' +
  'text, could try to make an agent read a private file and quote it into a comment or a ' +
  'suggestion, which then travels with the document. macOS may ask whether Redlines can access ' +
  'your Documents, Desktop or Downloads folder or iCloud Drive, because agents read through ' +
  'Redlines: say yes there to let them.';

/**
 * What agents may do besides read, and the risk that comes with reading a document that someone else
 * wrote, said wherever a choice lets an agent read files (#1594, #382).
 */
const READS =
  'Agents change only the document. Text in a document that someone else wrote, such as a comment, ' +
  'a reply or deleted text, could try to make an agent read a private file and quote it into a ' +
  'comment or a suggestion, which then travels with the document.';

/**
 * What each choice lets an agent read, said where it is made (#1594): the files it reaches, what is
 * not left out inside them (the folder levels hold nothing back: hidden files such as .env are in
 * them), and nothing above.
 */
const ACCESS_NOTES: Record<AgentAccess, string> = {
  ask:
    'The first time an agent works in a folder, Redlines asks what it may read there: the document ' +
    'alone, or the folder. Your answer holds for every agent, and you can change it under ' +
    'Remembered answers.',
  document:
    'Agents read only the document they are working on, with its comments and changes, and no ' +
    'other file.',
  folder:
    'Agents can read every file in the folder the document is in, and in the folders inside it, ' +
    'hidden files such as .env included, and nothing above it. ' +
    READS,
  project:
    'Agents can read every file in the git repository the document is in, and in the folders ' +
    'inside it, hidden files such as .env included, and nothing above it. A document that is in ' +
    'no repository has its folder instead. ' +
    READS,
  everything: HOME_NOTE,
};

/** What the section needs of the pane around it. */
export interface MayDoOptions {
  deps: AgentsPaneDeps;
  alive: () => boolean;
  /** The agents Redlines runs itself, by id. */
  names: ReadonlyMap<string, string>;
  /** What an agent is shown as. */
  shownName: (id: string) => string;
  /** The ids of the OpenClaw agents, from the host's list. */
  openclawIds: () => ReadonlySet<string>;
}

/** The section, and a way to draw the remembered answers again when they change elsewhere. */
export function mayDoSection(options: MayDoOptions): {
  element: HTMLElement;
  drawRemembered: () => void;
} {
  const { deps, shownName } = options;
  const root = el('section', 'rl-pref-group');
  const headId = uniqueId();
  const head = el('h2', 'rl-pref-section', 'What agents may do');
  head.id = headId;
  root.setAttribute('aria-labelledby', headId);
  root.append(head);

  const scope = el('select');
  for (const [value, label] of ACCESS) {
    const option = el('option', undefined, label);
    option.value = value;
    scope.append(option);
  }
  scope.value = deps.settings().agentAccess;
  const chosenAccess = (): AgentAccess =>
    ACCESS.find(([value]) => value === scope.value)?.[0] ?? 'ask';
  /**
   * The narrowest level since the pane opened: what a widening brings back is counted from it, so
   * that widening in two steps (document, folder, everything) still counts every answer that stands
   * again, and narrowing back to it counts none.
   */
  let scopeBase = deps.settings().agentAccess;
  // The note says what the choice lets an agent read, where it is made (#1594): the risk, where
  // there is one, with the choice. A screen reader says it with the choice and again when the
  // choice changes it.
  const scopeNote = el('div', 'rl-pref-note');
  scopeNote.id = uniqueId();
  scopeNote.setAttribute('role', 'status');
  scope.setAttribute('aria-describedby', scopeNote.id);
  const showScopeNote = () => {
    scopeNote.textContent = ACCESS_NOTES[chosenAccess()];
  };
  showScopeNote();
  // What macOS holds back from Redlines, found when the choice is made: the folders, and a way to
  // System Settings, where Redlines can be turned on.
  const holdingBack = el('div', 'rl-pref-note rl-pref-failure');
  holdingBack.setAttribute('role', 'status');
  let looking = 0;
  const lookForRefusals = () => {
    const mine = ++looking;
    holdingBack.replaceChildren();
    if (scope.value !== 'everything' || !deps.homeAccess) return;
    let asking: Promise<readonly { name: string; folder: string }[]>;
    try {
      asking = deps.homeAccess();
    } catch (error) {
      asking = Promise.reject(error instanceof Error ? error : new Error(String(error)));
    }
    asking.then(
      (refused) => {
        if (!options.alive() || mine !== looking || refused.length === 0) return;
        const lines = refused.map(({ name, folder }) =>
          el('div', undefined, privacyMessage(folder, name).text),
        );
        const open = button('Open System Settings');
        open.addEventListener('click', () => {
          const failed = () => {
            if (options.alive()) {
              holdingBack.append(el('div', undefined, 'Couldn’t open System Settings.'));
            }
          };
          try {
            void Promise.resolve(deps.openFilesAndFoldersSettings?.()).catch(failed);
          } catch {
            failed();
          }
        });
        holdingBack.replaceChildren(...lines, open);
      },
      () => {},
    );
  };
  scope.addEventListener('change', () => {
    const next = chosenAccess();
    showAgain(next);
    scopeBase = narrowerAccess(scopeBase, next);
    deps.update({ agentAccess: next });
    showScopeNote();
    lookForRefusals();
  });
  // Answers that stand again when the setting is widened (#382): said right under it, with a way to
  // forget them, rather than asking again folder by folder. An answer for the folders (`*`) is held
  // to the level as any agent's is, and so is an agent that was asked for itself, if it is one that
  // is held to it.
  const again = el('div', 'rl-pref-note');
  again.setAttribute('role', 'status');
  const showAgain = (next: AgentAccess) => {
    const standing = () =>
      readableAgain(
        deps.settings().consent,
        scopeBase,
        next,
        (agent) => agent === ALL_AGENTS || options.names.has(agent),
      );
    const keys = standing();
    again.replaceChildren();
    if (keys.length === 0) return;
    const forget = button('Forget them');
    forget.addEventListener('click', () => {
      deps.update({ consent: forgetting(deps.settings().consent, standing()) });
      again.replaceChildren();
      drawRemembered();
    });
    again.append(el('span', undefined, `${readableAgainText(keys.length)} `), forget);
  };
  const scopeExtras = el('div');
  scopeExtras.append(scopeNote, again, holdingBack);
  root.append(row('Agents may read', scope, scopeExtras));

  // Web access (#529): one switch for every agent, off by default. Off, an agent that wants the web
  // asks, and Allow Always turns this on.
  const web = el('input');
  web.type = 'checkbox';
  web.setAttribute('aria-label', 'Let agents use the web');
  web.checked = deps.settings().webAccess === true;
  web.addEventListener('change', () => deps.update({ webAccess: web.checked }));
  const webLabel = el('label', 'rl-pref-choice');
  webLabel.append(web, ' Let agents use the web');
  root.append(
    row(
      'Web access',
      webLabel,
      el(
        'div',
        'rl-pref-note',
        'Lets Claude Code and Codex look things up and check sources. Off, they ask first: Allow Once, or Allow Always, which turns this on. An agent you added can’t use the web.',
      ),
    ),
  );

  // Keeping agents up to date (#1558): off, the app says once a day that there is an update, and
  // the person chooses; on, it does the updates itself while no agent is at work, and says so.
  const keep = el('input');
  keep.type = 'checkbox';
  keep.setAttribute('aria-label', 'Keep agents’ programs and the Redlines skill up to date');
  keep.checked = deps.settings().keepAgentsUpdated === true;
  keep.addEventListener('change', () => deps.update({ keepAgentsUpdated: keep.checked }));
  const keepLabel = el('label', 'rl-pref-choice');
  keepLabel.append(keep, ' Keep agents’ programs and the Redlines skill up to date');
  root.append(
    row(
      'Updates',
      keepLabel,
      el(
        'div',
        'rl-pref-note',
        'Off, a notification says once a day when Claude Code, Codex or the Redlines skill can be updated, and you choose. On, Redlines runs those updates itself, each program’s own updater, while no agent is at work, and says what it did. A skill you changed yourself, or that is newer than this app’s, is never replaced without asking.',
      ),
    ),
  );

  // The remembered answers: a row only while there are any.
  let remembered: HTMLElement | null = null;
  const drawRemembered = () => {
    const entries = Object.entries(deps.settings().consent);
    const next = entries.length ? row('Remembered answers', list(entries)) : null;
    if (remembered && next) remembered.replaceWith(next);
    else if (remembered) remembered.remove();
    else if (next) root.append(next);
    remembered = next;
    // An answer changed or forgotten here is no longer one that stands again: what the setting says
    // it brought back is counted again, while it says so.
    if (again.firstChild) showAgain(chosenAccess());
  };
  const list = (entries: [string, AgentsPaneSettings['consent'][string]][]): HTMLElement => {
    const items = el('div', 'rl-pref-list');
    for (const [key, answer] of entries) {
      const split = key.indexOf('|');
      const agent = split < 0 ? key : key.slice(0, split);
      const folder = split < 0 ? '' : key.slice(split + 1);
      const item = el('div', 'rl-pref-item');
      item.dataset['key'] = key;
      const what = el('div', 'rl-pref-item-text');
      // An OpenClaw agent has no toolbox: allowing it in a folder is allowing it to be sent the
      // document and the thread, not to read. Another agent that isn't Claude or Codex (Gemini
      // and the others) reads as the others do.
      const sent = options.openclawIds().has(agent) && answer === 'folder';
      what.append(
        el('span', undefined, `${shownName(agent)} · ${sent ? ANSWER_SENT : ANSWERS[answer]}`),
        el('span', 'rl-pref-note', folder),
      );
      // What was answered for a folder serves every agent held to one: it can be changed here
      // (#1594), as well as forgotten. An agent that answered for itself has nothing to change.
      const change =
        agent === ALL_AGENTS && answer !== 'no' ? [answerChoice(key, folder, answer)] : [];
      const forget = el('button', 'rl-pref-button', 'Forget');
      forget.type = 'button';
      forget.setAttribute('aria-label', `Forget ${shownName(agent)} for ${folder}`);
      forget.addEventListener('click', () => {
        const rest = { ...deps.settings().consent };
        delete rest[key];
        deps.update({ consent: rest });
        drawRemembered();
      });
      // The controls stay together: under the words, where the row is too narrow for all three.
      const controls = el('div', 'rl-pref-item-controls');
      controls.append(...change, forget);
      item.append(what, controls);
      items.append(item);
    }
    return items;
  };

  /** The choice of what one folder's answer lets agents read, which changes the answer. */
  const answerChoice = (
    key: string,
    folder: string,
    answer: 'document' | 'folder' | 'everything',
  ): HTMLSelectElement => {
    const choice = el('select');
    choice.setAttribute('aria-label', `What agents may read in ${folder}`);
    for (const value of ['document', 'folder', 'everything'] as const) {
      const option = el('option', undefined, ANSWERS[value]);
      option.value = value;
      choice.append(option);
    }
    choice.value = answer;
    choice.addEventListener('change', () => {
      const next = choice.value;
      if (next !== 'document' && next !== 'folder' && next !== 'everything') return;
      deps.update({ consent: { ...deps.settings().consent, [key]: next } });
      drawRemembered();
    });
    return choice;
  };

  drawRemembered();
  return { element: root, drawRemembered };
}
