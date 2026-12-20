// The tool input events the Studio's placeholders rely on (src/host/server.ts, DRAFT_EVENTS),
// with a local mock model that streams canvas_create calls (mock-model.ts).
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { ABORTED, locationQuery, rpcPath } from '../../src/host/server.js';
import { eventually, type Host, startHost } from './harness.js';
import { type MockModel, startMockModel } from './mock-model.js';

const PAGE = JSON.stringify({
  artboards: [
    {
      name: 'Probe page',
      html: '<!doctype html><html><body><h1>Prob\u00e9 "page" \\ \ud83d\ude00</h1></body></html>',
      width: 800
    }
  ]
});
/** Valid JSON the tool refuses: no artboards. */
const EMPTY = JSON.stringify({ artboards: [] });

type Sse = { event: string; data: unknown };

/** Reads server-sent events from `res` into `into` until `signal` aborts. */
async function readSse(res: Response, into: Sse[]) {
  const reader = res.body?.getReader();
  if (!reader) return;
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) return;
      buffer += decoder.decode(value, { stream: true });
      let end = buffer.indexOf('\n\n');
      while (end >= 0) {
        const block = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        const event = /^event: (.*)$/m.exec(block)?.[1] ?? 'message';
        const data = block
          .split('\n')
          .filter((line) => line.startsWith('data: '))
          .map((line) => line.slice(6))
          .join('\n');
        if (data) into.push({ event, data: JSON.parse(data) });
        end = buffer.indexOf('\n\n');
      }
    }
  } catch {
    // Aborted.
  }
}

let model: MockModel;
let host: Host;
const stop = new AbortController();
const hostEvents: Sse[] = [];
const studioEvents: Sse[] = [];

before(async () => {
  model = await startMockModel([{ args: PAGE }, { args: EMPTY }, { args: PAGE, delayMs: 200 }]);
  host = await startHost(model.config);
  const status = await eventually(async () => {
    const res = await host.request('POST', `${rpcPath('status')}?${locationQuery(host.project)}`, {
      input: {}
    });
    return res.json?.type === 'rpc.unavailable' ? undefined : res.json.output;
  });
  const studio = await fetch(new URL(`api/canvases/${status.key}/activity`, status.url), {
    signal: stop.signal
  });
  void readSse(studio, studioEvents);
  // The client event stream sees what the plugin's subscription sees.
  const events = await fetch(new URL(`api/event?${locationQuery(host.project)}`, host.url), {
    headers: { authorization: host.authorization },
    signal: stop.signal
  });
  void readSse(events, hostEvents);
});
after(async () => {
  stop.abort();
  await host?.close();
  await model?.close();
});

async function prompt(text: string): Promise<string> {
  const created = await host.request('POST', `/api/session?${locationQuery(host.project)}`, {
    location: { directory: host.project }
  });
  const sessionID = created.json.data.id as string;
  const sent = await host.request('POST', `/api/session/${sessionID}/prompt?${locationQuery(host.project)}`, {
    text
  });
  assert.equal(sent.status, 200);
  return sessionID;
}

type Draft = {
  call: string;
  state: string;
  artboards: { name?: string; html: string }[];
  ids?: string[];
  reason?: string;
};
const drafts = () => studioEvents.filter((e) => e.event === 'draft').map((e) => e.data as Draft);

describe('tool input events', () => {
  it('name the tool at the start, carry the whole input at the end, and settle by call id', async () => {
    const sessionID = await prompt('make a page');
    const success = await eventually(async () =>
      hostEvents.find(
        (e) => (e.data as { type?: string }).type === 'session.tool.success' && sameSession(e, sessionID)
      )
    );
    const of = (type: string) =>
      hostEvents
        .map(
          (e) => e.data as { type: string; location?: { directory: string }; data: Record<string, unknown> }
        )
        .filter((e) => e.type === type && e.data.sessionID === sessionID);
    const [started] = of('session.tool.input.started');
    const call = (success.data as { data: { id: string } }).data.id;
    assert.equal(started?.data.name, 'canvas_create');
    assert.equal(started?.data.id, call);
    assert.equal(started?.location?.directory, host.project);
    const [ended] = of('session.tool.input.ended');
    assert.equal(ended?.data.text, PAGE);
    assert.equal(ended?.data.name, undefined);
    // 2.6.5 (as 2.6.3 and 2.6.4) publishes no deltas; if a later version does, they add up to the input.
    const deltas = of('session.tool.input.delta').map((e) => e.data.delta as string);
    assert.ok(deltas.length === 0 || deltas.join('') === PAGE);
    const [called] = of('session.tool.called');
    assert.deepEqual(called?.data.input, JSON.parse(PAGE));
    const order = hostEvents
      .map((e) => e.data as { type: string; data?: { id?: string } })
      .filter((e) => e.data?.id === call)
      .map((e) => e.type);
    assert.deepEqual(order, [
      'session.tool.input.started',
      'session.tool.input.ended',
      'session.tool.called',
      'session.tool.success'
    ]);

    // The Studio got the placeholder from the start, the name from the input, then the created id.
    const mine = await eventually(async () => {
      const list = drafts().filter((d) => d.call === call);
      return list.at(-1)?.state === 'created' ? list : undefined;
    });
    assert.deepEqual(mine[0]?.artboards, []);
    assert.equal(mine[0]?.state, 'writing');
    assert.ok(mine.some((d) => d.state === 'writing' && d.artboards[0]?.name === 'Probe page'));
    assert.ok(mine.some((d) => d.state === 'creating'));
    assert.deepEqual(mine.at(-1)?.ids, ['probe-page']);
    assert.equal(
      mine.at(-1)?.artboards[0]?.html,
      (JSON.parse(PAGE) as { artboards: { html: string }[] }).artboards[0]?.html
    );
  });

  it('open the Studio only for the session whose agent created artboards', async () => {
    // The first test's prompt: its `canvas` events (input started, then created) name its session.
    const opened = await eventually(async () => {
      const found = hostEvents.filter(
        (e) => (e.data as { type?: string }).type === 'rpc.canvas4agents.canvas'
      );
      return found.length >= 2 ? found : undefined;
    });
    for (const event of opened) {
      const payload = (event.data as { data: { data?: unknown } }).data;
      const data = ((payload as { data?: unknown }).data ?? payload) as {
        sessionID?: string;
        directory?: string;
      };
      assert.match(data.sessionID ?? '', /^ses/);
      assert.equal(data.directory, host.project);
    }
  });

  it('tell the window the canvas changed, and list the new artboard in its index', async () => {
    // The first test made "Probe page": its end event and the turn's status go out as `changed`.
    const changed = await eventually(async () =>
      hostEvents.find((e) => (e.data as { type?: string }).type === 'rpc.canvas4agents.changed')
    );
    const status = await host.request('POST', `${rpcPath('status')}?${locationQuery(host.project)}`, {
      input: {}
    });
    // The window reads `{ key, busy }` from the event's data, wrapped or not (gui/host.js eventData).
    const payload = (changed.data as { data: { data?: unknown } }).data;
    const data = ((payload as { data?: unknown }).data ?? payload) as { key: string; busy: boolean };
    assert.equal(data.key, status.json.output.key);
    assert.equal(typeof data.busy, 'boolean');
    const index = await host.request('POST', `${rpcPath('index')}?${locationQuery(host.project)}`, {
      input: { directory: host.project }
    });
    assert.equal(index.status, 200);
    assert.equal(index.json.output.key, status.json.output.key);
    assert.ok(
      index.json.output.artboards.some(
        (artboard: { id: string; name: string }) =>
          artboard.id === 'main:probe-page' && artboard.name === 'Probe page'
      )
    );
  });

  it('end a call the tool refused as failed', async () => {
    const sessionID = await prompt('make nothing');
    const failed = await eventually(async () =>
      hostEvents.find(
        (e) => (e.data as { type?: string }).type === 'session.tool.failed' && sameSession(e, sessionID)
      )
    );
    const call = (failed.data as { data: { id: string } }).data.id;
    const last = await eventually(async () => {
      const draft = drafts()
        .filter((d) => d.call === call)
        .at(-1);
      return draft?.state === 'failed' ? draft : undefined;
    });
    assert.equal(last.reason, 'failed');
  });

  it('end the call of an interrupted turn as aborted, and its draft as interrupted', async () => {
    const sessionID = await prompt('make a slow page');
    const started = await eventually(async () =>
      hostEvents.find(
        (e) =>
          (e.data as { type?: string }).type === 'session.tool.input.started' && sameSession(e, sessionID)
      )
    );
    const call = (started.data as { data: { id: string } }).data.id;
    await eventually(async () => drafts().find((d) => d.call === call));
    const interrupted = await host.request(
      'POST',
      `/api/session/${sessionID}/interrupt?${locationQuery(host.project)}`
    );
    assert.equal(interrupted.status, 200);
    const last = await eventually(async () => {
      const draft = drafts()
        .filter((d) => d.call === call)
        .at(-1);
      return draft?.state === 'failed' ? draft : undefined;
    });
    assert.equal(last.reason, 'interrupted');
    const types = hostEvents
      .map((e) => e.data as { type: string; data?: { id?: string; sessionID?: string } })
      .filter(
        (e) =>
          e.data?.id === call || (e.data?.sessionID === sessionID && e.type.startsWith('session.execution'))
      )
      .map((e) => e.type);
    // The input ends with what was written, the call fails as aborted, then the turn ends.
    assert.deepEqual(types.slice(-3), [
      'session.tool.input.ended',
      'session.tool.failed',
      'session.execution.interrupted'
    ]);
    const failed = hostEvents
      .map((e) => e.data as { type: string; data?: { id?: string; error?: { type?: string } } })
      .find((e) => e.type === 'session.tool.failed' && e.data?.id === call);
    assert.equal(failed?.data?.error?.type, ABORTED);
  });
});

function sameSession(event: Sse, sessionID: string): boolean {
  return (event.data as { data?: { sessionID?: string } }).data?.sessionID === sessionID;
}
