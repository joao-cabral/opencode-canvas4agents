# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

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

[Unreleased]: https://github.com/joao-cabral/opencode-canvas4agents/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/joao-cabral/opencode-canvas4agents/releases/tag/v0.1.0
