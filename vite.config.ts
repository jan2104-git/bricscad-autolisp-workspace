import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    plugins: [react(), tailwindcss()],
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {
        // Every generated/output artifact the app writes (LISP output, BricsCAD's own run
        // report, uploaded block images, notes library, crash dumps) — editing any web form
        // field triggers a save that touches one of these, and without this list Vite's watcher
        // sees the change and does a FULL PAGE RELOAD, dropping input focus on every keystroke.
        ignored: [
          '**/generate_sheets.lsp',
          '**/on_doc_load.lsp',
          '**/*.lsp',
          '**/verification_report.txt',
          '**/crash_report.txt',
          '**/*.dmp',
          '**/*.bak',
          '**/*.dwl',
          '**/*.dwl2',
          '**/images/**',
          '**/src/config/notes.json',
          '**/src/config/uatModules.json',
        ],
      },
    },
  };
});
