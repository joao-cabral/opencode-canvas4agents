// Serves the built studio outside OpenCode, on the canvas of a folder (sample artboards when it has
// none), to try the page in a browser: pnpm build && pnpm studio [folder] [other folders...]
// The first address shows every project the server knows, with the project switcher; each panel
// address shows one folder only, as the OpenCode panel does.
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DEFAULTS } from '../src/options.js';
import { configureReview } from '../src/review.js';
import { runtime, startStudio, studioUrl } from '../src/studio.js';

const folder = process.argv[2]
  ? path.resolve(process.argv[2])
  : await mkdtemp(path.join(tmpdir(), 'canvas4agents studio-'));
const state = runtime(DEFAULTS.designs);
configureReview(state, process.env, (message) => console.log(message));
await startStudio(state, (message) => console.log(message), { unscoped: true });
const canvas = state.workspace.open(folder);

if (!(await canvas.exists())) {
  const file = await canvas.recent();
  const card = (title: string, color: string) =>
    `<!doctype html><html><head><style>body{margin:0;font:16px system-ui;padding:48px;background:${color}}h1{margin:0 0 8px}button{padding:10px 16px;border:0;border-radius:8px;background:#18181b;color:#fff}</style></head><body><h1>${title}</h1><p>A sample artboard.</p><button>Get started</button></body></html>`;
  await file.create([{ name: 'Home', html: card('Home', '#f4f4f5') }]);
  await file.create(
    [
      { name: 'Calm', html: card('Calm', '#ecfeff'), width: 480 },
      { name: 'Bold', html: card('Bold', '#fef3c7'), width: 480 }
    ],
    'Hero'
  );
}

console.log(`every project: ${state.url}?canvas=${canvas.key}`);
console.log(`panel of ${folder}: ${studioUrl(state, canvas.key)}`);
for (const other of process.argv.slice(3)) {
  const known = state.workspace.open(path.resolve(other));
  await known.sync(0);
  console.log(`panel of ${known.directory}: ${studioUrl(state, known.key)}`);
}
