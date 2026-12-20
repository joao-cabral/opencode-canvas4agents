import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// The studio page the server part serves from studio/dist (src/studio.ts).
export default defineConfig({
  root: fileURLToPath(new URL('.', import.meta.url)),
  base: '/',
  plugins: [react()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // The page runs only in OpenCode Desktop's web view and recent browsers.
    target: 'es2022',
    chunkSizeWarningLimit: 2000,
    // The licenses of the dependencies bundled into the page (React and the canvas4agents Studio's).
    license: { fileName: 'licenses.md' }
  }
});
