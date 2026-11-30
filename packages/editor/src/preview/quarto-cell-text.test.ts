import { describe, expect, it } from 'vitest';
import { cellText, deletedAway } from './quarto-cell-text.ts';

describe('a table cell as the table draws its text (#1679)', () => {
  it('keeps an underscore inside a word', () => {
    expect(cellText('snake_case_name')).toBe('snake_case_name');
    expect(cellText('patient_id')).toBe('patient_id');
    expect(cellText('__init__ and snake_case_')).toBe('init and snake_case_');
  });

  it('reads emphasis between words, nested too', () => {
    expect(cellText('*a* and _b_ and **c** and __d__ and ~~e~~')).toBe('a and b and c and d and e');
    expect(cellText('***both***')).toBe('both');
    expect(cellText('**_nested_**')).toBe('nested');
  });

  it('turns an escape into the character it escapes, and no mark reads into it', () => {
    expect(cellText('\\*lit\\*')).toBe('*lit*');
    expect(cellText('a \\| b \\_c\\_')).toBe('a | b _c_');
    expect(cellText('\\[not a link\\](x)')).toBe('[not a link](x)');
  });

  it('reads code as written, with its marks and a table’s escaped pipe', () => {
    expect(cellText('`a\\|b`')).toBe('a|b');
    expect(cellText('`` a ` b ``')).toBe('a ` b');
    expect(cellText('`*not emphasis*` and *is*')).toBe('*not emphasis* and is');
  });

  it('reads a formula as written, without its dollars', () => {
    expect(cellText('$x_1 * y$')).toBe('x_1 * y');
    expect(cellText('$$z$$')).toBe('z');
    expect(cellText('costs $5 and $6')).toBe('costs $5 and $6');
  });

  it('reads a link as its text, with brackets and parentheses inside', () => {
    expect(cellText('[x [y]](u (v))')).toBe('x [y]');
    expect(cellText('see [the *docs*](https://example.com/a_b_c) now')).toBe('see the docs now');
    expect(cellText('![a picture](p.png)')).toBe('a picture');
    expect(cellText('[span]{.mark}')).toBe('span');
    expect(cellText('[kept] alone')).toBe('[kept] alone');
  });

  it('leaves out the markers of a change and the text a deletion keeps', () => {
    expect(cellText('<!--ins k3x9-->new<!--/k3x9-->')).toBe('new');
    expect(cellText('stay<!--del k3x9  old-->')).toBe('stay');
    expect(cellText('<!--sub k3x9 old-->new<!--/k3x9-->')).toBe('new');
  });

  it('knows a cell whose text is all deleted', () => {
    expect(deletedAway('<!--del k3x9 old-->')).toBe(true);
    expect(deletedAway('')).toBe(false);
    expect(deletedAway('kept<!--del k3x9  old-->')).toBe(false);
  });
});
