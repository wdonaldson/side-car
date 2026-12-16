import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const page = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

// `vite build` is the release build: the app only. `vite build --mode harness` (npm run build:harness, used by
// the e2e run and dev:mock) also builds the layout-primitive harness served at /__dev/primitives/.
export default defineConfig(({ mode }) => ({
  plugins: [react()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    rollupOptions: {
      input: { main: page('index.html'), ...(mode === 'harness' ? { primitives: page('__dev/primitives/index.html') } : {}) },
    },
  },
}));
