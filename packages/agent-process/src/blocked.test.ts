import type { AgentRequest } from '@redlines/plugin-api';
import { describe, expect, it } from 'vitest';
import { blockedRead, blockedStatus, insideReach, protectedFolder } from './blocked.ts';

const base = {
  thread: 'c1',
  prompt: '',
  systemPrompt: '',
  author: { handle: 'a', name: 'A', for: 'b' },
};
const folder: AgentRequest = {
  ...base,
  scope: 'folder',
  folder: '/Users/ada/code/redlines',
  documentPath: '/Users/ada/code/redlines/docs/plan.md',
};
const home: AgentRequest = {
  ...folder,
  scope: 'everything',
  homeRoots: ['/Users/ada/Documents', '/Users/ada/code', '/Users/ada/Library/CloudStorage'],
};
const document: AgentRequest = {
  ...base,
  scope: 'document',
  documentPath: '/Users/ada/code/redlines/docs/plan.md',
};

describe('insideReach', () => {
  it('is the folder at This folder, and what is under it', () => {
    expect(insideReach('/Users/ada/code/redlines', folder)).toBe(true);
    expect(insideReach('/Users/ada/code/redlines/docs/a.md', folder)).toBe(true);
    // A folder whose name starts the same, a sibling, and a climb out are not inside.
    expect(insideReach('/Users/ada/code/redlines-secrets/a.md', folder)).toBe(false);
    expect(insideReach('/Users/ada/code/other/a.md', folder)).toBe(false);
    expect(insideReach('/Users/ada/code/redlines/../other/a.md', folder)).toBe(false);
    expect(insideReach('/Users/ada/Documents/a.md', folder)).toBe(false);
    expect(insideReach('relative/a.md', folder)).toBe(false);
  });

  it('is the document alone at This document', () => {
    expect(insideReach('/Users/ada/code/redlines/docs/plan.md', document)).toBe(true);
    expect(insideReach('/Users/ada/code/redlines/docs/other.md', document)).toBe(false);
    expect(insideReach('/Users/ada/code/redlines', document)).toBe(false);
  });

  it('adds the home folders at This folder and my home folder', () => {
    expect(insideReach('/Users/ada/Documents/ref/spec.md', home)).toBe(true);
    expect(insideReach('/Users/ada/Library/CloudStorage/Dropbox/a.md', home)).toBe(true);
    expect(insideReach('/Users/ada/code/redlines/a.md', home)).toBe(true);
    // Not what the guardrails leave out.
    expect(insideReach('/Users/ada/.ssh/id_rsa', home)).toBe(false);
    expect(insideReach('/Users/ada/Library/Mail/x', home)).toBe(false);
    expect(insideReach('/etc/hosts', home)).toBe(false);
  });
});

describe('protectedFolder', () => {
  it('names the folders macOS asks about, and none other', () => {
    expect(protectedFolder('/Users/ada/Documents/a.md')).toBe('Documents');
    expect(protectedFolder('/Users/ada/Documents')).toBe('Documents');
    expect(protectedFolder('/Users/ada/Desktop/a.md')).toBe('Desktop');
    expect(protectedFolder('/Users/ada/Downloads/a.zip')).toBe('Downloads');
    expect(protectedFolder('/Users/ada/Library/Mobile Documents/com~apple~CloudDocs/a.md')).toBe(
      'iCloud Drive',
    );
    expect(protectedFolder('/Users/ada/Library/CloudStorage/Dropbox/a.md')).toBe('Dropbox');
    expect(
      protectedFolder('/Users/ada/Library/CloudStorage/GoogleDrive-ada@example.org/My Drive/a.md'),
    ).toBe('GoogleDrive-ada@example.org');
    expect(protectedFolder('/Volumes/Backup/notes/a.md')).toBe('Backup');
    expect(protectedFolder('/Users/ada/code/redlines/a.md')).toBeUndefined();
    expect(protectedFolder('/Users/ada/DocumentsOld/a.md')).toBeUndefined();
    expect(protectedFolder('/tmp/a.md')).toBeUndefined();
  });

  it('is the folder a link really leads to, where the host says where it leads (#382)', () => {
    const links = [
      { from: '/Users/ada/Documents', to: '/Users/ada/Library/CloudStorage/Dropbox/Documents' },
      { from: '/Users/ada/Notes', to: '/Users/ada/code/notes' },
    ];
    // macOS asked about Dropbox, not about a folder called Documents.
    expect(protectedFolder('/Users/ada/Documents/a.md', links)).toBe('Dropbox');
    expect(protectedFolder('/Users/ada/Documents', links)).toBe('Dropbox');
    // A link that leads where macOS asks nothing is no protected folder, whatever it is called.
    expect(protectedFolder('/Users/ada/Notes/a.md', links)).toBeUndefined();
    // A name that only starts like a link's is not that link.
    expect(protectedFolder('/Users/ada/DocumentsOld/a.md', links)).toBeUndefined();
    // Without the links, the name is all there is.
    expect(protectedFolder('/Users/ada/Documents/a.md')).toBe('Documents');
  });
});

describe('blockedRead', () => {
  it('says macOS privacy for a refused read in a folder it asks about', () => {
    expect(
      blockedRead(
        '/Users/ada/Documents/plan.md',
        "EPERM: operation not permitted, open '/Users/ada/Documents/plan.md'",
        home,
      ),
    ).toEqual({ path: '/Users/ada/Documents/plan.md', cause: 'privacy', place: 'Documents' });
    expect(
      blockedRead('/Users/ada/Documents/plan.md', 'cat: x: Operation not permitted', home),
    ).toEqual({
      path: '/Users/ada/Documents/plan.md',
      cause: 'privacy',
      place: 'Documents',
    });
  });

  it('names the folder macOS asked about when the read went through a link (#382)', () => {
    const linked: AgentRequest = {
      ...home,
      homeLinks: [
        { from: '/Users/ada/Documents', to: '/Users/ada/Library/CloudStorage/Dropbox/Documents' },
      ],
    };
    const said = 'EPERM: operation not permitted, open';
    expect(blockedRead('/Users/ada/Documents/plan.md', said, linked)).toEqual({
      path: '/Users/ada/Documents/plan.md',
      cause: 'privacy',
      place: 'Dropbox',
    });
    // A file's permission is still the file's, link or not.
    expect(
      blockedRead('/Users/ada/Documents/plan.md', 'EACCES: permission denied', linked)?.cause,
    ).toBe('permission');
  });

  it('says a cloud file that timed out or was given up on may not be downloaded (#383)', () => {
    const dropbox = '/Users/ada/Library/CloudStorage/Dropbox/plan.md';
    for (const said of [
      "ETIMEDOUT: connection timed out, read '/Users/ada/Library/CloudStorage/Dropbox/plan.md'",
      'Error: EDEADLK: resource deadlock would occur, open',
      'cat: plan.md: Resource deadlock avoided',
      'ECANCELED: operation canceled, read',
      'The read timed out.',
    ]) {
      expect(blockedRead(dropbox, said, home)).toEqual({
        path: dropbox,
        cause: 'cloud',
        place: 'Dropbox',
      });
    }
    // iCloud Drive, and Google Drive by its folder's name.
    const icloud: AgentRequest = { ...home, homeRoots: ['/Users/ada/Library/Mobile Documents'] };
    expect(
      blockedRead(
        '/Users/ada/Library/Mobile Documents/com~apple~CloudDocs/plan.md',
        'EDEADLK',
        icloud,
      ),
    ).toMatchObject({ cause: 'cloud', place: 'iCloud Drive' });
    expect(
      blockedRead(
        '/Users/ada/Library/CloudStorage/GoogleDrive-ada@example.com/My Drive/plan.md',
        'timed out',
        home,
      ),
    ).toMatchObject({ cause: 'cloud', place: 'GoogleDrive-ada@example.com' });
  });

  it('follows a link into a cloud folder, and leaves the other causes as they were (#383)', () => {
    const linked: AgentRequest = {
      ...home,
      homeLinks: [
        { from: '/Users/ada/Documents', to: '/Users/ada/Library/CloudStorage/Dropbox/Documents' },
      ],
    };
    expect(blockedRead('/Users/ada/Documents/plan.md', 'ETIMEDOUT', linked)).toMatchObject({
      cause: 'cloud',
      place: 'Dropbox',
    });
    const dropbox = '/Users/ada/Library/CloudStorage/Dropbox/plan.md';
    // macOS's privacy, the file's permissions, a file that isn't there: as before.
    expect(blockedRead(dropbox, 'EPERM: operation not permitted', home)?.cause).toBe('privacy');
    expect(blockedRead(dropbox, 'EACCES: permission denied', home)?.cause).toBe('permission');
    expect(blockedRead(dropbox, 'ENOENT: no such file or directory', home)).toBeUndefined();
    // A timeout outside a cloud folder is no download: the agent's words, as before.
    expect(blockedRead('/Users/ada/Documents/plan.md', 'ETIMEDOUT', home)?.cause).toBe('other');
    // A disk error in a cloud folder is the disk's, a timeout in its words or not.
    expect(blockedRead(dropbox, 'EIO: i/o error', home)?.cause).toBe('other');
    expect(blockedRead(dropbox, 'EIO: i/o error (operation timed out)', home)?.cause).toBe('other');
  });

  it('never takes a word in the file’s name for the reason, and lets a refusal win (review of #2046)', () => {
    const named = '/Users/ada/Library/CloudStorage/Dropbox/timeout-notes.md';
    expect(blockedRead(named, `EACCES: permission denied, open '${named}'`, home)?.cause).toBe(
      'permission',
    );
    expect(blockedRead(named, `Permission to read ${named} has been denied.`, home)?.cause).toBe(
      'settings',
    );
    expect(blockedRead(named, `EPERM: operation not permitted, open '${named}'`, home)?.cause).toBe(
      'privacy',
    );
    // A name with the words in it and a failure that says nothing of a timeout: not a download.
    const timedOut = '/Users/ada/Library/CloudStorage/Dropbox/timed out.md';
    expect(blockedRead(timedOut, `Could not read ${timedOut}: blocked`, home)?.cause).toBe('other');
    expect(
      blockedRead(
        timedOut,
        'Could not read ~/Library/CloudStorage/Dropbox/timed out.md: blocked',
        home,
      )?.cause,
    ).toBe('other');
    // A real timeout of that file still is one.
    expect(blockedRead(named, `ETIMEDOUT: read '${named}'`, home)?.cause).toBe('cloud');
  });

  it('says the file’s permissions for a permission denied', () => {
    expect(
      blockedRead(
        '/Users/ada/code/redlines/secret.md',
        'EACCES: permission denied, open x',
        folder,
      ),
    ).toEqual({ path: '/Users/ada/code/redlines/secret.md', cause: 'permission' });
    expect(
      blockedRead('/Users/ada/code/redlines/a.md', 'cat: a.md: Permission denied', folder)?.cause,
    ).toBe('permission');
  });

  it('says the agent’s settings for what its own rules refused, inside what it may read', () => {
    const words =
      "Permission to use Read has been denied because Claude Code is running in don't ask mode.";
    expect(blockedRead('/Users/ada/code/redlines/notes.md', words, folder)).toEqual({
      path: '/Users/ada/code/redlines/notes.md',
      cause: 'settings',
    });
  });

  it('says the agent’s settings for how Claude words a deny rule of its own or an organization’s', () => {
    for (const words of [
      'Permission to use Read has been denied. IMPORTANT: You *may* attempt to accomplish this action using other tools.',
      'Permission to read /Users/ada/code/redlines/notes.md has been denied.',
      '<tool_use_error>File is in a directory that is denied by your permission settings.</tool_use_error>',
    ]) {
      expect(blockedRead('/Users/ada/code/redlines/notes.md', words, folder)?.cause, words).toBe(
        'settings',
      );
    }
  });

  it('says nothing for an ordinary failure: a file that isn’t there, a folder, one too large', () => {
    for (const words of [
      '<tool_use_error>File does not exist.</tool_use_error>',
      "ENOENT: no such file or directory, open '/Users/ada/code/redlines/a.md'",
      'EISDIR: illegal operation on a directory, read',
      'EISDIR: is a directory',
      'File content (31245 tokens) exceeds maximum allowed tokens (25000).',
      'The file is too large to read.',
      'cat: a.md: No such file or directory',
    ]) {
      expect(blockedRead('/Users/ada/code/redlines/a.md', words, folder), words).toBeUndefined();
      expect(blockedRead('/Users/ada/code/a.md', words, home), words).toBeUndefined();
    }
  });

  it('says nothing for words that tell of no refusal and no failed read', () => {
    expect(
      blockedRead('/Users/ada/code/redlines/a.md', 'Something odd happened.', folder),
    ).toBeUndefined();
  });

  it('gives the agent’s own words, on one line, for any other cause', () => {
    expect(
      blockedRead('/Users/ada/code/redlines/a.md', 'EIO: i/o error,\nread   timed out', folder),
    ).toEqual({
      path: '/Users/ada/code/redlines/a.md',
      cause: 'other',
      words: 'EIO: i/o error, read timed out',
    });
    // Operation not permitted outside a folder macOS asks about isn't privacy.
    expect(
      blockedRead('/Users/ada/code/redlines/a.md', 'Operation not permitted', folder)?.cause,
    ).toBe('other');
  });

  it('says nothing for a read outside what the agent may read: that is a limit doing its work', () => {
    expect(
      blockedRead('/Users/ada/.ssh/id_rsa', 'EPERM: operation not permitted', home),
    ).toBeUndefined();
    expect(
      blockedRead('/Users/ada/Documents/a.md', 'EPERM: operation not permitted', folder),
    ).toBeUndefined();
    expect(blockedRead('/etc/hosts', 'Permission denied', document)).toBeUndefined();
  });

  it('says nothing for a hidden file at the home folder scope, which is left out on purpose', () => {
    expect(
      blockedRead('/Users/ada/code/app/.env', 'Permission to use Read has been denied', home),
    ).toBeUndefined();
    expect(
      blockedRead('/Users/ada/code/app/.git/config', 'Operation not permitted', home),
    ).toBeUndefined();
    // An `.env` file by any name is left out too, which `hidden` alone wouldn't tell.
    for (const name of ['prod.env', 'prod.ENV', '.env.local', '.env']) {
      expect(
        blockedRead(`/Users/ada/code/app/${name}`, 'Permission to use Read has been denied', home),
        name,
      ).toBeUndefined();
    }
    // `env` as a name of its own isn't a file the scope leaves out.
    expect(
      blockedRead('/Users/ada/code/app/env', 'Permission to use Read has been denied', home)?.cause,
    ).toBe('settings');
    // At This folder nothing is left out, so a refusal there is news.
    expect(
      blockedRead('/Users/ada/code/redlines/.env', 'EACCES: permission denied', folder)?.cause,
    ).toBe('permission');
  });

  it('keeps the words short', () => {
    const long = blockedRead(
      '/Users/ada/code/redlines/a.md',
      `timed out ${'x '.repeat(300)}`,
      folder,
    );
    expect(long?.cause).toBe('other');
    expect(long?.words?.length).toBeLessThanOrEqual(200);
  });
});

describe('blockedStatus', () => {
  it('names the file, in a line the live line can hold', () => {
    expect(blockedStatus({ path: '/Users/ada/Documents/plan.md', cause: 'privacy' })).toBe(
      'Couldn’t read plan.md',
    );
    const long = blockedStatus({ path: `/a/${'very-long-name-'.repeat(5)}.md`, cause: 'other' });
    expect(Array.from(long).length).toBeLessThanOrEqual(40);
    expect(long.endsWith('…')).toBe(true);
  });
});
