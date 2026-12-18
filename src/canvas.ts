import { createHash, randomBytes } from 'node:crypto';
import { mkdir, readdir, readFile, rename, rm, rmdir, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import {
  contentVersion,
  type DocumentStore,
  type EditedBy,
  type PutResult,
  type StoredDocument
} from 'canvas4agents/agent';

/** The canvas manifest, inside the designs folder: names, groups, order and widths. */
export const MANIFEST = 'canvas.json';

/** Comments people pinned in the studio, saved by the studio, inside the designs folder. */
export const COMMENTS = 'comments.json';

/** One artboard: a self-contained HTML document in `<designs>/<id>.html`. */
export interface Artboard {
  /** File name without `.html`; `<folder>/<name>` for files of the old board layout. */
  readonly id: string;
  readonly name: string;
  /** Artboards created together (variations) share a group and sit next to each other. */
  readonly group?: string;
  /** Desktop width in px; the canvas default (1280) without it. */
  readonly width?: number;
  readonly createdAt: number;
}

export interface ArtboardInput {
  readonly name: string;
  readonly html: string;
  readonly width?: number;
}

/** What the studio sees of an artboard: its manifest entry and the version of its file. */
export interface ArtboardState extends Artboard {
  readonly version: string;
}

/** Lowercase letters, digits and dashes, so a name is safe as a file name. */
export function slug(text: string, fallback = 'artboard'): string {
  const value = text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 40)
    .replace(/-$/, '');
  return value || fallback;
}

/** A file name segment: no leading dot (hidden and temporary files), no separators. */
const SEGMENT = '[A-Za-z0-9_][A-Za-z0-9._-]{0,99}';
const ID_PATTERN = new RegExp(`^${SEGMENT}(/${SEGMENT})?$`);

/** Whether `id` names an artboard file inside the designs folder (one folder level at most). */
export function isArtboardId(id: unknown): id is string {
  return typeof id === 'string' && ID_PATTERN.test(id) && !id.split('/').some((part) => part.endsWith('.'));
}

/** A stable short id for a project folder, used in URLs and in the live hub's document ids. */
export function canvasKey(directory: string): string {
  return createHash('sha256').update(path.resolve(directory)).digest('hex').slice(0, 12);
}

/** A readable group name for a folder of the old layout, whose names ended in a base-36 time. */
export function legacyGroupName(folder: string): string {
  const base = folder.replace(/-[0-9a-z]{8}$/, '').replace(/-/g, ' ');
  return base.charAt(0).toUpperCase() + base.slice(1);
}

/** Reads the manifest's artboards, dropping entries that are not valid. */
export function parseManifest(raw: unknown): Artboard[] {
  const list =
    raw !== null && typeof raw === 'object' && Array.isArray((raw as { artboards?: unknown }).artboards)
      ? (raw as { artboards: unknown[] }).artboards
      : [];
  const seen = new Set<string>();
  const artboards: Artboard[] = [];
  for (const entry of list) {
    if (entry === null || typeof entry !== 'object') continue;
    const { id, name, group, width, createdAt } = entry as Record<string, unknown>;
    if (!isArtboardId(id) || seen.has(id.toLowerCase())) continue;
    seen.add(id.toLowerCase());
    artboards.push({
      id,
      name: typeof name === 'string' && name.trim() ? name.trim() : id,
      ...(typeof group === 'string' && group.trim() ? { group: group.trim() } : {}),
      ...(validWidth(width) ? { width } : {}),
      createdAt: typeof createdAt === 'number' && Number.isFinite(createdAt) ? createdAt : 0
    });
  }
  return artboards;
}

/** Artboard widths the canvas can show. */
export function validWidth(width: unknown): width is number {
  return typeof width === 'number' && Number.isInteger(width) && width >= 240 && width <= 3840;
}

interface FileInfo {
  readonly mtimeMs: number;
  readonly size: number;
  readonly version: string;
}

/** The key of one canvas file of a project folder (`src/project.ts`), in URLs and hub ids. */
export function fileKey(directory: string, file: string): string {
  return createHash('sha256')
    .update(`${path.resolve(directory)}\0${file}`)
    .digest('hex')
    .slice(0, 12);
}

/**
 * One canvas: artboard files in a folder plus the manifest. A project folder holds several of
 * them, its canvas files (`src/project.ts`). Files are the source of truth while no studio is
 * connected; with the studio connected, the studio is, and it saves its HTML here (see
 * CONTRIBUTING.md).
 */
export class Canvas {
  readonly key: string;
  readonly directory: string;
  /** The folder of the artboard files, absolute. */
  readonly root: string;
  /** The project folder's name. */
  readonly name: string;
  /** The canvas file's slug (its folder name under `<designs>/files/`). */
  readonly slug: string;
  /** The canvas file's name, as the user sees it (set by its project). */
  fileName: string;
  #artboards: Artboard[] = [];
  readonly #files = new Map<string, FileInfo>();
  /** Version each file had after an agent wrote it: any other version was a person's edit. */
  readonly #agentVersions = new Map<string, string>();
  #queue: Promise<unknown> = Promise.resolve();
  #syncing: Promise<void> | undefined;
  #syncedAt = 0;

  /**
   * `folder` is the artboards' folder relative to `directory`. Without `file` the canvas stands
   * alone and its key is the folder's (tests, scripts).
   */
  constructor(directory: string, folder: string, file?: { slug: string; name: string }) {
    this.directory = directory;
    this.root = path.resolve(directory, folder);
    this.key = file ? fileKey(directory, file.slug) : canvasKey(directory);
    this.name = path.basename(directory) || directory;
    this.slug = file?.slug ?? 'main';
    this.fileName = file?.name ?? 'Main';
  }

  list(): readonly Artboard[] {
    return this.#artboards;
  }

  get(id: string): Artboard | undefined {
    return this.#artboards.find((artboard) => artboard.id === id);
  }

  /** The artboards with the version of their files, as the studio polls them. */
  async state(): Promise<ArtboardState[]> {
    await this.sync();
    const states: ArtboardState[] = [];
    for (const artboard of this.#artboards) {
      const info = await this.#info(artboard.id);
      if (info) states.push({ ...artboard, version: info.version });
    }
    return states;
  }

  /**
   * Reads the manifest and the folder again: manifest entries whose file is gone are dropped, and
   * HTML files the manifest does not list (dropped in by hand, or boards of the old
   * `<board>/<variation>.html` layout, one group per board) are added after the listed ones.
   * Runs at most once per `minAge` ms; callers in between share the last run.
   */
  async sync(minAge = 500): Promise<void> {
    if (this.#syncing) return this.#syncing;
    if (Date.now() - this.#syncedAt < minAge) return;
    this.#syncing = this.#scan().finally(() => {
      this.#syncedAt = Date.now();
      this.#syncing = undefined;
    });
    return this.#syncing;
  }

  async #scan(): Promise<void> {
    let manifest: Artboard[] = [];
    try {
      manifest = parseManifest(JSON.parse(await readFile(path.join(this.root, MANIFEST), 'utf8')));
    } catch {}
    const found = new Map<string, string | undefined>();
    const entries = await readdir(this.root, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      if (entry.isFile() && entry.name.endsWith('.html')) {
        const id = entry.name.slice(0, -5);
        if (isArtboardId(id)) found.set(id, undefined);
      } else if (entry.isDirectory() && isArtboardId(entry.name)) {
        const files = await readdir(path.join(this.root, entry.name)).catch(() => [] as string[]);
        for (const file of files) {
          const id = `${entry.name}/${file.slice(0, -5)}`;
          if (file.endsWith('.html') && isArtboardId(id)) {
            found.set(id, legacyGroupName(entry.name));
          }
        }
      }
    }
    const listed = manifest.filter((artboard) => found.has(artboard.id));
    const known = new Set(listed.map((artboard) => artboard.id));
    const extra: Artboard[] = [];
    for (const [id, group] of found) {
      if (known.has(id)) continue;
      const createdAt = (await stat(this.#file(id)).catch(() => undefined))?.mtimeMs ?? 0;
      const name = id.includes('/') ? (id.split('/')[1] ?? id) : id;
      extra.push({ id, name, ...(group ? { group } : {}), createdAt });
    }
    extra.sort((a, b) => (a.group ?? '').localeCompare(b.group ?? '') || a.id.localeCompare(b.id));
    this.#artboards = [...listed, ...extra];
    for (const id of this.#files.keys()) if (!found.has(id)) this.#files.delete(id);
  }

  /** When an artboard file last changed (ms), 0 without artboards. */
  async lastChange(): Promise<number> {
    await this.sync();
    let last = 0;
    for (const artboard of this.#artboards) {
      const mtime = (await stat(this.#file(artboard.id)).catch(() => undefined))?.mtimeMs ?? 0;
      last = Math.max(last, mtime);
    }
    return last;
  }

  /** Whether the designs folder has a manifest or any artboard file. */
  async exists(): Promise<boolean> {
    await this.sync(0);
    return this.#artboards.length > 0;
  }

  /** The artboard's HTML and version, or undefined when it is unknown. */
  async read(id: string): Promise<StoredDocument | undefined> {
    const artboard = this.get(id);
    if (!artboard) return undefined;
    let html: string;
    try {
      html = await readFile(this.#file(id), 'utf8');
    } catch {
      return undefined;
    }
    const version = contentVersion(html);
    return {
      id,
      name: label(artboard),
      html,
      version,
      editedBy: this.#agentVersions.get(id) === version ? 'agent' : 'human'
    };
  }

  /**
   * Writes new artboards and lists them after the others (or right after `after`), in order.
   * Several artboards made together share `group` (variations); ids come from the group and the
   * names. `editedBy` is who made them: an agent, or a person in the Studio.
   */
  async create(
    inputs: readonly ArtboardInput[],
    group?: string,
    now = Date.now(),
    options: { after?: string; editedBy?: EditedBy } = {}
  ): Promise<Artboard[]> {
    return this.#serialized(async () => {
      await this.sync(0);
      const taken = new Set(this.#artboards.map((artboard) => artboard.id.toLowerCase()));
      const created: Artboard[] = [];
      await mkdir(this.root, { recursive: true });
      for (const [index, input] of inputs.entries()) {
        const base = slug(group ? `${group} ${input.name}` : input.name, `artboard-${index + 1}`);
        let id = base;
        for (let count = 2; taken.has(id.toLowerCase()); count++) id = `${base}-${count}`;
        taken.add(id.toLowerCase());
        await atomicWrite(this.#file(id), input.html);
        if (options.editedBy !== 'human') this.#agentVersions.set(id, contentVersion(input.html));
        created.push({
          id,
          name: input.name.trim() || id,
          ...(group?.trim() ? { group: group.trim() } : {}),
          ...(validWidth(input.width) ? { width: input.width } : {}),
          createdAt: now
        });
      }
      const at = options.after ? this.#artboards.findIndex((artboard) => artboard.id === options.after) : -1;
      this.#artboards =
        at < 0
          ? [...this.#artboards, ...created]
          : [...this.#artboards.slice(0, at + 1), ...created, ...this.#artboards.slice(at + 1)];
      await this.#saveManifest();
      return created;
    });
  }

  /**
   * Writes an artboard's HTML. With `baseVersion`, only when the file is still at that version
   * or at one of `accept` (versions the writer already has); HTML equal to the file's is a
   * success without a write.
   */
  async write(
    id: string,
    html: string,
    options: { baseVersion?: string; accept?: readonly string[]; editedBy: EditedBy }
  ): Promise<PutResult> {
    return this.#serialized(async () => {
      const current = await this.read(id);
      if (!current) return { ok: false };
      const version = contentVersion(html);
      if (current.version === version) return { ok: true, version };
      const { baseVersion, accept = [] } = options;
      if (baseVersion !== undefined && current.version !== baseVersion && !accept.includes(current.version)) {
        return { ok: false, current };
      }
      await atomicWrite(this.#file(id), html);
      if (options.editedBy === 'agent') this.#agentVersions.set(id, version);
      else this.#agentVersions.delete(id);
      return { ok: true, version };
    });
  }

  /** Renames an artboard in the manifest; its id and file stay. */
  async rename(id: string, name: string): Promise<Artboard | undefined> {
    return this.#serialized(async () => {
      const trimmed = name.trim();
      const index = this.#artboards.findIndex((artboard) => artboard.id === id);
      const current = this.#artboards[index];
      if (!current || !trimmed) return undefined;
      const renamed = { ...current, name: trimmed };
      this.#artboards = this.#artboards.map((artboard, at) => (at === index ? renamed : artboard));
      await this.#saveManifest();
      return renamed;
    });
  }

  /** Deletes an artboard's file and its manifest entry. */
  async remove(id: string): Promise<boolean> {
    return this.#serialized(async () => {
      if (!this.get(id)) return false;
      await rm(this.#file(id), { force: true });
      if (id.includes('/')) await rmdir(path.dirname(this.#file(id))).catch(() => {});
      this.#artboards = this.#artboards.filter((artboard) => artboard.id !== id);
      this.#files.delete(id);
      this.#agentVersions.delete(id);
      await this.#saveManifest();
      return true;
    });
  }

  /**
   * Puts deleted artboards back (an undo): each file at its old id and its manifest entry at its
   * old index. Ids taken in the meantime are skipped; returns the ids restored.
   */
  async restore(items: readonly { artboard: Artboard; html: string; index: number }[]): Promise<string[]> {
    return this.#serialized(async () => {
      await this.sync(0);
      const restored: string[] = [];
      const list = [...this.#artboards];
      for (const item of [...items].sort((a, b) => a.index - b.index)) {
        const id = item.artboard.id;
        if (list.some((artboard) => artboard.id.toLowerCase() === id.toLowerCase())) continue;
        await atomicWrite(this.#file(id), item.html);
        list.splice(Math.min(item.index, list.length), 0, item.artboard);
        restored.push(id);
      }
      this.#artboards = list;
      await this.#saveManifest();
      return restored;
    });
  }

  /** The comments the studio saved, as it saved them. */
  async comments(): Promise<unknown[]> {
    try {
      const value: unknown = JSON.parse(await readFile(path.join(this.root, COMMENTS), 'utf8'));
      return Array.isArray(value) ? value : [];
    } catch {
      return [];
    }
  }

  async saveComments(comments: readonly unknown[]): Promise<void> {
    await this.#serialized(async () => {
      if (comments.length === 0 && (await this.comments()).length === 0) return;
      await mkdir(this.root, { recursive: true });
      await atomicWrite(path.join(this.root, COMMENTS), `${JSON.stringify(comments, null, 2)}\n`);
    });
  }

  /** The artboard files as a canvas4agents {@link DocumentStore}, for the agent contract. */
  store(): DocumentStore {
    return {
      list: async () => {
        await this.sync();
        const documents = await Promise.all(this.#artboards.map((artboard) => this.read(artboard.id)));
        return documents
          .filter((document): document is StoredDocument => Boolean(document))
          .map(({ html, ...info }) => ({ ...info, bytes: html.length }));
      },
      get: async (id) => {
        await this.sync();
        return this.read(id);
      },
      put: (id, html, { baseVersion, editedBy }) => this.write(id, html, { baseVersion, editedBy })
    };
  }

  #file(id: string): string {
    return path.join(this.root, `${id}.html`);
  }

  async #info(id: string): Promise<FileInfo | undefined> {
    const stats = await stat(this.#file(id)).catch(() => undefined);
    if (!stats) return undefined;
    const cached = this.#files.get(id);
    if (cached && cached.mtimeMs === stats.mtimeMs && cached.size === stats.size) return cached;
    const html = await readFile(this.#file(id), 'utf8').catch(() => undefined);
    if (html === undefined) return undefined;
    const info = { mtimeMs: stats.mtimeMs, size: stats.size, version: contentVersion(html) };
    this.#files.set(id, info);
    return info;
  }

  async #saveManifest(): Promise<void> {
    await mkdir(this.root, { recursive: true });
    const body = { version: 1, artboards: this.#artboards };
    await atomicWrite(path.join(this.root, MANIFEST), `${JSON.stringify(body, null, 2)}\n`);
  }

  /** One change at a time per canvas, so two writes cannot interleave. */
  #serialized<T>(task: () => Promise<T>): Promise<T> {
    const next = this.#queue.then(task, task);
    this.#queue = next.catch(() => undefined);
    return next;
  }
}

/** The name an artboard shows: its group and name. */
export function label(artboard: Pick<Artboard, 'name' | 'group'>): string {
  return artboard.group ? `${artboard.group} · ${artboard.name}` : artboard.name;
}

/** Writes to a temporary file renamed over the target, so a reader never sees half a file. */
export async function atomicWrite(file: string, text: string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = path.join(
    path.dirname(file),
    `.${path.basename(file)}.${randomBytes(6).toString('hex')}.tmp`
  );
  try {
    await writeFile(temporary, text, 'utf8');
    await rename(temporary, file);
  } catch (error) {
    await rm(temporary, { force: true });
    throw error;
  }
}
