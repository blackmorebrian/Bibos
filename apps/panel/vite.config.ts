import { defineConfig } from 'vite';
import { resolve } from 'node:path';

// Built into the scene's output so Vercel serves it at /panel/ (and the 3D Bibo test at /panel/bibo3d.html).
export default defineConfig({
  base: './',
  build: {
    target: 'es2022', outDir: '../scene/dist/panel', emptyOutDir: true,
    rollupOptions: { input: { main: resolve(__dirname, 'index.html'), bibo3d: resolve(__dirname, 'bibo3d.html') } },
  },
  server: { host: true, port: 5175 },
});
