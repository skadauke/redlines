// Why a run failed, in Redlines' own words (#401). What an agent, its Gateway or its process wrote
// is never shown, logged as the failure or put in a notification: it can carry an address, a token, a
// password or a cookie in a shape no list of patterns holds. The text is only read, to tell which of
// the failures Redlines knows it is.

/** The failures Redlines knows, by what their words look like. */
export const KNOWN_FAILURES: [RegExp, string][] = [
  [
    /agent-prefixed session key|select an agent explicitly/i,
    'more than one agent is at the Gateway and none was named',
  ],
  [
    /per-session mcp servers/i,
    'it doesn’t take tools from Redlines for a session; set them up at the Gateway',
  ],
  [
    /not paired|pairing required|device .*(?:pair|approv)|requires? pairing/i,
    'this Mac isn’t paired with it yet',
  ],
  [
    /disconnected before|outcome is unknown/i,
    'the Gateway disconnected before it could confirm the message was accepted; check the session before retrying',
  ],
  [
    /unauthori[sz]ed|forbidden|invalid (?:or expired )?token|token (?:was )?(?:rejected|invalid|expired|mismatch)|auth(?:entication)? (?:failed|required|error)|bad credentials|\b40[13]\b/i,
    'it didn’t accept the token',
  ],
  [/ECONNREFUSED|connection refused/i, 'the connection was refused'],
  [
    /ENOTFOUND|EAI_AGAIN|getaddrinfo|dns|could not resolve|name or service not known/i,
    'its address couldn’t be found',
  ],
  [
    /certificate|\bTLS\b|\bSSL\b|CERT_|self[- ]signed|handshake/i,
    'the secure connection couldn’t be made',
  ],
  [/ETIMEDOUT|timed? ?out|timeout|deadline/i, 'it took too long'],
  [
    /ECONNRESET|EPIPE|socket hang up|disconnect|connection (?:closed|lost|reset)|closed unexpectedly/i,
    'the connection was lost',
  ],
  [
    /quota|rate[- ]?limit|too many requests|\b429\b|overloaded/i,
    'its quota or rate limit was reached',
  ],
  [/no session found/i, 'no session has that name'],
];

/** The known failure these words are, in Redlines' words, or undefined. */
export function knownFailure(texts: readonly string[]): string | undefined {
  const all = texts.join('\n');
  return KNOWN_FAILURES.find(([form]) => form.test(all))?.[1];
}
