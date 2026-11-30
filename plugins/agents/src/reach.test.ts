import type { AgentAccess, AgentScope, ProjectRoot } from '@redlines/plugin-api';
import { describe, expect, it, vi } from 'vitest';
import { ALL_AGENTS, decideReach, narrower, TOO_BROAD, type ReachInput } from './reach.ts';

/** A document in `/p/docs`, in the repository `/p`. */
const root: ProjectRoot = { folder: '/p', isRepo: true, tooBroad: false };
const documentFolder = '/p/docs';

function input(over: Partial<ReachInput> = {}): ReachInput & {
  stored: Map<string, AgentScope | 'no'>;
} {
  const stored = new Map<string, AgentScope | 'no'>();
  return {
    stored,
    agent: { id: 'claude' },
    root,
    documentFolder,
    access: () => 'ask',
    consent: (agent, folder) => stored.get(`${agent}:${folder}`),
    setConsent: (agent, folder, answer) => stored.set(`${agent}:${folder}`, answer),
    ask: () => Promise.resolve('folder' as const),
    over: () => false,
    ...over,
  };
}

describe('narrower', () => {
  it('takes the narrower scope', () => {
    expect(narrower('everything', 'folder')).toBe('folder');
    expect(narrower('document', 'everything')).toBe('document');
  });
});

describe('decideReach', () => {
  it('is this document for a document with no file, whatever Preferences say', async () => {
    for (const access of ['ask', 'document', 'folder', 'project', 'everything'] as const) {
      const ask = vi.fn();
      const reach = await decideReach(
        input({ root: null, documentFolder: null, access: () => access, ask }),
      );
      expect(reach, access).toEqual({ scope: 'document' });
      expect(ask).not.toHaveBeenCalled();
    }
  });

  it('is this document, with a note, for a folder that is too broad, whatever Preferences say', async () => {
    for (const access of ['ask', 'folder', 'project', 'everything'] as const) {
      const ask = vi.fn();
      const reach = await decideReach(
        input({
          root: { folder: '/Users/a', isRepo: false, tooBroad: true },
          access: () => access,
          ask,
        }),
      );
      expect(reach, access).toEqual({ scope: 'document', note: TOO_BROAD });
      expect(ask).not.toHaveBeenCalled();
    }
  });

  describe('Preferences that never ask (#1594)', () => {
    it('Only the document is this document, with no question', async () => {
      const ask = vi.fn();
      expect(await decideReach(input({ access: () => 'document', ask }))).toEqual({
        scope: 'document',
      });
      expect(ask).not.toHaveBeenCalled();
    });

    it('Its folder is the folder the document is in, with no question and nothing remembered', async () => {
      const ask = vi.fn();
      const i = input({ access: () => 'folder', ask });
      expect(await decideReach(i)).toEqual({ scope: 'folder', folder: '/p/docs' });
      expect(ask).not.toHaveBeenCalled();
      expect(i.stored.size).toBe(0);
    });

    it('Its folder is the project, for a caller that has no folder of the document apart from it', async () => {
      const reach = await decideReach(input({ access: () => 'folder', documentFolder: undefined }));
      expect(reach).toEqual({ scope: 'folder', folder: '/p' });
    });

    it('Its project is the repository’s root, the document’s folder where there is no repository', async () => {
      const ask = vi.fn();
      expect(await decideReach(input({ access: () => 'project', ask }))).toEqual({
        scope: 'folder',
        folder: '/p',
      });
      const loose: ProjectRoot = { folder: '/p/docs', isRepo: false, tooBroad: false };
      expect(await decideReach(input({ access: () => 'project', root: loose, ask }))).toEqual({
        scope: 'folder',
        folder: '/p/docs',
      });
      expect(ask).not.toHaveBeenCalled();
    });

    it('My home folder is the home folder besides the project, with no question', async () => {
      const ask = vi.fn();
      expect(await decideReach(input({ access: () => 'everything', ask }))).toEqual({
        scope: 'everything',
        folder: '/p',
      });
      expect(ask).not.toHaveBeenCalled();
    });

    it('My home folder is the project alone for a caller that has no home folder to give', async () => {
      const reach = await decideReach(input({ access: () => 'everything', home: false }));
      expect(reach).toEqual({ scope: 'folder', folder: '/p' });
    });

    it('is held by an answer that is narrower, and an answer that is wider is held to the level', async () => {
      const cases: [AgentAccess, AgentScope | 'no', unknown][] = [
        ['everything', 'document', { scope: 'document' }],
        ['everything', 'folder', { scope: 'folder', folder: '/p' }],
        ['project', 'document', { scope: 'document' }],
        ['project', 'everything', { scope: 'folder', folder: '/p' }],
        // Its folder is narrower than the project an answer of "the folder" is for.
        ['folder', 'folder', { scope: 'folder', folder: '/p/docs' }],
        ['folder', 'everything', { scope: 'folder', folder: '/p/docs' }],
        ['folder', 'document', { scope: 'document' }],
        // Only the document holds whatever was answered.
        ['document', 'everything', { scope: 'document' }],
        // A no was never kept as one: Preferences' level stands.
        ['project', 'no', { scope: 'folder', folder: '/p' }],
      ];
      for (const [access, answer, wanted] of cases) {
        const i = input({ access: () => access });
        i.stored.set(`${ALL_AGENTS}:/p`, answer);
        expect(await decideReach(i), `${access} with ${answer}`).toEqual(wanted);
      }
    });
  });

  describe('Ask the first time', () => {
    it('asks until the person allows something, and remembers it for every agent', async () => {
      const i = input();
      const ask = vi.spyOn(i, 'ask');
      expect(await decideReach(i)).toEqual({ scope: 'folder', folder: '/p' });
      expect(i.stored.get(`${ALL_AGENTS}:/p`)).toBe('folder');
      // Not for the agent that was asked: one answer for the folder.
      expect(i.stored.has('claude:/p')).toBe(false);
      await decideReach(i);
      expect(ask).toHaveBeenCalledTimes(1);
    });

    it('serves another agent held to a folder from the same answer, without asking it', async () => {
      const i = input();
      const ask = vi.spyOn(i, 'ask');
      await decideReach(i);
      const codex = await decideReach({ ...i, agent: { id: 'codex', readLimit: 'folder' } });
      expect(codex).toEqual({ scope: 'folder', folder: '/p' });
      expect(ask).toHaveBeenCalledTimes(1);
    });

    it('asks of the folder, and offers no home folder: that is a level Preferences give', async () => {
      const ask = vi.fn<(folder: string) => Promise<'folder'>>(() => Promise.resolve('folder'));
      await decideReach(input({ ask }));
      expect(ask).toHaveBeenCalledWith('/p');
      expect(ask.mock.calls[0]).toHaveLength(1);
    });

    it('is this document alone when the person says so, for every agent', async () => {
      const i = input({ ask: () => Promise.resolve('document' as const) });
      expect(await decideReach(i)).toEqual({ scope: 'document' });
      expect(i.stored.get(`${ALL_AGENTS}:/p`)).toBe('document');
      const ask = vi.fn();
      expect(await decideReach({ ...i, agent: { id: 'codex' }, ask })).toEqual({
        scope: 'document',
      });
      expect(ask).not.toHaveBeenCalled();
    });

    it('asks again over a stored no, and does not remember a not now', async () => {
      const i = input({ ask: () => Promise.resolve(null) });
      i.stored.set(`${ALL_AGENTS}:/p`, 'no');
      expect(await decideReach(i)).toBeNull();
      expect(i.stored.get(`${ALL_AGENTS}:/p`)).toBe('no');
    });

    it('lets an answer stand as it was given, one for the home folder too, which an earlier version offered', async () => {
      const i = input();
      i.stored.set(`${ALL_AGENTS}:/p`, 'everything');
      expect(await decideReach(i)).toEqual({ scope: 'everything', folder: '/p' });
      // An Ask reads the folder at most.
      expect(await decideReach({ ...i, home: false })).toEqual({ scope: 'folder', folder: '/p' });
      i.stored.set(`${ALL_AGENTS}:/p`, 'document');
      expect(await decideReach(i)).toEqual({ scope: 'document' });
    });

    it('holds the answer to Preferences as they are once the question is answered', async () => {
      let access: AgentAccess = 'ask';
      const i = input({
        access: () => access,
        ask: () => {
          // Narrowed to the document while the question was up.
          access = 'document';
          return Promise.resolve('folder' as const);
        },
      });
      expect(await decideReach(i)).toEqual({ scope: 'document' });
      // Whatever was answered is kept: it stands again when Preferences ask again.
      expect(i.stored.get(`${ALL_AGENTS}:/p`)).toBe('folder');

      // Given a level meanwhile: the answer is held by it, and the narrower stands.
      access = 'ask';
      const given = input({
        access: () => access,
        ask: () => {
          access = 'everything';
          return Promise.resolve('document' as const);
        },
      });
      expect(await decideReach(given)).toEqual({ scope: 'document' });
    });

    it('is null when the caller is over once the question is answered', async () => {
      let over = false;
      const i = input({
        over: () => over,
        ask: () => {
          over = true;
          return Promise.resolve('folder' as const);
        },
      });
      expect(await decideReach(i)).toBeNull();
      expect(i.stored.size).toBe(0);
    });

    it('tells the caller when the question is answered', async () => {
      const answered = vi.fn();
      await decideReach(input({ answered }));
      expect(answered).toHaveBeenCalledTimes(1);
    });
  });

  describe('an answer one agent alone gave before one was kept for every agent (#1594)', () => {
    it('stands for that agent, with no question, held to Preferences like every answer', async () => {
      for (const [access, scope, folder] of [
        ['ask', 'everything', '/p'],
        ['everything', 'everything', '/p'],
        ['project', 'folder', '/p'],
        ['folder', 'folder', '/p/docs'],
      ] as const) {
        const ask = vi.fn(() => Promise.resolve('folder' as const));
        const i = input({ access: () => access, ask });
        i.stored.set('claude:/p', 'everything');
        const reach = await decideReach(i);
        expect(reach, access).toEqual({ scope, folder });
        expect(ask, access).not.toHaveBeenCalled();
      }
    });

    it('never stands for another agent, which is asked once', async () => {
      const ask = vi.fn(() => Promise.resolve('document' as const));
      const i = input({ agent: { id: 'codex' }, ask });
      i.stored.set('claude:/p', 'everything');
      expect(await decideReach(i)).toEqual({ scope: 'document' });
      expect(ask).toHaveBeenCalledTimes(1);
    });

    it('is held by the narrower of its own answer and the one for every agent, in either order', async () => {
      for (const [own, shared, scope] of [
        // Its own answer was the document alone, then another agent allowed the folder.
        ['document', 'folder', 'document'],
        // Its own answer was the home folder, then the folder's answer was the document.
        ['everything', 'document', 'document'],
        ['everything', 'folder', 'folder'],
        ['folder', 'everything', 'folder'],
      ] as const) {
        const ask = vi.fn();
        const i = input({ ask });
        i.stored.set('claude:/p', own);
        i.stored.set(`${ALL_AGENTS}:/p`, shared);
        const reach = await decideReach(i);
        expect(reach, `${own} ${shared}`).toMatchObject({ scope });
        expect(ask).not.toHaveBeenCalled();
      }
    });
  });

  describe('an agent that can only be held to the machine', () => {
    const machine = { id: 'moby', readLimit: 'machine' };

    it('is asked for itself, with its own answer, whatever Preferences say', async () => {
      for (const access of ['ask', 'document', 'folder', 'project', 'everything'] as const) {
        const ask = vi.fn(() => Promise.resolve('folder' as const));
        const i = input({ agent: machine, access: () => access, ask });
        expect(await decideReach(i), access).toEqual({ scope: 'folder', folder: '/p' });
        expect(ask, access).toHaveBeenCalledWith('/p');
        expect(i.stored.get('moby:/p'), access).toBe('folder');
        expect(i.stored.has(`${ALL_AGENTS}:/p`), access).toBe(false);
      }
    });

    it('is not served by the answer for the other agents, nor does its answer serve them', async () => {
      const i = input({ agent: machine });
      i.stored.set(`${ALL_AGENTS}:/p`, 'folder');
      const ask = vi.spyOn(i, 'ask');
      await decideReach(i);
      expect(ask).toHaveBeenCalledTimes(1);
      const claude = input();
      claude.stored.set('moby:/p', 'folder');
      const asked = vi.spyOn(claude, 'ask');
      await decideReach(claude);
      expect(asked).toHaveBeenCalledTimes(1);
    });

    it('has no this document: an answer that is not the folder is asked again', async () => {
      const ask = vi.fn(() => Promise.resolve('folder' as const));
      const i = input({ agent: machine, ask });
      i.stored.set('moby:/p', 'document');
      await decideReach(i);
      expect(ask).toHaveBeenCalledWith('/p');
    });

    it('is this document for a folder with none to keep the answer for, once asked', async () => {
      const ask = vi.fn(() => Promise.resolve('folder' as const));
      const reach = await decideReach(
        input({ agent: machine, root: null, documentFolder: null, ask }),
      );
      expect(reach).toEqual({ scope: 'document' });
      expect(ask).toHaveBeenCalledWith('');
    });

    it('is not asked again for an answer for the home folder that an earlier version kept: it stands where Preferences give the home folder, and is the folder elsewhere', async () => {
      for (const [access, home, scope] of [
        ['ask', undefined, 'everything'],
        ['everything', undefined, 'everything'],
        ['project', undefined, 'folder'],
        ['folder', undefined, 'folder'],
        ['document', undefined, 'folder'],
        // A caller that can't use the home folder (an Ask) is given the folder.
        ['everything', false, 'folder'],
      ] as const) {
        const ask = vi.fn(() => Promise.resolve('folder' as const));
        const i = input({
          agent: machine,
          access: () => access,
          ask,
          ...(home === undefined ? {} : { home }),
        });
        i.stored.set('moby:/p', 'everything');
        const why = `${access}, home ${String(home)}`;
        expect(await decideReach(i), why).toEqual({ scope, folder: '/p' });
        expect(ask, why).not.toHaveBeenCalled();
        // Held, not changed: it stands again if Preferences give the home folder.
        expect(i.stored.get('moby:/p'), why).toBe('everything');
      }
    });
  });
});
