// @whole-tree: the spelling dictionaries' licenses
// The acknowledgements, as the Markdown document the app shows in a window of its own (#1597): the
// notices of what the app includes, a heading for each package with its license. The file the app
// ships in its resources (`src-tauri/notices/third-party-notices.txt`) stays the source; these tests
// keep the document complete.

import { readdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parse } from '@redlines/format';
import { describe, expect, it } from 'vitest';
import { ACKNOWLEDGEMENTS, noticesAsMarkdown } from './acknowledgements.ts';

const root = new URL('../../../', import.meta.url).pathname;
const read = (path: string) => readFileSync(join(root, path), 'utf8');
const NOTICES = read('apps/desktop/src-tauri/notices/third-party-notices.txt');
const BANNER = '='.repeat(78);

/** What a person reads of Markdown's paragraphs: the escapes gone, the line breaks as spaces. */
const words = (text: string) =>
  text
    .replace(/\\([\\`*_[\]<>&$~|])/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();

/** Whether the document has a license: as it is, or with its words in paragraphs (`words`). */
const holds = (markdown: string, license: string) =>
  markdown.includes(license.trimEnd()) || words(markdown).includes(words(license));

/** The part of the document under the heading of the package called `name`. */
function section(markdown: string, name: string): string {
  const parts = markdown.split(/^## /m).slice(1);
  const found = parts.find((part) => part.startsWith(`${name} `));
  if (found === undefined) throw new Error(`no heading for ${name}`);
  return found;
}

/** A notices file in the shape the real one has: an introduction, then a banner and a license each. */
const small = [
  'Redlines includes things made by others.',
  'Their notices are reproduced here.',
  '',
  BANNER,
  'alpha 1.2.3 — the first thing, which is used',
  BANNER,
  '',
  'The Alpha License',
  '',
  '  Indented as the license has it.',
  '',
  BANNER,
  'beta 4.5.6',
  BANNER,
  '',
  'Beta, with a fence of its own:',
  '```',
  'stays a line of the license',
  '```',
  '',
  BANNER,
  'gamma 7.8.9 — a plain one',
  BANNER,
  '',
  'Gamma License (v1)',
  '',
  'Copyright (c) 2026 Someone <a@b.c>',
  'and a second line of it',
  '',
  'PROVIDED *AS IS*, under_scores [and] brackets & $money$.',
  '',
].join('\n');

describe('the notices as a Markdown document', () => {
  it('is a document titled Acknowledgements with a heading for each package', () => {
    const markdown = noticesAsMarkdown(small);
    const headings = markdown.split('\n').filter((line) => /^#{1,6} /.test(line));
    expect(headings).toEqual([
      '# Acknowledgements',
      '## alpha 1.2.3',
      '## beta 4.5.6',
      '## gamma 7.8.9',
    ]);
    expect(ACKNOWLEDGEMENTS).toBe('Acknowledgements');
    // What the package is, in a sentence under its name; a package with nothing said has none.
    expect(markdown).toContain('## alpha 1.2.3\n\nThe first thing, which is used.\n\n');
    expect(markdown).toContain('## beta 4.5.6\n\n```');
  });

  it('keeps the introduction, and a license that is not plain paragraphs exactly as it is, in a block', () => {
    const markdown = noticesAsMarkdown(small);
    // The introduction is a paragraph: its lines join, as they would be read.
    expect(
      markdown.startsWith(
        '# Acknowledgements\n\nRedlines includes things made by others. Their notices are reproduced here.\n\n## alpha',
      ),
    ).toBe(true);
    expect(markdown).toContain('```\nThe Alpha License\n\n  Indented as the license has it.\n```');
    // A license that holds a fence is not cut by it: the block is fenced with a longer one.
    expect(markdown).toContain(
      '````\nBeta, with a fence of its own:\n```\nstays a line of the license\n```\n````',
    );
    // No banner is left: they were the text file's way to set a heading apart.
    expect(markdown).not.toContain(BANNER);
    expect(markdown.endsWith('\n')).toBe(true);
    expect(markdown.endsWith('\n\n')).toBe(false);
  });

  it('sets a license of plain paragraphs as paragraphs, with the words and nothing read as Markdown', () => {
    const markdown = noticesAsMarkdown(small);
    expect(markdown).toContain(
      [
        '## gamma 7.8.9',
        '',
        'A plain one.',
        '',
        'Gamma License (v1)',
        '',
        'Copyright (c) 2026 Someone \\<a@b.c\\> and a second line of it',
        '',
        'PROVIDED \\*AS IS\\*, under\\_scores \\[and\\] brackets \\& \\$money\\$.',
        '',
      ].join('\n'),
    );
    expect(parse(markdown).warnings).toEqual([]);
  });

  it('loses nothing of a file it can’t read as a list of packages', () => {
    const text = 'Some notice\nwithout any banner.\n';
    const markdown = noticesAsMarkdown(text);
    expect(markdown.startsWith('# Acknowledgements\n')).toBe(true);
    expect(markdown).toContain('Some notice\nwithout any banner.');
    expect(noticesAsMarkdown('')).toBe('# Acknowledgements\n');
  });
});

describe('the acknowledgements the app ships', () => {
  const markdown = noticesAsMarkdown(NOTICES);

  it('read as a Markdown document of Redlines, with nothing left that is not a notice', () => {
    expect(parse(markdown).warnings).toEqual([]);
    // A license's own underline (the Mozilla license's) is its text; the file's banners are not.
    expect(markdown).not.toMatch(/^={78}$/m);
    // One heading for each banner of the text file, and the title.
    const banners = NOTICES.split('\n').filter((line) => /^={78}$/.test(line)).length;
    const headings = markdown.split('\n').filter((line) => /^## /.test(line));
    expect(headings.length).toBe(banners / 2);
    expect(markdown.split('\n').filter((line) => /^# /.test(line))).toEqual(['# Acknowledgements']);
  });

  it('holds every license of the bundled dictionary, word for word', () => {
    const licenses = readdirSync(join(root, 'packages/spelling/licenses')).filter((name) =>
      name.endsWith('.txt'),
    );
    expect(licenses.length).toBeGreaterThanOrEqual(3);
    for (const license of licenses) {
      expect(holds(markdown, read(`packages/spelling/licenses/${license}`)), license).toBe(true);
    }
  });

  it('sets the MIT licenses as paragraphs, and the dictionary’s README, which is not, as written', () => {
    expect(section(markdown, 'nspell')).not.toContain('```');
    expect(section(markdown, 'is-buffer')).not.toContain('```');
    expect(section(markdown, 'dictionary-en')).toContain('```\nen_US Hunspell Dictionary\n');
    // The author's address is shown with its brackets, as the license has it.
    expect(section(markdown, 'nspell')).toContain('Titus Wormer \\<tituswormer@gmail.com\\>');
  });

  it('has a heading, with the version in use, for every package the dictionary brings in', () => {
    // The packages the spell checker needs at run time: what @redlines/spelling names, and what
    // those need in turn. A new version or a new package is a notice to write or to read again.
    const spelling = JSON.parse(read('packages/spelling/package.json')) as {
      dependencies: Record<string, string>;
    };
    const found = new Map<string, string>();
    /** Reads `name` from the node_modules folder `modules`; what it needs lies beside it. */
    const visit = (name: string, modules: string): void => {
      if (found.has(name)) return;
      const real = realpathSync(join(modules, name));
      const info = JSON.parse(readFileSync(join(real, 'package.json'), 'utf8')) as {
        version: string;
        dependencies?: Record<string, string>;
      };
      found.set(name, info.version);
      // pnpm keeps a package's own dependencies beside it, as a flat folder of node_modules does.
      for (const dependency of Object.keys(info.dependencies ?? {})) {
        visit(dependency, dirname(real));
      }
    };
    for (const name of Object.keys(spelling.dependencies)) {
      if (!name.startsWith('@redlines/')) visit(name, join(root, 'packages/spelling/node_modules'));
    }
    expect([...found.keys()].sort()).toEqual(['dictionary-en', 'is-buffer', 'nspell']);
    for (const [name, version] of found) {
      expect(markdown, name).toContain(`\n## ${name} ${version}\n`);
    }
  });
});
