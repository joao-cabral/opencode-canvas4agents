import { type ChildProcess, spawn } from 'node:child_process';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { TESTED_UP_TO } from '../../src/host/compat.js';

/**
 * The OpenCode CLI under test: `OPENCODE_BIN` when set, else `opencode` on PATH. CI installs the
 * pinned `@opencode/cli` and sets `OPENCODE_BIN`.
 */
export const OPENCODE_BIN = process.env.OPENCODE_BIN || 'opencode';

/** Which CLI the harness ran and how to point it at the pinned version, for failure messages. */
export function cliAdvice(problem: string): string {
  const which = process.env.OPENCODE_BIN
    ? `OPENCODE_BIN (${OPENCODE_BIN})`
    : '`opencode` on PATH (OPENCODE_BIN is not set)';
  const v = TESTED_UP_TO;
  return [
    `${which} ${problem}. The contract tests need the OpenCode ${v} CLI, the @opencode/plugin pin. Either:`,
    `- set OPENCODE_BIN to the CLI bundled with OpenCode Desktop while it is on ${v} (on macOS: ~/Library/Application Support/<app folder>/cli/${v}-<arch>-<build>/opencode-cli);`,
    `- or install it from npm: npm install --prefix <folder> @opencode/cli@${v}, then set OPENCODE_BIN=<folder>/node_modules/@opencode/cli/bin/opencode.exe;`,
    `- or leave OPENCODE_BIN unset with \`opencode\` ${v} on PATH (\`opencode --version\`).`
  ].join('\n');
}

/** This package's root, loaded by the host as a local plugin through its exports. */
export const PACKAGE_ROOT = fileURLToPath(new URL('../../', import.meta.url));

export interface Host {
  readonly url: string;
  readonly project: string;
  /** The `authorization` header the server expects (basic auth with its password). */
  readonly authorization: string;
  /** Sends a request with the server's basic auth and returns status and parsed JSON (or text). */
  // biome-ignore lint/suspicious/noExplicitAny: tests assert on the host's JSON as it comes.
  request(method: string, pathname: string, body?: unknown): Promise<{ status: number; json: any }>;
  close(): Promise<void>;
}

/**
 * Starts `opencode serve` on a free loopback port with its own config, data, state and cache
 * folders, so nothing of the user's OpenCode is read or written. The project folder's config
 * loads this package as a plugin, plus `config` (such as a model provider).
 */
export async function startHost(config: Record<string, unknown> = {}): Promise<Host> {
  const root = await mkdtemp(path.join(tmpdir(), 'c4a contract-'));
  const project = path.join(root, 'project');
  await mkdir(path.join(project, '.opencode'), { recursive: true });
  await writeFile(
    path.join(project, '.opencode', 'opencode.json'),
    JSON.stringify({ $schema: 'https://opencode.ai/config.json', plugins: [PACKAGE_ROOT], ...config })
  );

  const child = spawn(OPENCODE_BIN, ['serve', '--hostname', '127.0.0.1', '--port', '0'], {
    cwd: project,
    env: {
      ...process.env,
      // Skills the user installed (~/.agents/skills, ~/.claude/skills) would win over the plugin's.
      HOME: root,
      USERPROFILE: root,
      CANVAS4AGENTS_HOME: path.join(root, 'canvases'),
      XDG_CONFIG_HOME: path.join(root, 'config'),
      XDG_DATA_HOME: path.join(root, 'data'),
      XDG_STATE_HOME: path.join(root, 'state'),
      XDG_CACHE_HOME: path.join(root, 'cache')
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  const { url, password } = await readStartup(child);
  const auth = `Basic ${Buffer.from(`opencode:${password}`).toString('base64')}`;

  return {
    url,
    project,
    authorization: auth,
    async request(method, pathname, body) {
      const init: RequestInit = {
        method,
        headers: { authorization: auth, 'content-type': 'application/json' }
      };
      if (body !== undefined) init.body = JSON.stringify(body);
      const res = await fetch(new URL(pathname, url), init);
      const text = await res.text();
      let json: unknown = text;
      try {
        json = JSON.parse(text);
      } catch {}
      return { status: res.status, json };
    },
    async close() {
      child.kill();
      await new Promise((resolve) => child.once('exit', resolve));
      await rm(root, { recursive: true, force: true });
    }
  };
}

/**
 * The address and password the server prints when it starts: `server listening on <url>` and
 * `server password <password>`.
 */
function readStartup(child: ChildProcess): Promise<{ url: string; password: string }> {
  return new Promise((resolve, reject) => {
    let output = '';
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error(`opencode serve did not start:\n${output}`));
    }, 60_000);
    const read = (chunk: Buffer) => {
      output += chunk.toString('utf8');
      const url = /server listening on (http:\/\/\S+)/.exec(output)?.[1];
      const password = /server password (\S+)/.exec(output)?.[1];
      if (url && password) {
        clearTimeout(timer);
        resolve({ url: url.endsWith('/') ? url : `${url}/`, password });
      }
    };
    child.stdout?.on('data', read);
    child.stderr?.on('data', read);
    child.once('error', (error) => {
      clearTimeout(timer);
      const missing = (error as NodeJS.ErrnoException).code === 'ENOENT';
      reject(missing ? new Error(cliAdvice('was not found'), { cause: error }) : error);
    });
    child.once('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`opencode serve exited with ${code}:\n${output}`));
    });
  });
}

/** Calls `check` until it returns a value or `timeout` ms pass. */
export async function eventually<T>(check: () => Promise<T | undefined>, timeout = 30_000): Promise<T> {
  const end = Date.now() + timeout;
  for (;;) {
    const value = await check();
    if (value !== undefined) return value;
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}
