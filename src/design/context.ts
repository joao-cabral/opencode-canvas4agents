// The project's design brief: DESIGN.md (the design system and decisions, as Craft's setup and
// Impeccable's `document` write it) and PRODUCT.md (Impeccable's product context), at the project
// root. Tools return a short summary so the agent follows the brief instead of inventing a style.
// No host APIs here: reading goes through `read`.
import { readFile } from 'node:fs/promises';
import path from 'node:path';

export const BRIEF_FILES = ['DESIGN.md', 'PRODUCT.md'] as const;
/** Characters of a brief's summary at most. */
export const SUMMARY_LIMIT = 2400;
/** Largest brief read, in bytes; the rest is ignored. */
const READ_LIMIT = 512 * 1024;

/** Sections whose text the summary keeps first: tokens and visual rules. */
const KEY_SECTIONS =
  /colou?r|token|typograph|font|brand|palette|theme|spacing|layout|shape|radius|mood|constraint|do'?s/i;

export interface BriefSummary {
  /** Absolute path. */
  readonly path: string;
  readonly bytes: number;
  /** The `##` headings in order. */
  readonly sections: readonly string[];
  /** The frontmatter (machine-readable tokens) and the key sections, capped. */
  readonly summary: string;
  readonly truncated: boolean;
}

export interface DesignContext {
  readonly design?: BriefSummary;
  readonly product?: BriefSummary;
}

/** Reads DESIGN.md and PRODUCT.md at `directory`, either may be missing. */
export async function findDesignContext(
  directory: string,
  read: (file: string) => Promise<string | undefined> = readText
): Promise<DesignContext> {
  const [design, product] = await Promise.all(
    BRIEF_FILES.map(async (name) => {
      const file = path.join(directory, name);
      const text = await read(file);
      return text === undefined ? undefined : summarizeBrief(file, text);
    })
  );
  return { ...(design ? { design } : {}), ...(product ? { product } : {}) };
}

async function readText(file: string): Promise<string | undefined> {
  try {
    const text = await readFile(file, 'utf8');
    return text.length > READ_LIMIT ? text.slice(0, READ_LIMIT) : text;
  } catch {
    return undefined;
  }
}

/**
 * A brief's summary: its YAML frontmatter (tokens in the DESIGN.md format), then the sections that
 * hold visual rules, then the rest, until `limit` characters.
 */
export function summarizeBrief(file: string, text: string, limit = SUMMARY_LIMIT): BriefSummary {
  const normalized = text.replace(/\r\n/g, '\n');
  const front = /^---\n([\s\S]*?)\n---\n?/.exec(normalized);
  const body = front ? normalized.slice(front[0].length) : normalized;
  const parts = body.split(/^(?=## )/m);
  const intro = parts[0]?.startsWith('## ') ? '' : (parts.shift() ?? '');
  const sections = parts.map((part) => ({
    heading: (part.split('\n')[0] ?? '').replace(/^##\s*/, '').trim(),
    text: part.trim()
  }));
  const ordered = [
    ...(front ? [`---\n${front[1]}\n---`] : []),
    intro.trim(),
    ...sections.filter((section) => KEY_SECTIONS.test(section.heading)).map((section) => section.text),
    ...sections.filter((section) => !KEY_SECTIONS.test(section.heading)).map((section) => section.text)
  ].filter(Boolean);
  let summary = '';
  let truncated = false;
  for (const piece of ordered) {
    const next = summary ? `${summary}\n\n${piece}` : piece;
    if (next.length > limit) {
      truncated = true;
      const room = limit - summary.length - 3;
      if (room > 80) summary = `${summary ? `${summary}\n\n` : ''}${piece.slice(0, room - 1)}…`;
      break;
    }
    summary = next;
  }
  return {
    path: file,
    bytes: Buffer.byteLength(text),
    sections: sections.map((section) => section.heading).filter(Boolean),
    summary,
    truncated
  };
}

/** What a tool says about the brief in one or two lines. */
export function briefLine(context: DesignContext): string {
  if (context.design) {
    return `Follow the project's design brief ${context.design.path}${context.product ? ` and ${context.product.path}` : ''}: its tokens, components and rules beat your own taste.`;
  }
  return 'This project has no DESIGN.md at its root: do not invent a style. Suggest setting one up first (the craft-setup skill, or impeccable init then impeccable document, when installed), or ask the user for the brand.';
}
