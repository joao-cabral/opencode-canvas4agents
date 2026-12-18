import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { canvasKey, fileKey, MANIFEST } from '../../src/canvas.js';
import {
  Canvases,
  FILES_FOLDER,
  FILES_INDEX,
  isFileSlug,
  Project,
  parseFilesIndex,
  STAGING,
  titleOf
} from '../../src/project.js';

const root = await mkdtemp(path.join(tmpdir(), 'c4a project-'));
after(() => rm(root, { recursive: true, force: true }));

const folder = () => mkdtemp(path.join(root, 'repo '));

/** A designs folder of the old single-canvas layout: artboards, a group, widths, comments, an old board. */
async function oldLayout(directory: string) {
  const designs = path.join(directory, 'designs');
  await mkdir(path.join(designs, 'pricing-mxsck2e8'), { recursive: true });
  await mkdir(path.join(designs, 'files'), { recursive: true });
  await writeFile(path.join(designs, 'home.html'), '<h1>home</h1>');
  await writeFile(path.join(designs, 'hero-calm.html'), '<h1>calm</h1>');
  await writeFile(path.join(designs, 'pricing-mxsck2e8', 'bold.html'), 'bold');
  // An old board that happens to be called "files": HTML files directly inside.
  await writeFile(path.join(designs, 'files', 'one.html'), 'one');
  await writeFile(path.join(designs, 'notes.txt'), 'not a design');
  await writeFile(
    path.join(designs, MANIFEST),
    JSON.stringify({
      version: 1,
      artboards: [
        { id: 'home', name: 'Home', createdAt: 1 },
        { id: 'hero-calm', name: 'Calm', group: 'Hero', width: 480, createdAt: 2 }
      ]
    })
  );
  await writeFile(path.join(designs, 'comments.json'), JSON.stringify([{ id: 'c1', artboardId: 'home' }]));
  return designs;
}

describe('file slugs and the index', () => {
  it('takes lowercase slugs and reads valid entries once', () => {
    for (const value of ['main', 'landing-page', 'a1']) assert.ok(isFileSlug(value), value);
    for (const value of ['Main', '-a', 'a-', '../x', '', 'a/b', 3]) assert.equal(isFileSlug(value), false);
    assert.equal(titleOf('landing-page'), 'Landing page');
    assert.deepEqual(
      parseFilesIndex({
        files: [
          { slug: 'main', name: ' Main ', createdAt: 1 },
          { slug: 'main' },
          { slug: 'Bad' },
          { slug: 'x' }
        ],
        open: 'x'
      }),
      {
        files: [
          { slug: 'main', name: 'Main', createdAt: 1 },
          { slug: 'x', name: 'X', createdAt: 0 }
        ],
        open: 'x'
      }
    );
    assert.deepEqual(parseFilesIndex(null), { files: [] });
  });
});

describe('Project', () => {
  it('moves the old single canvas into the file "Main" without losing anything', async () => {
    const directory = await folder();
    const designs = await oldLayout(directory);
    const project = new Project(directory, 'designs');
    await project.sync(0);

    const [main] = project.files();
    assert.equal(project.files().length, 1);
    assert.equal(main?.fileName, 'Main');
    assert.equal(main?.root, path.join(designs, FILES_FOLDER, 'main'));
    assert.equal(main?.key, fileKey(directory, 'main'));
    await main?.sync(0);
    assert.deepEqual(
      main?.list().map(({ id, name, group, width }) => ({ id, name, group, width })),
      [
        { id: 'home', name: 'Home', group: undefined, width: undefined },
        { id: 'hero-calm', name: 'Calm', group: 'Hero', width: 480 },
        { id: 'files/one', name: 'one', group: 'Files', width: undefined },
        { id: 'pricing-mxsck2e8/bold', name: 'bold', group: 'Pricing', width: undefined }
      ]
    );
    assert.equal((await main?.read('files/one'))?.html, 'one');
    assert.deepEqual(await main?.comments(), [{ id: 'c1', artboardId: 'home' }]);
    // Only what belonged to the canvas moved; the rest stays where it was.
    assert.deepEqual((await readdir(designs)).sort(), [FILES_FOLDER, FILES_INDEX, 'notes.txt']);
    const index = JSON.parse(await readFile(path.join(designs, FILES_INDEX), 'utf8'));
    assert.deepEqual(
      index.files.map((entry: { slug: string; name: string }) => [entry.slug, entry.name]),
      [['main', 'Main']]
    );
    assert.equal(index.open, 'main');

    // Again: nothing to do, nothing changes.
    const again = new Project(directory, 'designs');
    await again.sync(0);
    assert.deepEqual(
      again.files().map((file) => file.slug),
      ['main']
    );
    assert.deepEqual((await readdir(path.join(designs, FILES_FOLDER))).sort(), ['main']);
  });

  it('finishes a migration cut short, from its staging folder', async () => {
    const directory = await folder();
    const designs = await oldLayout(directory);
    // As if the last run stopped after moving two entries.
    await mkdir(path.join(designs, STAGING));
    for (const name of ['home.html', MANIFEST]) {
      await writeFile(path.join(designs, STAGING, name), await readFile(path.join(designs, name)));
      await rm(path.join(designs, name));
    }
    const project = new Project(directory, 'designs');
    await project.sync(0);
    const main = project.file('Main');
    await main?.sync(0);
    assert.deepEqual(
      main
        ?.list()
        .map((artboard) => artboard.id)
        .slice(0, 2),
      ['home', 'hero-calm']
    );
    assert.equal((await readdir(designs)).includes(STAGING), false);
  });

  it('starts with "Main" in an empty folder and writes nothing until a file is made', async () => {
    const directory = await folder();
    const project = new Project(directory, 'designs');
    await project.sync(0);
    assert.deepEqual(
      project.files().map((file) => [file.slug, file.fileName]),
      [['main', 'Main']]
    );
    assert.equal(await project.exists(), false);
    assert.deepEqual(await readdir(directory), []);
    await project.files()[0]?.create([{ name: 'Home', html: 'h' }]);
    assert.equal(await project.exists(), true);
    assert.equal((await project.recent()).slug, 'main');
  });

  it('makes, copies, renames and deletes files, and remembers the one the Studio shows', async () => {
    const directory = await folder();
    const project = new Project(directory, 'designs');
    const main = (await project.recent()) ?? project.files()[0];
    await main.create([{ name: 'Home', html: 'h' }]);
    await main.saveComments([{ id: 'c1', artboardId: 'home' }]);

    const landing = await project.createFile('Landing');
    assert.equal(landing.slug, 'landing');
    assert.equal(await project.createFile('landing'), landing);
    const copy = await project.createFile('Main copy', { from: 'main' });
    await copy.sync(0);
    assert.deepEqual(
      copy.list().map((artboard) => artboard.id),
      ['home']
    );
    assert.deepEqual(await copy.comments(), [{ id: 'c1', artboardId: 'home' }]);
    assert.deepEqual(
      project.files().map((file) => file.slug),
      ['main', 'main-copy', 'landing']
    );

    assert.equal((await project.renameFile('landing', ' Marketing '))?.fileName, 'Marketing');
    assert.equal(project.file('marketing')?.slug, 'landing');
    assert.equal(project.file('LANDING')?.slug, 'landing');
    await assert.rejects(project.renameFile('landing', 'main'), /Another file/);

    assert.equal(await project.setOpen('landing'), true);
    assert.equal(project.defaultSlug(), 'landing');
    assert.equal(await project.setOpen('nope'), false);
    assert.equal(await project.deleteFile('landing'), true);
    assert.equal(project.defaultSlug(), 'main');
    assert.equal(await project.deleteFile('landing'), false);
    await project.deleteFile('main-copy');
    await assert.rejects(project.deleteFile('main'), /last/);

    // Another instance reads the same files and order back.
    const again = new Project(directory, 'designs');
    await again.sync(0);
    assert.deepEqual(
      again.files().map((file) => [file.slug, file.fileName]),
      [['main', 'Main']]
    );
  });
});

describe('Canvases', () => {
  it('keeps one project per folder, found by a stable key, and files by theirs', async () => {
    const directory = await folder();
    const canvases = new Canvases('designs');
    const project = canvases.open(directory);
    assert.equal(canvases.open(`${directory}/`), project);
    assert.equal(project.key, canvasKey(directory));
    assert.match(project.key, /^[0-9a-f]{12}$/);
    assert.equal(canvases.byKey(project.key), project);
    assert.equal(canvases.byKey('000000000000'), undefined);
    const landing = await project.createFile('Landing');
    assert.equal((await canvases.fileByKey(landing.key))?.file, landing);
    assert.notEqual(landing.key, project.key);
    assert.equal(await canvases.fileByKey('000000000000'), undefined);
  });
});
