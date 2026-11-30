import { describe, expect, it, vi } from 'vitest';
import { isQuartoFile, renderWithQuarto } from './quarto-render.ts';

const TEXT = [
  '# Plan',
  '',
  'We will ship the <!--ins k3x9-->new <!--/k3x9-->importer.',
  '',
  '<!-- redlines',
  'version: 1',
  'people:',
  '  ada: {name: Ada}',
  'marks:',
  '  k3x9: {by: ada, at: 2026-11-29T09:00Z}',
  '-->',
  '',
].join('\n');

function run(
  options: {
    format?: 'html' | 'pdf' | null;
    rendered?: { path: string | null; log: string };
    rejects?: boolean;
  } = {},
) {
  const events: string[] = [];
  const host = {
    askQuartoFormat: vi.fn(() => {
      events.push('asked');
      return Promise.resolve(options.format === undefined ? 'html' : options.format);
    }),
    renderWithQuarto: vi.fn(() => {
      events.push('rendering');
      return options.rejects
        ? Promise.reject(new Error('not this window’s file'))
        : Promise.resolve(options.rendered ?? { path: '/p/plan.html', log: '' });
    }),
    tellQuartoFailed: vi.fn(() => {
      events.push('told');
      return Promise.resolve();
    }),
  };
  const say = vi.fn();
  const close = vi.fn(() => void events.push('closed'));
  const working = vi.fn(() => {
    events.push('working');
    return { close };
  });
  const done = renderWithQuarto({
    host,
    path: '/p/plan.qmd',
    name: 'plan.qmd',
    text: TEXT,
    working,
    say,
  });
  return { done, host, say, working, close, events };
}

describe('Render with Quarto…', () => {
  it('knows a Quarto file by its name, saved', () => {
    expect(isQuartoFile('/p/a.qmd')).toBe(true);
    expect(isQuartoFile('/p/A.Rmd')).toBe(true);
    expect(isQuartoFile('/p/a.md')).toBe(false);
    expect(isQuartoFile('/p/a.qmd.bak')).toBe(false);
    expect(isQuartoFile(null)).toBe(false);
  });

  it('renders the text as it reads, every change accepted and no ledger, in the format asked', async () => {
    const { done, host, say, events } = run({
      format: 'pdf',
      rendered: { path: '/p/plan.pdf', log: '' },
    });
    await done;
    expect(host.renderWithQuarto).toHaveBeenCalledOnce();
    const [path, text, format] = host.renderWithQuarto.mock.calls[0] as unknown as [
      string,
      string,
      string,
    ];
    expect(path).toBe('/p/plan.qmd');
    expect(format).toBe('pdf');
    expect(text).toContain('We will ship the new importer.');
    expect(text).not.toMatch(/<!--|k3x9|version: 1/);
    // The card shows while Quarto works, and goes when it is done.
    expect(events).toEqual(['asked', 'working', 'rendering', 'closed']);
    expect(say).toHaveBeenCalledWith('Rendered “plan.qmd” as a PDF.');
  });

  it('does nothing at Cancel', async () => {
    const { done, host, working, say } = run({ format: null });
    await done;
    expect(host.renderWithQuarto).not.toHaveBeenCalled();
    expect(working).not.toHaveBeenCalled();
    expect(say).not.toHaveBeenCalled();
  });

  it('shows what Quarto said in a sheet where it failed, and says nothing was rendered', async () => {
    const { done, host, say, events } = run({
      rendered: { path: null, log: 'ERROR: no LaTeX found' },
    });
    await done;
    expect(host.tellQuartoFailed).toHaveBeenCalledWith('plan.qmd', 'ERROR: no LaTeX found');
    expect(say).not.toHaveBeenCalled();
    expect(events).toEqual(['asked', 'working', 'rendering', 'told', 'closed']);
  });

  it('takes the card away where the app refuses, and lets the caller say so', async () => {
    const { done, close } = run({ rejects: true });
    await expect(done).rejects.toThrow('not this window’s file');
    expect(close).toHaveBeenCalledOnce();
  });

  it('does nothing in a window that has no way to render', async () => {
    const working = vi.fn();
    await renderWithQuarto({
      host: {},
      path: '/p/a.qmd',
      name: 'a.qmd',
      text: 'x',
      working,
      say: vi.fn(),
    });
    expect(working).not.toHaveBeenCalled();
  });
});
