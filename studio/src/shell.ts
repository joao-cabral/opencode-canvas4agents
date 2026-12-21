// OpenCode Desktop zooms the whole Studio page on Cmd/Ctrl + = / - (its browser surface takes those
// keys before the page and the window's keybinds, see gui/host.js STUDIO_KEYS), and the zoom
// persists per site. The core's page zoom shell (`startPageZoomShell` of @canvas4agents/studio)
// undoes it: the Studio loads in a frame that stays at 100%, and each page zoom step zooms the
// canvas instead. The plugin adds the window's side: the panel's width calibrates the shell, the
// window's other messages go on to the Studio's frame, and each step redraws the embed.
import { startPageZoomShell } from '@canvas4agents/studio';
import { activity, post } from './host.js';

/** Where the shell keeps the base it found (the key the plugin's own shell used). */
const BASE_KEY = 'c4aBaseDpr';

/** Makes this document the shell; `fallback` starts the Studio here when the frame cannot. */
export function startShell(fallback: () => void): void {
  const shell = startPageZoomShell({
    src: location.href,
    focus: true,
    storageKey: BASE_KEY,
    title: 'canvas4agents studio',
    // The window does not redraw the embed by itself (gui/host.js ACTIVE_SECONDS).
    onStep: () => activity(),
    onFail: fallback
  });
  window.addEventListener('opencode:message', (event) => {
    const message = (event as CustomEvent).detail as { type?: unknown; width?: unknown } | undefined;
    // The window's panel width (gui/host.js panelMessage): the page may have started zoomed.
    if (message?.type === 'panel' && typeof message.width === 'number') {
      shell.calibrate(message.width);
      return;
    }
    shell.frame.contentWindow?.dispatchEvent(new CustomEvent('opencode:message', { detail: message }));
  });
  window.addEventListener('focus', () => shell.frame.contentWindow?.focus());
  // Asks the window for its panel's size (gui/init.js answers with a `panel` message).
  void post({ type: 'hello' }).catch(() => {});
}
