import react from '@vitejs/plugin-react'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import { mirrorFrame } from './mirror-frame.plugin.js'
import { FAKE_GONE } from './src/live/fakeGone.js'

export default defineConfig(({ mode }) => ({
  root: fileURLToPath(new URL('.', import.meta.url)),
  plugins: [
    react(),
    mirrorFrame(),
    // Vite answers an unknown path with the page itself; a gone file of the fake needs a real 404.
    mode === 'fake' && {
      name: 'fake-gone',
      configureServer: (server) => void server.middlewares.use(FAKE_GONE, (_request, response) => void response.writeHead(404).end()),
    },
  ],
  build: { outDir: '../dist/web', emptyOutDir: true },
  server: {
    port: 5173,
    strictPort: true,
    proxy: { '/api': process.env.EVEN_KEEL_URL ?? 'http://localhost:4747' },
  },
}))
