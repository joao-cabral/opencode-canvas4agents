/** The plugin's options, from its entry in opencode.json(c). */
export interface Options {
  /** Folder, relative to the session's folder, where boards are written. */
  readonly designs: string;
}

export const DEFAULTS: Options = { designs: '.opencode/designs' };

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

  let designs = DEFAULTS.designs;
  if (input.designs !== undefined) {
    const value = input.designs;
    if (typeof value === 'string' && value.trim() !== '' && !isEscaping(value)) designs = value.trim();
    else warnings.push(`designs must be a relative folder inside the project; using ${DEFAULTS.designs}`);
  }

  for (const key of Object.keys(input)) {
    if (!(key in DEFAULTS)) warnings.push(`unknown option ${key} is ignored`);
  }
  return { options: { designs }, warnings };
}

/** Absolute paths and paths that climb out of the project. */
function isEscaping(value: string): boolean {
  const normalized = value.replaceAll('\\', '/');
  return normalized.startsWith('/') || /^[A-Za-z]:/.test(normalized) || normalized.split('/').includes('..');
}
