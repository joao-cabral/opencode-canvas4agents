import assert from 'node:assert/strict';
import { mkdir, symlink } from 'node:fs/promises';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { Host as HostEntrypoints } from '@opencode/plugin/host';
import { TESTED_UP_TO } from '../../src/host/compat.js';
import { locationQuery, PLUGIN_ID, rpcPath, SKILL_ID } from '../../src/host/server.js';
import { eventually, type Host, OPENCODE_BIN, PACKAGE_ROOT, startHost } from './harness.js';

let host: Host;

before(async () => {
  host = await startHost();
});
after(() => host?.close());

/** Calls an RPC method in the project's Location, waiting for the plugin to load there. */
function rpc(method: string, input: unknown = {}) {
  return eventually(async () => {
    const res = await host.request('POST', `${rpcPath(method)}?${locationQuery(host.project)}`, { input });
    return res.json?.type === 'rpc.unavailable' ? undefined : res;
  });
}

describe('OpenCode host contract', () => {
  it('is the pinned OpenCode version', async () => {
    const info = await host.request('GET', '/api/info');
    assert.equal(
      info.json.version,
      TESTED_UP_TO,
      `${OPENCODE_BIN} is ${info.json.version}; set OPENCODE_BIN to the CLI of ${TESTED_UP_TO}`
    );
  });

  it('resolves the GUI part as a plugin.toml folder', () => {
    const entries = HostEntrypoints.resolve({ directory: PACKAGE_ROOT });
    assert.equal(entries.guiError, undefined);
    assert.equal(entries.gui?.format, 'psychoscript');
    assert.ok(entries.server);
    assert.ok(entries.rpc);
  });

  it('selects the Location with location[directory], not directory', async () => {
    // A folder other than the one the server runs in, so the default Location cannot answer for it.
    const other = path.join(path.dirname(host.project), 'other');
    await mkdir(other);
    const fallback = await host.request('GET', '/api/plugin');
    const plain = await host.request('GET', `/api/plugin?directory=${encodeURIComponent(other)}`);
    assert.equal(plain.json.location.directory, fallback.json.location.directory);
    assert.notEqual(plain.json.location.directory, other);
    const scoped = await host.request('GET', `/api/plugin?${locationQuery(other)}`);
    assert.equal(scoped.json.location.directory, other);
  });

  it('keeps location[directory] as given, without resolving links', async () => {
    const link = path.join(path.dirname(host.project), 'link');
    await symlink(host.project, link, 'junction');
    const scoped = await host.request('GET', `/api/plugin?${locationQuery(link)}`);
    assert.equal(scoped.json.location.directory, link);
  });

  it('lists the plugin with its server, RPC and GUI parts', async () => {
    await rpc('status');
    // Under load (the contract files run in parallel), 2.6.4 may list the Location's plugins a
    // moment after its RPC answers.
    const plugin = await eventually(async () => {
      const res = await host.request('GET', `/api/plugin?${locationQuery(host.project)}`);
      return res.json.data.find((entry: { id: string }) => entry.id === PLUGIN_ID);
    }, 10_000);
    assert.deepEqual(plugin.features, { server: true, rpc: true, gui: true });
    assert.equal(plugin.state.status, 'active');
  });

  it('answers RPC as {input} in and {output} out, and serves the studio', async () => {
    const res = await rpc('status');
    assert.equal(res.status, 200);
    const { url, hubPort } = res.json.output;
    // The session folder's canvas, even before it has artboards (the Studio shows it empty).
    assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/\?canvas=[0-9a-f]{12}$/);
    assert.ok(hubPort > 0);
    const page = await fetch(url);
    assert.equal(page.status, 200);
    // The window names the folder of the session on screen; the input schema takes it.
    const other = await rpc('status', { directory: host.project });
    assert.equal(other.status, 200);
    assert.equal(other.json.output.key, res.json.output.key);
  });

  it("answers the index of the session folder's canvas for mentions and the pill", async () => {
    const { key } = (await rpc('status')).json.output;
    const res = await rpc('index', { directory: host.project });
    assert.equal(res.status, 200);
    const index = res.json.output;
    assert.equal(index.key, key);
    assert.equal(index.directory, host.project);
    assert.equal(index.file, 'main');
    assert.deepEqual(index.files, [{ slug: 'main', name: 'Main', count: 0 }]);
    assert.deepEqual(index.artboards, []);
    assert.deepEqual(index.components, []);
    assert.equal(index.busy, false);
    // Without a folder it answers the canvas `status` would show.
    assert.equal((await rpc('index')).json.output.key, key);
  });

  it('hands studio messages to the window through take', async () => {
    const { url } = (await rpc('status')).json.output;
    // As the Studio page posts it: its own origin, a JSON body.
    const posted = await fetch(new URL('api/message', url), {
      method: 'POST',
      headers: { origin: new URL(url).origin, 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'artboard', artboard: 'home', name: 'Home' })
    });
    assert.equal(posted.status, 204);
    const taken = await rpc('take');
    assert.deepEqual(taken.json.output.messages, ['{"type":"artboard","artboard":"home","name":"Home"}']);
    assert.deepEqual((await rpc('take')).json.output.messages, []);
  });

  it('adds the design skill of @canvas4agents/mcp to the skills of the Location', async () => {
    await rpc('status');
    const skill = await eventually(async () => {
      const res = await host.request('GET', `/api/skill?${locationQuery(host.project)}`);
      const list = Array.isArray(res.json) ? res.json : (res.json?.data ?? res.json?.items ?? []);
      return list.find((entry: { id: string }) => entry.id === SKILL_ID);
    }, 10_000);
    assert.equal(skill.name, SKILL_ID);
    assert.match(skill.path, /@canvas4agents[/\\]mcp[/\\]skills[/\\]canvas4agents-design[/\\]SKILL\.md$/);
    assert.match(skill.description, /canvas4agents canvas/);
  });
});
