// The Studio itself, inside the shell's iframe (page-zoom.ts) or on its own.
import 'canvas4agents/react/styles.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app.js';
import { watchInput } from './debug.js';
import { installTooltips } from './tooltip.js';
import { startZoomInput } from './zoom-input.js';

// The Studio is always dark; popovers render in <body>, so the theme class goes on <html>.
document.documentElement.classList.add('c4a-dark');
watchInput('studio');
startZoomInput();
installTooltips();

const root = document.getElementById('root');
if (!root) throw new Error('Missing #root');
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>
);
