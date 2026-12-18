import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { contentVersion } from 'canvas4agents/agent';
import { Canvas, isArtboardId, legacyGroupName, MANIFEST, parseManifest, slug } from '../../src/canvas.js';

const root = await mkdtemp(path.join(tmpdir(), 'c4a canvas-'));
after(() => rm(root, { recursive: true, force: true }));

const project = () => mkdtemp(path.join(root, 'project '));

describe('slug', () => {
  it('keeps letters and digits, folds accents and joins the rest with dashes', () => {
    assert.equal(slug('Página de Preço #2!'), 'pagina-de-preco-2');
  });

  it('falls back when nothing is left, and never ends in a dash after cutting', () => {
    assert.equal(slug('***'), 'artboard');
    const value = slug(`${'a'.repeat(39)} b`);
    assert.ok(value.length <= 40 && !value.endsWith('-'));
  });
});

describe('isArtboardId', () => {
  it('takes file names and one folder level of the old layout', () => {
    for (const id of ['home', 'pricing-card-bold', 'pricing-mxsck2e8/bold', 'v1.2'])
      assert.ok(isArtboardId(id), id);
  });

  it('refuses paths that climb, hide or nest', () => {
    for (const id of ['../x', 'a/../b', '.hidden', 'a/.b', 'a/b/c', '', 'a\\b', 'x.', '/abs', 3]) {
      assert.equal(isArtboardId(id), false, String(id));
    }
  });
});

describe('parseManifest', () => {
  it('keeps valid entries once and drops the rest', () => {
    const artboards = parseManifest({
      version: 1,
      artboards: [
        { id: 'a', name: 'A', group: 'G', width: 480, createdAt: 5 },
        { id: 'A', name: 'duplicate' },
        { id: '../x', name: 'escape' },
        { id: 'b', width: 10 },
        null
      ]
    });
    assert.deepEqual(artboards, [
      { id: 'a', name: 'A', group: 'G', width: 480, createdAt: 5 },
      { id: 'b', name: 'b', createdAt: 0 }
    ]);
    assert.deepEqual(parseManifest('nope'), []);
  });
});

describe('legacyGroupName', () => {
  it('drops the time suffix of old board folders', () => {
    assert.equal(legacyGroupName('pricing-card-mxsck2e8'), 'Pricing card');
    assert.equal(legacyGroupName('hero'), 'Hero');
  });
});

describe('Canvas', () => {
  it('creates a group of variations next to each other, with files and a manifest', async () => {
    const directory = await project();
    const canvas = new Canvas(directory, '.opencode/designs');
    await canvas.create([{ name: 'Home', html: '<h1>home</h1>' }], undefined, 1);
    const created = await canvas.create(
      [
        { name: 'Minimal', html: '<p>minimal</p>', width: 480 },
        { name: 'Bold', html: '<p>bold</p>' }
      ],
      'Pricing card',
      2
    );

    assert.deepEqual(
      created.map((artboard) => artboard.id),
      ['pricing-card-minimal', 'pricing-card-bold']
    );
    assert.deepEqual(
      canvas.list().map((artboard) => artboard.id),
      ['home', 'pricing-card-minimal', 'pricing-card-bold']
    );
    const folder = path.join(directory, '.opencode/designs');
    assert.deepEqual((await readdir(folder)).sort(), [
      MANIFEST,
      'home.html',
      'pricing-card-bold.html',
      'pricing-card-minimal.html'
    ]);
    const manifest = JSON.parse(await readFile(path.join(folder, MANIFEST), 'utf8'));
    assert.deepEqual(manifest.artboards[1], {
      id: 'pricing-card-minimal',
      name: 'Minimal',
      group: 'Pricing card',
      width: 480,
      createdAt: 2
    });
    const document = await canvas.read('pricing-card-bold');
    assert.equal(document?.html, '<p>bold</p>');
    assert.equal(document?.editedBy, 'agent');
  });

  it('makes repeated names unique', async () => {
    const canvas = new Canvas(await project(), 'designs');
    const created = await canvas.create([
      { name: 'Hero', html: 'a' },
      { name: 'hero', html: 'b' }
    ]);
    await canvas.create([{ name: 'Hero', html: 'c' }]);
    assert.deepEqual(
      [...created.map((artboard) => artboard.id), canvas.list()[2]?.id],
      ['hero', 'hero-2', 'hero-3']
    );
  });

  it('places new artboards right after another one, and renames them in the manifest', async () => {
    const directory = await project();
    const canvas = new Canvas(directory, 'designs');
    await canvas.create([
      { name: 'One', html: '1' },
      { name: 'Two', html: '2' }
    ]);
    const [copy] = await canvas.create([{ name: 'One copy', html: '1' }], undefined, 3, {
      after: 'one',
      editedBy: 'human'
    });
    assert.deepEqual(
      canvas.list().map((artboard) => artboard.id),
      ['one', 'one-copy', 'two']
    );
    assert.equal((await canvas.read('one-copy'))?.editedBy, 'human');

    assert.equal((await canvas.rename(copy?.id ?? '', '  Three  '))?.name, 'Three');
    assert.equal(await canvas.rename('one', ' '), undefined);
    assert.equal(await canvas.rename('missing', 'x'), undefined);
    const manifest = JSON.parse(await readFile(path.join(directory, 'designs', MANIFEST), 'utf8'));
    assert.deepEqual(
      manifest.artboards.map((artboard: { id: string; name: string }) => [artboard.id, artboard.name]),
      [
        ['one', 'One'],
        ['one-copy', 'Three'],
        ['two', 'Two']
      ]
    );
  });

  it('writes only at the base version or at a version the writer has seen', async () => {
    const canvas = new Canvas(await project(), 'designs');
    await canvas.create([{ name: 'A', html: 'one' }]);
    const one = contentVersion('one');

    assert.deepEqual(await canvas.write('a', 'two', { baseVersion: one, editedBy: 'human' }), {
      ok: true,
      version: contentVersion('two')
    });
    const stale = await canvas.write('a', 'three', { baseVersion: one, editedBy: 'human' });
    assert.equal(stale.ok, false);
    assert.equal(!stale.ok && stale.current?.html, 'two');
    assert.equal(
      (
        await canvas.write('a', 'three', {
          baseVersion: one,
          accept: [contentVersion('two')],
          editedBy: 'human'
        })
      ).ok,
      true
    );
    assert.equal((await canvas.write('a', 'three', { baseVersion: 'old', editedBy: 'human' })).ok, true);
    assert.equal((await canvas.read('a'))?.editedBy, 'human');
    assert.deepEqual(await canvas.write('missing', 'x', { editedBy: 'agent' }), { ok: false });
  });

  it('serves the agent contract over the files', async () => {
    const canvas = new Canvas(await project(), 'designs');
    await canvas.create([{ name: 'A', html: '<h1>Old</h1>' }]);
    const store = canvas.store();
    const [info] = await store.list();
    assert.equal(info?.id, 'a');
    assert.equal(info?.bytes, '<h1>Old</h1>'.length);
    const put = await store.put('a', '<h1>New</h1>', { baseVersion: info?.version ?? '', editedBy: 'agent' });
    assert.equal(put.ok, true);
    assert.equal((await store.get('a'))?.editedBy, 'agent');
  });

  it('lists the old <board>/<variation>.html layout and loose files, keeping manifest order', async () => {
    const directory = await project();
    const folder = path.join(directory, 'designs');
    await mkdir(path.join(folder, 'pricing-card-mxsck2e8'), { recursive: true });
    await writeFile(path.join(folder, 'pricing-card-mxsck2e8', 'bold.html'), 'b');
    await writeFile(path.join(folder, 'pricing-card-mxsck2e8', 'minimal.html'), 'm');
    await writeFile(path.join(folder, '.loose.html.x.tmp'), 'temp');
    await writeFile(path.join(folder, 'loose.html'), 'l');
    await writeFile(
      path.join(folder, MANIFEST),
      JSON.stringify({
        artboards: [
          { id: 'loose', name: 'Loose one' },
          { id: 'gone', name: 'Gone' }
        ]
      })
    );

    const canvas = new Canvas(directory, 'designs');
    assert.equal(await canvas.exists(), true);
    assert.deepEqual(
      canvas.list().map(({ id, name, group }) => ({ id, name, group })),
      [
        { id: 'loose', name: 'Loose one', group: undefined },
        { id: 'pricing-card-mxsck2e8/bold', name: 'bold', group: 'Pricing card' },
        { id: 'pricing-card-mxsck2e8/minimal', name: 'minimal', group: 'Pricing card' }
      ]
    );
    assert.equal((await canvas.read('pricing-card-mxsck2e8/bold'))?.html, 'b');
    const states = await canvas.state();
    assert.equal(states[1]?.version, contentVersion('b'));

    // Deleting one adopts the rest into the manifest; the old folder goes with its last file.
    assert.equal(await canvas.remove('pricing-card-mxsck2e8/bold'), true);
    const manifest = JSON.parse(await readFile(path.join(folder, MANIFEST), 'utf8'));
    assert.deepEqual(
      manifest.artboards.map((artboard: { id: string }) => artboard.id),
      ['loose', 'pricing-card-mxsck2e8/minimal']
    );
    assert.equal(await canvas.remove('pricing-card-mxsck2e8/minimal'), true);
    assert.deepEqual((await readdir(folder)).sort(), ['.loose.html.x.tmp', MANIFEST, 'loose.html']);
    assert.equal(await canvas.remove('missing'), false);
  });

  it('finds nothing in a folder without designs, and keeps comments', async () => {
    const canvas = new Canvas(await project(), '.opencode/designs');
    assert.equal(await canvas.exists(), false);
    assert.deepEqual(await canvas.comments(), []);
    await canvas.saveComments([{ id: 'c1' }]);
    assert.deepEqual(await canvas.comments(), [{ id: 'c1' }]);
  });
});
