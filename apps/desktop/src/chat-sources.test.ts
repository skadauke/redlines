// A chat answer's source in another file (#1381): found inside the project as a comment's file link
// is, opened in a new window at the passage's line, in its own app for a picture or a PDF, and
// otherwise not at all; each case that can't be done says so plainly.

import { describe, expect, it, vi } from 'vitest';
import { type ChatFileDeps, openPassageFile } from './chat-sources.ts';
import { opensFromLink } from './citation-open.ts';

const FILES: Record<string, string> = {
  '/repo/docs/notes/plan.md':
    'Plan\n\nFirst we test.\n\nThe review comes first, then the release.\n',
  '/repo/docs/sketch.png': '',
  '/repo/docs/tool.zip': 'PK',
};

function deps(over: Partial<ChatFileDeps> = {}) {
  const notices: string[] = [];
  const made = {
    documentPath: () => '/repo/docs/plan.md',
    projectFolder: () => Promise.resolve('/repo'),
    realPath: (path: string) =>
      path === '/repo' || FILES[path] !== undefined
        ? Promise.resolve(path)
        : Promise.reject(new Error('not there')),
    opensIn: opensFromLink,
    allowDocument: vi.fn(() => Promise.resolve()),
    read: (path: string) => Promise.resolve(FILES[path] ?? ''),
    openInNewWindow: vi.fn(),
    openDefault: vi.fn(() => Promise.resolve()),
    notice: (message: string) => void notices.push(message),
    ...over,
  };
  return { deps: made, notices };
}

describe('a chat source in another file', () => {
  it('opens a document in a new window at the passage’s line', async () => {
    const { deps: d, notices } = deps();
    await openPassageFile(d, 'notes/plan.md', 'The review comes first');
    expect(d.allowDocument).toHaveBeenCalledWith('/repo/docs/notes/plan.md');
    expect(d.openInNewWindow).toHaveBeenCalledWith('/repo/docs/notes/plan.md', 5);
    expect(notices).toEqual([]);
  });

  it('opens it at the top, and says so, when the passage has changed', async () => {
    const { deps: d, notices } = deps();
    await openPassageFile(d, 'notes/plan.md', 'The audit comes first');
    expect(d.openInNewWindow).toHaveBeenCalledWith('/repo/docs/notes/plan.md');
    expect(notices).toEqual(['That passage is no longer in “plan.md”, so it opens at the top.']);
  });

  it('opens a picture in its own app, and nothing that isn’t a document, a picture or a PDF', async () => {
    const picture = deps();
    await openPassageFile(picture.deps, 'sketch.png', 'a sketch');
    expect(picture.deps.openDefault).toHaveBeenCalledWith('/repo/docs/sketch.png', '/repo');
    const script = deps();
    await openPassageFile(script.deps, 'tool.zip', 'PK');
    expect(script.deps.openInNewWindow).not.toHaveBeenCalled();
    expect(script.deps.openDefault).not.toHaveBeenCalled();
    expect(script.notices[0]).toMatch(/^Couldn’t open “tool\.zip”\./);
  });

  it('says plainly when the file isn’t in the project, or the app won’t open it', async () => {
    const missing = deps();
    await openPassageFile(missing.deps, '../../etc/passwd.md', 'root');
    expect(missing.notices).toEqual(['Couldn’t find “passwd.md” in this document’s project.']);
    // The app rejects with the line to show, a string, as citation-open.test.ts has it.
    const refused = deps({
      allowDocument: vi.fn<() => Promise<void>>().mockRejectedValue('“plan.md” is hidden.'),
    });
    await openPassageFile(refused.deps, 'notes/plan.md', 'The review comes first');
    expect(refused.notices).toEqual(['“plan.md” is hidden.']);
    // Never a home folder's file, nor a name with a NUL in it, whatever the parser let through.
    for (const file of ['~/secrets.md', 'notes/plan.md\0.png']) {
      const odd = deps();
      await openPassageFile(odd.deps, file, 'x');
      expect(odd.deps.openInNewWindow).not.toHaveBeenCalled();
      expect(odd.notices[0]).toMatch(/^Couldn’t find/);
    }
    const unsaved = deps({ documentPath: () => null });
    await openPassageFile(unsaved.deps, 'notes/plan.md', 'x');
    expect(unsaved.notices).toEqual(['Save this document to open “plan.md” beside it.']);
  });
});
