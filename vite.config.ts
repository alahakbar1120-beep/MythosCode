import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig({
  plugins: [react()],
  base: './',
  server: {
    /* The Rust build folder is large and its files are locked while cargo
       runs. Watching it crashes the dev server, so it stays out of the watch. */
    watch: { ignored: ['**/src-tauri/**', '**/dist/**'] },
  },
});
