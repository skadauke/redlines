import { describe, expect, it } from 'vitest';
import type { LiveLine } from '@redlines/agents';
import { createRunLog } from './run-log.ts';

const running = (status: string): LiveLine => ({
  kind: 'running',
  agent: 'claude',
  agentName: 'Claude',
  status,
});

describe('the dev log of agent runs (#2100)', () => {
  it('writes running once, however often the agent says what it is doing', () => {
    const lines: string[] = [];
    const log = createRunLog((text) => lines.push(text));
    for (let i = 0; i < 33; i++) log.seen('c2dk', running(`Reading part ${i} of plan.md`));
    expect(lines).toEqual(['run c2dk Claude running']);
  });

  it('writes one line for a failed run: the agent, the kind of failure and the run, no words', () => {
    const lines: string[] = [];
    const log = createRunLog((text) => lines.push(text));
    log.seen('ask-k3x9-1', running('Reading the secret plan'));
    const failed: LiveLine = {
      kind: 'failed',
      agent: 'claude',
      agentName: 'Claude',
      message: "Claude isn't signed in. The secret plan",
      cause: 'signed-out',
      logPath: '/logs/run.jsonl',
    };
    log.seen('ask-k3x9-1', failed);
    log.seen('ask-k3x9-1', { ...failed });
    expect(lines).toEqual([
      'run ask-k3x9-1 Claude running',
      'run ask-k3x9-1 Claude failed (signed-out)',
    ]);
    expect(lines.join('\n')).not.toMatch(/secret|plan|signed in\./);
  });

  it('says other for a failure with no cause, and final for a change that couldn’t be made', () => {
    const lines: string[] = [];
    const log = createRunLog((text) => lines.push(text));
    log.seen('a', { kind: 'failed', agent: 'codex', agentName: 'Codex', message: 'Stopped: x' });
    log.seen('b', {
      kind: 'failed',
      agent: 'codex',
      agentName: 'Codex',
      message: 'The change couldn’t be made.',
      final: true,
    });
    expect(lines).toEqual(['run a Codex failed (other)', 'run b Codex failed (final)']);
  });

  it('writes other for a cause outside the fixed set, which could be words (review of #2103)', () => {
    const lines: string[] = [];
    const log = createRunLog((text) => lines.push(text));
    const words = 'the secret plan' as unknown as 'network';
    log.seen('a', { kind: 'failed', agent: 'x', agentName: 'X', message: '', cause: words });
    expect(lines).toEqual(['run a X failed (other)']);
  });

  it('writes a run the person stopped as stopped, not as a failure', () => {
    const lines: string[] = [];
    const log = createRunLog((text) => lines.push(text));
    log.seen('a', {
      kind: 'failed',
      agent: 'claude',
      agentName: 'Claude',
      message: 'Stopped.',
      cause: 'stopped',
    });
    expect(lines).toEqual(['run a Claude stopped']);
  });

  it('writes each change of state, and a run that is over once', () => {
    const lines: string[] = [];
    const log = createRunLog((text) => lines.push(text));
    log.seen('c2dk', running('Starting…'));
    log.seen('c2dk', {
      kind: 'failed',
      agent: 'claude',
      agentName: 'Claude',
      message: 'x',
      cause: 'network',
    });
    log.seen('c2dk', running('Starting…'));
    log.seen('c2dk', null);
    log.seen('c2dk', null);
    log.seen('other', null);
    expect(lines).toEqual([
      'run c2dk Claude running',
      'run c2dk Claude failed (network)',
      'run c2dk Claude running',
      'run c2dk line cleared',
    ]);
    expect([...log.lines().keys()]).toEqual([]);
  });

  it('keeps each run’s last line for a dev log mark', () => {
    const log = createRunLog(() => {});
    log.seen('a', running('one'));
    log.seen('b', running('two'));
    expect([...log.lines().values()]).toEqual(['run a Claude running', 'run b Claude running']);
  });
});
