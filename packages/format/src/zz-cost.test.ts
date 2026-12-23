import { it } from 'vitest';
import { applyChanges, trackedEdits } from './index.ts';
const mk = () => { let k = 7; return (n: number) => Uint8Array.from({ length: n }, () => (k = (k * 131 + 17) % 251)); };
const ada = () => ({ author: { handle: 'ada', name: 'Ada' }, time: '2026-10-31T09:00Z', random: mk() });
const time = (name: string, text: string, at: number, insert: string, to = at) => {
  trackedEdits(text, [{ from: at, to, insert }], ada());
  const ms: number[] = [];
  let out = '';
  for (let i = 0; i < 5; i++) {
    const t0 = performance.now();
    try { out = applyChanges(text, trackedEdits(text, [{ from: at, to, insert }], ada()).changes); } catch (e) { out = 'REFUSED'; }
    ms.push(performance.now() - t0);
  }
  ms.sort((a, b) => a - b);
  const kind = out === 'REFUSED' ? 'refused' : out.includes('<!--sub') ? 'sub' : out.includes('<!--ins') ? 'ins' : 'other';
  console.log(`COST ${name}\tmedian ${ms[2]!.toFixed(1)} ms\t${kind}\tlen ${text.length}`);
};
it('cost', () => {
  const items = Array.from({ length: 5000 }, (_, i) => `- item number ${i} with some words`).join('\n');
  const t1 = `${items}\n\n\n\npara after\n`;
  time('5000-item list, paste 2 items below (mid)', t1, t1.indexOf('\n\n') + 2, '- pqa\n- pqb');
  const t2 = `${items}\n\n\n`;
  time('5000-item list, paste 2 items below (end)', t2, t2.indexOf('\n\n') + 2, '- pqa\n- pqb');
  const paras = Array.from({ length: 9000 }, (_, i) => `Paragraph ${i} has words, words and more words to fill.`).join('\n\n');
  const big = `${paras}\n\n- one\n- two\n\n\n\npara after\n`;
  time('1MB, paste 2 items below a list at end', big, big.lastIndexOf('two\n\n') + 5, '- pqa\n- pqb');
  time('1MB, paste a paragraph below the list', big, big.lastIndexOf('two\n\n') + 5, 'pqa\npqb');
  time('1MB, key typed at a paragraph start mid-file', big, big.indexOf('Paragraph 4500'), 'x');
  time('1MB, paste items mid-file between paragraphs', big, big.indexOf('Paragraph 4500') - 1, '\n- pqa\n- pqb\n');
  const big2 = `${paras.slice(0, 500000)}\n\n- one\n- two\n\n\n\n${paras.slice(0, 500000)}\n`;
  time('1MB, list in the middle, paste 2 items below', big2, big2.indexOf('two\n\n') + 5, '- pqa\n- pqb');
});
