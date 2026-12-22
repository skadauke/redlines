// @whole-tree: reads docs/demo and the editor's line-breaks.ts
// The beta demo (docs/demo/README.md) asks an agent "does the importer handle CRLF?", and the
// development page's scripted agents answer it (`demo-answers.ts`). The answer must be true of this
// repository's code, as a real agent's would be, and each edit must find its text in §3.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DEMO_ANSWERS, DEMO_CITATION, isDemoQuestion } from './demo-answers.ts';

const root = fileURLToPath(new URL('../../../', import.meta.url));
const read = (path: string) => readFileSync(`${root}${path}`, 'utf8');

describe('the demo’s question and its answer', () => {
  it('cites the line where the importer splits the file at CRLF, CR and LF', () => {
    const [path, line] = DEMO_CITATION.split(':') as [string, string];
    const cited = read(path).split('\n')[Number(line) - 1] ?? '';
    expect(cited).toContain('matchAll(/\\r\\n?|\\n/g)');
    // In the function that loads a file.
    const before = read(path).split('\n').slice(0, Number(line)).join('\n');
    expect(before.lastIndexOf('export function loadFile(')).toBeGreaterThan(-1);
  });

  it('finds each agent’s edit once, in §3 of the demo document', () => {
    const doc = read('docs/demo/line-endings.md');
    const section = doc.slice(doc.indexOf('## 3.'), doc.indexOf('## 4.'));
    for (const answer of Object.values(DEMO_ANSWERS)) {
      expect(doc.split(answer.old)).toHaveLength(2);
      expect(section).toContain(answer.old);
      expect(answer.reply.length).toBeLessThanOrEqual(200);
      for (const status of answer.status) expect(status.length).toBeLessThanOrEqual(40);
    }
  });

  it('is the question the demo script asks', () => {
    const script = read('docs/demo/README.md');
    const asked = /"@Claude ([^"]+)"/.exec(script)?.[1] ?? '';
    expect(isDemoQuestion(asked)).toBe(true);
  });
});
