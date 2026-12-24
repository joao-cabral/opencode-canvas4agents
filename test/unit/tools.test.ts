// The OpenCode side of the canvas tools: what the plugin adds to `createCanvasTools` of
// canvas4agents/agent (registration with OpenCode, the Studio opened for the calling session,
// drafts, the design check, captures as files, and one live hub for several projects).
// The tools' own behaviour is tested in the core.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { startLiveHub } from '@canvas4agents/mcp';
import { Workspace } from '@canvas4agents/workspace';
import type { Info } from '@opencode/plugin/promise/tool';
import { connectLiveSession, contentVersion, type LiveDocument, type LiveSession } from 'canvas4agents/agent';
import { DesignCheck } from '../../src/design/check.js';
import { activityOf, draftsOf, findingsOf, type Runtime } from '../../src/studio.js';
import { addTools } from '../../src/tools.js';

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
const state: Runtime = { workspace: new Workspace({ folder: 'designs' }), inbox: [], design };
const project = state.workspace.open(root);
/** Another folder whose canvas also has a file "Main". */
const other = state.workspace.open(path.join(root, 'other'));
const tools = new Map<string, Info>();
const opened: { artboards: string[]; sessionID: string | undefined }[] = [];
let remembered = 0;
const mainFolder = path.join(root, 'designs', 'files', 'main');

/** Registers the tools as OpenCode's editor would. */
function register(options: { proposals: 1 | 2 } = { proposals: 2 }) {
  const added = new Map<string, Info>();
  addTools(
    {
      add: (tool: Info) => added.set(tool.name, tool),
      list: () => [],
      get: () => undefined,
      namespace: () => {},
      update: () => {},
      remove: () => {}
    } as never,
    {
      state,
      project,
      options,
      open: async (file, artboards, sessionID) => {
        opened.push({ artboards: artboards.map((artboard) => `${file.slug}:${artboard.id}`), sessionID });
      },
      remember: async () => {
        remembered++;
      }
    }
  );
  return added;
}

// biome-ignore lint/suspicious/noExplicitAny: tool results are checked as they come.
async function run(name: string, input: unknown = {}, context: unknown = {}): Promise<any> {
  const tool = tools.get(name);
  assert.ok(tool, `no tool ${name}`);
  const result = await tool.execute(input as never, context as never);
  if (typeof result.content !== 'string') return result;
  try {
    return JSON.parse(result.content);
  } catch {
    return result.content;
  }
}

before(async () => {
  state.hub = await startLiveHub({ port: 0 });
  for (const [name, tool] of register()) tools.set(name, tool);
});
after(async () => {
  await state.hub?.close();
  await rm(root, { recursive: true, force: true });
});

describe('registration with OpenCode', () => {
  it('adds the canvas_* tools with the core descriptions and the Studio notes', () => {
    assert.deepEqual([...tools.keys()].sort(), [
      'canvas_apply',
      'canvas_arrange',
      'canvas_capture',
      'canvas_comments',
      'canvas_components',
      'canvas_create',
      'canvas_describe',
      'canvas_design_context',
      'canvas_export',
      'canvas_list',
      'canvas_read',
      'canvas_reply_comment'
    ]);
    const create = tools.get('canvas_create');
    // Its input streams as JSON only outside Code Mode.
    assert.deepEqual(create?.options, { codemode: false });
    assert.equal(tools.get('canvas_list')?.options, undefined);
    assert.match(create?.description ?? '', /"Proposal A" and "Proposal B"/);
    assert.match(create?.description ?? '', /the Studio panel/);
    assert.match(create?.description ?? '', /craft-setup/);
    assert.match(create?.description ?? '', /design-check findings/);
    assert.match(tools.get('canvas_apply')?.description ?? '', /design-check findings/);
    assert.match(
      tools.get('canvas_export')?.description ?? '',
      /need the Studio panel open[^.]*; HTML does not/
    );
    assert.match(tools.get('canvas_arrange')?.description ?? '', /drag an artboard by its name/);
    assert.doesNotMatch(register({ proposals: 1 }).get('canvas_create')?.description ?? '', /Proposal A/);
  });
});

describe('canvas tools without the studio', () => {
  it('create artboards, remember the folder, and open the studio for the calling session', async () => {
    const text = await run(
      'canvas_create',
      {
        group: 'Hero',
        artboards: [
          { name: 'Calm', html: '<h1 id="t">Calm</h1>' },
          { name: 'Loud', html: '<h1 id="t">LOUD</h1>', width: 480 }
        ]
      },
      { id: 'call_1', sessionID: 'ses_a' }
    );
    assert.match(text, /main:hero-calm: Hero · Calm/);
    // The Studio is OpenCode's panel, not an address the user opens.
    assert.doesNotMatch(text, /link/);
    assert.deepEqual(opened.at(-1), { artboards: ['main:hero-calm', 'main:hero-loud'], sessionID: 'ses_a' });
    assert.equal(remembered, 1);
    assert.equal((await run('canvas_list')).editor, 'closed');
  });

  it('arrange artboards in rows at the layout version the list gives', async () => {
    const main = (await run('canvas_list')).files.find((file: { file: string }) => file.file === 'main');
    const text = await run('canvas_arrange', {
      baseVersion: main.layoutVersion,
      moves: [{ op: 'move', artboards: ['hero-loud'], below: 'hero-calm' }]
    });
    assert.match(text, /^Arranged\./);
    assert.match(text, /row 2 [^\n]*\n {2}column 1: main:hero-loud/);
    const stale = await run('canvas_arrange', {
      baseVersion: main.layoutVersion,
      moves: [{ op: 'move', artboards: ['hero-calm'], below: 'hero-loud' }]
    });
    // A layout the agent saw before the move: nothing moves.
    assert.match(stale, /^conflict: /);
    assert.match(stale, /row 1 [^\n]*\n {2}column 1: main:hero-calm/);
  });

  it('publish the calls on the project, busy for their session, and end drafts', async () => {
    const drafts = draftsOf(state);
    const sent: { call: string; state: string; ids?: readonly string[]; reason?: string; file?: string }[] =
      [];
    const events: { action: string; phase: string; project: string }[] = [];
    const off = activityOf(state).subscribe(project.key, (message) => {
      if (message.type === 'draft') sent.push(message.draft);
      if (message.type === 'agent') events.push(message.event);
    });
    const owner = Symbol();
    drafts.start(owner, { call: 'call_ok', project: project.key, session: 's' });
    await run(
      'canvas_create',
      { artboards: [{ name: 'Draft page', html: '<p>x</p>' }] },
      { id: 'call_ok', sessionID: 's' }
    );
    drafts.start(owner, { call: 'call_bad', project: project.key, session: 's' });
    await assert.rejects(run('canvas_create', { artboards: [] }, { id: 'call_bad', sessionID: 's' }));
    off();
    const created = sent.find((draft) => draft.call === 'call_ok' && draft.state === 'created');
    assert.deepEqual(created?.ids, ['draft-page']);
    assert.equal(created?.file, 'main');
    assert.equal(
      sent.find((draft) => draft.call === 'call_bad' && draft.state === 'failed')?.reason,
      'failed'
    );
    assert.deepEqual(
      events.filter((event) => event.action === 'create').map((event) => [event.phase, event.project]),
      [
        ['start', project.key],
        ['end', project.key]
      ]
    );
    // The calling session is the project's: a turn it runs keeps the Studio's glow on.
    activityOf(state).execution('s', true);
    assert.equal(activityOf(state).status(project.key).busy, true);
    activityOf(state).execution('s', false);
  });

  it('list design-check findings after create and apply, kept for the Studio', async () => {
    const text = await run('canvas_create', {
      file: 'Checks',
      artboards: [{ name: 'Tiny', html: '<p style="font-size:9px">tiny</p>' }]
    });
    assert.match(
      text,
      /Design check: 1 finding\..*\n- warning small-text: Small text: 9px "tiny" \(element [\d.]+\)/
    );
    assert.match(
      text,
      /no DESIGN\.md at its root: do not invent a style\. Suggest setting one up first \(the craft-setup skill/
    );
    const kept = findingsOf(state).of(project.key, 'checks').tiny;
    assert.equal(kept?.length, 1);
    assert.ok(kept?.[0]?.nodeId, 'the core places the line on an element');
    const document = await project.file('checks')?.read('tiny');
    const applied = await run('canvas_apply', {
      id: 'checks:tiny',
      baseVersion: document?.version,
      operations: [{ op: 'append', selector: 'p', content: '<small>tiny</small>' }]
    });
    assert.equal(applied.status, 'ok');
    assert.match(applied.designCheck.join('\n'), /Small text/);
  });

  it("add the core's own rules to the detector's, and run neither when the check is off", async () => {
    const input = { file: 'Checks', artboards: [{ name: 'Emoji', html: '<button>🚀 tiny</button>' }] };
    const text = await run('canvas_create', input);
    assert.match(text, /emoji-icon/);
    assert.match(text, /small-text/);
    design.configure('off');
    try {
      assert.doesNotMatch(await run('canvas_create', input), /Design check/);
      assert.equal((await run('canvas_design_context')).designCheck, 'off');
    } finally {
      design.configure('/fake/detect');
    }
  });

  it('keep the versions of a screen together and say which are behind', async () => {
    await run('canvas_create', {
      file: 'Phone',
      screen: 'Home',
      artboards: [
        { name: 'Home iOS', platform: 'ios', width: 393, html: '<h1>Home</h1>' },
        { name: 'Home Android', platform: 'android', width: 412, html: '<h1>Home</h1>' }
      ]
    });
    const change = async (id: string, extra: object = {}) =>
      run('canvas_apply', {
        id: `phone:${id}`,
        baseVersion: (await project.file('phone')?.read(id))?.version,
        operations: [{ op: 'setHtml', selector: 'h1', content: 'Today' }],
        ...extra
      });
    assert.match((await change('home-ios')).screen, /Still behind.*Android \(phone:home-android\)/);
    assert.equal((await change('home-android', { synced: true })).screen, undefined);
    const listed = (await run('canvas_list', { file: 'Phone' })).files[0].artboards;
    assert.deepEqual(
      listed.map((artboard: { screenState?: string }) => artboard.screenState),
      ['up to date', 'up to date']
    );
  });

  it('return the brief with the design skills found and the state of the check', async () => {
    const none = await run('canvas_design_context');
    assert.equal(none.design, null);
    assert.equal(none.designCheck, 'on (built-in rules and /fake/detect)');
    assert.deepEqual(Object.keys(none.skills).sort(), ['craft', 'impeccable']);
    await writeFile(path.join(root, 'DESIGN.md'), '# DESIGN.md\n\n## Colors\nTeal.\n');
    const brief = await run('canvas_design_context');
    assert.equal(brief.design.path, path.join(root, 'DESIGN.md'));
    assert.match(brief.guidance, /Follow the project's design brief/);
  });
});

describe('canvas_export', () => {
  it("writes HTML into the project's export folder without the studio, and says PNG needs it", async () => {
    const text = await run('canvas_export', { format: 'html', id: 'main:hero-calm' });
    assert.match(text, /\.canvas4agents\/exports\/hero-calm\.html/);
    assert.equal(
      await readFile(path.join(root, '.canvas4agents', 'exports', 'hero-calm.html'), 'utf8'),
      '<h1 id="t">Calm</h1>'
    );
    await assert.rejects(run('canvas_export', { format: 'png', id: 'main:hero-calm' }), /Studio panel/);
  });

  it('writes where the user asked, as an absolute path, never over a file', async () => {
    const elsewhere = await mkdtemp(path.join(tmpdir(), 'c4a export to-'));
    try {
      const first = await run('canvas_export', { format: 'html', id: 'main:hero-calm', path: elsewhere });
      assert.match(first, /hero-calm\.html/);
      await run('canvas_export', { format: 'html', id: 'main:hero-calm', path: elsewhere });
      assert.deepEqual((await readdir(elsewhere)).sort(), ['hero-calm-2.html', 'hero-calm.html']);
    } finally {
      await rm(elsewhere, { recursive: true, force: true });
    }
  });
});

describe('canvas tools with the studio open', () => {
  let session: LiveSession;
  /** The project the Studio shows: another folder's, with a file "Main" too, first. */
  let shown = other.key;
  const documents = new Map<string, LiveDocument>();
  const set = (id: string, html: string) =>
    documents.set(id, {
      id,
      collection: 'main',
      name: id,
      html,
      version: contentVersion(html),
      editedBy: 'human'
    });

  before(async () => {
    // The Studio has an unsaved hand edit of hero-loud: the editor, not the file, is the truth.
    set('hero-calm', '<h1 id="t">Calm</h1>');
    set('hero-loud', '<h1 id="t">LOUD!!</h1>');
    session = connectLiveSession({
      url: `ws://127.0.0.1:${state.hub?.port}`,
      source: {
        documents: () => [...documents.values()].map((document) => ({ ...document, project: shown })),
        shown: () => 'main',
        project: () => shown,
        write: async (id, html, baseVersion) => {
          const current = documents.get(id);
          if (!current) return { ok: false };
          if (current.version !== baseVersion) return { ok: false, current };
          set(id, html);
          return { ok: true, version: contentVersion(html) };
        },
        capture: async () => ({ data: 'aGk=', mimeType: 'image/png', width: 2, height: 1 }),
        comments: () => [
          {
            id: 'c1',
            documentId: 'hero-calm',
            collection: 'main',
            project: shown,
            nodeId: '0',
            target: { tag: 'h1', text: 'Calm' },
            body: 'Bigger',
            authorName: null,
            createdAt: '2026-12-19',
            resolved: false,
            replies: []
          }
        ],
        replyComment: async (commentId) => commentId === 'c1'
      }
    });
    while (!(await state.hub?.list())?.length) await new Promise((resolve) => setTimeout(resolve, 20));
  });
  after(() => session.close());

  it("ignore the Studio while it shows another project's file of the same name", async () => {
    assert.equal((await run('canvas_list')).editor, 'open on another project');
    assert.equal((await run('canvas_read', { id: 'main:hero-loud' })).html, '<h1 id="t">LOUD</h1>');
  });

  it('read and write through the studio when it shows this project, and save the file', async () => {
    shown = project.key;
    session.publish();
    while (!state.hub?.forProject(project.key).shown) await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal((await run('canvas_list')).editor, 'open on the file "Main"');
    const read = await run('canvas_read', { id: 'main:hero-loud' });
    assert.equal(read.html, '<h1 id="t">LOUD!!</h1>');
    const result = await run('canvas_apply', {
      id: 'main:hero-loud',
      baseVersion: read.version,
      operations: [{ op: 'setAttributes', selector: '#t', attributes: { class: 'big' } }]
    });
    assert.equal(result.status, 'ok');
    const html = '<h1 id="t" class="big">LOUD!!</h1>';
    assert.equal(documents.get('hero-loud')?.html, html);
    assert.equal(await readFile(path.join(mainFolder, 'hero-loud.html'), 'utf8'), html);
  });

  it('capture an image as a data URL file and reply to comments', async () => {
    const result = await run('canvas_capture', { id: 'main:hero-calm' });
    assert.deepEqual(result.content[0], {
      type: 'file',
      uri: 'data:image/png;base64,aGk=',
      mime: 'image/png',
      name: 'main-hero-calm.png'
    });
    assert.equal(await run('canvas_reply_comment', { commentId: 'c1', body: 'Done' }), 'Replied.');
    await assert.rejects(run('canvas_reply_comment', { commentId: 'nope', body: 'x' }), /No comment/);
  });
});
