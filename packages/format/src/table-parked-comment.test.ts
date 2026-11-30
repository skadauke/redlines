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
import { fineTableEdit, tableEdit } from './table-ops.ts';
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
          // (the known gap, below)
          if (layout === 'trailing pipes only' && where === 'row' && rows.join() === '2') continue;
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

  it('the known gap: deleting the row of the comment, its opener parked on the row above, in a table with trailing pipes only (#295)', () => {
    // Deleting the last row with Track Changes on would put Bo's closer in the deletion and leave
    // the opener on the row above, which hides it; no replacement holds the change ("No unit can
    // hold this change"), so the fine form's refusal stands. With no outer pipes the fine form
    // writes it, and reads alike.
    const text = commented('a | b |\n--|--|\nc | d |\ne | f |\n', 'row');
    const op = {
      kind: 'deleteRows' as const,
      table: readTables(text, parse(text))[0]!.from,
      rows: [2],
    };
    expect(() => tableEdit(text, op, context(ada, IDS))).toThrow(EditError);
  });
});
