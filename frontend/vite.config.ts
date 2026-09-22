import type { Connect, Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'
import { version } from './package.json'

export const healthPayload = (builtAt = new Date()) =>
  JSON.stringify({ service: 'frontend', status: 'ok', version, builtAt })

// Production hosts map /health with their own rewrite rule; this one only covers dev and preview.
export const rewriteHealth: Connect.NextHandleFunction = (req, _res, next) => {
  if (req.url?.split('?')[0].replace(/\/+$/, '') === '/health') req.url = '/health.json'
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
    this.emitFile({ type: 'asset', fileName: 'health.json', source: healthPayload() })
  },
}

export default defineConfig({
  plugins: [react(), healthPlugin],
  test: {
    include: ['src/**/*.test.{ts,tsx}', 'tests/**/*.test.{ts,tsx}'],
  },
})
