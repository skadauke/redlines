// Back and Forward between the files a window has shown (#1865), as a browser steps through its
// pages: each file that takes the window (from the sidebar, an include's Open, Open Recent, a file
// given to the window) is a step, a file opened from the middle of the history drops what was
// ahead, and going back to a file brings back the place it was left at. The history is the
// window's own and lasts as long as the window: a file opened in a new window starts that window's
// history, with nowhere to go back to. It knows nothing of the editor: `Place` is whatever the
// window keeps of where the person was (main.ts: the selection and the scroll).

/** The most steps a window keeps: the oldest go first. */
export const HISTORY_MOST = 50;

export interface FileHistoryOptions {
  /**
   * Opens the file in place of the window's document, asking about unsaved edits as the sidebar
   * does (`DocumentController.open`). Resolves when it is shown, or isn't to be: the history hears
   * which from `shows`.
   */
  open(path: string): Promise<void>;
  /** Whether the file is still there: one that is gone is forgotten when a step fails to open it. */
  exists(path: string): Promise<boolean>;
  /**
   * Whether the window must keep its document now, as while an agent's run is live in it: the file
   * then opens in a new window, as a click in the sidebar does, and the history stays where it is.
   */
  opensElsewhere?(): boolean;
  openInNewWindow?(path: string): void;
  /** What Back and Forward can do changed apart from a document being shown. */
  onChange?(): void;
}

export interface FileHistory<Place> {
  readonly canGoBack: boolean;
  readonly canGoForward: boolean;
  /** The file Back opens, for the menu to name (#2341); null with nowhere to go. */
  readonly backPath: string | null;
  /** The file Forward opens; null with nowhere to go. */
  readonly forwardPath: string | null;
  /**
   * Another document is about to take the window: `place` is where the person is in this one, kept
   * with its step.
   */
  leaving(place: Place): void;
  /**
   * The window shows the document at `path` (null for one with no file), its `generation`-th
   * (`DocumentController.generation`: the same number while one document is saved, renamed or
   * reloaded). Returns the place to put back when a step of Back or Forward brought it, else null.
   */
  shows(path: string | null, generation: number): Place | null;
  /** Goes to the file shown before this one. Resolves when the step is done or given up. */
  back(): Promise<void>;
  forward(): Promise<void>;
}

interface Step<Place> {
  path: string;
  place: Place | null;
}

export function createFileHistory<Place>(options: FileHistoryOptions): FileHistory<Place> {
  let steps: Step<Place>[] = [];
  /** The step of the file the window shows, or showed last; -1 before the first. */
  let index = -1;
  /**
   * The window shows a document with no file (Untitled, the acknowledgements), which is no step:
   * Back goes to the file it took the place of.
   */
  let away = true;
  let generation: number | null = null;
  /** The step Back or Forward is opening, until the window shows it. */
  let going: Step<Place> | null = null;
  /** Back or Forward is at work. */
  let busy = false;

  const backStep = () => (away ? steps[index] : steps[index - 1]);
  const forwardStep = () => (away ? undefined : steps[index + 1]);

  /** Makes the file a step after the current one, in place of what was ahead. */
  function push(path: string): void {
    steps = [...steps.slice(0, index + 1), { path, place: null }].slice(-HISTORY_MOST);
    index = steps.length - 1;
    away = false;
  }

  /** Forgets a step whose file is gone; the steps of one file it stood between become one. */
  function forget(step: Step<Place>): void {
    // The step the window is at stays, or the one before it when it is the one that goes.
    const current = steps[index] === step ? steps[index - 1] : steps[index];
    const kept: Step<Place>[] = [];
    for (const one of steps) {
      if (one === step) continue;
      if (kept.at(-1)?.path !== one.path) kept.push(one);
      else if (one === current) kept[kept.length - 1] = one;
    }
    steps = kept;
    index = current ? steps.indexOf(current) : -1;
  }

  async function go(step: Step<Place> | undefined): Promise<void> {
    // One step at a time: a second press while a file is being read does nothing.
    if (!step || busy) return;
    if (options.opensElsewhere?.()) {
      options.openInNewWindow?.(step.path);
      return;
    }
    busy = true;
    going = step;
    try {
      await options.open(step.path);
      // Not shown: the question about unsaved edits was cancelled, which leaves the step, or the
      // file is gone, which the window has said, and no later step should stop at it again.
      if (going === step && !(await options.exists(step.path).catch(() => true))) {
        forget(step);
        options.onChange?.();
      }
    } finally {
      going = null;
      busy = false;
    }
  }

  return {
    get canGoBack() {
      return backStep() !== undefined;
    },
    get canGoForward() {
      return forwardStep() !== undefined;
    },
    get backPath() {
      return backStep()?.path ?? null;
    },
    get forwardPath() {
      return forwardStep()?.path ?? null;
    },
    leaving(place) {
      const current = steps[index];
      if (!away && current) current.place = place;
    },
    shows(path, shown) {
      const same = shown === generation;
      generation = shown;
      const current = away ? undefined : steps[index];
      if (same) {
        // The same document: saved for the first time, or under another name.
        if (path === null || current?.path === path) return null;
        if (current) current.path = path;
        else push(path);
        return null;
      }
      if (going && going.path === path && steps.includes(going)) {
        const step = going;
        going = null;
        index = steps.indexOf(step);
        away = false;
        return step.place;
      }
      if (path === null) {
        // What was ahead is dropped, as when a file opens from the middle.
        steps = steps.slice(0, index + 1);
        away = true;
        return null;
      }
      // Opened again while it shows, or after a document with no file: the same step.
      if (steps[index]?.path === path) away = false;
      else push(path);
      return null;
    },
    back: () => go(backStep()),
    forward: () => go(forwardStep()),
  };
}
