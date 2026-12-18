// What the agent does on the canvas, as the studio server streams it (src/activity.ts), and the
// motion math of the agent's cursor. No DOM here, so it can be tested in Node.

export type AgentAction = 'create' | 'edit' | 'read' | 'look' | 'capture' | 'comments' | 'reply';

export type AgentEvent = {
  id: number;
  /** The project folder's key. */
  canvas: string;
  /** The slug of the canvas file the tool works on. */
  file?: string;
  /** Artboard id without the canvas key. */
  artboard?: string;
  /** Path id of the element (`1.0.2`), as canvas_describe and the canvas number them. */
  target?: { nodeId: string };
  action: AgentAction;
  label: string;
  at: number;
  phase: 'start' | 'end';
  ok?: boolean;
};

export type AgentStatus = { busy: boolean; canStop: boolean };

export type Point = { x: number; y: number };
export type Rect = { x: number; y: number; width: number; height: number };

/** Where a new cursor comes from, relative to its first target, in screen px. */
export const ENTER_OFFSET: Point = { x: 44, y: 36 };
export const FADE_MS = 200;
export const PULSE_MS = 360;
export const RING_MS = 700;
/** With reduced motion: no path, only a short static highlight. */
export const STILL_RING_MS = 600;
/** The cursor fades out this long after the last event. */
export const HIDE_AFTER_MS = 3500;
/** Without turn events, the glow stays on this long after the last event. */
export const RECENT_MS = 4000;
/** The camera follows the cursor only when the user has not touched the canvas for this long. */
export const USER_IDLE_MS = 1500;
export const PAN_MAX_MS = 500;
/** Events waiting for the cursor beyond this many are dropped, oldest first. */
export const QUEUE_LIMIT = 6;

const ACTIONS = new Set<AgentAction>(['create', 'edit', 'read', 'look', 'capture', 'comments', 'reply']);

/** An `agent` event from the stream, or undefined when it is not one. */
export function parseAgentEvent(value: unknown): AgentEvent | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const raw = value as Record<string, unknown>;
  if (
    typeof raw.id !== 'number' ||
    typeof raw.canvas !== 'string' ||
    typeof raw.label !== 'string' ||
    typeof raw.at !== 'number' ||
    (raw.phase !== 'start' && raw.phase !== 'end') ||
    !ACTIONS.has(raw.action as AgentAction)
  ) {
    return undefined;
  }
  const target = raw.target as { nodeId?: unknown } | undefined;
  return {
    id: raw.id,
    canvas: raw.canvas,
    action: raw.action as AgentAction,
    label: raw.label.slice(0, 200),
    at: raw.at,
    phase: raw.phase,
    ...(typeof raw.file === 'string' && raw.file ? { file: raw.file.slice(0, 80) } : {}),
    ...(typeof raw.artboard === 'string' ? { artboard: raw.artboard } : {}),
    ...(typeof target?.nodeId === 'string' && /^\d+(\.\d+)*$/.test(target.nodeId)
      ? { target: { nodeId: target.nodeId } }
      : {}),
    ...(typeof raw.ok === 'boolean' ? { ok: raw.ok } : {})
  };
}

export function parseAgentStatus(value: unknown): AgentStatus | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const raw = value as Record<string, unknown>;
  return typeof raw.busy === 'boolean'
    ? { busy: raw.busy, canStop: raw.busy && raw.canStop === true }
    : undefined;
}

/**
 * Adds an event for the cursor. Past {@link QUEUE_LIMIT} the oldest waiting events are dropped,
 * except placements of new artboards, which must still happen.
 */
export function enqueueEvent(queue: readonly AgentEvent[], event: AgentEvent, limit = QUEUE_LIMIT) {
  const next = [...queue, event];
  while (next.length > limit) {
    const index = next.findIndex((entry) => !placesArtboard(entry));
    if (index < 0 || index === next.length - 1) break;
    next.splice(index, 1);
  }
  return next;
}

/** A new artboard that appears at the cursor. */
export function placesArtboard(event: AgentEvent): boolean {
  return event.action === 'create' && event.phase === 'end' && event.ok === true && Boolean(event.artboard);
}

/** An edit landed: the cursor clicks and the target gets a ring. */
export function lands(event: AgentEvent): boolean {
  return event.phase === 'end' && event.ok === true && (event.action === 'edit' || event.action === 'create');
}

/**
 * After the user sends a prompt in this folder (the window's `submitted` message), the glow is on
 * this long unless the server reports the turn first: one that never uses the canvas reports none.
 */
export const SUBMITTED_MS = 20_000;

/**
 * Whether the glow is on: during the agent's turn once the server reported one (`turns`), else
 * shortly after any event, and for a while after a prompt was sent (`submittedAt`, cleared by the
 * next status the server reports).
 */
export function glowing(
  status: AgentStatus | undefined,
  lastEventAt: number,
  now: number,
  turns = false,
  submittedAt?: number
): boolean {
  if (status?.busy) return true;
  if (submittedAt !== undefined && now - submittedAt < SUBMITTED_MS) return true;
  return !turns && now - lastEventAt < RECENT_MS;
}

/** Where the cursor points inside a target: about 60% across and 55% down. */
export function anchorOf(rect: Rect): Point {
  return { x: rect.x + rect.width * 0.6, y: rect.y + rect.height * 0.55 };
}

/** Glide time for a distance in screen px: 180 ms + 0.9 ms/px, between 280 and 900 ms. */
export function glideDuration(distance: number): number {
  return Math.min(900, Math.max(280, 180 + 0.9 * distance));
}

/** How far the path bows out of the straight line: 12% of the distance, at most 56 px. */
export function glideBend(distance: number): number {
  return Math.min(56, distance * 0.12);
}

export function easeInOut(t: number): number {
  const clamped = Math.min(1, Math.max(0, t));
  return clamped < 0.5 ? 4 * clamped ** 3 : 1 - (-2 * clamped + 2) ** 3 / 2;
}

/**
 * A point at `t` (0..1) on a gentle curve from `from` to `to` that bows `bend` px to the left of
 * the direction of travel at its middle (a quadratic curve whose control point is twice as far).
 */
export function curvePoint(from: Point, to: Point, t: number, bend: number): Point {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy);
  if (!length) return { ...to };
  const control = {
    x: (from.x + to.x) / 2 + (dy / length) * bend * 2,
    y: (from.y + to.y) / 2 - (dx / length) * bend * 2
  };
  const u = 1 - t;
  return {
    x: u * u * from.x + 2 * u * t * control.x + t * t * to.x,
    y: u * u * from.y + 2 * u * t * control.y + t * t * to.y
  };
}

/**
 * How far the camera must move (screen px, as a wheel delta) to center a point that lies outside
 * the visible area, inset by `margin`; undefined while it is visible.
 */
export function panToShow(
  point: Point,
  size: { width: number; height: number },
  margin = 48
): Point | undefined {
  const inside =
    point.x >= margin &&
    point.y >= margin &&
    point.x <= size.width - margin &&
    point.y <= size.height - margin;
  if (inside) return undefined;
  return { x: point.x - size.width / 2, y: point.y - size.height / 2 };
}
