import { parse } from '@redlines/format';
import { describe, expect, it } from 'vitest';
import { BROWSER_IDENTITY } from './host.ts';
import welcome from './welcome-document.md?raw';

const parsed = parse(welcome);

describe('the document to try Redlines in (#2351)', () => {
  it('parses without a warning', () => {
    expect(parsed.warnings).toEqual([]);
  });

  it('is short: a heading, three paragraphs and one more heading', () => {
    const body = welcome.slice(0, welcome.indexOf('<!-- redlines'));
    expect(body.split(/\n\n+/).filter((block) => block.trim())).toHaveLength(5);
  });

  it('has a change to accept or reject of each kind, by a made-up person', () => {
    const bo = parsed.marks.filter((mark) => mark.entry.by === 'bo');
    expect(new Set(bo.map((mark) => mark.kind))).toEqual(new Set(['sub', 'del', 'cmt']));
    const person = parsed.ledger.people.find((each) => each.handle === 'bo');
    expect(person?.email).toMatch(/@example\.org$/);
  });

  it('has an agent’s insertion, with its reason, and its reply in the comment’s thread', () => {
    const agent = parsed.marks.find((mark) => mark.entry.by === 'claude-bo');
    expect(agent?.kind).toBe('ins');
    expect(agent?.entry.note).toBeTruthy();
    const thread = parsed.ledger.comments.find((each) => each.by === 'bo');
    expect(thread?.replies.map((reply) => reply.by)).toEqual(['claude-bo']);
  });

  it('names nobody who uses the app: the person’s own changes are theirs', () => {
    const handles = parsed.ledger.people.map((each) => each.handle);
    expect(handles).not.toContain(BROWSER_IDENTITY.handle);
    expect(handles).toEqual(['bo', 'claude-bo']);
  });
});
