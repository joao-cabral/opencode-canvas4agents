import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { startLiveHub } from '@canvas4agents/mcp';
import type { Info } from '@opencode/plugin/promise/tool';
import { connectLiveSession, contentVersion, type LiveDocument, type LiveSession } from 'canvas4agents/agent';
import { DesignCheck } from '../../src/design/check.js';
import { hubId } from '../../src/live.js';
import { Canvases } from '../../src/project.js';
import { activityOf, draftsOf, type Runtime } from '../../src/studio.js';
import { addTools, DESCRIPTIONS, descriptions, parseCreate, splitId } from '../../src/tools.js';

const root = await mkdtemp(path.join(tmpdir(), 'c4a tools-'));
/** A fake design check: one finding per artboard whose HTML has "tiny". */
const design = new DesignCheck({
  lookup: { isExecutable: (file) => file === '/fake/detect', env: {}, home: '', platform: 'linux' },
  run: async (_detector, files) => ({
    ok: true,
    findings: new Map(
      files.map((file) => [
        file,
        readFileSync(file, 'utf8').includes('tiny')
          ? [
              {
                antipattern: 'small-text',
                name: 'Small text',
                severity: 'warning',
                line: 1,
                snippet: '9px "tiny"'
              }
            ]
          : []
      ])
    )
  })
});
design.configure('/fake/detect');
const state: Runtime = { canvases: new Canvases('designs'), inbox: [], design };
const project = state.canvases.open(root);
const tools = new Map<string, Info>();
const opened: string[][] = [];
const openedFor: (string | undefined)[] = [];
let remembered = 0;
/** The file "Main", where artboards go by default. */
const main = () => {
  const file = project.file('main');
  assert.ok(file);
  return file;
};
const mainFolder = path.join(root, 'designs', 'files', 'main');

addTools(
  {
    add: (tool: Info) => tools.set(tool.name, tool),
    list: () => [],
    get: () => undefined,
    namespace: () => {},
    update: () => {},
    remove: () => {}
  } as never,
  {
    state,
    project,
    open: async (file, artboards = [], sessionID) => {
      openedFor.push(sessionID);
      opened.push(artboards.map((artboard) => `${file.slug}:${artboard.id}`));
    },
    remember: async () => {
      remembered++;
    }
  }
);

// biome-ignore lint/suspicious/noExplicitAny: tool results are checked as they come.
async function run(name: string, input: unknown = {}): Promise<any> {
  const tool = tools.get(name);
  assert.ok(tool, `no tool ${name}`);
  const result = await tool.execute(input as never, {} as never);
  if (typeof result.content !== 'string') return result;
  try {
    return JSON.parse(result.content);
  } catch {
    return result.content;
  }
}

before(async () => {
  state.hub = await startLiveHub({ port: 0 });
});
after(async () => {
  await state.hub?.close();
  await rm(root, { recursive: true, force: true });
});

describe('canvas tools without the studio', () => {
  it('create artboards, a group of variations, and open the studio on them', async () => {
    const text = await run('canvas_create', {
      group: 'Hero',
      artboards: [
        { name: 'Calm', html: '<h1 id="t">Calm</h1>' },
        { name: 'Loud', html: '<h1 id="t">LOUD</h1>', width: 480 }
      ]
    });
    assert.match(text, /main:hero-calm: Hero · Calm/);
    assert.match(text, /canvas file "Main"/);
    assert.deepEqual(opened.at(-1), ['main:hero-calm', 'main:hero-loud']);
    assert.equal(remembered, 1);
    const listed = await run('canvas_list');
    assert.equal(listed.studio, 'closed');
    assert.equal(listed.defaultFile, 'main');
    assert.deepEqual(
      listed.files[0].artboards.map((artboard: { id: string; group: string }) => [
        artboard.id,
        artboard.group
      ]),
      [
        ['main:hero-calm', 'Hero'],
        ['main:hero-loud', 'Hero']
      ]
    );
  });

  it('end the placeholder of their call with the created ids, or as failed', async () => {
    const drafts = draftsOf(state);
    const sent: { call: string; state: string; ids?: readonly string[]; reason?: string }[] = [];
    const off = activityOf(state).subscribe(project.key, (message) => {
      if (message.type === 'draft') sent.push(message.draft);
    });
    const owner = Symbol();
    const create = tools.get('canvas_create');
    drafts.start(owner, { call: 'call_ok', canvas: project.key, sessionID: 's' });
    await create?.execute(
      { artboards: [{ name: 'Draft page', html: '<p>x</p>' }] } as never,
      {
        id: 'call_ok',
        sessionID: 's'
      } as never
    );
    drafts.start(owner, { call: 'call_bad', canvas: project.key, sessionID: 's' });
    await assert.rejects(
      create?.execute({ artboards: [] } as never, { id: 'call_bad', sessionID: 's' } as never) ??
        Promise.reject()
    );
    off();
    // The Studio opens for the session whose agent created the artboards.
    assert.equal(openedFor.at(-1), 's');
    const created = sent.find((draft) => draft.call === 'call_ok' && draft.state === 'created');
    assert.deepEqual(created?.ids, ['draft-page']);
    assert.equal((created as { file?: string } | undefined)?.file, 'main');
    assert.equal(
      sent.find((draft) => draft.call === 'call_bad' && draft.state === 'failed')?.reason,
      'failed'
    );
  });

  it('describe and apply on the files, refusing a stale version', async () => {
    const outline = await run('canvas_describe', { id: 'hero-calm' });
    const version = /version: (\w+)/.exec(outline)?.[1] ?? '';
    assert.match(outline, /\[0\] h1#t "Calm"/);
    const ok = await run('canvas_apply', {
      id: 'hero-calm',
      baseVersion: version,
      operations: [{ op: 'setText', nodeId: '0', content: 'Quiet' }]
    });
    assert.equal(ok.status, 'ok');
    assert.equal(await readFile(path.join(mainFolder, 'hero-calm.html'), 'utf8'), '<h1 id="t">Quiet</h1>');
    const stale = await run('canvas_apply', {
      id: 'hero-calm',
      baseVersion: version,
      operations: [{ op: 'setText', selector: '#t', content: 'Again' }]
    });
    assert.equal(stale.status, 'conflict');
  });

  it('list the comments the studio saved', async () => {
    await main().saveComments([
      { id: 'c1', artboardId: 'hero-calm', path: '0', target: { tag: 'h1', text: 'Calm' }, body: 'Bigger' },
      { id: 'c2', artboardId: 'hero-loud', path: '0', body: 'Done', resolvedAt: '2026-01-01' }
    ]);
    const { comments } = await run('canvas_comments');
    assert.deepEqual(
      comments.map((comment: { id: string; artboard: string; nodeId: string }) => [
        comment.id,
        comment.artboard,
        comment.nodeId
      ]),
      [['c1', 'main:hero-calm', '0']]
    );
    assert.equal((await run('canvas_comments', { includeResolved: true })).comments.length, 2);
  });
});

describe('canvas files, project components and proposals', () => {
  it('create in a named file, made when new, and list every file', async () => {
    const text = await run('canvas_create', {
      file: 'Dashboard',
      artboards: [{ name: 'Overview', html: '<h1>Overview</h1>' }]
    });
    assert.match(text, /dashboard:overview: Overview/);
    assert.equal(project.file('Dashboard')?.slug, 'dashboard');
    // The file created in is the default from now on.
    const listed = await run('canvas_list');
    assert.equal(listed.defaultFile, 'dashboard');
    assert.deepEqual(
      listed.files.map((file: { file: string; name: string }) => [file.file, file.name]),
      [
        ['main', 'Main'],
        ['dashboard', 'Dashboard']
      ]
    );
    assert.equal((await run('canvas_list', { file: 'dashboard' })).files.length, 1);
    await assert.rejects(
      run('canvas_list', { file: 'Nope' }),
      /No canvas file "Nope"\. The files are: Main \(main\), Dashboard \(dashboard\)/
    );
  });

  it('find artboards by qualified id, by file, or in the one file that has them', async () => {
    assert.match(await run('canvas_describe', { id: 'main:hero-calm' }), /id: main:hero-calm/);
    assert.match(await run('canvas_describe', { id: 'hero-calm', file: 'Main' }), /id: main:hero-calm/);
    // The default file is Dashboard, but only Main has it.
    assert.equal((await run('canvas_read', { id: 'hero-calm' })).id, 'main:hero-calm');
    await assert.rejects(run('canvas_read', { id: 'dashboard:hero-calm' }), /file "Dashboard"/);
    assert.deepEqual(splitId('a:b'), { file: 'a', id: 'b' });
    assert.deepEqual(splitId('board/variant'), { id: 'board/variant' });
  });

  it('list the project components and warn when new HTML looks like one without reusing it', async () => {
    assert.match(await run('canvas_components'), /no "Components" canvas file yet/);
    await run('canvas_create', {
      file: 'Components',
      artboards: [
        {
          name: 'Buttons',
          html: '<body><button data-component="Button" data-variant="primary" class="btn">Save</button><button data-component="Button" data-variant="ghost" class="btn">Skip</button></body>'
        }
      ]
    });
    const listed = await run('canvas_components');
    assert.equal(listed.file, 'Components');
    assert.deepEqual(
      listed.components[0].variants.map((variant: { variant: string }) => variant.variant),
      ['primary', 'ghost']
    );
    assert.equal(listed.components[0].variants[0].artboard, 'components:buttons');
    assert.equal(
      listed.components[0].variants[0].html,
      '<button data-component="Button" data-variant="primary" class="btn">Save</button>'
    );

    const warned = await run('canvas_create', {
      file: 'Dashboard',
      artboards: [{ name: 'Settings', html: '<form><button class="btn">Save</button></form>' }]
    });
    assert.match(
      warned,
      /Project components not reused:\n- 1 element \(<button>\) looks like the project component Button but does not/
    );
    const reused = await run('canvas_create', {
      file: 'Dashboard',
      artboards: [{ name: 'Profile', html: '<button data-component="Button" class="btn">Save</button>' }]
    });
    assert.doesNotMatch(reused, /not reused/);

    const document = await project.file('dashboard')?.read('profile');
    const applied = await run('canvas_apply', {
      id: 'dashboard:profile',
      baseVersion: document?.version,
      operations: [{ op: 'append', selector: 'button', content: '<button style="color:red">Again</button>' }]
    });
    assert.equal(applied.status, 'ok');
    assert.equal(applied.warnings.length, 1);
  });

  it('describe the proposals rule from the option', () => {
    assert.match(DESCRIPTIONS.create, /make 2 proposals in one call/);
    assert.match(DESCRIPTIONS.create, /"Proposal A" and "Proposal B"/);
    assert.match(DESCRIPTIONS.create, /Keep this/);
    const single = descriptions({ proposals: 1 });
    assert.doesNotMatch(single.create, /Proposal A/);
    assert.match(single.create, /one design per screen/);
    assert.match(DESCRIPTIONS.components, /data-component="<Name>"/);
  });
});

describe('design brief and design check', () => {
  it('list design-check findings after create and apply, and suggest a brief when there is none', async () => {
    const text = await run('canvas_create', {
      file: 'Checks',
      artboards: [{ name: 'Tiny', html: '<p style="font-size:9px">tiny</p>' }]
    });
    assert.match(
      text,
      /Design check \(Impeccable detect\): 1 finding\..*\n- \[warning\] Small text \(small-text\), line 1: 9px "tiny"/
    );
    assert.match(text, /no DESIGN\.md at its root: do not invent a style/);
    assert.deepEqual(design.result(`${project.file('checks')?.key}:tiny`)?.count, 1);

    const clean = await run('canvas_create', {
      file: 'Checks',
      artboards: [{ name: 'Big', html: '<p>big</p>' }]
    });
    assert.doesNotMatch(clean, /Design check/);
    const document = await project.file('checks')?.read('big');
    const applied = await run('canvas_apply', {
      id: 'checks:big',
      baseVersion: document?.version,
      operations: [{ op: 'append', selector: 'p', content: '<small>tiny</small>' }]
    });
    assert.equal(applied.status, 'ok');
    assert.equal(applied.designCheck.length, 2);
    assert.match(applied.designCheck[1], /Small text/);
  });

  it('return the brief and which design tools are installed', async () => {
    const none = await run('canvas_design_context');
    assert.equal(none.design, null);
    assert.match(none.guidance, /craft-setup/);
    assert.equal(none.designCheck, 'on (/fake/detect)');
    await writeFile(path.join(root, 'DESIGN.md'), '# DESIGN.md\n\n## Colors\nTeal.\n');
    const brief = await run('canvas_design_context');
    assert.equal(brief.design.path, path.join(root, 'DESIGN.md'));
    assert.deepEqual(brief.design.sections, ['Colors']);
    assert.match(brief.guidance, /Follow the project's design brief/);
    const text = await run('canvas_create', {
      file: 'Checks',
      artboards: [{ name: 'Ok', html: '<p>ok</p>' }]
    });
    assert.doesNotMatch(text, /no DESIGN\.md/);
  });

  it('tell the agent to follow DESIGN.md in the descriptions', () => {
    assert.match(DESCRIPTIONS.create, /DESIGN\.md.*canvas_design_context.*craft-setup/);
    assert.match(DESCRIPTIONS.components, /DESIGN\.md first/);
    assert.match(DESCRIPTIONS.apply, /design-check findings/);
  });
});

describe('canvas tools with the studio open on the canvas', () => {
  let session: LiveSession;
  const documents = new Map<string, LiveDocument>();
  const canvas = {
    get key() {
      return main().key;
    }
  };
  const set = (id: string, html: string) =>
    documents.set(hubId(canvas.key, id), {
      id: hubId(canvas.key, id),
      name: id,
      html,
      version: contentVersion(html),
      editedBy: 'human'
    });

  before(async () => {
    // The studio has an unsaved hand edit of hero-loud: the editor, not the file, is the truth.
    set('hero-calm', '<h1 id="t">Quiet</h1>');
    set('hero-loud', '<h1 id="t">LOUD!!</h1>');
    session = connectLiveSession({
      url: `ws://127.0.0.1:${state.hub?.port}`,
      source: {
        documents: () => [...documents.values()],
        write: async (id, html, baseVersion) => {
          const current = documents.get(id);
          if (!current) return { ok: false };
          if (current.version !== baseVersion) return { ok: false, current };
          set(id.slice(canvas.key.length + 1), html);
          return { ok: true, version: contentVersion(html) };
        },
        capture: async () => ({ data: 'aGk=', mimeType: 'image/png', width: 2, height: 1 }),
        comments: () => [],
        replyComment: async (commentId) => commentId === 'c1'
      }
    });
    while (!(await state.hub?.list())?.length) await new Promise((resolve) => setTimeout(resolve, 20));
  });
  after(() => session.close());

  it('read and write through the studio, and save the file once it applied', async () => {
    assert.equal((await run('canvas_list')).studio, 'open on the file "Main"');
    const read = await run('canvas_read', { id: 'hero-loud' });
    assert.equal(read.html, '<h1 id="t">LOUD!!</h1>');
    const result = await run('canvas_apply', {
      id: 'hero-loud',
      baseVersion: read.version,
      operations: [{ op: 'setAttributes', selector: '#t', attributes: { class: 'big' } }]
    });
    assert.equal(result.status, 'ok');
    const html = '<h1 id="t" class="big">LOUD!!</h1>';
    assert.equal(documents.get(hubId(canvas.key, 'hero-loud'))?.html, html);
    assert.equal(await readFile(path.join(mainFolder, 'hero-loud.html'), 'utf8'), html);
  });

  it('capture an image as a data URL file and reply to comments', async () => {
    const result = await run('canvas_capture', { id: 'hero-calm' });
    assert.deepEqual(result.content[0], {
      type: 'file',
      uri: 'data:image/png;base64,aGk=',
      mime: 'image/png',
      name: 'hero-calm.png'
    });
    assert.equal(await run('canvas_reply_comment', { commentId: 'c1', body: 'Done' }), 'Replied.');
    await assert.rejects(run('canvas_reply_comment', { commentId: 'nope', body: 'x' }), /No comment/);
  });
});

describe('parseCreate', () => {
  it('needs html, 1 to 4 artboards and a group for variations', () => {
    assert.throws(() => parseCreate({ artboards: [] }), /1 to 4/);
    assert.throws(() => parseCreate({ artboards: [{ name: 'a', html: ' ' }] }), /no html/);
    assert.throws(
      () =>
        parseCreate({
          artboards: [
            { name: 'a', html: 'a' },
            { name: 'b', html: 'b' }
          ]
        }),
      /group/
    );
    assert.deepEqual(parseCreate({ artboards: [{ name: ' ', html: 'x', width: 9 }] }), {
      artboards: [{ name: 'Artboard 1', html: 'x' }]
    });
    assert.equal(parseCreate({ file: ' Landing ', artboards: [{ name: 'a', html: 'x' }] }).file, 'Landing');
  });
});
