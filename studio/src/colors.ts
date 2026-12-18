// Colors for the in-page color picker (color-picker.tsx). No DOM here, so it can be tested in Node.

/** Swatches offered on every page: greys, then one of each hue. */
export const PALETTE = [
  '#000000',
  '#374151',
  '#6b7280',
  '#d1d5db',
  '#f3f4f6',
  '#ffffff',
  '#ef4444',
  '#f97316',
  '#f59e0b',
  '#eab308',
  '#22c55e',
  '#10b981',
  '#14b8a6',
  '#06b6d4',
  '#3b82f6',
  '#6366f1',
  '#8b5cf6',
  '#a855f7',
  '#ec4899',
  '#f43f5e'
] as const;

/** Colors of the page listed at most. */
export const MAX_PAGE_COLORS = 16;

const BARE_HEX = /^(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

/**
 * What the user typed, as the color field accepts it: "ff0000" or "f00" without the "#" (which
 * canvas4agents' field drops without a word) gets it.
 */
export function typedColor(text: string): string {
  const value = text.trim();
  return BARE_HEX.test(value) ? `#${value.toLowerCase()}` : value;
}

/** "#abc", "#aabbcc", "#aabbccdd" or "rgb(…)"/"rgba(…)" as lowercase "#rrggbb" (or "#rrggbbaa"). */
export function normalizeColor(value: string): string | undefined {
  const text = value.trim().toLowerCase();
  const hex = /^#([0-9a-f]{3,8})$/.exec(text)?.[1];
  if (hex) {
    if (hex.length === 3 || hex.length === 4) return `#${[...hex].map((digit) => digit + digit).join('')}`;
    if (hex.length === 6 || hex.length === 8) return `#${hex}`;
    return undefined;
  }
  const rgb = /^rgba?\(\s*(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/.exec(text);
  if (!rgb) return undefined;
  const channels = rgb.slice(1, 4).map(Number);
  if (channels.some((channel) => channel > 255)) return undefined;
  const out = `#${channels.map((channel) => channel.toString(16).padStart(2, '0')).join('')}`;
  const alphaText = rgb[4];
  if (alphaText === undefined) return out;
  const alpha = alphaText.endsWith('%') ? Number.parseFloat(alphaText) / 100 : Number.parseFloat(alphaText);
  if (!Number.isFinite(alpha) || alpha >= 1) return out;
  return `${out}${Math.round(Math.max(0, alpha) * 255)
    .toString(16)
    .padStart(2, '0')}`;
}

export type PageColors = {
  /** `:root` variables whose value is a color, as `[name, value]`. */
  variables: [string, string][];
  /** Literal colors the page's HTML uses (hex and rgb), normalized, without the variables' ones. */
  literals: string[];
};

/** The colors a page already uses: its color variables, then the literal colors in its HTML. */
export function pageColors(html: string, rootVariables: Record<string, string>): PageColors {
  const variables = Object.entries(rootVariables).filter(([, value]) => normalizeColor(value));
  const taken = new Set(variables.map(([, value]) => normalizeColor(value)));
  const literals: string[] = [];
  // Not "&#123;" (an entity) or "id#abc".
  for (const match of html.matchAll(/(?<![&\w])#[0-9a-f]{3,8}\b|rgba?\([^()]*\)/gi)) {
    const color = normalizeColor(match[0]);
    if (!color || taken.has(color)) continue;
    taken.add(color);
    literals.push(color);
    if (variables.length + literals.length >= MAX_PAGE_COLORS) break;
  }
  return { variables: variables.slice(0, MAX_PAGE_COLORS), literals };
}
