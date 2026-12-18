// Messages from the studio to the OpenCode window (gui/init.js, gui/notes.js).

declare global {
  interface Window {
    opencode?: { postMessage?: (payload: unknown) => void };
  }
}

export type StudioMessage =
  | { type: 'activity' }
  /** Asks the window for its panel's size (page-zoom.ts). */
  | { type: 'hello' }
  | { type: 'typing'; on: boolean }
  | {
      type: 'element';
      canvas: string;
      file: string;
      artboard: string;
      name: string;
      nodeId: string;
      tag: string;
      selector: string;
      html: string;
    }
  | { type: 'artboard'; canvas: string; file: string; artboard: string; name: string }
  /**
   * The selected element changed (`artboard: null` once nothing is): the window offers it as an
   * `@` mention and in "Add canvas context" (gui/mentions.js). Never a note by itself.
   */
  | {
      type: 'selection';
      /** The project's key, so the window matches it with its index. */
      project: string;
      canvas: string;
      file: string;
      artboard: string | null;
      name: string;
      nodeId: string;
      tag: string;
      selector: string;
      html: string;
    }
  /** The project's files or artboards changed: the window reads its index again. */
  | { type: 'files'; project: string }
  /** "Keep this": the proposal kept, and the names of the ones deleted (keep-proposal.tsx). */
  | {
      type: 'choice';
      canvas: string;
      file: string;
      artboard: string;
      name: string;
      group: string;
      removed: string[];
    }
  | {
      type: 'comment';
      canvas: string;
      file: string;
      artboard: string;
      name: string;
      commentId: string;
      nodeId: string;
      tag: string;
      text: string;
      message: string;
    }
  /**
   * The Design menu or the design-check badge (design-menu.tsx): a design pass on the artboard,
   * as "/impeccable <command>" when Impeccable is installed, or a fix of its `findings`.
   */
  | {
      type: 'design';
      command: 'polish' | 'critique' | 'audit' | 'bolder' | 'quieter' | 'fix';
      impeccable: boolean;
      canvas: string;
      file: string;
      artboard: string;
      name: string;
      findings?: string[];
    };

/**
 * OpenCode Desktop injects `window.opencode` once its web engine has started, which can be after
 * this page's scripts ran, so it is checked on every send. Without it (or in a plain browser),
 * the plugin's server queues the message for the window. The Studio runs in the shell's iframe
 * (page-zoom.ts), and the host injects it in the top document.
 */
export async function post(message: StudioMessage): Promise<boolean> {
  let host: Window['opencode'];
  try {
    host = window.opencode ?? window.top?.opencode;
  } catch {}
  if (typeof host?.postMessage === 'function') {
    host.postMessage(message);
    return true;
  }
  const res = await fetch('/api/message', { method: 'POST', body: JSON.stringify(message) });
  return res.ok;
}

/** Activity messages at most this often. */
export const ACTIVITY_INTERVAL_MS = 100;

let lastActivity = 0;

/**
 * Tells the window the user is interacting, so it redraws the studio every frame for a moment
 * (gui/host.js, ACTIVE_SECONDS). The host does not redraw an embed on its own.
 */
export function activity(force = false): void {
  const now = performance.now();
  if (!force && now - lastActivity < ACTIVITY_INTERVAL_MS) return;
  lastActivity = now;
  void post({ type: 'activity' }).catch(() => {});
}

/**
 * Entering a resize handle (or leaving one) changes the cursor and the handle's hover fill: it
 * is reported at once, so the window draws the frame that has them.
 */
function handleHover(event: Event) {
  const target = event.target;
  if (target instanceof Element && target.closest('.c4a-handle')) activity(true);
}

/** Reports pointer, wheel and key input on the page (artboard frames report through the editor). */
export function watchActivity(): () => void {
  const events = ['pointerdown', 'pointermove', 'pointerup', 'wheel', 'keydown', 'keyup'] as const;
  const listener = () => activity();
  for (const type of events) window.addEventListener(type, listener, { capture: true, passive: true });
  window.addEventListener('pointerover', handleHover, { capture: true, passive: true });
  window.addEventListener('pointerout', handleHover, { capture: true, passive: true });
  return () => {
    for (const type of events) window.removeEventListener(type, listener, { capture: true });
    window.removeEventListener('pointerover', handleHover, { capture: true });
    window.removeEventListener('pointerout', handleHover, { capture: true });
  };
}
