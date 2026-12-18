// The canvas's dotted background moves and scales with the camera. canvas4agents/react has no
// camera API or event, so the camera is read back from the transform of the world element
// (`.c4a-world`, `translate(xpx, ypx) scale(zoom)`) whenever its style changes.
import { type RefObject, useEffect } from 'react';
import { activity } from './bridge.js';
import { type Camera, dotTile, parseCamera } from './camera.js';

export { type Camera, parseCamera } from './camera.js';

/** Keeps `--dot-size`, `--dot-x` and `--dot-y` on the canvas viewport in step with the camera. */
export function useDotGrid(container: RefObject<HTMLElement | null>, onCamera?: (camera: Camera) => void) {
  useEffect(() => {
    const root = container.current;
    if (!root) return;
    let last = '';
    const update = () => {
      const viewport = root.querySelector<HTMLElement>('.c4a-viewport');
      if (!viewport) return;
      const world = viewport.querySelector<HTMLElement>(':scope > .c4a-world');
      const camera = (world && parseCamera(world.style.transform)) || { x: 0, y: 0, zoom: 1 };
      const key = `${camera.x},${camera.y},${camera.zoom}`;
      if (key === last) return;
      const moved = last !== '';
      last = key;
      const tile = dotTile(camera);
      viewport.style.setProperty('--dot-size', `${tile.size}px`);
      viewport.style.setProperty('--dot-x', `${tile.x}px`);
      viewport.style.setProperty('--dot-y', `${tile.y}px`);
      onCamera?.(camera);
      // The host redraws the embed only while told the page changes (zoom from the menu, keys).
      if (moved) activity();
    };
    update();
    const observer = new MutationObserver(update);
    observer.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ['style'] });
    return () => observer.disconnect();
  }, [container, onCamera]);
}
