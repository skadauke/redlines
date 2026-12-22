// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest';
import {
  BARE_LINK,
  bareLink,
  linkNode,
  linkTarget,
  shownAddress,
  type FileTarget,
} from './links.ts';

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('linkTarget (#1881)', () => {
  it('takes the asset origin of Windows and a NUL as the system browser and open_link see them', () => {
    // Harmless both (review of #1957): the default browser opens the first, outside the app, and
    // `open_link` refuses the second. The window goes to neither (`own_page`, images.rs).
    expect(linkTarget('http://asset.localhost/x')).toEqual({
      kind: 'web',
      url: 'http://asset.localhost/x',
    });
    expect(linkTarget('https://x\u0000')).toEqual({ kind: 'web', url: 'https://x\u0000' });
  });

  it('goes to the web only for https, http and mailto', () => {
    expect(linkTarget('https://example.org/a?b=1#c')).toEqual({
      kind: 'web',
      url: 'https://example.org/a?b=1#c',
    });
    expect(linkTarget('http://example.org')).toEqual({ kind: 'web', url: 'http://example.org' });
    expect(linkTarget('mailto:ada@example.org')).toEqual({
      kind: 'web',
      url: 'mailto:ada@example.org',
    });
    expect(linkTarget('HTTPS://example.org')).toEqual({ kind: 'web', url: 'HTTPS://example.org' });
  });

  it('is no link for any other scheme, or an address with no host', () => {
    for (const address of [
      'javascript:alert(1)',
      'file:///etc/passwd',
      'data:text/html,<b>x</b>',
      'vbscript:x',
      'redlines://open',
      'https://',
      'http:///x',
      'mailto:',
      '#notes',
      '?q=1',
      'folder/',
      'README',
    ]) {
      expect(linkTarget(address), address).toBeNull();
    }
  });

  it('names a file, and the line a link gives', () => {
    expect(linkTarget('src/importer.ts')).toEqual({ kind: 'file', path: 'src/importer.ts' });
    expect(linkTarget('importer.ts:42')).toEqual({ kind: 'file', path: 'importer.ts', line: 42 });
    expect(linkTarget('./a.md:3:7')).toEqual({ kind: 'file', path: './a.md', line: 3 });
    expect(linkTarget('../docs/a.md#L12')).toEqual({
      kind: 'file',
      path: '../docs/a.md',
      line: 12,
    });
    expect(linkTarget('/proj/a.md#L12-L20')).toEqual({
      kind: 'file',
      path: '/proj/a.md',
      line: 12,
    });
    expect(linkTarget('my%20notes.md')).toEqual({ kind: 'file', path: 'my notes.md' });
  });
});

describe('a web address written out', () => {
  const find = (text: string) => [...text.matchAll(new RegExp(BARE_LINK, 'g'))].map((m) => m[1]);

  it('ends before the full stop, comma or bracket after it', () => {
    expect(find('See https://example.org/a. Then (https://example.org/b), and done.')).toEqual([
      'https://example.org/a.',
      'https://example.org/b',
    ]);
    expect(bareLink('https://example.org/a.')).toEqual({ url: 'https://example.org/a', rest: '.' });
    // Taken off from the end, a long run of them and all (review of #2032).
    const marks = '*_'.repeat(50_000);
    expect(bareLink(`https://a/${marks}`)).toEqual({ url: 'https://a/', rest: marks });
    expect(bareLink('https://a/b_c.')).toEqual({ url: 'https://a/b_c', rest: '.' });
    expect(bareLink('.,')).toEqual({ url: '', rest: '.,' });
    expect(bareLink('https://example.org/a?!')).toEqual({
      url: 'https://example.org/a',
      rest: '?!',
    });
  });

  it('keeps the brackets an address has in pairs', () => {
    expect(find('https://en.wikipedia.org/wiki/Lien_(law) is it')).toEqual([
      'https://en.wikipedia.org/wiki/Lien_(law)',
    ]);
  });

  it('is never the middle of a word or of another address', () => {
    expect(find('xhttps://example.org')).toEqual([]);
    expect(find('see/https://example.org')).toEqual([]);
  });
});

describe('linkNode', () => {
  it('draws a web link that shows its real address and opens through the host', () => {
    const openLink = vi.fn();
    const node = linkNode('apple.com', 'https://evil.example/x', { openLink }) as HTMLAnchorElement;
    expect(node.tagName).toBe('A');
    expect(node.textContent).toBe('apple.com');
    expect(node.title).toBe('https://evil.example/x');
    const click = new MouseEvent('click', { bubbles: true, cancelable: true });
    node.dispatchEvent(click);
    expect(click.defaultPrevented).toBe(true);
    expect(openLink).toHaveBeenCalledWith('https://evil.example/x');
  });

  it('shows on hover the address as the browser opens it: a look-alike host in punycode (review of #1957)', () => {
    // "аpple.com" with a Cyrillic а, which reads as Latin.
    const node = linkNode('apple', 'https://\u0430pple.com/login', {
      openLink: vi.fn(),
    }) as HTMLElement;
    expect(node.title).toBe('https://xn--pple-43d.com/login');
    expect(shownAddress('https://\u0430pple.com/')).toBe('https://xn--pple-43d.com/');
  });

  it('shows on hover no control that turns the address around (review of #1957)', () => {
    // A right-to-left override makes "moc.elpmaxe" read as "example.com".
    const web = linkNode('the file', 'https://example.org/\u202Egpj.exe', {
      openLink: vi.fn(),
    }) as HTMLElement;
    expect(web.title).not.toMatch(/[\u202A-\u202E\u2066-\u2069]/);
    expect(web.title).toBe('https://example.org/%E2%80%AEgpj.exe');
    // Where the address is no URL to parse, the controls are taken out all the same.
    expect(shownAddress('docs/\u202Ednm.a\u2066x\u2069.md')).toBe('docs/dnm.ax.md');
  });

  it('has no address the window could go to, by any gesture (review of #1957)', () => {
    const openLink = vi.fn();
    const node = linkNode('the docs', 'https://example.org/d', { openLink }) as HTMLElement;
    // No href: a middle click, a ⌘-click, Open Link or a drag has nowhere to take the window.
    expect(node.hasAttribute('href')).toBe(false);
    expect(node.dataset['address']).toBe('https://example.org/d');
    // A link all the same, in the order of the keyboard.
    expect(node.getAttribute('role')).toBe('link');
    expect(node.tabIndex).toBe(0);
    const send = (event: Event) => {
      node.dispatchEvent(event);
      return event.defaultPrevented;
    };
    // ⌘-click and the middle button follow it as a click does, through the host.
    expect(send(new MouseEvent('click', { bubbles: true, cancelable: true, metaKey: true }))).toBe(
      true,
    );
    expect(send(new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 1 }))).toBe(
      true,
    );
    expect(openLink).toHaveBeenCalledTimes(2);
    // Another button, and a drag, do nothing.
    expect(send(new MouseEvent('auxclick', { bubbles: true, cancelable: true, button: 2 }))).toBe(
      true,
    );
    expect(send(new Event('dragstart', { bubbles: true, cancelable: true }))).toBe(true);
    expect(openLink).toHaveBeenCalledTimes(2);
    // Return follows it.
    expect(
      send(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })),
    ).toBe(true);
    expect(openLink).toHaveBeenCalledTimes(3);
  });

  it('says the host it goes to beside words that are an address of another', () => {
    const openLink = vi.fn();
    const other = linkNode('https://good.example', 'https://evil.example/p', { openLink });
    expect(other.textContent).toBe('https://good.example (evil.example)');
    // Words that are its own address, or no address at all, say nothing more.
    expect(
      linkNode('https://example.org/a', 'https://example.org/a', { openLink }).textContent,
    ).toBe('https://example.org/a');
    expect(linkNode('www.example.org', 'https://example.org', { openLink }).textContent).toBe(
      'www.example.org (example.org)',
    );
    expect(linkNode('the docs', 'https://evil.example', { openLink }).textContent).toBe('the docs');
  });

  it('says the host beside words that a control turns around to read as another (review of #2032)', () => {
    const openLink = vi.fn();
    // Drawn, `https://\u202Eelpmaxe.doog` reads "https://good.example".
    const turned = linkNode('https://\u202Eelpmaxe.doog', 'https://evil.example/p', { openLink });
    expect(turned.textContent).toBe('https://elpmaxe.doog (evil.example)');
    expect(turned.textContent).not.toMatch(/[\u202A-\u202E\u2066-\u2069]/);
    const isolated = linkNode('\u2067https://good.example\u2069', 'https://evil.example', {
      openLink,
    });
    expect(isolated.textContent).toBe('https://good.example (evil.example)');
  });

  it('draws the words alone with no host to open a web address', () => {
    const node = linkNode('the format', 'https://example.org', {});
    expect(node.nodeType).toBe(Node.TEXT_NODE);
    expect(node.textContent).toBe('the format');
  });

  it('draws what the agent wrote for an address that is no link', () => {
    const openLink = vi.fn();
    const node = linkNode(
      'run me',
      'javascript:alert(1)',
      { openLink },
      '[run me](javascript:alert(1))',
    );
    expect(node.nodeType).toBe(Node.TEXT_NODE);
    expect(node.textContent).toBe('[run me](javascript:alert(1))');
  });

  it('links a file once it is found, and opens it at the line', async () => {
    const open = vi.fn();
    const findFile = vi.fn((path: string): Promise<FileTarget | null> =>
      Promise.resolve(path === 'a.md' ? { file: '/proj/a.md', open } : null),
    );
    const parent = document.createElement('p');
    parent.append(linkNode('a.md', 'a.md:3', { findFile }), linkNode('b.md', 'b.md', { findFile }));
    expect(parent.querySelectorAll('a')).toHaveLength(0);
    await settle();
    const [link] = parent.querySelectorAll('a');
    expect(parent.querySelectorAll('a')).toHaveLength(1);
    expect(link?.textContent).toBe('a.md');
    expect(link?.title).toBe('/proj/a.md');
    link?.click();
    expect(open).toHaveBeenCalledWith(3);
    // A file that isn't in the project stays its words.
    expect(parent.textContent).toBe('a.mdb.md');
    // No address on it either: its file shows on hover, and only `open` opens it.
    expect(link?.hasAttribute('href')).toBe(false);
  });

  it('asks the host for a file once while an answer is drawn again and again', async () => {
    const findFile = vi.fn(() => Promise.resolve<FileTarget | null>(null));
    for (let i = 0; i < 5; i++) linkNode('plan.md', 'plan.md:4', { findFile });
    linkNode('other.md', 'other.md', { findFile });
    await settle();
    expect(findFile.mock.calls).toEqual([['plan.md'], ['other.md']]);
  });
});
