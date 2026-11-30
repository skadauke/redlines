// A comment that starts a row of a table with no pipe at its start can't put its opener in front of
// the row's text, which a marker can't start: it is parked at the end of the line above, and runs
// from one row into the next (format §3.7, #289). Deleting rows around it, the header among them,
// with Track Changes on, reads alike in every order of decisions, where the table is written as a
// replacement when no fine form can keep it (#295). A comment that starts the header goes on a line
// of its own above the table, and the same holds.
import { describe, expect, it } from 'vitest';
import { applyChanges } from './changes.ts';
import { addComment } from './comments.ts';
import { EditError } from './errors.ts';
import { expectSound } from './oracle.ts';
import { parse } from './parse.ts';
import { fineTableEdit, tableEdit, untrackedTableEdit } from './table-ops.ts';
import { readTables } from './table.ts';
import { ada, bodyOf, context, file } from './test-helpers.ts';

const bo = { handle: 'bo', name: 'Bo Chen' };
const IDS = ['k3x9', 'w8nn', 'p2ct', 'q4vb', 'z7mt', 'h3dk', 'm2bd', 'n8fx', 'p7qd', 'q4wx'];

/** The table with Bo's comment over `where`: the last body row's text, or the header into the first body row. */
function commented(table: string, where: 'row' | 'header'): string {
  const text = file(`Intro.\n\n${table}`);
  const [header, first, second] = readTables(text, parse(text))[0]!.rows;
  const range =
    where === 'row'
      ? { from: second!.cells[0]!.textFrom, to: second!.cells[1]!.textTo }
      : { from: header!.cells[0]!.textFrom, to: first!.cells[0]!.textTo };
  return applyChanges(text, addComment(text, range, 'A note.', context(bo, ['c3c3'])).changes);
}

describe("deleting rows around another person's parked comment (#295)", () => {
  for (const [layout, table] of [
    ['no outer pipes', 'a | b\n--|--\nc | d\ne | f\n'],
    ['trailing pipes only', 'a | b |\n--|--|\nc | d |\ne | f |\n'],
  ] as const) {
    for (const where of ['row', 'header'] as const) {
      it(`reads alike in every order, ${layout}, the comment ${where === 'row' ? 'starting the last row' : 'from the header into the first row'}`, () => {
        const text = commented(table, where);
        // The opener is parked: at the end of the row above, or on a line of its own above the table.
        expect(bodyOf(text)).toMatch(
          where === 'row' ? /<!--cmt c3c3-->\ne/ : /<!--cmt c3c3-->\n\na/,
        );
        for (const rows of [[0], [1], [2], [0, 1], [1, 2]]) {
          const op = {
            kind: 'deleteRows' as const,
            table: readTables(text, parse(text))[0]!.from,
            rows,
          };
          const label = `${layout}, ${where}, rows ${rows.join(' and ')}`;
          // The fine form is written, or refused for the replacement to write.
          try {
            expectSound(
              label,
              applyChanges(text, fineTableEdit(text, op, context(ada, IDS)).changes),
            );
          } catch (error) {
            if (!(error instanceof EditError)) throw error;
          }
          expectSound(label, applyChanges(text, tableEdit(text, op, context(ada, IDS)).changes));
        }
      });
    }
  }

  // Deleting the row of the comment, its opener parked on the row above: the opener is the row's,
  // and the comment, all in the row, becomes a point comment at the end of the text of the last cell
  // of the row above (format §3.7, rule 4). Before, the closer went there and the opener stayed after
  // the row above's closing pipe, which hid it: with trailing pipes the deletion was refused, as no
  // replacement held it either, and with no outer pipes the comment was left a range of no text.
  for (const [layout, table, kept] of [
    ['trailing pipes only', 'a | b |\n--|--|\nc | d |\ne | f |\n', 'c | d<!--cmt c3c3--> |'],
    ['no outer pipes', 'a | b\n--|--\nc | d\ne | f\n', 'c | d<!--cmt c3c3-->'],
  ] as const) {
    it(`deleting the row of a comment parked on the row above leaves a point, ${layout} (#295)`, () => {
      const text = commented(table, 'row');
      const op = {
        kind: 'deleteRows' as const,
        table: readTables(text, parse(text))[0]!.from,
        rows: [2],
      };
      for (const [how, made] of [
        ['tracked', applyChanges(text, tableEdit(text, op, context(ada, IDS)).changes)],
        ['plain', applyChanges(text, untrackedTableEdit(text, op).changes)],
      ] as const) {
        expect(bodyOf(made), how).toContain(`${kept}\n`);
        expect(bodyOf(made), how).not.toContain('<!--/c3c3-->');
        expect(parse(made).ledger.comments.map((thread) => thread.id)).toEqual(['c3c3']);
        expectSound(`${layout}, ${how}`, made);
      }
    });
  }
});
