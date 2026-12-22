// @vitest-environment happy-dom
// A sweep of replacements over hard-wrapped paragraphs (#2201's second look): for 1 to 3
// paragraphs of 1 to 3 lines each, every old text from a line's start, middle or end to another's,
// written by the agent tool (`suggestReplaceAsOne`) and by a person's keys (a selection, then
// typing), with LF and CRLF. The oracle: a replacement is drawn as struck blocks only when its old
// text is whole blocks of the original (the file with every change rejected); any other is drawn
// struck in the line, as at the Epic. The sweep counts the disagreements, which must be none.
//
// By default a sample (every fifth pair, LF and CRLF); with REDLINES_FUZZ set, every pair.
import { forceParsing } from '@codemirror/language';
import { parse, plainPayload, suggestReplaceAsOne, applyChanges } from '@redlines/format';
import { afterEach, describe, expect, it } from 'vitest';
import { runScript } from '../blocks/script.ts';
import { createEditor, type Editor } from '../index.ts';

const ada = { handle: 'ada', name: 'Ada Lovelace' };
const agent = { handle: 'claude-ada', name: 'Claude', agent: true, for: 'ada' };
const WORDS = ['amber', 'birch', 'cedar', 'delta', 'ember', 'fjord', 'grove', 'heron', 'inlet'];
const FULL = process.env['REDLINES_FUZZ'] !== undefined;

afterEach(() => document.body.replaceChildren());

/** `paragraphs` paragraphs of `lines` lines each, between `Intro.` and `After.`, all words unique. */
function document_(paragraphs: number, lines: number): string {
  const blocks: string[] = [];
  for (let p = 0; p < paragraphs; p++) {
    const rows: string[] = [];
    for (let l = 0; l < lines; l++) rows.push(`${WORDS[p * 3 + l]} one ${p}${l} two ${p}${l}`);
    blocks.push(rows.join('\n'));
  }
  return ['Intro.', ...blocks, 'After.'].join('\n\n') + '\n';
}

/** Every line's start, middle (after its first word) and end, inside the paragraphs. */
function positions(text: string): number[] {
  const from = text.indexOf('\n\n') + 2;
  const to = text.lastIndexOf('\n\nAfter.');
  const found: number[] = [];
  let at = from;
  for (const line of text.slice(from, to).split('\n')) {
    if (line !== '') found.push(at, at + line.indexOf(' ') + 1, at + line.length);
    at += line.length + 1;
  }
  return [...new Set(found)].sort((a, b) => a - b);
}

/**
 * The original's range of each replacement's or deletion's old text, by mark id, walking the file's
 * marks; null when the walk doesn't give back the original (not checked).
 */
function oldRanges(file: string, original: string): Map<string, [number, number]> | null {
  const parsed = parse(file);
  const segments = parsed.marks
    .flatMap((mark) => mark.segments.map((segment) => ({ mark, segment })))
    .sort((a, b) => a.segment.open.from - b.segment.open.from);
  const ranges = new Map<string, [number, number]>();
  let pos = 0;
  let text = '';
  for (const { mark, segment } of segments) {
    if (segment.open.from < pos) continue;
    text += file.slice(pos, segment.open.from);
    if (mark.kind === 'sub' || mark.kind === 'del') {
      const old = plainPayload(segment.payload ?? '');
      ranges.set(mark.id, [text.length, text.length + old.length]);
      text += old;
    }
    pos =
      mark.kind === 'sub' || mark.kind === 'ins'
        ? (segment.close?.to ?? segment.open.to)
        : (segment.carrier?.to ?? segment.open.to);
  }
  text += file.slice(pos, parsed.ledgerRange?.from ?? file.length);
  return text.trimEnd() === original.trimEnd() ? ranges : null;
}

/** Whether `original`'s `from`–`to` is whole paragraphs: from a block's start to a block's end. */
function wholeBlocks(original: string, from: number, to: number): boolean {
  if (from >= to) return false;
  const starts = from === 0 || original.slice(0, from).endsWith('\n\n');
  const rest = original.slice(to);
  const ends =
    rest.trim() === '' ||
    rest.startsWith('\n\n') ||
    original.slice(0, to).endsWith('\n\n') ||
    (original[to - 1] === '\n' && (rest.startsWith('\n') || rest === ''));
  return starts && ends;
}

/** The marks drawn as struck blocks, with the caret at the end of the text. */
function struckMarks(file: string): Set<string> {
  const parent = document.createElement('div');
  document.body.append(parent);
  const editor: Editor = createEditor(parent, { doc: file, author: ada });
  forceParsing(editor.view, editor.view.state.doc.length, 5000);
  editor.view.dispatch({ selection: { anchor: editor.view.state.doc.length } });
  const ids = new Set(
    [...editor.view.contentDOM.querySelectorAll<HTMLElement>('.rl-struck[data-mark]')].map(
      (el) => el.dataset['mark']!,
    ),
  );
  editor.destroy();
  parent.remove();
  return ids;
}

let seed = 0;
const random = (n: number) => Uint8Array.from({ length: n }, () => (seed = (seed * 73 + 41) % 256));

/** What the agent tool and the keys write for the old text `from`–`to` of `text` (LF). */
function written(text: string, from: number, to: number, eol: string): [string, string][] {
  const out: [string, string][] = [];
  const crlf = (s: string) => s.replaceAll('\n', eol);
  try {
    const file = crlf(text);
    const edits = suggestReplaceAsOne(file, crlf(text.slice(from, to)), 'Fresh words', {
      author: agent,
      time: '2026-12-22T09:30Z',
      random,
    });
    out.push(['agent', applyChanges(file, edits.changes)]);
  } catch {
    // A refusal (an old text that isn't unique, or that can't be written) writes nothing.
  }
  const doc = crlf(`${text.slice(0, from)}[${text.slice(from, to)}]${text.slice(to)}`);
  const result = runScript(
    {
      name: 'sweep',
      doc,
      keys: [{ type: 'New' }],
      tc: true,
      expect: {},
      ids: ['k3x9', 'm2b4', 'p5q6', 'r7s8', 't2v3', 'w4x5', 'z6b7'],
    },
    { light: true },
  );
  if (!result.refusals.length) out.push(['keys', result.file]);
  return out;
}

describe('replacements over hard-wrapped paragraphs: struck blocks only for whole blocks', () => {
  it('every old text, by the agent and by keys, LF and CRLF', () => {
    const disagreements: string[] = [];
    let cases = 0;
    let unchecked = 0;
    let asBlocks = 0;
    let pair = 0;
    for (let paragraphs = 1; paragraphs <= 3; paragraphs++) {
      for (let lines = 1; lines <= 3; lines++) {
        const text = document_(paragraphs, lines);
        const at = positions(text);
        for (let i = 0; i < at.length; i++) {
          for (let j = i + 1; j < at.length; j++) {
            if (!FULL && pair++ % 5 !== 0) continue;
            for (const eol of ['\n', '\r\n']) {
              for (const [writer, file] of written(text, at[i]!, at[j]!, eol)) {
                cases++;
                const lf = file.replaceAll('\r\n', '\n');
                const ranges = oldRanges(lf, text);
                if (!ranges) {
                  unchecked++;
                  continue;
                }
                for (const id of struckMarks(file)) {
                  const range = ranges.get(id);
                  if (range && wholeBlocks(text, ...range)) asBlocks++;
                  else
                    disagreements.push(`${writer} ${JSON.stringify(eol)}: ${JSON.stringify(lf)}`);
                }
              }
            }
          }
        }
      }
    }
    console.log(
      `SWEEP ${cases} files, ${unchecked} not checked, ${asBlocks} drawn as whole blocks, ${disagreements.length} disagreements`,
    );
    expect(disagreements.slice(0, 5)).toEqual([]);
    expect(unchecked).toBeLessThan(cases / 10);
  }, 600_000);
});
