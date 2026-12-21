import assert from 'node:assert/strict';
import { mkdir, readdir, symlink } from 'node:fs/promises';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { Host as HostEntrypoints } from '@opencode/plugin/host';
import { LIVE_CLOSE_PROJECT, LIVE_PROTOCOL } from 'canvas4agents/agent';
import { TESTED_UP_TO } from '../../src/host/compat.js';
import { locationQuery, PLUGIN_ID, rpcPath, SKILL_ID } from '../../src/host/server.js';
import { cliAdvice, eventually, type Host, PACKAGE_ROOT, startHost } from './harness.js';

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
    assert.equal(info.json.version, TESTED_UP_TO, cliAdvice(`is OpenCode ${info.json.version}`));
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

  it("ships every file of the window part in the GUI bundle's files", async () => {
    // Since 2.6.6 `GET /api/plugin/gui?id=<id>&include=files` also returns the text of the GUI
    // folder's files (JS, JSON, plugin.toml), so a window can load a plugin it cannot read from
    // disk. A file of another type, or past its size limits (`filesError`), would be left out.
    await rpc('status');
    const query = `${locationQuery(host.project)}&id=${PLUGIN_ID}&include=files`;
    const res = await host.request('GET', `/api/plugin/gui?${query}`);
    assert.equal(res.status, 200);
    assert.equal(res.json.data.filesError, undefined);
    const shipped = (res.json.data.files as { path: string }[]).map((file) => file.path);
    const needed = (await readdir(path.join(PACKAGE_ROOT, 'gui'))).filter(
      (name) => name.endsWith('.js') || name === 'plugin.toml'
    );
    assert.ok(needed.includes('init.js'));
    for (const name of needed) assert.ok(shipped.includes(name), `${name} is not in the bundle`);
  });

  it('answers RPC as {input} in and {output} out, and serves the studio', async () => {
    const res = await rpc('status');
    assert.equal(res.status, 200);
    const { url, hubPort } = res.json.output;
    // The session folder's canvas, even before it has artboards (the Studio shows it empty), at its
    // panel's address.
    assert.match(url, /^http:\/\/127\.0\.0\.1:\d+\/p\/[A-Za-z0-9_-]{24}\/\?canvas=[0-9a-f]{12}$/);
    assert.ok(hubPort > 0);
    // The page connects to the live hub under the same token, on the port its state reports
    // (studio/src/panel.ts).
    const panelState = (await (await fetch(new URL('api/state', url))).json()) as { hubPort?: number };
    assert.equal(panelState.hubPort, hubPort);
    const page = await fetch(url);
    assert.equal(page.status, 200);
    // The window names the folder of the session on screen; the input schema takes it.
    const other = await rpc('status', { directory: host.project });
    assert.equal(other.status, 200);
    assert.equal(other.json.output.key, res.json.output.key);
  });

  it("hands each folder a panel address that reaches that folder's canvas only", async () => {
    const own = (await rpc('status', { directory: host.project })).json.output;
    const folder = path.join(path.dirname(host.project), 'panel-other');
    await mkdir(folder, { recursive: true });
    const theirs = (await rpc('status', { directory: folder })).json.output;
    assert.notEqual(theirs.key, own.key);
    assert.notEqual(new URL(theirs.url).pathname, new URL(own.url).pathname);
    // The same folder gets the same address again.
    assert.equal((await rpc('status', { directory: host.project })).json.output.url, own.url);
    const state = async (url: string, query = '') => fetch(new URL(`api/state${query}`, url));
    const listed = (await (await state(own.url, '?scope=project')).json()) as { projects: { key: string }[] };
    assert.deepEqual(
      listed.projects.map((project: { key: string }) => project.key),
      [own.key]
    );
    assert.equal((await state(own.url, `?project=${theirs.key}`)).status, 403);
    assert.equal((await state(theirs.url, `?project=${own.key}`)).status, 403);
    assert.equal((await fetch(new URL(`api/canvases/${theirs.key}/files`, own.url))).status, 403);
    // Outside a panel the API answers nothing.
    assert.equal((await fetch(new URL('/api/state', own.url))).status, 403);
    // The live hub binds a panel's connection to its project: another folder's key closes it.
    const live = (url: string, project: string) =>
      new Promise<number>((resolve) => {
        const panel = new URL(url);
        const socket = new WebSocket(`ws://127.0.0.1:${own.hubPort}${panel.pathname}live`, {
          headers: { origin: panel.origin }
        } as never);
        socket.addEventListener('open', () =>
          socket.send(JSON.stringify({ type: 'hello', protocol: LIVE_PROTOCOL, documents: [], project }))
        );
        socket.addEventListener('close', (event) => resolve(event.code));
      });
    assert.equal(await live(own.url, theirs.key), LIVE_CLOSE_PROJECT);
    assert.equal(await live(theirs.url, own.key), LIVE_CLOSE_PROJECT);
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
