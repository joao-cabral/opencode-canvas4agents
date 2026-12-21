// A zoom key may reach the canvas twice: as a page zoom step the core's shell undid (the app's
// browser surface zoomed the page) and as the window command's message (gui/host.js STUDIO_KEYS).
// The first to come within `SAME_KEY_MS` zooms the canvas; the other is dropped. No DOM here, so
// tests can load it.

/** A key the page itself handled this recently is not handled again when its message comes. */
export const SAME_KEY_MS = 400;

/** The key each window message stands for, as `KeyboardEvent.code` with its modifiers. */
export const MESSAGE_KEYS: Readonly<Record<string, string>> = {
  'zoom:in': 'mod+Equal',
  'zoom:out': 'mod+Minus',
  'zoom:reset': 'mod+Digit0',
  'zoom:fit': 'shift+Digit1',
  'view:toggle': 'shift+Digit2'
};

/** A key as `MESSAGE_KEYS` names it. */
export function chord(event: {
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  code: string;
}): string {
  return `${event.metaKey || event.ctrlKey ? 'mod+' : ''}${event.shiftKey ? 'shift+' : ''}${event.code}`;
}

export type ZoomSource = 'page' | 'message';

/** Who zoomed the canvas last, and when. */
export function zoomClaims() {
  let last: { source?: ZoomSource; at: number } = { at: Number.NEGATIVE_INFINITY };
  /** Whether `source` may zoom the canvas now: not within `SAME_KEY_MS` of the other source. */
  return (source: ZoomSource, now: number): boolean => {
    if (last.source && last.source !== source && now - last.at < SAME_KEY_MS) return false;
    last = { source, at: now };
    return true;
  };
}

/** The keys the page handled, so the window's message for the same key is dropped. */
export function handledKeys() {
  const handled = new Map<string, number>();
  return {
    handled(key: string, now: number) {
      handled.set(key, now);
    },
    /** Whether the message `type:action` stands for a key the page handled within `SAME_KEY_MS`. */
    seen(type: string, action: unknown, now: number): boolean {
      const key = typeof action === 'string' ? MESSAGE_KEYS[`${type}:${action}`] : undefined;
      return key !== undefined && now - (handled.get(key) ?? Number.NEGATIVE_INFINITY) < SAME_KEY_MS;
    }
  };
}
