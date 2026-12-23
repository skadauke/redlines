import { resolve } from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
  // Keep the Rust compiler's output visible during `tauri dev`.
  clearScreen: false,
  server: {
    // Tauri loads the frontend from this port (build.devUrl in src-tauri/tauri.conf.json).
    port: 1420,
    strictPort: true,
    watch: {
      // The second is this app's `redlines` crate only, as the repository may be in a folder of
      // that name.
      ignored: ['**/src-tauri/**', '**/apps/desktop/redlines/**'],
    },
  },
  // The spell checker's worker (@redlines/spelling) loads nspell, which the dev server would find
  // only once the worker asks, and reload the page for: it is ready from the start.
  optimizeDeps: { include: ['@redlines/spelling > nspell'] },
  build: {
    rollupOptions: {
      // The app's window, the window that asks to install the app from its disk image, Preferences
      // About Redlines and the OpenClaw setup.
      input: {
        'openclaw-setup': resolve(import.meta.dirname, 'openclaw-setup.html'),
        main: resolve(import.meta.dirname, 'index.html'),
        install: resolve(import.meta.dirname, 'install.html'),
        preferences: resolve(import.meta.dirname, 'preferences.html'),
        about: resolve(import.meta.dirname, 'about.html'),
        welcome: resolve(import.meta.dirname, 'welcome.html'),
      },
    },
  },
});
