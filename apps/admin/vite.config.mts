import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';

const here = (p: string) => fileURLToPath(new URL(p, import.meta.url));

/**
 * Strict CSP in the production build only (the dev server needs inline HMR scripts).
 * frame-src: the TV studio embeds the live kiosk page served by the local TV server (127.0.0.1:<port>);
 * without it default-src 'self' blocks the iframe (ERR_BLOCKED_BY_CSP) and the preview stays blank.
 */
const csp: Plugin = {
  name: 'vade-csp',
  apply: 'build',
  transformIndexHtml: (html) =>
    html.replace(
      '<head>',
      `<head>\n    <meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https: http://127.0.0.1:*; media-src 'self' https: http://127.0.0.1:*; font-src 'self' data:; connect-src 'self'; frame-src 'self' http://127.0.0.1:* http://localhost:*" />`,
    ),
};

export default defineConfig({
  root: here('./src/renderer'),
  base: './',
  plugins: [react(), csp],
  build: {
    outDir: here('./out/renderer'),
    emptyOutDir: true,
    target: 'chrome130',
    // Electron loads the renderer from local disk, so one ~1.2 MB chunk costs nothing over the
    // network; Vite's 500 kB default is meant for websites. Warn only if the bundle really bloats.
    chunkSizeWarningLimit: 2048,
  },
  server: { port: 5173 },
});
