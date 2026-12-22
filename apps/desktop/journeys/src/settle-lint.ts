// A journey that moves the caret or changes the document and then reads where the page is scrolled
// or where the editor draws a place, with no `settle()` between, reads before the editor's next
// measure: the scroll to the caret, and the heights of lines drawn anew, come in that measure, so
// the read is of the page before them, and a scroll set then is undone by them (#2185, #2195).
// `readsBeforeSettle` finds such reads in a spec's source, statement by statement, in the order a
// test runs them; settle-lint.test.ts holds every spec to it.
import ts from 'typescript';

/** Calls after which the editor has a measure to come: keys, typing, a new document, a view. */
const MOVES =
  /\.(press|type)\(|\.keyboard\.(press|type|insertText|down|up)\(|\.setDoc\(|\.reloadDoc\(|\.openFile\(|\.setViewMode\(|scrollIntoView: *true|EditorView\.scrollIntoView|\.setTextSize\(/;
/**
 * Calls that wait for the page to draw, or for a condition: `settle()` and the helpers that settle
 * first (journey.ts), a caret placed by the journey (it settles), and the waits that retry.
 */
const SETTLES =
  /\.settle\(|\.shot\(|\.shotWithCaret\(|\.baseline\(|\.caretBox\(|\.menu\(|\.dockToolbar\(|\.(place|caretAfter|caretBefore|caretAtEnd|caretAtStart|selectText)\(|expect\s*\.poll\(|\.toPass\(|waitForTimeout\(|waitForFunction\(|requestAnimationFrame|\bframes\(/;
/** Reads of where the page is scrolled, or of where the editor draws a place. */
const READS = /\bscrollTop\b|\bscrollY\b|coordsAtPos|lineBlockAt|posAtCoords|elementFromPoint/;
/** A statement that says why it reads at once: `// settle: <why>` on the line above or after it. */
const EXEMPT = /\/\/ settle: \S/;

export interface Finding {
  readonly line: number;
  readonly moved: number;
  readonly text: string;
}

/** The reads in `source` that come after a move with no settle between, in each test's body. */
export function readsBeforeSettle(source: string, file = 'spec.ts'): Finding[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const lineOf = (node: ts.Node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
  // Functions of the file that read, and that settle, by name: `await scrollTop()` reads.
  const reading = new Set<string>();
  const settling = new Set<string>();
  const moving = new Set<string>();
  const visitDeclarations = (node: ts.Node) => {
    const named =
      ts.isFunctionDeclaration(node) && node.name
        ? { name: node.name.text, body: node.body }
        : ts.isVariableDeclaration(node) &&
            ts.isIdentifier(node.name) &&
            node.initializer &&
            (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))
          ? { name: node.name.text, body: node.initializer.body }
          : undefined;
    if (named?.body) {
      const text = named.body.getText(sf);
      if (READS.test(text)) reading.add(named.name);
      if (SETTLES.test(text)) settling.add(named.name);
      else if (MOVES.test(text)) moving.add(named.name);
    }
    ts.forEachChild(node, visitDeclarations);
  };
  visitDeclarations(sf);
  const calls = (text: string, names: Set<string>) =>
    [...names].some((name) => new RegExp(`(^|[^.\\w])${name}\\(`).test(text));

  const findings: Finding[] = [];
  const lines = source.split('\n');
  const exempt = (line: number) =>
    EXEMPT.test(lines[line - 1] ?? '') || EXEMPT.test(lines[line - 2] ?? '');

  const blockOf = (statement: ts.Statement): readonly ts.Statement[] =>
    ts.isBlock(statement) ? statement.statements : [statement];

  /** Walks a block's statements in order; `moved` is the line of the last move not yet settled. */
  const walk = (statements: readonly ts.Statement[], moved: number): number => {
    for (const statement of statements) {
      // A declaration of a function runs nothing here.
      if (
        ts.isFunctionDeclaration(statement) ||
        (ts.isVariableStatement(statement) &&
          statement.declarationList.declarations.every(
            (d) =>
              d.initializer &&
              (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer)),
          ))
      )
        continue;
      // Loops and branches: their bodies in order, and what they leave behind is a move.
      if (
        ts.isForStatement(statement) ||
        ts.isForOfStatement(statement) ||
        ts.isForInStatement(statement) ||
        ts.isWhileStatement(statement) ||
        ts.isDoStatement(statement)
      ) {
        moved = walk(blockOf(statement.statement), moved);
        continue;
      }
      if (ts.isIfStatement(statement)) {
        const other = statement.elseStatement ? blockOf(statement.elseStatement) : [];
        moved = Math.max(walk(blockOf(statement.thenStatement), moved), walk(other, moved));
        continue;
      }
      if (ts.isBlock(statement)) {
        moved = walk(statement.statements, moved);
        continue;
      }
      const text = statement.getText(sf);
      const settles = SETTLES.test(text) || calls(text, settling);
      const reads = /\bawait\b/.test(text) && (READS.test(text) || calls(text, reading));
      const line = lineOf(statement);
      if (moved && reads && !settles && !exempt(line)) {
        findings.push({ line, moved, text: text.split('\n')[0]!.trim() });
      }
      if (settles) moved = 0;
      if ((MOVES.test(text) || calls(text, moving)) && !settles) moved = line;
    }
    return moved;
  };

  // The bodies of the tests and of their hooks: `test(name, async (…) => { … })`.
  const visitTests = (node: ts.Node) => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression.getText(sf);
      if (/^(test|it)(\.(only|skip|fixme|fail))?$|^test\.(beforeEach|afterEach)$/.test(callee)) {
        const body = node.arguments.find(
          (arg): arg is ts.ArrowFunction | ts.FunctionExpression =>
            ts.isArrowFunction(arg) || ts.isFunctionExpression(arg),
        )?.body;
        if (body && ts.isBlock(body)) walk(body.statements, 0);
      }
    }
    ts.forEachChild(node, visitTests);
  };
  visitTests(sf);
  return findings;
}
