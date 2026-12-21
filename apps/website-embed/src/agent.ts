// The agent panel of the 'design' demo: the runs of the scripted Claude, their live lines, the @
// picker, the notes' text and Ask. It is a file of its own, loaded when a demo that has an agent
// mounts (`mountDemo` in demo.ts), so that the first load of the 'plan' demo holds none of
// `@redlines/agents`, the tools' toolbox or the script.

import type { Author, Editor, MetPerson } from '@redlines/editor';
import {
  attachPicker,
  createAsk,
  createLiveLines,
  createRuns,
  renderCommentText,
  type RunController,
} from '@redlines/agents';
import type { ReviewController, ReviewOptions } from '@redlines/review';
import { scriptedAgents } from './claude.ts';
import { CLAUDE, SAY } from './words.ts';

/** What the demo's agent panel adds to the review interface: the runs, and what draws them. */
export type AgentWiring = Pick<ReviewOptions, 'onPosted' | 'attachToField' | 'extras'>;

/** What the panel takes from the demo it is part of. */
export interface AgentEnvironment {
  editor: Editor;
  /** The review interface, which is made with the panel's wiring and so is asked later. */
  review(): ReviewController;
  author: Author;
  people: readonly MetPerson[];
  /** Counts `reset()` calls: a run belongs to the document it was posted in. */
  generation(): number;
  /** How long the scripted Claude takes for each step. */
  pause(): number;
  onNotice(message: string): void;
  /** The page's controls, told again. */
  tell(): void;
  /** What the panel added, undone with the demo. */
  undone: (() => void)[];
}

export interface AgentPanel {
  wiring: AgentWiring;
  runs: RunController;
  /** A reset ends a run without a word: the document it was posted in is gone. */
  stopQuietly(): void;
  /** Ask (#351), after the review interface as in the app. */
  createAsk(): ReturnType<typeof createAsk>;
}

/** The runs of the scripted Claude, their live lines, the @ picker and the notes' text. */
export function createAgentPanel(env: AgentEnvironment): AgentPanel {
  const { editor, author, people, undone } = env;
  const agents = scriptedAgents({ pause: () => env.pause() });
  const runs = createRuns({
    agents,
    author,
    // A document with no file: the run's tools act on the editor, and nothing is saved.
    document: {
      path: () => null,
      plainOnly: () => false,
      generation: () => env.generation(),
      read: () => editor.getDoc(),
      parsed: () => editor.getParsed(),
      save: () => Promise.resolve(true),
      applyAgentEdit: (next, step) => {
        editor.applyAgentEdit(next, step);
        return Promise.resolve();
      },
    },
    // With no path and a folder-limited agent these are never asked; they are here for the types.
    projectRoot: () => Promise.resolve({ folder: '/demo', isRepo: false, tooBroad: false }),
    settings: {
      access: () => 'document',
      consent: () => 'document',
      setConsent: () => {},
    },
    onEnded: () => {},
  });
  undone.push(() => runs.stopAll());
  const liveLines = createLiveLines({
    runs,
    author,
    getParsed: () => editor.getParsed(),
    getMet: () => people,
    refresh: (thread) => env.review().refreshThread(thread),
    showThread: (thread) => env.review().showThread(thread),
    focusDocument: () => editor.focus(),
  });
  // Each new status is told to the page once, for its live region, and so is the end of a
  // run: replied, stopped or refused, so that the region never rests on "Editing this section".
  let told: string | null = null;
  const stopHearing = runs.subscribe((thread) => {
    const line = runs.line(thread);
    if (line?.kind === 'running') {
      if (line.status !== told) {
        // The first status of a run opens the thread's note, so that its live line, Stop and
        // the reply are in sight without a click on its dot.
        // A turn later: posting moves the selection, which would close it again.
        if (told === null) setTimeout(() => runs.isLive() && env.review().showThread(thread), 0);
        told = line.status;
        env.onNotice(`${CLAUDE.name}: ${line.status}`);
      }
    } else if (told !== null) {
      told = null;
      // The edit closed the note over the page: it opens again, now with the reply in it.
      env.review().showThread(thread);
      env.onNotice(
        line?.kind === 'failed' ? `${CLAUDE.name}: ${line.message}` : `${CLAUDE.name}: ${SAY.done}`,
      );
    }
    env.tell();
  });
  undone.push(stopHearing);
  return {
    runs,
    stopQuietly: () => {
      told = null;
    },
    wiring: {
      onPosted: (comment) => runs.posted(comment),
      attachToField: (field) =>
        attachPicker(field, {
          getParsed: () => editor.getParsed(),
          getMet: () => people,
          me: author.handle,
          agents: () => [CLAUDE],
        }),
      extras: {
        renderText: (entry, person) =>
          renderCommentText(entry, person, {
            // A document with no file has no folder to cite from, so no citation is a link.
            documentPath: () => null,
            projectFolder: () => Promise.resolve(null),
            realPath: (path) => Promise.resolve(path),
            opensIn: () => 'none',
            open: () => {},
            openDefault: () => {},
            cannotOpen: () => {},
          }),
        footer: (thread) => liveLines.footer(thread),
        keepShown: (thread) => liveLines.keepsShown(thread),
      },
    },
    createAsk: () =>
      // The scripted Claude answers one canned question in the bubble, and writes nothing.
      createAsk(editor, {
        agents: scriptedAgents({ pause: () => env.pause() }),
        author,
        document: {
          path: () => null,
          generation: () => env.generation(),
          read: () => editor.getDoc(),
        },
        projectRoot: () => Promise.resolve({ folder: '/demo', isRepo: false, tooBroad: false }),
        settings: {
          access: () => 'document',
          consent: () => 'document',
          setConsent: () => {},
        },
        notice: (message) => env.onNotice(message),
        pinToRail: (el, anchor, lost) => env.review().pinToRail(el, anchor, lost),
      }),
  };
}
