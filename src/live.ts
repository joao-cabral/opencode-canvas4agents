import type { LiveHub } from '@canvas4agents/mcp';
import type { DocumentStore, LiveComment } from 'canvas4agents/agent';
import type { Canvas } from './canvas.js';
import type { Project } from './project.js';

// The live hub accepts one editor: the studio. It shows one canvas file at a time, and its
// artboards' ids are `<file key>:<artboard id>` (each canvas file of a project has its own key),
// so a tool knows whether the studio has that file open (then the studio is the source of truth)
// or not (then the files are).

/** The artboard's id in the studio and the live hub. */
export function hubId(canvasKey: string, id: string): string {
  return `${canvasKey}:${id}`;
}

/** The artboard id of a hub document of this canvas, or undefined for another canvas's. */
export function localId(canvasKey: string, id: string): string | undefined {
  return id.startsWith(`${canvasKey}:`) ? id.slice(canvasKey.length + 1) : undefined;
}

/** Whether the studio is connected and showing this canvas. */
export async function isLive(hub: LiveHub | undefined, canvas: Canvas): Promise<boolean> {
  if (!hub?.connected) return false;
  return (await hub.list()).some((document) => localId(canvas.key, document.id) !== undefined);
}

/** The canvas file of `project` the studio shows now with at least one artboard, if any. */
export async function liveFile(hub: LiveHub | undefined, project: Project): Promise<Canvas | undefined> {
  if (!hub?.connected) return undefined;
  const documents = await hub.list();
  return project
    .files()
    .find((file) => documents.some((document) => localId(file.key, document.id) !== undefined));
}

/**
 * The canvas as the studio has it, through the hub. A write reaches the studio, which applies it
 * only at `baseVersion`; once it did, the file is written too, so the change survives the studio
 * closing before it saves.
 */
export function liveStore(hub: LiveHub, canvas: Canvas): DocumentStore {
  return {
    list: async () =>
      (await hub.list()).flatMap((document) => {
        const id = localId(canvas.key, document.id);
        return id === undefined ? [] : [{ ...document, id }];
      }),
    get: async (id) => {
      const document = await hub.get(hubId(canvas.key, id));
      return document ? { ...document, id } : undefined;
    },
    put: async (id, html, options) => {
      const result = await hub.put(hubId(canvas.key, id), html, options);
      if (!result.ok) return result.current ? { ok: false, current: { ...result.current, id } } : result;
      await canvas.write(id, html, { editedBy: 'agent' });
      return result;
    }
  };
}

/** A comment as the studio saves it (canvas4agents `CanvasComment`, artboard ids without key). */
interface SavedComment {
  id?: unknown;
  artboardId?: unknown;
  path?: unknown;
  target?: { tag?: unknown; text?: unknown };
  body?: unknown;
  authorName?: unknown;
  createdAt?: unknown;
  resolvedAt?: unknown;
  replies?: { author?: unknown; authorName?: unknown; body?: unknown }[];
}

/** Comments in the live protocol's shape, from what the studio saved. */
export function savedComments(list: readonly unknown[]): LiveComment[] {
  return list.flatMap((item) => {
    const comment = item as SavedComment | null;
    if (!comment || typeof comment.id !== 'string' || typeof comment.artboardId !== 'string') return [];
    return [
      {
        id: comment.id,
        documentId: comment.artboardId,
        nodeId: String(comment.path ?? ''),
        target: { tag: String(comment.target?.tag ?? ''), text: String(comment.target?.text ?? '') },
        body: String(comment.body ?? ''),
        authorName: typeof comment.authorName === 'string' ? comment.authorName : null,
        createdAt: String(comment.createdAt ?? ''),
        resolved: Boolean(comment.resolvedAt),
        replies: (Array.isArray(comment.replies) ? comment.replies : []).map((reply) => ({
          author: reply?.author === 'assistant' ? 'assistant' : 'user',
          authorName: typeof reply?.authorName === 'string' ? reply.authorName : null,
          body: String(reply?.body ?? '')
        }))
      }
    ];
  });
}
