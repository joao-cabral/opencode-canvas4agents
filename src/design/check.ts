// The design check of written artboards and what it found last, kept once per process. No host
// APIs here: a host gives it the artboards' HTML and a folder to run in, and reads the results.
import { accessSync, constants, existsSync, statSync } from 'node:fs';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import {
  type DesignCheckSetting,
  type DetectResult,
  type Finding,
  findDetector,
  formatFindings,
  groupFindings,
  type LookupDeps,
  type RunOptions,
  runDetector
} from './detector.js';
import { findSkill } from './skills.js';

/** What the check found on one artboard the last time it ran there. */
export interface ArtboardCheck {
  /** Findings after removing repeats. */
  readonly count: number;
  /** The formatted groups (detector.ts `formatFindings`). */
  readonly lines: readonly string[];
  readonly at: number;
}

/** An artboard to check: `key` names it in the results (a file key and the artboard id). */
export interface CheckInput {
  readonly key: string;
  readonly name: string;
  readonly html: string;
}

/** The design skills found for a project folder. */
export interface DesignTools {
  readonly impeccable: boolean;
  readonly craft: boolean;
}

/** Results kept at most; the oldest go first. */
const RESULTS_LIMIT = 500;
/** How long a skills lookup is reused, in ms. */
const TOOLS_TTL_MS = 60_000;

export interface DesignCheckDeps {
  readonly lookup?: LookupDeps;
  readonly exists?: (file: string) => boolean;
  readonly run?: (detector: string, files: readonly string[], options: RunOptions) => Promise<DetectResult>;
  readonly log?: (message: string) => void;
  readonly now?: () => number;
}

function executable(file: string): boolean {
  try {
    accessSync(file, constants.X_OK);
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

export class DesignCheck {
  #setting: DesignCheckSetting = 'auto';
  /** The detector found for the setting: undefined before the lookup, null when none. */
  #detector: string | null | undefined;
  readonly #logged = new Set<string>();
  readonly #results = new Map<string, ArtboardCheck>();
  readonly #tools = new Map<string, { at: number; tools: DesignTools }>();
  readonly #deps: DesignCheckDeps;
  #log: ((message: string) => void) | undefined;

  constructor(deps: DesignCheckDeps = {}) {
    this.#deps = deps;
  }

  get setting(): DesignCheckSetting {
    return this.#setting;
  }

  /** Applies the option (and where to log); a different value looks the detector up again. */
  configure(setting: DesignCheckSetting, log?: (message: string) => void): void {
    if (log) this.#log = log;
    if (setting === this.#setting) return;
    this.#setting = setting;
    this.#detector = undefined;
  }

  /** The detector's path, looked up once per setting; undefined when off or not found. */
  detector(): string | undefined {
    if (this.#detector === undefined) {
      const lookup = this.#deps.lookup ?? {
        isExecutable: executable,
        env: process.env,
        home: homedir(),
        platform: process.platform
      };
      this.#detector = findDetector(this.#setting, lookup) ?? null;
      const configured = this.#setting !== 'auto' && this.#setting !== 'off';
      if (configured && this.#detector !== this.#setting) {
        this.#once(
          `designCheck path ${this.#setting} is not an executable file; looking for Impeccable elsewhere`
        );
      }
    }
    return this.#detector ?? undefined;
  }

  /** Whether Impeccable and Craft are installed for agents in `directory` (or for the user). */
  tools(directory: string | undefined): DesignTools {
    const now = this.#now();
    const key = directory ?? '';
    const cached = this.#tools.get(key);
    if (cached && now - cached.at < TOOLS_TTL_MS) return cached.tools;
    const exists = this.#deps.exists ?? existsSync;
    const where = {
      ...(directory ? { directory } : {}),
      home: this.#deps.lookup?.home ?? homedir(),
      exists
    };
    const tools = {
      impeccable: Boolean(findSkill('impeccable', where)) || Boolean(this.detector()),
      craft: Boolean(findSkill('craft', where))
    };
    this.#tools.set(key, { at: now, tools });
    return tools;
  }

  /**
   * Checks the artboards and keeps the results by their keys. Undefined when the check is off, has
   * no detector or failed (logged once per reason): a check never fails the caller.
   */
  async check(
    cwd: string,
    artboards: readonly CheckInput[]
  ): Promise<Map<string, ArtboardCheck> | undefined> {
    const detector = this.detector();
    if (!detector || !artboards.length) return undefined;
    let folder: string | undefined;
    try {
      // A copy of the HTML just written: with the Studio open, the file on disk follows a moment later.
      folder = await realpath(await mkdtemp(path.join(tmpdir(), 'c4a-check-')));
      const files = artboards.map((artboard, index) =>
        path.join(folder as string, `${index + 1}-${safeName(artboard.name)}.html`)
      );
      await Promise.all(files.map((file, index) => writeFile(file, artboards[index]?.html ?? '')));
      const run = this.#deps.run ?? runDetector;
      const result = await run(detector, files, { cwd });
      if (!result.ok) {
        this.#once(`design check skipped: ${result.error}`);
        return undefined;
      }
      const checks = new Map<string, ArtboardCheck>();
      artboards.forEach((artboard, index) => {
        const file = files[index] as string;
        const findings = findingsOf(result.findings, file);
        const check = {
          count: groupFindings(findings).reduce((sum, group) => sum + group.count, 0),
          lines: formatFindings(findings),
          at: this.#now()
        };
        checks.set(artboard.key, check);
        this.#keep(artboard.key, check);
      });
      return checks;
    } catch (error) {
      this.#once(`design check skipped: ${String(error)}`);
      return undefined;
    } finally {
      if (folder) await rm(folder, { recursive: true, force: true }).catch(() => {});
    }
  }

  /** The latest result of an artboard. */
  result(key: string): ArtboardCheck | undefined {
    return this.#results.get(key);
  }

  #keep(key: string, check: ArtboardCheck) {
    this.#results.delete(key);
    this.#results.set(key, check);
    while (this.#results.size > RESULTS_LIMIT) {
      this.#results.delete(this.#results.keys().next().value as string);
    }
  }

  #once(message: string) {
    if (this.#logged.has(message)) return;
    this.#logged.add(message);
    (this.#log ?? this.#deps.log ?? ((line: string) => console.error(`[canvas4agents] ${line}`)))(message);
  }

  #now() {
    return (this.#deps.now ?? Date.now)();
  }
}

/** A file's findings: by its path, else by its name (a detector may print the real path of a link). */
function findingsOf(byFile: ReadonlyMap<string, Finding[]>, file: string): Finding[] {
  const exact = byFile.get(file);
  if (exact) return exact;
  const name = path.basename(file);
  return [...byFile].filter(([other]) => path.basename(other) === name).flatMap(([, list]) => list);
}

function safeName(name: string): string {
  return (
    name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40) || 'artboard'
  );
}

/**
 * The lines a tool result gets for its checked artboards (`label` names each, such as its qualified
 * id): nothing when all are clean, else a header and each artboard's groups.
 */
export function checkReport(checked: readonly { label: string; check: ArtboardCheck }[]): string[] {
  const dirty = checked.filter((entry) => entry.check.count > 0);
  if (!dirty.length) return [];
  const total = dirty.reduce((sum, entry) => sum + entry.check.count, 0);
  const lines = [
    `Design check (Impeccable detect): ${total} finding${total === 1 ? '' : 's'}. Fix them with canvas_apply unless the brief or the user wants it so; line numbers are in the artboard's HTML.`
  ];
  for (const entry of dirty) {
    if (checked.length > 1) lines.push(`${entry.label}:`);
    lines.push(...entry.check.lines.map((line) => `- ${line}`));
  }
  return lines;
}
