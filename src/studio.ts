import { readFile } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { type LiveHub, startLiveHub } from '@canvas4agents/mcp';
import { BoardStore } from './boards.js';

/** The studio page; dist/studio.js and src/studio.ts both sit one level below the package root. */
const PAGE = new URL('../studio/index.html', import.meta.url);

/** Studio messages kept for the window before the oldest are dropped. */
export const INBOX_LIMIT = 50;

/** Largest message body the studio may post, in bytes. */
const BODY_LIMIT = 256 * 1024;

/**
 * What lives once per process. Every Location loads the server part, and a reload loads its code
 * again, so this sits on `globalThis` and each load swaps in its own request handler.
 */
export interface Runtime {
  http?: Server;
  url?: string;
  hub?: LiveHub;
  hubError?: string;
  store: BoardStore;
  /** Messages from the studio, as JSON, waiting for the window's `take`. */
  inbox: string[];
  starting?: Promise<void>;
}

const KEY = Symbol.for('opencode-canvas4agents');

/** The process-wide runtime, created on first use with `designs` as the boards folder. */
export function runtime(designs: string): Runtime {
  const scope = globalThis as { [KEY]?: Runtime };
  scope[KEY] ??= { store: new BoardStore(designs), inbox: [] };
  return scope[KEY];
}

/** Starts the studio and the live hub once, or swaps the running studio over to this code. */
export async function startStudio(state: Runtime, log: (message: string) => void): Promise<void> {
  const handler = (req: IncomingMessage, res: ServerResponse) => void handle(state, req, res);
  if (state.http) {
    state.http.removeAllListeners('request');
    state.http.on('request', handler);
    return;
  }
  state.starting ??= (async () => {
    const http = createServer(handler);
    await new Promise<void>((resolve, reject) => {
      http.once('error', reject);
      http.listen(0, '127.0.0.1', () => resolve());
    });
    state.http = http;
    state.url = `http://127.0.0.1:${(http.address() as AddressInfo).port}/`;
    log(`studio at ${state.url}`);
    try {
      state.hub = await startLiveHub({ port: 0, log });
    } catch (error) {
      state.hubError = String(error);
      log(`live hub failed: ${state.hubError}`);
    }
  })();
  await state.starting;
}

/** The studio's address for one board, or for the latest without `board`. */
export function studioUrl(state: Runtime, board?: string): string {
  if (!state.url) return '';
  return board ? `${state.url}?board=${encodeURIComponent(board)}` : state.url;
}

/** Queues a message for the window, dropping the oldest past {@link INBOX_LIMIT}. */
export function enqueue(state: Runtime, json: string): void {
  state.inbox.push(json);
  if (state.inbox.length > INBOX_LIMIT) state.inbox.splice(0, state.inbox.length - INBOX_LIMIT);
}

async function handle(state: Runtime, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  try {
    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' });
      res.end(await readFile(PAGE, 'utf8'));
      return;
    }
    if (req.method === 'GET' && url.pathname === '/api/state') {
      json(res, 200, {
        hubPort: state.hub?.port ?? null,
        hubError: state.hubError ?? null,
        boards: state.store.list()
      });
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/message') {
      if (!sameOrigin(req)) {
        console.error(
          `[canvas4agents] refused a studio message from origin ${JSON.stringify(req.headers.origin)} (host ${req.headers.host})`
        );
        json(res, 403, { error: 'origin' });
        return;
      }
      const body = await readBody(req);
      const message: unknown = JSON.parse(body);
      if (message === null || typeof message !== 'object' || Array.isArray(message)) {
        json(res, 400, { error: 'message must be an object' });
        return;
      }
      enqueue(state, JSON.stringify(message));
      res.writeHead(204).end();
      return;
    }
    const match = /^\/api\/boards\/([^/]+)\/([^/]+)$/.exec(url.pathname);
    if (req.method === 'GET' && match) {
      const html = await state.store.read(
        decodeURIComponent(match[1] ?? ''),
        decodeURIComponent(match[2] ?? '')
      );
      if (html !== undefined) {
        res.writeHead(200, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
        res.end(html);
        return;
      }
    }
    json(res, 404, { error: 'not found' });
  } catch (error) {
    json(res, error instanceof SyntaxError ? 400 : 500, { error: String(error) });
  }
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
}

async function readBody(req: IncomingMessage): Promise<string> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size > BODY_LIMIT) throw new Error('message too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

/**
 * Only the studio page itself may post messages: a page on another site could otherwise reach
 * this loopback port and put text in the user's composer. Requests without `Origin` come from
 * scripts on this machine, which can reach the port anyway.
 */
function sameOrigin(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  if (origin === undefined) return true;
  return origin === `http://${req.headers.host}`;
}
