import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import type { Connect, Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'
import { version } from './package.json'

export const healthPayload = (builtAt = new Date()) =>
  JSON.stringify({ service: 'frontend', status: 'ok', version, builtAt })

// Production hosts map /health with their own rewrite rule; this one only covers dev and preview.
export const rewriteHealth: Connect.NextHandleFunction = (req, res, next) => {
  const path = req.url?.split('?')[0].replace(/\/+$/, '')
  if (path === '/health' || path === '/health.json') {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.statusCode = 405
      res.setHeader('Allow', 'GET, HEAD')
      res.end()
      return
    }

    if (path === '/health') req.url = '/health.json'
  }
  next()
}

export const devServer = () => {
  const proxyTarget = process.env.VITE_DEV_API_PROXY ?? 'http://127.0.0.1:8000'
  const pollForChanges = process.env.CHOKIDAR_USEPOLLING === 'true'

  return {
    proxy: {
      // The API compares Origin with the public Host to reject foreign writes.
      '/auth': { target: proxyTarget, changeOrigin: false },
      '/workspaces': { target: proxyTarget, changeOrigin: false },
      '/notifications': { target: proxyTarget, changeOrigin: false },
      '/users': { target: proxyTarget, changeOrigin: false },
      '/ws': { target: proxyTarget, changeOrigin: false, ws: true },
    },
    ...(pollForChanges
      ? {
          watch: { usePolling: true, interval: 300 },
          hmr: { clientPort: 5173 },
        }
      : {}),
  }
}

const healthPlugin: Plugin = {
  name: 'frontend-health',
  configureServer(server) {
    server.middlewares.use(rewriteHealth)
    server.middlewares.use('/health.json', (_req, res) => {
      res.setHeader('Content-Type', 'application/json')
      res.end(healthPayload())
    })
  },
  configurePreviewServer(server) {
    server.middlewares.use(rewriteHealth)
  },
  generateBundle() {
    this.emitFile({
      type: 'asset',
      fileName: 'health.json',
      source: healthPayload(),
    })
  },
}

export default defineConfig({
  plugins: [react(), tailwindcss(), healthPlugin],
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  server: devServer(),
  test: {
    include: ['src/**/*.test.{ts,tsx}', 'tests/**/*.test.{ts,tsx}'],
    environment: 'jsdom',
    setupFiles: ['./src/testing/setup.ts'],
  },
})
