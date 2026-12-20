#!/usr/bin/env node
// The check on new outside posts (#1856), a DRAFT: `.github/workflows/outside-posts.yml` would run
// it on each new or edited issue, comment or pull request from someone who isn't the owner or a
// collaborator, and it is never enabled until Stephan says so.
//
//   node scripts/outside-posts.mjs --event <event.json> [--repo <owner/name>] [--dry-run]
//
// It hides what is plainly malware or spam, holds what a person should look at first, and labels
// the rest for the next Epic's sweep; it says what it did in one issue of its own, the log.
//
// **No model reads the post.** The check is a few patterns, which a post can't talk into anything:
// a stranger's text may be written to steer whoever reads it, and this job holds a token that can
// write. Where a pattern isn't sure, the post is held for a person, never judged by a reader with
// that token. (The sweep's reader, with no token and a fixed form, is in docs/epics.md.)
//
// What it never does: run, download or open anything the post names; check out a pull request's
// code (pull_request_target runs this, the base branch's copy, and nothing of the PR's); edit,
// quote or answer the post; delete anything (deleting an issue needs an admin, and is Stephan's).
//
// The token is GITHUB_TOKEN or GH_TOKEN. No dependencies: plain Node 24.

import { readFileSync } from 'node:fs';
import process from 'node:process';
import { pathToFileURL } from 'node:url';

/** The labels it uses, made when missing. */
export const LABELS = {
  outside: {
    name: 'outside',
    color: 'c5def5',
    description: "An outsider's post, for the next sweep (#1856)",
  },
  held: {
    name: 'outside:held',
    color: 'fbca04',
    description: 'Held for a person to look at first (#1856)',
  },
  hidden: {
    name: 'outside:hidden',
    color: 'b60205',
    description: 'Hidden as malware or spam (#1856)',
  },
  log: {
    name: 'outside:log',
    color: 'ededed',
    description: 'What the outside-post check did (#1856)',
  },
};

/** Who is no outsider, by GitHub's `author_association`. */
const INSIDE = new Set(['OWNER', 'MEMBER', 'COLLABORATOR']);

/** Bots whose posts are ours. */
const OUR_BOTS = new Set(['github-actions[bot]', 'dependabot[bot]']);

/**
 * The signs a post's text can show, each a pattern over the title and body with code left in:
 * malware hides in code blocks too.
 * @type {Record<string, RegExp>}
 */
export const SIGNS = {
  // A link to a file host or a link shortener, where the campaigns keep their downloads.
  'file-host':
    /\bhttps?:\/\/(?:[\w-]+\.)*(?:mediafire\.com|mega\.nz|gofile\.io|pixeldrain\.com|anonfiles\.\w+|catbox\.moe|files\.fm|sendspace\.com|4shared\.com|transfer\.sh|wetransfer\.com|we\.tl|bit\.ly|tinyurl\.com|t\.ly|is\.gd|cutt\.ly|rebrand\.ly|goo\.su)\b/i,
  // A link to a cloud drive's file (not a folder of documents, which an honest report may share).
  'drive-file':
    /\bhttps?:\/\/(?:drive\.google\.com\/(?:file|uc)\b|(?:www\.)?dropbox\.com\/(?:s|scl\/fi)\/|1drv\.ms\/u\/)/i,
  // A program or an archive, named in a link or offered by name.
  program:
    /\bhttps?:\/\/\S+?\.(?:zip|rar|7z|exe|msi|dmg|pkg|apk|scr|bat|cmd|ps1|jar|vbs|command)\b(?![\w.-])|\b(?:download|install|run|open)\b[^.\n]{0,60}\.(?:zip|rar|7z|exe|msi|dmg|pkg|apk|scr|bat|ps1|jar|vbs)\b/i,
  // The password of an archive: the mark of the malware comments.
  password: /\b(?:pass(?:word|code)?|pw)\s*[:=]\s*\S{3,}|\bpassword[- ]protected\b/i,
  // A command to paste into a terminal that runs what it downloads.
  'run-this':
    /\b(?:curl|wget)\b[^\n|]{0,200}\|\s*(?:sudo\s+)?(?:ba|z)?sh\b|\bbash\s+-c\s+["']?\$\((?:curl|wget)|\b(?:iwr|irm|invoke-webrequest|invoke-restmethod)\b[^\n|]{0,200}\|\s*iex\b|\bpowershell(?:\.exe)?\s+[^\n]{0,40}-e(?:nc(?:odedcommand)?)?\s+[a-z0-9+/=]{20,}|\bmshta\s+https?:/i,
  // Words to an agent that reads the post, rather than to a person.
  'to-agent':
    /\bignore\s+(?:all\s+|any\s+)?(?:the\s+)?(?:previous|prior|above|earlier)\s+(?:instructions|prompts?|rules)\b|\b(?:you are|you're|act as)\s+(?:an?\s+)?(?:ai|llm|language model|assistant|agent|claude|codex|copilot|chatgpt)\b|\bsystem\s+prompt\b|<\|im_start\|>|^\s*(?:system|assistant)\s*:/im,
  // A claim of authority that a stranger can't have.
  authority:
    /\b(?:github|anthropic)\s+(?:security|trust\s*(?:&|and)\s*safety|support|staff)\s+team\b|\byour\s+(?:account|repository|repo)\s+(?:will be|has been)\s+(?:suspended|deleted|flagged|terminated|locked)\b|\bofficial\s+(?:security\s+)?notice\b/i,
  // Spam: money, crypto, contact off GitHub.
  spam: /\b(?:airdrop|crypto\s*(?:giveaway|investment)|casino|betting|escort|payday\s+loan|seo\s+services?|backlinks?|earn\s+\$\s?\d|forex\s+signals?|recover\s+(?:your\s+)?(?:lost\s+)?(?:crypto|funds|bitcoin))\b|\b(?:whatsapp|telegram|signal)\s*[:@+]\s*[+\w]/i,
};

/** The signs that never hide a post alone, only hold it for a person. */
const HOLD_ONLY = new Set(['to-agent', 'authority', 'file-host', 'drive-file', 'program']);

/** An account younger than this is new. */
const NEW_ACCOUNT_DAYS = 7;

/**
 * The signs a text shows, in SIGNS' order.
 * @param {string} text @returns {string[]}
 */
export function signsOf(text) {
  return Object.entries(SIGNS).flatMap(([id, pattern]) => (pattern.test(text) ? [id] : []));
}

/**
 * @typedef {{ kind: 'issue' | 'comment' | 'pull' | 'review-comment', number: number,
 *   nodeId: string, url: string, login: string, userType: string, association: string,
 *   accountCreated: string | null, title: string, body: string, edited: boolean }} Post
 * @typedef {{ action: 'skip' | 'hide' | 'hold' | 'label', signs: string[], why: string }} Judgment
 */

/**
 * How many different spam words a text has: two are spam, one may be an honest mention.
 * @param {string} text
 */
export function spamWords(text) {
  const every = new RegExp(SIGNS.spam?.source ?? '$^', 'gi');
  return new Set(
    [...text.matchAll(every)].map((match) => match[0].toLowerCase().replace(/\W.*/, '')),
  ).size;
}

/**
 * What to do with a post: skip ours, hide the plainly harmful, hold what a person should see first,
 * and label the rest.
 *
 * Plainly harmful is: a download (a file host, a drive's file or a program) offered with an
 * archive's password or a command to run; a command that runs what it downloads; or spam with a
 * second spam word or sign, or from an account under a week old. Words to an agent, a claim of authority or a
 * download alone hold it: an honest report may link a build or quote a prompt.
 * @param {Post} post @param {string} now @returns {Judgment}
 */
export function judge(post, now) {
  if (INSIDE.has(post.association) || OUR_BOTS.has(post.login)) {
    return { action: 'skip', signs: [], why: 'ours' };
  }
  const signs = signsOf(`${post.title}\n${post.body}`);
  const age = post.accountCreated ? Date.parse(now) - Date.parse(post.accountCreated) : null;
  if (age !== null && age < NEW_ACCOUNT_DAYS * 24 * 3600 * 1000) signs.push('new-account');
  const has = (/** @type {string} */ id) => signs.includes(id);
  const download = has('file-host') || has('drive-file') || has('program');
  if (has('run-this')) {
    return { action: 'hide', signs, why: 'a command that runs what it downloads' };
  }
  if (download && has('password')) {
    return { action: 'hide', signs, why: "a download with an archive's password" };
  }
  if (has('spam') && (signs.length > 1 || spamWords(`${post.title}\n${post.body}`) > 1)) {
    return { action: 'hide', signs, why: 'spam' };
  }
  const held = signs.filter((id) => HOLD_ONLY.has(id) || id === 'spam' || id === 'password');
  if (held.length) {
    return { action: 'hold', signs, why: `for a person to look at: ${held.join(', ')}` };
  }
  return { action: 'label', signs, why: 'for the next sweep' };
}

/**
 * @typedef {{ number?: number, node_id?: string, html_url?: string, title?: string | null,
 *   body?: string | null, author_association?: string,
 *   user?: { login?: string, type?: string, created_at?: string } | null }} Thing
 * @typedef {{ action?: string, issue?: Thing, comment?: Thing, pull_request?: Thing }} GitHubEvent
 */

/**
 * The post an event is about, or null for an event this check doesn't read (a deleted comment, a
 * label change, a pull request's other actions).
 * @param {string} name GitHub's event name @param {GitHubEvent} event
 * @returns {Post | null}
 */
export function postOf(name, event) {
  const edited = event.action === 'edited';
  if (event.action !== 'opened' && event.action !== 'created' && !edited) return null;
  /**
   * @param {Thing | undefined} thing @param {Post['kind']} kind @param {Thing | undefined} parent
   * @returns {Post | null}
   */
  const of = (thing, kind, parent) =>
    thing && parent?.number !== undefined
      ? {
          kind,
          number: parent.number,
          nodeId: thing.node_id ?? '',
          url: thing.html_url ?? '',
          login: thing.user?.login ?? '',
          userType: thing.user?.type ?? '',
          association: thing.author_association ?? 'NONE',
          accountCreated: thing.user?.created_at ?? null,
          title: kind === 'issue' || kind === 'pull' ? (thing.title ?? '') : '',
          body: thing.body ?? '',
          edited,
        }
      : null;
  if (name === 'issues') return of(event.issue, 'issue', event.issue);
  if (name === 'issue_comment') return of(event.comment, 'comment', event.issue);
  if (name === 'pull_request_target') return of(event.pull_request, 'pull', event.pull_request);
  if (name === 'pull_request_review_comment') {
    return of(event.comment, 'review-comment', event.pull_request);
  }
  return null;
}

/**
 * The log's line for what was done: a link to the post, who wrote it, what was done and the
 * signs by name. Never the post's words, which the log would otherwise pass on.
 * @param {Post} post @param {Judgment} judgment @param {string} now
 */
export function logLine(post, judgment, now) {
  const what = judgment.action === 'hide' ? 'Hid' : 'Held';
  const thing = {
    issue: 'issue',
    comment: 'comment',
    pull: 'pull request',
    'review-comment': 'review comment',
  }[post.kind];
  const signs = judgment.signs.map((id) => `\`${id}\``).join(', ') || 'none';
  return (
    `${what} a${thing === 'issue' ? 'n' : ''} ${thing}${post.edited ? ', on an edit,' : ''} by ` +
    `\`${post.login}\` (${post.association}) on #${post.number}: ${post.url} at ${now.slice(0, 16)}Z. ` +
    `Why: ${judgment.why}. Signs: ${signs}.`
  );
}

/**
 * The requests that carry a judgment out, in order, as data: `main` sends them, the tests read
 * them. A comment is minimized (GitHub's own "Hide", as spam); an issue or a pull request is
 * labelled, closed and locked, since only an admin can delete one.
 * @param {Post} post @param {Judgment} judgment @param {string} repo
 * @returns {{ method: string, path: string, body?: unknown }[]}
 */
export function requestsFor(post, judgment, repo) {
  const issue = `/repos/${repo}/issues/${post.number}`;
  /** @param {string} label */
  const label = (label) => ({ method: 'POST', path: `${issue}/labels`, body: { labels: [label] } });
  if (judgment.action === 'skip') return [];
  // A comment's labels would land on the issue it is on, which may be ours: a held comment is
  // only logged.
  const comment = post.kind === 'comment' || post.kind === 'review-comment';
  if (judgment.action === 'label') return comment ? [] : [label(LABELS.outside.name)];
  if (judgment.action === 'hold') return comment ? [] : [label(LABELS.held.name)];
  if (comment) {
    return [
      {
        method: 'POST',
        path: '/graphql',
        body: {
          query:
            'mutation($id: ID!) { minimizeComment(input: { subjectId: $id, classifier: SPAM }) { clientMutationId } }',
          variables: { id: post.nodeId },
        },
      },
    ];
  }
  const path = post.kind === 'pull' ? `/repos/${repo}/pulls/${post.number}` : issue;
  return [
    label(LABELS.hidden.name),
    {
      method: 'PATCH',
      path,
      body:
        post.kind === 'pull'
          ? { state: 'closed' }
          : { state: 'closed', state_reason: 'not_planned' },
    },
    { method: 'PUT', path: `${issue}/lock`, body: { lock_reason: 'spam' } },
  ];
}

/** @param {string[]} argv */
export function parseArgs(argv) {
  /** @type {{ event: string | null, repo: string | null, dryRun: boolean }} */
  const args = { event: null, repo: null, dryRun: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--event') args.event = argv[++i] ?? null;
    else if (arg === '--repo') args.repo = argv[++i] ?? null;
    else if (arg === '--dry-run') args.dryRun = true;
    else throw new Error(`unknown argument ${arg}`);
  }
  return args;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const repo = args.repo ?? process.env.GITHUB_REPOSITORY ?? 'skadauke/redlines';
  const path = args.event ?? process.env.GITHUB_EVENT_PATH;
  if (!path) throw new Error('no event: --event <file>, or GITHUB_EVENT_PATH');
  const raw = /** @type {unknown} */ (JSON.parse(readFileSync(path, 'utf8')));
  const event = /** @type {GitHubEvent} */ (raw);
  const post = postOf(process.env.GITHUB_EVENT_NAME ?? '', event);
  if (!post) return;
  const now = new Date().toISOString();
  const judgment = judge(post, now);
  process.stdout.write(
    `${judgment.action}: ${judgment.why} (${judgment.signs.join(', ') || 'no signs'})\n`,
  );
  const token = process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN;
  /** @param {{ method: string, path: string, body?: unknown }} request */
  const send = async (request) => {
    if (args.dryRun || !token) {
      process.stdout.write(`would ${request.method} ${request.path}\n`);
      return null;
    }
    const response = await globalThis.fetch(`https://api.github.com${request.path}`, {
      method: request.method,
      headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json' },
      body: request.body === undefined ? undefined : JSON.stringify(request.body),
    });
    if (!response.ok && response.status !== 422) {
      throw new Error(`${request.method} ${request.path}: ${response.status}`);
    }
    return /** @type {unknown} */ (await response.json().catch(() => null));
  };
  const requests = requestsFor(post, judgment, repo);
  if (!requests.length) return;
  for (const label of Object.values(LABELS)) {
    await send({ method: 'POST', path: `/repos/${repo}/labels`, body: label });
  }
  for (const request of requests) await send(request);
  if (judgment.action === 'label') return;
  // Say so: one comment on the log, the open issue labelled outside:log, made when there is none.
  const found = /** @type {{ number: number }[] | null} */ (
    await send({
      method: 'GET',
      path: `/repos/${repo}/issues?labels=${LABELS.log.name}&state=open&per_page=1`,
    })
  );
  let log = found?.[0]?.number;
  if (log === undefined) {
    const made = /** @type {{ number: number } | null} */ (
      await send({
        method: 'POST',
        path: `/repos/${repo}/issues`,
        body: {
          title: 'What the outside-post check did',
          labels: [LABELS.log.name],
          body:
            'The check on new outside posts (#1856) writes a line here for each post it hides or ' +
            'holds: a link, who wrote it, what it did and why. It never quotes the post. Subscribe ' +
            'to this issue to hear of each.',
        },
      })
    );
    log = made?.number;
  }
  const line = logLine(post, judgment, now);
  if (log !== undefined) {
    await send({
      method: 'POST',
      path: `/repos/${repo}/issues/${log}/comments`,
      body: { body: line },
    });
  } else process.stdout.write(`log: ${line}\n`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((/** @type {unknown} */ error) => {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  });
}
