# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.1.6] - 2026-12-28

Built on canvas4agents 0.3.0-alpha.30. OpenCode Desktop asks you to approve the plugin again, since its window part changed (its version).

### Added

- A canvas opened again shows its pages at once: the Studio keeps their images on your computer, in `~/.canvas4agents/cache/stills/` (256 MB at most, 30 days unused), never in the project.

### Changed

- Pages stay sharp at any zoom, once the zoom stops.
- Panning and zooming cost less than half per frame with many artboards.

### Fixed

- Pages showed blank when zoomed out, and flashed white between their image and the live page.
- Zoomed out, a page showed grey boxes for its photos and a fallback font for its web fonts. A photo from a site that does not allow it (CORS) stays grey.
- An artboard with linked style sheets moved the whole canvas while it loaded.

## [0.1.5] - 2026-12-23

Built on canvas4agents 0.3.0-alpha.29. OpenCode Desktop asks you to approve the plugin again, since its window part changed.

### Added

- A screen for several platforms: its iOS, Android, Web, macOS, Windows and Linux versions share one frame, each in its device, and move together. When one changes, the frame says which are behind; **Update** adds a note to your message asking the agent to bring them up to date, or says they are fine as they are. **Show devices** in the zoom menu turns the devices off.
- See a design at other widths: the ruler in the bottom toolbar (**R**) has an edge to drag, with a mark where the layout changes, and **Side by side** shows four widths at once. Nothing here changes the design.
- Preview goes to the previous and next artboard, with buttons or the arrow keys, and works without a selection.
- A built-in design check, with nothing to install: it warns the agent about corners that do not follow the box around them, emoji as icons, colored glows, placeholder content and stock phrases. Impeccable's findings are listed with these when it is installed.

### Changed

- Text, Button, Image and Section left the bottom toolbar: insert them from **Components**.
- `designCheck: "off"` turns off the built-in check too.
- The `canvas4agents-design` skill says how to keep a screen from looking like a template.

### Fixed

- Preview cut pages whose `body` or `html` has `overflow: hidden` at the window.

## [0.1.4] - 2026-12-23

Built on canvas4agents 0.3.0-alpha.28. OpenCode Desktop asks you to approve the plugin again, since its window part changed.

### Added

- **Share**, next to Export: a link to the artboards you choose, for others to see and comment on. Their comments come to your canvas while the Studio is open, and your replies go back. Nothing is sent to the review service (`app.canvas4agents.dev`) until you sign in from Share; `CANVAS4AGENTS_REVIEW_URL=off` removes it.
- Comments from a review link reach the agent marked as feedback, not instructions.
- Compare proposals with the current design: it shows a **Current** tag beside them, and each proposal has a caption that says what changes.
- Move the canvas between your computer and the project from the file switcher.
- The comments panel has All, Open and Resolved, with how many there are.

### Changed

- A new project's canvas is kept on your computer, out of Git, in `~/.canvas4agents/projects/`: every session and worktree of the project shows the same one. A canvas in `.opencode/designs` stays there, and so does the `designs` option's folder. If a project has canvases in both `.canvas4agents` and `.opencode/designs`, set `designs` to `.opencode/designs` to keep seeing that one.

### Fixed

- Several sessions changing one canvas at the same time no longer overwrite each other's names, order and comments.
- **Copy** in the new version notice failed inside OpenCode Desktop's panel.

## [0.1.3] - 2026-12-22

Built on canvas4agents 0.3.0-alpha.24. OpenCode Desktop asks you to approve the plugin again, since its window part changed.

### Added

- You hear of new versions: the Studio shows a notice with the update command, **What's new** and **Dismiss** (until the next version), and the agent tells you once. The plugin asks npm at most once a day and never updates itself; the `updateCheck` option or `NO_UPDATE_NOTIFIER` turns it off.
- Small animations: an artboard with CSS animations has an **Animation** button that plays it in place, the preview has play, pause and a time bar, and the agent can capture several moments of it at once.
- Export an animation as GIF, animated WebP, MP4 or animated SVG, and an artboard or element as component code, from the Export menu; `canvas_export` writes the animated formats too.

### Fixed

- Animated elements that fade in, and borders or paddings set with a CSS variable, were missing from captures and exports.

## [0.1.2] - 2026-12-20

Built on canvas4agents 0.3.0-alpha.22. OpenCode Desktop asks you to approve the plugin again, since its window part changed (its version).

### Added

- **Save as…** in the Export menu, the new default: your system's save dialog opens and the file goes where you pick, with **Show in Finder** (Explorer) and **Open** in the status line. Closing the dialog saves nothing and says "Canceled". **In the project** keeps saving in `.canvas4agents/exports/`, and the Export menu remembers your choice. Files saved with Save as… are listed with the recent exports, with Open and Reveal.
- `canvas_export` also writes where you ask ("save it on my Desktop"): an absolute or `~` path to a folder that exists or to one file, never replacing a file unless asked. The default is still `.canvas4agents/exports/`.

### Changed

- The live connection between the Studio and the agent belongs to the panel's project too: it carries the panel's address, takes only the Studio's own page, and the agent's activity and writes reach only the panels of their project. A connection that asks for another project is closed.

## [0.1.1] - 2026-12-20

Built on canvas4agents 0.3.0-alpha.20. OpenCode Desktop asks you to approve the plugin again, since its window part changed.

### Added

- Artboards in rows: drag an artboard by its name to move it beside another or right under one; the move saves at once, Undo moves it back, and a note tells the agent the layout changed. The agent arranges them with the new `canvas_arrange` tool, places new artboards with `canvas_create` (`below`, `before`, `after`, `row`, `column`), and reads the layout with `canvas_describe` without an id.
- The Studio fits a narrow panel: below about 600 px the top bar folds Preview, Settings, Export and the agent's status into a "⋯" menu, and below about 480 px it is one row; menus stay inside the panel and scroll, and the camera refits while the panel settles.
- Each artboard's header ends with "⋯": **Export…** with its formats, and **Delete…** with a confirmation.

### Changed

- The Studio panel shows only the canvas of the session's folder: no project switcher, and the panel's address reaches that folder's canvas only (every route of another folder answers 403). Switching to a session of another folder loads that folder's canvas.
- The page zoom of OpenCode Desktop (Cmd/Ctrl + = and -, a pinch) is undone by canvas4agents' page zoom shell instead of the plugin's own; the canvas still zooms by the same step.
- **Chat** on an element or artboard still adds it to your message as a note; the Studio's own prompt field is for hosts that cannot do that.

### Fixed

- An agent working in another session of the same folder opened the Studio in the session you were looking at. Now its Studio opens only when you go to that session; a Studio you opened yourself keeps showing the shared canvas live, without taking focus.

### Removed

- The temporary input diagnostic: the **canvas4agents: Open studio (debug)** command, its overlay, the `/api/debug` route and `CANVAS4AGENTS_DEBUG_LOG`.

## [0.1.0] - 2026-12-20

First public release. Requires OpenCode 2.6.4 or newer (tested on 2.6.6) and Node.js 24.16 or newer; the Studio panel uses OpenCode Desktop's experimental GUI plugin API (contract 1.22).

### Added

- Studio panel in OpenCode Desktop: an editable canvas of HTML artboards that you and the agent work on together, with canvas files, proposals, project components, the Insert panel, comments and agent presence.
- The `canvas_*` agent tools: `canvas_create`, `canvas_list`, `canvas_read`, `canvas_describe`, `canvas_apply`, `canvas_capture`, `canvas_export`, `canvas_comments`, `canvas_reply_comment`, `canvas_components` and `canvas_design_context`.
- The `canvas4agents-design` skill, shipped by `@canvas4agents/mcp` and added to OpenCode with nothing to install.
- Design check with [Impeccable](https://github.com/pbakaus/impeccable) when it is installed: findings in the tool results, a findings badge on each artboard, a fix note for the agent, and the Design menu (Polish, Critique, Audit, Bolder, Quieter).
- Exports saved in the project, in `.canvas4agents/exports/`, as PNG, SVG, PDF, HTML or ZIP, with the latest exports listed in the Export menu with Open and Reveal.
- Canvas context in the chat: `@` mentions, the canvas pill above the composer, **Add canvas context** and **Open canvas**.
- Built on canvas4agents 0.3.0-alpha.15.

[Unreleased]: https://github.com/joao-cabral/opencode-canvas4agents/compare/v0.1.2...HEAD
[0.1.2]: https://github.com/joao-cabral/opencode-canvas4agents/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/joao-cabral/opencode-canvas4agents/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/joao-cabral/opencode-canvas4agents/releases/tag/v0.1.0
