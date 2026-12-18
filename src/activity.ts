// What the agent is doing on a canvas, for the Studio to show: a cursor on the element a tool works
// on, a status pill and a glow while the agent's turn runs. The tools publish events, the plugin
// reports when a session that used them starts and ends a turn, and the studio server streams both
// to the page (`GET /api/canvases/<key>/activity`, server-sent events).
import type { AppliedOperation, Operation } from 'canvas4agents/agent';
import type { Draft } from './drafts.js';

/** Events kept to replay to a page that reconnects. */
export const EVENT_LIMIT = 50;
/** A reconnecting page gets the events of the last this many ms again, not older ones. */
export const REPLAY_MS = 5000;
/**
 * A busy session that sent no signal (tool call or turn event) for this long counts as idle, so a
 * lost end event cannot keep the glow on forever.
 */
export const BUSY_STALE_MS = 10 * 60_000;

export type AgentAction = 'create' | 'edit' | 'read' | 'look' | 'capture' | 'comments' | 'reply';

/** The element a tool works on: a path id from canvas_describe (`1.0.2`). */
export interface AgentTarget {
  readonly nodeId: string;
}

export interface AgentEvent {
  /** Grows by one per event in this process; the stream's event id. */
  readonly id: number;
  /** The project folder's key. */
  readonly canvas: string;
  /** The slug of the canvas file the tool works on (`src/project.ts`). */
  readonly file?: string;
  /** The artboard id, without the canvas key. */
  readonly artboard?: string;
  readonly target?: AgentTarget;
  readonly action: AgentAction;
  readonly label: string;
  /** Milliseconds since the epoch. */
  readonly at: number;
  readonly phase: 'start' | 'end';
  /** End events: whether the call did what it was asked. */
  readonly ok?: boolean;
}

export type AgentEventInput = Omit<AgentEvent, 'id' | 'at'>;

/** Whether an agent turn that used this canvas is running, and whether the Studio can stop it. */
export interface AgentStatus {
  readonly busy: boolean;
  readonly canStop: boolean;
}

export type ActivityMessage =
  | { readonly type: 'agent'; readonly event: AgentEvent }
  | { readonly type: 'status'; readonly status: AgentStatus }
  | { readonly type: 'draft'; readonly draft: Draft };

type Listener = (message: ActivityMessage) => void;

interface SessionState {
  canvas: string;
  busy: boolean;
  at: number;
}

/** The events and turn state of every canvas, once per process (on the studio runtime). */
export class Activity {
  #seq = 0;
  #events: AgentEvent[] = [];
  #listeners = new Map<string, Set<Listener>>();
  #sessions = new Map<string, SessionState>();
  #stoppers = new Map<string, (sessionID: string) => Promise<boolean>>();
  /** Turn events arrive: only then does a tool call mark its session busy. */
  #tracking = false;

  publish(input: AgentEventInput, now = Date.now()): AgentEvent {
    const event: AgentEvent = { ...input, id: ++this.#seq, at: now };
    this.#events.push(event);
    if (this.#events.length > EVENT_LIMIT) this.#events.splice(0, this.#events.length - EVENT_LIMIT);
    this.#emit(event.canvas, { type: 'agent', event });
    return event;
  }

  /** Recent events of a canvas after event `lastId`, for a page that reconnects. */
  since(canvas: string, lastId: number, now = Date.now()): AgentEvent[] {
    return this.#events.filter(
      (event) => event.canvas === canvas && event.id > lastId && now - event.at <= REPLAY_MS
    );
  }

  subscribe(canvas: string, listener: Listener): () => void {
    const set = this.#listeners.get(canvas) ?? new Set();
    set.add(listener);
    this.#listeners.set(canvas, set);
    return () => {
      set.delete(listener);
      if (!set.size) this.#listeners.delete(canvas);
    };
  }

  /** A session called a tool of this canvas: its turn is running. */
  touch(canvas: string, sessionID: string, now = Date.now()): void {
    const session = this.#sessions.get(sessionID);
    const before = this.status(canvas, now).busy;
    this.#sessions.set(sessionID, { canvas, busy: this.#tracking || Boolean(session?.busy), at: now });
    if (this.status(canvas, now).busy !== before) this.#emitStatus(canvas, now);
  }

  /** A session's turn started or ended; sessions that never used a canvas are ignored. */
  execution(sessionID: string, busy: boolean, now = Date.now()): void {
    this.#tracking = true;
    const session = this.#sessions.get(sessionID);
    if (!session) return;
    const before = this.status(session.canvas, now).busy;
    session.busy = busy;
    session.at = now;
    if (this.status(session.canvas, now).busy !== before) this.#emitStatus(session.canvas, now);
  }

  /** Artboards being written (drafts.ts); not replayed, a page that connects gets the current ones. */
  draft(draft: Draft): void {
    this.#emit(draft.canvas, { type: 'draft', draft });
  }

  status(canvas: string, now = Date.now()): AgentStatus {
    const busy = this.#busySessions(canvas, now).length > 0;
    return { busy, canStop: busy && this.#stoppers.has(canvas) };
  }

  /** How the Studio stops the running turn of a canvas (the plugin's session interrupt). */
  setStopper(canvas: string, stop: (sessionID: string) => Promise<boolean>): () => void {
    this.#stoppers.set(canvas, stop);
    return () => {
      if (this.#stoppers.get(canvas) === stop) this.#stoppers.delete(canvas);
    };
  }

  /** Stops every running turn that used this canvas; answers how many stopped. */
  async stop(canvas: string, now = Date.now()): Promise<number> {
    const stop = this.#stoppers.get(canvas);
    if (!stop) return 0;
    const results = await Promise.all(
      this.#busySessions(canvas, now).map((sessionID) => stop(sessionID).catch(() => false))
    );
    return results.filter(Boolean).length;
  }

  #busySessions(canvas: string, now: number): string[] {
    return [...this.#sessions]
      .filter(([, s]) => s.canvas === canvas && s.busy && now - s.at < BUSY_STALE_MS)
      .map(([id]) => id);
  }

  #emitStatus(canvas: string, now: number): void {
    this.#emit(canvas, { type: 'status', status: this.status(canvas, now) });
  }

  #emit(canvas: string, message: ActivityMessage): void {
    for (const listener of this.#listeners.get(canvas) ?? []) {
      try {
        listener(message);
      } catch {
        // A closed stream; its close handler unsubscribes it.
      }
    }
  }
}

/** One server-sent event. */
export function sse(message: ActivityMessage): string {
  const data = JSON.stringify(
    message.type === 'agent' ? message.event : message.type === 'status' ? message.status : message.draft
  );
  const id = message.type === 'agent' ? `id: ${message.event.id}\n` : '';
  return `${id}event: ${message.type}\ndata: ${data}\n\n`;
}

const TAG_WORDS: Record<string, string> = {
  a: 'link',
  article: 'article',
  aside: 'sidebar',
  blockquote: 'quote',
  body: 'page',
  button: 'button',
  figure: 'figure',
  footer: 'footer',
  form: 'form',
  h1: 'heading',
  h2: 'heading',
  h3: 'heading',
  h4: 'heading',
  h5: 'heading',
  h6: 'heading',
  header: 'header',
  hr: 'divider',
  img: 'image',
  input: 'field',
  label: 'label',
  li: 'list item',
  main: 'main content',
  nav: 'navigation',
  ol: 'list',
  p: 'paragraph',
  picture: 'image',
  section: 'section',
  select: 'field',
  svg: 'icon',
  table: 'table',
  textarea: 'field',
  ul: 'list',
  video: 'video'
};

/** Tags that say little about the element: a class or id in the selector names it better. */
const GENERIC = new Set(['div', 'span', 'section']);

/** A short name for an element, such as "button" or "pricing card" (from `.pricing-card`). */
export function thingOf(tag: string | undefined, selector?: string): string {
  const lower = tag?.toLowerCase();
  if (!lower || GENERIC.has(lower)) {
    const last =
      selector
        ?.trim()
        .split(/[\s>+~]+/)
        .at(-1) ?? '';
    const name = /[#.]([A-Za-z][\w-]*)/.exec(last)?.[1];
    if (name)
      return name
        .replace(/[-_]+/g, ' ')
        .replace(/([a-z])([A-Z])/g, '$1 $2')
        .toLowerCase();
  }
  if (lower && TAG_WORDS[lower]) return TAG_WORDS[lower];
  return lower === 'div' || lower === 'span' || !lower ? 'element' : lower;
}

const VERBS: Record<Operation['op'], string> = {
  replace: 'Replacing the',
  setHtml: 'Editing the',
  setText: 'Writing the',
  setAttributes: 'Editing the',
  remove: 'Removing the',
  insertBefore: 'Adding next to the',
  insertAfter: 'Adding next to the',
  prepend: 'Adding to the',
  append: 'Adding to the',
  appendCss: 'Styling'
};

/**
 * What a canvas_apply call does, in a few words: "Editing the button", "Styling Home",
 * "Writing the heading (+2)". `applied` (from a dry run or the result) gives the tags.
 */
export function editLabel(
  operations: readonly Operation[],
  applied: readonly Pick<AppliedOperation, 'tag'>[] | undefined,
  artboardName: string
): string {
  const first = operations[0];
  if (!first) return `Editing ${artboardName}`;
  const more = operations.length > 1 ? ` (+${operations.length - 1})` : '';
  if (first.op === 'appendCss') return `Styling ${artboardName}${more}`;
  return `${VERBS[first.op] ?? 'Editing the'} ${thingOf(applied?.[0]?.tag, first.selector)}${more}`;
}

/** The label and action of the other tools. */
export function callLabel(
  tool: 'read' | 'describe' | 'capture' | 'list' | 'components' | 'context' | 'comments' | 'reply',
  artboardName?: string
): { action: AgentAction; label: string } {
  switch (tool) {
    case 'read':
      return { action: 'read', label: `Reading ${artboardName ?? 'the artboard'}` };
    case 'describe':
      return { action: 'look', label: `Looking at ${artboardName ?? 'the artboard'}` };
    case 'capture':
      return { action: 'capture', label: `Checking how ${artboardName ?? 'it'} looks` };
    case 'list':
      return { action: 'look', label: 'Looking at the canvas' };
    case 'components':
      return { action: 'look', label: 'Looking at the project components' };
    case 'context':
      return { action: 'look', label: 'Reading the design brief' };
    case 'comments':
      return {
        action: 'comments',
        label: artboardName ? `Reading comments on ${artboardName}` : 'Reading comments'
      };
    case 'reply':
      return { action: 'reply', label: 'Replying to a comment' };
  }
}

/** The label of canvas_create: the group of variations, or the one artboard's name. */
export function createLabel(group: string | undefined, names: readonly string[]): string {
  return `Creating ${group ?? names[0] ?? 'an artboard'}`;
}
