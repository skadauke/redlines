// The window's side of an agent's `redlines` command on the document open in it (#1351). The app
// asks the window holding the command's file what it shows, and then hands it the edit the command
// made from that text (`src-tauri/src/command_line/documents.rs`). The edit lands as the agent's
// step, among the person's unsaved edits, and placed on what was typed meanwhile, as an agent's
// edit over a stale base is; it is not written to the file, which is written when it is saved.

import type { AgentEditOutcome, AgentStep } from '@redlines/editor';

/** The event the app asks a window by. */
export const ASKED_EVENT = 'command-line-document';

/** What the app asks. */
export type Asked =
  | { kind: 'read'; id: number }
  | { kind: 'apply'; id: number; next: string; base: string; agent: string };

/** The window's answer: what it shows, or how the edit went. */
export interface Answer {
  text?: string;
  dropped?: number;
  error?: string;
}

/** What answering needs of the editor. */
export interface CommandLineEditor {
  getDoc(): string;
  applyAgentEdit(next: string, step: AgentStep, base?: string): AgentEditOutcome;
}

/** Answers what the app asked: the text the window shows, or the edit, placed in it. */
export function answer(asked: Asked, editor: CommandLineEditor): Answer {
  if (asked.kind === 'read') return { text: editor.getDoc() };
  try {
    const step = { group: `command-line-${asked.id}`, agent: asked.agent };
    const outcome = editor.applyAgentEdit(asked.next, step, asked.base);
    return { dropped: outcome.dropped.length };
  } catch (error) {
    console.error('Could not take the command line’s edit', error);
    return { error: 'The window couldn’t take the edit.' };
  }
}

/** How a window hears the app and answers it. */
export interface CommandLineLink {
  listen(event: string, handler: (asked: Asked) => void): Promise<() => void>;
  answer(id: number, answer: Answer): Promise<void>;
}

/** Answers the app's questions for this window, until the returned function stops it. */
export function answerCommandLine(
  link: CommandLineLink,
  editor: CommandLineEditor,
): Promise<() => void> {
  return link.listen(ASKED_EVENT, (asked) => {
    link.answer(asked.id, answer(asked, editor)).catch((error: unknown) => {
      console.error('Could not answer the command line', error);
    });
  });
}
