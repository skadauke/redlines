import { sound } from '../lib/site';
import { Dot, RowLabel } from './sheet';

const { steps, otherwise, example } = sound.held;

/** A line of text in the small picture, drawn as a gray bar. */
function Bar({ className = '' }: { className?: string }) {
  return <span aria-hidden="true" className={`block h-2 rounded-full bg-rule ${className}`} />;
}

/**
 * The picture under the steps, of the second one: a paragraph's old text, struck through in Ada's red with Bo's
 * pending change inside it in Bo's color, over its new text, underlined in red. Lines are bars,
 * as in the brand mark, so the picture says what happens and not what was typed.
 */
function Replacement() {
  return (
    <div className="mx-auto mt-4 max-w-[30rem] rounded-[10px] border border-rule bg-paper p-3.5">
      <RowLabel>{example.label}</RowLabel>
      <p className="text-12 text-ink-3">{example.old}</p>
      <div aria-hidden="true" className="relative mt-1.5 flex items-center gap-1.5">
        <Bar className="w-[38%]" />
        <span className="block h-2 w-[22%] rounded-full bg-bo" />
        <Bar className="w-[26%]" />
        <span className="absolute inset-x-0 top-1/2 h-0.5 -translate-y-1/2 bg-red" />
      </div>
      <p className="mt-3 text-12 text-ink-3">{example.new}</p>
      <div aria-hidden="true" className="mt-1.5 flex items-center gap-1.5 pb-1.5">
        <span className="block h-2 w-[70%] rounded-full bg-rule shadow-[0_5px_0_-3px_var(--red)]" />
      </div>
      <p className="mt-3 flex items-center gap-2 text-12 text-ink-2">
        <Dot who="bo" />
        {example.theirs}
      </p>
    </div>
  );
}

/** The three steps an edit can go through, left to right from 921px and top to bottom below. */
export function SoundDiagram() {
  return (
    <figure className="sheet mt-8 p-5.5">
      <ol className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_minmax(0,1.15fr)]">
        {steps.map((step, i) => (
          <li key={step.title} className="flex flex-col gap-3 lg:flex-row">
            {i > 0 && (
              <p className="flex flex-none items-center justify-center gap-1.5 text-12 text-ink-3 lg:flex-col lg:justify-start lg:pt-12">
                <span>{otherwise}</span>
                <span aria-hidden="true" className="text-16 text-red lg:hidden">
                  ↓
                </span>
                <span aria-hidden="true" className="text-16 text-red max-lg:hidden">
                  →
                </span>
              </p>
            )}
            <div className="flex min-w-0 flex-1 flex-col rounded-[10px] border border-rule bg-sheet p-4.5">
              <p className="flex items-center gap-2.5">
                <span className="grid size-6 flex-none place-items-center rounded-full bg-red-soft text-13 font-semibold text-red">
                  {i + 1}
                </span>
                <span className="text-16 leading-[1.3] font-semibold">{step.title}</span>
              </p>
              <p className="mt-2.5 text-14 text-ink-2">{step.body}</p>
              <p className="mt-auto pt-3 text-13 font-semibold text-ink">{step.outcome}</p>
            </div>
          </li>
        ))}
      </ol>
      <Replacement />
    </figure>
  );
}
