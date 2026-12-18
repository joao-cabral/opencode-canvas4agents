import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { Host as HostEntrypoints } from '@opencode/plugin/host';
import { TESTED_UP_TO } from '../../src/host/compat.js';
import { locationQuery, PLUGIN_ID, rpcPath } from '../../src/host/server.js';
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
    const plain = await host.request('GET', `/api/plugin?directory=${encodeURIComponent(host.project)}`);
    assert.notEqual(plain.json.location.directory, host.project);
    const scoped = await host.request('GET', `/api/plugin?${locationQuery(host.project)}`);
    assert.equal(scoped.json.location.directory, host.project);
  });

  it('lists the plugin with its server, RPC and GUI parts', async () => {
    await rpc('status');
    const res = await host.request('GET', `/api/plugin?${locationQuery(host.project)}`);
    const plugin = res.json.data.find((entry: { id: string }) => entry.id === PLUGIN_ID);
    assert.ok(plugin, 'plugin not listed');
    assert.deepEqual(plugin.features, { server: true, rpc: true, gui: true });
    assert.equal(plugin.state.status, 'active');
  });

  it('answers RPC as {input} in and {output} out, and serves the studio', async () => {
    const res = await rpc('status');
    assert.equal(res.status, 200);
    const { url, hubPort } = res.json.output;
    assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/$/);
    assert.ok(hubPort > 0);
    const page = await fetch(url);
    assert.equal(page.status, 200);
  });

  it('hands studio messages to the window through take', async () => {
    const { url } = (await rpc('status')).json.output;
    const posted = await fetch(new URL('api/message', url), {
      method: 'POST',
      body: JSON.stringify({ type: 'choose', board: 'b', variant: 'v' })
    });
    assert.equal(posted.status, 204);
    const taken = await rpc('take');
    assert.deepEqual(taken.json.output.messages, ['{"type":"choose","board":"b","variant":"v"}']);
    assert.deepEqual((await rpc('take')).json.output.messages, []);
  });
});
