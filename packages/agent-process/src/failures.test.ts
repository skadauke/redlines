import { describe, expect, it } from 'vitest';
import { failureSentence, knownFailure, knownFailureOf } from './failures.ts';

describe('the failures Redlines knows by their words', () => {
  it.each([
    ['connect ECONNREFUSED 10.0.0.5:18789', 'the connection was refused', 'unreachable'],
    ['getaddrinfo ENOTFOUND gw.example.net', 'its address couldn’t be found', 'unreachable'],
    ['self-signed certificate in chain', 'the secure connection couldn’t be made', 'unreachable'],
    // Trying again sends the same token, and pairs nothing: the connection's sheet puts it right.
    ['HTTP 401 Unauthorized', 'it didn’t accept the token', 'refused'],
    ['invalid or expired token', 'it didn’t accept the token', 'refused'],
    ['pairing required', 'this Mac isn’t paired with it yet', 'refused'],
    ['socket hang up', 'the connection was lost', 'unreachable'],
    ['request timed out after 60s', 'it took too long', 'timed-out'],
    ['429 Too Many Requests', 'its quota or rate limit was reached', 'limit'],
    // An overloaded Gateway has used up nothing (review of #1929, M1).
    ['the server is overloaded', 'it is overloaded right now', 'busy'],
    ['503 Service Unavailable', 'it is overloaded right now', 'busy'],
    [
      'select an agent explicitly',
      'more than one agent is at the Gateway and none was named',
      'no-agent',
    ],
    [
      'per-session MCP servers are not supported',
      'it doesn’t take tools from Redlines for a session; set them up at the Gateway',
      'unsupported',
    ],
  ])(
    'says "%s" in its own words, with the cause the line acts on (#1878)',
    (said, words, cause) => {
      expect(knownFailureOf([said])).toEqual({ words, cause });
      expect(knownFailure([said])).toBe(words);
    },
  );

  it('knows a failure that has no cause of its own, which can only be tried again', () => {
    expect(knownFailureOf(['No session found for key main'])).toEqual({
      words: 'no session has that name',
    });
  });

  it('reads a refused token as a sign-in for a program on this Mac, never as a connection', () => {
    // Claude, Codex, an ACP agent: no token or pairing of Redlines' is there to check (#1929).
    for (const said of [
      'HTTP 401 Unauthorized',
      'Error: Authentication required',
      '403 Forbidden',
    ]) {
      expect(knownFailureOf([said], 'program'), said).toEqual({
        words: 'it isn’t signed in',
        cause: 'signed-out',
      });
    }
    // A pairing is the Gateway's connection's alone.
    expect(knownFailureOf(['pairing required'], 'program')).toBeUndefined();
    // What isn't a connection's reads the same everywhere.
    expect(knownFailureOf(['429 Too Many Requests'], 'program')).toEqual({
      words: 'its quota or rate limit was reached',
      cause: 'limit',
    });
  });

  it('reads 401 and 403 as a status only where they are said as one', () => {
    for (const reach of ['connection', 'program'] as const) {
      expect(knownFailureOf(['port 4010 in use, line 403 of x'], reach)).toBeUndefined();
    }
    expect(knownFailureOf(['status: 401'])?.cause).toBe('refused');
    expect(knownFailureOf(['HTTP 403'])?.cause).toBe('refused');
  });

  it('says a sign-in whole, and any other failure after its lead', () => {
    expect(failureSentence('Claude', 'stopped', { words: 'x', cause: 'signed-out' })).toBe(
      "Claude isn't signed in.",
    );
    expect(
      failureSentence('Moby', 'couldn’t be reached', {
        words: 'it didn’t accept the token',
        cause: 'refused',
      }),
    ).toBe('Moby couldn’t be reached: it didn’t accept the token.');
  });

  it('says nothing of words it doesn’t know, which may hold an address or a token', () => {
    expect(knownFailureOf(['wss://gw.example.net/s3cr3t'])).toBeUndefined();
    expect(knownFailure(['Bearer abc123'])).toBeUndefined();
  });
});
