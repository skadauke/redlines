// The types that the Quick Look extension lists (scripts/build-quicklook, #1359). Quick Look asks an
// extension for a file by the file's own type, never by what the type conforms to, so a Mac where
// another app's type wins `.qmd` previews it in Redlines only if the extension lists that type. Two
// such types are known and written in the script. The others come from the build's environment
// (QUICK_LOOK_EXTRA_TYPES, a secret of the release environment), so that the repository never names
// them, and neither the script's output nor its checks may print them. The script's functions are
// pure Python, so they run here on any system.

import { spawnSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';

const script = new URL('../scripts/build-quicklook', import.meta.url).pathname;

/** Runs `body` with the script loaded as a module `m`; what it prints as JSON comes back parsed. */
function inScript(
  body: string,
  extra?: string,
): { value: unknown; status: number; stderr: string } {
  const code = `
import contextlib, importlib.machinery, importlib.util, io, json, sys
loader = importlib.machinery.SourceFileLoader("build_quicklook", sys.argv[1])
m = importlib.util.module_from_spec(importlib.util.spec_from_loader("build_quicklook", loader))
# A dataclass looks its module up by name.
sys.modules["build_quicklook"] = m
loader.exec_module(m)
${body}
`;
  const env: Record<string, string> = { PATH: process.env['PATH'] ?? '' };
  if (extra !== undefined) env['QUICK_LOOK_EXTRA_TYPES'] = extra;
  const run = spawnSync('python3', ['-I', '-c', code, script], { env, encoding: 'utf8' });
  const last = run.stdout.trim().split('\n').pop() ?? '';
  let value: unknown = last;
  try {
    value = JSON.parse(last);
  } catch {
    // Nothing was printed: the script stopped, and `stderr` says why.
  }
  return { value, status: run.status ?? -1, stderr: run.stderr };
}

const types = (extra?: string) => inScript('print(json.dumps(m.quick_look_types()))', extra);

/** What the extension lists with nothing in the environment. */
const KNOWN = [
  'net.daringfireball.markdown',
  'public.markdown',
  'org.quarto.qmarkdown',
  'md.redlines.quarto',
  'pt.miguelsilva.imark.qmd',
  // R Markdown has no type: the one macOS makes from its extension.
  'dyn.ah62d4rv4ge81e5pe',
];

describe('the types the Quick Look extension lists', () => {
  it('are Markdown’s, every type that can take .qmd that is written down, and R Markdown’s', () => {
    expect(types().value).toEqual(KNOWN);
  });

  it('go in the extension’s Info.plist, and it is the only extension there is', () => {
    const listed = inScript(
      `print(json.dumps([m.info_plist(e)["NSExtension"]["NSExtensionAttributes"]["QLSupportedContentTypes"] for e in m.EXTENSIONS]))`,
      'com.example.one',
    ).value;
    // One extension, the preview: macOS draws Finder's thumbnails of text itself (#1560).
    expect(listed).toEqual([[...KNOWN, 'com.example.one']]);
  });

  it('add the types of QUICK_LOOK_EXTRA_TYPES after them, by whatever separates them', () => {
    const more = ['com.example.one', 'com.example.two', 'org.example.three-4'];
    for (const separator of [' ', ',', ', ', ';', '\n', ' \n\t,']) {
      expect(types(more.join(separator)).value, JSON.stringify(separator)).toEqual([
        ...KNOWN,
        ...more,
      ]);
    }
    // Nothing set, or only blanks, is no types.
    for (const empty of ['', '  \n', ',']) expect(types(empty).value).toEqual(KNOWN);
  }, 60_000);

  it('list a type once, whether it is written down or the environment names it twice', () => {
    const named = ['org.quarto.qmarkdown', 'com.example.one', 'com.example.one'].join(' ');
    expect(types(named).value).toEqual([...KNOWN, 'com.example.one']);
  });

  it('refuse a value that is not types, without saying what it was', () => {
    // A word that is no type identifier, and the Mac’s own types, which would hand Redlines every
    // plain text file, and every file of an Apple type.
    for (const word of [
      'not-a-type!',
      'com..zzexample',
      'zzsingle',
      'public.zzplain-text',
      'com.apple.zzTextEdit',
    ]) {
      const run = types(`com.example.one ${word}`);
      expect(run.status, word).not.toBe(0);
      expect(run.stderr, word).toContain('QUICK_LOOK_EXTRA_TYPES');
      // What was set is never in what the script says.
      expect(run.stderr, word).not.toContain(word);
      expect(run.stderr, word).not.toContain('com.example.one');
    }
  }, 60_000);
});

/** Runs the check of one extension’s list, and says how many checks failed, and what was printed. */
function checkList(listed: string[], extra?: string) {
  const run = inScript(
    `
checks = m.Checks()
out = io.StringIO()
with contextlib.redirect_stdout(out):
    m.check_types("RedlinesPreview.appex", json.loads(${JSON.stringify(JSON.stringify(listed))}), checks)
print(json.dumps({"failed": checks.failed, "printed": out.getvalue()}))
`,
    extra,
  );
  return run.value as { failed: number; printed: string };
}

describe('the check of the types an extension lists', () => {
  it('passes the list the build makes', () => {
    expect(checkList(KNOWN).failed).toBe(0);
    expect(
      checkList([...KNOWN, 'com.example.one', 'com.example.two'], 'com.example.one com.example.two')
        .failed,
    ).toBe(0);
  });

  it('fails a type of the repository’s that is missing, or one the environment names that is', () => {
    expect(
      checkList(KNOWN.filter((type) => type !== 'org.quarto.qmarkdown')).failed,
    ).toBeGreaterThan(0);
    expect(checkList(KNOWN.slice(0, 2)).failed).toBeGreaterThan(0);
    expect(checkList(KNOWN, 'com.example.one').failed).toBeGreaterThan(0);
  }, 60_000);

  it('fails a list that is not a list of strings', () => {
    const run = inScript(`
checks = m.Checks()
with contextlib.redirect_stdout(io.StringIO()):
    m.check_types("RedlinesPreview.appex", None, checks)
    m.check_types("RedlinesPreview.appex", [1, 2], checks)
print(json.dumps(checks.failed))
`);
    expect(run.value).toBeGreaterThanOrEqual(2);
  });

  it('where the environment names none, takes more types after the repository’s as the release’s', () => {
    // A built app carries the types of the release’s environment, which a check run elsewhere
    // doesn’t have: it still holds the app to the repository’s own, and to well-formed identifiers.
    const found = checkList([...KNOWN, 'com.example.one']);
    expect(found.failed).toBe(0);
    expect(found.printed).toContain('1 more');
    expect(checkList([...KNOWN, 'not a type!']).failed).toBeGreaterThan(0);
    expect(checkList(['com.example.one', ...KNOWN]).failed).toBeGreaterThan(0);
  }, 60_000);

  it('never prints the types of the environment, passing or failing', () => {
    const extras = ['com.example.secretone', 'com.example.secrettwo'];
    const passing = checkList([...KNOWN, ...extras], extras.join(' '));
    const failing = checkList([...KNOWN, 'com.example.secretone'], extras.join(' '));
    const unset = checkList([...KNOWN, ...extras]);
    expect(failing.failed).toBeGreaterThan(0);
    for (const printed of [passing.printed, failing.printed, unset.printed]) {
      expect(printed).not.toContain('secret');
    }
    // It says how many, and which of the repository’s own are missing.
    expect(failing.printed).toContain('FAIL');
  }, 60_000);
});

describe('the app’s own Info.plist, as the check of an app reads it', () => {
  it('takes Quarto’s type as an import for .qmd, ahead of plain text, and exports none', () => {
    const run = inScript(`
checks = m.Checks()
out = io.StringIO()
info = {
    "CFBundleDocumentTypes": [{"LSItemContentTypes": ["org.quarto.qmarkdown"]}],
    "UTImportedTypeDeclarations": [{
        "UTTypeIdentifier": "org.quarto.qmarkdown",
        "UTTypeConformsTo": ["net.daringfireball.markdown", "public.plain-text"],
        "UTTypeTagSpecification": {"public.filename-extension": ["qmd"]},
    }],
}
bad = {
    "CFBundleDocumentTypes": [{"LSItemContentTypes": ["md.redlines.quarto"]}],
    "UTExportedTypeDeclarations": [{
        "UTTypeIdentifier": "md.redlines.quarto",
        "UTTypeConformsTo": ["net.daringfireball.markdown"],
        "UTTypeTagSpecification": {"public.filename-extension": ["qmd"]},
    }],
}
with contextlib.redirect_stdout(out):
    good_checks = m.Checks()
    m.check_declared_types(info, good_checks)
    bad_checks = m.Checks()
    m.check_declared_types(bad, bad_checks)
print(json.dumps({"good": good_checks.failed, "bad": bad_checks.failed}))
`);
    const { good, bad } = run.value as { good: number; bad: number };
    expect(good).toBe(0);
    expect(bad).toBeGreaterThanOrEqual(3);
  });
});
