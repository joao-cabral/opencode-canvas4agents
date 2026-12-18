// Shows what the agent does on the canvas: a glow along the canvas edges and a status pill while
// it works, and a cursor that glides to the element each tool call works on, clicks when an edit
// lands and places the artboards it creates. Events come from the studio server
// (`/api/canvases/<key>/activity`, src/activity.ts).
//
// It also draws a placeholder where each artboard of a canvas_create call will land while the
// agent writes it (`draft` events, drafts.ts and draft-layer.ts), and swaps it for the artboard.
//
// canvas4agents/react has no camera API: the camera is read from the world element's transform
// (camera.ts) and moved with synthetic wheel events on the viewport, which the canvas pans by.
import type { CanvasEditor } from 'canvas4agents/react';
import { useEffect, useRef, useState } from 'react';
import './agent-presence.css';
import {
  type AgentEvent,
  type AgentStatus,
  anchorOf,
  curvePoint,
  ENTER_OFFSET,
  easeInOut,
  enqueueEvent,
  FADE_MS,
  glideBend,
  glideDuration,
  glowing,
  HIDE_AFTER_MS,
  lands,
  PAN_MAX_MS,
  type Point,
  PULSE_MS,
  panToShow,
  parseAgentEvent,
  parseAgentStatus,
  placesArtboard,
  type Rect,
  RING_MS,
  STILL_RING_MS,
  USER_IDLE_MS
} from './agent-events.js';
import { activity } from './bridge.js';
import { type Camera, parseCamera } from './camera.js';
import { DraftBox } from './draft-layer.js';
import {
  ARTBOARD_GAP,
  creatingLabel,
  type Draft,
  draftName,
  failureText,
  firstSlotLeft,
  fitCamera,
  parseDraft,
  SWAP_SETTLE_MS,
  SWAP_WAIT_MS,
  slotCount,
  slotHeight,
  slotLefts,
  slotWidth
} from './drafts.js';
import { onHostMessage } from './host-messages.js';
import { hubId } from './use-canvas-files.js';

/** How long a new artboard may take to reach the canvas (the page polls the server every second). */
const PLACE_WAIT_MS = 4000;
/** An element the bridge does not find in this time is pointed at through its artboard. */
const INSPECT_TIMEOUT_MS = 800;
const PLACE_MS = 420;

type View = {
  label: string;
  cursor: boolean;
  glow: boolean;
  status: AgentStatus | undefined;
  stopping: boolean;
  /** What a draft makes ("a new artboard" until its input names it), while one is written. */
  creating: string | undefined;
};

type DraftEntry = {
  draft: Draft;
  boxes: DraftBox[];
  /** World px rects of the placeholders, from the last frame. */
  rects: Rect[];
  /** Once created: the artboards' editor ids, and when each appeared on the canvas. */
  ids?: string[];
  appeared: (number | undefined)[];
  createdAt?: number;
};

type Callbacks = {
  /** A short status line (a draft that ended without artboards). */
  status: (text: string) => void;
  /** Whether placeholders show (an empty canvas hides its hint). */
  drafting: (on: boolean) => void;
};

type Elements = {
  layer: HTMLDivElement;
  drafts: HTMLDivElement;
  cursor: HTMLDivElement;
  arrow: SVGSVGElement;
  ripple: HTMLDivElement;
  ring: HTMLDivElement;
};

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

type Glide = { from: Point; to: Point; start: number; duration: number; bend: number };

/** The cursor, ring, glow and camera moves of one canvas; React renders only the text. */
class Presence {
  #queue: AgentEvent[] = [];
  #running = false;
  #disposed = false;
  #frame = 0;
  /** Cursor position in world px, when shown. */
  #at: Point | undefined;
  #glide: Glide | undefined;
  #enter: number | undefined;
  #hiding: ReturnType<typeof setTimeout> | undefined;
  #ring: { rect: Rect; until: number } | undefined;
  #pan: { total: Point; done: Point; start: number; duration: number } | undefined;
  #camera = '';
  #lastEventAt = 0;
  #lastUserAt = 0;
  #status: AgentStatus | undefined;
  /** The server reported a running turn: turn events arrive, so the glow follows them alone. */
  #turns = false;
  /** When the window said a prompt went out, until the server reports a status (`submitted`). */
  #submittedAt: number | undefined;
  #view: View;
  #placing = new Set<string>();
  #observer: MutationObserver | undefined;
  #offUser: (() => void) | undefined;
  #drafts = new Map<string, DraftEntry>();
  /** Editor ids of artboards that replace a placeholder: they appear without the placing animation. */
  #drafted = new Set<string>();
  /** The camera of an empty canvas once the drafted artboards arrive (it has no world yet). */
  #draftCamera: Camera | undefined;

  constructor(
    private readonly editor: () => CanvasEditor,
    /** The shown file's key: artboard ids on the canvas are `<file key>:<id>`. */
    private readonly canvasKey: string,
    /** The shown file's slug: drafts of other files are not drawn here. */
    private readonly file: string,
    private readonly elements: () => Elements | undefined,
    private readonly render: (view: View) => void,
    private readonly callbacks: Callbacks
  ) {
    this.#view = {
      label: '',
      cursor: false,
      glow: false,
      status: undefined,
      stopping: false,
      creating: undefined
    };
  }

  dispose() {
    for (const entry of this.#drafts.values()) for (const box of entry.boxes) box.element.remove();
    this.#drafts.clear();
    this.#disposed = true;
    cancelAnimationFrame(this.#frame);
    clearTimeout(this.#hiding);
    this.#observer?.disconnect();
    this.#offUser?.();
  }

  receive(event: AgentEvent) {
    this.#lastEventAt = Date.now();
    this.#queue = enqueueEvent(this.#queue, event);
    if (placesArtboard(event) && event.artboard) this.#placing.add(hubId(this.canvasKey, event.artboard));
    this.#loop();
    void this.#run();
  }

  /** The user sent a prompt in this folder: the agent is working until the server tells. */
  submitted() {
    this.#submittedAt = Date.now();
    this.#loop();
  }

  setStatus(status: AgentStatus) {
    this.#status = status;
    this.#submittedAt = undefined;
    if (status.busy) this.#turns = true;
    this.#set({ status, ...(status.busy ? {} : { stopping: false }) });
    this.#loop();
  }

  stopping() {
    this.#set({ stopping: true });
  }

  /** A canvas_create call's input as written so far, or how it ended. */
  draft(draft: Draft) {
    if (draft.file && draft.file !== this.file) return;
    const entry = this.#drafts.get(draft.call);
    this.#lastEventAt = Date.now();
    if (draft.state === 'failed') {
      if (!entry) return;
      for (const box of entry.boxes) void box.remove();
      this.#drafts.delete(draft.call);
      this.callbacks.status(failureText({ ...entry.draft, ...draft, artboards: entry.draft.artboards }));
      this.#draftsChanged();
      return;
    }
    const elements = this.elements();
    if (!elements) return;
    const current = entry ?? { draft, boxes: [], rects: [], appeared: [] };
    current.draft = draft;
    if (!entry) this.#drafts.set(draft.call, current);
    while (current.boxes.length < slotCount(draft)) current.boxes.push(new DraftBox(elements.drafts));
    current.boxes.forEach((box, index) => {
      const artboard = draft.artboards[index];
      box.name = artboard?.name ?? (index === 0 && draft.group ? draft.group : 'New artboard');
      if (artboard?.html) box.html = artboard.html;
      box.writing = draft.state !== 'created';
    });
    if (draft.state === 'created' && !current.ids) {
      current.ids = (draft.ids ?? []).map((id) => hubId(this.canvasKey, id));
      for (const id of current.ids) this.#drafted.add(id);
      current.createdAt = performance.now();
    }
    this.#layoutDrafts();
    if (!entry && this.#pageMode()) {
      // Page view shows one page: the placeholders are hidden and only the pill tells.
      this.#set({ label: creatingLabel(draft) });
    } else if (!entry) {
      // The cursor goes to the placeholder (#newArtboardSpot) and the camera keeps still from now
      // on, so the artboards land where their placeholders are.
      this.#pinCamera();
      this.receive({
        id: 0,
        canvas: this.canvasKey,
        action: 'create',
        label: creatingLabel(draft),
        at: Date.now(),
        phase: 'start'
      });
    } else if (this.#view.label.startsWith('Creating') && draft.state !== 'created') {
      this.#set({ label: creatingLabel(draft) });
    }
    this.#draftsChanged();
    this.#loop();
  }

  #draftsChanged() {
    const writing = [...this.#drafts.values()].find((entry) => entry.draft.state !== 'created');
    this.#set({ creating: writing ? (draftName(writing.draft) ?? 'a new artboard') : undefined });
    this.callbacks.drafting(this.#drafts.size > 0);
  }

  #pageMode(): boolean {
    return Boolean(this.editor().canvasRef.current?.closest('[data-view="page"]'));
  }

  #world(): HTMLElement | null {
    return this.editor().canvasRef.current?.querySelector<HTMLElement>(':scope > .c4a-world') ?? null;
  }

  /**
   * The canvas refits its camera when artboards are added, until the user moves it. A pan of a
   * hundredth of a pixel counts as moving it, so new artboards do not shift the view.
   */
  #pinCamera() {
    if (!this.#world() || this.#pageMode()) return;
    this.#wheel({ x: 0, y: 0.01 });
  }

  /**
   * Lays the placeholders out after the artboards that are not theirs, in the canvas's row, and
   * puts them on screen. Created ones go once their artboard has appeared and had a moment to load.
   */
  #layoutDrafts() {
    const viewport = this.editor().canvasRef.current;
    if (!viewport || !this.#drafts.size) {
      this.#draftCamera = undefined;
      return;
    }
    const mode = this.editor().viewport === 'mobile' ? 'mobile' : 'desktop';
    const mine = new Set([...this.#drafts.values()].flatMap((entry) => entry.ids ?? []));
    const boards = [...viewport.querySelectorAll<HTMLElement>('.c4a-world > .c4a-artboard')].filter(
      (board) => !mine.has(board.dataset.artboardId ?? '')
    );
    const rightmost = boards.length
      ? Math.max(...boards.map((board) => board.offsetLeft + board.offsetWidth))
      : undefined;
    let start = firstSlotLeft(rightmost);
    const height = slotHeight(mode);
    for (const entry of this.#drafts.values()) {
      const widths = entry.boxes.map((_, index) => slotWidth(entry.draft.artboards[index]?.width, mode));
      const lefts = slotLefts(start, widths);
      entry.rects = lefts.map((left, index) => ({ x: left, y: 0, width: widths[index] ?? 0, height }));
      const last = entry.rects.at(-1);
      if (last) start = last.x + last.width + ARTBOARD_GAP;
    }
    this.#draftCamera = this.#world() ? undefined : fitCamera(viewport.clientWidth, start - ARTBOARD_GAP);
    const camera = this.#readCamera();
    const now = performance.now();
    for (const [call, entry] of this.#drafts) {
      entry.boxes.forEach((box, index) => {
        const rect = entry.rects[index];
        if (rect) {
          box.place({
            left: camera.x + rect.x * camera.zoom,
            top: camera.y + rect.y * camera.zoom,
            width: rect.width,
            height: rect.height,
            zoom: camera.zoom
          });
        }
        if (!entry.ids || entry.createdAt === undefined) return;
        const id = entry.ids[index];
        if (id && entry.appeared[index] === undefined && this.#artboard(id)) entry.appeared[index] = now;
        const appeared = entry.appeared[index];
        const settled = appeared !== undefined && now - appeared > SWAP_SETTLE_MS;
        if (!id || settled || now - entry.createdAt > SWAP_WAIT_MS) void box.remove();
      });
      const waiting =
        entry.createdAt !== undefined &&
        now - entry.createdAt <= SWAP_WAIT_MS + SWAP_SETTLE_MS &&
        entry.boxes.some((_, index) => {
          const appeared = entry.appeared[index];
          return entry.ids?.[index] && (appeared === undefined || now - appeared <= SWAP_SETTLE_MS);
        });
      if (entry.createdAt !== undefined && !waiting) {
        this.#drafts.delete(call);
        for (const box of entry.boxes) void box.remove();
        for (const id of entry.ids ?? []) setTimeout(() => this.#drafted.delete(id), PLACE_WAIT_MS);
        this.#draftsChanged();
      }
    }
  }

  /** The user touched the canvas: the camera stays where they put it for a moment. */
  touched() {
    this.#lastUserAt = Date.now();
  }

  #set(patch: Partial<View>) {
    const next = { ...this.#view, ...patch };
    if (Object.entries(patch).every(([key, value]) => this.#view[key as keyof View] === value)) return;
    this.#view = next;
    this.render(next);
  }

  async #run() {
    if (this.#running) return;
    this.#running = true;
    try {
      for (let event = this.#queue.shift(); event && !this.#disposed; event = this.#queue.shift()) {
        await this.#step(event);
      }
    } finally {
      this.#running = false;
    }
  }

  async #step(event: AgentEvent) {
    this.#set({ label: event.label });
    if (event.phase === 'start') {
      if (event.action === 'create' && !event.artboard) return this.#moveTo(this.#newArtboardSpot());
      if (!event.artboard) return;
      const rect = await this.#rectOf(event.artboard, event.target?.nodeId);
      if (rect) await this.#moveTo(anchorOf(rect));
      return;
    }
    if (placesArtboard(event) && event.artboard) return this.#place(event.artboard);
    if (lands(event) && event.artboard) {
      const rect = await this.#rectOf(event.artboard, event.target?.nodeId);
      if (!rect) return;
      await this.#moveTo(anchorOf(rect));
      this.#click(rect);
    }
  }

  /** Shows the cursor at `point`, or glides it there; resolves when it arrives. */
  async #moveTo(point: Point) {
    const camera = this.#readCamera();
    this.#follow(point, camera);
    clearTimeout(this.#hiding);
    this.#hiding = undefined;
    this.#loop();
    if (!this.#at || !this.#view.cursor) {
      this.#at = point;
      this.#glide = undefined;
      this.#enter = reducedMotion() ? undefined : performance.now();
      this.#set({ cursor: true });
      await sleep(reducedMotion() ? 0 : glideDuration(Math.hypot(ENTER_OFFSET.x, ENTER_OFFSET.y)));
      return;
    }
    const from = this.#position(performance.now());
    const distance = Math.hypot(point.x - from.x, point.y - from.y) * camera.zoom;
    if (reducedMotion() || distance < 1) {
      this.#glide = undefined;
      this.#at = point;
      return;
    }
    const duration = glideDuration(distance);
    this.#glide = {
      from,
      to: point,
      start: performance.now(),
      duration,
      bend: glideBend(distance) / camera.zoom
    };
    this.#at = point;
    await sleep(duration);
  }

  /** Brings a point that is off-screen into view, unless the user is moving around. */
  #follow(point: Point, camera: Camera) {
    const viewport = this.editor().canvasRef.current;
    // An empty canvas has no camera to move yet: a pan now would keep it from fitting the
    // artboards that arrive.
    // Page view places its page itself.
    if (!viewport || !this.#world() || this.#pageMode() || Date.now() - this.#lastUserAt < USER_IDLE_MS)
      return;
    const screen = { x: camera.x + point.x * camera.zoom, y: camera.y + point.y * camera.zoom };
    const total = panToShow(screen, { width: viewport.clientWidth, height: viewport.clientHeight });
    if (!total) return;
    if (reducedMotion()) {
      this.#wheel(total);
      return;
    }
    this.#pan = {
      total,
      done: { x: 0, y: 0 },
      start: performance.now(),
      duration: Math.min(PAN_MAX_MS, glideDuration(Math.hypot(total.x, total.y)))
    };
  }

  /** The canvas pans by wheel deltas; this is the only way to move its camera from outside. */
  #wheel(delta: Point) {
    const viewport = this.editor().canvasRef.current;
    if (!viewport || (!delta.x && !delta.y)) return;
    const box = viewport.getBoundingClientRect();
    viewport.dispatchEvent(
      new WheelEvent('wheel', {
        deltaX: delta.x,
        deltaY: delta.y,
        deltaMode: 0,
        clientX: box.left + box.width / 2,
        clientY: box.top + box.height / 2,
        bubbles: true,
        cancelable: true
      })
    );
  }

  #click(rect: Rect) {
    const elements = this.elements();
    const still = reducedMotion();
    this.#ring = { rect, until: performance.now() + (still ? STILL_RING_MS : RING_MS) };
    if (elements && !still) {
      elements.arrow.animate(
        [{ transform: 'scale(1)' }, { transform: 'scale(0.8)', offset: 0.35 }, { transform: 'scale(1)' }],
        { duration: PULSE_MS, easing: 'ease-out' }
      );
      elements.ripple.animate(
        [
          { opacity: 0.7, transform: 'translate(-50%, -50%) scale(0.2)' },
          { opacity: 0, transform: 'translate(-50%, -50%) scale(1)' }
        ],
        { duration: PULSE_MS, easing: 'ease-out' }
      );
      elements.ring.animate(
        [{ opacity: 0 }, { opacity: 1, offset: 0.15 }, { opacity: 1, offset: 0.6 }, { opacity: 0 }],
        {
          duration: RING_MS,
          easing: 'ease-out'
        }
      );
    } else if (elements) {
      elements.ring.animate([{ opacity: 1 }, { opacity: 1 }], { duration: STILL_RING_MS });
    }
    this.#loop();
  }

  /** A new artboard fades and scales in from the cursor, which then points at it. */
  async #place(artboardId: string) {
    const id = hubId(this.canvasKey, artboardId);
    this.#watchPlacements();
    const until = Date.now() + PLACE_WAIT_MS;
    let element = this.#artboard(id);
    while (!element && Date.now() < until && !this.#disposed) {
      await sleep(50);
      element = this.#artboard(id);
    }
    if (!element) return;
    if (this.#placing.delete(id) && !this.#drafted.has(id)) this.#animatePlacement(element);
    const rect = await this.#rectOf(artboardId);
    if (!rect) return;
    // Over a placeholder the cursor stays near the top, where it was, so the view does not move
    // down a tall page.
    const top = this.#drafted.has(id) ? { ...rect, height: Math.min(rect.height, 480) } : rect;
    await this.#moveTo(anchorOf(top));
    this.#click(rect);
  }

  /** Catches a placed artboard as it is added, before it is painted. */
  #watchPlacements() {
    const viewport = this.editor().canvasRef.current;
    if (this.#observer || !viewport) return;
    this.#observer = new MutationObserver(() => {
      for (const id of this.#placing) {
        const element = this.#artboard(id);
        if (element && this.#placing.delete(id) && !this.#drafted.has(id)) this.#animatePlacement(element);
      }
    });
    this.#observer.observe(viewport, { childList: true, subtree: true });
  }

  #animatePlacement(element: HTMLElement) {
    if (reducedMotion()) return;
    const from = this.#position(performance.now());
    const origin = `${from.x - element.offsetLeft}px ${Math.max(0, from.y - element.offsetTop)}px`;
    element.animate(
      [
        { opacity: 0, transform: 'scale(0.9)', transformOrigin: origin },
        { opacity: 1, transform: 'scale(1)', transformOrigin: origin }
      ],
      { duration: PLACE_MS, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)', fill: 'backwards' }
    );
  }

  #artboard(id: string): HTMLElement | null {
    return (
      this.editor().canvasRef.current?.querySelector<HTMLElement>(
        `.c4a-artboard[data-artboard-id="${CSS.escape(id)}"]`
      ) ?? null
    );
  }

  /** An artboard, or an element in it, in world px. */
  async #rectOf(artboardId: string, nodeId?: string): Promise<Rect | undefined> {
    const id = hubId(this.canvasKey, artboardId);
    const element = this.#artboard(id);
    if (!element) return undefined;
    const page = element.querySelector<HTMLElement>('.c4a-artboard-page');
    const box = {
      x: element.offsetLeft,
      y: element.offsetTop,
      width: element.offsetWidth,
      height: page?.offsetHeight ?? element.offsetHeight
    };
    if (!nodeId) return box;
    const node = await Promise.race([
      this.editor()
        .commandsFor(id)
        .inspect(nodeId)
        .catch(() => null),
      sleep(INSPECT_TIMEOUT_MS).then(() => null)
    ]);
    const rect = node?.rect;
    if (!rect || rect.width <= 0 || rect.height <= 0) return box;
    return { x: box.x + rect.x, y: box.y + rect.y, width: rect.width, height: rect.height };
  }

  /** Right of the rightmost artboard, where new ones go; the middle of the view on an empty canvas. */
  #newArtboardSpot(): Point {
    const drafts = [...this.#drafts.values()];
    const rect = (drafts.find((entry) => entry.draft.state !== 'created') ?? drafts.at(-1))?.rects[0];
    if (rect) return anchorOf({ ...rect, height: Math.min(rect.height, 480) });
    const viewport = this.editor().canvasRef.current;
    const boards = [...(viewport?.querySelectorAll<HTMLElement>('.c4a-world > .c4a-artboard') ?? [])];
    if (boards.length) {
      const right = Math.max(...boards.map((board) => board.offsetLeft + board.offsetWidth));
      return { x: right + 96, y: 160 };
    }
    const camera = this.#readCamera();
    return {
      x: ((viewport?.clientWidth ?? 0) / 2 - camera.x) / camera.zoom,
      y: ((viewport?.clientHeight ?? 0) / 2 - camera.y) / camera.zoom
    };
  }

  #readCamera(): Camera {
    const world = this.#world();
    return (world && parseCamera(world.style.transform)) || this.#draftCamera || { x: 0, y: 0, zoom: 1 };
  }

  #position(now: number): Point {
    const glide = this.#glide;
    if (!glide) return this.#at ?? { x: 0, y: 0 };
    const t = (now - glide.start) / glide.duration;
    if (t >= 1) {
      this.#glide = undefined;
      return glide.to;
    }
    return curvePoint(glide.from, glide.to, easeInOut(t), glide.bend);
  }

  #loop() {
    if (!this.#frame && !this.#disposed) this.#frame = requestAnimationFrame(() => this.#tick());
  }

  #tick() {
    this.#frame = 0;
    const elements = this.elements();
    const viewport = this.editor().canvasRef.current;
    if (!elements || !viewport) {
      this.#loop();
      return;
    }
    this.#listenForUser(viewport);
    const now = performance.now();
    this.#fitLayer(elements.layer, viewport);

    if (this.#pan) {
      const pan = this.#pan;
      const t = Math.min(1, (now - pan.start) / pan.duration);
      const want = { x: pan.total.x * easeInOut(t), y: pan.total.y * easeInOut(t) };
      this.#wheel({ x: want.x - pan.done.x, y: want.y - pan.done.y });
      pan.done = want;
      if (t >= 1) this.#pan = undefined;
    }
    this.#layoutDrafts();
    const camera = this.#readCamera();
    const key = `${camera.x},${camera.y},${camera.zoom}`;
    if (this.#camera && key !== this.#camera && !this.#pan) this.touched();
    this.#camera = key;

    if (this.#view.cursor && this.#at) {
      const at = this.#position(now);
      let x = camera.x + at.x * camera.zoom;
      let y = camera.y + at.y * camera.zoom;
      if (this.#enter !== undefined) {
        const duration = glideDuration(Math.hypot(ENTER_OFFSET.x, ENTER_OFFSET.y));
        const t = Math.min(1, (now - this.#enter) / duration);
        const rest = 1 - easeInOut(t);
        x += ENTER_OFFSET.x * rest;
        y += ENTER_OFFSET.y * rest;
        if (t >= 1) this.#enter = undefined;
      }
      // The arrow's tip sits 1 px into its box (room for the stroke).
      elements.cursor.style.transform = `translate3d(${x - 1}px, ${y - 1}px, 0)`;
    }

    if (this.#ring && now > this.#ring.until) this.#ring = undefined;
    elements.ring.hidden = !this.#ring;
    if (this.#ring) {
      const { rect } = this.#ring;
      const style = elements.ring.style;
      style.left = `${camera.x + rect.x * camera.zoom - 4}px`;
      style.top = `${camera.y + rect.y * camera.zoom - 4}px`;
      style.width = `${rect.width * camera.zoom + 8}px`;
      style.height = `${rect.height * camera.zoom + 8}px`;
    }

    const idle = !this.#running && !this.#queue.length && !this.#glide;
    const drafting = [...this.#drafts.values()].some((entry) => entry.draft.state !== 'created');
    if (
      this.#view.cursor &&
      idle &&
      !drafting &&
      !this.#hiding &&
      Date.now() - this.#lastEventAt > HIDE_AFTER_MS
    ) {
      this.#set({ cursor: false });
      this.#hiding = setTimeout(() => {
        this.#hiding = undefined;
        if (!this.#view.cursor) this.#at = undefined;
      }, FADE_MS);
    }
    const glow =
      glowing(this.#status, this.#lastEventAt, Date.now(), this.#turns, this.#submittedAt) ||
      this.#drafts.size > 0;
    this.#set({ glow });

    const moving = Boolean(this.#glide || this.#pan || this.#ring || this.#enter !== undefined);
    if (glow || moving || this.#view.cursor || this.#hiding || !idle || this.#drafts.size) {
      // The window redraws the embed only while the page reports activity (bridge.ts).
      activity();
      this.#loop();
    }
  }

  /** Puts the layer exactly over the canvas viewport (the side panels sit beside it). */
  #fitLayer(layer: HTMLDivElement, viewport: HTMLElement) {
    const parent = layer.offsetParent?.getBoundingClientRect();
    const box = viewport.getBoundingClientRect();
    if (!parent) return;
    const style = layer.style;
    const left = `${box.left - parent.left}px`;
    const top = `${box.top - parent.top}px`;
    if (style.left !== left) style.left = left;
    if (style.top !== top) style.top = top;
    if (style.width !== `${box.width}px`) style.width = `${box.width}px`;
    if (style.height !== `${box.height}px`) style.height = `${box.height}px`;
  }

  #listenForUser(viewport: HTMLElement) {
    if (this.#offUser) return;
    const touched = (event: Event) => {
      if (event.isTrusted) this.touched();
    };
    const types = ['pointerdown', 'wheel', 'keydown'] as const;
    for (const type of types) viewport.addEventListener(type, touched, { capture: true, passive: true });
    this.#offUser = () => {
      for (const type of types) viewport.removeEventListener(type, touched, { capture: true });
    };
  }
}

function Sparkles({ size }: { size: number }) {
  return (
    <svg aria-hidden="true" fill="currentColor" height={size} viewBox="0 0 16 16" width={size}>
      <path d="M6.5 1.5l1.2 3.6 3.6 1.2-3.6 1.2-1.2 3.6-1.2-3.6L1.7 6.3l3.6-1.2z" />
      <path d="M12 9l.7 1.8 1.8.7-1.8.7L12 14l-.7-1.8-1.8-.7 1.8-.7z" />
    </svg>
  );
}

type Props = {
  editor: CanvasEditor;
  /** The project folder's key (its activity stream). */
  canvasKey: string;
  /** The key and slug of the canvas file shown. */
  fileKey: string;
  file: string;
  /**
   * The agent works in another file of the project: `event` for a tool call, `draft` for
   * artboards it writes there.
   */
  onOtherFile: (file: string, what: { event?: AgentEvent; draft?: Draft }) => void;
  /** A short status line, for a draft that ended without artboards. */
  onStatus: (text: string) => void;
  /** Placeholders of artboards being written show (or stopped showing). */
  onDrafting: (on: boolean) => void;
};

/** The agent's glow, status pill and cursor over the canvas of `canvasKey`. */
export function AgentPresence({
  editor,
  canvasKey,
  fileKey,
  file,
  onStatus,
  onDrafting,
  onOtherFile
}: Props) {
  const layer = useRef<HTMLDivElement>(null);
  const drafts = useRef<HTMLDivElement>(null);
  const callbacks = useRef({ status: onStatus, drafting: onDrafting, other: onOtherFile });
  callbacks.current = { status: onStatus, drafting: onDrafting, other: onOtherFile };
  const cursor = useRef<HTMLDivElement>(null);
  const arrow = useRef<SVGSVGElement>(null);
  const ripple = useRef<HTMLDivElement>(null);
  const ring = useRef<HTMLDivElement>(null);
  const editorRef = useRef(editor);
  editorRef.current = editor;
  const presence = useRef<Presence>(undefined);
  const [view, setView] = useState<View>({
    label: '',
    cursor: false,
    glow: false,
    status: undefined,
    stopping: false,
    creating: undefined
  });

  useEffect(() => {
    const instance = new Presence(
      () => editorRef.current,
      fileKey,
      file,
      () =>
        layer.current && drafts.current && cursor.current && arrow.current && ripple.current && ring.current
          ? {
              layer: layer.current,
              drafts: drafts.current,
              cursor: cursor.current,
              arrow: arrow.current,
              ripple: ripple.current,
              ring: ring.current
            }
          : undefined,
      setView,
      {
        status: (text) => callbacks.current.status(text),
        drafting: (on) => callbacks.current.drafting(on)
      }
    );
    presence.current = instance;
    const source = new EventSource(`/api/canvases/${encodeURIComponent(canvasKey)}/activity`);
    source.addEventListener('agent', (message) => {
      const event = parseAgentEvent(JSON.parse((message as MessageEvent<string>).data));
      if (!event || event.canvas !== canvasKey) return;
      if (event.file && event.file !== file) callbacks.current.other(event.file, { event });
      else instance.receive(event);
    });
    source.addEventListener('draft', (message) => {
      const draft = parseDraft(JSON.parse((message as MessageEvent<string>).data));
      if (!draft) return;
      if (draft.file && draft.file !== file) callbacks.current.other(draft.file, { draft });
      else instance.draft(draft);
    });
    source.addEventListener('status', (message) => {
      const status = parseAgentStatus(JSON.parse((message as MessageEvent<string>).data));
      if (status) instance.setStatus(status);
    });
    // The window posts this as the user sends a prompt in a session of this folder (gui/init.js).
    const offHost = onHostMessage((message) => {
      if (message.type === 'submitted') instance.submitted();
    });
    return () => {
      offHost();
      source.close();
      instance.dispose();
      presence.current = undefined;
      callbacks.current.drafting(false);
    };
  }, [canvasKey, fileKey, file]);

  // Selecting or hovering in an artboard counts as touching the canvas.
  const { hover, selection } = editor;
  useEffect(() => {
    if (hover || selection) presence.current?.touched();
  }, [hover, selection]);

  const stop = async () => {
    presence.current?.stopping();
    await fetch(`/api/canvases/${encodeURIComponent(canvasKey)}/stop`, { method: 'POST' }).catch(() => {});
  };

  const working = view.glow;
  return (
    <div className="agent-presence" ref={layer}>
      <div className="agent-drafts" ref={drafts} />
      <div className="agent-glow" data-on={working || undefined} />
      <div className="agent-ring" hidden ref={ring} />
      <div className="agent-cursor" data-visible={view.cursor || undefined} ref={cursor}>
        <div className="agent-ripple" ref={ripple} />
        <svg
          aria-hidden="true"
          className="agent-arrow"
          height="20"
          ref={arrow}
          viewBox="-1 -1 18 20"
          width="18"
        >
          <path
            d="M0 0l16 6.5-7 2-3 7z"
            fill="#a069ff"
            stroke="#ffffff"
            strokeLinejoin="round"
            strokeWidth="1.25"
          />
        </svg>
        {view.label ? (
          <div className="agent-cursor-label">
            <Sparkles size={11} />
            <span>{view.label}</span>
          </div>
        ) : null}
      </div>
      <div className="agent-pill" data-on={working || undefined}>
        <span className="agent-pill-icon">
          <Sparkles size={14} />
        </span>
        <span className="agent-pill-text">
          <strong>
            {view.stopping
              ? 'Stopping the agent'
              : view.creating
                ? `Agent is creating ${view.creating}`
                : 'Agent is working'}
          </strong>
          {view.label && !view.stopping && !view.creating ? (
            <span className="agent-pill-detail">{view.label}</span>
          ) : null}
        </span>
        {view.status?.canStop ? (
          <button
            className="agent-pill-stop"
            disabled={view.stopping}
            onClick={() => void stop()}
            title="Stop the agent's turn"
            type="button"
          >
            Stop
          </button>
        ) : null}
      </div>
      <div aria-live="polite" className="agent-live" role="status">
        {working && view.creating
          ? `Agent is creating ${view.creating}`
          : working && view.label
            ? `Agent: ${view.label}`
            : ''}
      </div>
    </div>
  );
}
