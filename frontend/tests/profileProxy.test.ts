// @vitest-environment node
import http from 'node:http'
import { fileURLToPath } from 'node:url'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import { createServer, type ViteDevServer } from 'vite'

const frontend = fileURLToPath(new URL('../', import.meta.url))
let vite: ViteDevServer | undefined
let origin: string
const backend = http.createServer((request, response) => {
  response.statusCode =
    request.headers.origin === `http://${request.headers.host}` ? 200 : 403
  response.setHeader('Content-Type', 'application/json')
  response.end(
    JSON.stringify({
      host: request.headers.host,
      origin: request.headers.origin,
      cookie: request.headers.cookie,
      method: request.method,
      path: request.url,
    }),
  )
})

beforeAll(async () => {
  await new Promise<void>((resolve) => backend.listen(0, '127.0.0.1', resolve))
  const port = (backend.address() as AddressInfo).port
  vi.stubEnv('VITE_DEV_API_PROXY', `http://127.0.0.1:${port}`)
  vite = await createServer({
    root: frontend,
    configFile: `${frontend}/vite.config.ts`,
    optimizeDeps: { entries: [], noDiscovery: true },
    server: { port: 0, host: '127.0.0.1' },
  })
  await vite.listen()
  origin = `http://127.0.0.1:${(vite.httpServer!.address() as AddressInfo).port}`
})

afterAll(async () => {
  if (vite) await vite.close()
  if (backend.listening)
    await new Promise<void>((resolve, reject) =>
      backend.close((error) => (error ? reject(error) : resolve())),
    )
  vi.unstubAllEnvs()
})

it.each([
  ['/auth/login', 'POST', '{}'],
  ['/auth/forgot-password', 'POST', '{}'],
  ['/auth/reset-password', 'POST', '{}'],
  ['/workspaces/team-id', 'PATCH', '{"name":"New name"}'],
  ['/workspaces/team-id', 'DELETE', undefined],
  ['/users/me', 'PATCH', '{}'],
  ['/users/me/avatar', 'POST', 'multipart-placeholder'],
  ['/users/me/avatar', 'DELETE', undefined],
  ['/workspaces/team/members/user', 'PATCH', '{"role":"admin"}'],
  ['/workspaces/team/members/user', 'DELETE', undefined],
  ['/workspaces/team/members/me', 'DELETE', undefined],
])(
  'preserves public identity headers through the real proxy for %s %s',
  async (path, method, body) => {
    const response = await fetch(`${origin}${path}`, {
      method,
      headers: { Origin: origin, Cookie: 'session=proxy-test-only' },
      body,
    })
    expect(response.status).toBe(200)
    expect(await response.json()).toEqual({
      host: new URL(origin).host,
      origin,
      cookie: 'session=proxy-test-only',
      method,
      path,
    })
  },
)

it.each(['/auth/login', '/workspaces/team-id', '/users/me'])(
  'forwards a foreign Origin unchanged for %s so the API can reject the write',
  async (path) => {
    const response = await fetch(`${origin}${path}`, {
      method: 'PATCH',
      headers: {
        Origin: 'https://attacker.invalid',
        Cookie: 'session=proxy-test-only',
      },
      body: '{}',
    })
    expect(response.status).toBe(403)
    expect(await response.json()).toMatchObject({
      host: new URL(origin).host,
      origin: 'https://attacker.invalid',
    })
  },
)
