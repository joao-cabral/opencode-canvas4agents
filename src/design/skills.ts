// Agent skills this package works with when the user has them (it never installs them): Craft
// (design workflow, writes DESIGN.md) and Impeccable (design commands and the detector). And the
// skill this package ships, read from its SKILL.md. No host APIs here.
import { readFile } from 'node:fs/promises';
import path from 'node:path';

/** Skill folders searched, relative to the project folder and then to the home folder. */
export const PROJECT_SKILL_DIRS = ['.agents/skills', '.opencode/skills', '.claude/skills'] as const;
export const HOME_SKILL_DIRS = ['.agents/skills', '.config/opencode/skills', '.claude/skills'] as const;

/** The SKILL.md of an installed skill `name`, in the project's skill folders first, else undefined. */
export function findSkill(
  name: string,
  where: { directory?: string; home: string; exists: (file: string) => boolean }
): string | undefined {
  const roots = [
    ...(where.directory ? PROJECT_SKILL_DIRS.map((dir) => path.join(where.directory as string, dir)) : []),
    ...(where.home ? HOME_SKILL_DIRS.map((dir) => path.join(where.home, dir)) : [])
  ];
  for (const root of roots) {
    const file = path.join(root, name, 'SKILL.md');
    if (where.exists(file)) return file;
  }
  return undefined;
}

export interface SkillFile {
  readonly name: string;
  readonly description: string;
  /** Absolute path of SKILL.md. */
  readonly path: string;
  /** The body after the frontmatter, with `{{SKILL_DIR}}` replaced by the skill's folder. */
  readonly content: string;
}

/** Reads a SKILL.md: `name` and `description` from its frontmatter, and its body. */
export function parseSkill(file: string, text: string): SkillFile {
  const normalized = text.replace(/\r\n/g, '\n');
  const front = /^---\n([\s\S]*?)\n---\n?/.exec(normalized);
  if (!front) throw new Error(`${file} has no frontmatter`);
  const field = (key: string) => {
    const match = new RegExp(`^${key}:\\s*(.+)$`, 'm').exec(front[1] ?? '');
    return match?.[1]?.trim().replace(/^(['"])(.*)\1$/, '$2');
  };
  const name = field('name');
  const description = field('description');
  if (!name || !description) throw new Error(`${file} needs a name and a description`);
  const body = normalized.slice(front[0].length).trim();
  return { name, description, path: file, content: body.replaceAll('{{SKILL_DIR}}', path.dirname(file)) };
}

export async function loadSkill(file: string): Promise<SkillFile> {
  return parseSkill(file, await readFile(file, 'utf8'));
}
