import { describe, expect, it, vi } from 'vitest';
import { bugMenuRows, noteCommands } from './dev-log-menu.ts';

describe('the dev log’s ways in (#1387)', () => {
  it('puts Write to Log… in the bug button’s menu, with Report a Problem… and Reveal Dev Log', () => {
    const actions = { report: vi.fn(), writeToLog: vi.fn(), revealDevLog: vi.fn() };
    const rows = bugMenuRows(actions);
    expect(rows.map((row) => row?.text ?? '—')).toEqual([
      'Report a Problem…',
      '—',
      'Write to Log…',
      'Reveal Dev Log',
    ]);
    rows[2]?.action();
    expect(actions.writeToLog).toHaveBeenCalledOnce();
  });

  it('notes each command run, by its name, before it runs', () => {
    const order: string[] = [];
    const commands = { save: () => order.push('saved'), name: 'not a command' };
    noteCommands(commands, (name) => order.push(`note ${name}`));
    commands.save();
    expect(order).toEqual(['note save', 'saved']);
    expect(commands.name).toBe('not a command');
  });
});
