// WORKAROUND for the canvas4agents bridge's height measure (bridge-script.ts, `contentHeight`): it
// takes the lowest bottom of the body's children and ignores the body's own `min-height`. A page
// with `body { min-height: 100vh; display: flex; align-items: center }` (vh pinned to 900px)
// measured only to the bottom of its centered card, so the artboard was shorter than the page:
// an inner scrollbar, and the card's bottom edge cut off.
//
// This head script (a base tag: the bridge strips it, and the floor, from the saved HTML) keeps
// a hidden, empty last child of the body as tall as the body's own px `min-height`, so the measure
// reaches it. A percentage `min-height` is ignored: it follows the iframe and would never shrink.
// Remove it once the bridge counts the body's own box.

function floorScript() {
  const update = () => {
    const body = document.body;
    if (!body) return;
    let floor = body.querySelector(':scope > c4a-floor') as HTMLElement | null;
    const style = getComputedStyle(body);
    const min = style.minHeight.endsWith('px') ? Number.parseFloat(style.minHeight) : 0;
    const extra =
      style.boxSizing === 'border-box'
        ? 0
        : Number.parseFloat(style.paddingTop) +
          Number.parseFloat(style.paddingBottom) +
          Number.parseFloat(style.borderTopWidth) +
          Number.parseFloat(style.borderBottomWidth);
    const height = min > 0 ? Math.ceil(body.offsetTop + min + extra) : 0;
    if (!height) {
      floor?.remove();
      return;
    }
    if (!floor) {
      floor = document.createElement('c4a-floor');
      floor.setAttribute('data-c4a-base', '');
      floor.setAttribute('aria-hidden', 'true');
      floor.style.cssText =
        'position:absolute;top:0;left:0;width:0;visibility:hidden;pointer-events:none;margin:0;padding:0;border:0';
    }
    if (body.lastElementChild !== floor) body.append(floor);
    floor.style.height = `${height}px`;
  };
  const start = () => {
    // After the bridge's own DOMContentLoaded handler, which pins vh to px.
    setTimeout(update, 0);
    if (typeof ResizeObserver === 'function' && document.body) {
      new ResizeObserver(() => update()).observe(document.body);
    }
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start);
  else start();
}

/** For `useCanvasEditor({ bridge: { baseHead } })`. */
export const ARTBOARD_FLOOR_HEAD = `<script data-c4a-base>(${floorScript.toString()})()</script>`;
