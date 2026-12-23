// Share must show in the panel, send nothing before the person signs in, share the file and the
// project of the panel it was asked from, and stay off when the person turned it off.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { fileKey, Workspace } from '@canvas4agents/workspace';
import { configureReview, REVIEW_SERVICE_URL, reviewServiceUrl } from '../../src/review.js';
import { PANEL_PREFIX, panelToken, type Runtime, startStudio } from '../../src/studio.js';

const root = await mkdtemp(path.join(tmpdir(), 'c4a review-'));
const store = path.join(root, 'review-links.json');
const state: Runtime = { workspace: new Workspace({ folder: 'designs' }), inbox: [] };
const project = state.workspace.open(path.join(root, 'one'));
const other = state.workspace.open(path.join(root, 'two'));

/** A review service that approves the sign-in at once and keeps what it was asked. */
const asked: { route: string; body: { title?: string; artboards?: { name: string }[] } }[] = [];
let service = '';
const server = createServer(async (req, res) => {
  let text = '';
  for await (const chunk of req) text += chunk;
  const route = `${req.method} ${req.url}`;
  asked.push({ route, body: text ? JSON.parse(text) : {} });
  const answers: Record<string, unknown> = {
    'POST /api/auth/device/code': {
      device_code: 'device',
      user_code: 'ABCD-1234',
      verification_uri_complete: `${service}/connect?user_code=ABCD-1234`,
      expires_in: 60,
      interval: 0.01
    },
    'POST /api/auth/device/token': { access_token: 'token' },
    'GET /api/me': { user: { name: 'Ana' } },
    'POST /api/links': { slug: 'abc', url: `${service}/r/abc`, updatedAt: 1 },
    'GET /api/links/abc/comments': { comments: [] }
  };
  res.writeHead(answers[route] ? 200 : 404, { 'content-type': 'application/json' });
  res.end(JSON.stringify(answers[route] ?? {}));
});

/** A request as the page of `key`'s panel sends it. */
function call(key: string, method: string, pathname: string, body?: unknown) {
  // biome-ignore lint/suspicious/noExplicitAny: the tests assert on the Studio's JSON as it comes.
  return new Promise<{ status: number; json: any }>((resolve, reject) => {
    const url = new URL(`${PANEL_PREFIX}${panelToken(state, key)}${pathname}`, state.url);
    const headers = { origin: url.origin, 'content-type': 'application/json' };
    const req = request(url, { method, headers }, (res) => {
      let text = '';
      res.on('data', (chunk) => {
        text += chunk;
      });
      res.on('end', () => resolve({ status: res.statusCode ?? 0, json: text ? JSON.parse(text) : null }));
    });
    req.on('error', reject);
    req.end(body === undefined ? undefined : JSON.stringify(body));
  });
}

const share = async (key: string, file = 'main') =>
  (await call(key, 'GET', `/api/state?file=${file}`)).json.projects[0].share;

before(async () => {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  service = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const [entry, name] of [
    [project, 'Home'],
    [other, 'Other']
  ] as const) {
    await (await entry.recent()).create([{ name, html: `<h1>${name}</h1>` }]);
  }
  configureReview(state, { CANVAS4AGENTS_REVIEW_URL: service }, () => {}, store);
  await startStudio(state, () => {});
});
after(async () => {
  await state.hub?.close();
  state.http?.closeAllConnections();
  await new Promise((resolve) => state.http?.close(resolve));
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  await rm(root, { recursive: true, force: true });
});

describe('Share', () => {
  it('uses the hosted service unless the environment names another or turns it off', () => {
    assert.equal(reviewServiceUrl({}), REVIEW_SERVICE_URL);
    assert.equal(reviewServiceUrl({ CANVAS4AGENTS_REVIEW_URL: ' OFF ' }), undefined);
    assert.equal(
      reviewServiceUrl({ CANVAS4AGENTS_REVIEW_URL: 'http://localhost:8787' }),
      'http://localhost:8787'
    );
  });

  it('is off, with a line in the log, for an address the core refuses', () => {
    for (const url of ['http://example.com', 'nonsense']) {
      const lines: string[] = [];
      const runtime: Runtime = { workspace: state.workspace, inbox: [] };
      configureReview(runtime, { CANVAS4AGENTS_REVIEW_URL: url }, (line) => lines.push(line), store);
      assert.equal(runtime.review, undefined, url);
      assert.equal(lines.length, 1, url);
    }
  });

  it('keeps the sign-in and the syncs over a reload, until it is turned off', () => {
    const runtime: Runtime = { workspace: state.workspace, inbox: [] };
    configureReview(runtime, {}, () => {}, store);
    const first = runtime.review;
    assert.ok(first);
    configureReview(runtime, {}, () => {}, store);
    assert.equal(runtime.review, first);
    configureReview(runtime, { CANVAS4AGENTS_REVIEW_URL: 'off' }, () => {}, store);
    assert.equal(runtime.review, undefined);
  });

  it('sends nothing before the sign-in, then shares the file of its own panel only', async () => {
    assert.deepEqual(await share(project.key), {});
    const main = fileKey(project.directory, 'main');
    const early = await call(project.key, 'PUT', `/api/canvases/${main}/share`, { artboards: ['home'] });
    assert.match(early.json.error, /Sign in/);
    assert.equal(asked.length, 0);

    const started = await call(project.key, 'POST', '/api/review/sign-in', {});
    assert.equal(started.json.url, `${service}/connect?user_code=ABCD-1234`);
    for (let tries = 0; !(await share(project.key)).account; tries++) {
      assert.ok(tries < 200, 'never signed in');
      await new Promise((resolve) => setTimeout(resolve, 10));
    }

    const across = await call(other.key, 'PUT', `/api/canvases/${main}/share`, { artboards: ['home'] });
    assert.equal(across.status, 403);
    const made = await call(project.key, 'PUT', `/api/canvases/${main}/share`, { artboards: ['home'] });
    assert.equal(made.json.link.url, `${service}/r/abc`);
    const sent = asked.filter(({ route }) => route === 'POST /api/links');
    assert.equal(sent.length, 1);
    assert.deepEqual(
      sent[0]?.body.artboards?.map(({ name }) => name),
      ['Home']
    );
    assert.equal((await share(project.key)).link.url, `${service}/r/abc`);
    assert.equal((await share(other.key)).link, undefined);
    const root = project.file('main')?.root ?? '';
    assert.deepEqual(Object.keys(JSON.parse(await readFile(store, 'utf8')).links), [root]);
  });
});
