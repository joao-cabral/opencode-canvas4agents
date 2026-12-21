// The live hub per panel: each panel's Studio connects under its token
// (`ws://127.0.0.1:<hub port>/p/<token>/live`) and the hub binds the connection to that token's
// project (the core's `allowedProjects` of `startLiveHub`). The hub's own rules are tested in the
// core; here, how the plugin wires them: the token map, the origin, reloads and the tools.
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { Workspace } from '@canvas4agents/workspace';
import type { Info } from '@opencode/plugin/promise/tool';
import {
  type ActivityMessage,
  connectLiveSession,
  contentVersion,
  LIVE_CLOSE_PROJECT,
  LIVE_PROTOCOL,
  type LiveDocument,
  type LiveSession
} from 'canvas4agents/agent';
import { liveScope, panelToken, type Runtime, startStudio, studioUrl } from '../../src/studio.js';
import { addTools } from '../../src/tools.js';
import { panelLiveUrl } from '../../studio/src/panel.js';

const root = await mkdtemp(path.join(tmpdir(), 'c4a live-'));
const state: Runtime = { workspace: new Workspace({ folder: 'designs' }), inbox: [] };
const a = state.workspace.open(path.join(root, 'a'));
const b = state.workspace.open(path.join(root, 'b'));

/** The Studio's own origin, which the hub takes (a browser sends it with the upgrade). */
const origin = () => new URL(state.url ?? '').origin;

/** A WebSocket that sends an `Origin`, as the panel's page does. */
const socketFrom = (from: string) =>
  class extends WebSocket {
    constructor(url: string) {
      super(url, { headers: { origin: from } } as never);
    }
  };

/** The live URL the panel page of `key` builds from its address (studio/src/panel.ts). */
function liveUrlOf(key: string): string {
  const url = panelLiveUrl(new URL(studioUrl(state, key)).pathname)?.(state.hub?.port);
  assert.ok(url, 'a panel connects under its token, on the hub port the state reports');
  return url;
}

/** Opens a raw socket and answers how it closed (`code`), after sending `hello` for `project`. */
function closeOf(url: string, project: string | undefined, from = origin()): Promise<number> {
  return new Promise((resolve) => {
    const socket = new (socketFrom(from))(url);
    socket.addEventListener('open', () =>
      socket.send(
        JSON.stringify({
          type: 'hello',
          protocol: LIVE_PROTOCOL,
          documents: [],
          capabilities: { capture: false, comments: false },
          ...(project ? { project } : {})
        })
      )
    );
    socket.addEventListener('close', (event) => resolve(event.code));
  });
}

/** A Studio on one project: one artboard "home" in its file "main", with that project's HTML. */
function studio(key: string, html: string, url = liveUrlOf(key)) {
  const documents = new Map<string, LiveDocument>();
  const set = (value: string) =>
    documents.set('home', {
      id: 'home',
      collection: 'main',
      project: key,
      name: 'Home',
      html: value,
      version: contentVersion(value),
      editedBy: 'human'
    });
  set(html);
  const activity: ActivityMessage[] = [];
  const errors: string[] = [];
  const session: LiveSession = connectLiveSession({
    url,
    reconnectMs: 0,
    WebSocket: socketFrom(origin()) as never,
    onActivity: (message) => activity.push(message),
    onError: (message) => errors.push(message),
    source: {
      documents: () => [...documents.values()],
      shown: () => 'main',
      project: () => key,
      write: async (id, next, baseVersion) => {
        const current = documents.get(id);
        if (!current) return { ok: false };
        if (current.version !== baseVersion) return { ok: false, current };
        set(next);
        return { ok: true, version: contentVersion(next) };
      }
    }
  });
  return { session, documents, activity, errors };
}

/** The canvas tools of one project, as OpenCode registers them. */
function toolsOf(project: typeof a) {
  const added = new Map<string, Info>();
  addTools({ add: (tool: Info) => added.set(tool.name, tool) } as never, {
    state,
    project,
    open: async () => {},
    remember: async () => {}
  });
  // biome-ignore lint/suspicious/noExplicitAny: tool results are checked as they come.
  return async (name: string, input: unknown): Promise<any> => {
    const result = await added.get(name)?.execute(input as never, { sessionID: 'ses_live' } as never);
    const text = String(result?.content);
    try {
      return JSON.parse(text);
    } catch {
      return text;
    }
  };
}

const until = async (check: () => boolean) => {
  for (let tries = 0; !check(); tries++) {
    assert.ok(tries < 250, 'timed out');
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
};

before(async () => {
  await startStudio(state, () => {});
  for (const [project, html] of [
    [a, '<h1>A</h1>'],
    [b, '<h1>B</h1>']
  ] as const) {
    const file = await project.recent();
    await file.create([{ name: 'Home', html }]);
  }
});
after(async () => {
  await state.hub?.close();
  await new Promise((resolve) => state.http?.close(resolve));
  await rm(root, { recursive: true, force: true });
});

describe('the live hub, one project per panel', () => {
  it("gives each panel a live URL under its token, on the hub's port", () => {
    const token = panelToken(state, a.key);
    assert.equal(liveUrlOf(a.key), `ws://127.0.0.1:${state.hub?.port}/p/${token}/live`);
    assert.equal(panelLiveUrl('/'), undefined);
    assert.equal(panelLiveUrl(`/p/${token}/`)?.(undefined), undefined);
    assert.equal(panelLiveUrl(`/p/${token}/`)?.(1234), `ws://127.0.0.1:1234/p/${token}/live`);
  });

  it('binds a token to its project only, and refuses missing and unknown tokens', () => {
    const url = (pathname: string) => new URL(`ws://127.0.0.1:1${pathname}`);
    const token = panelToken(state, a.key);
    assert.deepEqual(liveScope(state, url(`/p/${token}/live`), false), [a.key]);
    assert.deepEqual(liveScope(state, url(`/p/${'x'.repeat(24)}/live`), false), []);
    assert.deepEqual(liveScope(state, url('/'), false), []);
    assert.deepEqual(liveScope(state, url(`/p/${token}/other`), false), []);
    // `pnpm studio`: outside panels every project, a panel still its own.
    assert.equal(liveScope(state, url('/'), true), undefined);
    assert.deepEqual(liveScope(state, url(`/p/${token}/live`), true), [a.key]);
    assert.deepEqual(liveScope(state, url(`/p/${'x'.repeat(24)}/live`), true), []);
  });

  it("closes a socket that names another project than its token's (4003)", async () => {
    assert.equal(await closeOf(liveUrlOf(b.key), a.key), LIVE_CLOSE_PROJECT);
    assert.equal(await closeOf(liveUrlOf(a.key), undefined), LIVE_CLOSE_PROJECT);
  });

  it('closes sockets without a token or with an unknown one', async () => {
    const port = state.hub?.port;
    assert.equal(await closeOf(`ws://127.0.0.1:${port}/`, a.key), LIVE_CLOSE_PROJECT);
    assert.equal(await closeOf(`ws://127.0.0.1:${port}/p/${'x'.repeat(24)}/live`, a.key), LIVE_CLOSE_PROJECT);
  });

  it('refuses pages of other origins, local ones too, at the upgrade', async () => {
    for (const from of ['https://example.com', 'http://localhost:3000', 'http://127.0.0.1:1']) {
      // Refused before it opens: no close code from the hub (1006).
      assert.notEqual(await closeOf(liveUrlOf(a.key), a.key, from), LIVE_CLOSE_PROJECT, from);
      assert.notEqual(await closeOf(liveUrlOf(a.key), a.key, from), 1000, from);
    }
  });

  it("sends each panel its own project's writes and activity only", async () => {
    const studioA = studio(a.key, '<h1>A live</h1>');
    const studioB = studio(b.key, '<h1>B live</h1>');
    try {
      await until(() => studioA.session.status === 'connected' && studioB.session.status === 'connected');
      await until(() => Boolean(state.hub?.forProject(a.key).shown && state.hub?.forProject(b.key).shown));
      const runA = toolsOf(a);
      const read = await runA('canvas_read', { id: 'main:home' });
      assert.equal(read.html, '<h1>A live</h1>');
      const applied = await runA('canvas_apply', {
        id: 'main:home',
        baseVersion: read.version,
        operations: [{ op: 'setAttributes', selector: 'h1', attributes: { class: 'big' } }]
      });
      assert.equal(applied.status, 'ok');
      assert.equal(studioA.documents.get('home')?.html, '<h1 class="big">A live</h1>');
      assert.equal(studioB.documents.get('home')?.html, '<h1>B live</h1>');
      await until(() => studioA.activity.some((message) => message.type === 'agent'));
      const projects = (messages: ActivityMessage[]) =>
        messages.flatMap((message) => (message.type === 'agent' ? [message.event.project] : []));
      assert.ok(projects(studioA.activity).every((project) => project === a.key));
      assert.deepEqual(projects(studioB.activity), []);
      assert.deepEqual([...studioA.errors, ...studioB.errors], []);
    } finally {
      studioA.session.close();
      studioB.session.close();
    }
  });

  it('keeps panels working after a reload, and replaces a hub an older load made', async () => {
    const port = state.hub?.port;
    const url = liveUrlOf(a.key);
    // A reload: the runtime stays, the code (and the hub's scope) is swapped in again.
    await startStudio(state, () => {});
    assert.equal(state.hub?.port, port);
    assert.equal(liveUrlOf(a.key), url);
    // A token made after the hub started counts: the hub reads the runtime at each upgrade.
    const late = state.workspace.open(path.join(root, 'late'));
    await late.sync(0);
    const studioLate = studio(late.key, '<h1>late</h1>');
    try {
      await until(() => Boolean(state.hub?.forProject(late.key).shown));
      assert.deepEqual(studioLate.errors, []);
    } finally {
      studioLate.session.close();
    }
    assert.equal(await closeOf(liveUrlOf(late.key), a.key), LIVE_CLOSE_PROJECT);
    // A hub made by an older load (no panel check) is started again, on its port.
    const before = state.hub;
    state.hubScoped = false;
    await startStudio(state, () => {});
    assert.notEqual(state.hub, before);
    assert.equal(state.hub?.port, port);
    assert.equal(state.hubScoped, true);
    assert.equal(await closeOf(url, b.key), LIVE_CLOSE_PROJECT);
  });
});
