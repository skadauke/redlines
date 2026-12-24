// `redlines accept` of a replacement that holds other people's pending changes (#2325): accepting
// it settles them, so it refuses and names them unless `--settle-held` says to, and then says
// what it settled. Reject never asks.
import { describe, expect, it } from 'vitest';
import { acceptMarks, applyChanges, encodePayload, parse } from '@redlines/format';
import { redlines } from './test-helpers.ts';

const OLD =
  'The keeper trims the wicks<!--ins t2nq--> before the ships.<!--split pgxz-->\n\nCotton wicks<!--/t2nq--> burn cleaner.';
const doc = (by: string) =>
  `# Harbor office\n\n<!--sub k3x9 ${encodePayload(OLD)}-->\n\nThe keeper trims the wicks before the ships.\n\n## Cotton wicks burn cleaner.<!--/k3x9-->\n\nThe log is kept in the drawer.\n\n<!-- redlines\nversion: 1\npeople:\n  ada: {name: Ada Lovelace}\n  bo: {name: Bo Chen}\n  claude-ada: {name: Claude, agent: true, for: ada}\nmarks:\n  k3x9: {by: claude-ada, at: 2026-11-30T09:00Z}\n  t2nq: {by: ${by}, at: 2026-11-30T09:00Z}\n  pgxz: {by: ${by}, at: 2026-11-30T09:00Z}\n-->\n`;

describe("accept of a replacement that holds another person's pending changes (#2325)", () => {
  it('refuses and names them, and changes nothing', async () => {
    const file = doc('bo');
    const done = await redlines(['accept', 'plan.md', 'k3x9'], { 'plan.md': file });
    expect(done.code).not.toBe(0);
    expect(done.stderr).toContain(
      'k3x9 holds 2 pending changes by Bo Chen (t2nq, pgxz) in the text it replaces.',
    );
    expect(done.stderr).toContain('--settle-held');
    expect(done.files['plan.md']).toBe(file);
  });

  it('accepts with --settle-held, as before, and says what it settled', async () => {
    const file = doc('bo');
    const done = await redlines(['accept', 'plan.md', 'k3x9', '--settle-held'], {
      'plan.md': file,
    });
    expect(done.code, done.stderr).toBe(0);
    expect(done.stdout).toBe(
      'Accepted k3x9; it held 2 pending changes by Bo Chen (t2nq, pgxz), settled as written\n',
    );
    expect(done.files['plan.md']).toBe(applyChanges(file, acceptMarks(file, ['k3x9'])));
    expect(parse(done.files['plan.md']!).marks).toEqual([]);
  });

  it('accepts at once when the held changes are its own author’s, and rejects without asking', async () => {
    const own = doc('claude-ada');
    const accepted = await redlines(['accept', 'plan.md', 'k3x9'], { 'plan.md': own });
    expect(accepted.code, accepted.stderr).toBe(0);
    expect(accepted.stdout).toBe('Accepted k3x9\n');
    const rejected = await redlines(['reject', 'plan.md', 'k3x9'], { 'plan.md': doc('bo') });
    expect(rejected.code, rejected.stderr).toBe(0);
    expect(rejected.stdout).toBe('Rejected k3x9\n');
    expect(parse(rejected.files['plan.md']!).marks.map((mark) => mark.id)).toEqual([
      't2nq',
      'pgxz',
    ]);
  });
});
