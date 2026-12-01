// The Agents pane's icons (#1382), as line icons on the interface's 16 × 16 grid with round 1.3
// strokes in the current text color: one for each kind of agent, and the arrow that says a row opens.

const ICONS = {
  /** Claude Code: a star of eight rays. */
  claude: '<path d="M8 2v12M2 8h12M3.8 3.8l8.4 8.4M12.2 3.8l-8.4 8.4"/>',
  /** Codex: a terminal's prompt. */
  codex: '<path d="M4 5.2L7.6 8 4 10.8"/><path d="M9 11.2h3.4"/>',
  /** OpenClaw: a computer, which is where its Gateway is. */
  openclaw:
    '<rect x="2" y="2.8" width="12" height="8" rx="1.6"/><path d="M5.8 13.2h4.4M8 10.8v2.4"/>',
  /** An agent that is none of these: a spark. */
  other: '<path d="M8 2.2l1.5 4.3 4.3 1.5-4.3 1.5L8 13.8l-1.5-4.3L2.2 8l4.3-1.5z"/>',
  /** A row that opens a sheet. */
  chevron: '<path d="M6 3.5L10.5 8 6 12.5"/>',
} as const;

export type AgentIconName = keyof typeof ICONS;

/** An icon as an inline SVG, `size` pixels square, hidden from assistive technology. */
export function agentIcon(name: AgentIconName, size = 16): SVGSVGElement {
  const template = document.createElement('template');
  template.innerHTML =
    `<svg width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" ` +
    `stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" ` +
    `focusable="false">${ICONS[name]}</svg>`;
  const svg = template.content.firstElementChild;
  if (!(svg instanceof SVGSVGElement)) throw new Error(`Couldn't draw the ${name} icon`);
  return svg;
}

/** The icon of a built-in agent by its id, and the spark for any other. */
export function iconOfAgent(id: string): AgentIconName {
  return id === 'claude' ? 'claude' : id === 'codex' ? 'codex' : 'other';
}
