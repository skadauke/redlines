// A probe, not a journey: a keystroke in 1 MB with 200 lone-opener replacements (#2187), median of 40.
import { appendFileSync } from 'node:fs';
import { test } from '../src/journey.ts';

const OUT = process.env['PROBE_OUT']!;
function make(shape: 'whole' | 'agent' | 'list'): string {
  const parts: string[] = [];
  const ids: string[] = [];
  const filler = 'Filler words that only take room on the page and say nothing at all. '.repeat(70);
  for (let i = 0; i < 200; i++) {
    const uid = `${'bcdfghjkmn'[i % 10]}${'bcdfghjkmn'[Math.floor(i / 10) % 10]}${'pqrstvwxz2'[Math.floor(i / 100)]}x`;
    ids.push(uid);
    parts.push(
      filler,
      shape === 'whole'
        ? `<!--sub ${uid} Old one ${i}.\\n\\nOld two ${i}.\\n-->\n\nNew ${i}.<!--/${uid}-->`
        : shape === 'agent'
          ? `<!--sub ${uid} Old one ${i}.\\n\\nOld-->\n\nNew<!--/${uid}--> two ${i}.`
          : `<!--sub ${uid} - a ${i}\\n- b ${i}-->\n1. a ${i}\n1. b ${i}<!--/${uid}-->`,
    );
  }
  return (
    parts.join('\n\n') +
    `\n\n<!-- redlines\nversion: 1\nmarks:\n${ids.map((id) => `  ${id}: {by: ada, at: 2026-12-22T09:30Z}`).join('\n')}\n-->\n`
  );
}
for (const shape of ['whole', 'agent', 'list'] as const) {
  test(`cost: ${shape}`, async ({ start }) => {
    test.setTimeout(600_000);
    const j = await start({ doc: make(shape), tracking: false, view: 'redlines' });
    const times = await j.page.evaluate(async () => {
      const view = window.__redlines!.editor.view;
      const out: number[] = [];
      for (let k = 0; k < 40; k++) {
        const t = performance.now();
        view.dispatch({ changes: { from: 5 + k, insert: 'x' }, selection: { anchor: 6 + k } });
        out.push(performance.now() - t);
        await new Promise((r) => requestAnimationFrame(() => r(null)));
      }
      return out.sort((a, b) => a - b);
    });
    appendFileSync(OUT, `${shape}: median ${times[20]!.toFixed(2)} ms, p90 ${times[36]!.toFixed(2)} ms\n`);
  });
}
