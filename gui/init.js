// Window half: a side panel that embeds the studio the server part serves, opens when the agent
// creates a board, and turns the studio's choices and selected elements into composer notes.
const plugin = require("@opencode/plugin")
const ui = require("@opencode/ui")
const host = require("./host")
const { noteFor } = require("./notes")

module.exports = plugin.defineWindow((ctx) => {
  const Layout = ctx.GetService("Layout")
  const Server = ctx.GetService("Server")
  const Embeds = ctx.GetService("Embeds")
  const Composer = ctx.GetService("Composer")
  const changed = ctx.CreateSignal()

  const state = { embed: null, url: null, error: null, elementNote: null }

  function fail(message) {
    state.error = message
    console.warn(`[canvas4agents] ${message}`)
    changed.Fire()
  }

  async function open(target) {
    if (!Embeds.Available()) return fail("Embedded web views are not available in this build.")
    if (!target) {
      const res = await Server.RpcAsync(host.RPC, "status", {})
      const output = host.output(res)
      if (!output || !output.url) return fail(`The canvas4agents server part did not answer (${res.status}).`)
      target = output.url
    }
    if (state.embed && host.isClosed(Embeds.State(state.embed))) state.embed = null
    if (state.embed) {
      if (target !== state.url) Embeds.Navigate(state.embed, target)
    } else {
      state.embed = await Embeds.CreateAsync({ url: target, title: "canvas4agents" })
    }
    state.url = target
    state.error = null
    changed.Fire()
    Layout.OpenPanel("studio")
  }

  function receive(message) {
    if (!message || typeof message !== "object") return
    if (message.type === "ping" && state.embed) {
      Embeds.PostMessage(state.embed, { type: "pong", at: Date.now() })
      return
    }
    const note = noteFor(message)
    if (!note) return
    // One selected element at a time: a new selection replaces the card of the previous one.
    if (message.type === "element" && state.elementNote) Composer.DetachAttachment(state.elementNote)
    const id = Composer.AttachNote({ title: note.title, text: note.text, origin: "canvas4agents" })
    if (message.type === "element") state.elementNote = id
  }

  Embeds.Message.Connect((id, payload) => {
    if (id === state.embed) receive(payload)
  })

  Embeds.Changed.Connect((id) => {
    if (id === state.embed) changed.Fire()
  })

  // Studio messages that went through the server part, from any session on screen.
  task.spawn(async () => {
    while (!task.signal.aborted) {
      await task.wait(state.embed ? host.POLL_SECONDS : 2)
      if (!state.embed) continue
      const output = host.output(await Server.RpcAsync(host.RPC, "take", {}))
      for (const json of (output && output.messages) || []) {
        try {
          receive(JSON.parse(json))
        } catch (error) {
          console.warn(`[canvas4agents] bad studio message: ${error}`)
        }
      }
    }
  })

  // Keeps the window drawing the studio while it is open (see host.REPAINT_SECONDS).
  const repaint = ctx.CreateSignal()
  task.spawn(async () => {
    while (!task.signal.aborted) {
      await task.wait(host.REPAINT_SECONDS)
      if (state.embed) repaint.Fire()
    }
  })

  Server.OnEvent(host.BOARD_EVENT).Connect((event) => {
    const data = host.eventData(event)
    task.spawn(() => open(data && data.url))
  })

  ctx.AddCommand({
    id: "open",
    title: "canvas4agents: Open studio",
    run: () => {
      task.spawn(() => open())
    },
  })

  ctx.AddPanel({
    id: "studio",
    title: "Studio",
    wide: true,
    render: (view, props) =>
      view.Memo("studio", `${changed.Version()}:${repaint.Version()}:${props.width}x${props.height}`, () => {
        if (state.embed && host.isClosed(Embeds.State(state.embed))) state.embed = null
        if (!state.embed) {
          return ui.col({ w: "full", h: "full", pad: 16, gap: 12 }, [
            ui.text(state.error || "Boards the agent creates open here.", {
              size: 12,
              color: state.error ? "status-danger" : "text-weak",
            }),
            ui.button({ text: "Open studio", onPress: view.Handler(() => open()) }),
          ])
        }
        return ui.embed({
          embed: state.embed,
          w: "full",
          h: "full",
          opacity: host.REPAINT_OPACITY[repaint.Version() % 2],
          label: "canvas4agents studio",
        })
      }),
  })
})
