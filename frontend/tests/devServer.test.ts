// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest'
import { devServer } from '../vite.config'

describe('devServer', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('proxies /auth, /workspaces and /users to the local API and leaves /health on the frontend', () => {
    expect(devServer().proxy).toEqual({
      '/auth': { target: 'http://127.0.0.1:8000', changeOrigin: false },
      '/workspaces': { target: 'http://127.0.0.1:8000', changeOrigin: false },
      '/users': { target: 'http://127.0.0.1:8000', changeOrigin: false },
    })
  })

  it('uses VITE_DEV_API_PROXY when it is set', () => {
    vi.stubEnv('VITE_DEV_API_PROXY', 'http://backend:8000')

    expect(devServer().proxy).toEqual({
      '/auth': { target: 'http://backend:8000', changeOrigin: false },
      '/workspaces': { target: 'http://backend:8000', changeOrigin: false },
      '/users': { target: 'http://backend:8000', changeOrigin: false },
    })
  })

  it('polls for file changes inside Docker', () => {
    vi.stubEnv('CHOKIDAR_USEPOLLING', 'true')

    expect(devServer().watch).toEqual({ usePolling: true, interval: 300 })
    expect(devServer().hmr).toEqual({ clientPort: 5173 })
  })
})
