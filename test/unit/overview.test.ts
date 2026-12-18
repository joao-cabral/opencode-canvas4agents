import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import type { AgentEvent } from '../../src/activity.js';
import { canvasIndex, changes } from '../../src/overview.js';
import { Project } from '../../src/project.js';

const root = await mkdtemp(path.join(tmpdir(), 'c4a overview-'));
after(() => rm(root, { recursive: true, force: true }));

describe('canvasIndex', () => {
  it('lists files, artboards qualified by file and the components of the Components file', async () => {
    const project = new Project(await mkdtemp(path.join(root, 'repo ')), 'designs');
    await project.files()[0]?.create([{ name: 'Home', html: '<h1>Home</h1>' }]);
    const landing = await project.createFile('Landing');
    await landing.create([{ name: 'A', html: 'a' }], 'Hero');
    const library = await project.createFile('Components');
    await library.create([
      {
        name: 'Buttons',
        html: '<main><button data-component="Button" data-variant="primary" class="btn">Go</button></main>'
      }
    ]);

    const index = await canvasIndex(project, { shown: 'landing', busy: true });
    assert.equal(index.key, project.key);
    assert.equal(index.file, 'landing');
    assert.equal(index.busy, true);
    assert.deepEqual(
      index.files.map((file) => [file.slug, file.name, file.count]),
      [
        ['main', 'Main', 1],
        ['landing', 'Landing', 1],
        ['components', 'Components', 1]
      ]
    );
    assert.deepEqual(
      index.artboards.map((artboard) => [artboard.id, artboard.name, artboard.file, artboard.group]),
      [
        ['main:home', 'Home', 'main', undefined],
        ['landing:hero-a', 'A', 'landing', 'Hero'],
        ['components:buttons', 'Buttons', 'components', undefined]
      ]
    );
    assert.deepEqual(index.components, [
      {
        name: 'Button',
        variant: 'primary',
        artboard: 'components:buttons',
        html: '<button data-component="Button" data-variant="primary" class="btn">Go</button>'
      }
    ]);
  });

  it("uses the project's default file when the Studio shows none or a missing one", async () => {
    const project = new Project(await mkdtemp(path.join(root, 'repo ')), 'designs');
    const index = await canvasIndex(project, { shown: 'nope' });
    assert.equal(index.file, 'main');
    assert.equal(index.busy, false);
    assert.deepEqual(index.artboards, []);
    assert.deepEqual(index.components, []);
  });
});

describe('changes', () => {
  const event = (patch: Partial<AgentEvent>): AgentEvent => ({
    id: 1,
    canvas: 'c',
    action: 'edit',
    label: 'Editing',
    at: 0,
    phase: 'end',
    ok: true,
    ...patch
  });

  it('counts turn status and artboards written, not reads or calls in progress', () => {
    assert.equal(changes({ type: 'status', status: { busy: true, canStop: false } }), true);
    assert.equal(changes({ type: 'agent', event: event({}) }), true);
    assert.equal(changes({ type: 'agent', event: event({ action: 'create' }) }), true);
    assert.equal(changes({ type: 'agent', event: event({ action: 'read' }) }), false);
    assert.equal(changes({ type: 'agent', event: event({ phase: 'start' }) }), false);
    assert.equal(changes({ type: 'agent', event: event({ ok: false }) }), false);
  });
});
