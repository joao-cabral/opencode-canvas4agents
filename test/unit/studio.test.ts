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
import type { StudioState } from '@canvas4agents/studio';
import { type CanvasFile, Workspace } from '@canvas4agents/workspace';
import {
  canvasFor,
  designOf,
  enqueue,
  findingsOf,
  INBOX_LIMIT,
  PANEL_PREFIX,
  panelToken,
  type Runtime,
  runtime,
  STUDIO_ROOT,
  startStudio,
  studioUrl,
  workspaceFor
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
  options: { body?: string | Buffer; origin?: string; host?: string; type?: string } = {}
): Promise<{ status: number; body: string; headers: Record<string, unknown> }> {
  const headers: Record<string, string> = {};
  if (options.origin) headers.origin = options.origin;
  if (options.host) headers.host = options.host;
  if (options.type) headers['content-type'] = options.type;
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
const ownOrigin = own;
/** The panel of the project: every API request of its page goes under this prefix. */
const panel = () => `${PANEL_PREFIX}${panelToken(state, project.key)}`;
/** An API path as the panel's page requests it. */
const api = (pathname: string) => `${panel()}${pathname}`;
const JSON_TYPE = 'application/json';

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
    const inPanel = await call('GET', `${panel()}/?canvas=${project.key}`);
    assert.equal(inPanel.status, 200);
    assert.equal(inPanel.body, page.body);
    const asset = /src="(\/assets\/[^"]+\.js)"/.exec(page.body)?.[1] ?? '';
    const script = await call('GET', asset);
    assert.equal(script.status, 200);
    assert.match(String(script.headers['content-type']), /javascript/);
    assert.equal((await call('GET', '/..%2f..%2fpackage.json')).status, 404);
  });

  it("lists the panel's project with the live hub, at the panel's address", async () => {
    const listed = JSON.parse((await call('GET', api('/api/state'))).body);
    assert.equal(typeof listed.hubPort, 'number');
    assert.deepEqual(
      listed.projects.map((entry: { key: string }) => entry.key),
      [project.key]
    );
    assert.equal(studioUrl(state, project.key), `${state.url}${panel().slice(1)}/?canvas=${project.key}`);
    assert.equal(
      studioUrl(state, project.key, 'main'),
      `${state.url}${panel().slice(1)}/?canvas=${project.key}&file=main`
    );
    assert.equal(studioUrl(state), state.url);
  });

  it("keeps the artboards' images in the person's folder, for the panel's project only", async () => {
    const still = `stills/${'a'.repeat(64)}`;
    const route = api(`/api/canvases/${canvas.key}/${still}`);
    const body = Buffer.from('\x89PNG\r\n\x1a\nimage', 'latin1');
    const put = { body, origin: own(), type: 'image/png' };
    assert.equal((await call('GET', route)).status, 404);
    assert.equal((await call('PUT', `${route}?page=800&height=900`, put)).status, 204);
    const kept = await call('GET', route);
    assert.equal(kept.status, 200);
    assert.equal(kept.headers['content-type'], 'image/png');
    assert.equal(kept.headers['x-height'], '900');
    const folder = path.join(process.env.CANVAS4AGENTS_HOME ?? '', 'cache', 'stills');
    assert.deepEqual(await readdir(folder), [`${'a'.repeat(64)}.still`]);
    const other = await state.workspace.open(path.join(root, 'stills-other')).recent();
    assert.equal((await call('GET', api(`/api/canvases/${other.key}/${still}`))).status, 403);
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
    const listed = JSON.parse((await call('GET', api(`/api/state?project=${project.key}`))).body);
    assert.deepEqual(listed.projects[0].findings, { home: [finding] });
    findingsOf(state).set(project.key, 'main', ['home'], []);
  });

  it('answers the design skills of a project, for the Design menu', async () => {
    designOf(state).configure('off');
    const answer = await call('GET', api(`/api/skills/${project.key}`));
    assert.equal(answer.status, 200);
    const skills = JSON.parse(answer.body);
    assert.equal(typeof skills.impeccable, 'boolean');
    assert.equal(typeof skills.craft, 'boolean');
    assert.equal((await call('GET', api('/api/skills/000000000000'))).status, 403);
  });

  it('refuses changes from other origins and requests for other host names', async () => {
    const body = JSON.stringify({ html: 'x', baseVersion: 'x' });
    const artboard = api(`/api/canvases/${canvas.key}/artboards/home`);
    assert.equal((await call('PUT', artboard, { body, origin: 'https://example.com' })).status, 403);
    assert.equal(
      (await call('POST', api('/api/message'), { body: '{}', origin: 'https://example.com' })).status,
      403
    );
    const port = new URL(state.url ?? '').port;
    assert.equal((await call('GET', api('/api/state'), { host: `rebound.example:${port}` })).status, 421);
    assert.equal(
      (await call('GET', api(`/api/skills/${project.key}`), { host: `rebound.example:${port}` })).status,
      421
    );
    assert.equal((await call('GET', '/', { host: `rebound.example:${port}` })).status, 421);
  });

  it('queues messages from the page itself, one activity at a time', async () => {
    state.inbox.splice(0);
    const post = (body: string) =>
      call('POST', api('/api/message'), { body, origin: own(), type: JSON_TYPE });
    assert.equal((await post('{"type":"artboard"}')).status, 204);
    assert.equal((await post('{"type":"activity"}')).status, 204);
    assert.equal((await post('{"type":"activity"}')).status, 204);
    assert.equal((await post('[1]')).status, 400);
    assert.equal((await post('not json')).status, 400);
    // A form of another site could send a body without this type; the core refuses it.
    assert.equal(
      (await call('POST', api('/api/message'), { body: '{"type":"x"}', origin: own() })).status,
      415
    );
    assert.equal(
      (await call('POST', api('/api/message'), { body: '{"type":"x"}', origin: own(), type: 'text/plain' }))
        .status,
      415
    );
    assert.deepEqual(state.inbox, ['{"type":"artboard"}', '{"type":"activity"}']);
  });

  it('swaps in a new handler when it starts again, keeping its address and its panels', async () => {
    const url = state.url;
    const address = studioUrl(state, project.key);
    await startStudio(state, () => {});
    assert.equal(state.url, url);
    assert.equal(state.http?.listenerCount('request'), 1);
    assert.equal(studioUrl(state, project.key), address);
    assert.equal((await call('GET', api('/api/state'))).status, 200);
  });
});

describe('exports from the Studio (the core routes, as the plugin wires them)', () => {
  const exports = path.join(root, '.canvas4agents', 'exports');
  const save = (
    name: string,
    body: string | Buffer,
    options: { origin?: string; key?: string; type?: string } = {}
  ) =>
    call('POST', api(`/api/exports/${options.key ?? project.key}?name=${encodeURIComponent(name)}`), {
      body,
      origin: options.origin ?? own(),
      type: options.type ?? 'image/png'
    });

  it("save into the project's export folder, never over a file, and list them", async () => {
    const first = await save('home.png', Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    assert.equal(first.status, 201);
    assert.equal(JSON.parse(first.body).path, '.canvas4agents/exports/home.png');
    const second = await save('home.png', 'again');
    assert.equal(JSON.parse(second.body).path, '.canvas4agents/exports/home-2.png');
    assert.deepEqual((await readFile(path.join(exports, 'home.png')))[1], 0x50);
    assert.equal(await readFile(path.join(exports, 'home-2.png'), 'utf8'), 'again');
    const listed = JSON.parse((await call('GET', api(`/api/exports/${project.key}`))).body);
    assert.equal(listed.open, true);
    assert.deepEqual(listed.exports.map((entry: { name: string }) => entry.name).sort(), [
      'home-2.png',
      'home.png'
    ]);
  });

  it('refuse bad names, unknown projects, other origins and other host names', async () => {
    for (const name of ['../escape.png', 'a/b.png', '/tmp/abs.png', '.hidden.png', 'run.sh', 'x..png']) {
      assert.equal((await save(name, 'x')).status, 400, name);
    }
    assert.equal((await save('x.png', 'x', { key: '000000000000' })).status, 403);
    assert.equal((await save('evil.png', 'x', { origin: 'https://example.com' })).status, 403);
    assert.equal((await save('null.png', 'x', { origin: 'null' })).status, 403);
    assert.equal((await save('plain.png', 'x', { type: 'text/plain' })).status, 415);
    assert.equal((await save('none.png', 'x', { type: '' })).status, 415);
    const port = new URL(state.url ?? '').port;
    const rebound = { body: 'x', host: `rebound.example:${port}` };
    assert.equal(
      (await call('POST', api(`/api/exports/${project.key}?name=rebound.png`), rebound)).status,
      421
    );
    assert.equal((await call('GET', api(`/api/exports/${project.key}`), { host: rebound.host })).status, 421);
    const saved = await readdir(exports);
    for (const name of [
      'escape.png',
      'b.png',
      'abs.png',
      '.hidden.png',
      'run.sh',
      'evil.png',
      'null.png',
      'plain.png',
      'none.png'
    ]) {
      assert.ok(!saved.includes(name), name);
    }
    assert.ok(!existsSync(path.join(root, '..', 'escape.png')));
  });

  it('open and reveal only for the Studio page itself', async () => {
    const body = JSON.stringify({ path: '.canvas4agents/exports/missing.png' });
    const ask = (action: string, headers: { origin?: string; type?: string; body?: string }) =>
      call('POST', api(`/api/exports/${project.key}/${action}`), { body, type: JSON_TYPE, ...headers });
    for (const action of ['open', 'reveal']) {
      assert.equal((await ask(action, {})).status, 403, `${action} without Origin`);
      assert.equal((await ask(action, { origin: 'https://example.com' })).status, 403);
      assert.equal((await ask(action, { origin: own(), type: 'text/plain' })).status, 415);
      // Past the checks, the core opens files of the export folder only.
      assert.equal((await ask(action, { origin: own() })).status, 404);
      // A bad body is answered, not left hanging.
      assert.equal((await ask(action, { origin: own(), body: 'not json' })).status, 400);
    }
  });

  it('refuse an export folder that is a link out of the project', {
    skip: process.platform === 'win32' && 'links need rights on Windows'
  }, async () => {
    const elsewhere = await mkdtemp(path.join(tmpdir(), 'c4a elsewhere-'));
    const linked = state.workspace.open(path.join(root, 'linked'));
    await linked.sync(0);
    await mkdir(path.join(root, 'linked', '.canvas4agents'), { recursive: true });
    await symlink(elsewhere, path.join(root, 'linked', '.canvas4agents', 'exports'));
    // Through the linked project's own panel, so the core's link check answers, not the panel's.
    const own = `${PANEL_PREFIX}${panelToken(state, linked.key)}/api/exports/${linked.key}`;
    try {
      assert.equal(
        (await call('POST', `${own}?name=x.png`, { body: 'x', origin: ownOrigin(), type: 'image/png' }))
          .status,
        403
      );
      assert.equal((await call('GET', own)).status, 403);
      assert.deepEqual(await readdir(elsewhere), []);
    } finally {
      await rm(elsewhere, { recursive: true, force: true });
    }
  });
});

describe('Save as… from the Studio (the core route, as the plugin wires it)', () => {
  const saveAs = (name: string, options: { origin?: string; key?: string } = {}) =>
    call('POST', api(`/api/exports/${options.key ?? project.key}/save-as?name=${encodeURIComponent(name)}`), {
      body: 'png',
      origin: options.origin ?? own(),
      type: 'image/png'
    });
  /** What the fake dialog was asked, and what it answers next. */
  const asked: string[] = [];
  let answer: { canceled: true } | { path: string; tool: 'osascript' } = { canceled: true };

  before(() =>
    startStudio(state, () => {}, {
      saveDialog: async (request) => {
        asked.push(request.name);
        return answer;
      }
    })
  );
  after(() => startStudio(state, () => {}));

  it('writes nothing when the person cancels the dialog, and says so', async () => {
    answer = { canceled: true };
    const canceled = await saveAs('cancel.png');
    assert.equal(canceled.status, 200);
    assert.equal(JSON.parse(canceled.body).status, 'canceled');
    assert.deepEqual(asked, ['cancel.png']);
  });

  it('writes where the dialog answered and lists it with the exports', async () => {
    const elsewhere = await mkdtemp(path.join(tmpdir(), 'c4a save as-'));
    try {
      answer = { path: path.join(elsewhere, 'chosen.png'), tool: 'osascript' };
      const saved = await saveAs('home.png');
      assert.equal(saved.status, 200);
      const body = JSON.parse(saved.body);
      assert.equal(body.status, 'saved');
      assert.equal(body.export.path, path.join(elsewhere, 'chosen.png'));
      assert.equal(await readFile(path.join(elsewhere, 'chosen.png'), 'utf8'), 'png');
      const listed = JSON.parse((await call('GET', api(`/api/exports/${project.key}`))).body);
      assert.ok(listed.exports.some((entry: { path: string }) => entry.path === body.export.path));
    } finally {
      await rm(elsewhere, { recursive: true, force: true });
    }
  });

  it("refuses another project's key and other origins before any dialog", async () => {
    asked.splice(0);
    assert.equal((await saveAs('x.png', { key: '000000000000' })).status, 403);
    const other = state.workspace.open(path.join(root, 'save-as-other'));
    await other.sync(0);
    assert.equal((await saveAs('x.png', { key: other.key })).status, 403);
    assert.equal((await saveAs('x.png', { origin: 'https://example.com' })).status, 403);
    assert.equal((await saveAs('../x.png')).status, 400);
    assert.deepEqual(asked, []);
  });
});

describe('panels: one project per panel address', () => {
  const otherRoot = path.join(root, 'other');
  const other = state.workspace.open(otherRoot);
  /** The other project's file "Main", whose key the routes of files take. */
  let otherFile: CanvasFile;

  before(async () => {
    otherFile = await other.recent();
    await otherFile.create([{ name: 'Secret', html: '<h1>secret</h1>' }]);
  });

  it("lists only the panel's project, and refuses another one asked by key", async () => {
    const listed = JSON.parse((await call('GET', api('/api/state'))).body);
    assert.deepEqual(
      listed.projects.map((entry: { key: string }) => entry.key),
      [project.key]
    );
    assert.equal((await call('GET', api(`/api/state?project=${other.key}`))).status, 403);
    assert.equal((await call('GET', api(`/api/state?project=${other.key}&scope=project`))).status, 403);
    // The other panel reaches its own project, and only it.
    const theirs = `${PANEL_PREFIX}${panelToken(state, other.key)}`;
    const shown = JSON.parse((await call('GET', `${theirs}/api/state?scope=project`)).body);
    assert.deepEqual(
      shown.projects.map((entry: { key: string }) => entry.key),
      [other.key]
    );
    assert.equal((await call('GET', `${theirs}/api/state?project=${project.key}`)).status, 403);
  });

  it("refuses every route of another project's or file's key", async () => {
    const json = { origin: own(), type: JSON_TYPE };
    const routes: [string, string, { body?: string; origin?: string; type?: string }][] = [
      ['GET', `/api/canvases/${other.key}/files`, {}],
      ['POST', `/api/canvases/${other.key}/files`, { ...json, body: '{"name":"X"}' }],
      ['POST', `/api/canvases/${other.key}/open`, { ...json, body: '{"file":"main"}' }],
      ['GET', `/api/canvases/${other.key}/components`, {}],
      ['GET', `/api/canvases/${other.key}/activity`, {}],
      ['POST', `/api/canvases/${other.key}/stop`, { ...json, body: '{}' }],
      ['GET', `/api/canvases/${otherFile.key}/artboards/secret`, {}],
      [
        'PUT',
        `/api/canvases/${otherFile.key}/artboards/secret`,
        { ...json, body: '{"html":"x","baseVersion":"x"}' }
      ],
      ['DELETE', `/api/canvases/${otherFile.key}/artboards/secret`, { origin: own() }],
      ['POST', `/api/canvases/${otherFile.key}/artboards`, { ...json, body: '{"name":"X"}' }],
      ['GET', `/api/canvases/${otherFile.key}/comments`, {}],
      ['PUT', `/api/canvases/${otherFile.key}/comments`, { ...json, body: '{"comments":[]}' }],
      ['POST', `/api/canvases/${otherFile.key}/keep`, { ...json, body: '{"id":"secret"}' }],
      ['POST', `/api/canvases/${otherFile.key}/restore`, { ...json, body: '{"trash":"x"}' }],
      ['POST', `/api/canvases/${otherFile.key}/arrange`, { ...json, body: '{"moves":[],"baseVersion":"x"}' }],
      ['GET', `/api/exports/${other.key}`, {}],
      ['POST', `/api/exports/${other.key}?name=x.png`, { origin: own(), type: 'image/png', body: 'x' }],
      [
        'POST',
        `/api/exports/${other.key}/open`,
        { ...json, body: '{"path":".canvas4agents/exports/x.png"}' }
      ],
      [
        'POST',
        `/api/exports/${other.key}/reveal`,
        { ...json, body: '{"path":".canvas4agents/exports/x.png"}' }
      ],
      ['GET', `/api/skills/${other.key}`, {}],
      ['POST', '/api/message', { ...json, body: JSON.stringify({ type: 'artboard', project: other.key }) }]
    ];
    state.inbox.splice(0);
    for (const [method, pathname, options] of routes) {
      assert.equal((await call(method, api(pathname), options)).status, 403, `${method} ${pathname}`);
    }
    assert.deepEqual(state.inbox, []);
    assert.equal(await otherFile.read('secret').then((artboard) => artboard?.html), '<h1>secret</h1>');
    // Its own project's routes still answer.
    assert.equal((await call('GET', api(`/api/canvases/${canvas.key}/comments`))).status, 200);
  });

  it('refuses requests outside a panel, and unknown panels', async () => {
    for (const pathname of [
      '/api/state',
      `/api/state?project=${project.key}`,
      `/api/canvases/${canvas.key}/comments`,
      `/api/skills/${project.key}`,
      `/p/${'x'.repeat(24)}/api/state`,
      `/p/${'x'.repeat(24)}/`
    ]) {
      assert.equal((await call('GET', pathname)).status, 403, pathname);
    }
    const message = { body: '{"type":"artboard"}', origin: own(), type: JSON_TYPE };
    assert.equal((await call('POST', '/api/message', message)).status, 403);
    // The page's files are no secret.
    assert.equal((await call('GET', '/favicon.ico')).status, 404);
  });

  it('gives each project one token that a rebuilt runtime keeps', () => {
    const token = panelToken(state, project.key);
    assert.match(token, /^[A-Za-z0-9_-]{24}$/);
    assert.equal(panelToken(state, project.key), token);
    assert.notEqual(panelToken(state, other.key), token);
    const key = Symbol.for('opencode-canvas4agents');
    const scope = globalThis as Record<symbol, unknown>;
    const saved = scope[key];
    try {
      scope[key] = { workspace: { stale: true }, inbox: [], panels: new Map([[token, project.key]]) };
      assert.equal(panelToken(runtime('designs'), project.key), token);
    } finally {
      scope[key] = saved;
    }
  });

  it('reaches every project outside panels when started unscoped (pnpm studio)', async () => {
    await startStudio(state, () => {}, { unscoped: true });
    try {
      const listed = JSON.parse((await call('GET', '/api/state')).body);
      assert.deepEqual(
        listed.projects.map((entry: { key: string }) => entry.key).sort(),
        [project.key, other.key].sort()
      );
      // A panel stays on its project.
      assert.equal((await call('GET', api(`/api/state?project=${other.key}`))).status, 403);
    } finally {
      await startStudio(state, () => {});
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

describe('where the canvas is', () => {
  const html = '<h1>x</h1>';

  it('is out of the project for a new one, and stays where the plugin kept it before', async () => {
    const fresh = workspaceFor().open(path.join(root, 'fresh'));
    await (await fresh.recent()).create([{ name: 'Home', html }]);
    assert.equal(fresh.place.kind, 'computer');
    assert.ok(!existsSync(path.join(fresh.directory, '.opencode')));

    const directory = path.join(root, 'earlier');
    const before = new Workspace({ folder: '.opencode/designs' }).open(directory);
    await (await before.recent()).create([{ name: 'Home', html }]);
    assert.equal(workspaceFor().open(directory).root, path.join(directory, '.opencode/designs'));
  });

  it('is the designs folder when the person chose one', () => {
    const chosen = workspaceFor('design').open(path.join(root, 'chosen'));
    assert.equal(chosen.root, path.join(root, 'chosen', 'design'));
    assert.equal(chosen.place.other, undefined);
  });

  it('moves from the panel, which keeps showing it', async () => {
    const local: Runtime = { workspace: workspaceFor(), inbox: [] };
    const directory = path.join(root, 'moved');
    const before = new Workspace({ folder: '.opencode/designs' }).open(directory);
    await (await before.recent()).create([{ name: 'Home', html }]);
    const moved = local.workspace.open(directory);
    await startStudio(local, () => {});
    const at = (pathname: string) => new URL(`p/${panelToken(local, moved.key)}${pathname}`, local.url);
    try {
      const answer = await fetch(at(`/api/canvases/${moved.key}/place`), {
        method: 'POST',
        headers: { origin: at('/').origin, 'content-type': JSON_TYPE },
        body: '{"to":"computer"}'
      });
      assert.equal(answer.status, 200);
      const [shown] = ((await (await fetch(at('/api/state'))).json()) as StudioState).projects;
      assert.equal(shown?.place?.kind, 'computer');
      assert.deepEqual(
        shown?.artboards.map(({ name }) => name),
        ['Home']
      );
      assert.ok(!existsSync(path.join(directory, '.opencode/designs')));
    } finally {
      await local.hub?.close();
      local.http?.closeAllConnections();
      await new Promise((resolve) => local.http?.close(resolve));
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
