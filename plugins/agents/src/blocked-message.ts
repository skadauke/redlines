// What the window tells the person when an agent couldn't read a file inside what it may read
// (design §8.6, Scope): which file or folder, why as far as Redlines can tell, and what to do. It
// goes in a notification, the way news that mustn't interrupt does. A refusal outside what the
// agent may read is a limit doing its work, and is never told of.

import type { BlockedNotice } from './runs.ts';

/** What a notification's button does: the window knows how. */
type BlockedAction = 'privacy-settings' | 'log';

interface BlockedMessage {
  text: string;
  action?: { label: string; do: BlockedAction };
}

/** The home folder, which a path is shown from, as in `~/Documents/plan.md`. */
const HOME = /^\/Users\/[^/]+(?=\/|$)/;

/** The most characters of a path the message shows. */
const PATH_SHOWN = 56;

/** A path in a few words: from home, and a long one by its start and its end. */
function shown(path: string): string {
  const short = path.replace(HOME, '~');
  const chars = Array.from(short);
  if (chars.length <= PATH_SHOWN) return short;
  const parts = short.split('/');
  const name = parts.at(-1) ?? short;
  const head = parts.slice(0, 2).join('/');
  return `${head}/…/${name}`;
}

/** The folders macOS asks about that people know by their own name. */
const AT_HOME = ['Desktop', 'Documents', 'Downloads'];

/**
 * What is said when macOS isn't letting Redlines read a folder, which an agent's reads are counted
 * as: which folder (`place`, such as `Documents`, or else the path), and what to do, which is to
 * turn Redlines on in System Settings › Privacy & Security › Files and Folders.
 */
export function privacyMessage(path: string, place?: string): BlockedMessage {
  const where =
    place === undefined ? shown(path) : AT_HOME.includes(place) ? `your ${place} folder` : place;
  return {
    text: `macOS isn’t letting Redlines read ${where}.`,
    action: { label: 'Open System Settings', do: 'privacy-settings' },
  };
}

/**
 * Why a read failed, in Redlines' own words, for the few reasons the system gives. What the agent
 * wrote of it is its own text, which a notification of the app's isn't the place to repeat as it
 * is (#382): it stays in the run's log, which the card offers.
 */
function reasonOf(words: string | undefined): string | undefined {
  if (words === undefined || words === '') return undefined;
  if (/\bETIMEDOUT\b|timed out|timeout/i.test(words)) return 'it took too long';
  if (/\bEIO\b|i\/o error|input\/output/i.test(words)) return 'the disk reported an error';
  if (/\bEDEADLK\b|\bECANCELED\b|cancell?ed/i.test(words)) return 'the system cancelled the read';
  return undefined;
}

export function blockedMessage(notice: BlockedNotice): BlockedMessage {
  const { agentName, path, place, words, logPath } = notice;
  switch (notice.cause) {
    case 'privacy':
      return privacyMessage(path, place);
    case 'permission':
      return { text: `You don’t have permission to read ${shown(path)}.` };
    case 'settings':
      return {
        text: `${agentName}’s settings don’t allow reading ${shown(path)}. An organization’s settings can do this.`,
      };
    case 'other': {
      const why = reasonOf(words);
      return {
        text: `${agentName} couldn’t read ${shown(path)}${why === undefined ? '' : `: ${why}`}.`,
        ...(logPath === undefined ? {} : { action: { label: 'Show log', do: 'log' as const } }),
      };
    }
  }
}
