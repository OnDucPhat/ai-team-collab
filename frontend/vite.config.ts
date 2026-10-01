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
  build: {
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        profilePreview: fileURLToPath(
          new URL('./profile-preview.html', import.meta.url),
        ),
      },
    },
  },
  resolve: {
    alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) },
  },
  test: {
    include: ['src/**/*.test.{ts,tsx}', 'tests/**/*.test.{ts,tsx}'],
    environment: 'jsdom',
    setupFiles: ['./src/testing/setup.ts'],
  },
})
