// What the window half assumes about OpenCode Desktop beyond its types, observed on 2.6.3.

/** The server part's RPC id (src/host/server.ts). */
exports.RPC = "canvas4agents"

/** RPC answers come back as `{ output }` in `res.json` (src/host/server.ts, `rpcPath`). */
exports.output = (res) => (res && res.ok && res.json ? res.json.output : undefined)

/**
 * The page's `window.opencode.postMessage` appears only once the embedded web engine has
 * started, which can be after the page's scripts ran. The studio checks it on every send and
 * falls back to its own server, whose queue the window drains with the `take` RPC.
 */
exports.POLL_SECONDS = 0.5

/**
 * `Server.OnEvent` delivers a Location's RPC events only while the window shows a session of that
 * folder, so studio messages never travel as events. The board event still opens the panel, since
 * the session that created the board is the one on screen.
 */
exports.BOARD_EVENT = "rpc.canvas4agents.board"

/**
 * An RPC event's payload may arrive wrapped as `{ data, location }`; this returns the data.
 */
exports.eventData = (event) =>
  event && event.data && event.data.data ? event.data.data : event && event.data

/**
 * The host closes a plugin's embeds when the plugin reloads or is turned off, and their state
 * reads `closed`. `Embeds.EvalAsync` fails while the engine starts. Both are recoverable: make a
 * new embed, or try again later.
 */
exports.isClosed = (state) => !state || state.status === "closed"

/**
 * The window does not redraw when only the page inside an embed changes: a click in the studio
 * shows nothing, and its `window.opencode.postMessage` does not arrive, until something else
 * redraws the panel (resizing it does). So while the studio is open the panel nudges the embed's
 * opacity between these two values every `REPAINT_SECONDS`, which makes the host draw it again.
 */
exports.REPAINT_SECONDS = 0.25
exports.REPAINT_OPACITY = [1, 0.99]
