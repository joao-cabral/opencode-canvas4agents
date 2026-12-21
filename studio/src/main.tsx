import './style.css';
import { isPageZoomFrame } from '@canvas4agents/studio';
import { startShell } from './shell.js';

// The top document is the core's page zoom shell, which keeps the Studio at 100% whatever the page
// zoom (shell.ts); the Studio loads in its frame.
if (isPageZoomFrame()) void import('./inner.js');
else startShell(() => void import('./inner.js'));
