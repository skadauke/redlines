// The agents of a plain page in development (`pnpm dev`), where there are no agent programs to run: a
// scripted Claude, so that Ask's bubble, its citations and its actions can be seen and checked in a
// browser, as the WebKit checks do. It answers an Ask with a canned answer that cites the first
// sentence of the document, Alt Text's "Describe with Claude" with a canned description of the one picture
// it is shown, and a comment's run with a canned reply. Never in a release build.

import { fakeProvider, fakeRelay, type FakeScript } from '@redlines/agents/fake-provider';
import { createMacAgents, type MacAgents, type MacAgentsOptions } from '@redlines/agents';
import { newestView } from '@redlines/format';
import { loadSettings } from './settings.ts';

/** The first sentence of the document as a reader sees it, which the canned answer cites. */
function firstSentence(text: string): string {
  const plain = newestView(text).text.replace(/^#+\s.*\n+/, '');
  return /^[^\n]*?[.!?](?=\s|$)/.exec(plain)?.[0] ?? plain.split('\n')[0] ?? '';
}

export function createDevAgents(
  web: Pick<MacAgentsOptions, 'web' | 'askWeb' | 'allowWeb'> = {},
): MacAgents {
  const relay = fakeRelay();
  const script: FakeScript = async function* ({ request, tools }) {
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
        // A turn in the document's chat (#1194): Markdown, as an agent writes it.
        const sentence = firstSentence(seen.text.replace(/^ +\d+\t/gm, ''));
        yield {
          type: 'done',
          finalText: `Here is what I found in the document. This is a scripted answer, for development.\n\n## What it says\n\n- It opens with “${sentence}”\n- It has **tracked changes** and comments, which I can read but not change\n\nWant me to look at one of the open comments next? Use \`@\` to name another agent.`,
        };
        return;
      }
      const cited = firstSentence(seen.text.replace(/^ +\d+\t/gm, ''));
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
        finalText: `This is a scripted answer, for development. It says it read the document, and cites its first sentence [1].\n\nSources:\n[1] "${cited}"`,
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
    [fakeProvider({ relay, script, seesImages: true, ...(models ? { models } : {}) })],
    relay,
    {
      handles: () => loadSettings().agentHandles,
      ...web,
    },
  );
}
