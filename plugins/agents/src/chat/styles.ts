// The chat panel's look (#1194): the sidebar's own grays and the theme's tokens, in the theme's
// interface sizes (never a size of its own). The person's message is a subtle bubble; the agent's is
// plain text on the sidebar's ground; the composer is a rounded box.

const STYLE_ID = 'rl-chat-style';

const CHAT_STYLE = `
.rl-chat { display: flex; flex: 1; flex-direction: column; position: relative; min-height: 0; width: var(--rl-sidebar-width, 240px); box-sizing: border-box; color: var(--rl-ink); font-family: var(--rl-font-ui); font-size: var(--rl-size-ui); line-height: 1.45; -webkit-user-select: text; user-select: text; }
.rl-chat[hidden] { display: none; }
/* The conversation's header and the list of conversations (#1592). */
.rl-chat-head { display: flex; flex: none; align-items: flex-start; gap: 4px; padding: 4px 10px 8px 8px; }
.rl-chat-head[hidden], .rl-chat-list[hidden], .rl-chat-log[hidden], .rl-chat-live[hidden], .rl-chat-composer[hidden] { display: none; }
.rl-chat-back, .rl-chat-head-more, .rl-chat-row-more { display: inline-flex; flex: none; align-items: center; justify-content: center; width: 26px; height: 26px; padding: 0; border: 0; border-radius: 6px; background: transparent; color: var(--rl-ink-2); cursor: default; }
.rl-chat-back[hidden], .rl-chat-head-more[hidden], .rl-chat-head-meta[hidden] { display: none; }
.rl-chat-back:hover, .rl-chat-head-more:hover, .rl-chat-row-more:hover { background: var(--rl-pressed); color: var(--rl-ink); }
.rl-chat-back:focus-visible, .rl-chat-head-more:focus-visible, .rl-chat-row-more:focus-visible, .rl-chat-row-main:focus-visible, .rl-chat-new:focus-visible, .rl-chat-menu-item:focus-visible, .rl-chat-confirm button:focus-visible { outline: none; box-shadow: 0 0 0 2px var(--rl-ink-3); }
.rl-chat-head-text { flex: 1; min-width: 0; padding-top: 1px; }
.rl-chat-head-title { overflow: hidden; color: var(--rl-ink); font-weight: 700; text-overflow: ellipsis; white-space: nowrap; }
.rl-chat-head-meta { overflow: hidden; color: var(--rl-ink-2); font-size: var(--rl-size-ui-small); text-overflow: ellipsis; white-space: nowrap; }
.rl-chat-list { display: flex; flex: 1; flex-direction: column; min-height: 0; padding: 0 0 8px; }
.rl-chat-tools { display: flex; flex: none; gap: 6px; padding: 4px 10px 8px; }
.rl-chat-new { display: inline-flex; flex: none; align-items: center; gap: 5px; height: 28px; padding: 0 10px; border: 1px solid var(--rl-rule); border-radius: var(--rl-radius-card); background: var(--rl-page); color: var(--rl-ink); font: inherit; cursor: default; white-space: nowrap; }
.rl-chat-new:hover { background: var(--rl-pressed); }
.rl-chat-search { display: flex; flex: 1; align-items: center; gap: 6px; min-width: 0; height: 28px; padding: 0 8px; border: 1px solid var(--rl-rule); border-radius: var(--rl-radius-card); background: transparent; color: var(--rl-ink-2); }
.rl-chat-search:focus-within { border-color: var(--rl-ink-3); }
.rl-chat-search input { flex: 1; min-width: 0; padding: 0; border: 0; outline: none; background: transparent; color: var(--rl-ink); font: inherit; }
.rl-chat-search input::placeholder { color: var(--rl-ink-2); }
.rl-chat-rows { flex: 1; min-height: 0; padding: 0 6px; overflow-y: auto; }
.rl-chat-row { position: relative; display: flex; align-items: center; gap: 2px; border-radius: var(--rl-radius-card); }
.rl-chat-row:hover, .rl-chat-row:focus-within { background: var(--rl-pressed); }
.rl-chat-row-main { display: flex; flex: 1; flex-direction: column; min-width: 0; padding: 7px 8px 8px; border: 0; background: transparent; color: var(--rl-ink); font: inherit; text-align: left; cursor: default; }
.rl-chat-row-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rl-chat-row-meta { overflow: hidden; color: var(--rl-ink-2); font-size: var(--rl-size-ui-small); text-overflow: ellipsis; white-space: nowrap; }
.rl-chat-row-more { margin-right: 4px; opacity: 0; }
.rl-chat-row:hover .rl-chat-row-more, .rl-chat-row:focus-within .rl-chat-row-more, .rl-chat-row-more:focus-visible { opacity: 1; }
.rl-chat-rename { flex: 1; min-width: 0; margin: 4px 8px; padding: 3px 6px; border: 1px solid var(--rl-ink-3); border-radius: 6px; outline: none; background: var(--rl-page); color: var(--rl-ink); font: inherit; }
.rl-chat-head-text .rl-chat-rename { display: block; width: calc(100% - 4px); margin: 0 0 2px; }
.rl-chat-none { padding: 14px 18px; color: var(--rl-ink-2); font-size: var(--rl-size-ui-small); }
.rl-chat-none[hidden] { display: none; }
.rl-chat-moved { margin-top: 10px; padding-top: 8px; border-top: 1px solid var(--rl-rule); }
.rl-chat-moved[hidden] { display: none; }
.rl-chat-moved-head { padding: 2px 18px 0; color: var(--rl-ink); font-weight: 700; }
.rl-chat-moved-note { padding: 2px 18px 6px; color: var(--rl-ink-2); font-size: var(--rl-size-ui-small); }
.rl-chat-moved-row .rl-chat-row-main { cursor: default; }
.rl-chat-attach { flex: none; padding: 3px 10px; border: 1px solid var(--rl-ink-3); border-radius: 6px; background: var(--rl-page); color: var(--rl-ink); font: inherit; font-size: var(--rl-size-ui-small); cursor: default; }
.rl-chat-attach:hover { background: var(--rl-pressed); }
.rl-chat-attach:focus-visible { outline: none; box-shadow: 0 0 0 2px var(--rl-ink-3); }
.rl-chat-privacy { flex: none; margin: auto 0 0; padding: 10px 18px 2px; color: var(--rl-ink-2); font-size: var(--rl-size-ui-small); }
.rl-chat-menu { position: absolute; z-index: 5; min-width: 150px; padding: 4px; border: 1px solid var(--rl-rule); border-radius: var(--rl-radius-card); background: var(--rl-page); box-shadow: var(--rl-shadow); }
.rl-chat-menu-item { display: flex; align-items: center; gap: 8px; width: 100%; padding: 6px 10px; border: 0; border-radius: 6px; background: transparent; color: var(--rl-ink); font: inherit; text-align: left; cursor: default; }
.rl-chat-menu-item:hover { background: var(--rl-pressed); }
.rl-chat-menu-rule { height: 1px; margin: 3px 6px; background: var(--rl-rule); }
.rl-chat-confirm { box-sizing: border-box; width: 214px; padding: 6px 8px 4px; }
.rl-chat-confirm-text { margin: 0 0 3px; font-weight: 700; overflow-wrap: anywhere; }
.rl-chat-confirm-title { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 2; margin: 0 0 8px; overflow: hidden; color: var(--rl-ink-2); font-size: var(--rl-size-ui-small); overflow-wrap: anywhere; }
.rl-chat-confirm-row { display: flex; gap: 6px; }
.rl-chat-confirm button { padding: 4px 12px; border: 1px solid var(--rl-ink-3); border-radius: 6px; background: var(--rl-page); color: var(--rl-ink); font: inherit; cursor: default; }
.rl-chat-confirm-yes { font-weight: 700; }
.rl-chat-confirm button:hover { background: var(--rl-pressed); }
.rl-chat-keep { left: 10px; }
.rl-chat-keep .rl-chat-confirm { width: auto; padding: 8px 8px 6px; }
.rl-chat-keep-line { margin: 0 0 6px; color: var(--rl-ink-2); font-size: var(--rl-size-ui-small); overflow-wrap: anywhere; }
.rl-chat-keep-where { padding-left: 8px; border-left: 2px solid var(--rl-rule); }
.rl-chat-keep-warn { color: var(--rl-ink); }
.rl-chat-keep-actions { display: flex; flex-direction: column; gap: 6px; margin-top: 8px; }
.rl-chat-keep-actions button { display: flex; flex-direction: column; align-items: flex-start; text-align: left; }
.rl-chat-keep-choice { font-weight: 700; }
.rl-chat-keep-note { color: var(--rl-ink-2); font-size: var(--rl-size-ui-small); font-weight: 400; }
.rl-chat-log { flex: 1; min-height: 0; padding: 4px 14px 12px; overflow-y: auto; overflow-x: hidden; box-sizing: border-box; outline: none; }
.rl-chat-msg { margin: 0 0 14px; min-width: 0; overflow-wrap: anywhere; }
.rl-chat-mine { display: flex; justify-content: flex-end; }
.rl-chat-mine-about { flex-direction: column; align-items: flex-end; }
.rl-chat-about { display: flex; flex-direction: column; gap: 1px; max-width: 88%; margin: 0 0 4px; padding-left: 8px; border-left: 2px solid var(--rl-rule); color: var(--rl-ink-2); font-size: var(--rl-size-ui-small); }
.rl-chat-about-label { font-weight: 700; }
.rl-chat-about-quote { overflow-wrap: anywhere; }
.rl-chat-bubble { max-width: 88%; padding: 6px 11px; border-radius: var(--rl-radius-card); background: var(--rl-pressed); white-space: pre-wrap; }
.rl-chat-from { margin: 0 0 2px; color: var(--rl-ink-2); font-size: var(--rl-size-ui-small); }
.rl-chat-theirs { position: relative; }
.rl-chat-md > :first-child { margin-top: 0; }
.rl-chat-md > :last-child { margin-bottom: 0; }
.rl-chat-md p { margin: 0 0 8px; }
.rl-chat-md ul, .rl-chat-md ol { margin: 0 0 8px; padding-left: 20px; }
.rl-chat-md li { margin: 0 0 3px; }
.rl-chat-md code { padding: 0 3px; border-radius: 4px; background: var(--rl-pressed); font-family: var(--rl-font-mono); font-size: var(--rl-size-ui-small); }
.rl-chat-md pre { margin: 0 0 8px; padding: 8px 10px; overflow-x: auto; border-radius: 8px; background: var(--rl-pressed); }
.rl-chat-md pre code { padding: 0; background: transparent; }
.rl-chat-md blockquote { margin: 0 0 8px; padding-left: 10px; border-left: 2px solid var(--rl-rule); color: var(--rl-ink-2); }
.rl-chat-md hr { margin: 10px 0; border: 0; border-top: 1px solid var(--rl-rule); }
.rl-chat-md a { color: inherit; text-decoration: underline; text-decoration-color: var(--rl-ink-3); text-underline-offset: 2px; }
.rl-chat-h { margin: 10px 0 4px; font-weight: 700; }
.rl-chat-md .rl-chat-h:first-child { margin-top: 0; }
.rl-chat-ended { color: var(--rl-ink-2); font-size: var(--rl-size-ui-small); }
.rl-chat-sources { margin: 4px 0 0; color: var(--rl-ink-2); font-size: var(--rl-size-ui-small); }
.rl-chat-source { overflow-wrap: anywhere; }
/* A cited passage, in the prose and in the Sources (#1381): a link in the text's own look, as the
   Ask bubble's citations are. */
.rl-chat-cite, .rl-chat-source-link { padding: 0; border: 0; background: transparent; color: inherit; font: inherit; text-align: left; cursor: default; text-decoration: underline; text-decoration-color: var(--rl-ink-3); text-underline-offset: 2px; }
.rl-chat-cite:hover, .rl-chat-source-link:hover { color: var(--rl-ink); text-decoration-color: var(--rl-ink-2); }
.rl-chat-cite:focus-visible, .rl-chat-source-link:focus-visible { outline: 2px solid var(--rl-ink-2); outline-offset: 1px; }
.rl-chat-cite-lost { color: var(--rl-ink-2); }
.rl-chat-source-note { font-style: italic; }
/* The changes an Ask's agent suggested, each a card with what it did and what became of it (#1593). */
.rl-chat-changes { display: flex; flex-direction: column; gap: 6px; margin: 8px 0 0; }
.rl-chat-change { display: flex; flex-direction: column; gap: 3px; width: 100%; padding: 7px 10px 8px; border: 1px solid var(--rl-rule); border-radius: var(--rl-radius-card); background: transparent; color: var(--rl-ink); font: inherit; text-align: left; cursor: default; box-sizing: border-box; }
.rl-chat-change[data-state="pending"]:hover { background: var(--rl-pressed); }
.rl-chat-change:focus-visible { outline: none; box-shadow: 0 0 0 2px var(--rl-ink-3); }
.rl-chat-change-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.rl-chat-change-kind { font-weight: 700; }
.rl-chat-change-state { display: inline-flex; align-items: center; gap: 4px; color: var(--rl-ink-2); font-size: var(--rl-size-ui-small); white-space: nowrap; }
.rl-chat-change-words { display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 5; overflow: hidden; overflow-wrap: anywhere; }
.rl-chat-change-old { color: var(--rl-change-color, var(--rl-ink-2)); text-decoration: line-through; }
.rl-chat-change-new { color: var(--rl-change-color, var(--rl-ink)); text-decoration: underline; text-underline-offset: 2px; }
.rl-chat-change-arrow { margin: 0 5px; color: var(--rl-ink-2); }
.rl-chat-change[data-state="rejected"] .rl-chat-change-old { color: var(--rl-ink); text-decoration: none; }
.rl-chat-change[data-state="rejected"] .rl-chat-change-new { color: var(--rl-ink-2); text-decoration: line-through; }
.rl-chat-change[data-state="gone"] .rl-chat-change-old, .rl-chat-change[data-state="gone"] .rl-chat-change-new { color: var(--rl-ink-2); text-decoration: none; }
.rl-chat-hover { display: flex; gap: 2px; height: 22px; margin-top: 2px; opacity: 0; transition: opacity 120ms ease; }
.rl-chat-theirs:hover .rl-chat-hover, .rl-chat-theirs:focus-within .rl-chat-hover { opacity: 1; }
.rl-chat-act { display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 22px; padding: 0; border: 0; border-radius: 6px; background: transparent; color: var(--rl-ink-2); cursor: default; }
.rl-chat-act:hover { background: var(--rl-pressed); color: var(--rl-ink); }
.rl-chat-act:focus-visible, .rl-chat-send:focus-visible, .rl-chat-suggestion:focus-visible, .rl-chat-jump:focus-visible { outline: none; box-shadow: 0 0 0 2px var(--rl-ink-3); }
.rl-chat-empty { padding: 28px 6px 0; color: var(--rl-ink-2); }
.rl-chat-empty-title { margin: 0 0 6px; color: var(--rl-ink); font-weight: 700; }
.rl-chat-empty-line { margin: 0 0 14px; font-size: var(--rl-size-ui-small); }
.rl-chat-suggestions { display: flex; flex-direction: column; gap: 6px; }
.rl-chat-suggestion { padding: 6px 10px; border: 1px solid var(--rl-rule); border-radius: var(--rl-radius-card); background: transparent; color: var(--rl-ink); font: inherit; text-align: left; cursor: default; }
.rl-chat-suggestion:hover { background: var(--rl-pressed); }
.rl-chat-live { flex: none; padding: 0 14px; }
.rl-chat-live:not(:empty) { padding-bottom: 8px; }
.rl-chat-jump { position: absolute; right: 16px; bottom: 96px; padding: 3px 10px; border: 1px solid var(--rl-rule); border-radius: 999px; background: var(--rl-page); color: var(--rl-ink); font: inherit; font-size: var(--rl-size-ui-small); box-shadow: var(--rl-shadow); cursor: default; }
.rl-chat-jump[hidden] { display: none; }
.rl-chat-composer { position: relative; flex: none; margin: 0 10px 10px; padding: 8px 8px 6px 12px; border: 1px solid var(--rl-rule); border-radius: 16px; background: var(--rl-page); box-sizing: border-box; }
.rl-chat-composer:focus-within { border-color: var(--rl-ink-3); }
.rl-chat-field { display: block; width: 100%; min-height: 24px; max-height: 160px; margin: 0; padding: 2px 0; border: 0; outline: none; resize: none; background: transparent; color: var(--rl-ink); font: inherit; line-height: 1.45; box-sizing: border-box; }
.rl-chat-field::placeholder { color: var(--rl-ink-2); }
.rl-chat-field[data-suggestion]::placeholder { color: var(--rl-ink-3); }
.rl-chat-bar { display: flex; align-items: center; justify-content: space-between; gap: 6px; margin-top: 4px; }
.rl-chat-bar .rl-chat-who { font-size: var(--rl-size-ui-small); }
.rl-chat-send { display: inline-flex; flex: none; align-items: center; justify-content: center; width: 26px; height: 26px; padding: 0; border: 0; border-radius: 50%; background: var(--rl-ink); color: var(--rl-page); cursor: default; }
.rl-chat-send:disabled { background: var(--rl-off); color: var(--rl-page); }
@media print { .rl-chat { display: none !important; } }
`;

/** Puts the style in the page, once. */
export function addChatStyle(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = CHAT_STYLE;
  document.head.append(style);
}
