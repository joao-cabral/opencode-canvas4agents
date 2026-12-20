// DEBUG (temporary): what OpenCode Desktop does to the page's zoom and input. On with `?debug=1`
// in the URL or `localStorage.c4aDebug = '1'`. The shell (page-zoom.ts) shows an overlay with the
// latest values and sends every entry, with the page's zoom metrics, to the studio server, which
// appends it to `$TMPDIR/opencode/c4a-debug.log`. The Studio inside the shell reports its wheel,
// key and gesture events to the shell.
// Remove this file, its uses (page-zoom.ts, inner.tsx, zoom-input.ts), `/api/debug` in
// src/studio.ts and the "Open studio (debug)" command in gui/init.js once zoom works in the host.
import { pageZoom } from './page-zoom.js';

const EVENT = 'c4a:debug';
const FLUSH_MS = 250;

type Entry = Record<string, unknown>;

let enabled: boolean | undefined;

export function debugEnabled(): boolean {
  if (enabled !== undefined) return enabled;
  try {
    enabled =
      new URLSearchParams(location.search).get('debug') === '1' || localStorage.getItem('c4aDebug') === '1';
  } catch {
    enabled = false;
  }
  return enabled;
}

const round = (value: number) => Math.round(value * 1000) / 1000;

/** The shell's zoom metrics, logged with every entry. */
function metrics(): Entry {
  const viewport = window.visualViewport;
  const zoom = pageZoom();
  let stored: string | null = null;
  try {
    stored = localStorage.getItem('c4aBaseDpr');
  } catch {}
  return {
    dpr: round(window.devicePixelRatio),
    vvScale: viewport ? round(viewport.scale) : null,
    vvOffset: viewport ? [round(viewport.offsetLeft), round(viewport.offsetTop)] : null,
    inner: [window.innerWidth, window.innerHeight],
    outer: [window.outerWidth, window.outerHeight],
    screen: [window.screen.width, window.screen.height],
    zoom: round(zoom.zoom),
    base: round(zoom.base),
    baseSource: zoom.source,
    storedBase: stored
  };
}

let queue: Entry[] = [];

function send(entry: Entry) {
  queue.push(entry);
  if (queue.length > 1) return;
  setTimeout(() => {
    const body = JSON.stringify(queue);
    queue = [];
    void fetch('/api/debug', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body
    }).catch(() => {});
  }, FLUSH_MS);
}

const lines: Record<string, string> = {};
let overlay: HTMLPreElement | undefined;

function record(entry: Entry) {
  const full = { t: Math.round(performance.now()), ...entry, ...metrics() };
  send(full);
  if (!overlay) return;
  const type = String(entry.type);
  const kind = type === 'wheel' || type === 'keydown' || type === 'opencode:message' ? type : 'event';
  const { t: _t, type: _type, ...rest } = entry;
  lines[kind] = `${type} ${JSON.stringify(rest)}`;
  const m = metrics();
  overlay.style.zoom = String(1 / pageZoom().zoom);
  overlay.textContent = [
    'debug (temporary)',
    `dpr ${m.dpr}  vv ${m.vvScale} @${JSON.stringify(m.vvOffset)}`,
    `inner ${JSON.stringify(m.inner)}  outer ${JSON.stringify(m.outer)}  screen ${JSON.stringify(m.screen)}`,
    `page zoom ${m.zoom}  base ${m.base} (${m.baseSource})  stored ${m.storedBase}`,
    `wheel   ${lines.wheel ?? '-'}`,
    `keydown ${lines.keydown ?? '-'}`,
    `message ${lines['opencode:message'] ?? '-'}`,
    `event   ${lines.event ?? '-'}`
  ].join('\n');
}

/** Logs an entry (from the shell or the Studio inside it). */
export function debugEvent(entry: Entry): void {
  if (!debugEnabled()) return;
  if (window === window.top) record(entry);
  else window.top?.dispatchEvent(new CustomEvent(EVENT, { detail: entry }));
}

function targetOf(event: Event) {
  const target = event.target;
  if (target instanceof Element)
    return `${target.tagName.toLowerCase()}.${String(target.className).slice(0, 60)}`;
  return target === window ? 'window' : String(target);
}

/** Wheel, key and gesture events at this window's capture phase (the shell's and the Studio's). */
export function watchInput(where: string): void {
  if (!debugEnabled()) return;
  window.addEventListener(
    'wheel',
    (event) =>
      debugEvent({
        type: 'wheel',
        where,
        trusted: event.isTrusted,
        deltaX: round(event.deltaX),
        deltaY: round(event.deltaY),
        deltaMode: event.deltaMode,
        ctrl: event.ctrlKey,
        meta: event.metaKey,
        alt: event.altKey,
        shift: event.shiftKey,
        x: Math.round(event.clientX),
        y: Math.round(event.clientY),
        target: targetOf(event)
      }),
    { capture: true, passive: true }
  );
  window.addEventListener(
    'keydown',
    (event) =>
      debugEvent({
        type: 'keydown',
        where,
        key: event.key,
        code: event.code,
        meta: event.metaKey,
        ctrl: event.ctrlKey,
        shift: event.shiftKey,
        alt: event.altKey,
        target: targetOf(event)
      }),
    { capture: true }
  );
  for (const type of ['gesturestart', 'gesturechange', 'gestureend']) {
    window.addEventListener(
      type,
      (event) => debugEvent({ type, where, scale: (event as Event & { scale?: number }).scale ?? null }),
      { capture: true }
    );
  }
}

/** The shell's overlay, and the entries the Studio inside it reports. */
export function startDebugOverlay(): void {
  overlay = document.createElement('pre');
  overlay.className = 'studio-debug';
  document.body.append(overlay);
  window.addEventListener(EVENT, (event) => record((event as CustomEvent).detail as Entry));
  window.addEventListener('opencode:message', (event) =>
    record({ type: 'opencode:message', detail: (event as CustomEvent).detail })
  );
  watchInput('shell');
}
