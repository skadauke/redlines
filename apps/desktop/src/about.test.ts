// @vitest-environment happy-dom
import { invoke } from '@tauri-apps/api/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadAbout, showVersion, versionLine } from './about.ts';

vi.mock('@tauri-apps/api/core', () => ({ invoke: vi.fn() }));

afterEach(() => {
  vi.mocked(invoke).mockReset();
});

describe('About Redlines', () => {
  it('asks the app for its name, version and build', async () => {
    const about = { name: 'Redlines', version: '0.1.0', build: '1a2b3c4' };
    vi.mocked(invoke).mockResolvedValue(about);
    expect(await loadAbout()).toEqual(about);
    // src-tauri/src/lib.rs: about.
    expect(invoke).toHaveBeenCalledWith('about');
  });

  it('shows the build tag as the version and, in parentheses, the build', () => {
    // As the system's panel did: "Version 0.1.0 (1a2b3c4)".
    expect(versionLine({ name: 'Redlines', version: '0.1.0', build: '1a2b3c4' })).toBe(
      'Version 0.1.0 (1a2b3c4)',
    );
    expect(
      versionLine({ name: 'Redlines', version: '0.1.0-dev', build: '1a2b3c4-20261101.1430' }),
    ).toBe('Version 0.1.0-dev (1a2b3c4-20261101.1430)');
  });

  it('writes the build tag in one span that never breaks (#2231)', () => {
    const line = document.createElement('p');
    showVersion(line, {
      name: 'Redlines',
      version: '0.2.0-dev',
      build: 'build 25 · a67e48c-20261222.0447',
    });
    // The line may break only before the parenthesis: the tag, parentheses and all, is one span.
    expect(line.textContent).toBe('Version 0.2.0-dev (build 25 · a67e48c-20261222.0447)');
    const tag = line.querySelector('.rl-about-build');
    expect(tag?.textContent).toBe('(build 25 · a67e48c-20261222.0447)');
    expect(line.firstChild?.textContent).toBe('Version 0.2.0-dev ');
    // A release's line reads as it did.
    showVersion(line, { name: 'Redlines', version: '0.2.0', build: '1a2b3c4' });
    expect(line.textContent).toBe('Version 0.2.0 (1a2b3c4)');
    expect(line.querySelectorAll('.rl-about-build')).toHaveLength(1);
    // No version, no line.
    showVersion(line, { name: 'Redlines', version: '', build: '' });
    expect(line.textContent).toBe('');
  });
});
