import { EditorState } from '@codemirror/state';
import type { EditorCommand } from '@redlines/editor';
import { describe, expect, it } from 'vitest';
import type { Holds } from './convert.ts';
import { LEADS, MENUS, shownBar } from './items.ts';

const command = (id: string, fields: Partial<EditorCommand> = {}): EditorCommand => ({
  id,
  title: id,
  run: () => true,
  ...fields,
});

const state = EditorState.create({ doc: 'Some text' });

/** The ids the toolbar shows, menu by menu. */
const ids = (commands: readonly EditorCommand[], at: EditorState = state) =>
  shownBar(commands, at).menus.map((menu) => ({
    menu: menu.id,
    rows: menu.rows.map((row) => row.map((item) => item.id)),
  }));

const everything = [...LEADS, ...MENUS.flatMap((menu) => menu.rows.flat())].map(({ command: id }) =>
  command(id, { isActive: () => true }),
);
const PARAGRAPH = { paragraph: true, item: false, heading: false };

describe('the toolbar menus', () => {
  it('leaves out an item whose command is not registered, and a menu with none left', () => {
    expect(ids([])).toEqual([]);
    expect(ids([command('format.bold')])).toEqual([{ menu: 'format', rows: [['format.bold']] }]);
  });

  it('shows an item once its command is registered, in the menu’s own order', () => {
    const base = [command('format.italic'), command('format.bold')];
    expect(ids(base)[0]?.rows).toEqual([['format.bold'], ['format.italic']]);
    expect(ids([...base, command('format.sub')])[0]?.rows.flat()).toEqual([
      'format.bold',
      'format.italic',
      'format.sub',
    ]);
  });

  it('orders the bar Ask Comment | Insert · Format · Paragraph · Review · Edit, as the menu bar', () => {
    const bar = shownBar(everything, state, PARAGRAPH);
    expect(bar.leads.map((item) => item.id)).toEqual(['ask.start', 'comment.add']);
    expect(bar.menus.map((menu) => menu.id)).toEqual([
      'insert',
      'format',
      'paragraph',
      'table',
      'image',
      'review',
      'edit',
    ]);
  });

  it('keeps Ask out of the menus and leaves it out when the agents are not there', () => {
    expect(shownBar([command('format.bold')], state).leads).toEqual([]);
    expect(ids([command('ask.start')])).toEqual([]);
  });

  it('puts Comment right after Ask, and in no menu, so that it is in the bar once (#1374)', () => {
    const bar = shownBar(everything, state, PARAGRAPH);
    const inMenus = bar.menus.flatMap((menu) => menu.rows.flat().map((item) => item.id));
    expect(inMenus).not.toContain('comment.add');
    // Without the agents, Comment leads alone.
    const alone = shownBar([command('comment.add'), command('format.bold')], state);
    expect(alone.leads.map((item) => item.id)).toEqual(['comment.add']);
  });

  it('gives Comment its word and its shortcut, as its hint says them', () => {
    const bar = shownBar(
      [
        command('ask.start', { title: 'Ask…', shortcut: 'Mod-Alt-k' }),
        command('comment.add', { title: 'Add Comment', shortcut: 'Mod-Alt-m' }),
      ],
      state,
    );
    expect(bar.leads.map((item) => [item.label, item.name, item.keys])).toEqual([
      ['Ask', 'Ask', '⌥⌘K'],
      ['Comment', 'Add Comment', '⌥⌘M'],
    ]);
  });

  it('lists the Review menu in the menu bar’s order, Next and Previous on one line, Accept and Reject on another', () => {
    const review = shownBar(everything, state).menus.find((menu) => menu.id === 'review');
    expect(review?.rows.map((row) => row.map((item) => item.id))).toEqual([
      ['review.acceptAllStop'],
      ['review.start'],
      ['review.next', 'review.previous'],
      ['change.accept', 'change.reject'],
      ['highlight.toggle'],
    ]);
  });

  it('leaves a place in Insert for a Collapsible Section that a later lane registers', () => {
    const base = ['format.link', 'block.table'].map((id) => command(id));
    expect(ids(base)[0]?.rows.flat()).toEqual(['format.link', 'block.table']);
    const later = ids([...base, command('block.details')])[0]?.rows.flat();
    expect(later?.at(-1)).toBe('block.details');
  });

  it('names an item as its menu does, and by the command’s title where the menu has no word', () => {
    const bar = shownBar(
      [
        command('block.alert', { title: 'Callout' }),
        command('format.link', { title: 'Link…' }),
        command('review.start', { title: 'Review Changes…' }),
      ],
      state,
    );
    const items = bar.menus.flatMap((menu) => menu.rows.flat());
    expect(items.map((item) => [item.label, item.name])).toEqual([
      ['Link…', 'Link'],
      ['Callout', 'Callout'],
      ['Review Changes…', 'Review Changes'],
    ]);
  });

  it('follows a title that reads the state', () => {
    const toggle = command('highlight.toggle', {
      title: (at) => (at.doc.length > 5 ? 'Remove Highlight' : 'Highlight'),
    });
    const name = (at: EditorState) => shownBar([toggle], at).menus[0]?.rows[0]?.[0]?.name;
    expect(name(state)).toBe('Remove Highlight');
    expect(name(EditorState.create({ doc: 'Hi' }))).toBe('Highlight');
  });

  it('shows the shortcut the way the Mac writes it', () => {
    const bar = shownBar(
      [
        command('format.bold', { shortcut: 'Mod-b' }),
        command('format.italic', { shortcut: 'Mod-i' }),
        command('format.clear'),
      ],
      state,
    );
    const items = bar.menus[0]?.rows.flat();
    expect(items?.map((item) => item.keys)).toEqual(['⌘B', '⌘I', null]);
    expect(items?.[0]?.aria).toBe('Meta+B');
  });

  it('shows the system’s keys for the Edit items, which the registry binds none to', () => {
    const bar = shownBar([command('edit.cut'), command('edit.copy'), command('edit.paste')], state);
    expect(bar.menus[0]?.rows.flat().map((item) => item.keys)).toEqual(['⌘X', '⌘C', '⌘V']);
  });

  it('says whether an item is enabled, why not, and whether it is on', () => {
    const bar = shownBar(
      [
        command('format.bold', { isActive: () => true }),
        command('format.italic', { disabledReason: () => 'Not here.' }),
        command('format.clear'),
      ],
      state,
    );
    expect(
      bar.menus[0]?.rows.flat().map(({ enabled, reason, toggle, active }) => ({
        enabled,
        reason,
        toggle,
        active,
      })),
    ).toEqual([
      { enabled: true, reason: null, toggle: true, active: true },
      { enabled: false, reason: 'Not here.', toggle: false, active: false },
      { enabled: true, reason: null, toggle: false, active: false },
    ]);
  });
});

describe('the Paragraph menu (#2358)', () => {
  const blocks = [
    command('block.body'),
    ...[1, 2, 3, 4, 5, 6].map((level) => command(`block.h${level}`)),
    command('block.quote'),
    command('block.ul'),
    command('block.ol'),
    command('block.task'),
    command('block.check', { disabledReason: () => 'Not in a task item.' }),
    command('block.indent'),
    command('block.outdent', { disabledReason: () => 'Not in a list.' }),
  ];
  const paragraphMenu = (commands: readonly EditorCommand[], holds: Holds) =>
    shownBar(commands, state, holds).menus.find((menu) => menu.id === 'paragraph');
  const ITEM = { paragraph: false, item: true, heading: false };
  const HEADING = { paragraph: false, item: false, heading: true };
  const NONE = { paragraph: false, item: false, heading: false };

  it('holds Body, the headings on one line, Quote and the lists, as the menu bar does', () => {
    const rows = paragraphMenu(blocks, PARAGRAPH)?.rows.map((row) =>
      row.map((item) => [item.label, item.compact]),
    );
    expect(rows).toEqual([
      [['block.body', false]],
      [1, 2, 3, 4, 5, 6].map((level) => [`H${level}`, true]),
      [['block.quote', false]],
      [['block.ul', false]],
      [['block.ol', false]],
      [['block.task', false]],
      [['Indent', false]],
    ]);
  });

  it('leaves out Check Item, Indent and Outdent where they can’t run', () => {
    const ids = paragraphMenu(blocks, PARAGRAPH)
      ?.rows.flat()
      .map((item) => item.id);
    expect(ids).not.toContain('block.check');
    expect(ids).not.toContain('block.outdent');
    expect(ids).toContain('block.indent');
  });

  it('shows for a paragraph, a list item and a heading, and not for anything else', () => {
    expect(paragraphMenu(blocks, PARAGRAPH)).toBeDefined();
    expect(paragraphMenu(blocks, ITEM)).toBeDefined();
    expect(paragraphMenu(blocks, HEADING)).toBeDefined();
    // A code block, a table: no paragraph, no item and no heading.
    expect(paragraphMenu(blocks, NONE)).toBeUndefined();
  });

  it('sits after Format and before Review in the bar', () => {
    const bar = shownBar(
      [...blocks, command('highlight.toggle'), command('format.bold')],
      state,
      PARAGRAPH,
    );
    expect(bar.menus.map((menu) => menu.id)).toEqual(['format', 'paragraph', 'review']);
  });

  it('grays a conversion the command says makes no sense, with the command’s own reason', () => {
    const grayed = blocks.map((each) =>
      each.id === 'block.task' ? { ...each, disabledReason: () => 'Not in a cell.' } : each,
    );
    const item = paragraphMenu(grayed, PARAGRAPH)
      ?.rows.flat()
      .find((each) => each.id === 'block.task');
    expect(item).toMatchObject({ enabled: false, reason: 'Not in a cell.' });
  });
});
