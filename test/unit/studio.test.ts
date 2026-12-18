import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { BoardStore } from '../../src/boards.js';
import { enqueue, INBOX_LIMIT, type Runtime, startStudio, studioUrl } from '../../src/studio.js';

const root = await mkdtemp(path.join(tmpdir(), 'c4a studio-'));
const state: Runtime = { store: new BoardStore('.opencode/designs'), inbox: [] };

/** A request to the studio with an optional Origin, returning status and body. */
function call(
  method: string,
  pathname: string,
  body?: string,
  origin?: string
): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request(
      new URL(pathname, state.url),
      { method, headers: origin ? { origin } : {} },
      (res) => {
        let text = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          text += chunk;
        });
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: text }));
      }
    );
    req.on('error', reject);
    req.end(body);
  });
}

before(() => startStudio(state, () => {}));
after(async () => {
  await state.hub?.close();
  await new Promise((resolve) => state.http?.close(resolve));
  await rm(root, { recursive: true, force: true });
});

describe('studio server', () => {
  it('listens on loopback and serves the page', async () => {
    assert.match(state.url ?? '', /^http:\/\/127\.0\.0\.1:\d+\/$/);
    const page = await call('GET', '/');
    assert.equal(page.status, 200);
    assert.match(page.body, /canvas4agents studio/);
  });

  it('lists boards and serves their variations', async () => {
    const board = await state.store.create(root, 'Hero', [{ name: 'a', html: '<h1>a</h1>' }]);
    const listed = JSON.parse((await call('GET', '/api/state')).body);
    assert.equal(listed.boards[0].id, board.id);
    assert.equal(typeof listed.hubPort, 'number');
    assert.equal((await call('GET', `/api/boards/${board.id}/a`)).body, '<h1>a</h1>');
    assert.equal((await call('GET', `/api/boards/${board.id}/b`)).status, 404);
    assert.equal(studioUrl(state, board.id), `${state.url}?board=${board.id}`);
  });

  it('queues messages from the page itself and refuses other origins', async () => {
    state.inbox.splice(0);
    const own = `http://${new URL(state.url ?? '').host}`;
    assert.equal((await call('POST', '/api/message', '{"type":"choose"}', own)).status, 204);
    assert.equal((await call('POST', '/api/message', '{"type":"x"}', 'https://example.com')).status, 403);
    assert.equal((await call('POST', '/api/message', '[1]', own)).status, 400);
    assert.equal((await call('POST', '/api/message', 'not json', own)).status, 400);
    assert.deepEqual(state.inbox, ['{"type":"choose"}']);
  });

  it('swaps in a new handler when it starts again, keeping its address', async () => {
    const url = state.url;
    await startStudio(state, () => {});
    assert.equal(state.url, url);
    assert.equal(state.http?.listenerCount('request'), 1);
  });
});

describe('enqueue', () => {
  it('drops the oldest messages past the limit', () => {
    const local: Runtime = { store: new BoardStore('x'), inbox: [] };
    for (let index = 0; index < INBOX_LIMIT + 5; index++) enqueue(local, String(index));
    assert.equal(local.inbox.length, INBOX_LIMIT);
    assert.equal(local.inbox[0], '5');
  });
});
