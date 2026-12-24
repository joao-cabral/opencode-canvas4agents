import type { DesignCheckSetting } from './design/detector.js';

/** The plugin's options, from its entry in opencode.json(c). */
export interface Options {
  /**
   * Folder, relative to the session's folder, where the canvas is kept. Without it, the core's
   * place: this computer's folder, or the project's when it has a canvas there already.
   */
  readonly designs?: string;
  /**
   * Proposals the agent makes for a new screen or a significant visual change: 2 (variations the
   * user picks from with "Keep this") or 1 (a single design).
   */
  readonly proposals: 1 | 2;
  /**
   * The design check after canvas_create and canvas_apply: `auto` runs the core's own rules, and
   * Impeccable's detector when it is installed; `off` runs neither; a path names the detector.
   */
  readonly designCheck: DesignCheckSetting;
  /** Whether to ask npm, once a day, for a newer version of the plugin. */
  readonly updateCheck: boolean;
}

/** Where the plugin kept every canvas before 0.1.4: one found there stays there. */
export const EARLIER_DESIGNS = '.opencode/designs';

export const DEFAULTS: Options = {
  proposals: 2,
  designCheck: 'auto',
  updateCheck: true
};

/**
 * Reads the options, keeping the default for each invalid one and saying why. An invalid option
 * never stops the plugin, so a typo cannot take OpenCode down with it.
 */
export function parseOptions(raw: unknown): { options: Options; warnings: string[] } {
  const warnings: string[] = [];
  const input = raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  if (raw !== undefined && (raw === null || typeof raw !== 'object')) {
    warnings.push('options must be an object; using the defaults');
  }

  let designs: string | undefined;
  if (input.designs !== undefined) {
    const value = input.designs;
    if (typeof value === 'string' && value.trim() !== '' && !isEscaping(value)) designs = value.trim();
    else warnings.push('designs must be a relative folder inside the project; using the default place');
  }

  let proposals = DEFAULTS.proposals;
  if (input.proposals !== undefined) {
    if (input.proposals === 1 || input.proposals === 2) proposals = input.proposals;
    else warnings.push(`proposals must be 1 or 2; using ${DEFAULTS.proposals}`);
  }

  let designCheck = DEFAULTS.designCheck;
  if (input.designCheck !== undefined) {
    const value = typeof input.designCheck === 'string' ? input.designCheck.trim() : undefined;
    if (value === 'auto' || value === 'off' || (value && isAbsolutePath(value))) designCheck = value;
    else {
      warnings.push(
        `designCheck must be "auto", "off" or an absolute path to the detector; using ${DEFAULTS.designCheck}`
      );
    }
  }

  let updateCheck = DEFAULTS.updateCheck;
  if (input.updateCheck !== undefined) {
    if (typeof input.updateCheck === 'boolean') updateCheck = input.updateCheck;
    else warnings.push(`updateCheck must be true or false; using ${DEFAULTS.updateCheck}`);
  }

  for (const key of Object.keys(input)) {
    if (key !== 'designs' && !(key in DEFAULTS)) warnings.push(`unknown option ${key} is ignored`);
  }
  return { options: { ...(designs ? { designs } : {}), proposals, designCheck, updateCheck }, warnings };
}

/** Absolute paths and paths that climb out of the project. */
function isEscaping(value: string): boolean {
  const normalized = value.replaceAll('\\', '/');
  return normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized) || normalized.split('/').includes('..');
}

/** `/x`, `~/x` or `C:\x`. */
function isAbsolutePath(value: string): boolean {
  return value.startsWith('/') || value.startsWith('~/') || /^[A-Za-z]:[\\/]/.test(value);
}
