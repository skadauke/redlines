// What an agent may read, decided once (issue #352): a comment's run (`runs.ts`) and an Ask
// (`ask/session.ts`) both call `decideReach`, so that a change to the scope, or to what an agent
// is told, reaches both.
//
// Preferences' Agents may read (#1594) is `ask`, or a level that holds without asking: the document,
// its folder, its project (the git repository) or the home folder besides. At `ask`, the first run
// in a folder asks, and the answer is one for the folder, kept for every agent that can be held to
// a folder, not one for each: Claude's answer serves Codex. At a level, nobody is asked; an answer
// that was kept and is narrower still stands, one that is wider is held to the level, and stands
// again if the level is widened. A document with no file, or in the home folder itself or in the
// disk's root, has no folder to read, and is read as the document. An agent that can't be held to
// less than the machine is asked, for itself, whatever Preferences say, until it has an answer for
// the folder: what it is asked is whether to send it the document, which no level of reading
// answers, and it has no document alone. An answer for the home folder that an earlier version kept
// for it stands as the folder's, and as the home folder's only where Preferences give that.

import type { AgentAccess, AgentScope, ProjectRoot } from '@redlines/plugin-api';

/** Said on the line when the folder is the home folder or the disk's root. */
export const TOO_BROAD = 'Folder too broad: this document only';

/**
 * What a folder's answer is kept under for every agent that can be held to a folder (#1594), where
 * an agent's own id keeps an answer for it alone. It is no agent's id, which is lowercase letters,
 * digits and hyphens.
 */
export const ALL_AGENTS = '*';

/** The folder a document is in, from its path (a host's paths are absolute, and use `/`). */
export function folderOf(path: string): string {
  const at = path.lastIndexOf('/');
  return at <= 0 ? '/' : path.slice(0, at);
}

/** How wide each scope reads, for holding an answer to what Preferences allow. */
const WIDTH: Record<AgentScope, number> = { document: 0, folder: 1, everything: 2 };

/** The narrower of two scopes. */
export function narrower(one: AgentScope, other: AgentScope): AgentScope {
  return WIDTH[one] <= WIDTH[other] ? one : other;
}

/**
 * What agents read at, in order of how much: the document, the folder it is in, its project (the
 * repository, or the folder where there is none), and the home folder besides.
 */
type Level = 'document' | 'folder' | 'project' | 'everything';

const RANK: Record<Level, number> = { document: 0, folder: 1, project: 2, everything: 3 };

/**
 * What an answer allows, as a level. The folder an answer allows is the one the question showed,
 * the project's: it is wider than the document's folder.
 */
function levelOf(answer: AgentScope): Level {
  return answer === 'document' ? 'document' : answer === 'folder' ? 'project' : 'everything';
}

function lower(one: Level, other: Level): Level {
  return RANK[one] <= RANK[other] ? one : other;
}

/** Where an agent may read, once that is settled. */
export interface Reach {
  scope: AgentScope;
  folder?: string;
  /** Said on the line as the run starts. */
  note?: string;
}

export interface ReachInput {
  agent: { id: string; readLimit?: string };
  /** The project root of the document, or null for a document with no file. */
  root: ProjectRoot | null;
  /**
   * The folder the document is in, which is the project, or inside it. Without it, a caller that
   * has no such folder is given the project at Its folder.
   */
  documentFolder?: string | null | undefined;
  /** What Preferences' Agents may read says now. */
  access(): AgentAccess;
  /**
   * What the person answered for `agent` and `folder` before. For an agent that can be held to a
   * folder `agent` is `ALL_AGENTS`: one answer for the folder, for every such agent.
   */
  consent(agent: string, folder: string): AgentScope | 'no' | undefined;
  setConsent(agent: string, folder: string, answer: AgentScope): void;
  /**
   * Puts the first-run question up and waits: the answer, or null if the question went away. The
   * home folder is never among the answers: it is a level only Preferences give.
   */
  ask(folder: string): Promise<AgentScope | 'no' | null>;
  /** True once the caller has stopped waiting (the run or the Ask is over). */
  over(): boolean;
  /** Called once the question has been answered with something that allows a read. */
  answered?(): void;
  /** Whether the caller can use the home folder. Default true. */
  home?: boolean;
}

/**
 * Puts the question, and keeps what was answered under `who`. Null when the person said Not now,
 * which isn't remembered, or the caller stopped meanwhile.
 */
async function answeredBy(
  input: ReachInput,
  who: string,
  folder: string,
): Promise<AgentScope | null> {
  const given = await input.ask(folder);
  if (given === null || given === 'no' || input.over()) return null;
  input.setConsent(who, folder, given);
  input.answered?.();
  return given;
}

/** Null when the person said Not now, which isn't remembered, or the caller stopped meanwhile. */
export async function decideReach(input: ReachInput): Promise<Reach | null> {
  const { agent, root } = input;
  const folder = root && !root.tooBroad ? root.folder : undefined;
  const atDocument: Reach = root?.tooBroad
    ? { scope: 'document', note: TOO_BROAD }
    : { scope: 'document' };

  if (agent.readLimit === 'machine') {
    // Asked for itself, whatever Preferences say: their level is what it may read, which it isn't
    // held to. The folder is an answer it can keep, and so is the home folder, which an earlier
    // version offered; it has no document alone, so that is asked again.
    const asked = folder ?? root?.folder ?? '';
    const kept = input.consent(agent.id, asked);
    let answer: AgentScope | undefined =
      kept === 'folder' || kept === 'everything' ? kept : undefined;
    if (answer === undefined) {
      const given = await answeredBy(input, agent.id, asked);
      if (given === null) return null;
      answer = given;
    }
    // The home folder only where the caller can use it and Preferences give it (at the level of
    // the home folder, or at Ask the first time, where an answer for it stands): otherwise the
    // folder, as for every other agent.
    const access = input.access();
    const homeAllowed = input.home !== false && (access === 'ask' || access === 'everything');
    const scope = answer === 'everything' && !homeAllowed ? 'folder' : answer;
    if (scope === 'document' || folder === undefined) return atDocument;
    return { scope, folder };
  }

  if (folder === undefined) return atDocument;
  if (input.access() === 'document') return atDocument;

  let answer = input.consent(ALL_AGENTS, folder);
  if (answer === 'no') answer = undefined;
  // What this agent alone was asked before one answer was kept for every agent (#1594) stands for
  // it, and never for another. Where both exist the narrower holds: an agent never reads more than
  // any answer it gave, so a wider answer another agent gave later can't widen it.
  const own = input.consent(agent.id, folder);
  if (own !== undefined && own !== 'no') {
    answer = answer === undefined ? own : narrower(answer, own);
  }
  if (input.access() === 'ask' && answer === undefined) {
    const given = await answeredBy(input, ALL_AGENTS, folder);
    if (given === null) return null;
    answer = given;
  }

  // What Preferences give as they are now, which may not be what they gave when the question was
  // put, held by an answer that is narrower. At "ask" they hold nothing: the answer stands as it
  // was given (the question offers the document and the folder; an earlier version offered the
  // home folder too, and an answer for it stands).
  const access = input.access();
  if (access === 'document') return atDocument;
  const ceiling: Level = access === 'ask' ? 'everything' : access;
  const level = answer === undefined ? ceiling : lower(levelOf(answer), ceiling);
  switch (level) {
    case 'document':
      return atDocument;
    case 'folder':
      return { scope: 'folder', folder: input.documentFolder ?? folder };
    case 'project':
      return { scope: 'folder', folder };
    case 'everything':
      return { scope: input.home === false ? 'folder' : 'everything', folder };
  }
}
