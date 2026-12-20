// What lives once per process: the Studio's HTTP server (routes from @canvas4agents/studio, plus
// the plugin's own), the live hub (@canvas4agents/mcp), the projects (@canvas4agents/workspace),
// the agent's activity and drafts (canvas4agents/agent), the window's message queue and the design
// check.
import { appendFile, mkdir, open, realpath, rm } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { type LiveHub, SKILL_DIR, startLiveHub } from '@canvas4agents/mcp';
import { createStudioHandler } from '@canvas4agents/studio/server';
import { type Project, slug, Workspace } from '@canvas4agents/workspace';
import { ActivityHub, DesignFindings, DraftTracker } from 'canvas4agents/agent';
import { DEFAULT_EXPORT_FOLDER } from 'canvas4agents/export';
import { DesignCheck } from './design/check.js';

/** The built Studio page; dist/studio.js and src/studio.ts both sit one level below the package root. */
export const STUDIO_ROOT = fileURLToPath(new URL('../studio/dist/', import.meta.url));

/** The design skill, shipped by `@canvas4agents/mcp` (`skills/canvas4agents-design`). */
export const SKILL_FILE = path.join(SKILL_DIR, 'SKILL.md');

/** Studio messages kept for the window before the oldest are dropped. */
export const INBOX_LIMIT = 50;

/** Largest exported file the Studio may save (`POST /api/exports/<project key>`), in bytes. */
export const EXPORT_LIMIT = 50 * 1024 * 1024;

/** What the Studio's Export menu makes: PNG, SVG, PDF, HTML, and a ZIP of several. */
export const EXPORT_EXTENSIONS = ['png', 'svg', 'pdf', 'html', 'zip'] as const;

/** Largest debug body the page may post, in bytes. */
const DEBUG_LIMIT = 256 * 1024;

/**
 * What lives once per process. Every Location loads the server part, and a reload loads its code
 * again, so this sits on `globalThis` and each load swaps in its own request handler.
 */
export interface Runtime {
  http?: Server;
  url?: string;
  hub?: LiveHub;
  hubError?: string;
  /** The projects (folders) with a canvas, one per folder. */
  workspace: Workspace;
  /** Messages from the Studio, as JSON, waiting for the window's `take`. */
  inbox: string[];
  /** What the agent does on each project, streamed to the Studio. */
  activity?: ActivityHub;
  /** Artboards the agent is still writing, streamed with the activity. */
  drafts?: DraftTracker;
  /** The design check (`design/check.ts`). */
  design?: DesignCheck;
  /** The latest design-check findings per artboard, which the Studio shows. */
  findings?: DesignFindings;
  starting?: Promise<void>;
}

const KEY = Symbol.for('opencode-canvas4agents');

/** DEBUG (temporary): where the Studio's `?debug=1` mode logs the input events it sees. */
export const DEBUG_LOG = path.join(tmpdir(), 'opencode', 'c4a-debug.log');

/** The process-wide runtime, created on first use with `designs` as the designs folder. */
export function runtime(designs: string): Runtime {
  const scope = globalThis as { [KEY]?: Runtime };
  scope[KEY] ??= { workspace: new Workspace({ folder: designs }), inbox: [] };
  const state = scope[KEY];
  // A plugin reload keeps this object but may load new classes: objects made by the previous code
  // are not instances of them, so rebuild them. The server, the hub and the inbox carry over.
  if (!(state.workspace instanceof Workspace)) {
    state.workspace = new Workspace({ folder: designs });
    delete state.activity;
    delete state.drafts;
    delete state.design;
    delete state.findings;
  }
  if (state.activity && !(state.activity instanceof ActivityHub)) delete state.activity;
  if (state.drafts && !(state.drafts instanceof DraftTracker)) delete state.drafts;
  if (state.design && !(state.design instanceof DesignCheck)) delete state.design;
  if (state.findings && !(state.findings instanceof DesignFindings)) delete state.findings;
  return state;
}

/** The runtime's design check, created on first use (`auto` until the plugin configures it). */
export function designOf(state: Runtime): DesignCheck {
  state.design ??= new DesignCheck();
  return state.design;
}

/** The runtime's design-check findings, created on first use. */
export function findingsOf(state: Runtime): DesignFindings {
  state.findings ??= new DesignFindings();
  return state.findings;
}

/** The runtime's agent activity, created on first use. */
export function activityOf(state: Runtime): ActivityHub {
  state.activity ??= new ActivityHub();
  return state.activity;
}

/** The runtime's drafts, created on first use; they go out on the activity stream. */
export function draftsOf(state: Runtime): DraftTracker {
  if (!state.drafts) {
    const activity = activityOf(state);
    state.drafts = new DraftTracker(
      (draft) => activity.draft(draft),
      Date.now,
      (key, file) => {
        const project = state.workspace.byKey(key);
        if (!project) return undefined;
        return file ? (project.file(file)?.slug ?? slug(file, 'file')) : project.defaultSlug();
      }
    );
  }
  return state.drafts;
}

/** Starts the Studio and the live hub once, or swaps the running Studio over to this code. */
export async function startStudio(state: Runtime, log: (message: string) => void): Promise<void> {
  const handle = handler(state);
  const listener = (req: IncomingMessage, res: ServerResponse) => void handle(req, res);
  if (state.http) {
    state.http.removeAllListeners('request');
    state.http.on('request', listener);
    return;
  }
  state.starting ??= (async () => {
    const http = createServer(listener);
    await new Promise<void>((resolve, reject) => {
      http.once('error', reject);
      http.listen(0, '127.0.0.1', () => resolve());
    });
    state.http = http;
    state.url = `http://127.0.0.1:${(http.address() as AddressInfo).port}/`;
    log(`studio at ${state.url}`);
    try {
      state.hub = await startLiveHub({ port: 0, log, activity: activityOf(state) });
    } catch (error) {
      state.hubError = String(error);
      log(`live hub failed: ${state.hubError}`);
    }
  })();
  await state.starting;
}

/** The request listener: the Studio's routes, with the plugin's own tried first (`routes`). */
function handler(state: Runtime) {
  return createStudioHandler({
    workspace: state.workspace,
    hubPort: () => state.hub?.port,
    hubError: () => state.hubError,
    activity: activityOf(state),
    drafts: draftsOf(state),
    designFindings: findingsOf(state),
    onMessage: (message) => enqueue(state, JSON.stringify(message)),
    routes: (req, res, url) => routes(state, req, res, url),
    appRoot: STUDIO_ROOT,
    origin: () => state.url
  });
}

/**
 * The plugin's routes: `GET /api/skills/<project key>` (the design skills installed for the
 * project, which the host adapter adds to the Design menu's messages), `POST /api/exports/<project
 * key>?name=<file name>` (a file of the Export menu, saved in the project's export folder: the
 * panel's web view cannot download) and `POST /api/debug` (temporary). The core's handler has
 * already refused other host names, and other origins for `POST`.
 */
async function routes(state: Runtime, req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> {
  const skills = /^\/api\/skills\/([0-9a-f]{12})$/.exec(url.pathname);
  if (skills && req.method === 'GET') {
    const project = state.workspace.byKey(skills[1] ?? '');
    if (project) json(res, 200, designOf(state).tools(project.directory));
    else json(res, 404, { error: 'project' });
    return true;
  }
  const exported = /^\/api\/exports\/([0-9a-f]{12})$/.exec(url.pathname);
  if (exported && req.method === 'POST') {
    await saveExport(state, req, res, exported[1] ?? '', url.searchParams.get('name'));
    return true;
  }
  // DEBUG (temporary, remove with studio/src/debug.ts): what input reaches the page in the host.
  if (url.pathname === '/api/debug' && req.method === 'POST') {
    const body = await readBody(req, DEBUG_LIMIT);
    let entries: unknown[] = [body];
    try {
      const parsed: unknown = JSON.parse(body);
      if (Array.isArray(parsed)) entries = parsed;
    } catch {}
    const at = new Date().toISOString();
    const lines = entries.map(
      (entry) => `${at} ${typeof entry === 'string' ? entry : JSON.stringify(entry)}`
    );
    await mkdir(path.dirname(DEBUG_LOG), { recursive: true });
    await appendFile(DEBUG_LOG, `${lines.map((line) => line.replace(/\n/g, ' ')).join('\n')}\n`);
    res.writeHead(204).end();
    return true;
  }
  return false;
}

/**
 * A file name the Studio may save: a base name of letters, digits, spaces, `.`, `_`, `-` and `@`
 * (`home@2x.png`; no path, not hidden), at most 120 characters, ending in an export's extension. Undefined otherwise.
 */
export function exportFileName(name: unknown): string | undefined {
  if (typeof name !== 'string' || name.length > 120) return undefined;
  const match = /^[A-Za-z0-9][A-Za-z0-9 ._@-]*\.([A-Za-z0-9]+)$/.exec(name);
  const extension = match?.[1]?.toLowerCase();
  if (!extension || !(EXPORT_EXTENSIONS as readonly string[]).includes(extension)) return undefined;
  if (name.includes('..') || name.trim() !== name) return undefined;
  return name;
}

/**
 * Saves the request's body as `name` in the export folder of the project `key`
 * (`.canvas4agents/exports/`, where canvas_export writes), never over a file: a repeat gets `-2`,
 * `-3`... Answers `201 { path }` (relative to the project folder), 400 for a bad name, 404 for an
 * unknown project and 413 past {@link EXPORT_LIMIT}.
 */
async function saveExport(
  state: Runtime,
  req: IncomingMessage,
  res: ServerResponse,
  key: string,
  raw: string | null
): Promise<void> {
  const project = state.workspace.byKey(key);
  if (!project) return drained(req, res, 404, { error: 'unknown project' });
  const name = exportFileName(raw);
  if (!name) return drained(req, res, 400, { error: 'bad file name' });
  const tooLarge = { error: `larger than ${EXPORT_LIMIT / 1024 / 1024} MB` };
  if (Number(req.headers['content-length'] ?? 0) > EXPORT_LIMIT) return drained(req, res, 413, tooLarge);
  const data = await readBytes(req, EXPORT_LIMIT);
  if (!data) return json(res, 413, tooLarge);
  const root = await realpath(project.directory);
  const folder = path.join(root, ...DEFAULT_EXPORT_FOLDER.split('/'));
  await mkdir(folder, { recursive: true });
  // A folder on the way may be a link to elsewhere: the file must land inside the project.
  if (!(await realpath(folder)).startsWith(root + path.sep)) {
    return json(res, 403, { error: 'the export folder leads out of the project' });
  }
  const dot = name.lastIndexOf('.');
  for (let count = 1; count < 1000; count++) {
    const candidate = count === 1 ? name : `${name.slice(0, dot)}-${count}${name.slice(dot)}`;
    let handle: Awaited<ReturnType<typeof open>> | undefined;
    try {
      handle = await open(path.join(folder, candidate), 'wx');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') continue;
      throw error;
    }
    const file = path.join(folder, candidate);
    try {
      await handle.writeFile(data);
    } catch (error) {
      await handle.close();
      await rm(file, { force: true });
      throw error;
    }
    await handle.close();
    return json(res, 201, { path: `${DEFAULT_EXPORT_FOLDER}/${candidate}` });
  }
  json(res, 409, { error: 'too many files of that name' });
}

/** Answers once the body is read and dropped, so the client is done sending and reads the answer. */
async function drained(
  req: IncomingMessage,
  res: ServerResponse,
  status: number,
  body: unknown
): Promise<void> {
  await readBytes(req, 0);
  json(res, status, body);
}

/** The body, or undefined past `limit` bytes (the rest is read and dropped, so the client gets the answer). */
function readBytes(req: IncomingMessage, limit: number): Promise<Buffer | undefined> {
  return new Promise((resolve, reject) => {
    let size = 0;
    let chunks: Buffer[] | undefined = [];
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) chunks = undefined;
      else chunks?.push(chunk);
    });
    req.on('end', () => resolve(chunks && Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

/**
 * The project the Studio shows for a window: the one of `directory` (made on first use), else the
 * project with artboards that changed last, else `fallback`.
 */
export async function canvasFor(
  state: Runtime,
  directory: string | undefined,
  fallback: Project
): Promise<Project> {
  if (directory && path.isAbsolute(directory)) {
    const project = state.workspace.open(directory);
    await project.sync(0);
    return project;
  }
  let best: { project: Project; at: number } | undefined;
  for (const project of state.workspace.list()) {
    if (!(await project.exists())) continue;
    const at = await project.lastChange();
    if (!best || at > best.at) best = { project, at };
  }
  return best?.project ?? fallback;
}

/** The Studio's address, on one project (and one of its files) when given. */
export function studioUrl(state: Runtime, project?: string, file?: string): string {
  if (!state.url) return '';
  if (!project) return state.url;
  const query = new URLSearchParams({ canvas: project, ...(file ? { file } : {}) });
  return `${state.url}?${query}`;
}

/**
 * Queues a message for the window, dropping the oldest past {@link INBOX_LIMIT}. Activity
 * messages only say "the user is interacting": one waiting is enough.
 */
export function enqueue(state: Runtime, json: string): void {
  if (json === ACTIVITY && state.inbox.at(-1) === ACTIVITY) return;
  state.inbox.push(json);
  if (state.inbox.length > INBOX_LIMIT) state.inbox.splice(0, state.inbox.length - INBOX_LIMIT);
}

const ACTIVITY = '{"type":"activity"}';

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage, limit: number): Promise<string> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > limit) throw new Error('body too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}
