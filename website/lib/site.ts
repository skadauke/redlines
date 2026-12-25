// The page's copy, in one place. The product name comes from site.config.mjs;
// keep it out of the strings below, so a rename stays a one-line change. The
// illustrations (the components that draw the editor) hold their own sample
// text. Text between backticks is set as code.

import { product } from '../site.config.mjs';
import compareData from './compare.json';

const { name } = product;

/** The name's possessive: "Redlines’", or "Plainsong’s" after a rename. */
const possessive = name.endsWith('s') ? `${name}’` : `${name}’s`;

/** The design spec, the format and the license, on GitHub. */
export const links = {
  designSpec: `${product.repository}/blob/main/docs/design.md`,
  format: `${product.repository}/blob/main/docs/format.md`,
  license: `${product.repository}/blob/main/LICENSE`,
  soundness: `${product.repository}/blob/main/docs/soundness.md`,
  hardening: `${product.repository}/blob/main/docs/hardening.md`,
};

const lede = `${name} is a free, open-source Markdown editor for the Mac. What you see is the document: Markdown syntax appears only where the caret is. When a colleague or an AI edits it, every change shows who made it, for you to accept or reject, and all of it stays in the plain Markdown file.`;

/**
 * The social image, for link previews (public/opengraph-image.png, drawn by `npm run make-social`).
 * Named by every page's metadata, as a path that metadataBase (SITE_URL, base path included)
 * completes: Next's file convention would put the base path in twice when SITE_URL holds it.
 */
export const socialImage = {
  url: '/opengraph-image.png',
  width: 1200,
  height: 630,
  type: 'image/png',
};

export const meta = {
  title: `${name}: the most beautiful Markdown editor. See every change.`,
  description: lede,
};

export const nav = {
  label: 'Sections',
  home: `${name}, back to top`,
  sections: [
    { href: '#ai', label: 'AI documents' },
    { href: '#changes', label: 'Changes' },
    { href: '#compare', label: 'Compare' },
    { href: '#uses', label: 'Use cases' },
    { href: '#developers', label: 'Developers' },
  ],
  download: { href: '#download', label: 'Download' },
};

export const hero = {
  title: 'The most beautiful Markdown editor.',
  titleAccent: 'See every change.',
  lede,
  designSpec: 'Read the design spec',
  download: 'Download',
  github: 'View on GitHub',
  /** Under the buttons until there is a full release. */
  unreleased:
    'The first full release is on its way. Try the editor on this page; the design and the format are on GitHub.',
  /** Under the buttons once there is one: "Version 1.0 for macOS". */
  released: (version: string, platforms: string) => `Version ${version} for ${platforms}`,
};

export const aiDocs = {
  title: 'Markdown is the document format of AI.',
  body: `Plans, specs and reports from agents arrive as \`.md\` files, and most apps show them as code. ${name} shows a formatted document you can edit.`,
  points: [
    'Open any `.md` file and read it formatted, with tables, images, task lists and syntax-colored code. HTML that GitHub draws, such as inline tags and collapsible sections, is drawn the same way.',
    'Edit it like a document: a toolbar you summon with a right-click or ⇧⌘P, for formatting, tables, lists and images, with every command in a searchable palette, find and replace, a file sidebar. Move a block with ⌥↑ and ⌥↓, or drag it by the handle beside it to a drop line.',
    'Drop images from Finder, align them, crop them to a copy in your images folder, and let an agent write their alt text. Their sizes are known before they load, so the page doesn’t jump. Save As and Move To take them along.',
    'Open a Word or Google Docs `.docx` with its tracked changes, comments and pictures, or export to Word with real tracked changes and comments. Copy out to either keeps headings, lists, checklists, tables with their alignment, code and pictures. Pasted in, headings, lists, tables and code arrive as clean Markdown.',
    'Print, or Export as PDF: the document as it reads, set for paper.',
    'Press Space on a Markdown file in Finder, Mail or Spotlight for a preview that shows it as it reads, with a line saying what is waiting in it for review. It comes with the app.',
    'R Markdown and Quarto files (`.Rmd`, `.qmd`) open in the app and preview the same way: fenced divs, callouts, columns, cross-references, math and code chunks are drawn, citations print from your bibliography, and review works the way it does in prose. Export a Quarto document to Word with its citations, works cited, callouts and includes, and its tracked changes and comments.',
    'Long documents stay quick to scroll and type in. If a crash is caught, your document is recovered.',
    'Switch between Clean, Redlines and Plain from the page icon. Text and code files open in Plain, with syntax colors.',
    'It stays a `.md` file in your repo: agents and git read it, and other Markdown tools show the newest text.',
  ],
};

export const changes = {
  title: 'Review lives in the file.',
  body: `Markdown has no syntax for a tracked change or a comment, and Word and Google Docs, which do, sit outside the repo where agents work. So review moves to a chat or a pull request, and the document shows nothing of what was proposed, by whom, or what’s still open. ${name} keeps each pending change and comment in the plain file, with its author and time, so you and your agents work from the same text. An accepted change becomes ordinary text, and git keeps the earlier versions.`,
  points: [
    'Mention @Claude or @Codex in a comment. A status line shows what it’s doing while you keep typing.',
    'It replies in a few words, and cites the file and line when the answer comes from the code. A click opens that file.',
    'It can comment on other text. Its edits are always tracked changes in its own name, for you to accept or reject.',
    'Each run starts fresh and reads the document and its thread from the file, so a follow-up needs no session and no server.',
    `${name} runs your own Claude Code or Codex, signed in as you. It never sees your Claude or ChatGPT sign-in. Choose a default agent and a model for each one in Preferences; Ask shows which model is answering and lets you pick another.`,
    'An OpenClaw agent that you add in Preferences answers a mention and works as itself in the same way, and it can run on another computer: Preferences › Agents › Add Agent… › OpenClaw on another computer walks you through reaching it over a private network. Support for OpenClaw is new, and is still being tried against real setups.',
    `Open one document in a second window, and the two stay in sync, each with its caret named and colored for the other. Undo is each window’s own: it takes back your steps and leaves what the other window typed. ${name} does this on one Mac, not yet between people.`,
    'An edit in a list, a block, code or a table that plain text can’t hold, such as a row or column added or removed, is widened to the unit that holds it and written as a tracked change you can accept or reject, not refused.',
  ],
};

/** What each Redlines row says, and whether each other product has the feature: Word, Google Docs, Notion, VS Code. */
type CompareRow = {
  feature: string;
  redlines: 'built' | 'planned';
  others: readonly [boolean, boolean, boolean, boolean];
};

export const compare = {
  title: `How ${name} compares`,
  body: `What ${name} has built, and what it plans. Other products as of November 2026, from their documentation. VS Code includes the Live Share, GitHub Copilot and Quarto extensions. The first four rows are the ones only ${name} has.`,
  /** Under the table. */
  note: `Live collaboration with AI means an agent that works in the document as itself. In Word and Google Docs, the AI’s edits count as yours. Windows of one Mac can share a document today; until live sessions between people come, people share a ${name} file as they share any file. Word and Google Docs files open with their changes and comments, and export to Word keeps them.`,
  /** The table's scrolling box and the features column, named for screen readers only. */
  table: 'Comparison table',
  feature: 'Feature',
  yes: 'Yes',
  no: 'No',
  planned: 'Planned',
  /** Between the table and the note. */
  legend: [
    { mark: 'yes', text: `Yes. For ${name}: built, it works today.` },
    { mark: 'planned', text: 'Planned: designed, not built yet.' },
    { mark: 'no', text: 'No.' },
  ] as const,
  products: [name, 'Word', 'Google Docs', 'Notion', 'VS Code'],
  /** From compare.json, which docs/design.md §4 holds (npm run compare:check). */
  rows: compareData.rows as unknown as CompareRow[],
};

export const uses = {
  title: 'Wherever documents get reviewed',
  body: `Tracked changes and comments are how contracts, regulated documents and papers get written. ${name} keeps them in plain Markdown, which every tool and agent can read.`,
  cards: [
    {
      title: 'Engineering',
      body: 'Design docs and specs in a code repo. Ask an agent a question that needs the code, and review its edit in the document and in `git diff`.',
    },
    {
      title: 'Legal',
      body: 'Drafting and negotiation, with each proposed change marked with who made it.',
    },
    {
      title: 'Pharma and healthcare',
      body: 'SOPs, policies and other controlled documents, reviewed change by change.',
    },
    {
      title: 'Research',
      body: 'Manuscripts and analyses in R Markdown and Quarto, reviewed the way prose is, without leaving the source format. File › Export to Word writes the `.docx` for journals.',
    },
  ],
};

export const developers = {
  title: 'For developers',
  cards: [
    {
      title: 'Plain Markdown files',
      body: 'Pending changes and comments are stored in the file. GitHub, VS Code, pandoc and Quarto show the newest text and hide the markup. No sidecar files, no backend.',
    },
    {
      title: 'Made for git',
      body: `Tracked changes merge with git, and \`git diff\` shows them. When ${possessive} own data conflicts, keeping both sides resolves it, by hand or by an agent.`,
    },
    {
      title: 'What you see is in the file',
      body: 'What stays on screen in the document is in the `.md`, for everyone who opens it. The one exception is an agent’s live status line.',
    },
    {
      title: 'Agents, with limits',
      body: 'Claude and Codex get a small set of tools. They read only after you say yes, and reach the web only if you turn on one switch. They write only this document, as tracked changes. A mention that arrives through git never starts a run. Through Redlines, an OpenClaw agent gets the same document tools for its run and writes only this document, as tracked changes; what else it can do is set on the computer it runs on.',
    },
    {
      title: 'Built to embed',
      body: 'The format and the editor are TypeScript packages, in the repo, not yet on npm. The demos on this page are the editor itself, embedded in a static page with no server; a drop-in component for React comes later.',
    },
    {
      title: 'An open format',
      body: 'A documented file format, and MIT-licensed tools that read and write it: a TypeScript library in the repo, not yet on npm, and the `redlines` command line inside the app, for agents in a terminal.',
    },
  ],
};

export const closing = {
  title: 'The format is open. The app is free.',
  body: 'Open a design doc in a repo and ask @Claude or @Codex about it in a comment. The format, the code and the research behind them are on GitHub, MIT-licensed.',
  format: 'Read the format',
  designSpec: 'Read the design spec',
};

export const download = {
  title: 'Download',
  comingSoon: 'Coming soon',
  comingSoonBody: `${name} for Mac is on its way. Windows and Linux come later.`,
  /** After the version and date, once there is a release. */
  released:
    'It updates itself. To ask an agent, you need Claude Code or Codex signed in on your Mac, or an OpenClaw agent to connect to. Windows and Linux come later.',
  follow: 'Follow development on GitHub',
};

export const footer = {
  sound: 'How the file is kept sound',
  license: 'MIT license',
  github: 'GitHub',
  /** Until there is a release; then the footer shows the version. */
  preview: 'November 2026 · preview',
  released: (version: string) => `Version ${version}`,
};

/** The page at /sound/: what keeping the file sound means, how it is done, and what doesn't hold yet. */
export const sound = {
  title: `How ${name} keeps the file sound`,
  description: `How ${name} writes an edit into a Markdown file with tracked changes, what each step checks, how the checks are tested, and what doesn’t hold yet.`,
  home: `${name} home`,
  heading: 'How the file is kept sound',
  lede: `A ${name} document is a Markdown file, with its tracked changes and comments written inside it. One character in the wrong place can change how Markdown reads a line: a marker at the start of a line, or a blank line in a list. So edits are written by rules that keep markers out of those places, each write is checked again before it goes into the file, and the rules are tested on random documents.`,
  means: {
    title: 'What sound means',
    body: `Three things are meant to be true of every file ${name} writes.`,
    cards: [
      {
        title: 'Their changes stay theirs',
        body: 'When you edit next to a co-author’s pending change, their change keeps its words and their name, and it stays a change that can be accepted or rejected. If your edit is written as a replacement of a whole paragraph or list, their change is kept inside it.',
      },
      {
        title: 'The order of decisions doesn’t matter',
        body: 'Accept and reject the pending changes in any order the editor allows. Some can only be decided once the change next to them is, and the editor says which comes first. The same decisions are meant to end in the same words, read by Markdown as the editor showed them.',
      },
      {
        title: 'It stays plain Markdown',
        body: 'Changes and comments are HTML comments, which most Markdown tools hide. One more comment at the end lists who made each change and when. Most other tools show the newest text, and there is no second file.',
      },
    ],
  },
  held: {
    title: 'How each edit is checked',
    body: 'An edit goes through up to three steps. Each one checks something different.',
    steps: [
      {
        title: 'Marks around the words',
        body: 'Most edits are written as marks around just the words you changed, placed by the format’s rules. The written file is checked again: its newest text is compared with your edit, and its old text with the file’s. Beside emphasis and other people’s changes, the paragraph is also read in each order of decisions, for up to four changes; past four, the edit is widened.',
        outcome: 'Passes: written.',
      },
      {
        title: 'A replacement of the whole piece',
        body: 'Where the rules have no sound place for the marks, or the check finds that the file reads otherwise, the edit is widened. The smallest whole piece that holds it, such as a paragraph, a list item, a list or a table, is written as one replacement, with other people’s changes kept inside. Before it is written, accepting it must give your edit, the old text must read as it was, and rejecting it must work.',
        outcome: 'Passes: written.',
      },
      {
        title: 'Ask first',
        body: 'If no piece can be written soundly, you are asked whether to make the edit without tracking. Nothing changes until you answer.',
        outcome: 'You decide.',
      },
    ],
    otherwise: 'Otherwise',
    /** The small picture under the steps, of step 2. */
    example: {
      label: 'Step 2: a paragraph replaced, with Bo’s change inside it',
      old: 'Old text',
      new: 'New text',
      theirs: 'Bo’s pending change, kept',
    },
  },
  tested: {
    title: 'How the checks are tested',
    points: [
      'A second reader. Most checks judge the file with a Markdown reader written by other people, not with the editor’s own reading.',
      'Every order, within bounds. The tests accept and reject the changes in every order the editor allows in small files, and in sampled orders in larger ones, and hold each result to what the editor shows.',
      'Random documents. The tests draw documents with other people’s insertions, deletions, replacements and comments, and edit them with random keys. Each draw starts from a saved number, so a failure can be repeated.',
      'Before and after. A change to how edits are written is run against the version before it on the same random documents, and every case where the two disagree is looked at.',
      'A second review. Each such change gets a second review, separate from whoever wrote it, whose job is to break it.',
    ],
    proved:
      'Two of the rules have a written proof in the format’s specification. The rest are tested, not proved.',
  },
  gaps: {
    title: 'What doesn’t hold yet',
    body: 'These are the limits and the bugs found so far that a reader is most likely to meet. Smaller ones are in the contributors’ list, below. The list is what has been found, not a count of what is there.',
    items: [
      {
        title: 'Link definitions',
        body: 'A letter typed inside the brackets of a reference link, such as `[foo]` with its address given elsewhere in the file, can make the file read no link where the editor shows one. Typing with Track Changes on beside another person’s pending text just above or below the line that gives a link its address can split their change, or read differently in some order of decisions. With Track Changes on, Return inside an address in a quote, or inside a label in a quote or a list, in or beside another person’s change, is refused or asked about.',
      },
      {
        title: 'Your own change, in rare orders',
        body: 'A key typed inside your own pending change, beside another change at the end of the paragraph, can read differently in some order of decisions.',
      },
      {
        title: 'Emphasis beside a co-author’s italic',
        body: 'Typing inside another person’s pending italic, or right after it, is refused. A paste of a closing tag and a `*`, such as `</sub>*`, just before its closing `_` is written, and can read differently in some order of decisions.',
      },
      {
        title: 'Raw text in quotes and lists',
        body: 'Inside a quote or a list item, the text of a `pre` or `title` tag is not kept apart, so a marker can land in it.',
      },
      {
        title: 'Grid tables',
        body: 'In `.qmd` and `.Rmd` files, a few shapes of grid table in a list item or a quote are not recognized, and an edit in one can break the table.',
      },
      {
        title: 'Keys right beside a co-author’s change',
        body: 'Some keys typed right beside another person’s pending change, at the start of a list item, in a quote, at a hard break or over a selection, can fold their change into yours, or read differently in some order of decisions. Others are asked about where a sound tracked change exists. Each is an open issue.',
      },
      {
        title: 'Large edits',
        body: 'An edit whose smallest whole piece is more than eight blocks long is not written as one replacement. You are asked, and the edit is made without tracking.',
      },
      {
        title: 'One refusal on purpose',
        body: 'Where another person’s change ends exactly at the edge of the piece, and the piece with the block beside it can’t hold the change either, no replacement is written. You are asked whether to make the edit without tracking, and an agent is told no.',
      },
      {
        title: 'Merging with git',
        body: 'Copies merged with plain git often conflict in the list at the end of the file, since every new change adds a line to it. Keeping both sides resolves it.',
      },
      {
        title: 'Other editors',
        body: 'A tool that re-wraps lines, or rewrites the whole file when it opens it, can move markers to the start of lines. A renderer that passes HTML through shows the hidden text.',
      },
      {
        title: 'Converting the file',
        body: 'Converting the file into some other apps’ document formats drops every marker: every change is accepted and every comment is lost.',
      },
      {
        title: 'What only the app shows',
        body: 'Layout, selection and typing methods for other languages are only partly checked, by hand in the app, and not by the automatic tests.',
      },
      {
        title: 'Live editing between people',
        body: 'Several people editing one file at the same moment is not built yet. Two windows of one Mac stay in sync today.',
      },
    ],
  },
  more: {
    title: 'For contributors',
    body: 'The walk of one edit through these checks, with the commands to run them, and the full list of what holds and what doesn’t, with the tests and issues behind each.',
    soundness: 'How an edit is checked',
    hardening: 'What holds, and what doesn’t',
  },
};
