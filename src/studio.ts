import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { type LiveHub, startLiveHub } from '@canvas4agents/mcp';
import { Activity, sse } from './activity.js';
import { type Artboard, type Canvas, isArtboardId, slug } from './canvas.js';
import { MAX_INSERT_HTML, readComponents } from './components.js';
import { DesignCheck } from './design/check.js';
import { Drafts } from './drafts.js';
import { Canvases, COMPONENTS_FILE, isFileSlug, type Project } from './project.js';

/** The built studio app; dist/studio.js and src/studio.ts both sit one level below the package root. */
export const STUDIO_ROOT = fileURLToPath(new URL('../studio/dist/', import.meta.url));

/** The skill this package ships (`skills/`), next to `studio/` at the package root. */
export const SKILL_FILE = fileURLToPath(new URL('../skills/canvas4agents-design/SKILL.md', import.meta.url));

/** Studio messages kept for the window before the oldest are dropped. */
export const INBOX_LIMIT = 50;

/** Largest message body the studio may post, in bytes. */
const MESSAGE_LIMIT = 256 * 1024;

/** Largest artboard or comments body the studio may save, in bytes. */
const DOCUMENT_LIMIT = 4 * 1024 * 1024;

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.json': 'application/json'
};

/**
 * What lives once per process. Every Location loads the server part, and a reload loads its code
 * again, so this sits on `globalThis` and each load swaps in its own request handler.
 */
export interface Runtime {
  http?: Server;
  url?: string;
  hub?: LiveHub;
  hubError?: string;
  canvases: Canvases;
  /** Messages from the studio, as JSON, waiting for the window's `take`. */
  inbox: string[];
  /** What the agent does on each canvas, streamed to the Studio (`activity.ts`). */
  activity?: Activity;
  /** Artboards the agent is still writing, streamed with the activity (`drafts.ts`). */
  drafts?: Drafts;
  /** Proposals deleted by "Keep this", kept in memory for Undo until the process ends. */
  trash?: Map<string, TrashEntry>;
  /** The design check and its latest findings per artboard (`design/check.ts`). */
  design?: DesignCheck;
  starting?: Promise<void>;
}

/** What one "Keep this" deleted, to put back on Undo. */
export interface TrashEntry {
  readonly file: string;
  readonly items: readonly { artboard: Artboard; html: string; index: number }[];
}

/** "Keep this" choices kept for Undo; the oldest go first. */
export const TRASH_LIMIT = 20;

const KEY = Symbol.for('opencode-canvas4agents');

/** DEBUG (temporary): where the Studio's `?debug=1` mode logs the input events it sees. */
export const DEBUG_LOG = path.join(tmpdir(), 'opencode', 'c4a-debug.log');

/** The process-wide runtime, created on first use with `designs` as the designs folder. */
export function runtime(designs: string): Runtime {
  const scope = globalThis as { [KEY]?: Runtime };
  scope[KEY] ??= { canvases: new Canvases(designs), inbox: [] };
  const state = scope[KEY];
  // A plugin reload keeps this object but loads new classes: objects made by the previous code
  // lack its methods, so rebuild them. The server, the hub and the inbox carry over.
  if (!(state.canvases instanceof Canvases)) {
    state.canvases = new Canvases(designs);
    delete state.activity;
    delete state.drafts;
    delete state.trash;
    delete state.design;
  }
  if (state.activity && !(state.activity instanceof Activity)) delete state.activity;
  if (state.drafts && !(state.drafts instanceof Drafts)) delete state.drafts;
  if (state.design && !(state.design instanceof DesignCheck)) delete state.design;
  return state;
}

/** The runtime's design check, created on first use (`auto` until the plugin configures it). */
export function designOf(state: Runtime): DesignCheck {
  state.design ??= new DesignCheck();
  return state.design;
}

/** The runtime's agent activity, created on first use. */
export function activityOf(state: Runtime): Activity {
  state.activity ??= new Activity();
  return state.activity;
}

/** The runtime's drafts, created on first use; they go out on the activity stream. */
export function draftsOf(state: Runtime): Drafts {
  if (!state.drafts) {
    const activity = activityOf(state);
    state.drafts = new Drafts(
      (draft) => activity.draft(draft),
      Date.now,
      (key, file) => {
        const project = state.canvases.byKey(key);
        if (!project) return undefined;
        return file ? (project.file(file)?.slug ?? slug(file, 'file')) : project.defaultSlug();
      }
    );
  }
  return state.drafts;
}

/** Keep-alive comments on the activity stream at most this far apart. */
const PING_MS = 15_000;

/** Starts the studio and the live hub once, or swaps the running studio over to this code. */
export async function startStudio(state: Runtime, log: (message: string) => void): Promise<void> {
  const handler = (req: IncomingMessage, res: ServerResponse) => void handle(state, req, res);
  if (state.http) {
    state.http.removeAllListeners('request');
    state.http.on('request', handler);
    return;
  }
  state.starting ??= (async () => {
    const http = createServer(handler);
    await new Promise<void>((resolve, reject) => {
      http.once('error', reject);
      http.listen(0, '127.0.0.1', () => resolve());
    });
    state.http = http;
    state.url = `http://127.0.0.1:${(http.address() as AddressInfo).port}/`;
    log(`studio at ${state.url}`);
    try {
      state.hub = await startLiveHub({ port: 0, log });
    } catch (error) {
      state.hubError = String(error);
      log(`live hub failed: ${state.hubError}`);
    }
  })();
  await state.starting;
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
    const project = state.canvases.open(directory);
    await project.sync(0);
    return project;
  }
  let best: { project: Project; at: number } | undefined;
  for (const project of state.canvases.list()) {
    if (!(await project.exists())) continue;
    const at = await project.lastChange();
    if (!best || at > best.at) best = { project, at };
  }
  return best?.project ?? fallback;
}

/** The studio's address, on one project (and one of its files) when given. */
export function studioUrl(state: Runtime, canvas?: string, file?: string): string {
  if (!state.url) return '';
  if (!canvas) return state.url;
  const query = `?canvas=${encodeURIComponent(canvas)}`;
  return `${state.url}${query}${file ? `&file=${encodeURIComponent(file)}` : ''}`;
}

/** The file the Studio shows for a project: `requested` when it exists, else the default. */
function shownFile(project: Project, requested: string | null): Canvas {
  return (
    (requested ? project.file(requested) : undefined) ??
    project.file(project.defaultSlug()) ??
    (project.files()[0] as Canvas)
  );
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

async function handle(state: Runtime, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  try {
    if (!ownHost(state, req)) {
      json(res, 421, { error: 'host' });
      return;
    }
    if (req.method !== 'GET' && !sameOrigin(req)) {
      console.error(
        `[canvas4agents] refused a studio request from origin ${JSON.stringify(req.headers.origin)} (host ${req.headers.host})`
      );
      json(res, 403, { error: 'origin' });
      return;
    }
    if (url.pathname === '/api/state' && req.method === 'GET') {
      // The projects with artboards, and the one the page shows even while it is empty: each with
      // its files and the artboards of the file shown (`file`, else the one shown last).
      const shown = url.searchParams.get('canvas');
      const requested = url.searchParams.get('file');
      const listed = await Promise.all(
        state.canvases.list().map(async (project) => {
          await project.sync();
          const file = shownFile(project, project.key === shown ? requested : null);
          const files = await Promise.all(
            project.files().map(async (entry) => {
              await entry.sync();
              return { key: entry.key, slug: entry.slug, name: entry.fileName, count: entry.list().length };
            })
          );
          const artboards = await file.state();
          return {
            key: project.key,
            name: project.name,
            directory: project.directory,
            file: { key: file.key, slug: file.slug, name: file.fileName },
            files,
            artboards,
            design: {
              ...designOf(state).tools(project.directory),
              checks: checksOf(state, file, artboards)
            }
          };
        })
      );
      const canvases = listed.filter(
        (canvas) => canvas.files.some((file) => file.count > 0) || canvas.key === shown
      );
      json(res, 200, {
        hubPort: state.hub?.port ?? null,
        hubError: state.hubError ?? null,
        canvases
      });
      return;
    }
    if (url.pathname === '/api/message' && req.method === 'POST') {
      const message: unknown = JSON.parse(await readBody(req, MESSAGE_LIMIT));
      if (message === null || typeof message !== 'object' || Array.isArray(message)) {
        json(res, 400, { error: 'message must be an object' });
        return;
      }
      enqueue(state, JSON.stringify(message));
      res.writeHead(204).end();
      return;
    }
    // DEBUG (temporary, remove with studio/src/debug.ts): what input reaches the page in the host.
    if (url.pathname === '/api/debug' && req.method === 'POST') {
      const body = await readBody(req, MESSAGE_LIMIT);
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
      return;
    }
    const files = /^\/api\/canvases\/([0-9a-f]{12})\/(files|open|components)(?:\/([^/]+))?$/.exec(
      url.pathname
    );
    if (files) {
      const project = state.canvases.byKey(files[1] ?? '');
      if (!project) return json(res, 404, { error: 'canvas' });
      await project.sync(0);
      return filesRoute(project, files[2] ?? '', decodeURIComponent(files[3] ?? ''), req, res);
    }
    const choice = /^\/api\/canvases\/([0-9a-f]{12})\/(keep|restore)$/.exec(url.pathname);
    if (choice && req.method === 'POST') {
      const canvas = await fileFor(state, choice[1] ?? '');
      if (!canvas) return json(res, 404, { error: 'canvas' });
      return choice[2] === 'keep'
        ? keepRoute(state, canvas, req, res)
        : restoreRoute(state, canvas, req, res);
    }
    const comments = /^\/api\/canvases\/([0-9a-f]{12})\/comments$/.exec(url.pathname);
    if (comments) {
      const canvas = await fileFor(state, comments[1] ?? '');
      if (!canvas) return json(res, 404, { error: 'canvas' });
      if (req.method === 'GET') return json(res, 200, { comments: await canvas.comments() });
      if (req.method === 'PUT') {
        const body: unknown = JSON.parse(await readBody(req, DOCUMENT_LIMIT));
        const list = (body as { comments?: unknown } | null)?.comments;
        if (!Array.isArray(list)) return json(res, 400, { error: 'comments must be an array' });
        await canvas.saveComments(list);
        res.writeHead(204).end();
        return;
      }
    }
    const agent = /^\/api\/canvases\/([0-9a-f]{12})\/(activity|stop)$/.exec(url.pathname);
    if (agent) {
      const canvas = state.canvases.byKey(agent[1] ?? '');
      if (!canvas) return json(res, 404, { error: 'canvas' });
      if (agent[2] === 'activity' && req.method === 'GET') return activityRoute(state, canvas, req, res);
      if (agent[2] === 'stop' && req.method === 'POST') {
        return json(res, 200, { stopped: await activityOf(state).stop(canvas.key) });
      }
      return json(res, 405, { error: 'method' });
    }
    const artboards = /^\/api\/canvases\/([0-9a-f]{12})\/artboards$/.exec(url.pathname);
    if (artboards && req.method === 'POST') {
      const canvas = await fileFor(state, artboards[1] ?? '');
      if (!canvas) return json(res, 404, { error: 'canvas' });
      await createRoute(canvas, req, res);
      return;
    }
    const artboard = /^\/api\/canvases\/([0-9a-f]{12})\/artboards\/([^/]+)$/.exec(url.pathname);
    if (artboard) {
      const canvas = await fileFor(state, artboard[1] ?? '');
      const id = decodeURIComponent(artboard[2] ?? '');
      if (!canvas || !isArtboardId(id)) return json(res, 404, { error: 'not found' });
      await artboardRoute(canvas, id, req, res);
      return;
    }
    if (req.method === 'GET') {
      await serveStatic(url.pathname, res);
      return;
    }
    json(res, 404, { error: 'not found' });
  } catch (error) {
    if (!res.headersSent) json(res, error instanceof SyntaxError ? 400 : 500, { error: String(error) });
  }
}

/** The latest design check of each artboard listed, by artboard id (only those with findings). */
function checksOf(state: Runtime, file: Canvas, artboards: readonly { id: string }[]) {
  const checks: Record<string, { count: number; lines: readonly string[] }> = {};
  for (const { id } of artboards) {
    const check = designOf(state).result(designKey(file, id));
    if (check?.count) checks[id] = { count: check.count, lines: check.lines };
  }
  return checks;
}

/** The key of an artboard's design check results. */
export const designKey = (file: Pick<Canvas, 'key'>, id: string) => `${file.key}:${id}`;

/** The canvas file of a key: a file's own, or a project's (its default file). */
async function fileFor(state: Runtime, key: string): Promise<Canvas | undefined> {
  const found = await state.canvases.fileByKey(key);
  if (found) return found.file;
  const project = state.canvases.byKey(key);
  if (!project) return undefined;
  await project.sync();
  return project.file(project.defaultSlug());
}

/** The view of a file the Studio's file switcher needs. */
const fileView = (file: Canvas) => ({ key: file.key, slug: file.slug, name: file.fileName });

/**
 * A project's files: `POST files` makes one (`{ name, from? }`, a copy of `from`), `PATCH
 * files/<slug>` renames it, `DELETE files/<slug>` deletes it, `PUT open` remembers the one the
 * Studio shows (`{ file }`), and `GET components` lists the project's components.
 */
async function filesRoute(
  project: Project,
  route: string,
  fileSlug: string,
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  if (route === 'components' && req.method === 'GET' && !fileSlug) {
    const file = project.file(COMPONENTS_FILE.slug);
    const components = file ? await readComponents(file.store()) : [];
    return json(res, 200, {
      file: file ? fileView(file) : null,
      limit: MAX_INSERT_HTML,
      components
    });
  }
  if (route === 'open' && req.method === 'PUT' && !fileSlug) {
    const body = JSON.parse(await readBody(req, MESSAGE_LIMIT)) as { file?: unknown } | null;
    if (!isFileSlug(body?.file)) return json(res, 400, { error: 'file is required' });
    if (!(await project.setOpen(body.file))) return json(res, 404, { error: 'not found' });
    res.writeHead(204).end();
    return;
  }
  if (route !== 'files') return json(res, 404, { error: 'not found' });
  if (req.method === 'POST' && !fileSlug) {
    const body = JSON.parse(await readBody(req, MESSAGE_LIMIT)) as { name?: unknown; from?: unknown } | null;
    const from = typeof body?.from === 'string' ? body.from : undefined;
    if (from && !project.file(from)) return json(res, 404, { error: 'not found' });
    const source = from ? project.file(from) : undefined;
    const wanted = typeof body?.name === 'string' && body.name.trim() ? body.name.trim() : undefined;
    const name = wanted ?? (source ? `${source.fileName} copy` : 'Untitled');
    const taken = new Set(project.files().map((file) => file.fileName.toLowerCase()));
    let unique = name;
    for (let count = 2; !wanted && taken.has(unique.toLowerCase()); count++) unique = `${name} ${count}`;
    if (wanted && !source && taken.has(unique.toLowerCase())) return json(res, 409, { error: 'name taken' });
    const file = await project.createFile(unique, source ? { from: source.slug } : {});
    return json(res, 201, fileView(file));
  }
  if (!isFileSlug(fileSlug)) return json(res, 404, { error: 'not found' });
  if (req.method === 'PATCH') {
    const body = JSON.parse(await readBody(req, MESSAGE_LIMIT)) as { name?: unknown } | null;
    if (typeof body?.name !== 'string' || !body.name.trim())
      return json(res, 400, { error: 'name is required' });
    try {
      const renamed = await project.renameFile(fileSlug, body.name);
      return renamed ? json(res, 200, fileView(renamed)) : json(res, 404, { error: 'not found' });
    } catch (error) {
      return json(res, 409, { error: error instanceof Error ? error.message : String(error) });
    }
  }
  if (req.method === 'DELETE') {
    try {
      if (!(await project.deleteFile(fileSlug))) return json(res, 404, { error: 'not found' });
    } catch (error) {
      return json(res, 409, { error: error instanceof Error ? error.message : String(error) });
    }
    res.writeHead(204).end();
    return;
  }
  json(res, 405, { error: 'method' });
}

/**
 * "Keep this" on a proposal (`{ id }`): deletes the other artboards of its group and keeps them in
 * memory, so `restore` with the answered `trash` id puts them back.
 */
async function keepRoute(state: Runtime, canvas: Canvas, req: IncomingMessage, res: ServerResponse) {
  const body = JSON.parse(await readBody(req, MESSAGE_LIMIT)) as { id?: unknown } | null;
  await canvas.sync(0);
  const kept = isArtboardId(body?.id) ? canvas.get(body.id) : undefined;
  if (!kept?.group) return json(res, 404, { error: 'not a proposal' });
  const list = canvas.list();
  const siblings = list.filter((artboard) => artboard.group === kept.group && artboard.id !== kept.id);
  if (!siblings.length) return json(res, 409, { error: 'no other proposal' });
  const items: { artboard: Artboard; html: string; index: number }[] = [];
  for (const artboard of siblings) {
    const document = await canvas.read(artboard.id);
    if (!document) continue;
    items.push({ artboard, html: document.html, index: list.indexOf(artboard) });
    await canvas.remove(artboard.id);
  }
  state.trash ??= new Map();
  const trash = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  state.trash.set(trash, { file: canvas.key, items });
  while (state.trash.size > TRASH_LIMIT) state.trash.delete(state.trash.keys().next().value as string);
  json(res, 200, {
    kept: { id: kept.id, name: kept.name, group: kept.group },
    removed: items.map(({ artboard }) => ({ id: artboard.id, name: artboard.name })),
    trash
  });
}

/** Undo of a "Keep this": puts the deleted proposals back where they were. */
async function restoreRoute(state: Runtime, canvas: Canvas, req: IncomingMessage, res: ServerResponse) {
  const body = JSON.parse(await readBody(req, MESSAGE_LIMIT)) as { trash?: unknown } | null;
  const entry = typeof body?.trash === 'string' ? state.trash?.get(body.trash) : undefined;
  if (!entry || entry.file !== canvas.key) return json(res, 404, { error: 'nothing to restore' });
  state.trash?.delete(body?.trash as string);
  json(res, 200, { restored: await canvas.restore(entry.items) });
}

async function artboardRoute(
  canvas: Canvas,
  id: string,
  req: IncomingMessage,
  res: ServerResponse
): Promise<void> {
  await canvas.sync();
  if (req.method === 'GET') {
    const document = await canvas.read(id);
    if (!document) return json(res, 404, { error: 'not found' });
    // Plain text, so the artboard never runs as a page of the studio's origin.
    res.writeHead(200, {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'x-version': document.version
    });
    res.end(document.html);
    return;
  }
  if (req.method === 'PUT') {
    const body = JSON.parse(await readBody(req, DOCUMENT_LIMIT)) as {
      html?: unknown;
      baseVersion?: unknown;
      seen?: unknown;
    } | null;
    if (typeof body?.html !== 'string' || typeof body.baseVersion !== 'string') {
      return json(res, 400, { error: 'html and baseVersion are required' });
    }
    const seen = Array.isArray(body.seen) ? body.seen.filter((v) => typeof v === 'string').slice(-100) : [];
    const result = await canvas.write(id, body.html, {
      baseVersion: body.baseVersion,
      accept: seen,
      editedBy: 'human'
    });
    if (result.ok) return json(res, 200, { version: result.version });
    if (!result.current) return json(res, 404, { error: 'not found' });
    return json(res, 409, { version: result.current.version, html: result.current.html });
  }
  if (req.method === 'PATCH') {
    const body = JSON.parse(await readBody(req, MESSAGE_LIMIT)) as { name?: unknown } | null;
    if (typeof body?.name !== 'string' || !body.name.trim())
      return json(res, 400, { error: 'name is required' });
    const renamed = await canvas.rename(id, body.name.slice(0, 200));
    return renamed ? json(res, 200, renamed) : json(res, 404, { error: 'not found' });
  }
  if (req.method === 'DELETE') {
    if (!(await canvas.remove(id))) return json(res, 404, { error: 'not found' });
    res.writeHead(204).end();
    return;
  }
  json(res, 405, { error: 'method' });
}

/**
 * What the agent does on this canvas, as server-sent events: `status` (turn running, can stop) on
 * connect and on change, `draft` for artboards being written (the current ones on connect), `agent`
 * per tool event. A reconnecting page (`Last-Event-ID`) gets the
 * events of the last few seconds it missed.
 */
function activityRoute(state: Runtime, canvas: Project, req: IncomingMessage, res: ServerResponse): void {
  const activity = activityOf(state);
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff'
  });
  res.write('retry: 2000\n\n');
  res.write(sse({ type: 'status', status: activity.status(canvas.key) }));
  for (const draft of draftsOf(state).of(canvas.key)) res.write(sse({ type: 'draft', draft }));
  const last = Number(req.headers['last-event-id']);
  if (req.headers['last-event-id'] && Number.isSafeInteger(last)) {
    for (const event of activity.since(canvas.key, last)) res.write(sse({ type: 'agent', event }));
  }
  const off = activity.subscribe(canvas.key, (message) => res.write(sse(message)));
  const ping = setInterval(() => res.write(': ping\n\n'), PING_MS);
  ping.unref();
  res.on('close', () => {
    off();
    clearInterval(ping);
  });
}

/**
 * A new artboard made in the Studio: a blank one, or a copy of `from` (its HTML, group and width)
 * placed right after it.
 */
async function createRoute(canvas: Canvas, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const body = JSON.parse(await readBody(req, DOCUMENT_LIMIT)) as {
    name?: unknown;
    html?: unknown;
    from?: unknown;
  } | null;
  await canvas.sync(0);
  const from = isArtboardId(body?.from) ? canvas.get(body.from) : undefined;
  if (body?.from !== undefined && !from) return json(res, 404, { error: 'not found' });
  const source = from ? await canvas.read(from.id) : undefined;
  const name =
    typeof body?.name === 'string' && body.name.trim()
      ? body.name.trim().slice(0, 200)
      : from
        ? `${from.name} copy`
        : 'Untitled';
  const html = source?.html ?? (typeof body?.html === 'string' ? body.html : BLANK_ARTBOARD);
  const [created] = await canvas.create(
    [{ name, html, ...(from?.width ? { width: from.width } : {}) }],
    from?.group,
    Date.now(),
    { editedBy: 'human', ...(from ? { after: from.id } : {}) }
  );
  json(res, 201, created);
}

/** A new blank artboard's minimum height in px: one desktop screen (1280 × 800), so it reads as a page. */
export const BLANK_ARTBOARD_HEIGHT = 800;

/** The HTML of a new blank artboard. */
export const BLANK_ARTBOARD = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>body { box-sizing: border-box; min-height: ${BLANK_ARTBOARD_HEIGHT}px; margin: 0; padding: 48px; font-family: system-ui, sans-serif; }</style>
</head>
<body>
<h1>Untitled</h1>
</body>
</html>
`;

async function serveStatic(pathname: string, res: ServerResponse): Promise<void> {
  const relative = pathname === '/' ? 'index.html' : decodeURIComponent(pathname.slice(1));
  const file = path.resolve(STUDIO_ROOT, relative);
  if (!file.startsWith(STUDIO_ROOT) || relative.split('/').some((part) => part.startsWith('.'))) {
    return json(res, 404, { error: 'not found' });
  }
  let body: Buffer;
  try {
    body = await readFile(file);
  } catch {
    if (relative === 'index.html') {
      res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('The studio is not built: run pnpm build.');
      return;
    }
    return json(res, 404, { error: 'not found' });
  }
  res.writeHead(200, {
    'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream',
    // Built assets have hashed names; the page itself must follow a plugin update.
    'cache-control': relative === 'index.html' ? 'no-store' : 'public, max-age=31536000, immutable'
  });
  res.end(body);
}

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

/**
 * Requests must name the studio's own address: a site whose name resolves to 127.0.0.1 (DNS
 * rebinding) would otherwise be same-origin with itself and could read the artboards.
 */
function ownHost(state: Runtime, req: IncomingMessage): boolean {
  if (!state.url) return true;
  return req.headers.host === new URL(state.url).host;
}

/**
 * Only the studio page itself may change anything: a page on another site could otherwise reach
 * this loopback port, put text in the user's composer or overwrite artboards. Requests without
 * `Origin` come from scripts on this machine, which can reach the files anyway.
 */
function sameOrigin(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (origin === undefined) return true;
  return origin === `http://${req.headers.host}`;
}
