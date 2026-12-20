# Contributing

## Setup

```sh
pnpm install
pnpm check
```

`pnpm check` lints, builds, typechecks and runs the unit, contract and package tests. The contract tests start a real OpenCode server, isolated in a temporary folder, and need the CLI of the pinned version (the `@opencode/plugin` pin): `OPENCODE_BIN` when it is set, else `opencode` on PATH. The first test fails with what to do when that CLI is another version. Tests of model turns use a local OpenAI-compatible mock model (`test/contract/mock-model.ts`) that streams scripted tool calls, so no paid model or network is needed:

```sh
# `opencode` on PATH, when `opencode --version` is the pinned version
pnpm check

# The CLI from npm
npm install --prefix /tmp/opencode @opencode/cli@$(node -p "require('./package.json').dependencies['@opencode/plugin']")
OPENCODE_BIN=/tmp/opencode/node_modules/@opencode/cli/bin/opencode.exe pnpm check

# Or the CLI bundled with OpenCode Desktop, while Desktop is on the pinned version
OPENCODE_BIN="<path to Desktop's opencode-cli>" pnpm check
```

On macOS, Desktop keeps its CLI at `~/Library/Application Support/<app folder>/cli/<version>-<arch>-<build>/opencode-cli`.

The contract server runs with its own `HOME` and XDG folders, so skills and config installed for the user do not change what it lists.

## Architecture

The package has three parts, each an export:

| Export               | Folder                    | Runs in                               |
| -------------------- | ------------------------- | ------------------------------------- |
| `.`                  | `src/` (built to `dist/`) | The OpenCode server                   |
| `./rpc`              | `src/rpc.ts`              | Anything that calls the plugin's RPC  |
| `./gui-experimental` | `gui/plugin.toml`         | OpenCode Desktop, one copy per window |

The Studio (`studio/`, built with Vite to `studio/dist/`) is served by the server part and shown by the window part. The build also writes `studio/dist/licenses.md`, the licenses of the dependencies bundled into the page, which the package ships.

### What comes from canvas4agents

The canvas, its files, the tools and the Studio are the canvas4agents packages, pinned together at one exact version (`scripts/check-package.mjs` checks it). They are dependencies, not devDependencies: the server part imports them at run time.

| Package                    | What the plugin uses                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| -------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@canvas4agents/workspace` | `Workspace` (the projects, one per folder, in the `designs` folder), canvas files (`files.json`, `files/<slug>/`), the migration of the old layouts, `fileKey`/`canvasKey`, `toolProject`, `projectIndex` and `indexChanges` (the `index` RPC and the `changed` event), `findDesignContext`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `canvas4agents/agent`      | `createCanvasTools` (names, descriptions, inputs and behaviour of every `canvas_*` tool; with `editorLink: 'none'` no text offers a link to the editor; `canvas_export` (HTML read from the files; PNG, SVG and PDF drawn by the Studio through the live hub; written by `toolProject`'s `writeFile` into `.canvas4agents/exports/` of the project, never over a file: `-2`, `-3`), design findings placed on elements (`locateFindings`: snippet, column or line, the class, text or tag it names or its rule implies, `approximate` when only near; a finding of the whole page that names no element gets `scope: 'artboard'`, "whole artboard"), messages made plain (`plainMessage`) and listed in results grouped by rule with a count, at most 8 rules per artboard (`findingLines`)), `ActivityHub` (agent events, busy sessions, Stop), `DraftTracker` (artboards being written), `DesignFindings` (the latest findings per artboard) |
| `@canvas4agents/studio`    | `createStudioHandler` (`/api/*` routes, the built page, origin and host checks, Keep this and its trash, the findings in the state, the exports: `GET /api/exports/<project key>` lists them, `POST …?name=` saves one, `POST …/open` and `…/reveal` with `openExports`), and in the page `mountStudio` with `httpStudioApi`: canvas, file switcher, Insert panel, Keep this, agent presence, placeholders, color picker, tooltips, page view, the Design menu and the findings badge (its fix request carries `lines`, the findings grouped by rule as `findingGroupLines` of `canvas4agents/agent/findings` gives them), the Export menu (PNG 1x or 2x, SVG, PDF, HTML; an artboard, the selection or the whole file as a ZIP or one PDF; the status line says where a file went, and the menu lists the project's recent exports with Open and Reveal), artboard headers that keep their name and actions on narrow artboards               |
| `@canvas4agents/mcp`       | `startLiveHub`: the live connection the Studio opens, so tools read and write what it shows, kept per project (`hub.forProject(key)`), and capture and export artboards through it (the Studio offers `capabilities.export` in its `hello`; nothing to wire here); `SKILL_DIR`: the `canvas4agents-design` skill it ships                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |

The rules these follow (canvas files, the source of truth, agent presence, drafts, project components, proposals) are documented in canvas4agents.

### What the plugin owns

- `src/index.ts`: the OpenCode plugin. Options, the `canvas4agents` RPC, tool registration per session folder, the folders with a canvas in plugin storage, the turn and tool input events mapped to the activity hub and the drafts, Stop as `ctx.session.interrupt`, and the core's design skill (`ctx.skill.transform`).
- `src/studio.ts`: the runtime on `globalThis` (HTTP server, live hub, workspace, activity, drafts, inbox, design check, design findings; anything that is not an instance of the current class is rebuilt after a reload). One `http.Server` on `127.0.0.1` per process; a reload swaps its request handler and keeps the port. The core handler gets `onMessage` (the inbox), `designFindings`, `appRoot` (`studio/dist`) and a `routes` hook for the plugin's own routes, which run after the core's host and origin checks: `GET /api/skills/<project key>` (the design skills installed, for the Design menu's notes) and `POST /api/debug` (temporary, see [Input diagnostic](#input-diagnostic-temporary)). It also passes `openExports: true` and `onError`, which logs a route that failed (500) in the plugin's log; the core's handler answers every request and never rejects.
- `src/tools.ts`: an adapter over `createCanvasTools`. Tools are made again per call so `openEditor` carries the call's `sessionID` (the `canvas` event names it). It adds the plugin's notes to the descriptions (the Studio panel, the design check, which exports need the panel), sets `editorLink: 'none'` (the Studio is OpenCode's panel, not an address to share), passes the detector as `designCheck` with the runtime's `designFindings`, and the skills and check state as the brief's `extra`, publishes activity with the project key, ends drafts, turns a capture into a `file` content with a `data:` URL, and keeps `canvas_create` out of Code Mode (`codemode: false`, its input streams).
- `src/overview.ts`: the `canvas` event (`canvasEvent`, with the session's `sessionID` and folder) and the delay of `changed`.
- `src/design/`: the design check (`detector.ts`, `check.ts`) and the skills lookup (`skills.ts`). See [Design check](#design-check).
- `src/host/`: OpenCode host facts (event names and payloads, compat).
- `studio/src/`: the page around the core Studio. `main.tsx` and `page-zoom.ts` are the shell (see [Page zoom](#page-zoom)); `inner.tsx` mounts the Studio with `openCodeHost()` (`host.ts`: messages to and from the window, and `download` for exports; `design-message.ts` turns the core's `design` message into what `gui/notes.js` takes), and `onTooltipChange` and `onViewChange` so the window redraws and the shell's address follows the Studio; `debug.ts` is the temporary input diagnostic.
- `gui/`: the window part.

**Several projects, one live hub.** File slugs repeat across projects (every folder has a "main"). The Studio's live session sends its project's key, the hub keeps documents per project, and `toolProject` sets `ToolProject.key`, so the tools see the hub through `hub.forProject(key)`: another folder's "main" is never taken for this one's, and `canvas_list` says `open on another project`. The `index` RPC reads `hub.forProject(key).shown` the same way.

### Server part

- Registers the `canvas_*` tools for the session's folder.
- Registers the `canvas4agents` RPC: `status` (Studio address), `index` (what the window lists of a folder's canvas) and `take` (queued Studio messages), and the events `canvas` (opens the panel on a canvas, for the session whose agent asked) and `changed` (the window reads the index again; one per 300 ms at most).
- The tool input events (`DRAFT_EVENTS` in `src/host/server.ts`) feed the `DraftTracker`: `session.tool.input.started` is the only one that names the tool, the others are matched by call id, and the instance that saw the start owns the call. The owner's window gets the `canvas` event at once. Turn events (`TURN_EVENTS`) mark a session busy in the `ActivityHub` once it used a canvas tool.

### Window part

Capabilities (`gui/plugin.toml`): `embeds` (the Studio's web view) and `server-rpc` (`Server.RpcAsync`, contract 1.22; `server-write` also allows it but grants more). Nothing else the window calls carries a `@capability` tag in `opencode.d.ts`: `Composer` notes, `Layout`, `Dialog`, `Tabs`, `App.Route`, `Server.OnEvent`, slots, menus and mention providers. Check the tags again when the window calls something new.

- A side panel (`AddPanel`) with an embedded web view (`Embeds`, `ui.embed`) on the Studio.
- Opens when the `canvas` event arrives for the session on screen (the event carries the `sessionID` and folder of the session whose agent asked; `host.canvasEventAction`). Another session's event never opens the panel on the session on screen and never switches the embed: the Studio tab opens in the background on that session (`Layout.OpenPanel` with `sessionId` and `background`), and the Studio follows that session's folder once the user goes there. Sessions of the same folder share its canvas, so a Studio already showing it gets their changes live. An event without `sessionID` (an older server part) opens as before. It also opens through the "canvas4agents: Open studio" command, or when the panel draws without a web view: the render schedules one `open()` (`task.defer`, guarded by `state.opening`) and shows a retry only when opening failed.
- Shows the canvas of the session on screen: it asks the `status` RPC with the folder of the window's route (`App.Route()`, contract 1.22: a session's or a draft's `directory`), and the server makes that folder's canvas on first use. Without a folder it gets the canvas with artboards that changed last. When the route changes to another folder (`App.RouteChanged`) it posts `{ type: 'canvas', key }` and the page switches without a reload; Home and Settings have no folder and keep the canvas shown. A host without `App.Route` (before 1.22) falls back to `Composer.Directory`, the routed session, `Sessions.RoutedChanged` and a check every second (`gui/host.js`, `hasRoutes`). `/api/state` lists only projects with artboards plus the one the page asks for (`?project=`), and folders whose artboards are all gone are dropped from storage on load.
- Zoom keys: see [Page zoom](#page-zoom). Commands with the same keys (`gui/host.js`, `STUDIO_KEYS`) run while the side region has the keyboard outside the embed and send `{ type: 'zoom' | 'view', action }` with `Embeds.PostMessage`; the page gets it as an `opencode:message` event (`studio/src/host.ts`) and the Studio drives the canvas with `editor.handleKey`. A key the page already handled is not handled twice, and a zoom message within 400 ms of a page zoom step (or the other way round) is dropped. Shift + 1 and Shift + 2 let the key through while the page reports a text field or an artboard has the keyboard (`typing` messages).
- Sends the panel's size (`{ type: 'panel', width, height }`) when the page posts `hello` and whenever the size changes, so the page can measure its page zoom.
- Turns Studio messages into composer notes (`Composer.AttachNote`, `gui/notes.js`): an element (artboard id, nodeId, selector, HTML), an artboard, a comment sent to the agent, or a kept proposal (`choice`). Each names the canvas file and the qualified artboard id. A new element detaches the previous element's note (`Composer.DetachAttachment`) unless that note was sent: `Composer.Submitted` (1.22) makes the window forget it.
- Canvas context outside the panel (`gui/mentions.js`, unit-tested; host facts in `gui/host.js`). The window keeps an index per folder from the `index` RPC (`projectIndex` of `@canvas4agents/workspace`: the files, the artboards qualified by file, the Components file's components with their reference HTML, and whether a turn that used the canvas runs), and the Studio's selected element from its `selection` messages (posted 150 ms after the selection settles, `artboard: null` when it goes). It reads the index again on a route change, on the server's `changed` event (an artboard written, a turn started or ended; one per 300 ms at most), and when the Studio posts `files` (its files or artboards changed by hand). Nothing polls for it.
  - `@` mentions (`ctx.AddMentionProvider`): `query` must be synchronous (500 ms for every provider together, 32 items), so it answers from the cached index and asks the server only when a folder has none yet. No `prefix`: the items show under "Canvas" as soon as the user types `@`, and `@canvas:` keeps only them. Each item inserts `@<name>` and attaches, through its `note`, the text the Studio's Chat button sends: an element, an artboard, or a component (`type: 'component'`, with its reference HTML).
  - The pill above the chat (`composer.before` slot): "Canvas · <file> · 1 selected", or "Agent working" while the index says a turn runs or for 20 s after a prompt went out; a click opens the Studio on that folder. Hidden while the folder has no artboards.
  - **Add canvas context** (`composer.add` menu): the selected element, else `Dialog.SelectAsync` with the artboards by file and the components (a host list with a search box, simpler than a panel of our own). **Open canvas** (`session.row` menu): routes to the session (`Tabs.Open`) and opens the panel there on its folder's canvas.
  - `Composer.Submitted` in the folder the Studio shows posts `{ type: 'submitted' }`: the Studio's glow and pill show the agent working at once, until the next status from the server or 20 s, since a turn that never uses the canvas reports none.
- Redraws the embed: the host does not redraw it when only the page inside changes. A loop nudges the embed's opacity every 0.25 s, and every frame for a second after the Studio reports activity (pointer, wheel, keys, or a change of the editor's hover, selection or document), so pan, zoom and drag stay smooth (`gui/host.js`, `ACTIVE_SECONDS`). Pointer moves inside an artboard (a cross-origin frame) never reach the Studio's listeners, only the hover changes the editor reports; entering or leaving a resize handle is reported at once, past the activity throttle (`watchActivity` in `studio/src/host.ts`).

### Studio messages

The page posts with `window.opencode.postMessage` when it has it. OpenCode Desktop (seen on 2.6.3) injects it only after its web engine has started, which can be after the page's scripts ran, so the page checks on every send and otherwise posts to the server's `/api/message`. The window drains that queue with the `take` RPC every half second while the Studio is open. Activity messages never become notes, and the queue keeps one at a time.

RPC events are not used for messages: `Server.OnEvent` delivers a Location's events only while the window shows a session of that folder.

### Exports

The Studio's Export menu hands each file to `StudioHostAdapter.download(name, blob)`. OpenCode Desktop's embed does not download, so with the bridge (`window.opencode` in the page or the shell, as `post` checks it) the adapter posts the file to the core's `POST /api/exports/<project key>?name=<file>`, with the blob's type as `content-type` (`application/octet-stream` when it has none, as the core's `httpStudioApi().saveExport` does: the route refuses no type and the types a form can send with 415), and answers `{ name, path }` from the route's `path`: the Studio's status line says "Exported <name> in .canvas4agents/exports" and the Export menu lists it. A failure throws, and the Studio says "Could not export…". Without the bridge (`pnpm studio` in a browser) it returns `false` and the browser downloads.

The route is the core's (`saveExport` of `@canvas4agents/workspace`): the project comes from its key, never a path from the page; the name is a base name (`exportFileName` of `canvas4agents/export`: letters, digits, spaces, `.`, `_`, `-`, `@`, starting with a letter or digit, no `..`, at most 120 characters, ending in `.png`, `.svg`, `.pdf`, `.html` or `.zip`); bodies over 100 MB get 413; the file is created with `wx` in `.canvas4agents/exports/`, numbered `-2`, `-3` on a clash, and an export folder that leads out of the project through a link is refused (403). `canvas_export` follows the same rule.

The Export menu's list is `GET /api/exports/<project key>` (newest 30, hidden files, links and other extensions left out; the Studio shows 10). Open and Reveal are `POST …/open` and `…/reveal` with `{ path }`, and run only because the plugin passes `openExports: true`: the core's `openOnThisMachine` spawns, without a shell, `open -- <file>` or `open -R -- <file>` on macOS, `explorer.exe` on Windows, and `xdg-open` on the file or its folder elsewhere (`openerCommand`). The file must be directly in the project's export folder, with a name `exportFileName` accepts and its real path (links resolved) exactly there (`exportFileOf`), so a name cannot start with `-` and pass as an option, and a link inside the folder is refused.

The core refuses other host names on every route, and every change (`POST`, `PUT`, `PATCH`, `DELETE`, Open and Reveal included) without the Studio's own `Origin` (`origin`, the server's address): a page on another site sends its own, and a request without one is refused too. JSON bodies need `content-type: application/json` (415 otherwise), so another site cannot send one without a preflight, which the server never grants. A page on another site cannot read the list either (no CORS headers). The plugin adds no check of its own: `Sec-Fetch-Site` would tell nothing the exact `Origin` match does not.

### Page zoom

In OpenCode Desktop (observed on 2.6.3) an embed runs in the app's browser engine (Chromium 158, drawn offscreen); the app receives every key and wheel and forwards them. While the embed has the keyboard, the app's native browser-surface key map (`mod+=, mod+plus, mod+shift+=, mod+shift+plus` and `mod+-, mod+shift+-, mod+_` in the app binary, next to the engine's `SetZoom` message) zooms the embed's page and keeps the zoom per site. This happens before the page and before any window keybind, and the window types have no zoom control for embeds (`BrowserTab.SetZoom` and `Zoom()` exist only for the app's own browser tabs). Whether a trackpad pinch reaches the page as a ctrl wheel, becomes a page zoom or a pinch zoom (`visualViewport.scale`) depends on the app (Settings > General has "Pinch to zoom"); the debug log tells.

So the page undoes the zoom (`studio/src/page-zoom.ts`, math in `zoom-levels.ts`):

- The top document is a shell: the Studio loads in a same-origin iframe (`?inner=1`, `studio/src/inner.tsx`) sized `100vw * zoom` with CSS `zoom: 1 / zoom`. Chromium passes an iframe's CSS zoom on to its document as that frame's zoom, so inside it `devicePixelRatio`, `innerWidth`, pointer coordinates, element rects and style px agree as at 100%, and so do the artboards' frames. CSS `zoom` on `<html>` does not work: Chromium 128+ keeps `clientX` and `getBoundingClientRect()` in viewport px there while style px shrink, so every popover, the bubble, drags and the agent overlays land off by the zoom. A `transform: scale` wrapper has the same problem.
- The shell forwards `opencode:message` events to the Studio's window; the Studio posts through the top window's `window.opencode`, and a canvas switch replaces both addresses.
- The zoom is `devicePixelRatio / base`, snapped to Chromium's levels. The page may start zoomed, so the base comes from, in order: the panel's width against `innerWidth` (the window's `panel` message, which also corrects the base later), a base saved in `localStorage` while it still gives a zoom level, `outerWidth / innerWidth` in a browser window, else the screen scale that needs the smallest zoom (whole numbers on macOS). A change of `devicePixelRatio` (a `resolution` media query, `resize`) with `innerWidth` changing too is a zoom step; with `innerWidth` unchanged it is another screen, and the base follows.
- Each step goes to the Studio as a `c4a:page-zoom` event: the canvas zooms by the same ratio around the last pointer on it (or its center) with a synthetic ctrl wheel on `.c4a-viewport` (`studio/src/zoom-input.ts`), and a jump back to 100% from further than one level is Cmd/Ctrl + 0 (canvas at 100%).
- Every ctrl/meta wheel in the Studio is cancelled; one over the chrome around the canvas (pills, panels, popovers) is passed to the canvas at the same point. Over an artboard the canvas4agents bridge already cancels and forwards it.

Limits: the page zoom stops at 500% and 25%, so the keys stop zooming the canvas after the last level until the user goes the other way; the page cannot reset the zoom. A pinch that the app turns into `visualViewport.scale` is only logged: the page cannot undo it.

### Input diagnostic (temporary)

"canvas4agents: Open studio (debug)" opens the Studio with `?debug=1` (or set `localStorage.c4aDebug = '1'` in the page). The shell shows an overlay with the latest values and sends every entry to `POST /api/debug` (batched). The core lets only the Studio page post there (its own `Origin`), and the route appends them to `$TMPDIR/opencode/c4a-debug.log` (one JSON line each) only when the server runs with `CANVAS4AGENTS_DEBUG_LOG=1`; otherwise it answers 204 and drops them, since the entries include every key pressed in the Studio. The entries are: wheel (ctrl, meta, shift, deltas, `deltaMode`, target, trusted or not) and keydown at the capture phase of the shell and of the Studio, gesture events, `resize`, `visualViewport` resize, `resolution` changes, page zoom steps and window messages, each with `devicePixelRatio`, `visualViewport` scale and offset, inner, outer and screen sizes, the page zoom, the base and where it came from. Remove it (`studio/src/debug.ts` and its uses, `/api/debug`, the command) once zoom is settled in the host.

### Design check

canvas4agents ships no linter, so the detector stays here (`src/design/`, no OpenCode imports); placing findings on elements, listing them in tool results, keeping the latest per artboard and showing them are the core's.

- `detector.ts`: the external detector. `findDetector(setting, { isExecutable, env, home, platform })` tries the `designCheck` path, then `~/.agents/skills/impeccable/scripts/impeccable` (not on Windows: it is a shell script), then `impeccable` on PATH. `runDetector` spawns `<detector> detect <files…> --json` in the project folder (so the detector reads its `DESIGN.md` and config) with `IMPECCABLE_LAUNCHER_PROBE=1`, which keeps the skill's launcher from downloading its engine: the check never installs anything. Exit 0 (clean) and 2 (findings) print JSON; anything else, bad JSON, more than 4 MiB of output or 3 s is an error, and the process group is killed. `parseFindings` and `dedupe` read the output.
- `check.ts`: `DesignCheck`, once per process on the runtime. It caches the lookup per setting, checks a copy of the HTML just written in a temporary folder, logs each failure reason once and never throws, and returns the findings as the core's `DesignFinding`, most severe first (`designFindings`: rule, severity mapped to error, warning or info, the name and snippet as the message, and the `line`, `column` and `snippet` as the detector gives them). The core places them (`nodeId`), makes the messages plain, groups them in tool results and keeps up to 100 per artboard for the Studio; the plugin does none of that. `tools(directory)` says whether the Impeccable and Craft skills are installed (`.agents/skills`, `.opencode/skills`, `.claude/skills` in the project, then in the home folder; 60 s cache).
- `skills.ts`: finds installed skills and parses `SKILL.md`.

The brief (`DESIGN.md`, `PRODUCT.md`) is the core's `findDesignContext`; `canvas_design_context` adds `skills` and `designCheck` to it.

The design skill, `canvas4agents-design`, is the one `@canvas4agents/mcp` ships (`SKILL_DIR`, resolved through the package, so it works with the hoisted install and from npm). The server part adds it with `ctx.skill.transform` (`editor.add` with `path` of its `SKILL.md` and the body as `content`; its link to `references/craft-adapter.md` is relative to that path), unless OpenCode already found a skill with its id in a skills folder. The contract test checks that `GET /api/skill` lists it from the package. Anything OpenCode-specific (the Studio panel) goes in the tool notes, not in the skill.

Studio: the core draws the **Design** menu and the findings badge on each artboard's header (findings from `/api/state`, `designFindings`) and posts `{ type: 'design', command, project, file, artboard, name, findings? }`. The window cannot look for installed skills (no Node.js built-ins), so the host adapter (`studio/src/host.ts`) asks `GET /api/skills/<project key>` when it posts one and adds `impeccable`, and passes the core's `lines` (grouped by rule, at most 8 rules and a "…and N more rules" line) as the `findings` `gui/notes.js` lists, without their leading "- ", which `gui/notes.js` adds (it keeps 12 lines, so all 9 fit); `gui/notes.js` makes the note as before: `/impeccable <command>` when `impeccable` is true, a plain request otherwise, or a fix request listing the findings (`command: 'fix'`).

### Differences from the plugin's earlier code

- Keep this keeps what it removed on disk, in `.trash/` of the designs folder (the latest 20), instead of in memory: Undo works after a restart.
- `canvas_list` names the Studio's state `editor` (it was `studio`).
- The Studio's `/api/*` routes are the core's (`/api/state` lists `projects` and takes `?project=`; the page's own address keeps `?canvas=`); their shapes are documented there.

### Gaps in canvas4agents

None known in the Studio server since canvas4agents 0.3.0-alpha.15, which awaits every route and answers its failures, requires the Studio's own `Origin` for every change, answers 403 for an export folder linked out of the project and leaves links out of the list of exports.

Impeccable's `detect --json` (0.1.51) gives no column and no tag, and its snippet describes the finding (`1.2:1 (need 4.5:1), text #999 on #aaa`) instead of quoting the source. The core places its findings by line and by the text or `<tag>` the snippet quotes; on a line with several elements and nothing quoted, the element that holds them all, marked approximate. Findings of the whole page come with line 0: the core places them by the text, class or tag they quote (`kicker-above-heading` lands on the kicker it quotes), else marks them `scope: 'artboard'` and the Studio's list reads "whole artboard" (`overused-font`). The detector counts lines in the HTML as written, and the check gives it exactly the `CheckedArtboard.html` the core places against (a test checks it).

### Trying the Studio without OpenCode

```sh
pnpm build
pnpm studio [folder]
```

It serves the built Studio on the canvas of `folder` (sample artboards in a temporary folder without it) and prints the address. Open it in a browser; messages for the window go to the queue. Tools called from another process work on the same files, but their activity (cursor, placeholders, following the agent to another file) reaches only a Studio served by the same process (`state.workspace`, `addTools` and `activityOf` of `src/` in one script do that).

## Compatibility

`src/host/compat.ts` reads the tested version from the `@opencode/plugin` pin, and the server part warns once when OpenCode is a newer minor or major. `compat.yml` runs every Monday against the newest OpenCode release and opens an issue when it fails.

Host assumptions live in `src/host/server.ts` (checked by `test/contract`) and `gui/host.js` (observed in OpenCode Desktop, not checked by CI).

Since 2.6.6 the server can also hand a window the text of the GUI folder's files (`GET /api/plugin/gui?id=<id>&include=files`: JS, JSON and `plugin.toml`, at most 2 MiB each), for a window that cannot read the plugin from disk. A contract test checks that every `gui/*.js` and `plugin.toml` ships that way, so keep the window part in plain `.js` files.

To raise the supported version: bump every `@opencode/*` pin and `effect` together, update `contract` in `gui/plugin.toml` from `node_modules/@opencode/plugin/gui-experimental/plugin.schema.json`, run `pnpm check` with the new CLI, and try the window part by hand.

## Trying the window part

OpenCode Desktop loads window parts only from plugins in the global `~/.config/opencode/opencode.json(c)`. Back it up, then add this folder's absolute path to `plugins`. Run `pnpm build` first: the server part loads from `dist/` and the Studio from `studio/dist/`. `node_modules` stays flat (`nodeLinker: hoisted` in `pnpm-workspace.yaml`) because OpenCode does not resolve a symlinked package's own dependencies; with pnpm's default layout the plugin fails with "Cannot find package 'css-select'". The app asks to approve the plugin again whenever a file in `gui/` changes; reload it from Settings > Extensions > Plugins. A reload closes the Studio's web view, and the panel offers to open it again.

## Releases

1. Bump the version in `package.json` and `gui/plugin.toml` (`pnpm test:package` checks they match; a change in `gui/` makes OpenCode Desktop ask users to approve the plugin again), and add the version to `CHANGELOG.md`.
2. Publish a GitHub release tagged `v<version>`. `publish.yml` checks that the tag matches `package.json`, runs the checks on Linux, macOS and Windows and publishes with npm trusted publishing (OIDC, with provenance) from the `npm` environment. Prereleases are skipped; `workflow_dispatch` with a tag publishes one by hand.

A version already on npm is not published again: when `npm view <name>@<version> version` answers exactly that version, the workflow skips the checks and the publish and says so in its summary. Any other answer, including an error, counts as not published, so a failed lookup runs the full release and a real duplicate fails at `npm publish`. To record a version published by hand, push the tag `v<version>` at the commit it was published from and create the GitHub release from that tag. 0.1.0 was published by hand from `babf858` (the first publish, below, so without provenance).

npm cannot trust a workflow for a package that does not exist yet, so the first version goes up by hand: `npm publish --access public` from a clean checkout of the tag after `pnpm install` and `pnpm check`, signed in to npm with 2FA. Then, in the package's settings on npmjs.com, add a trusted publisher: GitHub Actions, this repository, workflow `publish.yml`, environment `npm`, with `npm publish` among the allowed actions. A new trusted publisher must publish once within 2 days or it expires. On GitHub, create the `npm` environment (protection rules optional). No npm token is stored.
