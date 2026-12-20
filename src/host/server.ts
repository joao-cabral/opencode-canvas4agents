// What the server part assumes about OpenCode beyond its types, verified against 2.6.5. Each fact
// has a contract test in test/contract that reads the host through these values.

/** The plugin's id, which is also its RPC id and the prefix of its RPC events (`rpc.<id>.<event>`). */
export const PLUGIN_ID = 'canvas4agents';

/**
 * Plugin storage (`ctx.storage`) is scoped to the plugin, not to a Location, so one key holds the
 * folders that have canvases. A Location loads its plugins only when something opens it, so after a
 * restart the canvas of a folder nobody opened yet would otherwise be missing from the studio.
 */
export const DIRECTORIES_KEY = 'directories';

/**
 * The events that start and end a session's turn, each with `data.sessionID`. The plugin's
 * `ctx.event.subscribe` delivers them for the sessions of its Location, and the Studio keeps its
 * "agent is working" glow on between them for sessions that used the canvas tools.
 */
export const TURN_EVENTS = [
  'session.execution.started',
  'session.execution.succeeded',
  'session.execution.failed',
  'session.execution.interrupted'
] as const;

/**
 * The events of a tool call's input and result, which the plugin's `ctx.event.subscribe` delivers
 * for the sessions of its Location, the plugin's own tools included. What 2.6.5 sends, in order:
 *
 * - `session.tool.input.started` as soon as the model starts the call: `data` is `{ sessionID,
 *   assistantMessageID, id, name }`, where `id` is the call id (the provider's, such as
 *   `call_...`) and `name` the tool name as registered (`canvas_create`). The only event that
 *   names the tool; the others carry just the call id.
 * - `session.tool.input.delta` (`data.delta`, ephemeral) is declared but not published: the
 *   2.6.5 runner (as 2.6.3 and 2.6.4) buffers the input and publishes nothing until it ends, whatever the provider.
 * - `session.tool.input.ended` when the input is complete: `data.text` is the whole raw JSON
 *   input, exactly as the model wrote it.
 * - `session.tool.called` right after: `data.input` is the parsed input.
 * - `session.tool.success` (`data.content`) or `session.tool.failed` (`data.error`: `{ type,
 *   message }`) when the call settles. An input the host's schema check refuses fails without a
 *   call (`type: 'tool.execution'`), and so does the call of an interrupted turn, during or after
 *   its input (`type: 'aborted'`, input.ended first with the input so far); the turn then ends with
 *   `session.execution.interrupted`.
 *
 * Tool events have `location.directory` (the turn events do not), and the tool's own context
 * `id` is the same call id. Under Code Mode a tool is called from inside the `execute` tool, whose
 * input is JavaScript: so `canvas_create` is a direct tool (`codemode: false`) and its input is
 * the JSON these events carry.
 */
export const DRAFT_EVENTS = [
  'session.tool.input.started',
  'session.tool.input.delta',
  'session.tool.input.ended',
  'session.tool.called',
  'session.tool.success',
  'session.tool.failed'
] as const;

/** `session.tool.failed` `data.error.type` of a call stopped by an interrupted turn. */
export const ABORTED = 'aborted';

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
 * client sends it. A plain `directory` query is ignored and the server's default Location answers:
 * the folder `opencode serve` runs in, with links resolved (a server started in macOS's
 * `/var/folders/...` answers `/private/var/folders/...`). The `location[directory]` value is kept
 * as given, links included: a folder asked for through a link answers with the link's path.
 */
export function locationQuery(directory: string): string {
  return `location%5Bdirectory%5D=${encodeURIComponent(directory)}`;
}

/**
 * The plugin adds its skill with `ctx.skill.transform` (`editor.add` with `id`, `name`,
 * `description`, `path` of the SKILL.md and its body as `content`), and `GET /api/skill` of the
 * Location lists it by `id` among the skills OpenCode found in its folders. A skill of the same id
 * found there (the user copied it) wins: the plugin then adds nothing.
 */
export const SKILL_ID = 'canvas4agents-design';
