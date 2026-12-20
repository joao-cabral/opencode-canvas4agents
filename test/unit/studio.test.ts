// The plugin's side of the Studio server: the routes of @canvas4agents/studio are tested in the
// core; here, how the plugin wires them (address, host and origin checks, the window's queue) and
// its own routes and runtime.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readdir, readFile, rm, symlink } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { type CanvasFile, Workspace } from '@canvas4agents/workspace';
import {
  canvasFor,
  designOf,
  EXPORT_LIMIT,
  enqueue,
  exportFileName,
  findingsOf,
  INBOX_LIMIT,
  type Runtime,
  runtime,
  STUDIO_ROOT,
  startStudio,
  studioUrl
} from '../../src/studio.js';

const root = await mkdtemp(path.join(tmpdir(), 'c4a studio-'));
const state: Runtime = { workspace: new Workspace({ folder: 'designs' }), inbox: [] };
const project = state.workspace.open(root);
/** The file "Main" of the project, where the artboards of these tests live. */
let canvas: CanvasFile;

/** A request to the studio, returning status, headers and body. */
function call(
  method: string,
  pathname: string,
  options: { body?: string | Buffer; origin?: string; host?: string } = {}
): Promise<{ status: number; body: string; headers: Record<string, unknown> }> {
  const headers: Record<string, string> = {};
  if (options.origin) headers.origin = options.origin;
  if (options.host) headers.host = options.host;
  return new Promise((resolve, reject) => {
    const req = request(new URL(pathname, state.url), { method, headers }, (res) => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        text += chunk;
      });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, body: text, headers: res.headers }));
    });
    req.on('error', reject);
    req.end(options.body);
  });
}

const own = () => `http://${new URL(state.url ?? '').host}`;

before(async () => {
  await startStudio(state, () => {});
  canvas = await project.recent();
  await canvas.create([{ name: 'Home', html: '<h1>home</h1>' }]);
});
after(async () => {
  await state.hub?.close();
  await new Promise((resolve) => state.http?.close(resolve));
  await rm(root, { recursive: true, force: true });
});

describe('studio server', () => {
  it('serves the built page and its assets', {
    skip: !existsSync(STUDIO_ROOT) && 'run pnpm build first'
  }, async () => {
    assert.match(state.url ?? '', /^http:\/\/127\.0\.0\.1:\d+\/$/);
    const page = await call('GET', '/');
    assert.equal(page.status, 200);
    assert.match(page.body, /canvas4agents studio/);
    const asset = /src="(\/assets\/[^"]+\.js)"/.exec(page.body)?.[1] ?? '';
    const script = await call('GET', asset);
    assert.equal(script.status, 200);
    assert.match(String(script.headers['content-type']), /javascript/);
    assert.equal((await call('GET', '/..%2f..%2fpackage.json')).status, 404);
  });

  it('lists the projects of the workspace with the live hub', async () => {
    const listed = JSON.parse((await call('GET', '/api/state')).body);
    assert.equal(typeof listed.hubPort, 'number');
    assert.deepEqual(
      listed.projects.map((entry: { key: string }) => entry.key),
      [project.key]
    );
    assert.equal(studioUrl(state, project.key), `${state.url}?canvas=${project.key}`);
    assert.equal(studioUrl(state, project.key, 'main'), `${state.url}?canvas=${project.key}&file=main`);
  });

  it("shows the session folder's canvas, else the one with artboards that changed last", async () => {
    const fallback = state.workspace.open(path.join(root, 'fallback'));
    const folder = path.join(root, 'session');
    assert.equal((await canvasFor(state, folder, fallback)).key, state.workspace.open(folder).key);
    assert.equal((await canvasFor(state, undefined, fallback)).key, project.key);
    assert.equal((await canvasFor(state, 'relative/folder', fallback)).key, project.key);
    const empty = { workspace: new Workspace({ folder: 'designs' }), inbox: [] };
    assert.equal((await canvasFor(empty, undefined, fallback)).key, fallback.key);
  });

  it("gives the Studio each artboard's latest design-check findings", async () => {
    const finding = {
      file: 'main',
      artboard: 'home',
      rule: 'small-text',
      severity: 'warning' as const,
      message: 'Small text',
      nodeId: '0'
    };
    findingsOf(state).set(project.key, 'main', ['home'], [finding]);
    const listed = JSON.parse((await call('GET', `/api/state?project=${project.key}`)).body);
    assert.deepEqual(listed.projects[0].findings, { home: [finding] });
    findingsOf(state).set(project.key, 'main', ['home'], []);
  });

  it('answers the design skills of a project, for the Design menu', async () => {
    designOf(state).configure('off');
    const answer = await call('GET', `/api/skills/${project.key}`);
    assert.equal(answer.status, 200);
    const skills = JSON.parse(answer.body);
    assert.equal(typeof skills.impeccable, 'boolean');
    assert.equal(typeof skills.craft, 'boolean');
    assert.equal((await call('GET', '/api/skills/000000000000')).status, 404);
  });

  it('refuses changes from other origins and requests for other host names', async () => {
    const body = JSON.stringify({ html: 'x', baseVersion: 'x' });
    const artboard = `/api/canvases/${canvas.key}/artboards/home`;
    assert.equal((await call('PUT', artboard, { body, origin: 'https://example.com' })).status, 403);
    assert.equal(
      (await call('POST', '/api/message', { body: '{}', origin: 'https://example.com' })).status,
      403
    );
    assert.equal(
      (await call('POST', '/api/debug', { body: '[]', origin: 'https://example.com' })).status,
      403
    );
    const port = new URL(state.url ?? '').port;
    assert.equal((await call('GET', '/api/state', { host: `rebound.example:${port}` })).status, 421);
    assert.equal(
      (await call('GET', `/api/skills/${project.key}`, { host: `rebound.example:${port}` })).status,
      421
    );
  });

  it('queues messages from the page itself, one activity at a time', async () => {
    state.inbox.splice(0);
    const post = (body: string) => call('POST', '/api/message', { body, origin: own() });
    assert.equal((await post('{"type":"artboard"}')).status, 204);
    assert.equal((await post('{"type":"activity"}')).status, 204);
    assert.equal((await post('{"type":"activity"}')).status, 204);
    assert.equal((await post('[1]')).status, 400);
    assert.equal((await post('not json')).status, 400);
    assert.deepEqual(state.inbox, ['{"type":"artboard"}', '{"type":"activity"}']);
  });

  it('swaps in a new handler when it starts again, keeping its address', async () => {
    const url = state.url;
    await startStudio(state, () => {});
    assert.equal(state.url, url);
    assert.equal(state.http?.listenerCount('request'), 1);
  });
});

describe('exports from the Studio', () => {
  const exports = path.join(root, '.canvas4agents', 'exports');
  const save = (name: string, body: string | Buffer, options: { origin?: string; key?: string } = {}) =>
    call('POST', `/api/exports/${options.key ?? project.key}?name=${encodeURIComponent(name)}`, {
      body,
      origin: options.origin ?? own()
    });

  it('take base names with an export extension only', () => {
    for (const name of [
      'home.png',
      'home@2x.png',
      'Home Page 2x.PNG',
      'main.zip',
      'a_b-c.html',
      'x.svg',
      'deck.pdf'
    ]) {
      assert.equal(exportFileName(name), name);
    }
    for (const name of [
      '../x.png',
      'a/b.png',
      'a\\b.png',
      '.hidden.png',
      '@2x.png',
      'x.exe',
      'x.png.sh',
      'x',
      'x..png',
      ' x.png',
      `${'a'.repeat(120)}.png`,
      'x\u0000.png',
      null
    ]) {
      assert.equal(exportFileName(name), undefined, String(name));
    }
  });

  it("save into the project's export folder, never over a file, and say where", async () => {
    const first = await save('home.png', Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    assert.equal(first.status, 201);
    assert.deepEqual(JSON.parse(first.body), { path: '.canvas4agents/exports/home.png' });
    const second = await save('home.png', 'again');
    assert.deepEqual(JSON.parse(second.body), { path: '.canvas4agents/exports/home-2.png' });
    assert.deepEqual((await readFile(path.join(exports, 'home.png')))[1], 0x50);
    assert.equal(await readFile(path.join(exports, 'home-2.png'), 'utf8'), 'again');
  });

  it('refuse bad names, unknown projects, other origins and files past the size cap', async () => {
    assert.equal((await save('../escape.png', 'x')).status, 400);
    assert.equal((await save('run.sh', 'x')).status, 400);
    assert.equal((await save('x.png', 'x', { key: '000000000000' })).status, 404);
    assert.equal((await call('POST', `/api/exports/not-a-key?name=x.png`, { body: 'x' })).status, 404);
    assert.equal((await save('evil.png', 'x', { origin: 'https://example.com' })).status, 403);
    const port = new URL(state.url ?? '').port;
    const rebound = await call('POST', `/api/exports/${project.key}?name=rebound.png`, {
      body: 'x',
      host: `rebound.example:${port}`
    });
    assert.equal(rebound.status, 421);
    assert.equal((await save('big.pdf', Buffer.alloc(EXPORT_LIMIT + 1))).status, 413);
    const saved = await readdir(exports);
    for (const name of ['escape.png', 'run.sh', 'x.png', 'evil.png', 'rebound.png', 'big.pdf']) {
      assert.ok(!saved.includes(name), name);
    }
    assert.ok(!existsSync(path.join(root, '..', 'escape.png')));
  });

  it('refuse an export folder that is a link out of the project', {
    skip: process.platform === 'win32' && 'links need rights on Windows'
  }, async () => {
    const elsewhere = await mkdtemp(path.join(tmpdir(), 'c4a elsewhere-'));
    const linked = state.workspace.open(path.join(root, 'linked'));
    await linked.sync(0);
    await mkdir(path.join(root, 'linked', '.canvas4agents'), { recursive: true });
    await symlink(elsewhere, path.join(root, 'linked', '.canvas4agents', 'exports'));
    try {
      assert.equal((await save('x.png', 'x', { key: linked.key })).status, 403);
      assert.deepEqual(await readdir(elsewhere), []);
    } finally {
      await rm(elsewhere, { recursive: true, force: true });
    }
  });
});

describe('runtime', () => {
  it('rebuilds what a previous load of the code left, keeping the inbox', () => {
    const key = Symbol.for('opencode-canvas4agents');
    const scope = globalThis as Record<symbol, unknown>;
    const saved = scope[key];
    try {
      scope[key] = {
        workspace: { stale: true },
        inbox: ['kept'],
        drafts: {},
        activity: {},
        design: {},
        findings: {}
      };
      const fresh = runtime('designs');
      assert.ok(fresh.workspace instanceof Workspace);
      assert.equal(fresh.workspace.folder, 'designs');
      assert.deepEqual(fresh.inbox, ['kept']);
      assert.equal(fresh.drafts, undefined);
      assert.equal(fresh.activity, undefined);
      assert.equal(fresh.design, undefined);
      assert.equal(fresh.findings, undefined);
    } finally {
      scope[key] = saved;
    }
  });
});

describe('enqueue', () => {
  it('drops the oldest messages past the limit', () => {
    const local: Runtime = { workspace: new Workspace(), inbox: [] };
    for (let index = 0; index < INBOX_LIMIT + 5; index++) enqueue(local, String(index));
    assert.equal(local.inbox.length, INBOX_LIMIT);
    assert.equal(local.inbox[0], '5');
  });
});
