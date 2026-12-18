// What a tooltip says and where it goes (tooltip.ts), without the DOM, so tests can load it.

export type TooltipSource = {
  /** `data-tooltip`: the Studio's own text. */
  tooltip?: string | null;
  /** `data-tooltip-keys`: its shortcut, in Mac symbols (⌘ ⇧ ⌥). */
  keys?: string | null;
  /** `title` (or the title the tooltip took away while it shows). */
  title?: string | null;
  ariaLabel?: string | null;
  /** The element shows text of its own: its `aria-label` alone repeats it. */
  hasText?: boolean;
};

export type TooltipContent = { text: string; keys?: string };

/** A trailing "(…)" that is a shortcut: a key with its modifiers ("⇧⌘Z", "Esc"), or a key then words ("H, or hold Space"). */
const SHORTCUT = /^(.*?)\s*\(([^()]*)\)$/;
function isShortcut(inner: string): boolean {
  return /^[⌘⇧⌥⌃]*[^\s⌘⇧⌥⌃]{1,3}$/.test(inner) || /^[A-Z0-9], /.test(inner);
}

/**
 * The text of an element's tooltip: `data-tooltip`, else its `title`, else the `aria-label` of
 * an element without text of its own (an icon button). canvas4agents writes shortcuts at the end
 * of its labels ("Undo (⌘Z)"): they become the tooltip's keys.
 */
export function tooltipContent(source: TooltipSource): TooltipContent | undefined {
  const own = source.tooltip?.trim();
  if (own) return source.keys?.trim() ? { text: own, keys: source.keys.trim() } : { text: own };
  const text = source.title?.trim() || (source.hasText ? '' : source.ariaLabel?.trim()) || '';
  if (!text) return undefined;
  const match = SHORTCUT.exec(text);
  if (match?.[1] && match[2] && isShortcut(match[2])) return { text: match[1], keys: match[2] };
  return { text };
}

/** Mac symbols as written on this platform: "⇧⌘Z" is "Ctrl+Shift+Z" elsewhere. */
export function formatKeys(keys: string, mac: boolean): string {
  if (mac) return keys;
  return keys.replace(/[⌃⌥⇧⌘]+(?=\S)/g, (mods) => {
    const names: string[] = [];
    if (mods.includes('⌘') || mods.includes('⌃')) names.push('Ctrl');
    if (mods.includes('⌥')) names.push('Alt');
    if (mods.includes('⇧')) names.push('Shift');
    return `${names.join('+')}+`;
  });
}

export type Rect = { left: number; top: number; width: number; height: number };

/** Space between the element and its tooltip, and between the tooltip and the window's edges. */
export const TOOLTIP_GAP = 6;
const EDGE = 4;

/**
 * Above the element, centered, or below it when there is no room above; kept inside the window.
 */
export function placeTooltip(
  anchor: Rect,
  size: { width: number; height: number },
  view: { width: number; height: number }
): { left: number; top: number; side: 'top' | 'bottom' } {
  const above = anchor.top - TOOLTIP_GAP - size.height;
  const below = anchor.top + anchor.height + TOOLTIP_GAP;
  const side = above >= EDGE || below + size.height > view.height - EDGE ? 'top' : 'bottom';
  const centered = anchor.left + anchor.width / 2 - size.width / 2;
  const left = Math.max(EDGE, Math.min(centered, view.width - size.width - EDGE));
  return { left: Math.round(left), top: Math.round(side === 'top' ? Math.max(EDGE, above) : below), side };
}
