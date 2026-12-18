import assert from 'node:assert/strict';
import { describe, it, type TestContext } from 'node:test';
import { sse } from '../../src/activity.js';
import {
  DRAFT_HTML_LIMIT,
  DRAFT_IDLE_MS,
  DRAFT_LIMIT,
  DRAFT_PUSH_MS,
  type Draft,
  Drafts
} from '../../src/drafts.js';

const START = { call: 'call_1', canvas: 'aaaaaaaaaaaa', sessionID: 's1' };

function setup(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const sent: Draft[] = [];
  return { sent, drafts: new Drafts((draft) => sent.push(draft)) };
}

describe('drafts', () => {
  it('sends the state at once on start, then at most every push interval while input streams', (t) => {
    const { sent, drafts } = setup(t);
    const owner = Symbol();
    assert.equal(drafts.start(owner, START), true);
    assert.deepEqual(
      sent.map((d) => [d.state, d.artboards.length]),
      [['writing', 0]]
    );
    const input = JSON.stringify({ artboards: [{ name: 'Home', html: '<h1>Hi</h1>' }] });
    for (const char of input) drafts.append(owner, START.call, char);
    assert.equal(sent.length, 1);
    t.mock.timers.tick(DRAFT_PUSH_MS);
    assert.equal(sent.length, 2);
    assert.deepEqual(sent[1]?.artboards, [{ name: 'Home', html: '<h1>Hi</h1>', done: true }]);
  });

  it("names the file the artboards go to: the input's, the default, then the tool's", (t) => {
    t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
    const sent: Draft[] = [];
    const drafts = new Drafts(
      (draft) => sent.push(draft),
      Date.now,
      (_canvas, file) => (file ? file.toLowerCase() : 'main')
    );
    const owner = Symbol();
    drafts.start(owner, START);
    assert.equal(sent.at(-1)?.file, 'main');
    drafts.ended(
      owner,
      START.call,
      JSON.stringify({ file: 'Landing', artboards: [{ name: 'A', html: 'a' }] })
    );
    assert.equal(sent.at(-1)?.file, 'landing');
    drafts.created(START.call, ['a'], 'landing-2');
    assert.equal(sent.at(-1)?.file, 'landing-2');
  });

  it('belongs to the instance that saw the start first', (t) => {
    const { sent, drafts } = setup(t);
    const first = Symbol();
    const second = Symbol();
    assert.equal(drafts.start(first, START), true);
    assert.equal(drafts.start(second, START), false);
    drafts.ended(second, START.call, '{"artboards":[{"name":"Other","html":""}]}');
    assert.equal(sent.length, 1);
    drafts.ended(first, START.call, '{"artboards":[{"name":"Home","html":"<p>"}]}');
    assert.equal(sent.at(-1)?.artboards[0]?.name, 'Home');
  });

  it('takes the ended text over what deltas built, and ends with the created ids', (t) => {
    const { sent, drafts } = setup(t);
    const owner = Symbol();
    drafts.start(owner, START);
    drafts.append(owner, START.call, '{"artboards":[{"name":"Ho');
    drafts.ended(
      owner,
      START.call,
      '{"group":"Hero","artboards":[{"name":"A","html":"a"},{"name":"B","html":"b"}]}'
    );
    // Deltas after the end are ignored.
    drafts.append(owner, START.call, 'garbage');
    drafts.called(owner, START.call);
    drafts.created(START.call, ['hero-a', 'hero-b']);
    assert.deepEqual(
      sent.map((d) => d.state),
      ['writing', 'writing', 'creating', 'created']
    );
    const last = sent.at(-1);
    assert.equal(last?.group, 'Hero');
    assert.deepEqual(last?.ids, ['hero-a', 'hero-b']);
    assert.equal(drafts.has(START.call), false);
    // A later success of the same call sends nothing more.
    drafts.succeeded(START.call);
    assert.equal(sent.length, 4);
  });

  it('fails the calls of a turn that ended, and of a call silent for too long', (t) => {
    const { sent, drafts } = setup(t);
    const owner = Symbol();
    drafts.start(owner, START);
    drafts.start(owner, { ...START, call: 'call_2', sessionID: 's2' });
    drafts.turnEnded('s1', true);
    assert.deepEqual(
      [sent.at(-1)?.call, sent.at(-1)?.state, sent.at(-1)?.reason],
      ['call_1', 'failed', 'interrupted']
    );
    t.mock.timers.tick(DRAFT_IDLE_MS);
    assert.deepEqual([sent.at(-1)?.call, sent.at(-1)?.reason], ['call_2', 'timeout']);
    assert.deepEqual(drafts.of(START.canvas), []);
  });

  it('bounds the calls kept and the html sent', (t) => {
    const { sent, drafts } = setup(t);
    const owner = Symbol();
    for (let i = 0; i <= DRAFT_LIMIT; i++) drafts.start(owner, { ...START, call: `c${i}` });
    assert.equal(drafts.has('c0'), false);
    assert.equal(drafts.of(START.canvas).length, DRAFT_LIMIT);
    const html = 'x'.repeat(DRAFT_HTML_LIMIT + 10);
    drafts.ended(owner, 'c1', JSON.stringify({ artboards: [{ name: 'Big', html }] }));
    const big = sent.at(-1);
    assert.equal(big?.truncated, true);
    assert.equal(big?.artboards[0]?.html.length, DRAFT_HTML_LIMIT);
    assert.equal(big?.artboards[0]?.done, false);
  });

  it('streams as a draft server-sent event', (t) => {
    const { sent, drafts } = setup(t);
    drafts.start(Symbol(), START);
    const draft = sent[0] as Draft;
    assert.equal(sse({ type: 'draft', draft }), `event: draft\ndata: ${JSON.stringify(draft)}\n\n`);
  });
});
