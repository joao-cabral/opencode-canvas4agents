// Composer notes for the studio's messages. No host APIs here, so tests can load it with Node.

const HTML_LIMIT = 4000

/** The `Composer.AttachNote` fields for a studio message, or null for a message that adds none. */
function noteFor(message) {
  if (!message || typeof message !== "object") return null
  const board = String(message.board || "")
  const variant = String(message.variant || "")
  if (message.type === "choose" && board && variant) {
    return {
      title: `Use variation ${variant}`,
      text: `In canvas4agents board ${board}, the user chose variation "${variant}". Continue from it.`,
    }
  }
  if (message.type === "element" && board && variant && message.selector) {
    const html = String(message.html || "").slice(0, HTML_LIMIT)
    return {
      title: `${variant}: ${message.selector}`,
      text: `Selected in canvas4agents board ${board}, variation "${variant}", element \`${message.selector}\`:\n\n${html}`,
    }
  }
  return null
}

module.exports = { noteFor, HTML_LIMIT }
