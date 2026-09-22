import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Connect, Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export const healthResponse = {
  service: 'frontend',
  status: 'ok',
} as const

const healthBody = JSON.stringify(healthResponse)
const healthPaths = new Set(['/health', '/health.json'])

export function healthCheck(
  req: IncomingMessage,
  res: ServerResponse,
  next: Connect.NextFunction,
) {
  const pathname = new URL(req.url ?? '/', 'http://localhost').pathname
  const normalizedPath = pathname.replace(/\/+$/, '') || '/'

  if (!healthPaths.has(normalizedPath)) {
    next()
    return
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.statusCode = 405
    res.setHeader('Allow', 'GET, HEAD')
    res.end()
    return
  }

  res.statusCode = 200
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Content-Length', Buffer.byteLength(healthBody))
  res.end(req.method === 'HEAD' ? undefined : healthBody)
}

const healthCheckPlugin: Plugin = {
  name: 'frontend-health-check',
  configureServer(server) {
    server.middlewares.use(healthCheck)
  },
  configurePreviewServer(server) {
    server.middlewares.use(healthCheck)
  },
  generateBundle() {
    this.emitFile({
      type: 'asset',
      fileName: 'health.json',
      source: healthBody,
    })
  },
}

export default defineConfig({
  plugins: [react(), healthCheckPlugin],
  test: {
    include: ['src/**/*.test.{ts,tsx}', 'tests/**/*.test.{ts,tsx}'],
  },
})
