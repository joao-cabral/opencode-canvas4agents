// The plugin server's studio API (src/studio.ts). Same origin as this page.
import type { ProjectComponent } from './project-components.js';

export type ArtboardState = {
  id: string;
  name: string;
  group?: string;
  width?: number;
  version: string;
  createdAt: number;
};

/** A canvas file of a project (src/project.ts): its own key, artboards and comments. */
export type FileState = {
  key: string;
  slug: string;
  name: string;
};

export type CanvasState = {
  /** The project folder's key. */
  key: string;
  name: string;
  directory: string;
  /** The file shown, whose artboards `artboards` lists. */
  file: FileState;
  files: (FileState & { count: number })[];
  artboards: ArtboardState[];
  /**
   * The design skills installed for the project, and the latest design-check findings of the
   * artboards listed, by artboard id (src/design/check.ts). Missing on an older server.
   */
  design?: {
    impeccable: boolean;
    craft: boolean;
    checks: Record<string, { count: number; lines: string[] }>;
  };
};

export type StudioState = {
  hubPort: number | null;
  hubError: string | null;
  canvases: CanvasState[];
};

const artboardPath = (canvas: string, id: string) =>
  `/api/canvases/${canvas}/artboards/${encodeURIComponent(id)}`;

/**
 * The projects with artboards, and `canvas` (the one shown) even while it is empty, with the
 * artboards of its file `file` (else the file it showed last).
 */
export async function getState(canvas?: string | null, file?: string | null): Promise<StudioState> {
  const params = new URLSearchParams();
  if (canvas) params.set('canvas', canvas);
  if (canvas && file) params.set('file', file);
  const query = params.toString();
  const res = await fetch(query ? `/api/state?${query}` : '/api/state');
  if (!res.ok) throw new Error(`state ${res.status}`);
  return res.json();
}

async function send<T>(method: string, url: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: { 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) })
  });
  if (res.status === 204) return undefined as T;
  const answer = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(answer.error ?? `${method} ${res.status}`);
  return answer as T;
}

/** Makes a canvas file: `name`, or a copy of the file `from`. */
export const createFile = (canvas: string, input: { name?: string; from?: string }) =>
  send<FileState>('POST', `/api/canvases/${canvas}/files`, input);

export const renameFile = (canvas: string, file: string, name: string) =>
  send<FileState>('PATCH', `/api/canvases/${canvas}/files/${encodeURIComponent(file)}`, { name });

export const deleteFile = (canvas: string, file: string) =>
  send<void>('DELETE', `/api/canvases/${canvas}/files/${encodeURIComponent(file)}`);

/** Tells the server which file the Studio shows (the agent's default file). */
export const openFile = (canvas: string, file: string) =>
  send<void>('PUT', `/api/canvases/${canvas}/open`, { file });

/** The project's components, marked on the artboards of its "Components" file (src/components.ts). */
export const getComponents = (canvas: string) =>
  send<{ file: FileState | null; limit: number; components: ProjectComponent[] }>(
    'GET',
    `/api/canvases/${canvas}/components`
  );

export type KeepResult = {
  kept: { id: string; name: string; group: string };
  removed: { id: string; name: string }[];
  /** Pass to `restore` to undo. */
  trash: string;
};

/** Keeps one proposal of a group: the others are deleted (kept by the server for Undo). */
export const keepProposal = (file: string, id: string) =>
  send<KeepResult>('POST', `/api/canvases/${file}/keep`, { id });

export const restoreProposals = (file: string, trash: string) =>
  send<{ restored: string[] }>('POST', `/api/canvases/${file}/restore`, { trash });

/** The artboard's HTML and version, or undefined when it was deleted. */
export async function getArtboard(
  canvas: string,
  id: string
): Promise<{ html: string; version: string } | undefined> {
  const res = await fetch(artboardPath(canvas, id));
  if (res.status === 404) return undefined;
  if (!res.ok) throw new Error(`artboard ${id}: ${res.status}`);
  return { html: await res.text(), version: res.headers.get('x-version') ?? '' };
}

export type SaveResult =
  | { status: 'ok'; version: string }
  | { status: 'conflict'; version: string; html: string }
  | { status: 'gone' };

/**
 * Saves an artboard when the file is still at `baseVersion` or at a version in `seen` (HTML this
 * page already had), so a change made elsewhere is never overwritten without being seen.
 */
export async function saveArtboard(
  canvas: string,
  id: string,
  html: string,
  baseVersion: string,
  seen: readonly string[]
): Promise<SaveResult> {
  const res = await fetch(artboardPath(canvas, id), {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ html, baseVersion, seen }),
    keepalive: html.length < 60_000
  });
  if (res.status === 404) return { status: 'gone' };
  const body = await res.json();
  if (res.status === 409) return { status: 'conflict', version: body.version, html: body.html };
  if (!res.ok) throw new Error(body.error ?? `save ${res.status}`);
  return { status: 'ok', version: body.version };
}

export async function deleteArtboard(canvas: string, id: string): Promise<void> {
  const res = await fetch(artboardPath(canvas, id), { method: 'DELETE' });
  if (!res.ok && res.status !== 404) throw new Error(`delete ${res.status}`);
}

/**
 * Makes an artboard: a copy of `from` (placed right after it), the given HTML, or a blank page.
 * Returns the new artboard as the server listed it.
 */
export async function createArtboard(
  canvas: string,
  input: { name?: string; html?: string; from?: string }
): Promise<ArtboardState> {
  const res = await fetch(`/api/canvases/${canvas}/artboards`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(input)
  });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error ?? `create ${res.status}`);
  return body;
}

export async function renameArtboard(canvas: string, id: string, name: string): Promise<ArtboardState> {
  const res = await fetch(artboardPath(canvas, id), {
    method: 'PATCH',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name })
  });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error ?? `rename ${res.status}`);
  return body;
}

export async function getComments(canvas: string): Promise<unknown[]> {
  const res = await fetch(`/api/canvases/${canvas}/comments`);
  if (!res.ok) return [];
  return (await res.json()).comments ?? [];
}

export async function saveComments(canvas: string, comments: readonly unknown[]): Promise<void> {
  await fetch(`/api/canvases/${canvas}/comments`, {
    method: 'PUT',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ comments })
  });
}
