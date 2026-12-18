import { contentVersion } from 'canvas4agents/agent';
import type { CanvasArtboard } from 'canvas4agents/react';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  type ArtboardState,
  type CanvasState,
  createArtboard,
  deleteArtboard,
  getArtboard,
  renameArtboard,
  saveArtboard
} from './api.js';

/** Versions per artboard this page had (loaded, edited, written by the agent through it). */
const SEEN_LIMIT = 50;

/** Hand edits are saved this long after the last change. */
const SAVE_DELAY_MS = 300;

/** The artboard's id on this page and in the live hub (src/live.ts). */
export const hubId = (canvas: string, id: string) => `${canvas}:${id}`;
export const localId = (canvas: string, id: string) => id.slice(canvas.length + 1);

export const label = (artboard: Pick<ArtboardState, 'name' | 'group'>) =>
  artboard.group ? `${artboard.group} · ${artboard.name}` : artboard.name;

function sameList(a: readonly CanvasArtboard[], b: readonly CanvasArtboard[]) {
  return (
    a.length === b.length &&
    a.every(
      (item, index) =>
        item.id === b[index]?.id &&
        item.name === b[index]?.name &&
        item.html === b[index]?.html &&
        item.width === b[index]?.width
    )
  );
}

/**
 * The artboards of one canvas, kept in step with their files. The page is the source of truth
 * while it is open: its edits are saved shortly after they happen. A file that changes to a
 * version this page never had (written while the studio was closed, or by hand in a text editor)
 * is loaded again, and the canvas takes it as one undo step.
 */
export function useCanvasFiles(canvas: CanvasState) {
  // Hub ids and the artboard routes use the shown file's key (each file has its own).
  const key = canvas.file.key;
  const [artboards, setArtboards] = useState<CanvasArtboard[]>([]);
  const html = useRef(new Map<string, string>());
  /** The version of each file as the server last reported it. */
  const server = useRef(new Map<string, string>());
  const seen = useRef(new Map<string, string[]>());
  const loading = useRef(new Set<string>());
  const saves = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const [error, setError] = useState<string>();

  const remember = useCallback((id: string, version: string) => {
    const list = seen.current.get(id) ?? [];
    if (!list.includes(version)) list.push(version);
    seen.current.set(id, list.slice(-SEEN_LIMIT));
  }, []);

  const setHtml = useCallback(
    (id: string, text: string) => {
      html.current.set(id, text);
      setArtboards((current) =>
        current.map((artboard) => (artboard.id === hubId(key, id) ? { ...artboard, html: text } : artboard))
      );
    },
    [key]
  );

  useEffect(() => {
    void (async () => {
      const loaded = new Map<string, string>();
      // An artboard that left the list (deleted) is loaded again if it comes back (Undo).
      const listed = new Set(canvas.artboards.map((meta) => meta.id));
      for (const id of [...server.current.keys()]) {
        if (listed.has(id)) continue;
        server.current.delete(id);
        html.current.delete(id);
      }
      for (const meta of canvas.artboards) {
        if (server.current.get(meta.id) === meta.version || loading.current.has(meta.id)) continue;
        if (html.current.has(meta.id) && seen.current.get(meta.id)?.includes(meta.version)) {
          server.current.set(meta.id, meta.version);
          continue;
        }
        loading.current.add(meta.id);
        try {
          const file = await getArtboard(key, meta.id);
          if (!file) continue;
          const version = file.version || contentVersion(file.html);
          clearTimeout(saves.current.get(meta.id));
          saves.current.delete(meta.id);
          server.current.set(meta.id, version);
          remember(meta.id, version);
          html.current.set(meta.id, file.html);
          loaded.set(meta.id, file.html);
        } catch (cause) {
          setError(String(cause));
        } finally {
          loading.current.delete(meta.id);
        }
      }
      setArtboards((current) => {
        const next = canvas.artboards.flatMap((meta): CanvasArtboard[] => {
          const text = loaded.get(meta.id) ?? current.find((item) => item.id === hubId(key, meta.id))?.html;
          if (text === undefined) return [];
          return [
            {
              id: hubId(key, meta.id),
              name: label(meta),
              html: text,
              ...(meta.width ? { width: meta.width } : {})
            }
          ];
        });
        return sameList(current, next) ? current : next;
      });
    })();
  }, [canvas, key, remember]);

  const save = useCallback(
    async (id: string) => {
      saves.current.delete(id);
      const text = html.current.get(id);
      if (text === undefined) return;
      try {
        const result = await saveArtboard(
          key,
          id,
          text,
          server.current.get(id) ?? '',
          seen.current.get(id) ?? []
        );
        if (result.status === 'ok') server.current.set(id, result.version);
        if (result.status === 'conflict') {
          server.current.set(id, result.version);
          remember(id, result.version);
          setHtml(id, result.html);
        }
        setError(undefined);
      } catch (cause) {
        setError(`Could not save ${id}: ${String(cause)}`);
      }
    },
    [key, remember, setHtml]
  );

  /** A change made on the canvas (by hand, or by the agent through the live session). */
  const onChange = useCallback(
    (artboardId: string, text: string) => {
      const id = localId(key, artboardId);
      remember(id, contentVersion(text));
      setHtml(id, text);
      clearTimeout(saves.current.get(id));
      saves.current.set(
        id,
        setTimeout(() => void save(id), SAVE_DELAY_MS)
      );
    },
    [key, remember, save, setHtml]
  );

  const remove = useCallback(
    async (artboardId: string) => {
      const id = localId(key, artboardId);
      clearTimeout(saves.current.get(id));
      saves.current.delete(id);
      await deleteArtboard(key, id);
      html.current.delete(id);
      server.current.delete(id);
      setArtboards((current) => current.filter((artboard) => artboard.id !== artboardId));
    },
    [key]
  );

  /**
   * Makes an artboard (a copy of `from`, a hub id, when given) and returns its hub id. It shows up
   * on the canvas with the next state poll.
   */
  const create = useCallback(
    async (input: { name?: string; html?: string; from?: string } = {}) => {
      const { from, ...rest } = input;
      const created = await createArtboard(key, from ? { ...rest, from: localId(key, from) } : rest);
      return hubId(key, created.id);
    },
    [key]
  );

  const rename = useCallback(
    async (artboardId: string, name: string) => {
      await renameArtboard(key, localId(key, artboardId), name);
    },
    [key]
  );

  // Saves what is waiting when the page goes away (the panel closes, the canvas changes).
  useEffect(() => {
    const flush = () => {
      for (const [id, timer] of saves.current) {
        clearTimeout(timer);
        void save(id);
      }
    };
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, [save]);

  return { artboards, onChange, remove, create, rename, error };
}
