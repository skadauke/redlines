// Write to Log… (dev builds only, #1205, #1387): a sheet, as the alert's, that asks what is odd and
// takes screenshots, pasted, dropped, or the window's own as it was when the sheet was asked for. It
// answers with the note and the pictures, or null when it is cancelled. Escape cancels; ⌘↩ writes,
// since Return is a new line of the note.

import type { MarkImage } from '../dev-log.ts';

interface DevNoteOptions {
  container: HTMLElement;
  /** Gives the keyboard back to the editor when the sheet closes. */
  restoreFocus: () => void;
  /** A picture of the window taken just before the sheet opened, which a button adds; or none. */
  windowShot?: MarkImage | null;
  /**
   * In the app, a drop of files goes to the app, not the page: this has the pictures of a drop
   * on the window come to the sheet while it is open, in place of the document. Returns what stops
   * it.
   */
  takeDrops?: (add: (images: MarkImage[]) => void) => () => void;
}

export interface DevNote {
  note: string;
  images: MarkImage[];
}

/** A picture file as a `MarkImage`, or null for a file that isn't a picture. */
export function readImage(file: Blob): Promise<MarkImage | null> {
  if (!file.type.startsWith('image/')) return Promise.resolve(null);
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.addEventListener('load', () => {
      const url = typeof reader.result === 'string' ? reader.result : '';
      const at = url.indexOf(',');
      resolve(at < 0 ? null : { type: file.type, base64: url.slice(at + 1) });
    });
    reader.addEventListener('error', () => resolve(null));
    reader.readAsDataURL(file);
  });
}

const imageFiles = (data: DataTransfer | null) =>
  Array.from(data?.files ?? []).filter((file) => file.type.startsWith('image/'));

export function askDevNote(options: DevNoteOptions): Promise<DevNote | null> {
  return new Promise((resolve) => {
    const images: MarkImage[] = [];
    const backdrop = document.createElement('div');
    backdrop.className = 'rl-sheet-backdrop';
    const sheet = document.createElement('div');
    sheet.className = 'rl-sheet rl-dev-note';
    sheet.setAttribute('role', 'dialog');
    sheet.setAttribute('aria-modal', 'true');
    sheet.setAttribute('aria-labelledby', 'rl-dev-note-title');
    const title = document.createElement('div');
    title.id = 'rl-dev-note-title';
    title.className = 'rl-sheet-title';
    title.textContent = 'Write to Log';
    const detail = document.createElement('div');
    detail.className = 'rl-sheet-detail';
    detail.textContent =
      'What is odd? The note goes in the dev log with the whole document, the caret, the window’s state, the last keys and these screenshots.';
    const field = document.createElement('textarea');
    field.className = 'rl-sheet-field';
    field.setAttribute('aria-label', 'Note');
    field.rows = 3;
    const shots = document.createElement('div');
    shots.className = 'rl-dev-note-shots';
    shots.setAttribute('aria-label', 'Screenshots');
    const hint = document.createElement('div');
    hint.className = 'rl-dev-note-hint';
    hint.textContent = 'Paste or drop a screenshot here.';
    const buttons = document.createElement('div');
    buttons.className = 'rl-sheet-buttons';
    const window = document.createElement('button');
    window.type = 'button';
    window.className = 'rl-sheet-button rl-dev-note-window';
    window.textContent = 'Add Screenshot of Window';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'rl-sheet-button';
    cancel.textContent = 'Cancel';
    const write = document.createElement('button');
    write.type = 'button';
    write.className = 'rl-sheet-button rl-sheet-default';
    write.textContent = 'Write';
    if (options.windowShot) buttons.append(window);
    buttons.append(cancel, write);
    sheet.append(title, detail, field, shots, hint, buttons);
    backdrop.append(sheet);
    options.container.append(backdrop);
    field.focus();

    const drawShots = () => {
      shots.replaceChildren(
        ...images.map((image, i) => {
          const shot = document.createElement('div');
          shot.className = 'rl-dev-note-shot';
          const picture = document.createElement('img');
          picture.src = `data:${image.type};base64,${image.base64}`;
          picture.alt = `Screenshot ${i + 1}`;
          const remove = document.createElement('button');
          remove.type = 'button';
          remove.className = 'rl-dev-note-remove';
          remove.textContent = '×';
          remove.setAttribute('aria-label', `Remove screenshot ${i + 1}`);
          remove.addEventListener('click', () => {
            const at = images.indexOf(image);
            if (at >= 0) images.splice(at, 1);
            if (image === options.windowShot) window.disabled = false;
            drawShots();
          });
          shot.append(picture, remove);
          return shot;
        }),
      );
      shots.hidden = images.length === 0;
    };
    drawShots();
    const add = async (files: Blob[]) => {
      for (const file of files) {
        const image = await readImage(file);
        if (image) images.push(image);
      }
      drawShots();
    };

    const stopDrops = options.takeDrops?.((dropped) => {
      images.push(...dropped);
      drawShots();
    });
    const done = (answer: DevNote | null) => {
      stopDrops?.();
      backdrop.remove();
      options.restoreFocus();
      resolve(answer);
    };
    const finish = () => done({ note: field.value, images: [...images] });
    window.addEventListener('click', () => {
      if (!options.windowShot || images.includes(options.windowShot)) return;
      images.push(options.windowShot);
      window.disabled = true;
      drawShots();
    });
    cancel.addEventListener('click', () => done(null));
    write.addEventListener('click', finish);
    backdrop.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        done(null);
      } else if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        finish();
      }
    });
    // A picture pasted or dropped anywhere on the sheet is a screenshot; text pastes as text.
    sheet.addEventListener('paste', (event) => {
      const files = imageFiles(event.clipboardData);
      if (!files.length) return;
      event.preventDefault();
      void add(files);
    });
    sheet.addEventListener('dragover', (event) => {
      if (Array.from(event.dataTransfer?.types ?? []).includes('Files')) event.preventDefault();
    });
    sheet.addEventListener('drop', (event) => {
      const files = imageFiles(event.dataTransfer);
      if (!files.length) return;
      event.preventDefault();
      void add(files);
    });
    backdrop.addEventListener('mousedown', (event) => {
      if (event.target === backdrop) event.preventDefault();
    });
  });
}
