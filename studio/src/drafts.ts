// Artboards the agent is still writing, as the studio server streams them (`draft` events,
// src/drafts.ts), and where their placeholders go on the canvas. No DOM here, so it can be tested
// in Node; draft-layer.ts draws them.
import type { Camera } from './camera.js';

export type DraftReason = 'failed' | 'interrupted' | 'abandoned' | 'timeout';

export type DraftArtboard = { name?: string; width?: number; html: string; done: boolean };

export type Draft = {
  call: string;
  /** The project folder's key. */
  canvas: string;
  /** The slug of the canvas file the artboards go to. */
  file?: string;
  state: 'writing' | 'creating' | 'created' | 'failed';
  group?: string;
  artboards: DraftArtboard[];
  /** `created`: the new artboards' ids, in the order of `artboards`. */
  ids?: string[];
  reason?: DraftReason;
  truncated?: boolean;
  at: number;
};

/** canvas4agents' artboard layout (react/canvas/artboard-canvas.tsx, react/frame/viewport.ts). */
export const ARTBOARD_GAP = 64;
const PADDING = 32;
/** The fitted camera's top: room for the view bar and the artboard headers. */
const FIT_TOP = 56 + 36;
const DEFAULT_WIDTH = 1280;
const MOBILE_WIDTH = 390;
/** A placeholder is as tall as the screen the page's `vh` units are pinned to. */
const VIEW_HEIGHT = { desktop: 900, mobile: 844 } as const;

/** The preview of a draft is rendered again at most this often. */
export const PREVIEW_MS = 400;
/** A placeholder stays this long after its artboard appeared, while the artboard loads. */
export const SWAP_SETTLE_MS = 450;
/** A created artboard that does not appear in this time no longer waits for its placeholder. */
export const SWAP_WAIT_MS = 8000;

const STATES = new Set(['writing', 'creating', 'created', 'failed']);
const REASONS = new Set(['failed', 'interrupted', 'abandoned', 'timeout']);

export type Viewport = 'desktop' | 'mobile';

export function parseDraft(value: unknown): Draft | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const raw = value as Record<string, unknown>;
  if (
    typeof raw.call !== 'string' ||
    typeof raw.canvas !== 'string' ||
    !STATES.has(raw.state as string) ||
    !Array.isArray(raw.artboards) ||
    typeof raw.at !== 'number'
  ) {
    return undefined;
  }
  const artboards = raw.artboards.slice(0, 4).flatMap((item): DraftArtboard[] => {
    if (!item || typeof item !== 'object') return [];
    const entry = item as Record<string, unknown>;
    return [
      {
        ...(typeof entry.name === 'string' && entry.name ? { name: entry.name.slice(0, 200) } : {}),
        ...(typeof entry.width === 'number' && entry.width >= 240 && entry.width <= 3840
          ? { width: Math.round(entry.width) }
          : {}),
        html: typeof entry.html === 'string' ? entry.html : '',
        done: entry.done === true
      }
    ];
  });
  return {
    call: raw.call,
    canvas: raw.canvas,
    state: raw.state as Draft['state'],
    artboards,
    at: raw.at,
    ...(typeof raw.file === 'string' && raw.file ? { file: raw.file.slice(0, 80) } : {}),
    ...(typeof raw.group === 'string' && raw.group ? { group: raw.group.slice(0, 200) } : {}),
    ...(Array.isArray(raw.ids) ? { ids: raw.ids.filter((id): id is string => typeof id === 'string') } : {}),
    ...(REASONS.has(raw.reason as string) ? { reason: raw.reason as DraftReason } : {}),
    ...(raw.truncated === true ? { truncated: true } : {})
  };
}

/** What the draft makes, once the input names it: the group, else the first artboard's name. */
export function draftName(draft: Draft): string | undefined {
  return draft.group ?? draft.artboards.find((artboard) => artboard.name)?.name;
}

/** The cursor's label: "Creating Pricing", or "Creating a new artboard" until the name is known. */
export function creatingLabel(draft: Draft): string {
  const name = draftName(draft);
  return name ? `Creating ${name}` : 'Creating a new artboard';
}

/** The status line after a draft ended without artboards. */
export function failureText(draft: Draft): string {
  const name = draftName(draft) ?? 'the artboard';
  if (draft.reason === 'interrupted') return `The agent stopped before creating ${name}`;
  if (draft.reason === 'timeout') return `Gave up waiting for ${name}`;
  return `The agent could not create ${name}`;
}

/** Placeholders a draft shows: one per artboard in its input, and one before the input names any. */
export function slotCount(draft: Draft): number {
  return Math.max(1, draft.artboards.length);
}

export function slotWidth(width: number | undefined, viewport: Viewport): number {
  return viewport === 'mobile' ? MOBILE_WIDTH : (width ?? DEFAULT_WIDTH);
}

export function slotHeight(viewport: Viewport): number {
  return VIEW_HEIGHT[viewport];
}

/** Left edges of placeholders laid out from `start` with the canvas's gap, in world px. */
export function slotLefts(start: number, widths: readonly number[]): number[] {
  let left = start;
  return widths.map((width) => {
    const at = left;
    left += width + ARTBOARD_GAP;
    return at;
  });
}

/**
 * Where the first new artboard goes: after the rightmost one, or at 0 on an empty canvas
 * (the canvas lays its artboards out in a row from 0).
 */
export function firstSlotLeft(rightmost: number | undefined): number {
  return rightmost === undefined ? 0 : rightmost + ARTBOARD_GAP;
}

/**
 * The camera an empty canvas gets once artboards `worldWidth` wide arrive and the user has not
 * moved it: canvas4agents fits them to the view's width, at most at 100%.
 */
export function fitCamera(viewWidth: number, worldWidth: number): Camera {
  if (!viewWidth || !worldWidth) return { x: PADDING, y: FIT_TOP, zoom: 1 };
  const zoom = Math.max(0.05, Math.min(1, (viewWidth - PADDING * 2) / worldWidth));
  return { zoom, x: Math.max(PADDING, (viewWidth - worldWidth * zoom) / 2), y: FIT_TOP };
}
