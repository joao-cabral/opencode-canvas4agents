// The browser's page zoom as the page can tell it, and how a change of it becomes a canvas zoom.
// No DOM here: the unit tests load it. page-zoom.ts measures, this decides.

/** Chromium's page zoom levels (Cmd/Ctrl + = and - step through them). */
export const ZOOM_LEVELS = [
  0.25,
  1 / 3,
  0.5,
  2 / 3,
  0.75,
  0.8,
  0.9,
  1,
  1.1,
  1.25,
  1.5,
  1.75,
  2,
  2.5,
  3,
  4,
  5
];

/** How far (relative) a measured zoom may be from a level and still count as that level. */
const SNAP = 0.02;

/** Screen scales a display has at 100% page zoom, by platform. macOS uses whole numbers. */
const MAC_SCALES = [1, 2, 3];
const OTHER_SCALES = [1, 1.25, 1.5, 1.75, 2, 2.25, 2.5, 3];

/** The canvas zooms by `exp(-deltaY * WHEEL_ZOOM)` for a ctrl/meta wheel (canvas4agents). */
export const WHEEL_ZOOM = 0.01;

function near(a: number, b: number, tolerance = SNAP) {
  return Math.abs(a / b - 1) <= tolerance;
}

/** The zoom level `raw` measures, or `raw` itself when it is near none (a custom zoom). */
export function snapZoom(raw: number): number {
  if (!Number.isFinite(raw) || raw <= 0) return 1;
  let best = raw;
  let distance = Number.POSITIVE_INFINITY;
  for (const level of ZOOM_LEVELS) {
    const d = Math.abs(Math.log(raw / level));
    if (d < distance) [best, distance] = [level, d];
  }
  return near(raw, best) ? best : raw;
}

function isLevel(zoom: number) {
  return ZOOM_LEVELS.some((level) => near(zoom, level));
}

export type BaseHints = {
  /** `devicePixelRatio` now: the screen's scale times the page zoom. */
  dpr: number;
  /** The width of the OpenCode panel the page fills, in points, and `innerWidth`. */
  panel?: { width: number; innerWidth: number };
  /** The base this origin saved earlier. */
  stored?: number;
  /** `outerWidth / innerWidth`: the page zoom in a browser window, 1 or meaningless elsewhere. */
  outerRatio?: number;
  mac: boolean;
};

export type Base = { base: number; source: 'panel' | 'stored' | 'outer' | 'screen' };

/**
 * The `devicePixelRatio` the page has at 100% page zoom. The page zoom persists per site, so the
 * page may start zoomed: the panel's width against `innerWidth` tells the zoom without the screen,
 * then a base saved by this origin, then a browser window's `outerWidth`, then the screen scale
 * nearest to the ratio with the smallest zoom.
 */
export function guessBase(hints: BaseHints): Base {
  const { dpr } = hints;
  if (hints.panel && hints.panel.width > 0 && hints.panel.innerWidth > 0) {
    const zoom = snapZoom(hints.panel.width / hints.panel.innerWidth);
    if (isLevel(zoom)) return { base: dpr / zoom, source: 'panel' };
  }
  if (hints.stored && hints.stored > 0 && isLevel(dpr / hints.stored)) {
    return { base: hints.stored, source: 'stored' };
  }
  const scales = hints.mac ? MAC_SCALES : OTHER_SCALES;
  if (hints.outerRatio && !near(hints.outerRatio, 1, 0.01)) {
    const zoom = snapZoom(hints.outerRatio);
    if (isLevel(zoom) && scales.some((scale) => near(dpr / zoom, scale))) {
      return { base: dpr / zoom, source: 'outer' };
    }
  }
  let best = { base: dpr, cost: Number.POSITIVE_INFINITY };
  for (const scale of scales) {
    const zoom = dpr / scale;
    if (!isLevel(zoom)) continue;
    const cost = Math.abs(Math.log(zoom));
    if (cost < best.cost) best = { base: scale, cost };
  }
  return { base: best.base, source: 'screen' };
}

/** The page zoom for a `devicePixelRatio` and its base. */
export function zoomOf(dpr: number, base: number): number {
  return snapZoom(dpr / base);
}

export type Sample = { dpr: number; innerWidth: number };

/**
 * What changed between two samples: the page zoom changes `devicePixelRatio` and `innerWidth`
 * together (the panel's device pixels stay), a move to another screen only `devicePixelRatio`.
 */
export function changeOf(before: Sample, after: Sample): 'none' | 'zoom' | 'screen' {
  if (near(after.dpr, before.dpr, 0.001)) return 'none';
  if (near(after.innerWidth, before.innerWidth, 0.005)) return 'screen';
  return 'zoom';
}

export type Step = { kind: 'ratio'; ratio: number } | { kind: 'reset' };

/**
 * The canvas zoom a page zoom change stands for: the same ratio, so each Cmd/Ctrl + = or - zooms
 * the canvas one step, or 100% when the page went back to 100% from further than one level
 * (Cmd/Ctrl + 0).
 */
export function stepOf(from: number, to: number): Step | undefined {
  if (near(from, to, 0.001)) return undefined;
  if (to === 1) {
    const index = ZOOM_LEVELS.indexOf(1);
    const adjacent = [ZOOM_LEVELS[index - 1], ZOOM_LEVELS[index + 1]].some(
      (level) => level !== undefined && near(from, level)
    );
    if (!adjacent) return { kind: 'reset' };
  }
  return { kind: 'ratio', ratio: to / from };
}

/** The ctrl/meta wheel `deltaY` that zooms the canvas by `ratio`. */
export function wheelDeltaFor(ratio: number): number {
  return -Math.log(ratio) / WHEEL_ZOOM;
}
