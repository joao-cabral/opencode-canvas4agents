// What the window keeps of a folder's canvas for its `@` mentions, the pill above the chat and the
// artboard picker (gui/mentions.js): the files, the artboards (qualified by file) and the project's
// components, read from the files. The `index` RPC answers it; the Studio's selection reaches the
// window as a message, not through here.
import type { ActivityMessage } from './activity.js';
import { MAX_INSERT_HTML, readComponents } from './components.js';
import { COMPONENTS_FILE, type Project } from './project.js';

/** Artboards listed at most, files first to last: the window filters these as the user types. */
export const INDEX_ARTBOARDS = 200;
/** Component variants listed at most, each with its reference HTML. */
export const INDEX_COMPONENTS = 60;
/** Changes within this many ms go to the window as one `changed` event. */
export const CHANGED_DELAY_MS = 300;

export interface CanvasIndex {
  readonly key: string;
  readonly name: string;
  readonly directory: string;
  /** The slug of the file the Studio shows, else the one it showed last, else the first. */
  readonly file: string;
  readonly files: readonly { slug: string; name: string; count: number }[];
  readonly artboards: readonly { id: string; name: string; file: string; group?: string }[];
  readonly components: readonly { name: string; variant: string; artboard: string; html: string }[];
  /** An agent turn that used this canvas is running. */
  readonly busy: boolean;
}

/** The index of `project`, with `shown` as the file the Studio shows when it shows one. */
export async function canvasIndex(
  project: Project,
  options: { shown?: string; busy?: boolean } = {}
): Promise<CanvasIndex> {
  await project.sync();
  const files = project.files();
  for (const file of files) await file.sync();
  const artboards: { id: string; name: string; file: string; group?: string }[] = [];
  for (const file of files) {
    for (const artboard of file.list()) {
      if (artboards.length >= INDEX_ARTBOARDS) break;
      artboards.push({
        id: `${file.slug}:${artboard.id}`,
        name: artboard.name,
        file: file.slug,
        ...(artboard.group ? { group: artboard.group } : {})
      });
    }
  }
  const library = project.file(COMPONENTS_FILE.slug);
  const components = (library?.list().length ? await readComponents(library.store()) : [])
    .flatMap((component) =>
      component.variants.map((variant) => ({
        name: component.name,
        variant: variant.variant,
        artboard: `${library?.slug ?? COMPONENTS_FILE.slug}:${variant.artboard}`,
        html: variant.html.slice(0, MAX_INSERT_HTML)
      }))
    )
    .slice(0, INDEX_COMPONENTS);
  const shown = options.shown && project.file(options.shown) ? options.shown : project.defaultSlug();
  return {
    key: project.key,
    name: project.name,
    directory: project.directory,
    file: shown,
    files: files.map((file) => ({ slug: file.slug, name: file.fileName, count: file.list().length })),
    artboards,
    components,
    busy: Boolean(options.busy)
  };
}

/**
 * Whether an activity message changes what the window lists: a turn started or ended, or a tool
 * wrote artboards (an end event of `create` or `edit` that worked).
 */
export function changes(message: ActivityMessage): boolean {
  if (message.type === 'status') return true;
  if (message.type !== 'agent') return false;
  const { event } = message;
  return event.phase === 'end' && event.ok === true && (event.action === 'create' || event.action === 'edit');
}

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
