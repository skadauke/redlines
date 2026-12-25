// @whole-tree: reads src-tauri's pdf.rs and files.rs
// What the print operation is given of the page (#1598): the print dialog and the PDF export have one
// print info, with the page's margin. Tauri's own `print` gives none, and the preview of the dialog
// was drawn from the sheet whole and then from the page's inch, with text where it didn't belong,
// though the PDF was right. WebKit's operation can't be run in a test, so this reads what the sources
// give it; the Rust test of `page_info` (src-tauri/src/pdf.rs) holds the margins themselves.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

/** The text of `source` from `from` up to `to`, which must both be in it. */
function between(source: string, from: string, to: string): string {
  const start = source.indexOf(from);
  const end = source.indexOf(to, start + from.length);
  expect(start, from).toBeGreaterThanOrEqual(0);
  expect(end, to).toBeGreaterThan(start);
  return source.slice(start, end);
}

describe('the print operation’s page setup', () => {
  const css = read('./print.css');
  const pdf = read('../src-tauri/src/pdf.rs');
  const files = read('../src-tauri/src/files.rs');

  it('gives the dialog and the PDF export one print info, with the page’s margin, a copy of the shared', () => {
    // An inch in the page, 72 points in the print info.
    expect(css).toMatch(/^@page\s*\{\s*margin: 1in;/m);
    expect(pdf).toContain('const PAGE_MARGIN: f64 = 72.0;');
    const makes = between(pdf, 'unsafe fn page_info()', 'pub fn print_to_pdf');
    // The margins are set on the copy: the shared print info is the person's own settings.
    expect(makes).toContain('msg_send![shared, copy]');
    expect(makes).not.toMatch(/msg_send!\[shared, set/);
    for (const side of ['Top', 'Bottom', 'Left', 'Right']) {
      expect(makes).toContain(`set${side}Margin: PAGE_MARGIN`);
    }
    // Both operations are made from it, and from nothing else.
    const exports = between(pdf, 'pub fn print_to_pdf', 'pub fn print_with_panel');
    const dialog = between(pdf, 'pub fn print_with_panel', 'unsafe fn run_modal');
    for (const body of [exports, dialog]) {
      expect(body).toContain('page_info()?');
      expect(body).toContain('printOperationWithPrintInfo: &*info');
      expect(body).not.toContain('sharedPrintInfo');
    }
  });

  it('keeps what a person chooses in the dialog for the next print, and never the margins', () => {
    // The dialog edits the copy, so its printer, paper, orientation and scale go back to the shared
    // print info once the dialog's print has run, which Tauri's print gave them without any code.
    const copies = between(pdf, 'unsafe fn copy_choices', 'unsafe fn keep_choices');
    for (const choice of ['printer', 'paperName', 'paperSize', 'orientation', 'scalingFactor']) {
      expect(copies).toContain(`msg_send![from, ${choice}]`);
    }
    expect(copies).not.toContain('Margin');
    expect(copies).not.toContain('Disposition');
    // Only for the dialog's print, and only when it ran: not an export, not a cancelled dialog.
    expect(between(pdf, 'fn did_run', 'impl PrintDone')).toContain(
      'self.ivars().remember && success.as_bool()',
    );
    expect(between(pdf, 'pub fn print_to_pdf', 'pub fn print_with_panel')).toContain(
      'run_modal(mtm, &operation, &window, finished, false)',
    );
    expect(between(pdf, 'pub fn print_with_panel', 'unsafe fn run_modal')).toContain(
      'run_modal(mtm, &operation, &window, finished, true)',
    );
  });

  it('opens the dialog through the app’s operation on the Mac, and Tauri’s print where it has none', () => {
    const mac = between(
      files,
      '#[cfg(target_os = "macos")]\n#[tauri::command(async)]\npub fn print_window',
      '#[cfg(not(target_os = "macos"))]',
    );
    expect(mac).toContain('crate::pdf::print_with_panel(');
    // Tauri's `print` sets no margin on the shared print info (wry's `PrintOptions::default()`).
    expect(mac).not.toContain('window.print()');
    const other = between(
      files,
      '#[cfg(not(target_os = "macos"))]\n#[tauri::command]\npub fn print_window',
      '\n}\n',
    );
    expect(other).toContain('window.print()');
  });
});
