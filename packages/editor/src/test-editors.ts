// Editors for tests: not part of the editor (#2113).

import { forceParsing } from '@codemirror/language';
import type { Editor } from './api.ts';

/**
 * The editor, its document parsed to the end. CodeMirror parses for 20 ms when a state is made and
 * after each change, and the rest when the browser is idle, which it never is in a test; the edit
 * paths wait 50 ms more. A runner that stalls for a moment uses those up, and a test that reads the
 * tree, or presses a key the tree decides, meets one that stops short (#2113). Wrap each editor a
 * test makes, `parsed(createEditor(…))`, and call it again after an edit the next check reads.
 */
export function parsed<T extends Editor>(editor: T): T {
  forceParsing(editor.view, editor.view.state.doc.length, 5000);
  return editor;
}
