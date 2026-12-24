// @whole-tree: the app's and the plugins' sources
// The agent is called Claude wherever the interface names it (#1870): the welcome, Preferences ›
// Agents, the picker, Ask, the notices, the menus and the website. Claude Code is the program
// Claude runs through, and the interface names it only in the sentences listed here, each of which
// is about that program and would be wrong without it: it says to install the program, gives the
// program's version (too old, a newer one out, an update of it: "Claude 2.1" would read as a
// model), or names the program's plugin. The sources are read as files, and their comments are
// left out, since a comment may speak of the program. A new sentence that needs the program's
// name is added to the list on purpose, with its reason. A name passed at run time can't be seen
// here: the pane's (Advanced's programs, Update) is held by plugins/agents/src/settings-pane.test.ts.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const repo = new URL('../../../', import.meta.url);

/** The program's name, which only a listed sentence may hold. */
const PROGRAM = 'Claude Code';

/**
 * The sentences that name the program, by file, each as its source writes it (or the part of it
 * that holds the name), and why.
 */
const ALLOWED: Record<string, { text: string; why: string }[]> = {
  'plugins/agent-claude/src/index.ts': [
    {
      // "Claude Code 2.1.201 is too old. Update it to 2.1.318 or newer.", and that it couldn't be
      // checked or started: the look's and the run's sentences about the program.
      text: "name: 'Claude Code',",
      why: 'what the look says of the program: its version, and that it is too old',
    },
    {
      text: "Claude Code isn't installed on this Mac. Redlines runs it to work with Claude.",
      why: 'says what to install',
    },
  ],
  'plugins/agents/src/agent-menu.ts': [
    { text: 'No agent is set up. Install Claude Code or Codex.', why: 'says what to install' },
  ],
  'plugins/agents/src/alt-text/agent.ts': [
    {
      text: 'No agent is set up. Install Claude Code, and sign in, to describe.',
      why: 'says what to install',
    },
  ],
  'plugins/agents/src/may-do-section.ts': [
    {
      text: 'when Claude Code, Codex or the Redlines skill can be updated',
      why: 'an update of the program, by its own updater',
    },
  ],
  'apps/desktop/src/dev-agents.ts': [
    {
      text: "'too-old': 'Claude Code 2.1.201 is too old. Update it to 2.1.318 or newer.',",
      why: "the dev page's scripted too-old failure, as the look says it: the program's version",
    },
  ],
  'apps/desktop/src/preferences/main.ts': [
    {
      text: "{ program: 'Claude Code' }",
      why: "the program's name, for Advanced's programs and install commands, and Update",
    },
    {
      text: 'If you also installed the Redlines plugin in Claude Code, Claude Code lists the skill twice',
      why: "the program's plugin",
    },
  ],
  'apps/desktop/src/onboarding.ts': [
    {
      text: 'If you also installed the Redlines plugin in Claude Code, Claude Code lists the skill twice',
      why: "the program's plugin, as Preferences › Agents says it (#2351)",
    },
  ],
  'apps/desktop/src/menu-palette.ts': [
    { text: "'app.agents.update-claude': 'Update Claude Code',", why: 'an update of the program' },
  ],
  'apps/desktop/src/main.ts': [
    {
      // "Claude Code 2.2.0 is available.", "Updated Claude Code.", "Couldn’t update Claude Code: …"
      text: "{ id: 'claude', name: 'Claude', program: 'Claude Code' },",
      why: "an update of the program, which gives the program's version",
    },
  ],
  'apps/desktop/src/dev-agent-updates.ts': [
    {
      text: "{ id: 'claude', name: 'Claude', program: 'Claude Code' },",
      why: 'the same, in the page that stands in for the app in development',
    },
  ],
  'website/lib/site.ts': [
    {
      text: 'runs your own Claude Code or Codex, signed in as you.',
      why: 'the program a person installed and signed in to',
    },
    {
      text: 'you need Claude Code or Codex signed in on your Mac',
      why: 'says what to install',
    },
  ],
  'website/lib/demos.ts': [
    {
      text: 'it is your own Claude Code or Codex, signed in as you',
      why: 'the program a person installed and signed in to',
    },
  ],
};

/** The sources of what the interface says: the app, its plugins and packages, and the website. */
function sources(): string[] {
  const members = (parent: string) =>
    readdirSync(new URL(`${parent}/`, repo), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map(({ name }) => `${parent}/${name}/src`);
  const folders = [
    'apps/desktop/src',
    'apps/desktop/src-tauri/src',
    'apps/website-embed/src',
    ...members('plugins'),
    ...members('packages'),
    'website/lib',
    'website/components',
    'website/src',
  ].filter((folder) => existsSync(new URL(`${folder}/`, repo)));
  const pages = readdirSync(new URL('apps/desktop/', repo))
    .filter((file) => file.endsWith('.html'))
    .map((file) => `apps/desktop/${file}`);
  return [
    ...pages,
    ...folders.flatMap((folder) =>
      readdirSync(new URL(`${folder}/`, repo), { recursive: true })
        .map(String)
        .filter((file) => /\.(ts|tsx|rs|html)$/.test(file) && !/\.test\.tsx?$/.test(file))
        .map((file) => `${folder}/${file}`),
    ),
  ];
}

/** A source without its comments: what is left is code, and the words the interface says. */
function code(text: string): string {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/(^|\s)\/\/.*$/gm, '$1');
}

describe('the agent is called Claude, not Claude Code (#1870)', () => {
  const files = sources();

  it('reads the sources of the app, the plugins, the packages and the website', () => {
    expect(files.length).toBeGreaterThan(300);
    for (const file of Object.keys(ALLOWED)) expect(files, file).toContain(file);
  });

  it('names the program only in the sentences listed', () => {
    const others: string[] = [];
    for (const file of files) {
      let rest = code(readFileSync(new URL(file, repo), 'utf8'));
      for (const { text } of ALLOWED[file] ?? []) rest = rest.split(text).join('');
      rest.split('\n').forEach((line) => {
        if (line.includes(PROGRAM)) others.push(`${file}: ${line.trim()}`);
      });
    }
    expect(others).toEqual([]);
  });

  it('lists no sentence that is gone', () => {
    const gone: string[] = [];
    for (const [file, sentences] of Object.entries(ALLOWED)) {
      const text = code(readFileSync(new URL(file, repo), 'utf8'));
      for (const sentence of sentences) {
        if (!sentence.text.includes(PROGRAM) || !text.includes(sentence.text)) {
          gone.push(`${file}: ${sentence.text}`);
        }
      }
    }
    expect(gone).toEqual([]);
  });
});
