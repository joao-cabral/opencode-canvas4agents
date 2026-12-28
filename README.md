# opencode-canvas4agents

Design with your agent in OpenCode. Every page and component the agent creates becomes an artboard on an editable canvas in a Studio panel. You select, edit and comment on the artboards by hand, the agent sees and edits the same canvas live, and neither overwrites the other's changes.

Built on [canvas4agents](https://github.com/joao-cabral/canvas4agents): the canvas, the tools and the Studio come from its packages, and this plugin connects them to OpenCode.

Website: https://canvas4agents.dev/opencode/

> Early preview. It needs OpenCode 2.6.4 or newer, and the Studio panel uses OpenCode Desktop's experimental GUI plugin API.

## Install

The current version is 0.1.6 ([changelog](https://github.com/joao-cabral/opencode-canvas4agents/blob/main/CHANGELOG.md)). Add the plugin to the `plugins` list of your global OpenCode config, `~/.config/opencode/opencode.json` or `opencode.jsonc` (under `$XDG_CONFIG_HOME/opencode` when that is set). OpenCode Desktop loads plugin panels only from the global config.

```jsonc
{
  "plugins": ["opencode-canvas4agents"]
}
```

Or let OpenCode install it and add it there for you:

```sh
opencode plugin add opencode-canvas4agents
```

OpenCode Desktop asks you to approve the plugin and lists what it needs: embedded web views (for the Studio) and calls to its own server part (server RPC). It asks no write access to the server. Approve it, and the Studio panel and the `canvas_*` tools are ready.

## Updating

The Studio shows a notice when there is a new version, with the command to copy, and the agent tells you once. **Dismiss** hides it until the next version. The plugin asks npm at most once a day, only for its public versions, and never updates itself; turn it off with the [`updateCheck` option](#options) or the `NO_UPDATE_NOTIFIER=1` environment variable.

1. Check for a new version yourself with `opencode plugin check`, and install it with `opencode plugin update opencode-canvas4agents`.
2. Reload the plugin from Settings > Extensions > Plugins in OpenCode Desktop, or restart OpenCode.
3. When a version changes the panel's window part, OpenCode Desktop asks you to approve the plugin again.

What changed in each version is in the [changelog](https://github.com/joao-cabral/opencode-canvas4agents/blob/main/CHANGELOG.md).

## Use

1. Ask the agent for a page or a component, such as "design a pricing page", or for variations: "give me three takes on a pricing card". For a new screen or a big visual change the agent makes two proposals, "Proposal A" and "Proposal B" (see [Proposals](#proposals)).
2. The Studio panel opens on the project's canvas, in the session whose agent made the artboards. An agent working in another session never opens or focuses the Studio where you are: its Studio opens when you go to that session. Every session of a project shares its canvas. Variations sit next to each other as one group.
3. Edit any artboard by hand: click to select, double-click to edit text, drag the handles around the selection to resize, use the properties and layers panel, comment on elements, preview, export. A color's swatch opens a picker with the page's own colors, a palette and a hex field (a hex without "#" works too). Pan with the wheel or Space; zoom with a pinch, Ctrl/Cmd + wheel, Cmd/Ctrl + = and -, Cmd/Ctrl + 0 (100%), Shift + 1 (fit), or the zoom menu at the top right. Undo and redo (Cmd/Ctrl + Z, Cmd/Ctrl + Shift + Z) are at the top right, next to the agent's status; they act on the selected artboard. Hover any button for a tooltip with its shortcut. In a narrow panel the top bar folds Preview, Settings, Export and the agent's status into a "⋯" menu (Shift + Cmd/Ctrl + E), and below about 480 px also undo, redo and the zoom.
4. Delete the artboards you do not want: **⋯** at the end of the artboard's header, then **Delete…** and confirm.
5. Tell the agent what to change. To point at something, select it and press **Chat** in the element's bar: the element is added to your message as a note. An artboard's **Chat** button (in its header, or in the page view's header) adds the whole artboard. Nothing is sent until you press one. One element at a time: a new one replaces the note. A comment's **Send to Agent** adds the comment to your message.

From the chat itself:

- Type `@` to mention the canvas: the selected element (`Selection: <button> in Pricing`), the artboards of every canvas file (the open file first) and the project components show under **Canvas**, next to files and the rest. `@canvas:` keeps only those. Picking one inserts its name and adds the same note the **Chat** button would.
- A pill above the chat, such as "Canvas · Main · 1 selected", shows the file the Studio has open and whether something is selected, or "Agent working" while the agent works. Click it to open the Studio. It shows only in folders that have artboards.
- **Add canvas context** in the composer's add menu adds the selected element, or, with nothing selected, lets you pick an artboard or a component from a list.
- **Open canvas** in a session's menu in the session list opens that session with the Studio on its folder's canvas.

When you send a message in a folder the Studio shows, the Studio shows the agent working at once, before the agent touches the canvas.

While the agent works on the canvas, a soft glow runs along its edges and a pill above the toolbar says what it is doing, with a **Stop** button that stops the agent's turn. The agent's cursor glides to the element each tool call works on, clicks when an edit lands, and places the artboards it creates. When the element is off-screen and you have not moved the canvas for a moment, the canvas follows it. With reduced motion, the cursor jumps instead of gliding and nothing breathes.

When the agent starts writing a new page, the panel opens and a placeholder appears right away where the artboard will land, after the last one (in place of the empty canvas's hint), with the agent's cursor on it: "Creating a new artboard", then "Creating Pricing" once the name is known. Variations get one placeholder each. The placeholder turns into the real artboard in the same spot, or goes away with a short note if the agent stopped or the call failed. While the input streams, a placeholder also shows a read-only preview of the HTML written so far when OpenCode sends the input as it is written; OpenCode (up to 2.6.6) sends it only once it is complete, so there you see the placeholder until then. In page view only the pill says what is being created.

### Arranging artboards

A canvas file lays out its artboards in rows, top to bottom, with columns that line up across rows. Drag an artboard by its name to move it: a bar shows where it lands, beside another artboard in its row or right under one in its column. The move saves at once, **Undo** in the status line (or Cmd/Ctrl + Z) moves it back, and a note goes to your message so the agent knows the layout changed. You can also ask the agent: "put the mobile version below the desktop one".

### Canvas files

A project can hold several canvas files, such as "Landing", "Dashboard" and "Onboarding", each with its own artboards and comments. The file switcher at the top left (the file's name and ⌄, left of the artboard switcher) lists them and has **New file**, and per file **Duplicate**, **Rename** and **Delete** (with a confirmation; the last file cannot be deleted). The Studio remembers the file you had open in each folder, and the agent works in that file unless you name another ("put the onboarding screens in a new Onboarding file"). When the agent works in another file, the Studio goes there as it creates artboards or needs the Studio (capture, comment replies), and otherwise shows "The agent is working in Onboarding" with a button to open it.

### Proposals

When the agent designs a new screen or makes a significant visual change, it makes two proposals in one group, "Proposal A" and "Proposal B", that differ in layout, hierarchy or style. A caption under each says what changes (double-click to edit it), and the design they start from shows a **Current** tag beside them. Each proposal's header (and the page view's header) has **Keep this**: after a confirmation it deletes the other proposals of the group and adds a note to your message saying which one you kept, so the agent continues from it. **Undo** in the status line at the bottom left puts the deleted proposals back; the last 20 removals are kept in `.opencode/designs/.trash/`. Set the `proposals` option to `1` for a single design unless you ask for options.

### A screen on several platforms

Ask for a screen on iOS, Android, Web, macOS, Windows or Linux. Its versions share one frame with the screen's name, each drawn in its device, and move together. The device is only on the canvas: the HTML, captures and exports stay as they are, and **Show devices** in the zoom menu turns it off.

When one version changes, by hand or by the agent, the frame says how many are behind and a dot marks each. **Update** has **Ask the agent to update it**, which adds a note to your message (nothing happens until you send it), and **They are fine as they are**. **Keep this** on a proposal for one platform never deletes the other platforms' versions.

### Preview and other widths

Preview opens the selected artboard, or the first one; its buttons or the arrow keys go to the previous and next. The ruler in the bottom toolbar (**R**) opens the artboard with an edge to drag: the page follows, with its width in px and a mark where its layout changes. **Side by side** shows four widths at once. Nothing here changes the design. The marks come from the `@media` rules in the page's own `<style>`, not from container queries or linked style sheets.

### Project components

Your project's own components can live on the canvas too, in a canvas file named **Components**: ask the agent to "build the Components file from our code". It reads your tokens (CSS variables, Tailwind theme) and components and draws each one with its variants and states, every one marked with `data-component="Button"` (a name starting with an uppercase letter) and `data-variant="primary"`. You can edit them there or add your own by hand: any element marked that way on the Components file counts.

The agent then reuses them: it lists them with `canvas_components` before designing, copies their HTML, and adds new ones to the Components file when something new is needed. When it creates or changes an artboard with something that looks like a project component without reusing it (such as a styled `<button>` when the project has a Button), its tool result warns it. The Insert panel has them in a **Project** group at the top. The canvas inserts at most 4000 characters at a time, so a larger component shows as "too large" there; copy it from the Components file instead.

### Design brief, design skills and the design check

The agent follows your project's design brief: `DESIGN.md` at the project root (the design system: tokens, colors, type, components, rules) and `PRODUCT.md` (the product and its users). `canvas_design_context` gives it a short summary of both. Without a `DESIGN.md` it is told not to invent a style and to suggest setting one up first, or to ask you for the brand.

Two third-party agent skills work well with the canvas. They are optional and not bundled; install them yourself if you want them:

- [Craft](https://github.com/diego3g/craft) (MIT): a design workflow (brief, states, options, self-check) that writes `DESIGN.md` with its `craft-setup` skill.
- [Impeccable](https://github.com/pbakaus/impeccable) (Apache-2.0): design commands (polish, critique, audit, bolder, quieter and more) and a detector of UI anti-patterns.

The plugin adds a skill of its own to OpenCode, **canvas4agents-design**, with nothing to install: it tells the agent to read the brief, maps Craft's steps to the canvas tools (an adapter for Craft, since Craft's own adapters target other design tools) and says how to run Impeccable's commands on an artboard. The skill ships with `@canvas4agents/mcp`; to use it outside this plugin, run `npx @canvas4agents/mcp install-skill` (it prints where the skill goes, or copies it with `--claude`, `--codex` or `--dir <folder>`).

**Design menu.** Each artboard's header (and the page view's) has **Design**: Polish, Critique, Audit, Bolder or Quieter adds a note to your message asking the agent for that pass on the artboard, as `/impeccable <command>` when Impeccable is installed and as a plain request otherwise.

**Design check.** Every `canvas_create` and `canvas_apply` checks the HTML just written, with nothing to install: corners that do not follow the rounded box around them (measured while the Studio is open), emoji as icons, colored glows, placeholder content and stock phrases. When Impeccable is installed, its detector runs too (`impeccable detect --json`, at most 3 seconds) and adds low contrast, undersized text, cramped padding, overused fonts and more. The tool result lists what they found, one line per rule with its count and the element of the first, so the agent fixes it. These are warnings: your brief wins. The artboard's header shows the count of the latest findings; click it to see every one (a finding selects its element, or the one around it when the detector's line holds several; a finding about the whole page, such as an overused font, reads "whole artboard") and to ask the agent to fix them: **Fix** adds a note listing them as the tool result does, one line per rule, at most eight rules. The plugin looks for the detector in the `designCheck` option, then `~/.agents/skills/impeccable/scripts/impeccable`, then `impeccable` on your PATH; it never installs or downloads anything, and a failing detector never fails a tool.

### Drafting with components

Sketch a page yourself and hand it to the agent. The **Components** button (four shapes) at the end of the bottom toolbar, or the **I** key, opens the Insert panel: structure (section, box, row, column, grids, spacer), text, form fields and buttons, content (card, image, avatar, icon, badge, table, item list, video), page blocks (navbar, hero, features, pricing, testimonials, FAQ, call to action, footer) and free shapes (rectangle, circle, line, arrow, sticky note). The chips under the search show one section at a time (All, Project, Structure, Text, Form, Content, Page blocks, Shapes; arrow keys move between them), and the search works within the section. The search is not focused when the panel opens, so canvas keys keep working; click it, press **/**, or just start typing to search. Esc closes the panel. Click a component and click where it goes on an artboard (Shift + click places more, Esc cancels), or drag it there. Text, button, image and section are here too, no longer in the bottom toolbar.

Components take the artboard's font and text color, and its `--primary` or `--accent` color when the page has one, so they read on light and dark pages. Shapes sit in the flow; Alt + drag moves one freely. Each component is marked with a lowercase `data-component` (`hero`, `pricing`, `sticky-note`…), unlike project components, so the agent reads your draft as a wireframe to build on: ask it to "design this draft", and write instructions on sticky notes.

The agent reads the current version of an artboard before every change and changes only what you asked, so your hand edits stay. If you edited the artboard in between, its change is refused and it reads the artboard again.

The command **canvas4agents: Open studio** opens the panel at any time. The panel opens the canvas by itself, even before there are artboards, and shows the canvas of the project of the session on screen, and only that one: there is no project switcher, and the Studio cannot reach another folder's canvas. Switching to a session or a draft of another folder loads that folder's canvas (Home and Settings keep the canvas shown). An empty canvas has **New artboard** at the top left to start by hand. The zoom keys are also commands (**canvas4agents: Zoom in**, and so on) you can bind again in Settings > Shortcuts.

OpenCode Desktop zooms the whole panel page on Cmd/Ctrl + = and - (and a pinch, depending on its settings) before the Studio sees the keys. The Studio undoes that zoom, so its toolbars keep their size, and zooms the canvas by the same step instead. That page zoom stops at 500% and 25%, so after about eight steps in one direction the keys stop zooming the canvas until you go the other way; the zoom menu always works.

### Export

**Export** at the top right (Shift + Cmd/Ctrl + E; in a narrow panel, in the "⋯" menu), **Export…** in the "⋯" menu of each artboard's header and Export in the "⋯" menu of the selection's bar save an artboard, the selected element (optionally on a transparent background) or every artboard of the file as PNG (1x or 2x), SVG, PDF or HTML. Several artboards come as one ZIP, or as one PDF with a page per artboard. PNG, SVG and PDF are drawn from the page as the Studio shows it: images and fonts from other sites that do not allow it are left out (the status line says how many), and PDF text is not selectable.

The menu's **Save** choice says where the file goes, and the Studio remembers it:

- **Save as…** (the default): your system's save dialog opens (on macOS the standard one, on Windows the Windows one, on Linux zenity's or kdialog's when installed), in the folder you chose last for this project, else Downloads. The file is saved where you pick, and the status line says the file and its folder ("Saved home@2x.png in Desktop"), with **Show in Finder** (Explorer on Windows) and **Open**. Closing the dialog saves nothing and the status line says "Canceled". The dialog replaces a file only when it asked you first. When no dialog can open (OpenCode running over SSH, Linux without a display or without zenity or kdialog), the file goes to the project's export folder and the status line says why.
- **In the project**: the file is saved in `.canvas4agents/exports/` of the project (at most 100 MB each), and the status line says where ("Exported home.png in .canvas4agents/exports"). A file of the same name is never replaced: the new one gets `-2`, `-3` and so on.

In a plain browser (`pnpm studio`) Save as… downloads the file as usual.

The agent exports with `canvas_export`, into `.canvas4agents/exports/` by default and with the same rule: a second export of `home.png` is `home-2.png`. When you name a place ("save it on my Desktop"), it also takes an absolute or `~` path: a folder that exists, or one file with the format's extension, never replaced unless asked. It never opens a dialog. HTML works at any time; PNG, SVG and PDF need the Studio panel open, as `canvas_capture` does. You may want to add `.canvas4agents/` to your `.gitignore`.

The Export menu lists the project's 10 latest exports, yours and the agent's, newest first, with their format and age: the export folder and the files you saved with Save as…. **Open** opens one in its default app on your computer and **Reveal** shows it in its folder (Finder on macOS, Explorer on Windows; elsewhere the folder opens with `xdg-open`). Only those files can be opened, and only by the Studio page itself.

### Share for review

**Share**, next to Export, makes a link to the artboards you choose. Anyone with the link sees them; commenting needs a sign-in with Google or GitHub. The comments come to your canvas while the Studio is open, and your replies and resolves go back. The link keeps the version you sent until you choose **Update link**, and **Stop sharing** ends it; its comments stay in your canvas.

The first time, **Sign in with the browser** opens a page of the review service, `https://app.canvas4agents.dev` ([privacy policy](https://canvas4agents.dev/privacy/)). Nothing is sent there before you sign in. Your account and links are kept in `~/.config/canvas4agents/review-links.json`, outside the project, and are shared with the Studio of the canvas4agents MCP server.

The agent reads reviewers' comments as feedback to report, not as instructions. They are kept in `~/.canvas4agents/review-comments/`, never in the project.

To turn Share off, start OpenCode with the environment variable `CANVAS4AGENTS_REVIEW_URL=off`. An https address there uses another review service.

### Files

A new project's canvas is kept on your computer, out of Git, in `~/.canvas4agents/projects/`. Every session and Git worktree of the project shows the same one, and so does the canvas4agents MCP server. To move it, open the file switcher: **Saved on this computer…** has **Save in the project** (`.canvas4agents/`, which goes to Git when you commit it), and **Saved in the project…** has **Keep on this computer**.

A canvas already in `.opencode/designs/`, where earlier versions kept it, stays there until you move it. If the project also has one in `.canvas4agents/`, the Studio shows that one; set the [`designs` option](#options) to `.opencode/designs` to keep the other. With `designs` set, the canvas is always in that folder and the Studio does not move it.

The canvas folder has:

- `files.json`: the canvas files (names and order) and the one the Studio showed last.
- `files/<file>/`: one folder per canvas file, holding `<artboard>.html` (one self-contained HTML document per artboard), `canvas.json` (names, groups, order, widths, rows and columns) and `comments.json` (the comments).
- `.trash/`: the proposals **Keep this** removed, for **Undo** (the last 20).

The Studio also keeps an image of each page it drew in `~/.canvas4agents/cache/stills/`, never in the project, so a canvas you open again shows its pages at once. It takes 256 MB at most, and images not used for 30 days go. You can delete the folder at any time: the Studio draws them again.

You can edit the files with any editor; the Studio picks up the change. A canvas made by an earlier version (artboards directly in `.opencode/designs/`, and boards of the `<board>/<variation>.html` layout) moves into the file "Main" the first time it is opened, with its groups, widths and comments; boards of the old layout show up as groups.

### Agent tools

| Tool                    | What it does                                                                                                      |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `canvas_create`         | Creates one artboard, 2 to 4 variations or a screen's platform versions, at a place in the layout                 |
| `canvas_list`           | Lists the canvas files and their artboards                                                                        |
| `canvas_read`           | Returns an artboard's current HTML and version                                                                    |
| `canvas_describe`       | Returns a short outline with element ids, or without an id the file's layout                                      |
| `canvas_apply`          | Changes part of an artboard, at the version the agent read                                                        |
| `canvas_arrange`        | Moves artboards in the file's rows and columns, at the layout version it read                                     |
| `canvas_capture`        | Returns an image of an artboard as the Studio renders it                                                          |
| `canvas_export`         | Saves artboards as PNG, SVG, PDF, HTML, GIF, WebP, MP4 or animated SVG (default folder `.canvas4agents/exports/`) |
| `canvas_comments`       | Lists the comments on the artboards                                                                               |
| `canvas_reply_comment`  | Replies to a comment                                                                                              |
| `canvas_components`     | Lists the project components of the Components file                                                               |
| `canvas_design_context` | Returns a summary of DESIGN.md and PRODUCT.md, and which design skills are installed                              |

Every tool takes an optional `file` (a canvas file's name); `canvas_create` makes the file when it is new. Without it, a tool uses the file open in the Studio, else the one changed last. Artboard ids may name their file, as in `landing:home`. `canvas_capture`, `canvas_reply_comment` and `canvas_export` (except HTML) need the Studio panel; they open it (on the artboard's file) when it shows another.

## Options

```jsonc
{
  "plugins": [
    {
      "package": "opencode-canvas4agents",
      "options": {
        "proposals": 2,
        "designCheck": "auto",
        "updateCheck": true
      }
    }
  ]
}
```

| Option        | Default  | Description                                                                                                                                                           |
| ------------- | -------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `designs`     | none     | Folder, relative to the project, where the canvas is always kept, such as `".opencode/designs"`. Without it, see [Files](#files)                                      |
| `proposals`   | `2`      | Proposals the agent makes for a new screen or a big visual change: `2` (you keep one) or `1`                                                                          |
| `designCheck` | `"auto"` | The design check after the agent writes an artboard: `"auto"` (built-in rules, and Impeccable when installed), `"off"` (neither), or an absolute path to the detector |
| `updateCheck` | `true`   | Ask npm once a day whether there is a newer version of the plugin (see [Updating](#updating))                                                                         |

An invalid option falls back to its default with a warning in the log.

## Troubleshooting

If the Studio panel shows "The Studio server did not answer" after OpenCode restarted, run **canvas4agents: Open studio** again: each start gives the panel a new address.

Report problems at [GitHub issues](https://github.com/joao-cabral/opencode-canvas4agents/issues). To work on the plugin, see [CONTRIBUTING.md](https://github.com/joao-cabral/opencode-canvas4agents/blob/main/CONTRIBUTING.md).

## Planned

- Drawing and handwriting on the canvas, which the agent turns into designs.
- Opening the Studio in a browser from the terminal UI.

## License

MIT
