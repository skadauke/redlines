// Insert Citation's sheet (#1603): a field for a DOI or words, the service to ask (Crossref,
// DataCite or PubMed), Look Up, the works found, and Insert. Nothing is asked of any service until
// the person presses Look Up (Return in the field does too), only the one chosen is asked, and the
// sheet says so. It is the alert's sheet (untracked-sheet.ts) with a field and a list: modal to
// its window, Escape closes it, Tab stays inside it.

import { describeWork, SOURCES } from '@redlines/citations';
import type { Source, Work } from '@redlines/citations';

interface CitationSheetOptions {
  /** The window the sheet is attached to. */
  container: HTMLElement;
  /** Looks `input` up in `source`: one work for a DOI, several for words. Rejects with a line to show. */
  find: (input: string, source: Source) => Promise<Work[]>;
  /** Adds the work to the bibliography and cites it at the caret. Rejects with a line to show. */
  insert: (work: Work) => Promise<void>;
  /** Gives the keyboard back to the editor when the sheet closes. */
  restoreFocus: () => void;
}

export interface CitationSheet {
  open(): void;
  readonly isOpen: boolean;
}

export function createCitationSheet(options: CitationSheetOptions): CitationSheet {
  let isOpen = false;

  const open = () => {
    if (isOpen) return;
    isOpen = true;
    const backdrop = document.createElement('div');
    backdrop.className = 'rl-sheet-backdrop';
    const sheet = document.createElement('div');
    sheet.className = 'rl-sheet rl-cite-sheet';
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-modal', 'true');
    sheet.setAttribute('aria-labelledby', 'rl-cite-sheet-title');

    const title = document.createElement('div');
    title.id = 'rl-cite-sheet-title';
    title.className = 'rl-sheet-title';
    title.textContent = 'Insert Citation';
    const detail = document.createElement('div');
    detail.className = 'rl-sheet-detail';
    detail.textContent =
      'Look up a work by its DOI, or search by title and author, in the service you choose. Nothing is sent until you press Look Up, and only to that service.';
    const choice = document.createElement('div');
    choice.className = 'rl-cite-sources';
    choice.setAttribute('role', 'radiogroup');
    choice.setAttribute('aria-label', 'Look up in');
    let source: Source = 'crossref';
    const sourceButtons = SOURCES.map(({ id, name }) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'rl-cite-source';
      button.setAttribute('role', 'radio');
      button.textContent = name;
      button.dataset['source'] = id;
      return button;
    });
    choice.append(...sourceButtons);
    const field = document.createElement('input');
    field.type = 'text';
    field.className = 'rl-sheet-field';
    field.placeholder = 'A DOI, or words from the title and author';
    field.setAttribute('aria-label', 'DOI or search words');
    field.spellcheck = false;
    field.autocomplete = 'off';
    const results = document.createElement('div');
    results.className = 'rl-cite-results';
    results.setAttribute('role', 'listbox');
    results.setAttribute('aria-label', 'Works found');
    results.hidden = true;
    const status = document.createElement('div');
    status.className = 'rl-cite-status';
    status.setAttribute('role', 'status');
    const buttons = document.createElement('div');
    buttons.className = 'rl-sheet-buttons';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'rl-sheet-button';
    cancel.textContent = 'Cancel';
    const lookUp = document.createElement('button');
    lookUp.type = 'button';
    lookUp.className = 'rl-sheet-button rl-sheet-default';
    lookUp.textContent = 'Look Up';
    const insert = document.createElement('button');
    insert.type = 'button';
    insert.className = 'rl-sheet-button rl-sheet-default';
    insert.textContent = 'Insert';
    insert.hidden = true;
    buttons.append(cancel, lookUp, insert);
    sheet.append(title, detail, choice, field, results, status, buttons);
    backdrop.append(sheet);
    options.container.append(backdrop);
    field.focus();

    let found: Work[] = [];
    let picked = -1;
    let busy = false;

    const say = (text: string) => {
      status.textContent = text;
    };
    const nameOf = () => SOURCES.find((each) => each.id === source)?.name ?? source;
    const choose = (next: Source) => {
      source = next;
      for (const button of sourceButtons) {
        const on = button.dataset['source'] === next;
        button.setAttribute('aria-checked', String(on));
        button.classList.toggle('rl-cite-source-on', on);
      }
      field.placeholder =
        next === 'pubmed'
          ? 'A DOI, a PubMed number, or words from the title and author'
          : 'A DOI, or words from the title and author';
    };
    for (const button of sourceButtons) {
      button.addEventListener('click', () => {
        const next = button.dataset['source'] as Source;
        if (next === source) return;
        choose(next);
        // The works shown answered the other service.
        show([]);
        say('');
      });
    }
    const pick = (at: number) => {
      picked = at;
      [...results.children].forEach((row, i) => {
        row.setAttribute('aria-selected', String(i === at));
        row.classList.toggle('rl-cite-picked', i === at);
      });
      insert.disabled = at < 0;
    };
    const show = (works: Work[]) => {
      found = works;
      results.replaceChildren();
      results.hidden = works.length === 0;
      for (const [i, work] of works.entries()) {
        const { title, detail } = describeWork(work);
        const row = document.createElement('button');
        row.type = 'button';
        row.className = 'rl-cite-result';
        row.setAttribute('role', 'option');
        const name = document.createElement('span');
        name.className = 'rl-cite-result-title';
        name.textContent = title;
        const meta = document.createElement('span');
        meta.className = 'rl-cite-result-detail';
        meta.textContent = detail;
        row.append(name, meta);
        row.addEventListener('click', () => pick(i));
        row.addEventListener('dblclick', () => void add());
        results.append(row);
      }
      insert.hidden = works.length === 0;
      lookUp.classList.toggle('rl-sheet-default', works.length === 0);
      insert.classList.toggle('rl-sheet-default', works.length > 0);
      pick(works.length === 1 ? 0 : -1);
    };
    const close = () => {
      backdrop.remove();
      isOpen = false;
      options.restoreFocus();
    };
    const look = async () => {
      if (busy || field.value.trim() === '') return;
      busy = true;
      lookUp.disabled = true;
      // The service can't be changed while it answers, so the answer is its own.
      for (const button of sourceButtons) button.disabled = true;
      const asked = nameOf();
      show([]);
      say(`Asking ${asked}…`);
      try {
        const works = await options.find(field.value, source);
        say(works.length === 0 ? `${asked} found no work for that.` : '');
        show(works);
        if (works.length > 1) say('Choose the work to cite.');
      } catch (error) {
        say(error instanceof Error ? error.message : String(error));
      } finally {
        busy = false;
        lookUp.disabled = false;
        for (const button of sourceButtons) button.disabled = false;
      }
    };
    const add = async () => {
      const work = found[picked];
      if (!work || busy) return;
      busy = true;
      insert.disabled = true;
      say('Adding to the bibliography…');
      try {
        await options.insert(work);
        close();
      } catch (error) {
        busy = false;
        insert.disabled = false;
        say(error instanceof Error ? error.message : String(error));
      }
    };

    choose('crossref');
    cancel.addEventListener('click', close);
    lookUp.addEventListener('click', () => void look());
    insert.addEventListener('click', () => void add());
    // A new question starts over: the works shown answered the old one.
    field.addEventListener('input', () => {
      if (found.length > 0) {
        show([]);
        say('');
      }
    });
    backdrop.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        close();
      } else if (event.key === 'Enter' && event.target === field) {
        event.preventDefault();
        void look();
      } else if (event.key === 'Tab') {
        event.preventDefault();
        const focusable = [
          ...sourceButtons,
          field,
          ...(results.hidden ? [] : ([...results.children] as HTMLElement[])),
          cancel,
          ...(lookUp.disabled ? [] : [lookUp]),
          ...(insert.hidden || insert.disabled ? [] : [insert]),
        ];
        const at = focusable.indexOf(document.activeElement as HTMLElement);
        const step = event.shiftKey ? -1 : 1;
        focusable[(at + step + focusable.length) % focusable.length]?.focus();
      }
    });
    // A click outside the sheet is nothing: it doesn't close it.
    backdrop.addEventListener('mousedown', (event) => {
      if (event.target === backdrop) event.preventDefault();
    });
  };

  return {
    open,
    get isOpen() {
      return isOpen;
    },
  };
}
