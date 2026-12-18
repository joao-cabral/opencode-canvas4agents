// The canvas files of a project folder: one repo can hold "Landing", "Dashboard", "Components"…,
// each a canvas of its own with its artboards and comments.
//
// Layout, inside the designs folder:
//   files.json                 the index: names and order of the files, the one the Studio shows
//   files/<slug>/              one canvas file: <id>.html, canvas.json, comments.json, and boards
//                              of the old <board>/<variation>.html layout moved in with it
//
// Canvas files live only under `files/`, so a folder of the designs folder itself is never taken
// for one. Before files existed, the designs folder held one canvas directly; the first sync moves
// it into the file "Main" (see `migrate`).
import { cp, mkdir, readdir, readFile, rename, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { atomicWrite, Canvas, canvasKey, isArtboardId, slug } from './canvas.js';

/** The index of a project's canvas files, inside the designs folder. */
export const FILES_INDEX = 'files.json';
/** The folder of the canvas files, inside the designs folder. */
export const FILES_FOLDER = 'files';
/** Where a migration gathers the old canvas before it becomes a file (resumed after a crash). */
export const STAGING = '.migrating';
/** The file a folder starts with, and the one an old single canvas becomes. */
export const MAIN_FILE = { slug: 'main', name: 'Main' } as const;
/** The reserved file of the project's components (`src/components.ts`). */
export const COMPONENTS_FILE = { slug: 'components', name: 'Components' } as const;

export interface FileEntry {
  readonly slug: string;
  readonly name: string;
  readonly createdAt: number;
}

const SLUG = /^[a-z0-9](?:[a-z0-9-]{0,38}[a-z0-9])?$/;

/** Whether `value` is a canvas file's slug (a folder name under `files/`). */
export function isFileSlug(value: unknown): value is string {
  return typeof value === 'string' && SLUG.test(value);
}

/** "landing-page" as "Landing page", for a file folder the index does not name. */
export function titleOf(fileSlug: string): string {
  const text = fileSlug.replace(/-/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Reads the index, dropping entries that are not valid. */
export function parseFilesIndex(raw: unknown): { files: FileEntry[]; open?: string } {
  const value = raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  const seen = new Set<string>();
  const files: FileEntry[] = [];
  for (const entry of Array.isArray(value.files) ? value.files : []) {
    const { slug: fileSlug, name, createdAt } = (entry ?? {}) as Record<string, unknown>;
    if (!isFileSlug(fileSlug) || seen.has(fileSlug)) continue;
    seen.add(fileSlug);
    files.push({
      slug: fileSlug,
      name: typeof name === 'string' && name.trim() ? name.trim().slice(0, 200) : titleOf(fileSlug),
      createdAt: typeof createdAt === 'number' && Number.isFinite(createdAt) ? createdAt : 0
    });
  }
  return { files, ...(isFileSlug(value.open) ? { open: value.open } : {}) };
}

/** Entries of the designs folder that belong to the old single canvas. */
async function legacyEntries(root: string): Promise<string[]> {
  const entries = await readdir(root, { withFileTypes: true }).catch(() => []);
  const found: string[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith('.')) continue;
    if (entry.isFile()) {
      const id = entry.name.endsWith('.html') ? entry.name.slice(0, -5) : '';
      if (isArtboardId(id) || entry.name === 'canvas.json' || entry.name === 'comments.json') {
        found.push(entry.name);
      }
    } else if (entry.isDirectory() && isArtboardId(entry.name)) {
      // A board folder of the old layout holds HTML files; the files folder holds folders only.
      const inside = await readdir(path.join(root, entry.name)).catch(() => [] as string[]);
      if (inside.some((name) => name.endsWith('.html') && !name.startsWith('.'))) found.push(entry.name);
    }
  }
  return found;
}

const exists = (file: string) =>
  stat(file).then(
    () => true,
    () => false
  );

/**
 * The canvas files of one project folder. Its key (the folder's) names it in the Studio's
 * address and the activity stream; each file has a key of its own for its artboards.
 */
export class Project {
  readonly key: string;
  readonly directory: string;
  /** The designs folder, absolute. */
  readonly root: string;
  readonly name: string;
  readonly #designs: string;
  #entries: FileEntry[] = [];
  readonly #canvases = new Map<string, Canvas>();
  #open: string | undefined;
  #queue: Promise<unknown> = Promise.resolve();
  #syncing: Promise<void> | undefined;
  #syncedAt = 0;

  constructor(directory: string, designs: string) {
    this.directory = directory;
    this.#designs = designs;
    this.root = path.join(directory, designs);
    this.key = canvasKey(directory);
    this.name = path.basename(directory) || directory;
  }

  /** The files in order; a folder without any has "Main", made on its first write. */
  files(): Canvas[] {
    const entries = this.#entries.length ? this.#entries : [{ ...MAIN_FILE, createdAt: 0 }];
    return entries.map((entry) => this.#canvas(entry));
  }

  /** A file by slug or name (any case), or undefined. */
  file(ref: string | undefined): Canvas | undefined {
    if (!ref?.trim()) return undefined;
    const wanted = ref.trim().toLowerCase();
    const files = this.files();
    return (
      files.find((file) => file.slug === wanted) ??
      files.find((file) => file.fileName.toLowerCase() === wanted) ??
      files.find((file) => file.slug === slug(wanted, ''))
    );
  }

  /** A file by its key. */
  byKey(key: string): Canvas | undefined {
    return this.files().find((file) => file.key === key);
  }

  /** The file the Studio showed last, as it reported it. */
  get open(): string | undefined {
    return this.#open && this.file(this.#open) ? this.#open : undefined;
  }

  /**
   * The slug the agent's default file has without asking anyone: the one the Studio showed last,
   * else the first. The tools refine it with the live Studio and recent changes (`tools.ts`).
   */
  defaultSlug(): string {
    return this.open ?? this.files()[0]?.slug ?? MAIN_FILE.slug;
  }

  /**
   * Reads the index and the files folder again, after moving an old single canvas into "Main".
   * Runs at most once per `minAge` ms; callers in between share the last run.
   */
  async sync(minAge = 500): Promise<void> {
    if (this.#syncing) return this.#syncing;
    if (Date.now() - this.#syncedAt < minAge) return;
    this.#syncing = this.#serialized(async () => {
      await this.#migrate();
      await this.#scan();
    }).finally(() => {
      this.#syncedAt = Date.now();
      this.#syncing = undefined;
    });
    return this.#syncing;
  }

  /** Whether any file has an artboard. */
  async exists(): Promise<boolean> {
    await this.sync(0);
    for (const file of this.files()) if (await file.exists()) return true;
    return false;
  }

  /** When an artboard file of any canvas file last changed (ms), 0 without artboards. */
  async lastChange(): Promise<number> {
    let last = 0;
    for (const file of this.files()) last = Math.max(last, await file.lastChange());
    return last;
  }

  /** The file whose artboards changed last, else the first. */
  async recent(): Promise<Canvas> {
    await this.sync();
    let best: { file: Canvas; at: number } | undefined;
    for (const file of this.files()) {
      const at = await file.lastChange();
      if (!best || at > best.at) best = { file, at };
    }
    return best?.file ?? this.#canvas({ ...MAIN_FILE, createdAt: 0 });
  }

  /**
   * Makes a canvas file named `name` (a copy of the file `from` when given) and lists it after
   * the others (a copy right after its source). An existing name answers its file.
   */
  async createFile(name: string, options: { from?: string; now?: number } = {}): Promise<Canvas> {
    await this.sync(0);
    return this.#serialized(async () => {
      const trimmed = name.trim().slice(0, 200) || 'Untitled';
      const source = options.from ? this.file(options.from) : undefined;
      if (options.from && !source) throw new Error(`No canvas file "${options.from}".`);
      const same = this.files().find((file) => file.fileName.toLowerCase() === trimmed.toLowerCase());
      if (same && !source) return same;
      this.#entries = this.#listed();
      const taken = new Set(this.#entries.map((entry) => entry.slug));
      const base = slug(trimmed, 'file');
      let fileSlug = base;
      for (let count = 2; taken.has(fileSlug); count++) fileSlug = `${base.slice(0, 36)}-${count}`;
      const folder = this.#folder(fileSlug);
      if (source) {
        // Copied aside first, so the new file appears whole or not at all.
        const staging = path.join(this.root, FILES_FOLDER, `.copy-${fileSlug}`);
        await rm(staging, { recursive: true, force: true });
        if (await exists(source.root)) {
          await cp(source.root, staging, {
            recursive: true,
            filter: (file) => !path.basename(file).startsWith('.') || file === source.root
          });
        } else {
          await mkdir(staging, { recursive: true });
        }
        await rename(staging, folder);
      } else {
        await mkdir(folder, { recursive: true });
      }
      const entry = { slug: fileSlug, name: trimmed, createdAt: options.now ?? Date.now() };
      const at = source ? this.#entries.findIndex((item) => item.slug === source.slug) : -1;
      this.#entries =
        at < 0
          ? [...this.#entries, entry]
          : [...this.#entries.slice(0, at + 1), entry, ...this.#entries.slice(at + 1)];
      await this.#saveIndex();
      return this.#canvas(entry);
    });
  }

  /** Renames a file; its slug, folder and key stay. Another file's name is refused. */
  async renameFile(fileSlug: string, name: string): Promise<Canvas | undefined> {
    await this.sync(0);
    return this.#serialized(async () => {
      const trimmed = name.trim().slice(0, 200);
      const file = this.files().find((item) => item.slug === fileSlug);
      if (!file || !trimmed) return undefined;
      const other = this.files().find(
        (item) => item.slug !== fileSlug && item.fileName.toLowerCase() === trimmed.toLowerCase()
      );
      if (other) throw new Error(`Another file is named "${other.fileName}".`);
      this.#entries = this.#listed().map((entry) =>
        entry.slug === fileSlug ? { ...entry, name: trimmed } : entry
      );
      file.fileName = trimmed;
      await this.#saveIndex();
      return file;
    });
  }

  /** Deletes a file's folder: its artboards and comments. The last file cannot go. */
  async deleteFile(fileSlug: string): Promise<boolean> {
    await this.sync(0);
    return this.#serialized(async () => {
      const files = this.files();
      if (!files.some((file) => file.slug === fileSlug)) return false;
      if (files.length < 2) throw new Error('A canvas needs one file; this is the last.');
      await rm(this.#folder(fileSlug), { recursive: true, force: true });
      this.#entries = this.#listed().filter((entry) => entry.slug !== fileSlug);
      this.#canvases.delete(fileSlug);
      if (this.#open === fileSlug) this.#open = this.#entries[0]?.slug;
      await this.#saveIndex();
      return true;
    });
  }

  /** Remembers the file the Studio shows (the agent's default, and the Studio's next start). */
  async setOpen(fileSlug: string): Promise<boolean> {
    await this.sync();
    if (!this.files().some((file) => file.slug === fileSlug)) return false;
    if (this.#open === fileSlug) return true;
    this.#open = fileSlug;
    // A folder with no file of its own yet keeps nothing on disk.
    if (this.#entries.length) await this.#serialized(() => this.#saveIndex());
    return true;
  }

  /**
   * Moves the old single canvas of the designs folder (artboards, manifest, comments, old board
   * folders) into a new file "Main". Each step is a rename inside the designs folder, so nothing
   * is copied or lost; a run cut short leaves the staging folder, which the next run finishes,
   * or a file folder the index does not list yet, which the scan adds. With nothing old left
   * and no staging folder it does nothing, so it can run on every sync.
   */
  async #migrate(): Promise<void> {
    const staging = path.join(this.root, STAGING);
    const legacy = await legacyEntries(this.root);
    const resuming = await exists(staging);
    if (!legacy.length && !resuming) return;
    if (!resuming && (await exists(path.join(this.root, FILES_INDEX)))) {
      // Files exist already: old files written later by an older version stay where they are.
      return;
    }
    await mkdir(staging, { recursive: true });
    for (const name of legacy) {
      const target = path.join(staging, name);
      if (await exists(target)) continue;
      await rename(path.join(this.root, name), target);
    }
    const index = await this.#readIndex();
    const folders = await this.#folders();
    let fileSlug: string = MAIN_FILE.slug;
    for (let count = 2; folders.includes(fileSlug); count++) fileSlug = `${MAIN_FILE.slug}-${count}`;
    await mkdir(path.join(this.root, FILES_FOLDER), { recursive: true });
    await rename(staging, this.#folder(fileSlug));
    this.#entries = [
      { slug: fileSlug, name: MAIN_FILE.name, createdAt: Date.now() },
      ...index.files.filter((entry) => entry.slug !== fileSlug)
    ];
    this.#open = fileSlug;
    await this.#saveIndex();
  }

  async #scan(): Promise<void> {
    const index = await this.#readIndex();
    const folders = new Set(await this.#folders());
    const listed = index.files.filter((entry) => folders.has(entry.slug));
    const known = new Set(listed.map((entry) => entry.slug));
    const extra = [...folders]
      .filter((folder) => !known.has(folder))
      .sort()
      .map((folder) => ({ slug: folder, name: titleOf(folder), createdAt: 0 }));
    this.#entries = [...listed, ...extra];
    if (index.open) this.#open = index.open;
    for (const entry of this.#entries) {
      const canvas = this.#canvases.get(entry.slug);
      if (canvas) canvas.fileName = entry.name;
    }
  }

  async #readIndex(): Promise<ReturnType<typeof parseFilesIndex>> {
    try {
      return parseFilesIndex(JSON.parse(await readFile(path.join(this.root, FILES_INDEX), 'utf8')));
    } catch {
      return { files: [] };
    }
  }

  /** The file folders under `files/` (folders only: files there are not canvas files). */
  async #folders(): Promise<string[]> {
    const entries = await readdir(path.join(this.root, FILES_FOLDER), { withFileTypes: true }).catch(
      () => []
    );
    return entries
      .filter((entry) => entry.isDirectory() && isFileSlug(entry.name))
      .map((entry) => entry.name);
  }

  /** The entries to write: the listed ones, or "Main" for a folder that had none yet. */
  #listed(): FileEntry[] {
    return this.#entries.length ? this.#entries : [{ ...MAIN_FILE, createdAt: Date.now() }];
  }

  async #saveIndex(): Promise<void> {
    this.#entries = this.#listed();
    const body = { version: 1, files: this.#entries, ...(this.#open ? { open: this.#open } : {}) };
    await atomicWrite(path.join(this.root, FILES_INDEX), `${JSON.stringify(body, null, 2)}\n`);
  }

  #folder(fileSlug: string): string {
    return path.join(this.root, FILES_FOLDER, fileSlug);
  }

  #canvas(entry: FileEntry): Canvas {
    let canvas = this.#canvases.get(entry.slug);
    if (!canvas) {
      canvas = new Canvas(this.directory, path.join(this.#designs, FILES_FOLDER, entry.slug), entry);
      this.#canvases.set(entry.slug, canvas);
    }
    canvas.fileName = entry.name;
    return canvas;
  }

  /** One change of the file list at a time. */
  #serialized<T>(task: () => Promise<T>): Promise<T> {
    const next = this.#queue.then(task, task);
    this.#queue = next.catch(() => undefined);
    return next;
  }
}

/** The projects of every folder, shared by all Locations of the process. */
export class Canvases {
  readonly #byDirectory = new Map<string, Project>();
  /** The designs folder, relative to a project folder. */
  readonly designs: string;

  constructor(designs: string) {
    this.designs = designs;
  }

  /** The project of `directory`, made on first use (nothing is read until it syncs). */
  open(directory: string): Project {
    const resolved = path.resolve(directory);
    let project = this.#byDirectory.get(resolved);
    if (!project) {
      project = new Project(resolved, this.designs);
      this.#byDirectory.set(resolved, project);
    }
    return project;
  }

  byKey(key: string): Project | undefined {
    return [...this.#byDirectory.values()].find((project) => project.key === key);
  }

  /** The canvas file with this key and its project, reading the folders again when unknown. */
  async fileByKey(key: string): Promise<{ project: Project; file: Canvas } | undefined> {
    const find = () => {
      for (const project of this.#byDirectory.values()) {
        const file = project.byKey(key);
        if (file) return { project, file };
      }
      return undefined;
    };
    const found = find();
    if (found) return found;
    for (const project of this.#byDirectory.values()) await project.sync();
    return find();
  }

  list(): Project[] {
    return [...this.#byDirectory.values()];
  }
}
