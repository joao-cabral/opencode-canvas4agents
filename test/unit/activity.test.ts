import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { Info } from '@opencode/plugin/promise/tool';
import {
  Activity,
  type AgentEvent,
  BUSY_STALE_MS,
  editLabel,
  REPLAY_MS,
  thingOf
} from '../../src/activity.js';
import { Canvases } from '../../src/project.js';
import { activityOf, type Runtime, startStudio } from '../../src/studio.js';
import { addTools } from '../../src/tools.js';

const event = (canvas: string, label = 'Reading Home') =>
  ({ canvas, action: 'read', label, phase: 'start', artboard: 'home' }) as const;

describe('agent activity', () => {
  it('counts a turn as running between its events, for sessions that used the canvas', () => {
    const activity = new Activity();
    const statuses: boolean[] = [];
    activity.subscribe('a', (message) => {
      if (message.type === 'status') statuses.push(message.status.busy);
    });
    // Before any turn event arrives, a tool call alone does not say a turn runs.
    activity.touch('a', 's1', 0);
    assert.equal(activity.status('a', 0).busy, false);

    activity.execution('other', true, 1);
    activity.execution('s1', true, 2);
    assert.equal(activity.status('a', 2).busy, true);
    assert.equal(activity.status('b', 2).busy, false);
    activity.execution('s1', false, 3);
    assert.equal(activity.status('a', 3).busy, false);

    // Once turn events flow, a session's first tool call marks its turn as running.
    activity.touch('a', 's2', 4);
    assert.equal(activity.status('a', 4).busy, true);
    assert.equal(activity.status('a', 4 + BUSY_STALE_MS).busy, false);
    assert.deepEqual(statuses, [true, false, true]);
  });

  it('stops only the running turns of the canvas, when it can', async () => {
    const activity = new Activity();
    activity.execution('x', true, 0);
    activity.touch('a', 's1');
    activity.touch('a', 's2');
    activity.touch('b', 's3');
    activity.execution('s2', false);
    assert.equal(activity.status('a').canStop, false);
    assert.equal(await activity.stop('a'), 0);

    const stopped: string[] = [];
    const remove = activity.setStopper('a', async (sessionID) => {
      stopped.push(sessionID);
      return true;
    });
    assert.equal(activity.status('a').canStop, true);
    assert.equal(await activity.stop('a'), 1);
    assert.deepEqual(stopped, ['s1']);
    remove();
    assert.equal(activity.status('a').canStop, false);
  });

  it('replays the recent events a reconnecting page missed', () => {
    const activity = new Activity();
    const first = activity.publish(event('a'), 1000);
    activity.publish(event('b'), 1000);
    const third = activity.publish(event('a', 'Looking at Home'), 2000);
    assert.deepEqual(
      activity.since('a', first.id, 2000).map((entry) => entry.label),
      ['Looking at Home']
    );
    assert.deepEqual(activity.since('a', 0, 1000 + REPLAY_MS + 1), [third]);
  });
});

describe('activity labels', () => {
  it('name elements by tag, or by class or id when the tag says little', () => {
    assert.equal(thingOf('button', '.cta'), 'button');
    assert.equal(thingOf('div', '.grid > .pricing-card'), 'pricing card');
    assert.equal(thingOf('section', '#heroBanner'), 'hero banner');
    assert.equal(thingOf('div', 'div'), 'element');
    assert.equal(thingOf('h2'), 'heading');
  });

  it('say what an apply does', () => {
    assert.equal(
      editLabel([{ op: 'setText', selector: 'button' }], [{ tag: 'button' }], 'Home'),
      'Writing the button'
    );
    assert.equal(editLabel([{ op: 'appendCss', content: 'a{}' }], [], 'Home'), 'Styling Home');
    assert.equal(
      editLabel(
        [
          { op: 'remove', nodeId: '0.1' },
          { op: 'append', selector: 'ul', content: '<li>x</li>' },
          { op: 'setText', selector: 'h1', content: 'x' }
        ],
        [{ tag: 'img' }],
        'Home'
      ),
      'Removing the image (+2)'
    );
  });
});

const toolsRoot = await mkdtemp(path.join(tmpdir(), 'c4a activity-'));

describe('activity of the tools', () => {
  const root = toolsRoot;
  const state: Runtime = { canvases: new Canvases('designs'), inbox: [] };
  const canvas = state.canvases.open(root);
  const tools = new Map<string, Info>();
  addTools({ add: (tool: Info) => tools.set(tool.name, tool) } as never, {
    state,
    project: canvas,
    open: async () => {},
    remember: async () => {}
  });
  const run = async (name: string, input: unknown) =>
    tools.get(name)?.execute(input as never, { sessionID: 'ses_1' } as never);
  const seen: AgentEvent[] = [];
  activityOf(state).subscribe(canvas.key, (message) => {
    if (message.type === 'agent') seen.push(message.event);
  });
  after(() => rm(root, { recursive: true, force: true }));

  it('publish each call with its artboard, target element and outcome', async () => {
    await run('canvas_create', {
      group: 'Pricing card',
      artboards: [
        { name: 'Bold', html: '<main><h1>Bold</h1><button class="cta">Buy</button></main>' },
        { name: 'Calm', html: '<main><h1>Calm</h1></main>' }
      ]
    });
    assert.deepEqual(
      seen.map((entry) => [entry.phase, entry.file, entry.artboard, entry.label, entry.ok]),
      [
        ['start', 'main', undefined, 'Creating Pricing card', undefined],
        ['end', 'main', 'pricing-card-bold', 'Creating Pricing card · Bold', true],
        ['end', 'main', 'pricing-card-calm', 'Creating Pricing card · Calm', true]
      ]
    );

    seen.length = 0;
    const document = await canvas.file('main')?.read('pricing-card-bold');
    await run('canvas_apply', {
      id: 'pricing-card-bold',
      baseVersion: document?.version,
      operations: [{ op: 'setText', selector: '.cta', content: 'Buy now' }]
    });
    await run('canvas_apply', {
      id: 'pricing-card-bold',
      baseVersion: document?.version,
      operations: [{ op: 'setText', selector: '.cta', content: 'Stale' }]
    });
    assert.deepEqual(
      seen.map((entry) => [entry.phase, entry.target?.nodeId, entry.label, entry.ok]),
      [
        ['start', '0.1', 'Writing the button', undefined],
        ['end', '0.1', 'Writing the button', true],
        ['start', '0.1', 'Writing the button', undefined],
        ['end', '0.1', 'Writing the button', false]
      ]
    );
  });
});

describe('activity routes', () => {
  let root = '';
  const state: Runtime = { canvases: new Canvases('designs'), inbox: [] };
  let key = '';

  before(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'c4a activity-routes-'));
    key = state.canvases.open(root).key;
    await startStudio(state, () => {});
  });
  after(async () => {
    await state.hub?.close();
    state.http?.closeAllConnections();
    await new Promise((resolve) => state.http?.close(resolve));
    await rm(root, { recursive: true, force: true });
  });

  function call(method: string, pathname: string, headers: Record<string, string> = {}) {
    return new Promise<{ status: number; body: string }>((resolve, reject) => {
      const req = request(new URL(pathname, state.url), { method, headers }, (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => {
          body += chunk;
        });
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
      });
      req.on('error', reject);
      req.end();
    });
  }

  it('stream the status and the events of one canvas', async () => {
    const messages: string[] = [];
    const done = new Promise<void>((resolve, reject) => {
      const req = request(new URL(`/api/canvases/${key}/activity`, state.url), (res) => {
        assert.equal(res.statusCode, 200);
        assert.match(String(res.headers['content-type']), /^text\/event-stream/);
        res.setEncoding('utf8');
        res.on('data', (chunk: string) => {
          messages.push(chunk);
          if (messages.join('').includes('event: status')) {
            activityOf(state).publish(event('other'));
            activityOf(state).publish(event(key));
          }
          if (messages.join('').includes('event: agent')) {
            req.destroy();
            resolve();
          }
        });
      });
      req.on('error', (error) => {
        if (!messages.join('').includes('event: agent')) reject(error);
      });
      req.end();
    });
    await done;
    const text = messages.join('');
    assert.match(text, /event: status\ndata: \{"busy":false,"canStop":false\}/);
    const agent = /id: \d+\nevent: agent\ndata: (.*)\n/.exec(text);
    assert.equal((JSON.parse(agent?.[1] ?? '{}') as AgentEvent).canvas, key);
    assert.equal(text.match(/event: agent/g)?.length, 1);
  });

  it('keep the rules of the studio server', async () => {
    const host = new URL(state.url ?? '').host;
    assert.equal((await call('GET', '/api/canvases/000000000000/activity')).status, 404);
    assert.equal((await call('GET', `/api/canvases/${key}/activity`, { host: 'evil.test' })).status, 421);
    assert.equal(
      (await call('POST', `/api/canvases/${key}/stop`, { origin: 'http://evil.test' })).status,
      403
    );
    const stopped: string[] = [];
    activityOf(state).execution('x', true);
    activityOf(state).touch(key, 'ses_9');
    activityOf(state).setStopper(key, async (sessionID) => {
      stopped.push(sessionID);
      return true;
    });
    const answer = await call('POST', `/api/canvases/${key}/stop`, { origin: `http://${host}` });
    assert.deepEqual(JSON.parse(answer.body), { stopped: 1 });
    assert.deepEqual(stopped, ['ses_9']);
  });
});
