// The words of the scripted Claude and of the demo's question, and the agent that says them. They
// are the entry's, a few lines; the scripted agent itself (claude.ts) loads with the agent panel.

import type { AgentInfo } from '@redlines/plugin-api';

export const CLAUDE: AgentInfo = {
  id: 'claude',
  name: 'Claude',
  readLimit: 'folder',
  state: { found: true, signedIn: true },
};

/** Every word the scripted Claude and the demo's question say. */
export const SAY = {
  question: '@Claude is this still right? Fix it if not.',
  reading: 'Reading uploader.ts',
  editing: 'Editing this section',
  note: 'per uploader.ts:88',
  fixed: 'Now 5, per uploader.ts:88. Fixed.',
  already: 'Already 5, per uploader.ts:88. Nothing to change.',
  missing: "I can't find the retry count in this note any more.",
  refused: "I couldn't make that edit here.",
  readingAsk: 'Reading the document',
  /** The scripted answer to an Ask, which cites the document's first sentence as [1]. */
  answer:
    'This is a scripted answer: the demo has no model. It read the note, and cites its first sentence [1].',
  /** The page's closing word for a run that ended with a reply. */
  done: 'replied.',
} as const;
