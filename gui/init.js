// Window half: a side panel that embeds the studio the server part serves, opens when the agent
// creates artboards, and turns what the user sends from the canvas into composer notes. Outside the
// panel: `@` mentions of the canvas, a pill above the chat, "Add canvas context" in the composer's
// add menu and "Open canvas" on session rows (gui/mentions.js).
const plugin = require("@opencode/plugin")
const ui = require("@opencode/ui")
const host = require("./host")
const { noteFor } = require("./notes")
const mentions = require("./mentions")

/** Folders whose index the window keeps at most. */
const INDEX_LIMIT = 8
/** A folder whose index could not be read is not asked again for this long. */
const RETRY_SECONDS = 10

module.exports = plugin.defineWindow((ctx) => {
  const Layout = ctx.GetService("Layout")
  const Server = ctx.GetService("Server")
  const Embeds = ctx.GetService("Embeds")
  const Composer = ctx.GetService("Composer")
  const Sessions = ctx.GetService("Sessions")
  const App = ctx.GetService("App")
  const Dialog = ctx.GetService("Dialog")
  const Tabs = ctx.GetService("Tabs")
  const Toast = ctx.GetService("Toast")
  const System = ctx.GetService("System")
  const changed = ctx.CreateSignal()
  /** An index or the selection changed: the pill above the chat draws again. */
  const indexed = ctx.CreateSignal()
  const routes = host.hasRoutes(App)

  const state = {
    embed: null,
    url: null,
    /** The canvas the page shows, and the folder it was chosen for. */
    key: null,
    directory: null,
    error: null,
    opening: false,
    typing: false,
    /**
     * Notes the composer keeps one of, by kind: the selected element's and the latest move of an
     * artboard (`{ id, directory }` each).
     */
    notes: { element: null, move: null },
    activeUntil: 0,
    /** The panel's size in points as last drawn. */
    panel: null,
    /** The `index` RPC's answer per folder ("" for none), newest last. */
    index: new Map(),
    loading: new Set(),
    /** Folders whose index changed while it was being read. */
    stale: new Set(),
    failedAt: new Map(),
    /** The Studio's selected element (mentions.selectionOf), or null. */
    selection: null,
    /** When a prompt went out, per folder: "agent working" until the server says (mentions.busyOf). */
    submittedAt: new Map(),
    /** Studio addresses another session's agent asked for, by session, opened when it is routed. */
    pending: new Map(),
  }

  function fail(message) {
    state.error = message
    console.warn(`[canvas4agents] ${message}`)
    changed.Fire()
  }

  /** The folder of the session (or draft) on screen, or "" without one. */
  function sessionDirectory() {
    try {
      if (routes) return host.routeDirectory(App.Route())
      if (Composer.Active() && Composer.Directory()) return Composer.Directory()
      const routed = Sessions.Routed()
      return (routed && routed.directory) || ""
    } catch (_error) {
      return ""
    }
  }

  /** The canvas to show for `directory` (see the `status` RPC). */
  async function canvasFor(directory) {
    const res = await Server.RpcAsync(host.RPC, "status", directory ? { directory } : {})
    const output = host.output(res)
    if (!output || !output.url) throw new Error(`the server part did not answer (${res.status})`)
    return { key: output.key, url: output.url, directory }
  }

  /**
   * Shows the canvas of `url` in the open studio. A panel address reaches one canvas only
   * (`/p/<token>/`, host.canvasOf), so another canvas loads its own address, and so does the
   * same canvas under a new token (a restarted server).
   */
  function show(url) {
    const key = host.canvasOf(url)
    if (!state.embed || !key) return
    if (key === state.key && host.panelOf(url) === host.panelOf(state.url)) return
    Embeds.Navigate(state.embed, url)
    state.key = key
    state.url = url
    state.activeUntil = Date.now() + host.ACTIVE_SECONDS * 1000
  }

  /**
   * Opens the studio on `target` (a canvas's panel address), or on the canvas of `directory` (the
   * folder on screen without it); `sessionId` opens the panel there.
   */
  async function open(target, options) {
    const { directory, sessionId } = options || {}
    state.opening = true
    try {
      if (!Embeds.Available()) return fail("Embedded web views are not available in this build.")
      if (!target) {
        const shown = await canvasFor(directory === undefined ? sessionDirectory() : directory)
        state.directory = shown.directory
        target = shown.url
      }
      const key = host.canvasOf(target)
      if (state.embed && host.isClosed(Embeds.State(state.embed))) state.embed = null
      if (state.embed && key) {
        show(target)
      } else if (state.embed) {
        if (target !== state.url) Embeds.Navigate(state.embed, target)
        state.key = key
        state.url = target
      } else {
        state.embed = await Embeds.CreateAsync({ url: target, title: "canvas4agents" })
        state.key = key
        state.url = target
      }
      state.error = null
      Layout.OpenPanel("studio", sessionId ? { sessionId } : undefined)
    } catch (error) {
      fail(`Could not open the studio: ${error}`)
    } finally {
      state.opening = false
      changed.Fire()
    }
  }

  /** Reads the index of `directory`'s canvas again; one read per folder at a time. */
  async function refreshIndex(directory) {
    const folder = directory || ""
    if (state.loading.has(folder)) {
      state.stale.add(folder)
      return state.index.get(folder) || null
    }
    state.loading.add(folder)
    try {
      do {
        state.stale.delete(folder)
        const res = await Server.RpcAsync(host.RPC, "index", folder ? { directory: folder } : {})
        const index = mentions.parseIndex(host.output(res))
        if (!index) throw new Error(`the server part did not answer (${res && res.status})`)
        state.index.delete(folder)
        state.index.set(folder, index)
        while (state.index.size > INDEX_LIMIT) state.index.delete(state.index.keys().next().value)
        state.failedAt.delete(folder)
        indexed.Fire()
      } while (state.stale.has(folder))
    } catch (error) {
      state.failedAt.set(folder, Date.now())
      console.warn(`[canvas4agents] could not read the canvas of ${folder || "the window"}: ${error}`)
    } finally {
      state.loading.delete(folder)
    }
    return state.index.get(folder) || null
  }

  /** The cached index of `directory`, asking the server for it once when there is none. */
  function indexFor(directory) {
    const folder = directory || ""
    const index = state.index.get(folder)
    const failed = state.failedAt.get(folder)
    if (!index && !state.loading.has(folder) && !(failed && Date.now() - failed < RETRY_SECONDS * 1000)) {
      task.defer(() => task.spawn(() => refreshIndex(folder)))
    }
    return index || null
  }

  /**
   * Attaches a note of `kind` ("element" or "move"), replacing the previous one of that kind that
   * was not sent: one selection, and the latest move, at a time.
   */
  function attachOne(kind, note, directory) {
    const previous = state.notes[kind]
    if (previous) Composer.DetachAttachment(previous.id)
    const id = Composer.AttachNote({ title: note.title, text: note.text, origin: "canvas4agents" })
    state.notes[kind] = id ? { id, directory: directory || sessionDirectory() } : null
  }

  /** The panel's size, which the page compares with its own to find its page zoom (host.panelMessage). */
  function sendPanel() {
    const message = state.embed && host.panelMessage(state.panel)
    if (message) Embeds.PostMessage(state.embed, message)
  }

  /** Opens a page the Studio asks for (host.linkOf); the server part says which review service. */
  async function openLink(message) {
    let url = host.linkOf(message)
    if (!url) {
      const res = await Server.RpcAsync(
        host.RPC,
        "status",
        state.directory ? { directory: state.directory } : {},
      )
      const output = host.output(res)
      url = host.linkOf(message, output && output.review)
    }
    if (url) System.OpenExternal(url)
    else console.warn("[canvas4agents] the Studio asked for a page the window does not open")
  }

  function receive(message) {
    if (!message || typeof message !== "object") return
    if (message.type === "activity") {
      state.activeUntil = Date.now() + host.ACTIVE_SECONDS * 1000
      return
    }
    if (message.type === "typing") {
      state.typing = Boolean(message.on)
      return
    }
    if (message.type === "ping" && state.embed) {
      Embeds.PostMessage(state.embed, { type: "pong", at: Date.now() })
      return
    }
    if (message.type === "copy") {
      const text = host.copyOf(message)
      if (text) System.CopyText(text)
      return
    }
    if (message.type === "link") {
      task.spawn(() => openLink(message))
      return
    }
    if (message.type === "hello") {
      sendPanel()
      return
    }
    if (message.type === "selection") {
      state.selection = mentions.selectionOf(message)
      indexed.Fire()
      return
    }
    if (message.type === "files") {
      // The Studio's files or artboards changed (made, renamed or deleted by hand).
      task.spawn(() => refreshIndex(state.directory || ""))
      return
    }
    const note = noteFor(message)
    if (!note) return
    if (message.type === "element" || message.type === "move")
      return attachOne(message.type, note, state.directory)
    Composer.AttachNote({ title: note.title, text: note.text, origin: "canvas4agents" })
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

  // Keeps the window drawing the studio while it is open: every frame while the user interacts
  // with it, else every host.REPAINT_SECONDS (see host.ACTIVE_SECONDS).
  const repaint = ctx.CreateSignal()
  task.spawn(async () => {
    while (!task.signal.aborted) {
      if (state.embed && Date.now() < state.activeUntil) await task.wait()
      else await task.wait(host.REPAINT_SECONDS)
      if (state.embed) repaint.Fire()
    }
  })

  // The canvas follows the session on screen: another session, or a draft in another folder.
  async function follow() {
    if (!state.embed) return
    const directory = sessionDirectory()
    if (!directory || directory === state.directory) return
    state.directory = directory
    try {
      show((await canvasFor(directory)).url)
    } catch (error) {
      console.warn(`[canvas4agents] could not follow the session's folder: ${error}`)
    }
  }
  if (routes) {
    App.RouteChanged.Connect((route) => {
      openPending()
      task.spawn(follow)
      const directory = host.routeDirectory(route)
      if (directory) task.spawn(() => refreshIndex(directory))
    })
  } else {
    // Hosts before contract 1.22 (see host.hasRoutes).
    Sessions.RoutedChanged.Connect(() => {
      openPending()
      task.spawn(follow)
    })
    task.spawn(async () => {
      while (!task.signal.aborted) {
        await task.wait(host.FOLLOW_SECONDS)
        await follow()
      }
    })
  }

  /** The session and folder on screen. */
  function routed() {
    try {
      if (routes) {
        const route = App.Route()
        return { sessionId: host.routeSession(route), directory: host.routeDirectory(route) }
      }
      const session = Sessions.Routed()
      return { sessionId: (session && session.id) || "", directory: sessionDirectory() }
    } catch (_error) {
      return { sessionId: "", directory: "" }
    }
  }

  // Scoped to the session whose agent asked (host.canvasEventAction).
  Server.OnEvent(host.CANVAS_EVENT).Connect((event) => {
    const data = host.eventData(event)
    const action = host.canvasEventAction(data, routed())
    if (action === "open") {
      task.spawn(() => open(data && data.url))
      return
    }
    state.pending.delete(data.sessionID)
    state.pending.set(data.sessionID, data.url)
    while (state.pending.size > host.PENDING_LIMIT) state.pending.delete(state.pending.keys().next().value)
  })

  /** Opens the Studio another session's agent asked for, once the person is on that session. */
  function openPending() {
    const { sessionId } = routed()
    if (!sessionId || !state.pending.has(sessionId)) return
    const url = state.pending.get(sessionId)
    state.pending.delete(sessionId)
    task.spawn(() => open(url, { sessionId }))
  }

  // The agent wrote on a canvas, or a turn that used it started or ended.
  Server.OnEvent(host.CHANGED_EVENT).Connect((event) => {
    const data = host.eventData(event)
    if (!data || typeof data.key !== "string") return
    for (const [folder, index] of state.index) {
      if (index.key !== data.key) continue
      if (data.busy || index.busy) state.submittedAt.delete(folder)
      task.spawn(() => refreshIndex(folder))
    }
  })

  // A prompt went out: the notes it carried are sent, and the Studio of that folder shows the
  // agent working before the server can tell (host.js, Composer.Submitted).
  if (Composer.Submitted && typeof Composer.Submitted.Connect === "function") {
    Composer.Submitted.Connect((event) => {
      const directory = (event && event.directory) || sessionDirectory()
      for (const kind of Object.keys(state.notes)) {
        const sent = state.notes[kind]
        if (sent && (!directory || host.sameFolder(sent.directory, directory))) state.notes[kind] = null
      }
      if (!directory) return
      state.submittedAt.set(directory, Date.now())
      indexed.Fire()
      task.spawn(async () => {
        await task.wait(mentions.PROVISIONAL_SECONDS)
        indexed.Fire()
      })
      const index = state.index.get(directory)
      const shown = host.sameFolder(directory, state.directory) || Boolean(index && index.key === state.key)
      if (state.embed && shown) {
        Embeds.PostMessage(state.embed, { type: "submitted" })
        state.activeUntil = Date.now() + host.ACTIVE_SECONDS * 1000
      }
    })
  }

  // `@` mentions of the canvas of the composer's folder, from the cached index (host.js).
  if (typeof ctx.AddMentionProvider === "function") {
    ctx.AddMentionProvider({
      id: "canvas",
      label: "Canvas",
      icon: host.MENTION_ICON,
      query: (text, context) => {
        const directory = (context && context.directory) || sessionDirectory()
        return mentions.mentionItems(indexFor(directory), state.selection, text)
      },
    })
  }

  /** "Add canvas context": the selected element, else an artboard or component picked from a list. */
  async function addContext() {
    const directory = sessionDirectory()
    const index = indexFor(directory) || (await refreshIndex(directory))
    const selection = mentions.selectionIn(index, state.selection)
    if (selection) {
      const note = noteFor(mentions.elementMessage(selection))
      if (note) attachOne("element", note, directory)
      return
    }
    const options = mentions.pickerOptions(index)
    if (!options.length) {
      Toast.Info("No canvas here yet", "Ask the agent for a page or a component first.")
      return
    }
    const value = await Dialog.SelectAsync({
      title: "Add canvas context",
      body: "Nothing is selected in the Studio. Pick an artboard or a component to add to your message.",
      options,
      placeholder: "Search artboards and components",
    })
    const note = value && mentions.noteForPick(index, value)
    if (note) Composer.AttachNote({ title: note.title, text: note.text, origin: "canvas4agents" })
  }

  /** "Open canvas" on a session row: that session, with the Studio on its folder's canvas. */
  async function openSession(sessionId) {
    const session = sessionId ? Sessions.Get(sessionId) : null
    const directory = (session && session.directory) || ""
    if (sessionId) Tabs.Open({ sessionId })
    await open(undefined, { directory, sessionId })
  }

  function addMenuItem(spec) {
    try {
      ctx.AddMenuItem(spec)
    } catch (error) {
      console.warn(`[canvas4agents] no ${spec.menu} menu in this host: ${error}`)
    }
  }
  addMenuItem({
    menu: "composer.add",
    id: "add-context",
    title: "Add canvas context",
    icon: host.MENTION_ICON,
    run: () => {
      task.spawn(addContext)
    },
  })
  addMenuItem({
    menu: "session.row",
    id: "open-canvas",
    title: "Open canvas",
    icon: host.MENTION_ICON,
    run: (sessionId) => {
      task.spawn(() => openSession(sessionId))
    },
  })

  // A pill above the chat while the folder has a canvas: its file, the selection or the agent
  // working; a click opens the Studio.
  try {
    ctx.AddSlot({
      id: "pill",
      at: "composer.before",
      render: (view, props) => {
        const directory = (props && props.directory) || ""
        return view.Memo("pill", `${indexed.Version()}:${directory}`, () => {
          const index = indexFor(directory)
          const busy = mentions.busyOf(index, state.submittedAt.get(directory), Date.now())
          const text = mentions.pillText(index, state.selection, busy)
          if (!text) return null
          return ui.row({ pb: 6 }, [
            ui.row(
              {
                px: 10,
                py: 4,
                gap: 6,
                align: "center",
                radius: 999,
                fill: "surface-1",
                hover: "surface-hover",
                press: "surface-press",
                border: "border-weak",
                cursor: "pointer",
                label: `${text}. Open the Studio`,
                help: "Open the Studio",
                onPress: view.Handler(() => {
                  task.spawn(() => open(undefined, { directory }))
                }),
              },
              [
                ui.icon(host.MENTION_ICON, { size: 12, color: busy ? "accent" : "icon-weak" }),
                ui.text(text, { size: 12, color: "text-weak", truncate: true }),
              ],
            ),
          ])
        })
      },
    })
  } catch (error) {
    console.warn(`[canvas4agents] no composer.before slot in this host: ${error}`)
  }

  task.spawn(() => refreshIndex(sessionDirectory()))

  ctx.AddCommand({
    id: "open",
    title: "canvas4agents: Open studio",
    run: () => {
      task.spawn(() => open())
    },
  })

  // Canvas keys the host keeps for itself (see host.STUDIO_KEYS): they reach the page as messages.
  for (const command of host.STUDIO_KEYS) {
    ctx.AddCommand({
      id: command.id,
      title: `canvas4agents: ${command.title}`,
      bind: command.bind,
      enabled: () => Boolean(state.embed),
      run: () => {
        if (!state.embed || !Layout.RegionFocused()) return false
        // A key without mod types a character: it stays with the field or artboard being typed in.
        if (command.plain && state.typing) return false
        Embeds.PostMessage(state.embed, command.message)
        state.activeUntil = Date.now() + host.ACTIVE_SECONDS * 1000
        repaint.Fire()
      },
    })
  }

  ctx.AddPanel({
    id: "studio",
    title: "Studio",
    wide: true,
    render: (view, props) =>
      view.Memo("studio", `${changed.Version()}:${repaint.Version()}:${props.width}x${props.height}`, () => {
        if (state.embed && host.isClosed(Embeds.State(state.embed))) state.embed = null
        const panel = { width: props.width, height: props.height }
        if (!state.panel || state.panel.width !== panel.width || state.panel.height !== panel.height) {
          state.panel = panel
          if (state.embed) task.defer(sendPanel)
        }
        if (!state.embed && !state.opening && !state.error) {
          // The panel shows the canvas itself: open it as soon as the panel draws without one.
          state.opening = true
          task.defer(() => task.spawn(() => open()))
        }
        if (!state.embed) {
          if (!state.error) return ui.col({ w: "full", h: "full" }, [])
          return ui.col({ w: "full", h: "full", pad: 16, gap: 12 }, [
            ui.text(state.error, { size: 12, color: "status-danger" }),
            ui.button({
              text: "Try again",
              onPress: view.Handler(() => {
                state.error = null
                task.spawn(() => open())
              }),
            }),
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
