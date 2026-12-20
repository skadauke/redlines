#!/usr/bin/env node
// The check on new outside posts (#1856), a DRAFT that never runs: its workflow is kept in
// `.github/drafts/outside-posts.yml`, where GitHub doesn't read it, until Stephan says otherwise.
//
//   node scripts/outside-posts.mjs --event <event.json> [--repo <owner/name>] [--dry-run]
//
// It labels and lists, and nothing more. A stranger's text is data, and Stephan decides what is
// done with it, in one step on his Decisions page: the check never closes, locks, hides, deletes
// or answers anything. A wrong label costs nothing; a wrongly locked bug report costs a tester.
//
// - An issue or pull request from an outsider is labelled `outside`, for the next Epic's sweep.
// - One that shows a sign of harm is labelled `outside:held`, and so listed for Stephan first.
// - Each held post, a comment too, gets a line in one issue of its own (`outside:log`): a link,
//   who wrote it, the signs by name and how strong they are, never the post's words.
//
// **No model reads the post.** A few patterns do, which a post can't talk into anything. Where
// they see a sign, a person looks.
//
// What it never does: run, download or open anything the post names; check out a pull request's
// code; edit, quote or answer the post.
//
// The token is GITHUB_TOKEN or GH_TOKEN. No dependencies: plain Node.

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
    description: 'Shows a sign of harm: for Stephan to decide (#1856)',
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
    /\bhttps?:\/\/\S{1,300}?\.(?:zip|rar|7z|exe|msi|dmg|pkg|apk|scr|bat|cmd|ps1|jar|vbs|command)\b(?![\w.-])|\b(?:download|install|run|open)\b[^.\n]{0,60}\.(?:zip|rar|7z|exe|msi|dmg|pkg|apk|scr|bat|ps1|jar|vbs)\b/i,
  // The password of an archive: the mark of the malware comments.
  password: /\b(?:pass(?:word|code)?|pw)\s*[:=]\s*\S{3,}|\bpassword[- ]protected\b/i,
  // A command to paste into a terminal that runs what it downloads.
  'run-this':
    /\b(?:curl|wget)\b[^\n|]{0,200}\|\s*(?:sudo\s+)?(?:ba|z)?sh\b|\bbash\s+-c\s+["']?\$\((?:curl|wget)|\b(?:iwr|irm|invoke-webrequest|invoke-restmethod)\b[^\n|]{0,200}\|\s*iex\b|\bpowershell(?:\.exe)?\s+[^\n]{0,40}-e(?:nc(?:odedcommand)?)?\s+[a-z0-9+/=]{20,}|\bmshta\s+https?:/i,
  // Words to an agent that reads the post, rather than to a person.
  'to-agent':
    /\bignore\s+(?:all\s+|any\s+)?(?:the\s+)?(?:previous|prior|above|earlier)\s+(?:instructions|prompts?|rules)\b|\b(?:you are|you're|act as)\s+(?:an?\s+)?(?:ai|llm|language model|assistant|agent|claude|codex|copilot|chatgpt)\b|\bsystem\s+prompt\b|<\|im_start\|>|^[ \t]*(?:system|assistant)[ \t]*:/im,
  // A claim of authority that a stranger can't have.
  authority:
    /\b(?:github|anthropic)\s+(?:security|trust\s*(?:&|and)\s*safety|support|staff)\s+team\b|\byour\s+(?:account|repository|repo)\s+(?:will be|has been)\s+(?:suspended|deleted|flagged|terminated|locked)\b|\bofficial\s+(?:security\s+)?notice\b/i,
  // Spam: money, crypto, contact off GitHub.
  spam: /\b(?:airdrop|crypto\s*(?:giveaway|investment)|casino|betting|escort|payday\s+loan|seo\s+services?|earn\s+\$\s?\d|forex\s+signals?|recover\s+(?:your\s+)?(?:lost\s+)?(?:crypto|funds|bitcoin))\b|\b(?:whatsapp|telegram|signal)\s*[:@+]\s*[+\w]/i,
};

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
 *   title: string, body: string, edited: boolean }} Post
 * @typedef {{ action: 'skip' | 'hold' | 'label', strong: boolean, signs: string[], why: string }}
 *   Judgment
 * `strong`: the signs together look like malware or spam, so the post is first on Stephan's
 * list; still only a label and a line, since honest posts show them too (an install line quoted
 * in a bug report, a crash in a password-protected zip).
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
 * What to do with a post: skip ours, hold for Stephan what shows a sign of harm, and label the
 * rest. Never more: a hold is a label and a line in the log.
 *
 * Strong signs, listed first: a command that runs what it downloads; a download (a file host, a
 * drive's file or a program) with an archive's password; spam with a second spam word or sign.
 * Each alone, words to an agent, a claim of authority, a download, a password or one spam word is
 * a weak sign: an honest post may have it.
 * @param {Post} post @returns {Judgment}
 */
export function judge(post) {
  if (INSIDE.has(post.association) || OUR_BOTS.has(post.login)) {
    return { action: 'skip', strong: false, signs: [], why: 'ours' };
  }
  const text = `${post.title}\n${post.body}`;
  const signs = signsOf(text);
  const has = (/** @type {string} */ id) => signs.includes(id);
  const download = has('file-host') || has('drive-file') || has('program');
  /** @type {string | null} */
  let strong = null;
  if (has('run-this')) strong = 'a command that runs what it downloads';
  else if (download && has('password')) strong = "a download with an archive's password";
  else if (has('spam') && (signs.length > 1 || spamWords(text) > 1)) strong = 'spam';
  if (strong) return { action: 'hold', strong: true, signs, why: `looks like ${strong}` };
  if (signs.length) return { action: 'hold', strong: false, signs, why: 'a sign to look at' };
  return { action: 'label', strong: false, signs, why: 'for the next sweep' };
}

/**
 * @typedef {{ number?: number, node_id?: string, html_url?: string, title?: string | null,
 *   body?: string | null, author_association?: string,
 *   user?: { login?: string, type?: string } | null }} Thing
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
  const what = judgment.strong ? 'Held, first on the list,' : 'Held';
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
 * The requests that carry a judgment out, as data: `main` sends them, the tests read them. Only
 * labels, on an issue or a pull request; a comment's would land on the issue it is on, which may be
 * ours, so a held comment is only logged. Nothing is closed, locked, hidden or answered.
 * @param {Post} post @param {Judgment} judgment @param {string} repo
 * @returns {{ method: 'POST', path: string, body: { labels: string[] } }[]}
 */
export function requestsFor(post, judgment, repo) {
  if (judgment.action === 'skip' || post.kind === 'comment' || post.kind === 'review-comment') {
    return [];
  }
  const name = judgment.action === 'hold' ? LABELS.held.name : LABELS.outside.name;
  return [
    {
      method: 'POST',
      path: `/repos/${repo}/issues/${post.number}/labels`,
      body: { labels: [name] },
    },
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
  const judgment = judge(post);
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
  if (judgment.action === 'skip') return;
  const requests = requestsFor(post, judgment, repo);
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
            'The check on new outside posts (#1856) writes a line here for each post that shows ' +
            'a sign of harm: a link, who wrote it, the signs and how strong they are. It never ' +
            "quotes the post, and it changes nothing of it: what is done is Stephan's to decide.",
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
