// The Studio's host adapter for OpenCode Desktop (`StudioHostAdapter` of @canvas4agents/studio):
// messages out go to the window (gui/init.js, gui/notes.js), messages in come from it.
//
// Out: OpenCode Desktop injects `window.opencode` once its web engine has started, which can be
// after this page's scripts ran, so it is checked on every send. Without it (or in a plain
// browser) the plugin's server queues the message for the window (`POST /api/message`, drained by
// the `take` RPC). The Studio runs in the frame of the core's page zoom shell (shell.ts) and the
// host injects the bridge in the top document. Requests go under the panel's prefix (panel.ts).
//
// In: the window's `Embeds.PostMessage` arrives as an `opencode:message` event in the top
// document; the shell dispatches it again in the Studio's window. Desktop keeps some keys for
// itself (mod+= and mod+- zoom the whole page), so its commands with the same keys send them as
// `zoom` and `view` messages (gui/host.js STUDIO_KEYS).
//
// Exports: the panel's web view cannot download, so with the bridge the Export menu's files go to
// the core's route (`POST /api/exports/<project key>?name=`), which saves them in the project's
// export folder; the Studio's status line and Export menu say where. A plain browser (`pnpm
// studio`) downloads them.
import type {
  StudioDownloadResult,
  StudioHostAdapter,
  StudioInMessage,
  StudioOutMessage
} from '@canvas4agents/studio';
import { designNote } from './design-message.js';
import { chord, handledKeys, zoomClaims } from './keys.js';
import { panelBase } from './panel.js';

declare global {
  interface Window {
    opencode?: { postMessage?: (payload: unknown) => void };
  }
}

/** Anything the page sends the window: the Studio's messages, `design` as gui/notes.js takes it. */
export type OutMessage = StudioOutMessage | { type: string; [key: string]: unknown };

/** OpenCode Desktop's bridge, in this document or the shell's; undefined in a plain browser. */
function bridge(): { postMessage: (payload: unknown) => void } | undefined {
  let host: Window['opencode'];
  try {
    host = window.opencode ?? window.top?.opencode;
  } catch {}
  return typeof host?.postMessage === 'function'
    ? (host as { postMessage: (payload: unknown) => void })
    : undefined;
}

/** An API path under the panel's prefix. */
export function api(path: string): string {
  return `${panelBase(location.pathname)}${path}`;
}

export async function post(message: OutMessage): Promise<boolean> {
  const host = bridge();
  if (host) {
    host.postMessage(message);
    return true;
  }
  const res = await fetch(api('/api/message'), {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(message)
  });
  return res.ok;
}

/** Whether the project has the Impeccable skill (`GET /api/skills/<project key>`). */
async function hasImpeccable(project: string): Promise<boolean> {
  try {
    const res = await fetch(api(`/api/skills/${encodeURIComponent(project)}`));
    return res.ok && ((await res.json()) as { impeccable?: unknown }).impeccable === true;
  } catch {
    return false;
  }
}

/** Activity messages at most this often. */
export const ACTIVITY_INTERVAL_MS = 100;

let lastActivity = 0;

/**
 * Tells the window the user is interacting, so it redraws the embed every frame for a moment
 * (gui/host.js, ACTIVE_SECONDS): the host does not redraw an embed on its own. `force` skips the
 * throttle (a tooltip or a resize handle's hover changed the frame).
 */
export function activity(force = false): void {
  const now = performance.now();
  if (!force && now - lastActivity < ACTIVITY_INTERVAL_MS) return;
  lastActivity = now;
  void post({ type: 'activity' }).catch(() => {});
}

/**
 * Input the Studio does not report itself: releases (the end of a drag must be drawn) and entering
 * or leaving a resize handle, at once, so the window draws the frame with its cursor and fill.
 */
export function watchActivity(): () => void {
  const release = () => activity();
  const handle = (event: Event) => {
    if (event.target instanceof Element && event.target.closest('.c4a-handle')) activity(true);
  };
  const options = { capture: true, passive: true } as const;
  window.addEventListener('pointerup', release, options);
  window.addEventListener('keyup', release, options);
  window.addEventListener('pointerover', handle, options);
  window.addEventListener('pointerout', handle, options);
  return () => {
    window.removeEventListener('pointerup', release, options);
    window.removeEventListener('keyup', release, options);
    window.removeEventListener('pointerover', handle, options);
    window.removeEventListener('pointerout', handle, options);
  };
}

const handled = handledKeys();
const claims = zoomClaims();

/**
 * Whether `source` may zoom the canvas now (keys.ts): a page zoom step (`onPageZoomStep` of the
 * Studio, which skips the step on `false`) or the window's zoom message for the same key.
 */
export function claimZoom(source: 'page' | 'message'): boolean {
  return claims(source, performance.now());
}

/**
 * The window's message as the Studio takes it, or undefined to drop it. The window names a
 * project `key` (`{ type: 'canvas', key }`); the Studio calls it `project`.
 */
export function inMessage(raw: unknown): StudioInMessage | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const message = raw as { type?: unknown; key?: unknown; project?: unknown; action?: unknown };
  if (typeof message.type !== 'string') return undefined;
  if (message.type === 'canvas') {
    const project = typeof message.project === 'string' ? message.project : message.key;
    if (typeof project !== 'string' || !/^[0-9a-f]{12}$/.test(project)) return undefined;
    return { type: 'canvas', project };
  }
  if (message.type === 'submitted' || message.type === 'zoom' || message.type === 'view') {
    return raw as StudioInMessage;
  }
  return undefined;
}

/** The project the Studio shows, from its view changes, else the page's address. */
let shownProject: string | undefined;

function projectShown(): string | undefined {
  if (shownProject) return shownProject;
  const params = new URLSearchParams(location.search);
  return params.get('canvas') ?? params.get('project') ?? undefined;
}

/**
 * Saves an exported file through the server in the shown project's export folder
 * (`StudioHostAdapter.download`) and answers its name and path, which the Studio shows and lists.
 * `false` without the bridge: the browser downloads it. A failure throws, so the Studio says it
 * could not export.
 */
export async function download(name: string, blob: Blob): Promise<StudioDownloadResult> {
  if (!bridge()) return false;
  const project = projectShown();
  if (!project) throw new Error('no project shown');
  const res = await fetch(
    api(`/api/exports/${encodeURIComponent(project)}?name=${encodeURIComponent(name)}`),
    {
      method: 'POST',
      // The server takes an export only with a type of its own, as `httpStudioApi().saveExport` sends.
      headers: { 'content-type': blob.type || 'application/octet-stream' },
      body: blob
    }
  );
  const answer = (await res.json().catch(() => ({}))) as { path?: unknown; error?: unknown };
  // The Studio's status line changes next: the window draws the embed for a moment.
  activity(true);
  if (!res.ok || typeof answer.path !== 'string') {
    throw new Error(typeof answer.error === 'string' ? answer.error : `status ${res.status}`);
  }
  return { name: answer.path.slice(answer.path.lastIndexOf('/') + 1), path: answer.path };
}

/** Keeps the shell's address on the project shown, so a reload of the embed shows it again. */
function followInTop(project: string, file?: string) {
  try {
    const top = window.top;
    if (!top || top === window) return;
    const params = new URLSearchParams(top.location.search);
    params.set('canvas', project);
    if (file) params.set('file', file);
    else params.delete('file');
    top.history.replaceState(top.history.state, '', `${top.location.pathname}?${params}${top.location.hash}`);
  } catch {}
}

/** Remembers the shown project and file in the shell's address (`onViewChange` of the Studio). */
export function followView(view: { project: string; file: { slug: string } }): void {
  shownProject = view.project;
  followInTop(view.project, view.file.slug);
}

/** The adapter the Studio gets. */
export function openCodeHost(): StudioHostAdapter {
  const listeners = new Set<(message: StudioInMessage) => void>();
  const emit = (message: StudioInMessage) => {
    for (const listener of [...listeners]) listener(message);
  };
  window.addEventListener('keydown', (event) => {
    if (event.defaultPrevented) handled.handled(chord(event), performance.now());
  });
  window.addEventListener('opencode:message', (event) => {
    const raw = (event as CustomEvent).detail as { type?: unknown; action?: unknown } | undefined;
    const message = inMessage(raw);
    if (!message) return;
    if (handled.seen(String(raw?.type), raw?.action, performance.now())) return;
    if (message.type === 'zoom' && raw?.action !== 'fit' && !claimZoom('message')) return;
    if (message.type === 'canvas') {
      shownProject = message.project;
      followInTop(message.project);
    }
    emit(message);
  });
  return {
    post: async (message) =>
      post(message.type === 'design' ? designNote(message, await hasImpeccable(message.project)) : message),
    onMessage(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    download
  };
}
