import { readFileSync } from 'node:fs';

/**
 * Highest OpenCode release CI verified. CI runs every suite against the pinned `@opencode/*`
 * packages and the CLI of the same version, so the pin is the tested version by definition.
 * Reading it from package.json means a dependency bump that passes CI raises this too.
 */
export const TESTED_UP_TO: string = pinnedVersion();

/**
 * Whether a host version is newer than {@link TESTED_UP_TO} by minor or major. Patch releases
 * count as tested, and so does a version that is not `major.minor.patch` (builds from source
 * report `local`).
 */
export function isUntested(version: string, tested: string = TESTED_UP_TO): boolean {
  const host = parse(version);
  const known = parse(tested);
  if (host === undefined || known === undefined) return false;
  if (host.major !== known.major) return host.major > known.major;
  return host.minor > known.minor;
}

function parse(version: string): { major: number; minor: number } | undefined {
  const match = /^v?(\d+)\.(\d+)\.\d+(?:[-+].*)?$/.exec(version.trim());
  if (!match) return undefined;
  return { major: Number(match[1]), minor: Number(match[2]) };
}

function pinnedVersion(): string {
  // dist/host/compat.js and src/host/compat.ts both sit two levels below the package root.
  const manifest = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8'));
  return manifest.dependencies['@opencode/plugin'];
}
