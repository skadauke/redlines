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
 * The Journey's methods that settle before they return: the lint counts a call of one as a settle,
 * so each must really settle, and `journeySettlers` (settle-lint.test.ts) holds journey.ts to it.
 */
export const JOURNEY_SETTLERS = [
  'settle',
  'shot',
  'shotWithCaret',
  'baseline',
  'caretBox',
  'menu',
  'dockToolbar',
  'place',
  'caretAfter',
  'caretBefore',
  'caretAtEnd',
  'caretAtStart',
  'selectText',
] as const;
/**
 * Calls that wait for the page to draw, or for a condition: the Journey's settlers, and the waits
 * that retry.
 */
const SETTLES = new RegExp(
  `\\.(${JOURNEY_SETTLERS.join('|')})\\(|` +
    /expect\s*\.poll\(|\.toPass\(|waitForTimeout\(|waitForFunction\(|requestAnimationFrame|\bframes\(/
      .source,
);
/**
 * A screenshot compared with its baseline, awaited: it takes pictures until two in a row are alike,
 * so the page has drawn when it returns. It settles for the reads after it, not for a read in its
 * own statement (which runs before the pictures), and only when awaited.
 */
const SHOT = /\bawait\s+expect\([^;]*?\)\s*\.toHaveScreenshot\(/;
/**
 * Reads of where the page is scrolled, or of where the editor draws a place; and the Journey's
 * mouse given a text, which finds where the editor draws it (`pointOf`, `pointAt`).
 */
const READS =
  /\bscrollTop\b|\bscrollY\b|coordsAtPos|lineBlockAt|posAtCoords|elementFromPoint|\.(pointAt|pointOf)\(|\bj\.(click|hover)\(\s*['"`]/;
/**
 * A statement that says why it reads at once: `// settle: <why>` on the line above or after it,
 * the why in three words at least.
 */
export const EXEMPT = /\/\/ settle: \S+( +\S+){2,}/;

export interface Finding {
  readonly line: number;
  readonly moved: number;
  readonly text: string;
}

/** Functions by what they do, by name: `await scrollTop()` reads. */
export interface Helpers {
  readonly reading: Set<string>;
  readonly settling: Set<string>;
  readonly moving: Set<string>;
}

/** The functions `source` declares, by what they do: a spec's own, or a helper file's. */
export function helpersOf(source: string, file = 'helpers.ts'): Helpers {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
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
  return { reading, settling, moving };
}

/**
 * The reads in `source` that come after a move with no settle between, in each test's body.
 * `imported` are the helpers of the files the spec imports from.
 */
export function readsBeforeSettle(source: string, file = 'spec.ts', imported?: Helpers): Finding[] {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const lineOf = (node: ts.Node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
  const own = helpersOf(source, file);
  const join = (a: Set<string>, b?: Set<string>) => new Set([...a, ...(b ?? [])]);
  const reading = join(own.reading, imported?.reading);
  const settling = join(own.settling, imported?.settling);
  const moving = join(own.moving, imported?.moving);
  const calls = (text: string, names: Set<string>) =>
    [...names].some((name) => new RegExp(`(^|[^.\\w])${name}\\(`).test(text));

  const findings = new Map<number, Finding>();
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
      // Loops: their bodies in order, twice, since a move at the bottom comes before the read at
      // the top of the next turn; what they leave behind is a move. A loop's head is read first.
      if (
        ts.isForStatement(statement) ||
        ts.isForOfStatement(statement) ||
        ts.isForInStatement(statement) ||
        ts.isWhileStatement(statement) ||
        ts.isDoStatement(statement)
      ) {
        const head = ts.isForStatement(statement)
          ? statement.condition
          : ts.isDoStatement(statement)
            ? undefined
            : statement.expression;
        if (head) moved = step(head, moved);
        const once = walk(blockOf(statement.statement), moved);
        moved = Math.max(once, walk(blockOf(statement.statement), Math.max(moved, once)));
        continue;
      }
      // Branches: the condition first, then each branch from where it leaves things.
      if (ts.isIfStatement(statement)) {
        moved = step(statement.expression, moved);
        const other = statement.elseStatement ? blockOf(statement.elseStatement) : [];
        moved = Math.max(walk(blockOf(statement.thenStatement), moved), walk(other, moved));
        continue;
      }
      if (ts.isBlock(statement)) {
        moved = walk(statement.statements, moved);
        continue;
      }
      // A try: its block in order; a catch or a finally may follow any of its statements.
      if (ts.isTryStatement(statement)) {
        const tried = walk(statement.tryBlock.statements, moved);
        const caught = statement.catchClause
          ? walk(statement.catchClause.block.statements, Math.max(moved, tried))
          : tried;
        moved = statement.finallyBlock
          ? walk(statement.finallyBlock.statements, Math.max(tried, caught))
          : Math.max(tried, caught);
        continue;
      }
      moved = step(statement, moved);
    }
    return moved;
  };
  /** One statement or expression: a read before a settle is a finding; then what it leaves. */
  const step = (node: ts.Node, moved: number): number => {
    const text = node.getText(sf);
    const settles = SETTLES.test(text) || calls(text, settling);
    // A read runs when it is awaited, or when it starts a call into the page (an evaluate not yet
    // awaited reads now); a property of a value read before (`box.scrollTop`) reads nothing.
    const runs = /\bawait\b|\.(evaluate|evaluateHandle)\(/.test(text);
    const reads = runs && (READS.test(text) || calls(text, reading));
    const line = lineOf(node);
    if (moved && reads && !settles && !exempt(line)) {
      findings.set(line, { line, moved, text: text.split('\n')[0]!.trim() });
    }
    const shot = SHOT.test(text);
    if (settles || shot) moved = 0;
    if ((MOVES.test(text) || calls(text, moving)) && !settles && !shot) moved = line;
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
  return [...findings.values()].sort((a, b) => a.line - b.line);
}

/**
 * The methods of journey.ts's `Journey` that settle after their last move: those that call
 * `this.settle()`, or another method that settles, after anything in them that moves the caret or
 * the page (a dispatch, a scroll, a key). The lint counts `JOURNEY_SETTLERS` as settles, and
 * settle-lint.test.ts holds them to this, so that a settle taken out of one fails a test.
 */
export function journeySettlers(source: string): Set<string> {
  const sf = ts.createSourceFile('journey.ts', source, ts.ScriptTarget.Latest, true);
  const methods = new Map<string, string>();
  const visit = (node: ts.Node) => {
    if (ts.isClassDeclaration(node) && node.name?.text === 'Journey') {
      for (const member of node.members) {
        if (ts.isMethodDeclaration(member) && ts.isIdentifier(member.name) && member.body) {
          methods.set(member.name.text, member.body.getText(sf));
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  const moves = new RegExp(`${MOVES.source}|\\.dispatch\\(|\\.run\\(`);
  const settling = new Set<string>();
  const settle = methods.get('settle');
  if (settle && /requestMeasure\(\)/.test(settle) && /requestAnimationFrame/.test(settle)) {
    settling.add('settle');
  }
  for (let grew = true; grew;) {
    grew = false;
    for (const [name, body] of methods) {
      if (settling.has(name)) continue;
      const calls = [...body.matchAll(/this\.(\w+)\(/g)].filter((m) => settling.has(m[1]!));
      const last = calls.at(-1);
      if (!last) continue;
      // Nothing moves after the last settle.
      const moved = moves.test(body.slice(last.index + last[0].length));
      if (!moved) {
        settling.add(name);
        grew = true;
      }
    }
  }
  return settling;
}
