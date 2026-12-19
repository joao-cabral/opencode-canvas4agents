// What lives once per process: the Studio's HTTP server (routes from @canvas4agents/studio, plus
// the plugin's own), the live hub (@canvas4agents/mcp), the projects (@canvas4agents/workspace),
// the agent's activity and drafts (canvas4agents/agent), the window's message queue and the design
// check.
import { appendFile, mkdir } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { type LiveHub, startLiveHub } from '@canvas4agents/mcp';
import { createStudioHandler } from '@canvas4agents/studio/server';
import { type Project, slug, Workspace } from '@canvas4agents/workspace';
import { ActivityHub, DraftTracker } from 'canvas4agents/agent';
import { DesignCheck } from './design/check.js';

/** The built Studio page; dist/studio.js and src/studio.ts both sit one level below the package root. */
export const STUDIO_ROOT = fileURLToPath(new URL('../studio/dist/', import.meta.url));

/** The skill this package ships (`skills/`), next to `studio/` at the package root. */
export const SKILL_FILE = fileURLToPath(new URL('../skills/canvas4agents-design/SKILL.md', import.meta.url));

/** Studio messages kept for the window before the oldest are dropped. */
export const INBOX_LIMIT = 50;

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
  /** The design check and its latest findings per artboard (`design/check.ts`). */
  design?: DesignCheck;
  /**
   * The project the Studio asked for last (`/api/state?canvas=`): the one its live session shows.
   * The Studio names its live collections by file slug only, so this tells the projects apart.
   */
  shown?: string;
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
  }
  if (state.activity && !(state.activity instanceof ActivityHub)) delete state.activity;
  if (state.drafts && !(state.drafts instanceof DraftTracker)) delete state.drafts;
  if (state.design && !(state.design instanceof DesignCheck)) delete state.design;
  return state;
}

/** The runtime's design check, created on first use (`auto` until the plugin configures it). */
export function designOf(state: Runtime): DesignCheck {
  state.design ??= new DesignCheck();
  return state.design;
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
    onMessage: (message) => enqueue(state, JSON.stringify(message)),
    routes: (req, res, url) => routes(state, req, res, url),
    appRoot: STUDIO_ROOT,
    origin: () => state.url
  });
}

/**
 * The plugin's routes: `GET /api/design/<file key>` (the Design menu's state), `POST /api/debug`
 * (temporary), and noting which project the Studio shows from its `/api/state` polls.
 */
async function routes(state: Runtime, req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> {
  if (url.pathname === '/api/state' && req.method === 'GET') {
    const shown = url.searchParams.get('canvas');
    if (shown) state.shown = shown;
    return false;
  }
  const design = /^\/api\/design\/([0-9a-f]{12})$/.exec(url.pathname);
  if (design && req.method === 'GET') {
    const found = await state.workspace.fileByKey(design[1] ?? '');
    if (!found) {
      json(res, 404, { error: 'canvas' });
      return true;
    }
    await found.file.sync();
    const check = designOf(state);
    const names: Record<string, string> = {};
    const checks: Record<string, { count: number; lines: readonly string[] }> = {};
    for (const artboard of found.file.list()) {
      names[artboard.id] = artboard.name;
      const result = check.result(designKey(found.file, artboard.id));
      if (result?.count) checks[artboard.id] = { count: result.count, lines: result.lines };
    }
    json(res, 200, { project: found.project.name, ...check.tools(found.project.directory), names, checks });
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

/** The key of an artboard's design check results. */
export const designKey = (file: { key: string }, id: string) => `${file.key}:${id}`;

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

/** Whether the Studio's live session shows `project` (see {@link Runtime.shown}). */
export function isShown(state: Runtime, project: Pick<Project, 'key'>): boolean {
  return Boolean(state.hub?.connected) && state.shown === project.key;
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
