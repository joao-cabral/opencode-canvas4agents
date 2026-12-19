// Packs the package, installs the tarball in an empty folder and loads every part from there, so
// a missing file in `files` or a broken export fails before a release does.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const directory = await mkdtemp(path.join(tmpdir(), 'opencode canvas4agents package-'));
// Execute npm's JS entrypoint on Windows, avoiding cmd.exe argument splitting and escaping.
const npmCli =
  process.platform === 'win32'
    ? (process.env.PATH ?? '')
        .split(path.delimiter)
        .map((entry) => path.join(entry, 'node_modules/npm/bin/npm-cli.js'))
        .find((entry) => existsSync(entry))
    : undefined;

const run = (args, cwd) =>
  execFileSync(npmCli ? process.execPath : 'npm', npmCli ? [npmCli, ...args] : args, {
    cwd,
    encoding: 'utf8',
    timeout: 600_000,
    maxBuffer: 10 * 1024 * 1024
  });

// The server part runs on the canvas4agents packages, which move together: one exact version.
const manifest = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'));
const core = ['canvas4agents', '@canvas4agents/workspace', '@canvas4agents/studio', '@canvas4agents/mcp'];
const versions = new Set(core.map((name) => manifest.dependencies?.[name]));
assert.equal(versions.size, 1, `Pin ${core.join(', ')} to one version in dependencies`);
assert.match([...versions][0] ?? '', /^\d+\.\d+\.\d+(-[\w.]+)?$/, 'Pin the canvas4agents packages exactly');

try {
  assert.ok(process.platform !== 'win32' || npmCli, 'Cannot locate npm-cli.js on PATH.');
  const result = JSON.parse(
    run(['pack', '--ignore-scripts', '--json', '--pack-destination', directory], root)
  );
  // npm 12 keys pack results by package name; older npm versions return an array.
  const [packed] = Array.isArray(result) ? result : Object.values(result);
  assert.ok(packed);
  const files = packed.files.map((file) => file.path);

  for (const file of [
    'dist/index.js',
    'dist/index.d.ts',
    'dist/rpc.js',
    'dist/rpc.d.ts',
    'gui/plugin.toml',
    'gui/init.js',
    'gui/host.js',
    'gui/notes.js',
    'gui/mentions.js',
    'skills/canvas4agents-design/SKILL.md',
    'skills/canvas4agents-design/references/craft-adapter.md',
    'studio/dist/index.html'
  ]) {
    assert.ok(files.includes(file), `Missing ${file}`);
  }
  for (const file of files) {
    assert.match(
      file,
      /^(dist\/.+|gui\/[^/]+\.(js|toml)|skills\/canvas4agents-design\/(SKILL|references\/[a-z-]+)\.md|studio\/dist\/(index\.html|assets\/[^/]+\.(js|css))|package\.json|README\.md|LICENSE)$/,
      `Unexpected file in the package: ${file}`
    );
  }

  await writeFile(path.join(directory, 'package.json'), JSON.stringify({ private: true, type: 'module' }));
  run(
    [
      'install',
      '--ignore-scripts',
      '--no-audit',
      '--no-fund',
      '--package-lock=false',
      path.join(directory, packed.filename)
    ],
    directory
  );

  await writeFile(
    path.join(directory, 'smoke.mjs'),
    `import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import server from 'opencode-canvas4agents';
import { Canvas } from 'opencode-canvas4agents/rpc';
import { Host } from '@opencode/plugin/host';
assert.equal(server.id, 'canvas4agents');
assert.equal(typeof server.setup, 'function');
assert.ok(Canvas);
const entries = Host.resolve({ directory: fileURLToPath(new URL('./node_modules/opencode-canvas4agents/', import.meta.url)) });
assert.equal(entries.guiError, undefined);
assert.ok(entries.server);
assert.ok(entries.rpc);
assert.equal(entries.gui?.format, 'psychoscript');
const manifest = readFileSync(new URL(entries.gui.manifest), 'utf8');
assert.match(manifest, /^id = "canvas4agents"$/m);
const pkg = JSON.parse(readFileSync(new URL('./node_modules/opencode-canvas4agents/package.json', import.meta.url), 'utf8'));
assert.match(manifest, new RegExp('^contract = "\\\\d+\\\\.\\\\d+"$', 'm'));
assert.ok(pkg.dependencies['@opencode/plugin']);
const skill = readFileSync(new URL('./node_modules/opencode-canvas4agents/skills/canvas4agents-design/SKILL.md', import.meta.url), 'utf8');
assert.match(skill, /^name: canvas4agents-design$/m);
`
  );
  execFileSync(process.execPath, ['smoke.mjs'], { cwd: directory, stdio: 'inherit', timeout: 30_000 });
  console.log(`Verified packed exports: ${packed.filename}`);
} finally {
  await rm(directory, { recursive: true, force: true });
}
