import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const page = (path: string): string => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  plugins: [react()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // The app, plus the dev harness the layout-primitive proofs drive (served at /__dev/primitives/).
    rollupOptions: { input: { main: page('index.html'), primitives: page('__dev/primitives/index.html') } },
  },
});
