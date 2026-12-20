import './style.css';
import { isShell, startShell } from './page-zoom.js';

// The top document is a shell that keeps the Studio at 100% whatever the page zoom (page-zoom.ts);
// the Studio loads in its iframe.
if (isShell()) startShell();
else void import('./inner.js');
