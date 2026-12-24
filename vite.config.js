import { defineConfig } from 'vite';

// The game is previewed through a proxied sandbox host, so the dev server must accept it.
export default defineConfig({
  server: {
    host: '0.0.0.0',
    port: 5173,
    strictPort: true,
    allowedHosts: true,
  },
  preview: { host: '0.0.0.0', port: 4173, allowedHosts: true },
  build: { chunkSizeWarningLimit: 1500 },
});
