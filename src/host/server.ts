// What the server part assumes about OpenCode beyond its types, verified against 2.6.3. Each fact
// has a contract test in test/contract that reads the host through these values.

/** The plugin's id, which is also its RPC id and the prefix of its RPC events (`rpc.<id>.<event>`). */
export const PLUGIN_ID = 'canvas4agents';

/**
 * Plugin storage (`ctx.storage`) is scoped to the plugin, not to a Location, so one key holds the
 * folders that have boards. A Location loads its plugins only when something opens it, so after a
 * restart the boards of a folder nobody opened yet would otherwise be missing from the studio.
 */
export const DIRECTORIES_KEY = 'directories';

/**
 * How a plugin RPC answers over HTTP: `POST /api/rpc/<id>/<method>` with `{"input": ...}`, and
 * `{"output": ...}` back. The Desktop window's `Server.RpcAsync` returns that body as `res.json`,
 * so the window reads `res.json.output` (gui/init.js).
 */
export function rpcPath(method: string): string {
  return `/api/rpc/${encodeURIComponent(PLUGIN_ID)}/${encodeURIComponent(method)}`;
}

/**
 * The query that selects the Location of an HTTP request: `location[directory]`, as the generated
 * client sends it. A plain `directory` query is ignored and the server's default Location answers.
 */
export function locationQuery(directory: string): string {
  return `location%5Bdirectory%5D=${encodeURIComponent(directory)}`;
}
