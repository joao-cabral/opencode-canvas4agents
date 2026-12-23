// What the window half assumes about OpenCode Desktop beyond its types, observed on 2.6.3 unless
// a comment says the 2.6.4 (contract 1.22) part is assumed.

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
 * folder, so studio messages never travel as events. The canvas event still opens the panel,
 * since the session whose tool emitted it is the one on screen.
 */
exports.CANVAS_EVENT = "rpc.canvas4agents.canvas"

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

/**
 * Panning, zooming and dragging on the canvas need a redraw every frame, which the nudge above
 * does not give. The studio posts `{ type: "activity" }` (at most every 100 ms) on pointer, wheel
 * and key input and when the editor's hover, selection or document changes; for `ACTIVE_SECONDS`
 * after the last one the panel redraws on every frame (`task.wait()` without seconds resolves on
 * the next frame, and each redraw asks for the next). The first activity of a gesture still waits
 * for a nudge to arrive, so a gesture starts smooth within `REPAINT_SECONDS`.
 */
exports.ACTIVE_SECONDS = 1

/**
 * Zoom keys in OpenCode Desktop 2.6.3. Embeds run in the app's browser engine (Chromium 158, drawn
 * offscreen): the app receives every key and wheel and forwards them to the engine. While an embed
 * has the keyboard, the app's native browser-surface key map (`mod+=, mod+plus, mod+shift+=,
 * mod+shift+plus` and `mod+-, mod+shift+-, mod+_` in the app binary, next to the engine's
 * `SetZoom` message) zooms the embed's page itself and keeps that zoom per site,
 * before the page and before any window keybind: a command bound to the same keys, `editable` or
 * not, never runs, and the types offer no zoom control for embeds (`BrowserTab.SetZoom` and
 * `Zoom()` exist only for the app's browser tabs, `Embeds` has neither). So the window cannot
 * stop it, read it or reset it; the page undoes it instead (the core's page zoom shell,
 * studio/src/shell.ts) and turns each step into a canvas zoom.
 *
 * These commands still bind the same keys, for when the side region has the keyboard outside the
 * embed (`Layout.RegionFocused`); elsewhere they decline the key. They post the message to the
 * page (`Embeds.PostMessage`, an `opencode:message` event there), which drives the canvas, and the
 * page drops a message that comes within 400 ms of a page zoom step for the same key. Each is also
 * in the palette, and the bind can be changed in Settings > Shortcuts. The `plain` ones (no mod)
 * decline the key while the page reports `typing` (a text field or an artboard has the keyboard),
 * so the character is typed.
 */
exports.STUDIO_KEYS = [
  { id: "zoom-in", title: "Zoom in", bind: "mod+=,mod+plus", message: { type: "zoom", action: "in" } },
  { id: "zoom-out", title: "Zoom out", bind: "mod+-", message: { type: "zoom", action: "out" } },
  { id: "zoom-reset", title: "Zoom to 100%", bind: "mod+0", message: { type: "zoom", action: "reset" } },
  {
    id: "zoom-fit",
    title: "Zoom to fit",
    bind: "shift+1",
    plain: true,
    message: { type: "zoom", action: "fit" },
  },
  {
    id: "view-toggle",
    title: "Canvas or page view",
    bind: "shift+2",
    plain: true,
    message: { type: "view", action: "toggle" },
  },
]

/**
 * The page measures its page zoom from `devicePixelRatio`, which also holds the screen's scale,
 * and the zoom persists per site, so a page may start zoomed. The embed fills the panel, so the
 * panel's width in points against the page's `innerWidth` gives the zoom whatever the screen: the
 * window sends it when the page says `hello` and whenever the panel's size changes.
 */
exports.panelMessage = (panel) =>
  panel && panel.width > 0 && panel.height > 0
    ? { type: "panel", width: panel.width, height: panel.height }
    : null

/**
 * The folder on screen comes from `App.Route()` and `App.RouteChanged` (contract 1.22): a route
 * of kind `session` or `draft` has `directory` (and `sessionId` for a session). Assumed, not yet
 * observed: choosing another folder for a draft fires `RouteChanged`, as the types say for "a
 * different route". Settings and Home routes have no folder; the Studio then keeps its canvas.
 *
 * A host without them (before 1.22) is detected here, and the window falls back to what 2.6.3
 * offered: `Composer.Directory()` or the routed session's folder, `Sessions.RoutedChanged`, and
 * a check every `FOLLOW_SECONDS` while the Studio is open, since a draft's folder had no signal.
 */
exports.hasRoutes = (App) =>
  Boolean(
    App &&
      typeof App.Route === "function" &&
      App.RouteChanged &&
      typeof App.RouteChanged.Connect === "function",
  )
exports.FOLLOW_SECONDS = 1

/** The folder of a route, or "" (Home, Settings, or no route). */
exports.routeDirectory = (route) => (route && typeof route.directory === "string" ? route.directory : "")

/** Whether two folders are the same one (trailing separators aside); "" matches nothing. */
exports.sameFolder = (a, b) => {
  const trim = (value) => (typeof value === "string" ? value.replace(/[\\/]+$/, "") : "")
  return Boolean(trim(a)) && trim(a) === trim(b)
}

/**
 * The server part's `changed` event (src/rpc.ts): `{ key, busy }` after the agent wrote on the
 * canvas of the window's folder, or a turn that used it started or ended. Like the canvas event, it
 * arrives only while the window shows a session of that folder, which is when the pill above the
 * chat shows that canvas.
 */
exports.CHANGED_EVENT = "rpc.canvas4agents.changed"

/**
 * `ctx.AddMentionProvider` (1.22). `query` must be synchronous: the host gives every provider 500
 * ms together and keeps 32 items, and caches answers for 500 ms per context, so the window answers
 * from its cached index and never calls the server there. A picked item's `note` string is
 * attached as a note; assumed, not observed: the card's title is the item's label, since the spec
 * has no title field. No `prefix`: canvas items show under the provider's "Canvas" label among the
 * others as soon as the user types `@`, and `@canvas:` narrows to them (gui/mentions.js).
 *
 * `composer.before` slot props are `{ server, directory, sessionId, draft }`; `composer.add` items
 * run with no argument and `session.row` items with the session id. `Composer.Submitted` fires
 * with `{ sessionId, directory, mode }` after the prompt went out, so the notes it carried are
 * sent: the window forgets their ids instead of detaching them later. Older hosts lack these, and
 * the window adds each only when its method exists (an unknown slot or menu name may throw).
 */
exports.MENTION_ICON = "dot-grid"

/**
 * The canvas key in a studio address (`?canvas=<key>`), or null. The server part hands out panel
 * addresses (`/p/<token>/?canvas=<key>`) that reach that canvas only, so the window loads another
 * address to show another canvas.
 */
exports.canvasOf = (url) => {
  const match = /[?&]canvas=([0-9a-f]{12})(?:&|$)/.exec(url || "")
  return match ? match[1] : null
}

/** A studio address without its query: the panel it loads (`http://127.0.0.1:<port>/p/<token>/`). */
exports.panelOf = (url) => String(url || "").split(/[?#]/)[0]

/** The session of a route, or "" (a draft, Home, Settings, or no route). */
exports.routeSession = (route) => (route && typeof route.sessionId === "string" ? route.sessionId : "")

/**
 * What the window does with a `canvas` event (the agent created artboards, or a tool needs the
 * Studio). `routed` is the session and folder on screen.
 *
 * - "open": the event's session is on screen, or the event names no session (a server part
 *   before session scoping): open the Studio on the event's canvas, as before.
 * - "later": another session's agent asked. Nothing opens, gets focus or switches now: the
 *   window keeps the event's address for that session and opens the Studio when the person goes
 *   there (PENDING_LIMIT sessions, newest kept). A Studio the person opened on screen keeps
 *   showing its canvas; when both sessions share the folder, that is the same canvas, which
 *   belongs to the project, and the agent's edits show live.
 *
 * Observed in OpenCode Desktop 2.6.6: `Layout.OpenPanel` with `{ sessionId, background: true }`
 * for a session of the same folder showed the Studio in the session on screen, so the window no
 * longer opens panels for other sessions.
 */
exports.canvasEventAction = (data, routed) => {
  const sessionID = data && typeof data.sessionID === "string" ? data.sessionID : ""
  if (!sessionID) return "open"
  if (routed && routed.sessionId === sessionID) return "open"
  return "later"
}

/** How many sessions' Studio openings the window keeps for when the person goes there. */
exports.PENDING_LIMIT = 20

/**
 * The page a `link` message asks to open in the system's browser, or "": only this project's pages
 * on GitHub (what changed in a new version) and those of `review`, the review service's origin as
 * the server part gives it (Share's sign-in and links), as an artboard's own scripts run near the
 * bridge.
 */
exports.linkOf = (message, review) => {
  const url = message && typeof message.url === "string" ? message.url : ""
  if (review && url.startsWith(`${review}/`) && /^[\w./:?=&%~-]+$/.test(url)) return url
  return /^https:\/\/github\.com\/joao-cabral\/[\w.-]+\/[\w./#-]*$/.test(url) && !url.includes("..")
    ? url
    : ""
}

/**
 * The text a `copy` message asks to put on the clipboard, or "". The web view refuses the page's
 * `navigator.clipboard.writeText` (observed in OpenCode Desktop 2.6.7), so the window copies the
 * Studio's links and commands.
 */
exports.COPY_LIMIT = 4000
exports.copyOf = (message) => {
  const text = message && typeof message.text === "string" ? message.text : ""
  return text.length <= exports.COPY_LIMIT ? text : ""
}
