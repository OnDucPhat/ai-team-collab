import type { IncomingMessage, ServerResponse } from 'node:http'
import type { Connect, Plugin } from 'vite'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export const healthResponse = {
  service: 'frontend',
  status: 'ok',
} as const

export function healthCheck(
  req: IncomingMessage,
  res: ServerResponse,
  next: Connect.NextFunction,
) {
  if (req.url !== '/health') {
    next()
    return
  }

  res.statusCode = 200
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.end(JSON.stringify(healthResponse))
}

const healthCheckPlugin: Plugin = {
  name: 'frontend-health-check',
  configureServer(server) {
    server.middlewares.use(healthCheck)
  },
  configurePreviewServer(server) {
    server.middlewares.use(healthCheck)
  },
}

export default defineConfig({
  plugins: [react(), healthCheckPlugin],
})
