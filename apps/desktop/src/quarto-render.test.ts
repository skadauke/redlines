import { describe, expect, it, vi } from 'vitest';
import type { QuartoRendered } from './host.ts';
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

const RENDERED: QuartoRendered = { path: '/p/plan.html', log: '', cancelled: false, more: false };

function run(
  options: {
    format?: 'html' | 'pdf' | null;
    rendered?: QuartoRendered;
    rejects?: boolean;
    /** The name that is taken beside the document, if one is. */
    taken?: string | null;
    /** What the person says to the sheet that asks about it. */
    answer?: 'replace' | 'keep' | null;
    /** The render goes on until the card's Cancel stops it. */
    runsUntilStopped?: boolean;
    cancelRejects?: boolean;
  } = {},
) {
  const events: string[] = [];
  let stop: (() => void) | undefined;
  const host = {
    askQuartoFormat: vi.fn(() => {
      events.push('asked');
      return Promise.resolve(options.format === undefined ? 'html' : options.format);
    }),
    quartoResultTaken: vi.fn<(path: string, format: 'html' | 'pdf') => Promise<string | null>>(
      () => {
        events.push('checked');
        return Promise.resolve(options.taken ?? null);
      },
    ),
    askQuartoTaken: vi.fn<(name: string) => Promise<'replace' | 'keep' | null>>(() => {
      events.push('asked what to do');
      return Promise.resolve(options.answer === undefined ? 'keep' : options.answer);
    }),
    renderWithQuarto: vi.fn<
      (
        path: string,
        text: string,
        format: 'html' | 'pdf',
        replace: boolean,
      ) => Promise<QuartoRendered>
    >(() => {
      events.push('rendering');
      if (options.rejects) return Promise.reject(new Error('not this window’s file'));
      if (options.runsUntilStopped) {
        return new Promise<QuartoRendered>((resolve) => {
          stop = () => resolve({ path: null, log: '', cancelled: true, more: false });
        });
      }
      return Promise.resolve(options.rendered ?? RENDERED);
    }),
    cancelQuartoRender: vi.fn(() => {
      events.push('cancelled');
      stop?.();
      return options.cancelRejects ? Promise.reject(new Error('no')) : Promise.resolve(true);
    }),
    tellQuartoFailed: vi.fn<(name: string, log: string, more: boolean) => Promise<void>>(() => {
      events.push('told');
      return Promise.resolve();
    }),
  };
  const say = vi.fn();
  const close = vi.fn(() => void events.push('closed'));
  let pressCancel: (() => void) | undefined;
  const working = vi.fn((cancel: () => void) => {
    events.push('working');
    pressCancel = cancel;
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
  return { done, host, say, working, close, events, pressCancel: () => pressCancel?.() };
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
      rendered: { ...RENDERED, path: '/p/plan.pdf' },
    });
    await done;
    expect(host.renderWithQuarto).toHaveBeenCalledOnce();
    const [path, text, format, replace] = host.renderWithQuarto.mock.calls[0] as unknown as [
      string,
      string,
      string,
      boolean,
    ];
    expect(path).toBe('/p/plan.qmd');
    expect(format).toBe('pdf');
    expect(replace).toBe(false);
    expect(text).toContain('We will ship the new importer.');
    expect(text).not.toMatch(/<!--|k3x9|version: 1/);
    expect(host.quartoResultTaken).toHaveBeenCalledWith('/p/plan.qmd', 'pdf');
    // The card shows while Quarto works, and goes when it is done.
    expect(events).toEqual(['asked', 'checked', 'working', 'rendering', 'closed']);
    expect(say).toHaveBeenCalledWith('Rendered “plan.qmd” as a PDF.');
  });

  it('does nothing at Cancel', async () => {
    const { done, host, working, say } = run({ format: null });
    await done;
    expect(host.quartoResultTaken).not.toHaveBeenCalled();
    expect(host.renderWithQuarto).not.toHaveBeenCalled();
    expect(working).not.toHaveBeenCalled();
    expect(say).not.toHaveBeenCalled();
  });

  it('does not ask what to do where no file has the name the result will have', async () => {
    const { done, host } = run({ taken: null });
    await done;
    expect(host.askQuartoTaken).not.toHaveBeenCalled();
    expect(host.renderWithQuarto.mock.calls[0]?.[3]).toBe(false);
  });

  it('asks Replace or Keep Both where a file has the name, and replaces only when told to', async () => {
    const keep = run({ taken: 'plan.html', answer: 'keep' });
    await keep.done;
    expect(keep.host.askQuartoTaken).toHaveBeenCalledWith('plan.html');
    expect(keep.host.renderWithQuarto.mock.calls[0]?.[3]).toBe(false);
    // The question comes before the card: nothing is rendering while it is asked.
    expect(keep.events).toEqual([
      'asked',
      'checked',
      'asked what to do',
      'working',
      'rendering',
      'closed',
    ]);

    const replace = run({ taken: 'plan.html', answer: 'replace' });
    await replace.done;
    expect(replace.host.renderWithQuarto.mock.calls[0]?.[3]).toBe(true);
  });

  it('renders nothing at Cancel in the sheet about a name that is taken', async () => {
    const { done, host, working, say } = run({ taken: 'plan.html', answer: null });
    await done;
    expect(host.renderWithQuarto).not.toHaveBeenCalled();
    expect(working).not.toHaveBeenCalled();
    expect(say).not.toHaveBeenCalled();
  });

  it('stops the render at the card’s Cancel, and says it was stopped, not that it failed', async () => {
    const { done, host, say, events, pressCancel, close } = run({ runsUntilStopped: true });
    await vi.waitFor(() => expect(events).toContain('rendering'));
    pressCancel();
    await done;
    expect(host.cancelQuartoRender).toHaveBeenCalledOnce();
    expect(host.tellQuartoFailed).not.toHaveBeenCalled();
    expect(say).toHaveBeenCalledTimes(1);
    expect(say).toHaveBeenCalledWith('Stopped rendering “plan.qmd”.');
    expect(close).toHaveBeenCalledOnce();
    expect(events).toEqual(['asked', 'checked', 'working', 'rendering', 'cancelled', 'closed']);
  });

  it('lets a reply of the app to the card’s Cancel fail without a word', async () => {
    const { done, host, events, pressCancel } = run({
      runsUntilStopped: true,
      cancelRejects: true,
    });
    await vi.waitFor(() => expect(events).toContain('rendering'));
    // A rejection that nobody handles fails the test run: the card's Cancel handles its own.
    pressCancel();
    await done;
    expect(host.cancelQuartoRender).toHaveBeenCalledOnce();
  });

  it('shows what Quarto said in a sheet where it failed, and says nothing was rendered', async () => {
    const { done, host, say, events } = run({
      rendered: { path: null, log: 'ERROR: no LaTeX found', cancelled: false, more: false },
    });
    await done;
    expect(host.tellQuartoFailed).toHaveBeenCalledWith('plan.qmd', 'ERROR: no LaTeX found', false);
    expect(say).not.toHaveBeenCalled();
    expect(events).toEqual(['asked', 'checked', 'working', 'rendering', 'told', 'closed']);
  });

  it('tells the sheet that there is more of what Quarto said than its end', async () => {
    const { done, host } = run({
      rendered: { path: null, log: '…its end', cancelled: false, more: true },
    });
    await done;
    expect(host.tellQuartoFailed).toHaveBeenCalledWith('plan.qmd', '…its end', true);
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

  it('asks nothing in a window that can render but has no way to stop it', async () => {
    const askQuartoFormat = vi.fn(() => Promise.resolve('html' as const));
    await renderWithQuarto({
      host: {
        askQuartoFormat,
        quartoResultTaken: () => Promise.resolve(null),
        askQuartoTaken: () => Promise.resolve('keep' as const),
        renderWithQuarto: () => Promise.resolve(RENDERED),
        tellQuartoFailed: () => Promise.resolve(),
      },
      path: '/p/a.qmd',
      name: 'a.qmd',
      text: 'x',
      working: vi.fn(),
      say: vi.fn(),
    });
    expect(askQuartoFormat).not.toHaveBeenCalled();
  });
});
