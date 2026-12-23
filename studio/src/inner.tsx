// The Studio itself (@canvas4agents/studio), in the frame of the page zoom shell (shell.ts), with
// the OpenCode host adapter (host.ts). In a panel (`/p/<token>/`, panel.ts) it stays on the
// panel's project; the server limits the routes to it too (src/studio.ts).
import 'canvas4agents/react/styles.css';
import '@canvas4agents/studio/styles.css';
import { httpStudioApi, mountStudio, startPageZoomInput } from '@canvas4agents/studio';
import { activity, claimZoom, followView, openCodeHost, patchClipboard, watchActivity } from './host.js';
import { panelBase, panelLiveUrl } from './panel.js';

// The Studio is always dark; popovers render in <body>, so the theme class goes on <html>.
document.documentElement.classList.add('c4a-dark');
startPageZoomInput();
watchActivity();
patchClipboard();

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root');
const base = panelBase(location.pathname);
const project = new URLSearchParams(location.search).get('canvas');
const liveUrl = panelLiveUrl(location.pathname);
mountStudio(root, {
  api: httpStudioApi({ base }),
  host: openCodeHost(),
  ...(base ? { lockProject: true, ...(project ? { project } : {}) } : {}),
  // The live hub binds this connection to the panel's project (its token).
  ...(liveUrl ? { liveUrl } : {}),
  // A tooltip that shows or hides changes the frame: the window must draw it.
  canvasHost: { onTooltipChange: () => activity(true) },
  onViewChange: followView,
  // A zoom key the window's command already turned into a canvas zoom is not applied twice.
  onPageZoomStep: () => claimZoom('page')
});
