// What the window hears of a folder's canvas besides the `index` RPC (projectIndex of
// @canvas4agents/workspace): the `canvas` event that opens the Studio, scoped to the session whose
// agent asked, and how often `changed` goes out.
import type { Project } from '@canvas4agents/workspace';

/** Changes within this many ms go to the window as one `changed` event. */
export const CHANGED_DELAY_MS = 300;

/** The `canvas` RPC event's payload (rpc.ts). */
export type CanvasEvent = {
  readonly key: string;
  readonly name: string;
  readonly url: string;
  readonly artboards: string[];
  /** The session whose agent asked for the Studio: the window opens it only on that session. */
  readonly sessionID?: string;
  readonly directory?: string;
};

/** The `canvas` event for `project` at `url`, scoped to `sessionID` when it is known. */
export function canvasEvent(
  project: Pick<Project, 'key' | 'name' | 'directory'>,
  url: string,
  artboards: readonly { id: string }[],
  sessionID?: string
): CanvasEvent {
  return {
    key: project.key,
    name: project.name,
    url,
    artboards: artboards.map((artboard) => artboard.id),
    ...(sessionID ? { sessionID, directory: project.directory } : {})
  };
}
