// Zoom input inside the Studio (the shell's iframe, page-zoom.ts): every pinch and ctrl/meta wheel
// zooms the canvas wherever the pointer is, and each page zoom step the shell undid zooms the canvas
// by the same ratio.
import { debugEvent } from './debug.js';
import { STEP_EVENT } from './page-zoom.js';
import { type Step, wheelDeltaFor } from './zoom-levels.js';

type Point = { x: number; y: number };

let pointer: Point | undefined;

function viewport(): HTMLElement | null {
  return document.querySelector<HTMLElement>('.c4a-viewport');
}

function inside(point: Point, rect: DOMRect) {
  return point.x >= rect.left && point.x <= rect.right && point.y >= rect.top && point.y <= rect.bottom;
}

/** Zooms the canvas by `ratio` around `at` (client px), the last pointer on it, or its center. */
export function zoomCanvasBy(ratio: number, at?: Point): void {
  const element = viewport();
  if (!element || !(ratio > 0)) return;
  const rect = element.getBoundingClientRect();
  const point =
    at ??
    (pointer && inside(pointer, rect)
      ? pointer
      : { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
  element.dispatchEvent(
    new WheelEvent('wheel', {
      deltaY: wheelDeltaFor(ratio),
      deltaMode: 0,
      ctrlKey: true,
      clientX: point.x,
      clientY: point.y,
      bubbles: true,
      cancelable: true
    })
  );
}

let started = false;

/**
 * A ctrl/meta wheel (a trackpad pinch arrives as one) must never zoom the page: it is cancelled
 * everywhere in the Studio, and one over the chrome around the canvas (pills, panels, popovers) is
 * passed to the canvas at the same point. Wheels over an artboard never get here: its bridge
 * cancels them and forwards them to the canvas itself.
 */
export function startZoomInput(): void {
  if (started) return;
  started = true;
  window.addEventListener(
    'pointermove',
    (event) => {
      pointer = { x: event.clientX, y: event.clientY };
    },
    { capture: true, passive: true }
  );
  window.addEventListener(
    'wheel',
    (event) => {
      if (!event.isTrusted || !(event.ctrlKey || event.metaKey)) return;
      event.preventDefault();
      const element = viewport();
      const target = event.target instanceof Element ? event.target : null;
      const onCanvas =
        element &&
        target &&
        element.contains(target) &&
        !target.closest('[data-c4a-overlay], [role="dialog"], [role="menu"]');
      if (!element || onCanvas) return;
      event.stopPropagation();
      element.dispatchEvent(
        new WheelEvent('wheel', {
          deltaX: event.deltaX,
          deltaY: event.deltaY,
          deltaMode: event.deltaMode,
          ctrlKey: true,
          clientX: event.clientX,
          clientY: event.clientY,
          bubbles: true,
          cancelable: true
        })
      );
    },
    { capture: true, passive: false }
  );
}

/** Calls `handler` with each page zoom step the shell undid; returns the unsubscribe function. */
export function onPageZoomStep(handler: (step: Step) => void): () => void {
  const listener = (event: Event) => {
    const step = (event as CustomEvent).detail as Step;
    debugEvent({ type: 'page-zoom-step', ...step });
    handler(step);
  };
  window.addEventListener(STEP_EVENT, listener);
  return () => window.removeEventListener(STEP_EVENT, listener);
}
