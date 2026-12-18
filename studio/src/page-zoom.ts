// OpenCode Desktop zooms the whole Studio page on Cmd/Ctrl + = / - (its browser surface takes
// those keys before the page and the window's keybinds, see gui/host.js STUDIO_KEYS), and the zoom
// persists per site. The page cannot stop or reset it, so it undoes it: the top document is a
// shell that only holds the Studio in a same-origin iframe with CSS `zoom: 1 / pageZoom`. Chromium
// passes an iframe's CSS zoom on to its document as that frame's zoom, so inside the Studio
// `devicePixelRatio`, `innerWidth`, event coordinates, element rects and style px all agree again,
// as at 100% (CSS zoom on <html> would not: rects and pointer coordinates would stay zoomed while
// style px shrink, so every popover, drag and overlay would land off). Each page zoom step is then
// handed to the canvas as a zoom by the same ratio (zoom-input.ts).
import { activity, post } from './bridge.js';
import { debugEnabled, debugEvent, startDebugOverlay } from './debug.js';
import { changeOf, guessBase, type Sample, type Step, stepOf, zoomOf } from './zoom-levels.js';

/** The query parameter that marks the Studio inside the shell. */
export const INNER_PARAM = 'inner';
/** The event the shell dispatches in the Studio's window for each page zoom step. */
export const STEP_EVENT = 'c4a:page-zoom';
const BASE_KEY = 'c4aBaseDpr';

export function isShell(): boolean {
  return window === window.top && !new URLSearchParams(location.search).has(INNER_PARAM);
}

export type PageZoom = { zoom: number; base: number; source: string };

let current: PageZoom = { zoom: 1, base: 1, source: 'none' };

/** The page zoom the shell undoes, for the debug overlay. */
export function pageZoom(): PageZoom {
  return current;
}

function storedBase(): number | undefined {
  try {
    const value = Number(localStorage.getItem(BASE_KEY));
    return value > 0 ? value : undefined;
  } catch {
    return undefined;
  }
}

function saveBase(base: number) {
  try {
    localStorage.setItem(BASE_KEY, String(base));
  } catch {}
}

function sample(): Sample {
  return { dpr: window.devicePixelRatio || 1, innerWidth: window.innerWidth };
}

function innerUrl() {
  const params = new URLSearchParams(location.search);
  params.set(INNER_PARAM, '1');
  return `${location.pathname}?${params}`;
}

/** Builds the shell around the Studio and keeps it at the page's size whatever the page zoom. */
export function startShell(): void {
  const frame = document.createElement('iframe');
  frame.className = 'studio-frame';
  frame.title = 'canvas4agents studio';
  frame.allow = 'clipboard-read; clipboard-write';

  const first = sample();
  const guess = guessBase({
    dpr: first.dpr,
    stored: storedBase(),
    outerRatio: window.outerWidth > 0 ? window.outerWidth / window.innerWidth : undefined,
    mac: /Mac/.test(navigator.platform)
  });
  if (guess.source === 'outer') saveBase(guess.base);
  let last = first;

  const apply = (zoom: number, base: number, source: string) => {
    current = { zoom, base, source };
    frame.style.width = `${100 * zoom}vw`;
    frame.style.height = `${100 * zoom}vh`;
    frame.style.zoom = String(1 / zoom);
  };
  apply(zoomOf(first.dpr, guess.base), guess.base, guess.source);

  const step = (value: Step) => {
    frame.contentWindow?.dispatchEvent(new CustomEvent(STEP_EVENT, { detail: value }));
    activity();
  };

  const check = (cause: string) => {
    const now = sample();
    const change = changeOf(last, now);
    last = now;
    if (change === 'screen') {
      // Another screen: the base moves with the ratio, the page zoom stays.
      const base = now.dpr / current.zoom;
      if (current.source !== 'screen') saveBase(base);
      apply(current.zoom, base, current.source);
    } else if (change === 'zoom') {
      const zoom = zoomOf(now.dpr, current.base);
      const value = stepOf(current.zoom, zoom);
      apply(zoom, current.base, current.source);
      if (value) step(value);
    }
    debugEvent({ type: cause, change });
  };

  // `devicePixelRatio` has no change event: a resolution query that matches only the current
  // value does, and is made again for the new value.
  const watchResolution = () => {
    const query = matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    query.addEventListener(
      'change',
      () => {
        check('resolution');
        watchResolution();
      },
      { once: true }
    );
  };
  watchResolution();
  window.addEventListener('resize', () => check('resize'));
  window.visualViewport?.addEventListener('resize', () => check('visualViewport.resize'));

  window.addEventListener('opencode:message', (event) => {
    const message = (event as CustomEvent).detail as { type?: unknown; width?: unknown } | undefined;
    if (message?.type === 'panel' && typeof message.width === 'number') {
      // The window's panel width calibrates the base: the page may have started zoomed.
      const now = sample();
      const found = guessBase({
        dpr: now.dpr,
        panel: { width: message.width, innerWidth: now.innerWidth },
        mac: false
      });
      if (found.source === 'panel') {
        saveBase(found.base);
        apply(zoomOf(now.dpr, found.base), found.base, 'panel');
      }
      debugEvent({ type: 'panel', width: message.width });
      return;
    }
    // Everything else is for the Studio.
    frame.contentWindow?.dispatchEvent(new CustomEvent('opencode:message', { detail: message }));
  });

  frame.addEventListener('load', () => frame.contentWindow?.focus());
  window.addEventListener('focus', () => frame.contentWindow?.focus());
  frame.src = innerUrl();
  document.body.append(frame);

  if (debugEnabled()) startDebugOverlay();
  debugEvent({ type: 'start', userAgent: navigator.userAgent, bridge: typeof window.opencode?.postMessage });
  // Asks the window for its panel's size (gui/init.js answers with a `panel` message).
  void post({ type: 'hello' }).catch(() => {});
}
