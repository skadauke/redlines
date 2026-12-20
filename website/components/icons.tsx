import type { SVGProps } from 'react';

type IconProps = SVGProps<SVGSVGElement>;

/**
 * The brand mark: the app's icon, a sheet of warm paper with gray lines of
 * text in felt tip and a red caret drawn by hand, in the same proportions (the caret is
 * src/app/icon.svg, the favicon). Its colors are fixed, so it reads as the
 * same sheet in light and dark mode. Decorative: the name always stands next
 * to it.
 */
export function BrandMark(props: IconProps) {
  return (
    <svg viewBox="0 0 100 100" aria-hidden="true" focusable="false" {...props}>
      <rect
        x="1"
        y="1"
        width="98"
        height="98"
        rx="22"
        fill="#fbf9f4"
        stroke="#e2ded5"
        strokeWidth="0.6"
      />
      <g fill="#cdc9c1">
        <path d="M25.10,26.09 L27.73,26.09 L30.11,25.80 L32.87,25.67 L36.01,25.35 L38.89,25.54 L41.15,25.54 L44.03,25.71 L47.54,25.51 L52.18,25.79 L55.69,26.33 L60.83,26.41 L63.59,26.29 L66.72,26.56 L71.61,26.40 L75.10,25.86 L76.59,26.18 L77.39,26.75 L78.04,27.73 L78.24,28.50 L78.26,29.08 L77.96,30.23 L77.24,31.16 L76.40,31.67 L74.84,31.96 L72.74,32.05 L70.24,31.96 L68.10,32.19 L65.72,32.25 L63.21,32.55 L60.96,32.46 L58.83,32.50 L55.82,32.16 L53.69,32.15 L51.30,31.96 L48.54,32.08 L46.41,31.89 L44.03,31.84 L41.52,31.48 L37.14,31.34 L34.13,31.68 L32.12,31.75 L29.86,32.04 L27.11,32.03 L25.25,32.19 L23.75,31.86 L22.95,31.29 L22.56,30.82 L22.29,30.31 L22.06,29.13 L22.29,27.96 L22.56,27.45 L22.95,26.98 L23.75,26.41 Z" />
        <path d="M24.75,45.12 L30.16,45.29 L33.12,45.23 L36.07,45.50 L40.10,45.36 L41.02,45.47 L42.09,45.87 L42.88,46.67 L43.30,47.70 L43.36,48.25 L43.30,48.81 L42.88,49.84 L42.38,50.41 L41.93,50.74 L41.02,51.02 L38.78,51.36 L37.67,51.41 L35.58,51.30 L33.49,51.37 L30.78,51.16 L28.44,51.26 L26.10,51.08 L24.90,51.10 L24.21,50.99 L23.26,50.68 L22.39,49.91 L21.93,49.06 L21.78,47.91 L22.08,46.78 L22.79,45.86 L23.62,45.36 Z" />
        <path d="M60.10,45.08 L63.94,44.80 L68.62,44.60 L69.55,44.62 L70.66,44.83 L71.55,45.27 L72.34,46.17 L72.72,47.30 L72.64,48.48 L72.24,49.38 L71.71,49.99 L71.05,50.43 L70.05,50.70 L69.42,50.77 L68.14,50.69 L65.74,50.94 L63.34,50.92 L60.72,51.07 L59.16,50.84 L58.30,50.41 L57.53,49.54 L57.19,48.63 L57.19,47.48 L57.53,46.57 L58.15,45.82 L58.97,45.32 Z" />
      </g>
      <g fill="#d42a1e">
        <path d="M42.3,76.3 43.2,76 43.6,75.4 45.8,71.5 49.9,62.2 51.7,57 51.8,56.4 51.5,55.5 47.9,53.6 47,53.9 46.2,54.8 44.7,56.9 43.1,59.7 40.4,65.7 38.5,71.4 38,74 38.5,74.9Z" />
        <circle cx="40.4" cy="75.6" r="2" />
        <circle cx="49.7" cy="54.6" r="2" />
        <path d="M48.3,55.3 47.9,56.1 48.1,57.3 50,62.5 51.6,66.1 53.4,69.7 56.3,74.3 57.7,75.9 58.6,76.2 62.2,74.2 62.5,73.3 62.4,72.6 60.5,67.7 56.8,60 53.6,54.7 52.8,53.8 51.9,53.5Z" />
        <circle cx="50.1" cy="54.4" r="2" />
        <circle cx="60.4" cy="75.2" r="2" />
      </g>
    </svg>
  );
}

/** A download arrow. Decorative: put the meaning in text. */
export function DownloadIcon(props: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.75}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...props}
    >
      <path d="M12 4v11m0 0-4.5-4.5M12 15l4.5-4.5M5 19.5h14" />
    </svg>
  );
}

/**
 * The comparison table's check, cross and dashed ring, drawn once and used by
 * reference from every cell (<use href="#…">), which keeps the page small.
 */
export function MarkSymbols() {
  return (
    <svg width="0" height="0" className="absolute" aria-hidden="true" focusable="false">
      <symbol id="icon-yes" viewBox="0 0 20 20">
        <path
          d="M4.5 10.5l3.5 3.5 7.5-8"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </symbol>
      <symbol id="icon-no" viewBox="0 0 20 20">
        <path
          d="M5.5 5.5l9 9M14.5 5.5l-9 9"
          fill="none"
          stroke="currentColor"
          strokeWidth="2.2"
          strokeLinecap="round"
        />
      </symbol>
      <symbol id="icon-planned" viewBox="0 0 20 20">
        <circle
          cx="10"
          cy="10"
          r="6"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeDasharray="2.6 2.4"
        />
      </symbol>
    </svg>
  );
}

const markColors = { yes: 'text-yes', no: 'text-red', planned: 'text-ink-3' } as const;

/** A check, a cross or a dashed ring, named for screen readers by its label. */
export function Mark({ mark, label }: { mark: 'yes' | 'no' | 'planned'; label: string }) {
  return (
    <svg
      role="img"
      aria-label={label}
      className={`inline-block size-4.5 align-[-4px] ${markColors[mark]}`}
    >
      <use href={`#icon-${mark}`} />
    </svg>
  );
}

/** The app's pen, for Track Changes while it is off: a pen on the 16 px grid (`pen`, apps/desktop/src/ui/icons.ts). */
export function PenIcon(props: IconProps) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...props}
    >
      <path d="M10.8 2.7l2.5 2.5-7.6 7.6-3.2.7.7-3.2z" />
    </svg>
  );
}

/** The app's tracking pen, for Track Changes while it is on: a pen over a line, drawn a little heavier. */
export function TrackingIcon(props: IconProps) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.3"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
      {...props}
    >
      <path d="M10.3 2.2l2.3 2.3-6.4 6.4-2.9.6.6-2.9z" strokeWidth="1.4" />
      <path d="M2.5 14h11" strokeWidth="1.4" />
    </svg>
  );
}
