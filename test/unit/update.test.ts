// A user must hear of a new version of this plugin (not of the packages it is built on), with this
// plugin's command, once from the agent, and never from a local checkout.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { Workspace } from '@canvas4agents/workspace';
import { PANEL_PREFIX, panelToken, type Runtime, startStudio } from '../../src/studio.js';
import { checksUpdates, pluginUpdate } from '../../src/update.js';

const root = await mkdtemp(path.join(tmpdir(), 'c4a update-'));
after(() => rm(root, { recursive: true, force: true }));

const asked: string[] = [];
const make = (name: string) =>
  pluginUpdate({
    current: '0.1.3',
    file: path.join(root, `${name}.json`),
    fetch: (async (url: unknown) => {
      asked.push(String(url));
      return Response.json({ latest: '0.2.0' });
    }) as typeof fetch
  });

async function found(update: ReturnType<typeof make>) {
  for (let tries = 0; tries < 200; tries++) {
    const notice = update.notice();
    if (notice) return notice;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error('no notice');
}

describe('new versions', () => {
  it("tells about this plugin's versions, once through the agent", async () => {
    const update = make('tell');
    const notice = await found(update);
    assert.deepEqual(asked, ['https://registry.npmjs.org/-/package/opencode-canvas4agents/dist-tags']);
    assert.equal(notice.latest, '0.2.0');
    assert.equal(notice.command, 'opencode plugin update opencode-canvas4agents');
    assert.match(notice.url, /opencode-canvas4agents\/blob\/main\/CHANGELOG\.md$/);
    assert.match(update.tell() ?? '', /^The opencode-canvas4agents plugin 0\.2\.0 is available/);
    assert.equal(update.tell(), undefined);
  });

  it("reaches the panel's Studio, which dismisses it", async () => {
    const update = make('panel');
    await found(update);
    const state: Runtime = { workspace: new Workspace({ folder: 'designs' }), inbox: [], update };
    const project = state.workspace.open(root);
    await startStudio(state, () => {});
    const call = (method: string, pathname: string, body?: string) =>
      new Promise<{ status: number; body: string }>((resolve, reject) => {
        const url = new URL(`${PANEL_PREFIX}${panelToken(state, project.key)}${pathname}`, state.url);
        const headers = { origin: url.origin, 'content-type': 'application/json' };
        const req = request(url, { method, headers }, (res) => {
          let text = '';
          res.on('data', (chunk) => {
            text += chunk;
          });
          res.on('end', () => resolve({ status: res.statusCode ?? 0, body: text }));
        });
        req.on('error', reject);
        req.end(body);
      });
    try {
      assert.equal(JSON.parse((await call('GET', '/api/state')).body).update.latest, '0.2.0');
      assert.equal((await call('POST', '/api/update/dismiss', '{"version":"0.2.0"}')).status, 204);
      assert.equal(JSON.parse((await call('GET', '/api/state')).body).update, undefined);
      assert.equal(update.tell(), undefined);
    } finally {
      await state.hub?.close();
      state.http?.closeAllConnections();
      await new Promise((resolve) => state.http?.close(resolve));
    }
  });

  it('looks only from an install, unless turned off', () => {
    const installed = '/cache/npm/x/node_modules/opencode-canvas4agents/dist/index.js';
    assert.equal(checksUpdates(true, installed, {}), true);
    assert.equal(checksUpdates(true, installed.replaceAll('/', '\\'), {}), true);
    assert.equal(checksUpdates(false, installed, {}), false);
    assert.equal(checksUpdates(true, installed, { NO_UPDATE_NOTIFIER: '1' }), false);
    assert.equal(checksUpdates(true, '/work/opencode-canvas4agents/dist/index.js', {}), false);
  });
});
