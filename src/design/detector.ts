// The design check: runs an external UI anti-pattern detector (Impeccable's `detect` command, an
// optional tool this package never installs) on artboard HTML and turns its JSON into a short list
// the agent can act on. No host APIs here: the lookup takes its file system and environment as
// arguments, and the runner takes its spawn, so other hosts can reuse it.
import { spawn as nodeSpawn } from 'node:child_process';
import path from 'node:path';

/** `auto` looks the detector up, `off` never runs it, anything else is the detector's path. */
export type DesignCheckSetting = 'auto' | 'off' | (string & {});

/** One finding as `detect --json` prints it. */
export interface Finding {
  readonly antipattern: string;
  readonly name: string;
  readonly severity: string;
  readonly category?: string;
  readonly file?: string;
  readonly line?: number;
  readonly snippet?: string;
}

/** What the lookup may touch: whether a file is executable, the environment, the home folder. */
export interface LookupDeps {
  readonly isExecutable: (file: string) => boolean;
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly home: string;
  readonly platform: NodeJS.Platform;
}

/** The launcher of a skill installed for every agent (`~/.agents/skills/impeccable`). */
export const HOME_LAUNCHER = ['.agents', 'skills', 'impeccable', 'scripts', 'impeccable'] as const;

/** How long one detector run may take before it is killed, in ms. */
export const DETECT_TIMEOUT_MS = 3000;
/** Groups of findings listed per artboard at most. */
export const FINDINGS_LIMIT = 8;
/** Largest detector output read, in bytes. */
const OUTPUT_LIMIT = 4 * 1024 * 1024;
const SNIPPET_LIMIT = 120;
const LINES_LISTED = 5;

/**
 * The detector to run for `setting`, in order: the configured path, the launcher of the skill in
 * the home folder, `impeccable` on PATH. Undefined when it is off or found nowhere. A configured
 * path that is not executable is skipped (and reported by the caller), not fatal.
 */
export function findDetector(setting: DesignCheckSetting, deps: LookupDeps): string | undefined {
  if (setting === 'off') return undefined;
  const candidates: string[] = [];
  if (setting !== 'auto') candidates.push(expandHome(setting, deps.home));
  // The launcher is a shell script; Windows runs it only through its own .cmd and a shell.
  if (deps.platform !== 'win32' && deps.home) candidates.push(path.join(deps.home, ...HOME_LAUNCHER));
  const names = deps.platform === 'win32' ? ['impeccable.exe'] : ['impeccable'];
  for (const folder of (deps.env.PATH ?? deps.env.Path ?? '').split(path.delimiter)) {
    if (folder) for (const name of names) candidates.push(path.join(folder, name));
  }
  return candidates.find((candidate) => deps.isExecutable(candidate));
}

function expandHome(file: string, home: string): string {
  return file === '~' || file.startsWith('~/') ? path.join(home, file.slice(1)) : file;
}

/** The findings of `detect --json` output; throws when it is not that. */
export function parseFindings(stdout: string): Finding[] {
  const parsed: unknown = JSON.parse(stdout.trim() || '[]');
  const list = Array.isArray(parsed)
    ? parsed
    : Array.isArray((parsed as { findings?: unknown })?.findings)
      ? (parsed as { findings: unknown[] }).findings
      : undefined;
  if (!list) throw new Error('the detector did not print a JSON list');
  return list.flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const entry = item as Record<string, unknown>;
    if (typeof entry.antipattern !== 'string' || !entry.antipattern) return [];
    return [
      {
        antipattern: entry.antipattern,
        name: typeof entry.name === 'string' && entry.name ? entry.name : entry.antipattern,
        severity: typeof entry.severity === 'string' && entry.severity ? entry.severity : 'warning',
        ...(typeof entry.category === 'string' ? { category: entry.category } : {}),
        ...(typeof entry.file === 'string' ? { file: entry.file } : {}),
        ...(typeof entry.line === 'number' && Number.isFinite(entry.line) ? { line: entry.line } : {}),
        ...(typeof entry.snippet === 'string' ? { snippet: entry.snippet } : {})
      }
    ];
  });
}

/** Drops findings that repeat another's rule, line and snippet. */
export function dedupe(findings: readonly Finding[]): Finding[] {
  const seen = new Set<string>();
  return findings.filter((finding) => {
    const key = `${finding.antipattern}\0${finding.line ?? ''}\0${finding.snippet ?? ''}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

const SEVERITY_ORDER = ['error', 'critical', 'high', 'warning', 'medium', 'low', 'info', 'advisory'];
const rank = (severity: string) => {
  const index = SEVERITY_ORDER.indexOf(severity.toLowerCase());
  return index < 0 ? SEVERITY_ORDER.length : index;
};

/** One rule's findings, as listed to the agent. */
export interface FindingGroup {
  readonly antipattern: string;
  readonly name: string;
  readonly severity: string;
  readonly count: number;
  readonly lines: readonly number[];
  readonly snippet?: string;
}

/** Findings grouped by rule, most severe and most frequent first. */
export function groupFindings(findings: readonly Finding[]): FindingGroup[] {
  const groups = new Map<string, { first: Finding; count: number; lines: Set<number>; severity: string }>();
  for (const finding of dedupe(findings)) {
    const group = groups.get(finding.antipattern);
    if (!group) {
      groups.set(finding.antipattern, {
        first: finding,
        count: 1,
        lines: new Set(finding.line ? [finding.line] : []),
        severity: finding.severity
      });
      continue;
    }
    group.count++;
    if (finding.line) group.lines.add(finding.line);
    if (rank(finding.severity) < rank(group.severity)) group.severity = finding.severity;
  }
  return [...groups.values()]
    .map(({ first, count, lines, severity }) => ({
      antipattern: first.antipattern,
      name: first.name,
      severity,
      count,
      lines: [...lines].sort((a, b) => a - b),
      ...(first.snippet ? { snippet: trim(first.snippet) } : {})
    }))
    .sort((a, b) => rank(a.severity) - rank(b.severity) || b.count - a.count);
}

function trim(text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > SNIPPET_LIMIT ? `${flat.slice(0, SNIPPET_LIMIT - 1)}…` : flat;
}

/** One line per group: severity, name, rule, count, lines and an example. */
export function formatGroup(group: FindingGroup): string {
  const shown = group.lines.slice(0, LINES_LISTED);
  const lines = shown.length
    ? `, line${shown.length === 1 ? '' : 's'} ${shown.join(', ')}${group.lines.length > shown.length ? '…' : ''}`
    : '';
  const count = group.count > 1 ? ` ×${group.count}` : '';
  return `[${group.severity}] ${group.name} (${group.antipattern})${count}${lines}${group.snippet ? `: ${group.snippet}` : ''}`;
}

/** The lines listed for an artboard's findings: at most `limit` groups, then how many more. */
export function formatFindings(findings: readonly Finding[], limit = FINDINGS_LIMIT): string[] {
  const groups = groupFindings(findings);
  const lines = groups.slice(0, limit).map(formatGroup);
  if (groups.length > limit) lines.push(`…and ${groups.length - limit} more kinds`);
  return lines;
}

/** How a run ended: findings per file (absolute path), or why it gave none. */
export type DetectResult =
  | { readonly ok: true; readonly findings: ReadonlyMap<string, Finding[]> }
  | { readonly ok: false; readonly error: string };

export interface RunOptions {
  /** Folder to run in: the project, so the detector reads its DESIGN.md and config. */
  readonly cwd: string;
  readonly timeoutMs?: number;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly spawn?: typeof nodeSpawn;
}

/**
 * Runs `<detector> detect <files…> --json` and returns the findings by file. Exit 0 means none and 2
 * means some (both print JSON); anything else, bad JSON or the timeout is an error. The process is
 * killed (with its group on POSIX) at the timeout. `IMPECCABLE_LAUNCHER_PROBE` keeps the skill's
 * launcher from downloading its engine: this check never installs anything.
 */
export function runDetector(
  detector: string,
  files: readonly string[],
  options: RunOptions
): Promise<DetectResult> {
  const spawn = options.spawn ?? nodeSpawn;
  const timeoutMs = options.timeoutMs ?? DETECT_TIMEOUT_MS;
  return new Promise((resolve) => {
    let settled = false;
    const done = (result: DetectResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    let child: ReturnType<typeof nodeSpawn>;
    try {
      child = spawn(detector, ['detect', ...files, '--json'], {
        cwd: options.cwd,
        env: { ...(options.env ?? process.env), IMPECCABLE_LAUNCHER_PROBE: '1' },
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: process.platform !== 'win32',
        windowsHide: true
      });
    } catch (error) {
      resolve({ ok: false, error: String(error) });
      return;
    }
    const kill = () => {
      try {
        if (child.pid && process.platform !== 'win32') process.kill(-child.pid, 'SIGKILL');
        else child.kill('SIGKILL');
      } catch {
        child.kill('SIGKILL');
      }
    };
    const timer = setTimeout(() => {
      kill();
      done({ ok: false, error: `the detector took longer than ${timeoutMs} ms` });
    }, timeoutMs);
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (chunk: Buffer) => {
      stdout += chunk.toString('utf8');
      if (stdout.length > OUTPUT_LIMIT) {
        kill();
        done({ ok: false, error: 'the detector printed too much' });
      }
    });
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < 2000) stderr += chunk.toString('utf8');
    });
    child.on('error', (error) => done({ ok: false, error: String(error) }));
    child.on('close', (code) => {
      if (code !== 0 && code !== 2) {
        const reason = stderr.trim().split('\n').at(-1) ?? '';
        done({ ok: false, error: `the detector exited with ${code}${reason ? `: ${reason}` : ''}` });
        return;
      }
      try {
        const byFile = new Map<string, Finding[]>();
        for (const finding of parseFindings(stdout)) {
          const file = finding.file ? path.resolve(options.cwd, finding.file) : (files[0] ?? '');
          const list = byFile.get(file) ?? [];
          list.push(finding);
          byFile.set(file, list);
        }
        done({ ok: true, findings: byFile });
      } catch (error) {
        done({
          ok: false,
          error: `bad detector output: ${error instanceof Error ? error.message : String(error)}`
        });
      }
    });
  });
}
