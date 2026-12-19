// The plugin's side of the Studio server: the routes of @canvas4agents/studio are tested in the
// core; here, how the plugin wires them (address, host and origin checks, the window's queue) and
// its own routes and runtime.
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { type CanvasFile, Workspace } from '@canvas4agents/workspace';
import {
  canvasFor,
  designKey,
  designOf,
  enqueue,
  INBOX_LIMIT,
  isShown,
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
  options: { body?: string; origin?: string; host?: string } = {}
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
      listed.canvases.map((entry: { key: string }) => entry.key),
      [project.key]
    );
    assert.equal(studioUrl(state, project.key), `${state.url}?canvas=${project.key}`);
    assert.equal(studioUrl(state, project.key, 'main'), `${state.url}?canvas=${project.key}&file=main`);
  });

  it('notes the project the Studio asks for, which its live session shows', async () => {
    const other = state.workspace.open(path.join(root, 'other'));
    await call('GET', `/api/state?canvas=${other.key}`);
    assert.equal(state.shown, other.key);
    await call('GET', '/api/state');
    assert.equal(state.shown, other.key);
    await call('GET', `/api/state?canvas=${project.key}`);
    assert.equal(state.shown, project.key);
    // Shown only while the Studio is connected to the hub.
    assert.equal(isShown(state, project), false);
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

  it('answers the Design menu: names, design skills and the latest findings', async () => {
    designOf(state).configure('off');
    const answer = await call('GET', `/api/design/${canvas.key}`);
    assert.equal(answer.status, 200);
    const design = JSON.parse(answer.body);
    assert.equal(design.project, project.name);
    assert.deepEqual(design.names, { home: 'Home' });
    assert.deepEqual(design.checks, {});
    assert.equal(typeof design.impeccable, 'boolean');
    assert.equal(typeof design.craft, 'boolean');
    assert.equal(designKey(canvas, 'home'), `${canvas.key}:home`);
    assert.equal((await call('GET', '/api/design/000000000000')).status, 404);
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
      (await call('GET', `/api/design/${canvas.key}`, { host: `rebound.example:${port}` })).status,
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

describe('runtime', () => {
  it('rebuilds what a previous load of the code left, keeping the inbox', () => {
    const key = Symbol.for('opencode-canvas4agents');
    const scope = globalThis as Record<symbol, unknown>;
    const saved = scope[key];
    try {
      scope[key] = { workspace: { stale: true }, inbox: ['kept'], drafts: {}, activity: {}, design: {} };
      const fresh = runtime('designs');
      assert.ok(fresh.workspace instanceof Workspace);
      assert.equal(fresh.workspace.folder, 'designs');
      assert.deepEqual(fresh.inbox, ['kept']);
      assert.equal(fresh.drafts, undefined);
      assert.equal(fresh.activity, undefined);
      assert.equal(fresh.design, undefined);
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
