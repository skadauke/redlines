// What the website's page may know of the embed: the one function `mountDemo` and its types. The
// site imports this file type-only, by relative path, so it imports nothing itself.

/** The two demos; the bundle holds their documents. */
export type DemoName = 'plan' | 'design';
/**
 * The views a View menu lists, as `MenuView` has them (a type test in the embed holds them equal).
 * Simple is no view of its own: it is Redlines' simple look, switched by a click on a change bar.
 */
export type DemoView = 'clean' | 'redlines' | 'raw';

export interface DemoOptions {
  demo: DemoName;
  /** Called for every change of what the page's controls show, and once at mount. */
  onState(state: DemoState): void;
  /** A message for people, from the editor's `onNotice`: "Plain is read-only while ...". */
  onNotice(message: string): void;
}

export interface DemoState {
  view: DemoView;
  /** What the editor offers, in order, with the words the app's View menu uses. */
  views: readonly { view: DemoView; label: string }[];
  tracking: boolean;
  /** Pending changes: Review is disabled at 0. */
  changes: number;
  /** False in Plain, where the review plugin takes no comment. */
  canComment: boolean;
  claudeRunning: boolean;
}

export interface DemoHandle {
  setView(view: DemoView): void;
  setTracking(on: boolean): void;
  /** Opens the box, as Comment does in the app; false when it did nothing. */
  startComment(): boolean;
  /** 'design' only: selects the sentence, opens the box with the question. */
  askClaude(): boolean;
  /** 'design' only: selects the sentence and opens Ask's box, which the scripted Claude answers. */
  askAboutNote(): boolean;
  openReviewBar(): void;
  /** The original document, the demo's view and tracking, no history. */
  reset(): void;
  /** The file, for tests. */
  getDoc(): string;
  destroy(): void;
}

/**
 * Mounts a demo. It resolves once the demo is whole: a demo with an agent fetches the agent
 * panel's file first (the 'plan' demo has none), and rejects when that fails.
 */
export type MountDemo = (parent: HTMLElement, options: DemoOptions) => Promise<DemoHandle>;
