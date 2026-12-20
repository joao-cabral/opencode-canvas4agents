// What the window offers of a folder's canvas outside the Studio: `@` mentions, the pill above the
// chat and the artboard picker of "Add canvas context". It reads the index the `index` RPC answers
// (src/overview.ts) and the Studio's last `selection` message. No host APIs here, so tests can
// load it with Node.
const { noteFor } = require("./notes")

/** Items one query returns at most; the host caps every provider together at 32. */
const MENTION_LIMIT = 16

/** Typing `@canvas:` keeps only canvas items: the word is dropped before matching. */
const PREFIX = "canvas:"

/**
 * How long a submitted prompt counts as "agent working" without the server saying a turn that
 * used the canvas runs: a turn that never touches the canvas reports nothing.
 */
const PROVISIONAL_SECONDS = 20

const str = (value, limit = 200) => (typeof value === "string" ? value.slice(0, limit) : "")

/** The `index` RPC's output, checked, or null. */
function parseIndex(output) {
  if (!output || typeof output !== "object" || typeof output.key !== "string") return null
  const list = (value) =>
    Array.isArray(value) ? value.filter((item) => item && typeof item === "object") : []
  return {
    key: output.key,
    name: str(output.name),
    directory: str(output.directory, 4096),
    file: str(output.file),
    files: list(output.files).map((file) => ({
      slug: str(file.slug),
      name: str(file.name) || str(file.slug),
      count: Number(file.count) || 0,
    })),
    artboards: list(output.artboards)
      .filter((artboard) => typeof artboard.id === "string")
      .map((artboard) => ({
        id: str(artboard.id),
        name: str(artboard.name) || str(artboard.id),
        file: str(artboard.file),
      })),
    components: list(output.components)
      .filter((component) => typeof component.name === "string")
      .map((component) => ({
        name: str(component.name, 80),
        variant: str(component.variant, 80) || "default",
        artboard: str(component.artboard),
        html: str(component.html, 4000),
      })),
    busy: output.busy === true,
  }
}

/**
 * The Studio's `selection` message as the window keeps it: the selected element of the canvas
 * `project` (a project key), or null when nothing is selected or the message is not one.
 */
function selectionOf(message) {
  if (!message || message.type !== "selection" || !message.artboard || !message.tag) return null
  if (typeof message.nodeId !== "string" || typeof message.project !== "string") return null
  return {
    project: message.project,
    canvas: str(message.canvas),
    file: str(message.file),
    artboard: str(message.artboard),
    name: str(message.name) || str(message.artboard),
    nodeId: str(message.nodeId),
    tag: str(message.tag, 40),
    selector: str(message.selector, 300),
    html: str(message.html, 4000),
  }
}

/** The selection when it is on `index`'s canvas. */
function selectionIn(index, selection) {
  return index && selection && selection.project === index.key ? selection : null
}

/** The selected element as the Studio's own Chat button sends it (gui/notes.js). */
function elementMessage(selection) {
  return { ...selection, type: "element" }
}

const fileName = (index, slug) => {
  const file = index.files.find((entry) => entry.slug === slug)
  return file ? file.name : slug
}

/**
 * Everything the user may point at, in order: the selection, the artboards of the file shown,
 * the other files' artboards, the components. Each with the text a mention inserts and its note.
 */
function entries(index, selection) {
  if (!index) return []
  const list = []
  const selected = selectionIn(index, selection)
  if (selected) {
    const note = noteFor(elementMessage(selected))
    list.push({
      id: "selection",
      group: "Selection",
      label: `Selection: <${selected.tag}> in ${selected.name}`,
      description: selected.selector || selected.file,
      text: `@${selected.name} <${selected.tag}>`,
      note,
    })
  }
  const shownFirst = [...index.artboards].sort(
    (a, b) => Number(b.file === index.file) - Number(a.file === index.file),
  )
  for (const artboard of shownFirst) {
    const file = fileName(index, artboard.file)
    list.push({
      id: `artboard:${artboard.id}`,
      group: file,
      label: artboard.name,
      description: `Artboard in ${file}`,
      text: `@${artboard.name}`,
      note: noteFor({
        type: "artboard",
        canvas: index.name,
        file,
        artboard: artboard.id,
        name: artboard.name,
      }),
    })
  }
  index.components.forEach((component, position) => {
    const host = index.artboards.find((artboard) => artboard.id === component.artboard)
    const variant = component.variant === "default" ? "" : ` · ${component.variant}`
    list.push({
      id: `component:${position}:${component.name}:${component.variant}`,
      group: "Components",
      label: `${component.name}${variant}`,
      description: "Project component",
      text: `@${component.name}`,
      note: noteFor({
        type: "component",
        canvas: index.name,
        file: fileName(index, component.artboard.split(":")[0]),
        artboard: component.artboard,
        name: host ? host.name : component.artboard,
        component: component.name,
        variant: component.variant,
        html: component.html,
      }),
    })
  })
  return list.filter((entry) => entry.note)
}

/** Lowercase words of a query, without the `@` and the `canvas:` prefix. */
function words(text) {
  let query = String(text == null ? "" : text)
    .trim()
    .toLowerCase()
  if (query.startsWith("@")) query = query.slice(1)
  if (query.startsWith(PREFIX)) query = query.slice(PREFIX.length)
  return query.split(/\s+/).filter(Boolean)
}

/** The `MentionItem`s for what the user typed after `@`: every word must match. */
function mentionItems(index, selection, text, limit = MENTION_LIMIT) {
  const wanted = words(text)
  return entries(index, selection)
    .filter((entry) => {
      const haystack = `${entry.label} ${entry.description} ${entry.group}`.toLowerCase()
      return wanted.every((word) => haystack.includes(word))
    })
    .slice(0, limit)
    .map((entry) => ({
      id: entry.id,
      label: entry.label,
      description: entry.description,
      text: entry.text,
      note: entry.note.text,
    }))
}

/** `Dialog.SelectAsync` options for the artboard picker: artboards by file, then components. */
function pickerOptions(index) {
  return entries(index, null).map((entry) => ({
    value: entry.id,
    label: entry.label,
    description: entry.description,
    group: entry.group,
  }))
}

/** The note (`{ title, text }`) of a picked option, or null. */
function noteForPick(index, value) {
  const entry = entries(index, null).find((item) => item.id === value)
  return entry ? entry.note : null
}

/** Whether the folder's canvas has any artboard (the pill hides otherwise). */
function hasArtboards(index) {
  return Boolean(index && index.files.some((file) => file.count > 0))
}

/** Whether to show "agent working": the server says so, or a prompt went out a moment ago. */
function busyOf(index, submittedAt, now) {
  if (index && index.busy) return true
  return typeof submittedAt === "number" && now - submittedAt < PROVISIONAL_SECONDS * 1000
}

/** The pill's text ("Canvas · Main · 1 selected"), or null when the folder has no canvas. */
function pillText(index, selection, busy) {
  if (!hasArtboards(index)) return null
  const parts = ["Canvas", fileName(index, index.file)]
  if (busy) parts.push("Agent working")
  else if (selectionIn(index, selection)) parts.push("1 selected")
  return parts.join(" · ")
}

module.exports = {
  MENTION_LIMIT,
  PREFIX,
  PROVISIONAL_SECONDS,
  parseIndex,
  selectionOf,
  selectionIn,
  elementMessage,
  mentionItems,
  pickerOptions,
  noteForPick,
  hasArtboards,
  busyOf,
  pillText,
}
