// The Studio itself (@canvas4agents/studio), inside the shell's iframe (page-zoom.ts) or on its own,
// with the OpenCode host adapter (host.ts) and the Design menu (design.tsx).
import 'canvas4agents/react/styles.css';
import '@canvas4agents/studio/styles.css';
import { httpStudioApi, mountStudio } from '@canvas4agents/studio';
import { watchInput } from './debug.js';
import { DesignActions } from './design.js';
import { activity, followView, openCodeHost, watchActivity } from './host.js';
import { startZoomInput } from './zoom-input.js';

// The Studio is always dark; popovers render in <body>, so the theme class goes on <html>.
document.documentElement.classList.add('c4a-dark');
watchInput('studio');
startZoomInput();
watchActivity();

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root');
mountStudio(root, {
  api: httpStudioApi(),
  host: openCodeHost(),
  renderArtboardActions: (file, artboard) => <DesignActions artboard={artboard} file={file} />,
  // A tooltip that shows or hides changes the frame: the window must draw it.
  canvasHost: { onTooltipChange: () => activity(true) },
  onViewChange: followView
});
