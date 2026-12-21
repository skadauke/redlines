// The agents of a plain page in development (`pnpm dev`), where there are no agent programs to run: a
// scripted Claude, so that Ask's bubble, its citations and its actions can be seen and checked in a
// browser, as the WebKit checks do. It answers an Ask with a canned answer that cites the first
// sentence of the document (or, for a question that says `Replace "a" with "b"`, makes that change,
// as an agent that suggests changes would, #1593), Alt Text's "Describe with Claude" with a canned
// description of the one picture it is shown, and a comment's run with a canned reply. Never in a
// release build.
//
// With `?demo` it also has a scripted Codex, and both answer the beta demo's question
// (docs/demo/README.md, step 4) as the real agents would: a status line, a short reply that cites
// the file and line where the importer handles CRLF, and a tracked change to §3 of the demo
// document (`demo-answers.ts`).
//
// With `?openclaw` it also has a scripted OpenClaw agent, Moby, which has no toolbox: it answers an
// Ask and the chat from the document and the question in its prompt (#1595), after a long moment, as
// its Gateway's turns take. `?openclaw=down` is one whose Gateway isn't answering.
//
// A question or a comment whose last line says `fail <cause>` (`fail signed-out`) fails as a real
// run with that cause does, in its words, so that every failure's line can be seen (#1878). One
// that says `fail once <cause>` fails the first time and answers when it is tried again. A
// connection's failures (`refused`, `unreachable`) are Moby's alone, as only OpenClaw's has one.

import { fakeProvider, fakeRelay, type FakeScript } from '@redlines/agents/fake-provider';
import {
  createMacAgents,
  FAILURE_CAUSES,
  type MacAgents,
  type MacAgentsOptions,
} from '@redlines/agents';
import type { AgentFailure } from '@redlines/plugin-api';
import { newestView } from '@redlines/format';
import { DEMO_ANSWERS, isDemoQuestion } from './demo-answers.ts';
import { loadSettings } from './settings.ts';

/** The answer to a question that asks for links (#1881): every kind of link an answer may have. */
const SCRIPTED_LINKS = [
  'Some links, for development: [the format](https://example.org/format), and https://example.org/guide.',
  '',
  '- The sample opens at its third line: [sample.md](sample.md:3)',
  '- This one is no link: [run me](javascript:alert(1))',
].join('\n');

/** The answer to a question that asks for Markdown (#1956): every kind of block an answer may have. */
const SCRIPTED_MARKDOWN = [
  'The release, in *Markdown*, for development.',
  '',
  '## Two steps',
  '',
  '1. Draft the **notes**',
  '2. Sign them in `release.md`',
  '',
  '> Nothing ships on a Friday.',
  '',
  '| Step | When | Who |',
  '| :--- | :---: | ---: |',
  '| Draft | June 3 | Ada |',
  '| Sign | June 10 | Bo |',
  '',
  '```',
  'pnpm release --dry-run',
  '```',
].join('\n');

/** The first sentence of the document as a reader sees it, which the canned answer cites. */
function firstSentence(text: string): string {
  const plain = newestView(text).text.replace(/^#+\s.*\n+/, '');
  return /^[^\n]*?[.!?](?=\s|$)/.exec(plain)?.[0] ?? plain.split('\n')[0] ?? '';
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The failures of a connection, which only OpenClaw's Moby has: a program on this Mac is never
 * refused a token (it signs in), nor reached (#1929).
 */
type ConnectionFailure = 'refused' | 'unreachable';

/** What a real run of Claude with each cause says, as the providers and the runs word it (#1878). */
const SCRIPTED_FAILURES: Record<Exclude<AgentFailure, ConnectionFailure>, string> = {
  'not-installed': "Claude isn't installed on this Mac.",
  'too-old': 'Claude Code 2.1.201 is too old. Update it to 2.1.318 or newer.',
  'signed-out': "Claude isn't signed in.",
  'no-agent': 'There is no agent named claude here.',
  model: "Claude can't use the model that was chosen.",
  unsupported: 'Claude speaks a version of the Agent Client Protocol that Redlines doesn’t.',
  network: "Claude can't reach the network.",
  limit: 'Claude has hit its usage limit.',
  busy: 'Claude is overloaded right now.',
  'timed-out': 'Claude stopped: it took too long.',
  stopped: 'Stopped.',
  changed: 'The document changed, so Claude stopped.',
  tools: "Claude couldn't start Redlines' tools. If it happens again, restart Redlines.",
};

/** What Moby's connection says when it fails, as OpenClaw's bridge is worded (`?openclaw`). */
const MOBY_FAILURES: Record<ConnectionFailure, string> = {
  refused: 'Moby stopped: it didn’t accept the token.',
  unreachable: 'Moby couldn’t be reached: the connection was refused.',
};

const isConnection = (cause: AgentFailure): cause is ConnectionFailure =>
  cause === 'refused' || cause === 'unreachable';

/** The failures a `fail once` asked for that have happened, by the words that asked. */
const failedOnce = new Set<string>();

/** The failure the request's last line asks for, `fail <cause>`, if it asks for one. */
function scriptedFailure(prompt: string): AgentFailure | undefined {
  const last = prompt.trim().split('\n').at(-1) ?? '';
  const [, once, cause] = /\bfail (once )?([a-z-]+)\b/i.exec(last) ?? [];
  const known = FAILURE_CAUSES.find((one) => one === cause?.toLowerCase());
  if (known === undefined) return undefined;
  if (once !== undefined) {
    if (failedOnce.has(last)) return undefined;
    failedOnce.add(last);
  }
  return known;
}

/**
 * A moment on a status line, so that it can be seen. A journey that must see each line (the
 * demo's) puts a hold on the page, and the run waits until it is let go, not for a time that a busy
 * machine might miss.
 */
function linger(ms: number): Promise<unknown> {
  const hold = (window as { __redlinesDemoHold?: () => Promise<void> }).__redlinesDemoHold;
  return hold ? hold() : pause(ms);
}

export function createDevAgents(
  web: Pick<MacAgentsOptions, 'web' | 'askWeb' | 'allowWeb'> = {},
): MacAgents {
  const relay = fakeRelay();
  const script: FakeScript = async function* ({ request, tools }) {
    const failing = scriptedFailure(request.prompt);
    if (failing !== undefined && !isConnection(failing)) {
      yield { type: 'started', logPath: '/dev/agent-run.log' };
      yield { type: 'status', text: 'Thinking…' };
      await pause(400);
      yield { type: 'error', message: SCRIPTED_FAILURES[failing], cause: failing };
      return;
    }
    await tools.initialize();
    if (request.thread.startsWith('alt-')) {
      // Alt Text's "Describe with Claude": it looks at the one picture it is shown (`view_image`,
      // which has no document or file to read beside it) and answers with a canned description.
      yield { type: 'status', text: 'Looking at the image' };
      const picture = await tools.call('view_image', {});
      await new Promise((resolve) => setTimeout(resolve, 900));
      yield {
        type: 'done',
        finalText: picture.image
          ? `A scripted description, for development: a ${picture.image.mimeType.replace('image/', '').toUpperCase()} picture of ${Math.round((picture.image.data.length * 3) / 4)} bytes.`
          : 'The scripted agent was shown no picture.',
      };
      return;
    }
    const seen = await tools.call('view', {});
    // A comment, an Ask or a chat message that asks it to read "the cloud file" reads one that isn't
    // downloaded to the Mac, which times out, and the window says what to do about it (#383).
    if (/\bread the cloud file\b/i.test(request.prompt)) {
      yield {
        type: 'status',
        text: 'Couldn’t read plan.md',
        blocked: {
          path: '/Users/ada/Library/CloudStorage/Dropbox/plan.md',
          cause: 'cloud',
          place: 'Dropbox',
        },
      };
      await new Promise((resolve) => setTimeout(resolve, 300));
      const answer = 'Scripted reply, for development: plan.md timed out.';
      if (request.thread.startsWith('ask-')) {
        yield { type: 'done', finalText: answer };
        return;
      }
      await tools.call('reply', { text: answer });
      yield { type: 'done' };
      return;
    }
    // A question or comment that asks for links is answered with each kind (#1881): a Markdown link,
    // an address written out, a file in the folder at a line, and one that is no link.
    if (/\bshow links\b/i.test(request.prompt)) {
      if (request.thread.startsWith('ask-')) {
        yield { type: 'done', finalText: SCRIPTED_LINKS };
        return;
      }
      // A reply is one short paragraph, and the rest is its details.
      const [text = '', ...details] = SCRIPTED_LINKS.split('\n\n');
      await tools.call('reply', { text, details: details.join('\n\n') });
      yield { type: 'done' };
      return;
    }
    // One that asks for Markdown is answered with each kind of block (#1956).
    if (/\bshow markdown\b/i.test(request.prompt)) {
      if (request.thread.startsWith('ask-')) {
        yield { type: 'done', finalText: SCRIPTED_MARKDOWN };
        return;
      }
      const [text = '', ...details] = SCRIPTED_MARKDOWN.split('\n\n');
      await tools.call('reply', { text, details: details.join('\n\n') });
      yield { type: 'done' };
      return;
    }
    if (request.thread.startsWith('ask-')) {
      // A question that asks for the web (#529) reaches for it: asked first, unless it may.
      if (/\bweb\b/i.test(request.prompt)) {
        yield { type: 'web', allowed: request.web === true, text: 'Searching the web' };
        yield {
          type: 'done',
          finalText:
            request.web === true
              ? 'This is a scripted answer, for development. It looked at the web.'
              : 'This is a scripted answer, for development. It had no web.',
        };
        return;
      }
      yield { type: 'status', text: 'Reading the document' };
      // A moment, so that the live line can be seen.
      await new Promise((resolve) => setTimeout(resolve, 900));
      if (request.systemPrompt.includes('continuing conversation')) {
        // A turn in the document's chat (#1194): Markdown, as an agent writes it, citing the first
        // sentence (#1381).
        const sentence = firstSentence(seen.text.replace(/^ +\d+\t/gm, ''));
        yield {
          type: 'done',
          finalText: `Here is what I found in the document. This is a scripted answer, for development.\n\n## What it says\n\n- It opens with its first sentence [1]\n- It has **tracked changes** and comments, which I can read but not change\n\nWant me to look at one of the open comments next? Use \`@\` to name another agent.\n\nSources:\n[1] "${sentence}"\n\n<<next: What do the open comments ask for?>>`,
        };
        return;
      }
      const cited = firstSentence(seen.text.replace(/^ +\d+\t/gm, ''));
      // A question that says what to replace is answered by doing it, as an agent that suggests
      // changes would (#1593): `Replace "a" with "b"`, once for each pair it names. A change past
      // the selection is held, and the answer says so.
      const swaps = [
        ...(request.prompt.split('\n').at(-1) ?? '').matchAll(/replace "([^"]+)" with "([^"]*)"/gi),
      ];
      if (swaps.length > 0) {
        let made = 0;
        let held = 0;
        let failed = '';
        for (const [, old_str = '', new_str = ''] of swaps) {
          const result = await tools.call('str_replace', { old_str, new_str });
          if (!result.isError) made++;
          else if (/outside the selection/i.test(result.text)) held++;
          else failed = result.text;
        }
        const said = [
          made > 0 ? `I suggested ${made} ${made === 1 ? 'change' : 'changes'} in the text.` : '',
          held > 0
            ? `The same wording is in ${held} more ${held === 1 ? 'paragraph' : 'paragraphs'}, outside your selection; they are marked in the text.`
            : '',
          failed === '' ? '' : `One change failed: ${failed}`,
          'This is a scripted answer, for development.',
        ];
        yield { type: 'done', finalText: said.filter((part) => part !== '').join(' ') };
        return;
      }
      // A question that asks for a long answer gets one, longer than the bubble, which scrolls (#1378).
      if (/\blong\b/i.test(request.prompt.split('\n').at(-1) ?? '')) {
        const paragraph =
          'This is a long scripted answer, for development, so that the bubble has more to show than it has room for.';
        yield {
          type: 'done',
          finalText: `${Array.from({ length: 12 }, (_, at) => `Part ${at + 1} of 12. ${paragraph}`).join('\n\n')} It cites the first sentence [1].\n\nSources:\n[1] "${cited}"`,
        };
        return;
      }
      yield {
        type: 'done',
        finalText: `This is a scripted answer, for development. It says it read the document, and cites its first sentence [1].\n\nSources:\n[1] "${cited}"\n\n<<next: Who decides when it ships?>>`,
      };
      return;
    }
    // A comment about the importer has the agent say what it is doing for a while, so that a
    // journey can see the run's live line in its note; any other, for a moment, as an Ask has, so
    // that a run under way can be seen (#1377).
    if (/\bimporter\b/i.test(request.prompt)) {
      yield { type: 'status', text: 'Searching the importer' };
      await new Promise((resolve) => setTimeout(resolve, 4000));
    } else {
      yield { type: 'status', text: 'Reading the comment' };
      await new Promise((resolve) => setTimeout(resolve, 900));
    }
    await tools.call('reply', { text: 'Scripted reply, for development.' });
    yield { type: 'done' };
  };
  // The demo's question, in a comment (not an Ask): answered as docs/demo/README.md says.
  const demo = (id: 'claude' | 'codex'): FakeScript =>
    async function* (run) {
      const { request, tools } = run;
      if (request.thread.startsWith('ask-') || request.thread.startsWith('alt-')) {
        yield* script(run);
        return;
      }
      if (!isDemoQuestion(request.prompt)) {
        yield* script(run);
        return;
      }
      const answer = DEMO_ANSWERS[id];
      await tools.initialize();
      await tools.call('status', { text: answer.status[0] });
      await tools.call('view', {});
      // Moments, so that each line can be seen, as a real agent's are.
      await linger(900);
      await tools.call('status', { text: answer.status[1] });
      await linger(600);
      const edit = await tools.call('str_replace', { old_str: answer.old, new_str: answer.new });
      await tools.call('reply', {
        text: edit.isError ? `I couldn’t edit §3: ${edit.text}` : answer.reply,
      });
      yield { type: 'done' };
    };
  const demoPage = new URLSearchParams(location.search).has('demo');
  const openclaw = new URLSearchParams(location.search).get('openclaw');
  // Moby has no toolbox: the document is in its prompt, between its markers, as `view` shows it.
  const moby: FakeScript = async function* ({ request }) {
    yield { type: 'status', text: 'Thinking…' };
    const failing = scriptedFailure(request.prompt);
    if (failing !== undefined && isConnection(failing)) {
      await pause(400);
      yield { type: 'error', message: MOBY_FAILURES[failing], cause: failing };
      return;
    }
    await pause(1200);
    if (openclaw === 'down') {
      yield { type: 'error', message: 'Moby couldn’t be reached: the Gateway isn’t answering.' };
      return;
    }
    const sent = /----- document -----\n([\s\S]*?)\n----- end of the document -----/.exec(
      request.prompt,
    );
    const cited = firstSentence((sent?.[1] ?? '').replace(/^ +\d+\t/gm, ''));
    yield {
      type: 'done',
      finalText: request.systemPrompt.includes('continuing conversation')
        ? `Here is what I found in the document. This is a scripted answer from Moby, for development.\n\n- It opens with its first sentence [1]\n- I was sent the document in my prompt, and read no file\n\nSources:\n[1] "${cited}"\n\n<<next: What do the open comments ask for?>>`
        : `This is a scripted answer from Moby, for development. It was sent the document and your question, and cites the first sentence [1].\n\nSources:\n[1] "${cited}"\n\n<<next: Who decides when it ships?>>`,
    };
  };
  // The handle Preferences gave it, read at every look, as the app's agents are.
  // `?models` lists Claude's models, so that the chat's picker shows its submenu; without it the
  // agent lists none, and Ask's bubble has no model list, as its checks expect.
  const models = new URLSearchParams(location.search).has('models')
    ? [
        { id: 'opus', name: 'Opus' },
        { id: 'sonnet', name: 'Sonnet' },
        { id: 'haiku', name: 'Haiku' },
      ]
    : undefined;
  return createMacAgents(
    [
      fakeProvider({
        relay,
        script: demoPage ? demo('claude') : script,
        seesImages: true,
        ...(models ? { models } : {}),
      }),
      ...(demoPage
        ? [fakeProvider({ relay, id: 'codex', name: 'Codex', script: demo('codex') })]
        : []),
      ...(openclaw !== null
        ? [
            fakeProvider({
              relay,
              id: 'moby',
              name: 'Moby',
              readLimit: 'machine',
              toolbox: false,
              script: moby,
            }),
          ]
        : []),
    ],
    relay,
    {
      handles: () => loadSettings().agentHandles,
      ...web,
    },
  );
}
