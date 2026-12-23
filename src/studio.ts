// What lives once per process: the Studio's HTTP server (routes from @canvas4agents/studio, plus
// the plugin's own), the live hub (@canvas4agents/mcp), the projects (@canvas4agents/workspace),
// the agent's activity and drafts (canvas4agents/agent), the window's message queue and the design
// check.
import { randomBytes } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { type LiveHub, SKILL_DIR, startLiveHub } from '@canvas4agents/mcp';
import { createStudioHandler, type StudioHandlerOptions } from '@canvas4agents/studio/server';
import { type Project, slug, Workspace } from '@canvas4agents/workspace';
import { ActivityHub, DesignFindings, DraftTracker } from 'canvas4agents/agent';
import { DesignCheck } from './design/check.js';
import { EARLIER_DESIGNS } from './options.js';
import type { Review } from './review.js';
import type { PluginUpdate } from './update.js';

/** The built Studio page; dist/studio.js and src/studio.ts both sit one level below the package root. */
export const STUDIO_ROOT = fileURLToPath(new URL('../studio/dist/', import.meta.url));

/** The design skill, shipped by `@canvas4agents/mcp` (`skills/canvas4agents-design`). */
export const SKILL_FILE = path.join(SKILL_DIR, 'SKILL.md');

/** Studio messages kept for the window before the oldest are dropped. */
export const INBOX_LIMIT = 50;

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
  /** New versions of the plugin (`update.ts`), when it looks for them, and the version it runs. */
  update?: PluginUpdate;
  updateFor?: string;
  /** Review links (`review.ts`), when Share is on. */
  review?: Review;
  /** Panel tokens and the project key each one reaches (see {@link studioUrl}). */
  panels?: Map<string, string>;
  /**
   * The projects a live hub connection may reach, read by the hub at each upgrade. Each start of
   * the Studio swaps it in, so the hub (made once) follows the code loaded last.
   */
  liveProjects?: (url: URL) => readonly string[] | undefined;
  /** Whether {@link hub} reads {@link liveProjects} (a hub made by an older load does not). */
  hubScoped?: boolean;
  /** The last (re)start of the hub: Locations load at once, and each start waits for the one before. */
  hubStarting?: Promise<void>;
  starting?: Promise<void>;
}

const KEY = Symbol.for('opencode-canvas4agents');

/** The projects: in the `designs` folder when the person chose one, else where the core keeps them. */
export function workspaceFor(designs?: string): Workspace {
  return new Workspace(designs ? { folder: designs } : { earlier: [EARLIER_DESIGNS] });
}

/** The process-wide runtime, created on first use (see {@link workspaceFor}). */
export function runtime(designs?: string): Runtime {
  const scope = globalThis as { [KEY]?: Runtime };
  scope[KEY] ??= { workspace: workspaceFor(designs), inbox: [] };
  const state = scope[KEY];
  // A plugin reload keeps this object but may load new classes: objects made by the previous code
  // are not instances of them, so rebuild them. The server, the hub and the inbox carry over.
  if (!(state.workspace instanceof Workspace)) {
    state.workspace = workspaceFor(designs);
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

export interface StudioOptions {
  /**
   * Whether requests outside a panel address reach every project (`pnpm studio` in a browser).
   * Default `false`, as in OpenCode: only a panel address reaches the Studio's API, and only its
   * own project.
   */
  readonly unscoped?: boolean;
  /**
   * The Export menu's Save as…: `true` (default) shows the system's save dialog on this machine
   * (the core's `saveDialog`); tests pass a function instead.
   */
  readonly saveDialog?: StudioHandlerOptions['saveDialog'];
}

/** Starts the Studio and the live hub once, or swaps the running Studio over to this code. */
export async function startStudio(
  state: Runtime,
  log: (message: string) => void,
  options: StudioOptions = {}
): Promise<void> {
  /** The projects each panel request may reach, set by the listener from its address. */
  const scopes = new WeakMap<IncomingMessage, readonly string[]>();
  const handle = handler(state, log, scopes, options.saveDialog ?? true);
  // The core's handler answers every request and never rejects.
  const listener = (req: IncomingMessage, res: ServerResponse) => {
    if (scope(state, req, res, scopes, options.unscoped === true)) void handle(req, res);
  };
  state.liveProjects = (url) => liveScope(state, url, options.unscoped === true);
  if (state.http) {
    state.http.removeAllListeners('request');
    state.http.on('request', listener);
    await startHub(state, log);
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
    await startHub(state, log);
  })();
  await state.starting;
}

/**
 * Starts the live hub, or starts it again on its port when an older load of the code made it
 * (without the panel check, or on an activity hub this code no longer publishes to). Its
 * `allowedProjects` reads the runtime at each upgrade, so later loads and new panels count.
 */
function startHub(state: Runtime, log: (message: string) => void): Promise<void> {
  state.hubStarting = (state.hubStarting ?? Promise.resolve()).then(() => hubFor(state, log));
  return state.hubStarting;
}

async function hubFor(state: Runtime, log: (message: string) => void): Promise<void> {
  const activity = activityOf(state);
  const previous = state.hub;
  if (previous && state.hubScoped && previous.activity === activity) return;
  if (!previous && state.hubError) return;
  // The port first: it is read from the server, which a close forgets.
  const port = previous?.port ?? 0;
  if (previous) await previous.close().catch(() => {});
  const options = {
    log,
    activity,
    // Only the Studio's own page (the panel and its zoom shell's frame share its origin).
    allowedOrigins: [new URL(state.url ?? '').origin],
    allowedProjects: (_request: IncomingMessage, url: URL) => state.liveProjects?.(url) ?? []
  };
  try {
    state.hub = await startLiveHub({ ...options, port }).catch((error: unknown) => {
      if (!previous) throw error;
      return startLiveHub({ ...options, port: 0 });
    });
    state.hubScoped = true;
    delete state.hubError;
  } catch (error) {
    delete state.hub;
    state.hubError = String(error);
    log(`live hub failed: ${state.hubError}`);
  }
}

/** Where a panel's live connection goes: `ws://127.0.0.1:<hub port>/p/<token>/live`. */
const LIVE_PATH = /^\/p\/([A-Za-z0-9_-]{16,64})\/live$/;

/**
 * The projects a live hub connection may reach: its panel's project, from the token in its path.
 * An unknown token reaches none (the hub closes it with `LIVE_CLOSE_PROJECT`), and so does a
 * connection outside panels, unless `unscoped` (`pnpm studio`), where it reaches every project.
 */
export function liveScope(state: Runtime, url: URL, unscoped: boolean): readonly string[] | undefined {
  const token = LIVE_PATH.exec(url.pathname)?.[1];
  if (token) {
    const key = state.panels?.get(token);
    return key ? [key] : [];
  }
  return unscoped && !url.pathname.startsWith(PANEL_PREFIX) ? undefined : [];
}

/** Where panel addresses start: `/p/<token>/`. */
export const PANEL_PREFIX = '/p/';

const PANEL_PATH = /^\/p\/([A-Za-z0-9_-]{16,64})(\/[^?]*)?(\?.*)?$/;

/**
 * The panel token of a project, made on first use. A token is random and lives as long as the
 * process (on the runtime, so a plugin reload keeps open panels working); the address that carries
 * it is handed only to the window, through the `status` RPC and the `canvas` event.
 */
export function panelToken(state: Runtime, key: string): string {
  state.panels ??= new Map();
  for (const [token, project] of state.panels) if (project === key) return token;
  const token = randomBytes(18).toString('base64url');
  state.panels.set(token, key);
  return token;
}

/**
 * Reads a request's panel: `/p/<token>/<path>` is served as `/<path>` for the token's project only.
 * Outside a panel only the page's files are served, unless `unscoped`. Answers and returns `false`
 * for an unknown token or an API request outside a panel.
 */
function scope(
  state: Runtime,
  req: IncomingMessage,
  res: ServerResponse,
  scopes: WeakMap<IncomingMessage, readonly string[]>,
  unscoped: boolean
): boolean {
  const url = req.url ?? '/';
  const panel = PANEL_PATH.exec(url);
  if (panel) {
    const key = state.panels?.get(panel[1] ?? '');
    if (!key) return refuse(req, res);
    req.url = `${panel[2] ?? '/'}${panel[3] ?? ''}`;
    scopes.set(req, [key]);
    return true;
  }
  if (!unscoped && (url.startsWith('/api/') || url.startsWith(PANEL_PREFIX))) return refuse(req, res);
  return true;
}

function refuse(req: IncomingMessage, res: ServerResponse): false {
  req.resume();
  json(res, 403, { error: 'panel' });
  return false;
}

/** The request listener: the Studio's routes, with the plugin's own tried first (`routes`). */
function handler(
  state: Runtime,
  log: (message: string) => void,
  scopes: WeakMap<IncomingMessage, readonly string[]>,
  saveDialog: NonNullable<StudioHandlerOptions['saveDialog']>
) {
  return createStudioHandler({
    workspace: state.workspace,
    hubPort: () => state.hub?.port,
    hubError: () => state.hubError,
    activity: activityOf(state),
    drafts: draftsOf(state),
    designFindings: findingsOf(state),
    ...(state.update ? { update: state.update } : {}),
    ...(state.review ? { review: state.review.links } : {}),
    onMessage: (message) => enqueue(state, JSON.stringify(message)),
    routes: (req, res, url) => routes(state, req, res, url, scopes.get(req)),
    // A panel reaches its own project only; a request outside panels (`unscoped`) every one.
    allowedProjects: (req) => scopes.get(req),
    // Open and Reveal of the Export menu's recent exports: `open`, `explorer` or `xdg-open` here.
    openExports: true,
    // Save as… of the Export menu: the system's save dialog, on this machine (osascript, PowerShell,
    // zenity or kdialog, without a shell); without one the file goes to the export folder.
    saveDialog,
    appRoot: STUDIO_ROOT,
    origin: () => state.url,
    onError: (error, req) => log(`studio: ${req.method} ${req.url?.split('?')[0]} failed: ${String(error)}`)
  });
}

/**
 * The plugin's route: `GET /api/skills/<project key>`, the design skills installed for the
 * project, which the host adapter adds to the Design menu's messages. The core's handler has
 * already refused other host names; `allowed` is the panel's project.
 */
async function routes(
  state: Runtime,
  req: IncomingMessage,
  res: ServerResponse,
  url: URL,
  allowed: readonly string[] | undefined
): Promise<boolean> {
  const skills = /^\/api\/skills\/([0-9a-f]{12})$/.exec(url.pathname);
  if (skills && req.method === 'GET') {
    const key = skills[1] ?? '';
    const project = state.workspace.byKey(key);
    if (allowed && !allowed.includes(key)) json(res, 403, { error: 'project not allowed' });
    else if (project) json(res, 200, designOf(state).tools(project.directory));
    else json(res, 404, { error: 'project' });
    return true;
  }
  return false;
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

/**
 * The Studio's address for a panel on one project (and one of its files): `/p/<token>/`, which
 * reaches that project only; the page connects to the live hub under the same token, on the port
 * the state reports (`studio/src/panel.ts`). Without a project, the server's own address.
 */
export function studioUrl(state: Runtime, project?: string, file?: string): string {
  if (!state.url) return '';
  if (!project) return state.url;
  const query = new URLSearchParams({ canvas: project, ...(file ? { file } : {}) });
  return `${state.url}p/${panelToken(state, project)}/?${query}`;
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
