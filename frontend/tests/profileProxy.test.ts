// @vitest-environment node
import http from 'node:http'
import { createHash } from 'node:crypto'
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
backend.on('upgrade', (request, socket) => {
  const accept = createHash('sha1')
    .update(
      `${request.headers['sec-websocket-key']}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`,
    )
    .digest('base64')
  socket.end(
    [
      'HTTP/1.1 101 Switching Protocols',
      'Upgrade: websocket',
      'Connection: Upgrade',
      `Sec-WebSocket-Accept: ${accept}`,
      `X-Forwarded-Test-Host: ${request.headers.host}`,
      `X-Forwarded-Test-Origin: ${request.headers.origin}`,
      `X-Forwarded-Test-Cookie: ${request.headers.cookie}`,
      '',
      '',
    ].join('\r\n'),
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

it.each(['public', 'foreign'])(
  'preserves %s WebSocket identity through the real upgrade proxy',
  async (kind) => {
    const suppliedOrigin =
      kind === 'public' ? origin : 'https://foreign.example'
    const headers = await new Promise<http.IncomingHttpHeaders>(
      (resolve, reject) => {
        const request = http.request(`${origin}/ws`, {
          headers: {
            Connection: 'Upgrade',
            Upgrade: 'websocket',
            'Sec-WebSocket-Version': '13',
            'Sec-WebSocket-Key': 'MDEyMzQ1Njc4OWFiY2RlZg==',
            Origin: suppliedOrigin,
            Cookie: 'session=socket-proxy-test',
          },
        })
        request.on('upgrade', (response, socket) => {
          socket.destroy()
          resolve(response.headers)
        })
        request.on('response', (response) => {
          response.resume()
          reject(new Error(`No upgrade: ${response.statusCode}`))
        })
        request.on('error', reject)
        request.end()
      },
    )
    expect(headers['x-forwarded-test-host']).toBe(new URL(origin).host)
    expect(headers['x-forwarded-test-origin']).toBe(suppliedOrigin)
    expect(headers['x-forwarded-test-cookie']).toBe('session=socket-proxy-test')
  },
)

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
