// Artboards the agent is still writing: a canvas_create call from the moment its input starts
// streaming until the tool created the artboards or the call failed. The plugin feeds the host's
// tool input events in (src/host/server.ts, DRAFT_EVENTS), the canvas_create tool reports the ids
// it created, and the Studio draws a placeholder per artboard where it will land, with what the
// input holds so far.
//
// The Studio gets the parsed state, not the raw input: names, widths and the HTML read so far per
// artboard. One reader per call lives here, the page needs no parser, every message replaces the
// last one (so the throttle can drop intermediate ones and a page that connects late gets the whole
// state at once), and the HTML is never sent twice per message as raw JSON plus parsed text.
import { type DraftArtboard, draftInput, PartialJsonReader } from './partial-json.js';

/** The canvas_create tool's name, as the host reports it in `session.tool.input.started`. */
export const CREATE_TOOL = 'canvas_create';
/** A call's state goes to the Studio at most this often while its input streams. */
export const DRAFT_PUSH_MS = 300;
/** Input kept per call: the same bound as an artboard the Studio may save. Past it the preview stops growing. */
export const DRAFT_INPUT_LIMIT = 4 * 1024 * 1024;
/** HTML per artboard sent to the Studio; the preview shows the start of a longer page. */
export const DRAFT_HTML_LIMIT = 256 * 1024;
/** Calls kept at once; a new one past this drops the oldest. */
export const DRAFT_LIMIT = 8;
/**
 * A call without any event for this long is dropped. OpenCode 2.6.4 sends nothing between the
 * start and the end of a tool's input, and writing a large page can take minutes.
 */
export const DRAFT_IDLE_MS = 10 * 60_000;

export type DraftState = 'writing' | 'creating' | 'created' | 'failed';
export type DraftEndReason = 'failed' | 'interrupted' | 'abandoned' | 'timeout';

/** What the Studio gets (server-sent event `draft`). */
export interface Draft {
  /** The tool call id. */
  readonly call: string;
  /** The project folder's key. */
  readonly canvas: string;
  /** The slug of the canvas file the artboards go to, as far as the input tells. */
  readonly file?: string;
  readonly state: DraftState;
  readonly group?: string;
  readonly artboards: readonly DraftArtboard[];
  /** `created`: the new artboards' ids, in the order of `artboards`. */
  readonly ids?: readonly string[];
  /** `failed`: why. */
  readonly reason?: DraftEndReason;
  /** Some HTML was left out (the input or an artboard is past its limit). */
  readonly truncated?: boolean;
  /** Milliseconds since the epoch. */
  readonly at: number;
}

interface Call {
  call: string;
  canvas: string;
  sessionID: string;
  /** The plugin instance whose event subscription started it; only its events count. */
  owner: unknown;
  state: DraftState;
  reader: PartialJsonReader;
  /** The input was cut at {@link DRAFT_INPUT_LIMIT}. */
  cut: boolean;
  /** The full input from `session.tool.input.ended`, once known. */
  final?: string;
  /** The file the tool created the artboards in. */
  file?: string;
  lastPush: number;
  timer: ReturnType<typeof setTimeout> | undefined;
  idle: ReturnType<typeof setTimeout> | undefined;
}

export type FileResolver = (canvas: string, file: string | undefined) => string | undefined;

export interface DraftStart {
  readonly call: string;
  readonly canvas: string;
  readonly sessionID: string;
}

/**
 * The drafts of every canvas, once per process. Every Location's plugin instance may get the same
 * event, so a call belongs to the instance that saw its start first and the others' events for it
 * are ignored.
 */
export class Drafts {
  #calls = new Map<string, Call>();
  readonly #emit: (draft: Draft) => void;
  readonly #clock: () => number;
  readonly #fileOf: FileResolver;

  /**
   * `fileOf` answers the slug of the file a call's artboards go to, from the project key and the
   * `file` of its input (undefined: the project's default file).
   */
  constructor(
    emit: (draft: Draft) => void,
    clock: () => number = Date.now,
    fileOf: FileResolver = () => undefined
  ) {
    this.#emit = emit;
    this.#clock = clock;
    this.#fileOf = fileOf;
  }

  /** A canvas_create input started streaming; false when another instance has it already. */
  start(owner: unknown, input: DraftStart): boolean {
    if (this.#calls.has(input.call)) return false;
    while (this.#calls.size >= DRAFT_LIMIT) {
      const oldest = this.#calls.keys().next().value;
      if (oldest === undefined) break;
      this.#drop(oldest);
    }
    const call: Call = {
      ...input,
      owner,
      state: 'writing',
      reader: new PartialJsonReader(),
      cut: false,
      lastPush: 0,
      timer: undefined,
      idle: undefined
    };
    this.#calls.set(input.call, call);
    this.#push(call);
    this.#touch(call);
    return true;
  }

  /** More of the input; the Studio hears of it at most every {@link DRAFT_PUSH_MS}. */
  append(owner: unknown, id: string, delta: string): void {
    const call = this.#writing(owner, id);
    if (!call || call.final !== undefined) return;
    this.#touch(call);
    if (call.cut) return;
    const room = DRAFT_INPUT_LIMIT - call.reader.length;
    call.reader.push(room < delta.length ? delta.slice(0, Math.max(0, room)) : delta);
    if (room < delta.length) call.cut = true;
    this.#schedule(call);
  }

  /** The whole input is known: it replaces what the deltas built, which may be nothing. */
  ended(owner: unknown, id: string, text: string): void {
    const call = this.#writing(owner, id);
    if (!call) return;
    this.#touch(call);
    const reader = new PartialJsonReader();
    reader.push(text.length > DRAFT_INPUT_LIMIT ? text.slice(0, DRAFT_INPUT_LIMIT) : text);
    call.reader = reader;
    call.cut = text.length > DRAFT_INPUT_LIMIT;
    call.final = text;
    this.#push(call);
  }

  /** The host called the tool with the input. */
  called(owner: unknown, id: string): void {
    const call = this.#writing(owner, id);
    if (!call) return;
    this.#touch(call);
    call.state = 'creating';
    this.#push(call);
  }

  /** The tool made the artboards (from the tool itself, so any instance), in the file `file`. */
  created(id: string, ids: readonly string[], file?: string): void {
    const call = this.#calls.get(id);
    if (!call) return;
    call.state = 'created';
    if (file) call.file = file;
    this.#finish(call, { ids });
  }

  /** The call ended without artboards. */
  failed(id: string, reason: DraftEndReason): void {
    const call = this.#calls.get(id);
    if (!call) return;
    call.state = 'failed';
    this.#finish(call, { reason });
  }

  /** The tool reported success; a call the tool did not report as created goes away quietly. */
  succeeded(id: string): void {
    if (this.#calls.has(id)) this.created(id, []);
  }

  /** A session's turn ended: its calls that made nothing are over. */
  turnEnded(sessionID: string, interrupted: boolean): void {
    for (const call of [...this.#calls.values()]) {
      if (call.sessionID === sessionID) this.failed(call.call, interrupted ? 'interrupted' : 'abandoned');
    }
  }

  /** The drafts of a canvas now, for a page that connects. */
  of(canvas: string): Draft[] {
    return [...this.#calls.values()]
      .filter((call) => call.canvas === canvas)
      .map((call) => this.#draft(call));
  }

  /** Whether a call is tracked. */
  has(id: string): boolean {
    return this.#calls.has(id);
  }

  /** A call of this owner whose input is still being written. */
  #writing(owner: unknown, id: string): Call | undefined {
    const call = this.#calls.get(id);
    return call && call.owner === owner && call.state === 'writing' ? call : undefined;
  }

  #schedule(call: Call) {
    if (call.timer) return;
    const wait = Math.max(0, call.lastPush + DRAFT_PUSH_MS - this.#clock());
    call.timer = setTimeout(() => {
      call.timer = undefined;
      if (this.#calls.get(call.call) === call) this.#push(call);
    }, wait);
    call.timer.unref?.();
  }

  #touch(call: Call) {
    clearTimeout(call.idle);
    call.idle = setTimeout(() => this.failed(call.call, 'timeout'), DRAFT_IDLE_MS);
    call.idle.unref?.();
  }

  #push(call: Call, extra: Partial<Draft> = {}) {
    clearTimeout(call.timer);
    call.timer = undefined;
    call.lastPush = this.#clock();
    this.#emit({ ...this.#draft(call), ...extra });
  }

  #finish(call: Call, extra: Partial<Draft>) {
    this.#push(call, extra);
    this.#drop(call.call);
  }

  #drop(id: string) {
    const call = this.#calls.get(id);
    if (!call) return;
    clearTimeout(call.timer);
    clearTimeout(call.idle);
    this.#calls.delete(id);
  }

  #draft(call: Call): Draft {
    const input = draftInput(call.reader.root);
    let truncated = call.cut;
    const artboards = input.artboards.map((artboard) => {
      if (artboard.html.length <= DRAFT_HTML_LIMIT) return artboard;
      truncated = true;
      return { ...artboard, html: artboard.html.slice(0, DRAFT_HTML_LIMIT), done: false };
    });
    const file = call.file ?? this.#fileOf(call.canvas, input.file);
    return {
      call: call.call,
      canvas: call.canvas,
      ...(file ? { file } : {}),
      state: call.state,
      ...(input.group ? { group: input.group } : {}),
      artboards,
      ...(truncated ? { truncated } : {}),
      at: this.#clock()
    };
  }
}
