import assert from 'node:assert/strict';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { BoardStore, slug, variantNames } from '../../src/boards.js';

const root = await mkdtemp(path.join(tmpdir(), 'c4a boards-'));
after(() => rm(root, { recursive: true, force: true }));

describe('slug', () => {
  it('keeps letters and digits, folds accents and joins the rest with dashes', () => {
    assert.equal(slug('Página de Preço #2!'), 'pagina-de-preco-2');
  });

  it('falls back when nothing is left', () => {
    assert.equal(slug('***'), 'board');
    assert.equal(slug('', 'variant-1'), 'variant-1');
  });

  it('never ends in a dash after cutting to 40 characters', () => {
    const value = slug(`${'a'.repeat(39)} b`);
    assert.ok(value.length <= 40);
    assert.ok(!value.endsWith('-'));
  });
});

describe('variantNames', () => {
  it('makes repeated names unique in order', () => {
    const names = variantNames([
      { name: 'Bold', html: '' },
      { name: 'bold', html: '' },
      { name: '', html: '' }
    ]);
    assert.deepEqual(names, ['bold', 'bold-2', 'variant-3']);
  });
});

describe('BoardStore', () => {
  it('writes a board, reads its variations and lists it first', async () => {
    const directory = await mkdtemp(path.join(root, 'project '));
    const store = new BoardStore('.opencode/designs');
    const older = await store.create(directory, 'Old', [{ name: 'a', html: '<p>a</p>' }], 1000);
    const board = await store.create(
      directory,
      'Pricing card',
      [
        { name: 'Minimal', html: '<p>minimal</p>' },
        { name: 'Bold', html: '<p>bold</p>' }
      ],
      2000
    );

    assert.equal(board.id, `pricing-card-${(2000).toString(36)}`);
    assert.deepEqual(board.variants, ['minimal', 'bold']);
    assert.deepEqual(
      store.list().map((b) => b.id),
      [board.id, older.id]
    );
    assert.equal(await store.read(board.id, 'bold'), '<p>bold</p>');
    const files = await readdir(path.join(directory, '.opencode/designs', board.id));
    assert.deepEqual(files.sort(), ['bold.html', 'minimal.html']);
  });

  it('reads nothing for an unknown board or variation, including path tricks', async () => {
    const directory = await mkdtemp(path.join(root, 'project '));
    const store = new BoardStore('.opencode/designs');
    const board = await store.create(directory, 'x', [{ name: 'a', html: 'a' }]);
    assert.equal(await store.read('missing', 'a'), undefined);
    assert.equal(await store.read(board.id, '../../../etc/passwd'), undefined);
  });

  it('lists boards a new process finds on disk', async () => {
    const directory = await mkdtemp(path.join(root, 'project '));
    const first = new BoardStore('designs');
    const board = await first.create(directory, 'Hero', [
      { name: 'b', html: 'b' },
      { name: 'a', html: 'a' }
    ]);

    const second = new BoardStore('designs');
    assert.equal(await second.has(directory), true);
    assert.equal(await second.load(directory), 1);
    assert.equal(await second.load(directory), 0);
    assert.deepEqual(second.get(board.id)?.variants, ['a', 'b']);
    assert.equal(await second.read(board.id, 'a'), 'a');
    assert.equal(await readFile(path.join(directory, 'designs', board.id, 'b.html'), 'utf8'), 'b');
  });

  it('finds no boards in a folder without the designs folder', async () => {
    const directory = await mkdtemp(path.join(root, 'empty '));
    const store = new BoardStore('.opencode/designs');
    assert.equal(await store.has(directory), false);
    assert.equal(await store.load(directory), 0);
  });
});
