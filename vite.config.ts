import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The app's HTML lives in app/ and is built into docs/. The repo root has a
// small index.html that forwards to docs/, so GitHub Pages works whether it
// serves the root folder or /docs.
export default defineConfig({
  root: 'app',
  plugins: [react()],
  base: './',
  build: { outDir: '../docs', emptyOutDir: true },
  test: { root: '.', include: ['tests/**/*.test.ts'] },
});
