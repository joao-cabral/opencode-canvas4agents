# opencode-canvas4agents

OpenCode V2 plugin: an editable design canvas (the Studio, built on `canvas4agents/react`) where the user and the agent work on the same HTML artboards. User docs live in `README.md`; architecture and the reasons behind it live in `CONTRIBUTING.md`. Where docs and code disagree, the code wins.

## Boundaries

- Use public OpenCode V2 APIs only. Check the installed types before relying on one: server in `@opencode/plugin`, window in `@opencode/plugin/gui-experimental/opencode.d.ts`.
- Keep every `@opencode/*` dependency pinned to the same exact version, `effect` to the exact version `@opencode/plugin` depends on, and `contract` in `gui/plugin.toml` to what that version ships (`plugin.schema.json`).
- `capabilities` in `gui/plugin.toml` lists only what the window's calls need, by their `@capability` tags in `opencode.d.ts` (now `embeds` and `server-rpc`).
- New host assumptions (payload shapes, query names, event scoping, lifecycle quirks) go in `src/host/*` or `gui/host.js` with what was observed, and server-side ones get a contract test in `test/contract`.
- Do not publish npm releases or change user configuration without explicit authorization.
- Reusable editor components and agent contract changes belong in `canvas4agents`, not here; work around a gap here and say so.
- Nothing in this repository names companies, internal products or tickets.

## Invariants

- The studio, the live hub and the message queue exist once per process, on `globalThis` (`src/studio.ts`). A plugin reload swaps the HTTP handler and keeps the port.
- The studio listens on `127.0.0.1` only.
- Studio messages reach the window through the bridge (`window.opencode.postMessage`) when the page has it, else through `POST /api/message` and the `take` RPC. Never through RPC events: those reach only a window showing a session of the same folder.
- A canvas is files under the configured designs folder of the session's folder (`<id>.html`, `canvas.json`, `comments.json`). Plugin storage holds only the list of folders with a canvas.
- While the Studio shows a canvas it is the source of truth: tools write through the live hub at `baseVersion`, and the file only after the Studio applied the write. Otherwise the files are, with the same version check.
- The studio's changing routes (`POST`, `PUT`, `DELETE`) refuse other origins, and every route refuses other `host` names.
- Invalid options fall back to defaults with a warning; the plugin never throws on them.
- The window half (`gui/`) is CommonJS without a build and imports no Node.js built-ins. The Studio (`studio/`) is built with Vite; only `studio/dist` is published.

## Verification

- Run `pnpm check` before committing. Contract tests need `OPENCODE_BIN` pointing at the CLI of the pinned version.
- Window changes are not covered by CI: try them in OpenCode Desktop (see CONTRIBUTING.md) and keep logic that needs no host API in modules tests can load, such as `gui/notes.js`.
- No skipped placeholder tests or tests that repeat the implementation.

## Documentation

- English and concise, sentence-case headings, no em dashes.
- The README is user-facing and is also the npm page: images use absolute `raw.githubusercontent.com` URLs. Mark planned features as planned.
