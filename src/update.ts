// New versions of the plugin: the check, its cache and the version order are the core's
// (`createUpdateCheck` of @canvas4agents/mcp), pointed at this package. The Studio shows the
// notice and the agent tells the user once; nothing installs itself.
import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { createUpdateCheck, updateText } from '@canvas4agents/mcp';
import type { StudioUpdate } from '@canvas4agents/studio/server';

const NAME = 'opencode-canvas4agents';
const DIST_TAGS = `https://registry.npmjs.org/-/package/${NAME}/dist-tags`;
const CHANGELOG = `https://github.com/joao-cabral/${NAME}/blob/main/CHANGELOG.md`;
/** The saved answer is looked at this often at most; the registry, once a day (the core's limit). */
const LOOK_EVERY_MS = 60 * 60 * 1000;

const STEPS = {
  how: 'Run this, then restart OpenCode (or reload the plugin in Settings > Extensions > Plugins).',
  command: `opencode plugin update ${NAME}`
};

export interface PluginUpdate {
  /** The new version, unless there is none or the user dismissed it. */
  notice(): StudioUpdate | undefined;
  dismiss(version: string): Promise<void>;
  /** What the agent passes on about a new version, once per version. */
  tell(): string | undefined;
}

export interface UpdateOptions {
  readonly current: string;
  /** Where the answer is kept, for every OpenCode of this user. */
  readonly file: string;
  readonly fetch?: typeof fetch;
  readonly now?: () => number;
}

export function pluginUpdate(options: UpdateOptions): PluginUpdate {
  const now = options.now ?? Date.now;
  const ask = options.fetch ?? fetch;
  const core = createUpdateCheck({
    current: options.current,
    steps: STEPS,
    file: options.file,
    now,
    // The core asks for its own package; this plugin's versions are what counts here.
    fetch: ((_url: unknown, init?: RequestInit) => ask(DIST_TAGS, init)) as typeof fetch
  });
  let looked: number | undefined;
  let told: string | undefined;
  const notice = () => {
    // No timer, which a plugin reload would leave behind: the Studio and the tools ask often.
    if (looked === undefined || now() - looked >= LOOK_EVERY_MS) {
      looked = now();
      void core.check();
    }
    const found = core.notice();
    return found ? { ...found, url: CHANGELOG } : undefined;
  };
  return {
    notice,
    dismiss: (version) => core.dismiss(version),
    tell() {
      const found = notice();
      if (!found || found.latest === told) return undefined;
      told = found.latest;
      return updateText(found).replace('canvas4agents', `The ${NAME} plugin`);
    }
  };
}

/** Where the last answer is kept, next to the core's own. */
export function updateFile(env: NodeJS.ProcessEnv = process.env, home = homedir()): string {
  return path.join(env.XDG_CACHE_HOME || path.join(home, '.cache'), 'canvas4agents', `${NAME}.json`);
}

/** Whether this code came from npm: a local checkout has nothing to update. */
export function isInstalled(file: string): boolean {
  return file.replaceAll('\\', '/').includes(`/node_modules/${NAME}/`);
}

/** Whether to look for new versions, from the option, the environment and how it was installed. */
export function checksUpdates(option: boolean, file: string, env: NodeJS.ProcessEnv): boolean {
  return option && isInstalled(file) && !env.NO_UPDATE_NOTIFIER && !env.CI;
}

/** The version of the package at `root`. */
export function versionAt(root: string): string {
  try {
    const manifest = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')) as {
      version?: unknown;
    };
    return typeof manifest.version === 'string' ? manifest.version : '0.0.0';
  } catch {
    return '0.0.0';
  }
}
