import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  type AgentEvent,
  anchorOf,
  curvePoint,
  enqueueEvent,
  glideBend,
  glideDuration,
  glowing,
  panToShow,
  parseAgentEvent,
  RECENT_MS,
  SUBMITTED_MS
} from '../../studio/src/agent-events.js';

const at = (id: number, patch: Partial<AgentEvent> = {}): AgentEvent => ({
  id,
  canvas: 'c',
  action: 'read',
  label: `event ${id}`,
  at: 0,
  phase: 'start',
  ...patch
});

describe('agent cursor motion', () => {
  it('glides longer for longer distances, within 280 to 900 ms', () => {
    assert.equal(glideDuration(10), 280);
    assert.equal(glideDuration(500), 630);
    assert.equal(glideDuration(5000), 900);
  });

  it('follows a slight curve that starts and ends on the points', () => {
    const from = { x: 0, y: 0 };
    const to = { x: 400, y: 0 };
    assert.deepEqual(curvePoint(from, to, 0, 40), from);
    assert.deepEqual(curvePoint(from, to, 1, 40), to);
    const middle = curvePoint(from, to, 0.5, glideBend(400));
    assert.equal(middle.x, 200);
    assert.equal(Math.abs(middle.y), 48);
    assert.equal(glideBend(2000), 56);
  });

  it('points inside the target, right of and below its middle', () => {
    assert.deepEqual(anchorOf({ x: 100, y: 200, width: 100, height: 40 }), { x: 160, y: 222 });
  });

  it('pans only to reach a point outside the view, centering it', () => {
    const size = { width: 800, height: 600 };
    assert.equal(panToShow({ x: 400, y: 300 }, size), undefined);
    assert.deepEqual(panToShow({ x: 1400, y: 300 }, size), { x: 1000, y: 0 });
    assert.deepEqual(panToShow({ x: 20, y: -100 }, size), { x: -380, y: -400 });
  });
});

describe('agent events', () => {
  it('drop the oldest waiting events past the limit, keeping new artboards to place', () => {
    const placed = at(1, { action: 'create', phase: 'end', ok: true, artboard: 'a' });
    let queue: AgentEvent[] = [];
    for (const event of [placed, at(2), at(3), at(4)]) queue = enqueueEvent(queue, event, 2);
    assert.deepEqual(
      queue.map((event) => event.id),
      [1, 4]
    );
  });

  it('keep the glow on during the turn, or briefly after an event without turn events', () => {
    assert.equal(glowing({ busy: true, canStop: false }, 0, 60_000), true);
    assert.equal(glowing(undefined, 1000, 1000 + RECENT_MS - 1), true);
    assert.equal(glowing({ busy: false, canStop: false }, 1000, 1000 + RECENT_MS), false);
    // Once turns are reported, the end of the turn turns it off at once.
    assert.equal(glowing({ busy: false, canStop: false }, 1000, 1001, true), false);
  });

  it('keep the glow on for a while after a prompt was sent, before the server tells', () => {
    assert.equal(glowing({ busy: false, canStop: false }, 0, 5000, true, 1000), true);
    assert.equal(glowing({ busy: false, canStop: false }, 0, 1000 + SUBMITTED_MS, true, 1000), false);
  });

  it('accept only well-formed events from the stream', () => {
    const good = parseAgentEvent({ ...at(1), artboard: 'home', target: { nodeId: '0.2.1' }, ok: true });
    assert.deepEqual(good?.target, { nodeId: '0.2.1' });
    assert.equal(parseAgentEvent({ ...at(1), target: { nodeId: 'a,b' } })?.target, undefined);
    assert.equal(parseAgentEvent({ ...at(1), action: 'delete' }), undefined);
    assert.equal(parseAgentEvent('nope'), undefined);
  });
});
