import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

/** A set of HTML variations the user compares side by side. */
export interface Board {
  readonly id: string;
  readonly title: string;
  /** The folder of the session that created it; the files live under `<directory>/<designs>/<id>`. */
  readonly directory: string;
  readonly variants: readonly string[];
  readonly createdAt: number;
}

export interface VariantInput {
  readonly name: string;
  readonly html: string;
}

/** Lowercase letters, digits and dashes, so a title or name is safe as a file or folder name. */
export function slug(text: string, fallback = 'board'): string {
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

/** Variation names made unique, in order: a repeated name gets `-2`, `-3` and so on. */
export function variantNames(variants: readonly VariantInput[]): string[] {
  const seen = new Map<string, number>();
  return variants.map((variant, index) => {
    const base = slug(variant.name, `variant-${index + 1}`);
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    return count === 1 ? base : `${base}-${count}`;
  });
}

/** The boards of every folder, keyed by id, shared by all Locations of the process. */
export class BoardStore {
  readonly #boards = new Map<string, Board>();
  /** The boards folder, relative to a session's folder. */
  readonly designs: string;

  constructor(designs: string) {
    this.designs = designs;
  }

  list(): Board[] {
    return [...this.#boards.values()].sort((a, b) => b.createdAt - a.createdAt);
  }

  get(id: string): Board | undefined {
    return this.#boards.get(id);
  }

  get size(): number {
    return this.#boards.size;
  }

  /** Writes a new board's variations to disk and lists it. */
  async create(
    directory: string,
    title: string,
    variants: readonly VariantInput[],
    now = Date.now()
  ): Promise<Board> {
    const id = `${slug(title)}-${now.toString(36)}`;
    const folder = path.join(directory, this.designs, id);
    await mkdir(folder, { recursive: true });
    const names = variantNames(variants);
    await Promise.all(
      variants.map((variant, index) => writeFile(path.join(folder, `${names[index]}.html`), variant.html))
    );
    const board: Board = { id, title, directory, variants: names, createdAt: now };
    this.#boards.set(id, board);
    return board;
  }

  /** Lists the boards found on disk in `directory`, keeping the ones already listed. */
  async load(directory: string): Promise<number> {
    const root = path.join(directory, this.designs);
    let added = 0;
    for (const id of await readdir(root).catch(() => [] as string[])) {
      if (this.#boards.has(id)) continue;
      const folder = path.join(root, id);
      const files = await readdir(folder).catch(() => [] as string[]);
      const variants = files.filter((file) => file.endsWith('.html')).map((file) => file.slice(0, -5));
      if (variants.length === 0) continue;
      const createdAt = (await stat(folder).catch(() => undefined))?.mtimeMs ?? 0;
      this.#boards.set(id, { id, title: id, directory, variants: variants.sort(), createdAt });
      added++;
    }
    return added;
  }

  /** Whether `directory` has any board folder on disk. */
  async has(directory: string): Promise<boolean> {
    const entries = await readdir(path.join(directory, this.designs)).catch(() => [] as string[]);
    return entries.length > 0;
  }

  /** The HTML of one variation, or undefined when the board or the variation is unknown. */
  async read(id: string, variant: string): Promise<string | undefined> {
    const board = this.#boards.get(id);
    if (!board?.variants.includes(variant)) return undefined;
    return readFile(path.join(board.directory, this.designs, id, `${variant}.html`), 'utf8');
  }
}
