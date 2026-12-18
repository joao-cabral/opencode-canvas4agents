# Contributing

## Setup

```sh
pnpm install
pnpm check
```

`pnpm check` lints, builds, typechecks and runs the unit, contract and package tests. The contract tests start a real OpenCode server, isolated in a temporary folder, and need the CLI of the pinned version:

```sh
# The CLI from npm
npm install --prefix /tmp/opencode @opencode/cli@$(node -p "require('./package.json').dependencies['@opencode/plugin']")
OPENCODE_BIN=/tmp/opencode/node_modules/@opencode/cli/bin/opencode.exe pnpm test:contract

# Or the CLI bundled with OpenCode Desktop on macOS
OPENCODE_BIN="$HOME/Library/Application Support/rune-opencode.stable/cli/<version>/opencode-cli" pnpm test:contract
```

## Architecture

The package has three parts, each an export:

| Export               | Folder                    | Runs in                               |
| -------------------- | ------------------------- | ------------------------------------- |
| `.`                  | `src/` (built to `dist/`) | The OpenCode server                   |
| `./rpc`              | `src/rpc.ts`              | Anything that calls the plugin's RPC  |
| `./gui-experimental` | `gui/plugin.toml`         | OpenCode Desktop, one copy per window |

The `studio/` page is served by the server part and shown by the window part.

### Server part

- Registers the `canvas_create_board` tool. It writes each variation to `<session folder>/<designs>/<board>/<variation>.html` and emits the `board` RPC event.
- Starts, once per process, an HTTP server on `127.0.0.1` for the studio, and the canvas4agents live hub (`@canvas4agents/mcp`).
- Registers the `canvas4agents` RPC: `status` (studio address) and `take` (queued studio messages).
- Keeps the list of folders with boards in plugin storage. A Location loads its plugins only when something opens it, so after a restart this list is what lets the studio show boards of folders nobody opened yet.

### Window part

- A side panel (`AddPanel`) with an embedded web view (`Embeds`, `ui.embed`) on the studio.
- Opens when the `board` event arrives, or through the "canvas4agents: Open studio" command.
- Turns studio messages into composer notes (`Composer.AttachNote`): the chosen variation, or a selected element with its selector and HTML. A new selection detaches the previous element's note (`Composer.DetachAttachment`).

### Studio messages

The page posts with `window.opencode.postMessage` when it has it. OpenCode Desktop 2.6.3 injects it only after its web engine has started, which can be after the page's scripts ran, so the page checks on every send and otherwise posts to the server's `/api/message`. The window drains that queue with the `take` RPC every half second while the studio is open.

RPC events are not used for messages: `Server.OnEvent` delivers a Location's events only while the window shows a session of that folder.

## Compatibility

`src/host/compat.ts` reads the tested version from the `@opencode/plugin` pin, and the server part warns once when OpenCode is a newer minor or major. `compat.yml` runs every Monday against the newest OpenCode release and opens an issue when it fails.

Host assumptions live in `src/host/server.ts` (checked by `test/contract`) and `gui/host.js` (observed in OpenCode Desktop, not checked by CI).

To raise the supported version: bump every `@opencode/*` pin and `effect` together, update `contract` in `gui/plugin.toml` from `node_modules/@opencode/plugin/gui-experimental/plugin.schema.json`, run `pnpm check` with the new CLI, and try the window part by hand.

## Trying the window part

OpenCode Desktop loads window parts only from plugins in the global `~/.config/opencode/opencode.json(c)`. Back it up, then add this folder's absolute path to `plugins`. The app asks to approve the plugin again whenever a file in `gui/` changes; reload it from Settings > Extensions > Plugins. A reload closes the studio's web view, and the panel offers to open it again.

## Releases

Bump the version in `package.json` and `gui/plugin.toml`, then publish a GitHub release tagged `v<version>`. `publish.yml` runs the checks on Linux, macOS and Windows and publishes with npm trusted publishing.
