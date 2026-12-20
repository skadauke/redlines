// Why a run failed, in Redlines' own words (#401). What an agent, its Gateway or its process wrote
// is never shown, logged as the failure or put in a notification: it can carry an address, a token, a
// password or a cookie in a shape no list of patterns holds. The text is only read, to tell which of
// the failures Redlines knows it is.

import type { AgentFailure } from '@redlines/plugin-api';

/**
 * The failures Redlines knows, by what their words look like: what each is said as, and which of
 * the causes a failure's line acts on it is (#1878), where it is one.
 */
export const KNOWN_FAILURES: [RegExp, string, AgentFailure?][] = [
  [
    /agent-prefixed session key|select an agent explicitly/i,
    'more than one agent is at the Gateway and none was named',
    'no-agent',
  ],
  [
    /per-session mcp servers/i,
    'it doesn’t take tools from Redlines for a session; set them up at the Gateway',
    'unsupported',
  ],
  [
    /not paired|pairing required|device .*(?:pair|approv)|requires? pairing/i,
    'this Mac isn’t paired with it yet',
    // Trying again pairs nothing: the connection's sheet, in Preferences, does.
    'refused',
  ],
  [
    /disconnected before|outcome is unknown/i,
    'the Gateway disconnected before it could confirm the message was accepted; check the session before retrying',
    'unreachable',
  ],
  [
    /unauthori[sz]ed|forbidden|invalid (?:or expired )?token|token (?:was )?(?:rejected|invalid|expired|mismatch)|auth(?:entication)? (?:failed|required|error)|bad credentials|\b40[13]\b/i,
    'it didn’t accept the token',
    // The same token sent again is refused again: the connection's sheet is where it is set.
    'refused',
  ],
  [/ECONNREFUSED|connection refused/i, 'the connection was refused', 'unreachable'],
  [
    /ENOTFOUND|EAI_AGAIN|getaddrinfo|dns|could not resolve|name or service not known/i,
    'its address couldn’t be found',
    'unreachable',
  ],
  [
    /certificate|\bTLS\b|\bSSL\b|CERT_|self[- ]signed|handshake/i,
    'the secure connection couldn’t be made',
    'unreachable',
  ],
  [/ETIMEDOUT|timed? ?out|timeout|deadline/i, 'it took too long', 'timed-out'],
  [
    /ECONNRESET|EPIPE|socket hang up|disconnect|connection (?:closed|lost|reset)|closed unexpectedly/i,
    'the connection was lost',
    'unreachable',
  ],
  [
    /quota|rate[- ]?limit|too many requests|\b429\b/i,
    'its quota or rate limit was reached',
    'limit',
  ],
  // Busy is no quota: it passes on its own, and the person has used nothing up.
  [/overloaded|server (?:is )?busy|\b50[23]\b/i, 'it is overloaded right now', 'busy'],
  [/no session found/i, 'no session has that name'],
];

/** The known failure these words are, or undefined: its words, and its cause where it has one. */
export function knownFailureOf(
  texts: readonly string[],
): { words: string; cause?: AgentFailure } | undefined {
  const all = texts.join('\n');
  const found = KNOWN_FAILURES.find(([form]) => form.test(all));
  if (!found) return undefined;
  const [, words, cause] = found;
  return cause === undefined ? { words } : { words, cause };
}

/** The known failure these words are, in Redlines' words, or undefined. */
export function knownFailure(texts: readonly string[]): string | undefined {
  return knownFailureOf(texts)?.words;
}
