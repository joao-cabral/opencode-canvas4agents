// Loaded before every unit test (package.json): the core keeps canvases, locks and reviewers'
// comments in the person's folders, which tests must never touch.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const home = mkdtempSync(path.join(tmpdir(), 'c4a home-'));
process.env.CANVAS4AGENTS_HOME = path.join(home, 'canvases');
process.env.XDG_CONFIG_HOME = path.join(home, 'config');
process.on('exit', () => rmSync(home, { recursive: true, force: true, maxRetries: 3 }));
