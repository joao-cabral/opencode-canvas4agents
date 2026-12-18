# opencode-canvas4agents

Design with your agent in OpenCode. The agent proposes pages and components as HTML variations side by side in a studio panel, you compare them, select elements to send back as context, and pick the one to keep.

Built on [canvas4agents](https://github.com/joao-cabral/canvas4agents).

> Early preview. It needs OpenCode 2.6.3 or newer, and the studio panel uses OpenCode Desktop's experimental GUI plugin API.

## Install

Add the plugin to your global OpenCode config, `~/.config/opencode/opencode.json(c)`. OpenCode Desktop loads plugin panels only from the global config.

```jsonc
{
  "plugins": ["opencode-canvas4agents"]
}
```

OpenCode Desktop asks you to enable the plugin and lists what it needs: embedded web views (for the studio) and calls to its own server part.

## Use

1. Ask the agent for variations, such as "give me three takes on a pricing card".
2. The agent calls `canvas_create_board`, and the Studio panel opens with the variations side by side.
3. Turn on **Select element** and click parts of a variation. A click adds a note to your message with the element's selector and HTML. One element at a time: clicking another replaces the note.
4. Press **Use this** on the variation you want, and send your message. The agent continues from it.

The command **canvas4agents: Open studio** opens the panel at any time. Boards are saved as HTML files in `.opencode/designs/` in your project.

## Options

```jsonc
{
  "plugins": [
    {
      "package": "opencode-canvas4agents",
      "options": { "designs": ".opencode/designs" }
    }
  ]
}
```

| Option    | Default             | Description                                             |
| --------- | ------------------- | ------------------------------------------------------- |
| `designs` | `.opencode/designs` | Folder, relative to the project, where boards are saved |

## Planned

- A richer studio with direct editing, built on `canvas4agents/react`.
- Opening the studio in a browser from the terminal UI.

## License

MIT
