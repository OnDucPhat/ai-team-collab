import { execSync } from 'node:child_process'
import type { Connect, Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'
import { version } from './package.json'

const healthFile = '/health.json'

// Docker builds usually run without .git, so the build can pass the commit in.
function readCommit() {
  if (process.env.GIT_COMMIT) return process.env.GIT_COMMIT
  try {
    return execSync('git rev-parse --short HEAD', {
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .toString()
      .trim()
  } catch {
    return 'unknown'
  }
}

export function healthPayload(builtAt = new Date()) {
  return {
    service: 'frontend',
    status: 'ok',
    version,
    commit: readCommit(),
    builtAt: builtAt.toISOString(),
  }
}

// Production hosts map /health with their own rewrite rule; this one only covers dev and preview.
export const rewriteHealth: Connect.NextHandleFunction = (req, _res, next) => {
  if (req.url?.split('?')[0].replace(/\/+$/, '') === '/health') {
    req.url = healthFile
  }
  next()
}

const healthPlugin: Plugin = {
  name: 'frontend-health',
  configureServer(server) {
    server.middlewares.use(rewriteHealth)
    server.middlewares.use(healthFile, (_req, res) => {
      res.setHeader('Content-Type', 'application/json')
      res.setHeader('Cache-Control', 'no-store')
      res.end(JSON.stringify(healthPayload()))
    })
  },
  configurePreviewServer(server) {
    server.middlewares.use(rewriteHealth)
  },
  generateBundle() {
    this.emitFile({
      type: 'asset',
      fileName: healthFile.slice(1),
      source: JSON.stringify(healthPayload()),
    })
  },
}

export default defineConfig({
  plugins: [react(), healthPlugin],
  test: {
    include: ['src/**/*.test.{ts,tsx}', 'tests/**/*.test.{ts,tsx}'],
  },
})
