import { defineConfig } from 'vite';
export default defineConfig({
  base: './',
  build: { outDir: 'dist', target: 'es2019', sourcemap: false },
  server: { host: '127.0.0.1' },
});
