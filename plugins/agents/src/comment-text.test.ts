// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import {
  findCitations,
  renderCommentText,
  resolveCitation,
  type CommentTextDeps,
} from './comment-text.ts';

const LINKS: Record<string, string> = {
  '/proj/docs/notes/out.ts': '/outside/x.ts',
};

const agent = { handle: 'claude-bo', name: 'Claude', agent: true } as const;
const bo = { handle: 'bo', name: 'Bo Chen' } as const;

const FILES = new Set([
  '/proj/src/importer.ts',
  '/proj/importer.ts',
  '/proj/docs/format.md',
  '/proj/docs/notes/a.ts',
  '/etc/passwd',
  '/outside/x.ts',
  '/proj/logo.png',
  '/proj/docs/paper.pdf',
  '/proj/a.zip',
  '/proj/docs.d',
]);

let unique = 0;

/**
 * Deps for a document of its own, so that what one test finds isn't remembered by the next. As the
 * app has them, a document opens in a window, an image or a PDF in its default app, and any other
 * file nowhere.
 */
function deps(over: Partial<CommentTextDeps> = {}): CommentTextDeps & {
  opened: string[];
  asked: string[];
  refused: string[];
} {
  const opened: string[] = [];
  const asked: string[] = [];
  const refused: string[] = [];
  const document = `/proj/docs/design-${unique++}.md`;
  return {
    opened,
    asked,
    refused,
    documentPath: () => document,
    projectFolder: () => Promise.resolve('/proj'),
    realPath: (path) => {
      const real = LINKS[path] ?? path;
      return FILES.has(real) || real === '/proj'
        ? Promise.resolve(real)
        : Promise.reject(new Error('no'));
    },
    opensIn: (path) =>
      /\.(md|txt)$/.test(path) ? 'window' : /\.(png|pdf)$/.test(path) ? 'default' : 'none',
    open: (path, line) => opened.push(`${path}:${line ?? ''}`),
    openDefault: (path, root) => asked.push(`${path} in ${root}`),
    cannotOpen: (path) => refused.push(path),
    ...over,
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const links = (el: Node) => [...(el as HTMLElement).querySelectorAll('a')];

describe('findCitations', () => {
  it('finds a file with a line, a path, and a path in a folder', () => {
    const text = 'CRLF handled in importer.ts:42, see docs/format.md and src/a.ts:3.';
    const found = findCitations(text);
    expect(found.map(({ path, line }) => [path, line])).toEqual([
      ['importer.ts', 42],
      ['docs/format.md', undefined],
      ['src/a.ts', 3],
    ]);
    const [first] = found;
    expect(text.slice(first!.from, first!.to)).toBe('importer.ts:42');
  });

  it('leaves out abbreviations, numbers, URLs and a full stop', () => {
    expect(findCitations('Fine, e.g. this, i.e. that, 1.5 times, v1.2.3, done.')).toEqual([]);
    expect(findCitations('See https://example.com/a/b.ts:3 and http://x.org/y.md.')).toEqual([]);
  });

  it('does not take a sentence full stop into the path', () => {
    const [found] = findCitations('Look at src/a.ts.');
    expect(found).toEqual({ from: 8, to: 16, path: 'src/a.ts' });
  });
});

describe('resolveCitation', () => {
  it('tries the document folder, then the project root, and nothing outside it', () => {
    expect(resolveCitation('importer.ts', '/proj/docs', '/proj')).toEqual([
      '/proj/docs/importer.ts',
      '/proj/importer.ts',
    ]);
    expect(resolveCitation('../src/importer.ts', '/proj/docs', '/proj')).toEqual([
      '/proj/src/importer.ts',
    ]);
    expect(resolveCitation('../../etc/passwd', '/proj/docs', '/proj')).toEqual([]);
    expect(resolveCitation('/etc/passwd', '/proj/docs', '/proj')).toEqual([]);
    expect(resolveCitation('/proj/src/importer.ts', '/proj/docs', '/proj')).toEqual([
      '/proj/src/importer.ts',
    ]);
  });
});

describe('renderCommentText', () => {
  const longer = 'Fixed in importer.ts:42.\n\nThe parser read CRLF as two breaks.\n\nAlso a.ts.';

  it("folds an agent's comment after its first paragraph", () => {
    const el = renderCommentText({ by: 'claude-bo', text: longer }, agent, deps());
    expect(el.textContent).toContain('Fixed in importer.ts:42.');
    expect(el.textContent).not.toContain('The parser');
    expect(el.textContent).toContain('More');
  });

  it("never folds a person's comment", () => {
    const el = renderCommentText({ by: 'bo', text: longer }, bo, deps());
    expect(el.textContent).toContain('The parser read CRLF');
    expect(el.textContent).not.toContain('More');
  });

  it('does not fold a comment that has one paragraph', () => {
    const el = renderCommentText({ by: 'claude-bo', text: 'Done.' }, agent, deps());
    expect(el.textContent).toBe('Done.');
  });

  it('opens More in place, and saves nothing about it', () => {
    const d = deps();
    const resized = vi.fn();
    const entry = { by: 'claude-bo', text: longer, resized };
    const el = renderCommentText(entry, agent, d);
    const more = [...el.querySelectorAll('button')].find((b) => b.textContent === 'More')!;
    more.click();
    expect(el.textContent).toContain('The parser read CRLF');
    expect(resized).toHaveBeenCalledTimes(1);
    // Drawn again, as a note is: it is still open.
    const again = renderCommentText(entry, agent, d);
    expect(again.textContent).toContain('The parser read CRLF');
    // Another comment is not opened by it.
    const other = renderCommentText({ by: 'claude-bo', text: 'Hi.\n\nMore here.' }, agent, d);
    expect(other.textContent).not.toContain('More here.');
  });

  it('draws plain first, then links a file that exists inside the project', async () => {
    const text =
      'importer.ts:42 and ../../etc/passwd and /etc/passwd and gone.ts and /outside/x.ts';
    const resized = vi.fn();
    const el = renderCommentText({ by: 'bo', text, resized }, bo, deps());
    expect(links(el)).toEqual([]);
    expect(el.textContent).toBe(text);
    await settle();
    // importer.ts is found at the project root, not next to the document.
    expect(links(el).map((a) => a.textContent)).toEqual(['importer.ts:42']);
    expect(el.textContent).toBe(text);
  });

  it('opens a document at its line when the link is clicked', async () => {
    const d = deps();
    const el = renderCommentText({ by: 'bo', text: 'See format.md:42.' }, bo, d);
    await settle();
    const [link] = links(el);
    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    link!.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    expect(d.opened).toEqual(['/proj/docs/format.md:42']);
    expect(d.refused).toEqual([]);
  });

  it('links a file named inside the folded part too', async () => {
    const el = renderCommentText(
      { by: 'claude-bo', text: 'Short.\n\nSee docs/format.md:9.' },
      agent,
      deps(),
    );
    await settle();
    [...el.querySelectorAll('button')].find((b) => b.textContent === 'More')!.click();
    await settle();
    await settle();
    expect(links(el).map((a) => a.textContent)).toEqual(['docs/format.md:9']);
  });

  it('draws an agent’s More only when it opens, and not again while its text is the same (review of #2032)', async () => {
    const asked: string[] = [];
    const d = deps();
    const counting: CommentTextDeps = {
      ...d,
      realPath: (path) => {
        asked.push(path);
        return d.realPath(path);
      },
    };
    const resized = vi.fn();
    const entry = {
      id: 'c1',
      by: 'claude-bo',
      text: 'Short.\n\n## Notes\n\nSee docs/format.md:9.',
      resized,
    };
    // Folded, nothing of it is drawn, and no file is looked for.
    const folded = renderCommentText(entry, agent, counting);
    await settle();
    expect(folded.querySelector('.rl-comment-more')).toBeNull();
    expect(asked).toEqual([]);

    folded.querySelector<HTMLButtonElement>('.rl-more')!.click();
    const more = folded.querySelector('.rl-comment-more')!;
    expect(more.querySelector('[role="heading"]')?.textContent).toBe('Notes');
    await settle();
    await settle();
    const looked = asked.length;
    const measured = resized.mock.calls.length;
    expect(looked).toBeGreaterThan(0);
    expect(links(more).map((a) => a.textContent)).toEqual(['docs/format.md:9']);

    // Drawn again, as for an edit: the same More, its links and all, with no file looked for again.
    const again = renderCommentText(entry, agent, counting);
    expect(again.querySelector('.rl-comment-more')).toBe(more);
    await settle();
    expect(asked.length).toBe(looked);
    expect(links(again).map((a) => a.textContent)).toEqual(['docs/format.md:9']);
    // A note drawn again whose size didn't change isn't measured again.
    expect(resized).toHaveBeenCalledTimes(measured);

    // Its text changed: drawn anew.
    const changed = renderCommentText(
      { ...entry, text: 'Short.\n\n## Other notes' },
      agent,
      counting,
    );
    expect(changed.querySelector('[role="heading"]')?.textContent).toBe('Other notes');
  });

  it('a link to a file has no address, and Return follows it (review of #2032)', async () => {
    const d = deps();
    const el = renderCommentText({ by: 'bo', text: 'See format.md:42.' }, bo, d);
    await settle();
    const [link] = links(el);
    expect(link!.hasAttribute('href')).toBe(false);
    expect(link!.getAttribute('role')).toBe('link');
    expect(link!.tabIndex).toBe(0);
    link!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(d.opened).toEqual(['/proj/docs/format.md:42']);
  });

  it('draws what More opens of an agent’s reply as the chat draws an answer, its first line as typed (#1956)', async () => {
    const text =
      'Fixed **two** things.\n\n## What changed\n\n- the parser, in `importer.ts:42`\n- the **tests**\n\n| File | Lines |\n|---|---|\n| docs/format.md | 9 |';
    const el = renderCommentText({ by: 'claude-bo', text }, agent, deps());
    // The first line is as typed.
    expect(el.firstElementChild?.textContent).toBe('Fixed **two** things.');
    expect(el.querySelector('strong')).toBeNull();
    [...el.querySelectorAll('button')].find((b) => b.textContent === 'More')!.click();
    const more = el.querySelector('.rl-comment-more')!;
    expect(more.classList.contains('rl-md')).toBe(true);
    expect(more.querySelector('[role="heading"]')?.textContent).toBe('What changed');
    expect([...more.querySelectorAll('li')].map((li) => li.textContent)).toEqual([
      'the parser, in importer.ts:42',
      'the tests',
    ]);
    expect(more.querySelector('li strong')?.textContent).toBe('tests');
    expect([...more.querySelectorAll('td')].map((td) => td.textContent)).toEqual([
      'docs/format.md',
      '9',
    ]);
    // Its paths are links once their files are found, in code and in a cell too.
    await settle();
    await settle();
    expect(links(more).map((a) => a.textContent)).toEqual(['importer.ts:42', 'docs/format.md']);
    expect(more.querySelector('code a')?.textContent).toBe('importer.ts:42');
  });

  it('draws a person’s comment as typed, its Markdown and all', () => {
    const text = 'Short.\n\n- **one**\n- two';
    const el = renderCommentText({ by: 'bo', text }, bo, deps());
    expect(el.textContent).toBe(text);
    expect(el.querySelector('li, strong, .rl-md')).toBeNull();
  });

  it('makes no HTML of what More opens', () => {
    const el = renderCommentText(
      { by: 'claude-bo', text: 'Hi.\n\n<img src=x onerror=alert(1)> **<b>x</b>**' },
      agent,
      deps(),
    );
    [...el.querySelectorAll('button')].find((b) => b.textContent === 'More')!.click();
    expect(el.querySelector('img, b')).toBeNull();
    expect(el.textContent).toContain('<img src=x onerror=alert(1)>');
  });

  it('asks the rail to measure again only when a size changed', async () => {
    const attach = (el: Node) => document.body.append(el);
    const spy = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (
      this: HTMLElement,
    ) {
      return this.querySelector('a') ? 40 : 20;
    });
    try {
      // A link that doesn't change the height (the same here as a one-line note) isn't modelled;
      // a note without a file to link never asks.
      const quiet = vi.fn();
      attach(
        renderCommentText({ by: 'bo', text: 'Plain words, gone.ts', resized: quiet }, bo, deps()),
      );
      await settle();
      expect(quiet).not.toHaveBeenCalled();
      const grew = vi.fn();
      attach(
        renderCommentText({ by: 'bo', text: 'See src/importer.ts:1', resized: grew }, bo, deps()),
      );
      await settle();
      expect(grew).toHaveBeenCalledTimes(1);
    } finally {
      spy.mockRestore();
    }
  });

  it('does not ask again when the links leave the size as it was', async () => {
    const spy = vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(20);
    try {
      const resized = vi.fn();
      document.body.append(
        renderCommentText({ by: 'bo', text: 'See src/importer.ts:1', resized }, bo, deps()),
      );
      await settle();
      expect(resized).not.toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  it('links every file inside the project, and leaves a link out of it plain', async () => {
    const text = 'a.zip docs.d logo.png docs/notes/out.ts src/importer.ts';
    const d = deps();
    const el = renderCommentText({ by: 'bo', text }, bo, d);
    await settle();
    // docs/notes/out.ts is a link to a file outside the project, and docs.d no file name a
    // citation has (one letter after the dot).
    expect(links(el).map((a) => a.textContent)).toEqual(['a.zip', 'logo.png', 'src/importer.ts']);
  });

  it('opens an image and a PDF in their default app, never in a window', async () => {
    const d = deps();
    const el = renderCommentText({ by: 'bo', text: 'logo.png and paper.pdf' }, bo, d);
    await settle();
    for (const link of links(el)) link.click();
    expect(d.asked).toEqual(['/proj/logo.png in /proj', '/proj/docs/paper.pdf in /proj']);
    expect(d.opened).toEqual([]);
    expect(d.refused).toEqual([]);
  });

  it('says the app doesn’t open code or any other such file, and opens nothing', async () => {
    const d = deps();
    const el = renderCommentText({ by: 'bo', text: 'See src/importer.ts:42 and a.zip.' }, bo, d);
    await settle();
    const [code, archive] = links(el);
    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    code!.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(true);
    archive!.click();
    expect(d.refused).toEqual(['/proj/src/importer.ts', '/proj/a.zip']);
    expect(d.opened).toEqual([]);
    expect(d.asked).toEqual([]);
  });

  it('keeps More open and asks for the project once, across equivalent deps', async () => {
    const calls: string[] = [];
    const base = deps();
    const make = () => ({
      ...base,
      projectFolder: (path: string) => {
        calls.push(path);
        return Promise.resolve('/proj');
      },
    });
    const entry = { id: 'r5tw', by: 'claude-bo', text: 'Short, src/importer.ts.\n\nThe rest.' };
    const el = renderCommentText(entry, agent, make());
    [...el.querySelectorAll('button')].find((b) => b.textContent === 'More')!.click();
    await settle();
    const again = renderCommentText({ ...entry }, agent, make());
    await settle();
    expect(again.textContent).toContain('The rest.');
    expect(calls).toHaveLength(1);
  });

  it('builds the text without markup, whatever the comment holds', async () => {
    const text = '<img src=x onerror=alert(1)> src/importer.ts:1 <b>';
    const el = renderCommentText({ by: 'bo', text }, bo, deps());
    await settle();
    expect(el.textContent).toBe(text);
    expect(el.querySelector('img, b')).toBeNull();
  });

  it('stays plain with no folder to resolve against', async () => {
    const el = renderCommentText(
      { by: 'bo', text: 'src/importer.ts:1' },
      bo,
      deps({ documentPath: () => null, projectFolder: () => Promise.resolve(null) }),
    );
    await settle();
    expect(links(el)).toEqual([]);
  });

  it('links an agent’s web addresses and Markdown links, never a person’s (#1881)', async () => {
    const openLink = vi.fn();
    const text =
      'See [the format](https://example.org/format), https://example.org/a.md and [notes](format.md:7).';
    const d = deps({ openLink });
    const mine = renderCommentText({ by: 'bo', text }, bo, d);
    const theirs = renderCommentText({ by: 'claude-bo', text }, agent, d);
    await settle();
    // A person's comment is as they wrote it: a file it names is a link, and nothing else.
    expect(links(mine).map((a) => a.textContent)).toEqual(['format.md:7']);
    expect(mine.textContent).toBe(text);
    // An agent's: the words of a Markdown link, and the address in one isn't a file.
    expect(links(theirs).map((a) => [a.textContent, a.title])).toEqual([
      ['the format', 'https://example.org/format'],
      ['https://example.org/a.md', 'https://example.org/a.md'],
      ['notes', '/proj/docs/format.md'],
    ]);
    expect(theirs.textContent).toBe('See the format, https://example.org/a.md and notes.');
    links(theirs)[0]?.click();
    expect(openLink).toHaveBeenCalledWith('https://example.org/format');
    links(theirs)[2]?.click();
    expect(d.opened).toEqual(['/proj/docs/format.md:7']);
  });

  it('keeps an agent’s links once the files it names are found', async () => {
    const d = deps({ openLink: vi.fn() });
    const el = renderCommentText(
      { by: 'claude-bo', text: 'Read https://example.org/x then importer.ts:3.' },
      agent,
      d,
    );
    expect(links(el).map((a) => a.textContent)).toEqual(['https://example.org/x']);
    await settle();
    expect(links(el).map((a) => a.textContent)).toEqual(['https://example.org/x', 'importer.ts:3']);
  });
});
