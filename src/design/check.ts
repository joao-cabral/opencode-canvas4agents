// The design check of written artboards, once per process: runs the detector on the HTML just
// written and returns its findings as the core's `DesignFinding` (the core places them on elements,
// lists them in the tool result and keeps the latest for the Studio). No host APIs here.
import { accessSync, constants, existsSync, statSync } from 'node:fs';
import { mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import type { CheckedArtboard, DesignFinding, DesignSeverity } from 'canvas4agents/agent';
import {
  type DesignCheckSetting,
  type DetectResult,
  dedupe,
  type Finding,
  findDetector,
  type LookupDeps,
  type RunOptions,
  runDetector
} from './detector.js';
import { findSkill } from './skills.js';

/** The design skills found for a project folder. */
export interface DesignTools {
  readonly impeccable: boolean;
  readonly craft: boolean;
}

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
   * The findings on the artboards just written. Undefined when the check is off, has no detector
   * or failed (logged once per reason): a check never fails the caller.
   */
  async check(cwd: string, artboards: readonly CheckedArtboard[]): Promise<DesignFinding[] | undefined> {
    const detector = this.detector();
    if (!detector || !artboards.length) return undefined;
    let folder: string | undefined;
    try {
      // A copy of the HTML just written: with the Studio open, the file on disk follows a moment later.
      folder = await realpath(await mkdtemp(path.join(tmpdir(), 'c4a-check-')));
      const files = artboards.map((artboard, index) =>
        path.join(folder as string, `${index + 1}-${safeName(artboard.id)}.html`)
      );
      await Promise.all(files.map((file, index) => writeFile(file, artboards[index]?.html ?? '')));
      const run = this.#deps.run ?? runDetector;
      const result = await run(detector, files, { cwd });
      if (!result.ok) {
        this.#once(`design check skipped: ${result.error}`);
        return undefined;
      }
      return artboards.flatMap((artboard, index) =>
        designFindings(findingsOf(result.findings, files[index] as string), artboard.file.slug, artboard.id)
      );
    } catch (error) {
      this.#once(`design check skipped: ${String(error)}`);
      return undefined;
    } finally {
      if (folder) await rm(folder, { recursive: true, force: true }).catch(() => {});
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

const SEVERITIES: Record<string, DesignSeverity> = {
  error: 'error',
  critical: 'error',
  high: 'error',
  warning: 'warning',
  medium: 'warning',
  low: 'info',
  info: 'info',
  advisory: 'info'
};
const RANK: Record<DesignSeverity, number> = { error: 0, warning: 1, info: 2 };
const SNIPPET_LIMIT = 120;

/** The detector's findings on one artboard as the core takes them, most severe first. */
export function designFindings(
  findings: readonly Finding[],
  file: string,
  artboard: string
): DesignFinding[] {
  return dedupe(findings)
    .map((finding): DesignFinding => {
      const snippet = finding.snippet?.replace(/\s+/g, ' ').trim();
      return {
        file,
        artboard,
        rule: finding.antipattern,
        severity: SEVERITIES[finding.severity.toLowerCase()] ?? 'warning',
        message: snippet
          ? `${finding.name}: ${snippet.length > SNIPPET_LIMIT ? `${snippet.slice(0, SNIPPET_LIMIT - 1)}…` : snippet}`
          : finding.name,
        ...(finding.line ? { line: finding.line } : {})
      };
    })
    .sort((a, b) => RANK[a.severity] - RANK[b.severity]);
}
