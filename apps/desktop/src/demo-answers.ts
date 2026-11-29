// The beta demo's question and what the development page's scripted agents answer it with
// (docs/demo/README.md, step 4; `dev-agents.ts` with `?demo`). The answer must be true of this
// repository's code, as the real agents' would be: `demo.node.test.ts` reads the cited line, and
// finds each edit's text in §3 of the demo document.

/** Where the importer handles CRLF: the line each agent's reply cites (`demo.node.test.ts`). */
export const DEMO_CITATION = 'packages/editor/src/line-breaks.ts:169';

/** Each agent's answer to the demo's question: its status lines, its edit to §3, and its reply. */
export const DEMO_ANSWERS: Record<
  'claude' | 'codex',
  { status: [string, string]; old: string; new: string; reply: string }
> = {
  claude: {
    status: ['Searching the importer', 'Editing §3'],
    old: 'When a file is loaded, `loadFile` splits it',
    new: 'When a file is loaded, `loadFile` (in `packages/editor/src/line-breaks.ts`) splits it',
    reply: `CRLF is handled in ${DEMO_CITATION}. §3 now names the file.`,
  },
  codex: {
    status: ['Reading line-breaks.ts', 'Editing §3'],
    old: 'Saving, `fileText`, has three cases:',
    new: 'Saving, `fileText` (in the same file), has three cases:',
    reply: `Yes: ${DEMO_CITATION} splits at CRLF, CR and LF. §3 now says where saving is.`,
  },
};

/** The demo's question (docs/demo/README.md, step 4): asked of an agent in a comment. */
export const isDemoQuestion = (prompt: string) => /\bCRLF\b/.test(prompt);
