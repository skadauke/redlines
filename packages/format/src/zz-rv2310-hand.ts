import { applyChanges } from './changes.ts';
import { addComment } from './comments.ts';
import { addHighlight } from './highlights.ts';
import { blockRunAt, neighbourGap, trackedBlockMove } from './block-move.ts';
import { suggestReplace } from './agent.ts';
import { ada, bo, claudeAda, context } from './test-helpers.ts';
import { trackedEdit } from './track.ts';

type Ap = (
  t: string,
  e: { from: number; to: number; insert: string },
  who: typeof ada,
  ids: string[],
) => string;
export function HAND(ap: Ap): [string, string][] {
  const out: [string, string][] = [];
  const add = (n: string, f: () => string) => {
    try {
      out.push([n, f()]);
    } catch (e) {
      out.push([n + '|ERR ' + (e as Error).message.slice(0, 100), '']);
    }
  };
  const code = '```\napples pears\n```\n';
  const typeX = (t: string, word = 'apples', who = ada, ids = ['k3x9', 'm4n5', 'p6q7']) => {
    const at = t.lastIndexOf(word);
    return ap(t, { from: at, to: at, insert: 'x' }, who, ids);
  };
  const F0 = typeX(code);
  const ledgerAt = F0.indexOf('<!-- redlines');
  const ledger = F0.slice(ledgerAt);
  const body = F0.slice(0, ledgerAt);
  add('F0', () => F0);
  add('F0-noFinal', () => F0.replace(/\n$/, ''));
  add('F0-crlf', () => F0.replaceAll('\n', '\r\n'));
  add('F0-closerTrailTab', () => F0.replace('<!--/k3x9-->\n', '<!--/k3x9-->\t \n'));
  add('F0-noBlankBeforeLedger', () => body.replace(/\n\n$/, '\n') + ledger);
  add('F0-manyBlanks', () => body.replace(/\n\n$/, '\n\n\n\n') + ledger);
  add('F0-wsLines', () => body.replace(/\n\n$/, '\n   \n\t\n') + ledger);
  add('F0-noLedger', () => body);
  add('F0-noLedger-noFinal', () => body.replace(/\n+$/, ''));
  add('F0-textAfter', () => body + 'More words.\n\n' + ledger);
  add('F0-textAfterSameLine', () => body.replace('<!--/k3x9-->', '<!--/k3x9--> tail') + ledger);
  add('F0-htmlCommentAfter', () => body + '<!-- a plain comment -->\n\n' + ledger);
  // a sub of a paragraph whose closer stands alone at the end (hand-made)
  const subLedger = ledger;
  add('paraSubAlone', () => '<!--sub k3x9 apples-->pears\n<!--/k3x9-->\n\n' + subLedger);
  add(
    'paraSubAlone-noLedgerBlank',
    () => '<!--sub k3x9 apples-->pears\n<!--/k3x9-->\n' + subLedger,
  );
  add(
    'paraSubAloneBlankInNew',
    () => '<!--sub k3x9 apples-->pears\n\n<!--/k3x9-->\n\n' + subLedger,
  );
  add('paraSubAloneOldNl', () => '<!--sub k3x9 apples\\n-->pears\n<!--/k3x9-->\n\n' + subLedger);
  add('listSubAlone', () => '<!--sub k3x9 - apples-->- pears\n<!--/k3x9-->\n\n' + subLedger);
  add(
    'tableSubAlone',
    () =>
      '<!--sub k3x9 | a |\\n| - |\\n| apples |-->\n\n| a |\n| - |\n| pears |\n<!--/k3x9-->\n\n' +
      subLedger,
  );
  add('quoteSubAlone', () => '<!--sub k3x9 > apples-->\n\n> pears\n<!--/k3x9-->\n\n' + subLedger);
  add('headingSubAlone', () => '<!--sub k3x9 # apples-->\n\n# pears\n<!--/k3x9-->\n\n' + subLedger);
  // a closer alone in the middle
  add('F0-middle', () => 'Top.\n\n' + body + 'Next.\n\n' + ledger);
  // comment around the replaced block
  add('commentOnBlock', () => {
    const t = F0;
    const a = t.indexOf('xapples');
    const r = addComment(t, { from: a, to: a + 7 }, 'Note.', context(bo, ['b2c4']));
    return applyChanges(t, r.changes);
  });
  add('commentWholeBlock', () => {
    const t = code;
    const r = addComment(t, { from: 0, to: t.length - 1 }, 'Note.', context(bo, ['b2c4']));
    const f = applyChanges(t, r.changes);
    return typeX(f);
  });
  add('commentThenType-para', () => {
    const t = 'Some words.\n\n' + code;
    const r = addComment(t, { from: 0, to: t.length - 1 }, 'Note.', context(bo, ['b2c4']));
    const f = applyChanges(t, r.changes);
    return typeX(f);
  });
  add('highlightWholeBlock', () => {
    const t = code;
    const r = addHighlight(t, { from: 0, to: t.length - 1 }, context(bo, ['b2c4']));
    const f = applyChanges(t, r.changes);
    return typeX(f);
  });
  add('typeThenHighlight', () => {
    const t = F0;
    const a = t.indexOf('```');
    const r = addHighlight(t, { from: a, to: t.indexOf('<!--/k3x9-->') }, context(bo, ['b2c4']));
    return applyChanges(t, r.changes);
  });
  // a paragraph and code: a sub whose new text ends with two lines
  add('twoBlockSub', () => {
    const t = 'apples\n\n' + code;
    return ap(t, { from: 0, to: t.length - 1, insert: 'plums\n\n```\nfigs\n```' }, ada, [
      'k3x9',
      'm4n5',
    ]);
  });
  // agent writes onto an old file
  add('agentOnF0', () =>
    applyChanges(
      F0,
      suggestReplace(F0, 'pears', 'plums', context(claudeAda, ['c2d4', 'c3d5'])).changes,
    ),
  );
  add('agentImgEmph', () => {
    const t = 'Some ![a](b.png)*more*\n';
    return applyChanges(
      t,
      suggestReplace(t, '*more*', '*less*', context(claudeAda, ['c2d4', 'c3d5'])).changes,
    );
  });
  add('agentImgEmph2', () => {
    const t = 'Some ![a](b.png){width=50%}*more*\n';
    return applyChanges(
      t,
      suggestReplace(t, 'more', 'less', context(claudeAda, ['c2d4', 'c3d5'])).changes,
    );
  });
  // move the code block to the end
  add('moveCodeToEnd', () => {
    const t = code + '\nPara.\n';
    const run = blockRunAt(t, { from: 1, to: 1 })!;
    const gap = neighbourGap(run, false)!;
    const r = trackedBlockMove(t, run, gap, context(ada, ['k3x9', 'm4n5', 'p6q7']))!;
    return applyChanges(t, r.changes);
  });
  add('moveCodeToEndThenType', () => {
    const t = code + '\nPara.\n';
    const run = blockRunAt(t, { from: 1, to: 1 })!;
    const gap = neighbourGap(run, false)!;
    const r = trackedBlockMove(t, run, gap, context(ada, ['k3x9', 'm4n5', 'p6q7']))!;
    return typeX(applyChanges(t, r.changes), 'apples', bo, ['b2c4', 'b3c5']);
  });
  // insertion closer at the end after a sub closer, and a sub inside an insertion
  add('insThenCodeEdit', () => {
    const t = 'Top.\n';
    const f = ap(t, { from: 4, to: 4, insert: '\n\n```\napples pears\n```' }, bo, ['b2c4']);
    return typeX(f);
  });
  add('ownInsThenCodeEdit', () => {
    const t = 'Top.\n';
    const f = ap(t, { from: 4, to: 4, insert: '\n\n```\napples pears\n```' }, ada, ['b2c4']);
    return typeX(f);
  });
  // a deleted block at the end
  add('deleteCodeAtEnd', () => {
    const t = 'Top.\n\n' + code;
    return ap(t, { from: 4, to: t.length - 1, insert: '' }, ada, ['k3x9', 'm4n5']);
  });
  add('deleteCodeAtEndThenCy', () => {
    const t = 'Top.\n\n' + code;
    const f = typeX(t, 'apples', bo, ['b2c4', 'b3c5']);
    return ap(f, { from: 4, to: f.indexOf('<!-- redlines') - 2, insert: '' }, ada, [
      'k3x9',
      'm4n5',
    ]);
  });
  // a fmt change? image size at the end (#2105/#2139 shape) by a person
  add('personImgEmph', () => {
    const t = 'Some ![a](b.png)*more*\n';
    const a = t.indexOf('more');
    return ap(t, { from: a, to: a, insert: 'x' }, ada, ['k3x9', 'm4n5']);
  });
  add('retAfterCodeEnd', () => {
    const t = code;
    return ap(t, { from: t.length, to: t.length, insert: 'More.\n' }, ada, ['k3x9', 'm4n5']);
  });
  add('retAfterF0', () => {
    const ve = F0.indexOf('<!-- redlines');
    return ap(F0, { from: ve - 1, to: ve - 1, insert: 'More.\n' }, bo, ['b2c4', 'b3c5']);
  });
  add('trackedTypeAfterF0', () => {
    const at = F0.indexOf('<!--/k3x9-->') + 12;
    return ap(F0, { from: at, to: at, insert: '\n\nMore.' }, bo, ['b2c4', 'b3c5']);
  });
  return out;
}
