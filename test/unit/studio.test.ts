import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { contentVersion } from 'canvas4agents/agent';
import type { Canvas } from '../../src/canvas.js';
import { Canvases } from '../../src/project.js';
import {
  canvasFor,
  enqueue,
  INBOX_LIMIT,
  type Runtime,
  runtime,
  STUDIO_ROOT,
  startStudio,
  studioUrl
} from '../../src/studio.js';

const root = await mkdtemp(path.join(tmpdir(), 'c4a studio-'));
const state: Runtime = { canvases: new Canvases('designs'), inbox: [] };
const project = state.canvases.open(root);
/** The file "Main" of the project, where the artboards of these tests live. */
let canvas: Canvas;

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
const artboardPath = (id: string) => `/api/canvases/${canvas.key}/artboards/${encodeURIComponent(id)}`;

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

  it('lists the canvases with artboards, and an empty one only when the page shows it', async () => {
    const empty = state.canvases.open(path.join(root, 'empty'));
    const keys = (body: string) => JSON.parse(body).canvases.map((entry: { key: string }) => entry.key);
    const listed = JSON.parse((await call('GET', '/api/state')).body);
    assert.equal(typeof listed.hubPort, 'number');
    assert.deepEqual(keys(JSON.stringify(listed)), [project.key]);
    assert.deepEqual(listed.canvases[0].file, { key: canvas.key, slug: 'main', name: 'Main' });
    assert.deepEqual(listed.canvases[0].files, [{ key: canvas.key, slug: 'main', name: 'Main', count: 1 }]);
    assert.equal(listed.canvases[0].artboards[0].id, 'home');
    assert.equal(listed.canvases[0].artboards[0].version, contentVersion('<h1>home</h1>'));
    const shown = await call('GET', `/api/state?canvas=${empty.key}`);
    assert.deepEqual(keys(shown.body).sort(), [project.key, empty.key].sort());
    assert.equal(studioUrl(state, project.key), `${state.url}?canvas=${project.key}`);
    assert.equal(studioUrl(state, project.key, 'main'), `${state.url}?canvas=${project.key}&file=main`);
  });

  it("shows the session folder's canvas, else the one with artboards that changed last", async () => {
    const fallback = state.canvases.open(path.join(root, 'fallback'));
    const folder = path.join(root, 'session');
    assert.equal((await canvasFor(state, folder, fallback)).key, state.canvases.open(folder).key);
    assert.equal((await canvasFor(state, undefined, fallback)).key, project.key);
    assert.equal((await canvasFor(state, 'relative/folder', fallback)).key, project.key);
    const other = new Canvases('designs');
    assert.equal((await canvasFor({ canvases: other, inbox: [] }, undefined, fallback)).key, fallback.key);
  });

  it('serves an artboard as plain text with its version', async () => {
    const res = await call('GET', artboardPath('home'));
    assert.equal(res.body, '<h1>home</h1>');
    assert.match(String(res.headers['content-type']), /^text\/plain/);
    assert.equal(res.headers['x-version'], contentVersion('<h1>home</h1>'));
    assert.equal((await call('GET', artboardPath('missing'))).status, 404);
    assert.equal((await call('GET', artboardPath('../home'))).status, 404);
  });

  it('saves hand edits at the version the page had, and answers a conflict with the file', async () => {
    const base = contentVersion('<h1>home</h1>');
    const save = (html: string, baseVersion: string, seen: string[] = []) =>
      call('PUT', artboardPath('home'), { body: JSON.stringify({ html, baseVersion, seen }), origin: own() });

    const saved = await save('<h1>edited</h1>', base);
    assert.equal(saved.status, 200);
    assert.equal(JSON.parse(saved.body).version, contentVersion('<h1>edited</h1>'));
    const conflict = await save('<h1>stale</h1>', base);
    assert.equal(conflict.status, 409);
    assert.equal(JSON.parse(conflict.body).html, '<h1>edited</h1>');
    assert.equal((await save('<h1>again</h1>', base, [contentVersion('<h1>edited</h1>')])).status, 200);
    assert.equal(
      await readFile(path.join(root, 'designs', 'files', 'main', 'home.html'), 'utf8'),
      '<h1>again</h1>'
    );
  });

  it('refuses changes from other origins and requests for other host names', async () => {
    const body = JSON.stringify({ html: 'x', baseVersion: 'x' });
    assert.equal(
      (await call('PUT', artboardPath('home'), { body, origin: 'https://example.com' })).status,
      403
    );
    assert.equal((await call('DELETE', artboardPath('home'), { origin: 'https://example.com' })).status, 403);
    assert.equal(
      (await call('POST', '/api/message', { body: '{}', origin: 'https://example.com' })).status,
      403
    );
    const port = new URL(state.url ?? '').port;
    assert.equal((await call('GET', '/api/state', { host: `rebound.example:${port}` })).status, 421);
  });

  it('keeps comments and deletes artboards', async () => {
    const comments = `/api/canvases/${canvas.key}/comments`;
    const put = await call('PUT', comments, {
      body: JSON.stringify({ comments: [{ id: 'c1' }] }),
      origin: own()
    });
    assert.equal(put.status, 204);
    assert.deepEqual(JSON.parse((await call('GET', comments)).body), { comments: [{ id: 'c1' }] });

    await canvas.create([{ name: 'Extra', html: 'x' }]);
    assert.equal((await call('DELETE', artboardPath('extra'), { origin: own() })).status, 204);
    assert.equal((await call('DELETE', artboardPath('extra'), { origin: own() })).status, 404);
    assert.deepEqual(
      canvas.list().map((artboard) => artboard.id),
      ['home']
    );
  });

  it('makes blank artboards and copies, and renames them', async () => {
    const artboards = `/api/canvases/${canvas.key}/artboards`;
    const create = (body: unknown, origin = own()) =>
      call('POST', artboards, { body: JSON.stringify(body), origin });

    await canvas.create([{ name: 'Last', html: '<p>last</p>' }]);
    const blank = await create({});
    assert.equal(blank.status, 201);
    assert.equal(JSON.parse(blank.body).name, 'Untitled');
    assert.match((await canvas.read(JSON.parse(blank.body).id))?.html ?? '', /<h1>Untitled<\/h1>/);
    const given = JSON.parse((await create({ name: ' Hero ', html: '<p>hero</p>' })).body);
    assert.equal(given.name, 'Hero');
    assert.equal((await canvas.read(given.id))?.html, '<p>hero</p>');

    await canvas.create([{ name: 'Wide', html: '<p>wide</p>', width: 480 }], 'Card');
    const copy = await create({ from: 'card-wide' });
    assert.equal(copy.status, 201);
    const duplicate = JSON.parse(copy.body);
    assert.deepEqual([duplicate.name, duplicate.group, duplicate.width], ['Wide copy', 'Card', 480]);
    assert.equal((await canvas.read(duplicate.id))?.html, '<p>wide</p>');
    const order = canvas.list().map((artboard) => artboard.id);
    assert.equal(order[order.indexOf('card-wide') + 1], duplicate.id);
    assert.equal((await create({ from: 'missing' })).status, 404);
    assert.equal((await create({}, 'https://example.com')).status, 403);

    const rename = (id: string, body: unknown) =>
      call('PATCH', artboardPath(id), { body: JSON.stringify(body), origin: own() });
    const renamed = await rename('last', { name: 'First' });
    assert.equal(renamed.status, 200);
    assert.equal(JSON.parse(renamed.body).name, 'First');
    assert.equal(canvas.get('last')?.name, 'First');
    assert.equal((await rename('last', { name: '  ' })).status, 400);
    assert.equal((await rename('missing', { name: 'x' })).status, 404);

    for (const artboard of canvas.list().filter((artboard) => artboard.id !== 'home')) {
      await canvas.remove(artboard.id);
    }
  });

  it('makes, copies, renames, deletes and opens canvas files', async () => {
    const files = `/api/canvases/${project.key}/files`;
    const send = (method: string, pathname: string, body?: unknown, origin = own()) =>
      call(method, pathname, { ...(body === undefined ? {} : { body: JSON.stringify(body) }), origin });

    const blank = await send('POST', files, {});
    assert.equal(blank.status, 201);
    assert.deepEqual(JSON.parse(blank.body).name, 'Untitled');
    assert.equal(JSON.parse((await send('POST', files, {})).body).name, 'Untitled 2');
    const landing = JSON.parse((await send('POST', files, { name: 'Landing' })).body);
    assert.equal(landing.slug, 'landing');
    assert.equal((await send('POST', files, { name: 'landing' })).status, 409);
    const copy = JSON.parse((await send('POST', files, { from: 'main' })).body);
    assert.equal(copy.name, 'Main copy');
    // The copy has the artboards; its key is its own, so its routes are its own.
    const copied = await call('GET', `/api/canvases/${copy.key}/artboards/home`);
    assert.equal(copied.body, '<h1>again</h1>');
    assert.equal((await send('POST', files, { from: 'nope' })).status, 404);
    assert.equal((await send('POST', files, {}, 'https://example.com')).status, 403);

    assert.equal((await send('PATCH', `${files}/landing`, { name: 'Marketing' })).status, 200);
    assert.equal((await send('PATCH', `${files}/landing`, { name: 'Main' })).status, 409);
    assert.equal((await send('PATCH', `${files}/nope`, { name: 'x' })).status, 404);

    assert.equal((await send('PUT', `/api/canvases/${project.key}/open`, { file: 'landing' })).status, 204);
    const state = JSON.parse((await call('GET', `/api/state?canvas=${project.key}`)).body);
    assert.equal(state.canvases[0].file.slug, 'landing');
    assert.equal(state.canvases[0].file.name, 'Marketing');
    const asked = JSON.parse((await call('GET', `/api/state?canvas=${project.key}&file=main`)).body);
    assert.equal(asked.canvases[0].file.slug, 'main');

    for (const slug of [JSON.parse(blank.body).slug, 'untitled-2', 'landing', copy.slug]) {
      assert.equal((await send('DELETE', `${files}/${slug}`)).status, 204, slug);
    }
    assert.equal((await send('DELETE', `${files}/main`)).status, 409);
    assert.deepEqual(
      project.files().map((file) => file.slug),
      ['main']
    );
  });

  it('lists the project components of the Components file', async () => {
    const route = `/api/canvases/${project.key}/components`;
    assert.deepEqual(JSON.parse((await call('GET', route)).body), {
      file: null,
      limit: 4000,
      components: []
    });
    const components = await project.createFile('Components');
    await components.create([
      { name: 'Buttons', html: '<button data-component="Button" data-variant="primary">Go</button>' }
    ]);
    const answer = JSON.parse((await call('GET', route)).body);
    assert.equal(answer.file.name, 'Components');
    assert.deepEqual(answer.components, [
      {
        name: 'Button',
        variants: [
          {
            variant: 'primary',
            artboard: 'buttons',
            html: '<button data-component="Button" data-variant="primary">Go</button>'
          }
        ]
      }
    ]);
    await project.deleteFile('components');
  });

  it('keeps one proposal of a group and puts the others back on undo', async () => {
    await canvas.create(
      [
        { name: 'Proposal A', html: '<p>a</p>' },
        { name: 'Proposal B', html: '<p>b</p>' }
      ],
      'Pricing'
    );
    const post = (route: string, body: unknown, origin = own()) =>
      call('POST', `/api/canvases/${canvas.key}/${route}`, { body: JSON.stringify(body), origin });
    assert.equal((await post('keep', { id: 'home' })).status, 404);
    assert.equal((await post('keep', { id: 'pricing-proposal-a' }, 'https://example.com')).status, 403);
    const kept = await post('keep', { id: 'pricing-proposal-a' });
    assert.equal(kept.status, 200);
    const result = JSON.parse(kept.body);
    assert.deepEqual(result.kept, { id: 'pricing-proposal-a', name: 'Proposal A', group: 'Pricing' });
    assert.deepEqual(result.removed, [{ id: 'pricing-proposal-b', name: 'Proposal B' }]);
    assert.equal(existsSync(path.join(canvas.root, 'pricing-proposal-b.html')), false);
    assert.equal((await post('keep', { id: 'pricing-proposal-a' })).status, 409);

    const restored = await post('restore', { trash: result.trash });
    assert.deepEqual(JSON.parse(restored.body), { restored: ['pricing-proposal-b'] });
    assert.equal(await readFile(path.join(canvas.root, 'pricing-proposal-b.html'), 'utf8'), '<p>b</p>');
    assert.deepEqual(
      canvas.list().map((artboard) => artboard.id),
      ['home', 'pricing-proposal-a', 'pricing-proposal-b']
    );
    assert.equal((await post('restore', { trash: result.trash })).status, 404);
    await canvas.remove('pricing-proposal-a');
    await canvas.remove('pricing-proposal-b');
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
      scope[key] = { canvases: { stale: true }, inbox: ['kept'], drafts: {}, trash: new Map() };
      const fresh = runtime('designs');
      assert.ok(fresh.canvases instanceof Canvases);
      assert.deepEqual(fresh.inbox, ['kept']);
      assert.equal(fresh.drafts, undefined);
      assert.equal(fresh.trash, undefined);
    } finally {
      scope[key] = saved;
    }
  });
});

describe('enqueue', () => {
  it('drops the oldest messages past the limit', () => {
    const local: Runtime = { canvases: new Canvases('x'), inbox: [] };
    for (let index = 0; index < INBOX_LIMIT + 5; index++) enqueue(local, String(index));
    assert.equal(local.inbox.length, INBOX_LIMIT);
    assert.equal(local.inbox[0], '5');
  });
});
