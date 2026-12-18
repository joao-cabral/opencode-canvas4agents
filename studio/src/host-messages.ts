// Messages from the OpenCode window to this page (gui/init.js, host.STUDIO_KEYS): Desktop keeps
// some keys for itself (mod+= and mod+- zoom the whole window), so its commands with the same
// keys send them here as `Embeds.PostMessage`, which arrives as an `opencode:message` event in the
// top document; the shell (page-zoom.ts) dispatches it again in the Studio's window.
import { post } from './bridge.js';

export type HostMessage =
  | { type: 'zoom'; action: 'in' | 'out' | 'reset' | 'fit' }
  | { type: 'view'; action: 'toggle' }
  /** The window shows the session of another folder: the canvas of that folder. */
  | { type: 'canvas'; key: string }
  | { type: 'pong'; at: number }
  /** The user sent a prompt in a session of this folder: the agent is about to work. */
  | { type: 'submitted' };

/** A key the page itself handled this recently is not handled again when its message comes. */
const SAME_KEY_MS = 400;

/** The key each message stands for, as `KeyboardEvent.code` with its modifiers. */
const MESSAGE_KEYS: Record<string, string> = {
  'zoom:in': 'mod+Equal',
  'zoom:out': 'mod+Minus',
  'zoom:reset': 'mod+Digit0',
  'zoom:fit': 'shift+Digit1',
  'view:toggle': 'shift+Digit2'
};

const handled = new Map<string, number>();

/**
 * A zoom key may reach the canvas twice: as the page zoom step the shell undid (page-zoom.ts) and
 * as the window command's message. The first to come within `SAME_KEY_MS` zooms the canvas.
 */
const zoomedBy: { source?: 'page' | 'message'; at: number } = { at: Number.NEGATIVE_INFINITY };

export function claimZoom(source: 'page' | 'message'): boolean {
  const now = performance.now();
  if (zoomedBy.source && zoomedBy.source !== source && now - zoomedBy.at < SAME_KEY_MS) return false;
  zoomedBy.source = source;
  zoomedBy.at = now;
  return true;
}

function chord(event: KeyboardEvent) {
  return `${event.metaKey || event.ctrlKey ? 'mod+' : ''}${event.shiftKey ? 'shift+' : ''}${event.code}`;
}

function isTextField(element: Element | null): boolean {
  if (!element) return false;
  if (element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement) return true;
  if (element instanceof HTMLInputElement)
    return !/^(button|checkbox|radio|range|submit|reset|color|file)$/.test(element.type);
  return element instanceof HTMLElement && element.isContentEditable;
}

let started = false;
let typing = false;

/**
 * Remembers the keys the page handled (the canvas prevents their default), and tells the window
 * when a text field or an artboard has the keyboard, so its unmodified shortcuts (Shift+1,
 * Shift+2) let the key through to what the user types in.
 */
function start() {
  if (started) return;
  started = true;
  window.addEventListener('keydown', (event) => {
    if (event.defaultPrevented) handled.set(chord(event), performance.now());
  });
  const report = () => {
    const active = document.activeElement;
    const next = isTextField(active) || active instanceof HTMLIFrameElement;
    if (next === typing) return;
    typing = next;
    void post({ type: 'typing', on: next }).catch(() => {});
  };
  document.addEventListener('focusin', report);
  document.addEventListener('focusout', () => setTimeout(report, 0));
  window.addEventListener('blur', () => setTimeout(report, 0));
}

/** Calls `handler` with each message from the window; returns the unsubscribe function. */
export function onHostMessage(handler: (message: HostMessage) => void): () => void {
  start();
  const listener = (event: Event) => {
    const message = (event as CustomEvent).detail as HostMessage | undefined;
    if (!message || typeof message !== 'object' || typeof message.type !== 'string') return;
    const key = 'action' in message ? MESSAGE_KEYS[`${message.type}:${message.action}`] : undefined;
    if (key && performance.now() - (handled.get(key) ?? -Infinity) < SAME_KEY_MS) return;
    if (message.type === 'zoom' && message.action !== 'fit' && !claimZoom('message')) return;
    handler(message);
  };
  window.addEventListener('opencode:message', listener);
  return () => window.removeEventListener('opencode:message', listener);
}

/** The canvas key input a zoom message stands for (`editor.handleKey`). */
export function zoomKey(action: 'in' | 'out' | 'reset' | 'fit') {
  const base = { meta: false, ctrl: false, shift: false, alt: false, phase: 'down' as const };
  if (action === 'in') return { ...base, key: '=', code: 'Equal', meta: true };
  if (action === 'out') return { ...base, key: '-', code: 'Minus', meta: true };
  if (action === 'reset') return { ...base, key: ')', code: 'Digit0', shift: true };
  return { ...base, key: '!', code: 'Digit1', shift: true };
}
