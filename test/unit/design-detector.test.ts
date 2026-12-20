import assert from 'node:assert/strict';
import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { DesignCheck, designFindings } from '../../src/design/check.js';
import {
  dedupe,
  type Finding,
  findDetector,
  type LookupDeps,
  parseFindings,
  runDetector
} from '../../src/design/detector.js';

const lookup = (executables: string[], overrides: Partial<LookupDeps> = {}): LookupDeps => ({
  isExecutable: (file) => executables.includes(file),
  env: { PATH: ['/usr/bin', '/opt/tools'].join(path.delimiter) },
  home: '/home/me',
  platform: 'darwin',
  ...overrides
});
// Built with path.join, as the lookup builds them, so the separators are the running OS's.
const launcher = path.join('/home/me', '.agents', 'skills', 'impeccable', 'scripts', 'impeccable');
const onPath = path.join('/opt/tools', 'impeccable');

describe('findDetector', () => {
  it('takes the configured path, then the skill launcher in the home folder, then PATH', () => {
    const all = ['/custom/detect', launcher, onPath];
    assert.equal(findDetector('/custom/detect', lookup(all)), '/custom/detect');
    assert.equal(findDetector('auto', lookup(all)), launcher);
    assert.equal(findDetector('auto', lookup([onPath])), onPath);
    assert.equal(findDetector('/missing', lookup([launcher])), launcher);
    const inHome = path.join('/home/me', 'bin', 'impeccable');
    assert.equal(findDetector('~/bin/impeccable', lookup([inHome])), inHome);
  });

  it('finds nothing when off or not installed', () => {
    assert.equal(findDetector('off', lookup([launcher])), undefined);
    assert.equal(findDetector('auto', lookup([])), undefined);
  });

  it('skips the shell launcher on Windows and looks for impeccable.exe on PATH', () => {
    const exe = path.join('/opt/tools', 'impeccable.exe');
    const deps = lookup([launcher, exe], { platform: 'win32' });
    assert.equal(findDetector('auto', deps), exe);
  });
});

const finding = (over: Partial<Finding> = {}): Finding => ({
  antipattern: 'low-contrast',
  name: 'Low contrast text',
  severity: 'warning',
  line: 10,
  snippet: '2.9:1 (need 4.5:1)',
  ...over
});

describe('parseFindings', () => {
  it('reads the JSON list and drops entries without a rule', () => {
    const parsed = parseFindings(
      JSON.stringify([
        { antipattern: 'low-contrast', name: 'Low contrast', severity: 'warning', line: 3, file: '/a.html' },
        { antipattern: 'tiny', line: 2, column: 14, snippet: '<p class="x">' },
        { name: 'no rule' },
        'text',
        { antipattern: 'x', line: 'nine' }
      ])
    );
    assert.deepEqual(parsed, [
      { antipattern: 'low-contrast', name: 'Low contrast', severity: 'warning', file: '/a.html', line: 3 },
      {
        antipattern: 'tiny',
        name: 'tiny',
        severity: 'warning',
        line: 2,
        column: 14,
        snippet: '<p class="x">'
      },
      { antipattern: 'x', name: 'x', severity: 'warning' }
    ]);
    assert.deepEqual(parseFindings(''), []);
    assert.equal(parseFindings('{"findings":[{"antipattern":"a"}]}').length, 1);
  });

  it('throws on output that is not a list', () => {
    assert.throws(() => parseFindings('not json'));
    assert.throws(() => parseFindings('{"ok":true}'), /JSON list/);
  });
});

describe('findings for the core', () => {
  it('drops repeats of the same rule, line and snippet', () => {
    assert.equal(dedupe([finding(), finding(), finding({ line: 11 })]).length, 2);
  });

  it("become the core's findings on the artboard, most severe first, with the snippet and column as they come", () => {
    const found = designFindings(
      [
        finding({ antipattern: 'kicker', name: 'Kicker', severity: 'advisory', line: 0, snippet: '' }),
        finding({ snippet: `long  ${'x'.repeat(300)}`, column: 7 }),
        finding({ antipattern: 'broken', name: 'Broken', severity: 'critical', line: 2 }),
        finding({ antipattern: 'odd', severity: 'whatever' })
      ],
      'main',
      'home'
    );
    assert.deepEqual(
      found.map((entry) => [entry.rule, entry.severity, entry.line]),
      [
        ['broken', 'error', 2],
        ['low-contrast', 'warning', 10],
        ['odd', 'warning', 10],
        ['kicker', 'info', undefined]
      ]
    );
    assert.ok(found.every((entry) => entry.file === 'main' && entry.artboard === 'home'));
    const long = `long  ${'x'.repeat(300)}`;
    assert.equal(found[1]?.message, `Low contrast text: ${long}`);
    assert.equal(found[1]?.snippet, long);
    assert.equal(found[1]?.column, 7);
    assert.equal(found[3]?.message, 'Kicker');
  });
});

describe('DesignCheck', () => {
  it("gives the detector the artboard's HTML exactly, so its lines are the core's", async () => {
    const html = '<style>p{font-size:9px}</style>\r\n<h1>Title</h1>\n\n<p>tiny</p>';
    const seen: string[] = [];
    const check = new DesignCheck({
      lookup: lookup(['/fake/detect']),
      run: async (_detector, files) => {
        for (const file of files) seen.push(await readFile(file, 'utf8'));
        return { ok: true, findings: new Map() };
      }
    });
    check.configure('/fake/detect');
    const file = { slug: 'main' } as never;
    assert.deepEqual(await check.check(tmpdir(), [{ file, id: 'home', label: 'main:home', html }]), []);
    assert.deepEqual(seen, [html]);
  });
});

const folder = await mkdtemp(path.join(tmpdir(), 'c4a detector-'));
after(() => rm(folder, { recursive: true, force: true }));

// The fake detectors are Node scripts with a shebang, which Windows cannot spawn without a shell;
// there the detector is `impeccable.exe` and these runs are not reproduced.
describe('runDetector', {
  skip: process.platform === 'win32' && 'shebang scripts do not run on Windows'
}, () => {
  /** A fake detector: a Node script with this body. */
  async function fake(name: string, body: string): Promise<string> {
    const file = path.join(folder, name);
    await writeFile(file, `#!${process.execPath}\n${body}\n`);
    await chmod(file, 0o755);
    return file;
  }

  it('returns the findings by file and passes detect, the files and --json', async () => {
    const detector = await fake(
      'ok',
      `const args = process.argv.slice(2);
if (process.env.IMPECCABLE_LAUNCHER_PROBE !== '1') process.exit(9);
console.log(JSON.stringify([{ antipattern: 'a', name: 'A', severity: 'warning', file: args[1], line: 3, snippet: args.join(' ') }]));
process.exit(2);`
    );
    const file = path.join(folder, 'one.html');
    const result = await runDetector(detector, [file], { cwd: folder });
    assert.ok(result.ok);
    const [entry] = result.findings.get(file) ?? [];
    assert.equal(entry?.snippet, `detect ${file} --json`);
  });

  it('reports bad JSON, other exit codes and a timeout without throwing', async () => {
    const bad = await fake('bad', `console.log('oops'); process.exit(0);`);
    const badResult = await runDetector(bad, ['x.html'], { cwd: folder });
    assert.equal(badResult.ok, false);
    assert.match(badResult.ok ? '' : badResult.error, /bad detector output/);

    const failing = await fake('failing', `console.error('cannot scan'); process.exit(1);`);
    const failed = await runDetector(failing, ['x.html'], { cwd: folder });
    assert.match(failed.ok ? '' : failed.error, /exited with 1: cannot scan/);

    const slow = await fake('slow', 'setTimeout(() => {}, 10000);');
    const started = Date.now();
    const timedOut = await runDetector(slow, ['x.html'], { cwd: folder, timeoutMs: 300 });
    assert.match(timedOut.ok ? '' : timedOut.error, /longer than 300 ms/);
    assert.ok(Date.now() - started < 3000);

    const missing = await runDetector(path.join(folder, 'missing'), ['x.html'], { cwd: folder });
    assert.equal(missing.ok, false);
  });
});
