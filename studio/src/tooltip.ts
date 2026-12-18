// Tooltips for the whole Studio from one set of document listeners: any element with
// `data-tooltip` (and `data-tooltip-keys` for its shortcut), and canvas4agents' own buttons by
// their `title` or, for icon buttons, `aria-label`. Native titles may not show in the OpenCode
// Desktop embed, so the element's `title` moves to `data-c4a-title` while the pointer is on it
// (the browser's own tooltip never starts) and comes back when it leaves. The tooltip lives in the
// top layer (`popover`), ignores the pointer, and every show and hide asks the window to redraw.
import { activity } from './bridge.js';
import { formatKeys, placeTooltip, tooltipContent } from './tooltip-text.js';

const DELAY_MS = 400;
/** Moving to the next button within this long after a tooltip hid shows its tooltip at once. */
const WARM_MS = 300;
const SAVED_TITLE = 'data-c4a-title';
const CANDIDATE =
  '[data-tooltip], [title], [data-c4a-title], button[aria-label], [role="button"][aria-label]';

const mac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

function candidateOf(target: EventTarget | null): HTMLElement | undefined {
  if (!(target instanceof Element)) return undefined;
  const element = target.closest<HTMLElement>(CANDIDATE);
  if (!element || element instanceof HTMLIFrameElement || element.closest('[data-no-tooltip]')) return;
  return element;
}

function contentOf(element: HTMLElement) {
  return tooltipContent({
    tooltip: element.dataset.tooltip,
    keys: element.dataset.tooltipKeys,
    title: element.getAttribute('title') ?? element.getAttribute(SAVED_TITLE),
    ariaLabel: element.getAttribute('aria-label'),
    hasText: Boolean(element.textContent?.trim())
  });
}

/** Installs the tooltips on this document; returns the cleanup. */
export function installTooltips(doc: Document = document): () => void {
  const view = doc.defaultView ?? window;
  const tip = doc.createElement('div');
  tip.className = 'studio-tooltip';
  tip.id = 'studio-tooltip';
  tip.setAttribute('role', 'tooltip');
  const usesPopover = 'showPopover' in tip;
  if (usesPopover) tip.setAttribute('popover', 'manual');
  doc.body.append(tip);

  let current: HTMLElement | undefined;
  /** The element pressed (or scrolled, typed on): no tooltip until the pointer leaves it. */
  let quiet: HTMLElement | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let shown = false;
  let hiddenAt = 0;
  let described = false;

  const takeTitle = (element: HTMLElement) => {
    const title = element.getAttribute('title');
    if (title === null) return;
    element.setAttribute(SAVED_TITLE, title);
    element.removeAttribute('title');
  };
  const giveTitle = (element: HTMLElement) => {
    const saved = element.getAttribute(SAVED_TITLE);
    if (saved === null) return;
    element.removeAttribute(SAVED_TITLE);
    // React may have set a new title meanwhile: that one wins.
    if (!element.hasAttribute('title')) element.setAttribute('title', saved);
  };

  const hide = () => {
    clearTimeout(timer);
    timer = undefined;
    if (!shown) return;
    shown = false;
    hiddenAt = performance.now();
    if (usesPopover) {
      try {
        tip.hidePopover();
      } catch {}
    }
    tip.removeAttribute('data-open');
    if (described && current) current.removeAttribute('aria-describedby');
    described = false;
    activity(true);
  };

  const show = () => {
    timer = undefined;
    const element = current;
    if (!element?.isConnected || element === quiet) return;
    takeTitle(element);
    const content = contentOf(element);
    if (!content) return;
    tip.replaceChildren(doc.createTextNode(content.text));
    if (content.keys) {
      const keys = doc.createElement('kbd');
      keys.textContent = formatKeys(content.keys, mac);
      tip.append(keys);
    }
    if (usesPopover) {
      try {
        tip.showPopover();
      } catch {}
    }
    tip.setAttribute('data-open', '');
    const anchor = element.getBoundingClientRect();
    const place = placeTooltip(
      anchor,
      { width: tip.offsetWidth, height: tip.offsetHeight },
      { width: view.innerWidth, height: view.innerHeight }
    );
    tip.style.left = `${place.left}px`;
    tip.style.top = `${place.top}px`;
    tip.dataset.side = place.side;
    if (!element.hasAttribute('aria-describedby') && content.text !== element.getAttribute('aria-label')) {
      element.setAttribute('aria-describedby', tip.id);
      described = true;
    }
    shown = true;
    activity(true);
  };

  const leave = () => {
    hide();
    if (current) giveTitle(current);
    current = undefined;
    quiet = undefined;
  };

  const enter = (element: HTMLElement, delay: number) => {
    if (element === current) return;
    const warm = shown || performance.now() - hiddenAt < WARM_MS;
    leave();
    current = element;
    // At once, before the browser's own tooltip starts its timer.
    takeTitle(element);
    timer = setTimeout(show, warm ? 0 : delay);
  };

  const onOver = (event: PointerEvent) => {
    const element = candidateOf(event.target);
    if (element) enter(element, DELAY_MS);
    else if (current) leave();
  };
  const onOut = (event: PointerEvent) => {
    if (!current) return;
    const to = event.relatedTarget;
    if (to instanceof Node && current.contains(to)) return;
    if (candidateOf(to) === current) return;
    leave();
  };
  /** A press, a wheel, a scroll or a key: the tooltip goes and stays away from this element. */
  const silence = () => {
    hide();
    quiet = current;
  };
  const onFocusIn = (event: FocusEvent) => {
    const element = candidateOf(event.target);
    if (!element?.matches(':focus-visible')) return;
    enter(element, DELAY_MS);
  };
  const onFocusOut = (event: FocusEvent) => {
    if (current && event.target === current) leave();
  };

  // The element went away (its bar closed, a re-render replaced it).
  const observer = new MutationObserver(() => {
    if (current && !current.isConnected) {
      hide();
      current = undefined;
      quiet = undefined;
    }
  });
  observer.observe(doc.body, { childList: true, subtree: true });

  const options = { capture: true, passive: true } as const;
  doc.addEventListener('pointerover', onOver, options);
  doc.addEventListener('pointerout', onOut, options);
  doc.addEventListener('pointerdown', silence, options);
  doc.addEventListener('wheel', silence, options);
  doc.addEventListener('scroll', silence, options);
  doc.addEventListener('keydown', silence, options);
  doc.addEventListener('focusin', onFocusIn, options);
  doc.addEventListener('focusout', onFocusOut, options);
  view.addEventListener('blur', leave);
  return () => {
    leave();
    observer.disconnect();
    doc.removeEventListener('pointerover', onOver, options);
    doc.removeEventListener('pointerout', onOut, options);
    doc.removeEventListener('pointerdown', silence, options);
    doc.removeEventListener('wheel', silence, options);
    doc.removeEventListener('scroll', silence, options);
    doc.removeEventListener('keydown', silence, options);
    doc.removeEventListener('focusin', onFocusIn, options);
    doc.removeEventListener('focusout', onFocusOut, options);
    view.removeEventListener('blur', leave);
    tip.remove();
  };
}
