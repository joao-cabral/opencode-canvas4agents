// The canvas camera as the world element's transform shows it, and the dot grid that follows it.
// No DOM or React here: the unit tests load it.

/** World px between dots. */
export const DOT_GAP = 16;
/** Below this many screen px apart, every other row and column of dots is left out. */
const MIN_SCREEN_GAP = 10;

export type Camera = { x: number; y: number; zoom: number };

export function parseCamera(transform: string): Camera | undefined {
  const match = /translate\((-?[\d.e+-]+)px,\s*(-?[\d.e+-]+)px\)\s*scale\((-?[\d.e+-]+)\)/.exec(transform);
  if (!match) return undefined;
  const [x, y, zoom] = [Number(match[1]), Number(match[2]), Number(match[3])];
  return Number.isFinite(x) && Number.isFinite(y) && zoom > 0 ? { x, y, zoom } : undefined;
}

/** The background tile size and offset for a camera. */
export function dotTile(camera: Camera): { size: number; x: number; y: number } {
  let size = DOT_GAP * camera.zoom;
  while (size < MIN_SCREEN_GAP) size *= 2;
  return { size, x: camera.x % size, y: camera.y % size };
}
