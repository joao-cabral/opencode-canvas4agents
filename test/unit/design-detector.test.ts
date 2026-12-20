import assert from 'node:assert/strict';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import {
  dedupe,
  type Finding,
  findDetector,
  formatFindings,
  groupFindings,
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
        { name: 'no rule' },
        'text',
        { antipattern: 'x', line: 'nine' }
      ])
    );
    assert.deepEqual(parsed, [
      { antipattern: 'low-contrast', name: 'Low contrast', severity: 'warning', file: '/a.html', line: 3 },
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

describe('grouping and formatting', () => {
  it('drops repeats of the same rule, line and snippet', () => {
    assert.equal(dedupe([finding(), finding(), finding({ line: 11 })]).length, 2);
  });

  it('groups by rule, most severe and most frequent first, with sorted lines', () => {
    const groups = groupFindings([
      finding({ antipattern: 'small', name: 'Small text', line: 9 }),
      finding({ antipattern: 'small', name: 'Small text', line: 4 }),
      finding({ antipattern: 'kicker', name: 'Kicker', severity: 'advisory', line: 0 }),
      finding({ antipattern: 'broken', name: 'Broken', severity: 'error', line: 2 }),
      finding()
    ]);
    assert.deepEqual(
      groups.map((group) => [group.antipattern, group.count, group.lines]),
      [
        ['broken', 1, [2]],
        ['small', 2, [4, 9]],
        ['low-contrast', 1, [10]],
        ['kicker', 1, []]
      ]
    );
  });

  it('formats one line per group, trims snippets and caps the groups', () => {
    const lines = formatFindings(
      [
        ...[1, 2, 3, 4, 5, 6, 7].map((line) => finding({ antipattern: 'small', name: 'Small text', line })),
        finding({ snippet: `long ${'x'.repeat(300)}` })
      ],
      8
    );
    assert.equal(lines[0], '[warning] Small text (small) ×7, lines 1, 2, 3, 4, 5…: 2.9:1 (need 4.5:1)');
    assert.ok((lines[1]?.length ?? 0) < 200);
    assert.match(lines[1] ?? '', /^\[warning\] Low contrast text \(low-contrast\), line 10: long x+…$/);
    const many = formatFindings(
      Array.from({ length: 10 }, (_, index) => finding({ antipattern: `rule-${index}` })),
      8
    );
    assert.equal(many.length, 9);
    assert.equal(many.at(-1), '…and 2 more kinds');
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
