// The Handle field on an agent's card (Preferences › Agents, #558): what is written after an @ to
// name the agent, and what it is shown as, which is the handle with a capital. A handle another
// agent has is refused with a note, and the old one comes back when the field is left.

import { DEFAULT_HANDLES, displayName, handleOf, handleProblem } from './handles.ts';
import { el, uniqueId } from './pane-dom.ts';

interface HandleFieldDeps {
  /** The handles the person gave, by agent id. */
  handles(): Readonly<Record<string, string>>;
  /** Keeps `handles` as the person's. */
  save(handles: Record<string, string>): void;
  /** The handles every agent has now, by id, the ones Preferences doesn't list included. */
  taken(): Promise<Readonly<Record<string, string>>>;
  alive(): boolean;
}

/** The field and notes of one agent's handle, for the row of a sheet that names it (#1382). */
export function handleField(id: string, name: string, deps: HandleFieldDeps): HTMLElement {
  const root = el('div', 'rl-pref-agent-handle');
  root.dataset['handleOf'] = id;
  const input = el('input', 'rl-pref-text');
  input.setAttribute('aria-label', `Handle for ${name}`);
  input.type = 'text';
  input.autocomplete = 'off';
  input.spellcheck = false;
  input.autocapitalize = 'off';
  const shown = el('div', 'rl-pref-note');
  shown.id = uniqueId();
  const problem = el('div', 'rl-pref-note rl-pref-failure');
  problem.id = uniqueId();
  problem.setAttribute('role', 'status');
  input.setAttribute('aria-describedby', `${shown.id} ${problem.id}`);

  const current = () => handleOf(id, deps.handles());
  const showShown = (handle: string) => {
    shown.textContent = `Write @${handle} in a comment. Shown as ${displayName(handle)}.`;
  };
  input.value = current();
  showShown(current());

  input.addEventListener('input', () => {
    problem.textContent = '';
    input.removeAttribute('aria-invalid');
    const typed = input.value.trim();
    if (typed !== '' && handleProblem(typed, id, {}) === null) showShown(typed);
  });

  /** The old handle comes back, and the note says why. */
  const refuse = (why: string) => {
    problem.textContent = why;
    input.setAttribute('aria-invalid', 'true');
    input.value = current();
    showShown(current());
  };

  let committing = 0;
  const commit = async () => {
    const typed = input.value.trim();
    if (typed === current()) {
      problem.textContent = '';
      input.value = typed;
      showShown(typed);
      return;
    }
    const mine = ++committing;
    const taken = await deps.taken().catch(() => null);
    if (!deps.alive() || mine !== committing) return;
    if (taken === null) {
      refuse('Couldn’t check the other agents’ handles.');
      return;
    }
    const why = handleProblem(typed, id, taken);
    if (why !== null) {
      refuse(why);
      return;
    }
    problem.textContent = '';
    input.removeAttribute('aria-invalid');
    const next = { ...deps.handles(), [id]: typed };
    if (typed === DEFAULT_HANDLES[id]) delete next[id];
    deps.save(next);
    input.value = typed;
    showShown(typed);
  };
  input.addEventListener('change', () => void commit());
  input.addEventListener('blur', () => void commit());
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') void commit();
  });

  root.append(input, shown, problem);
  return root;
}
