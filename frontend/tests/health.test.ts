// @vitest-environment node
import type { IncomingMessage, ServerResponse } from 'node:http'
import { describe, expect, it, vi } from 'vitest'
import { version } from '../package.json'
import { healthPayload, rewriteHealth } from '../vite.config'

function rewrite(url: string, method = 'GET') {
  const req = { url, method } as IncomingMessage
  const next = vi.fn()

  rewriteHealth(req, {} as ServerResponse, next)

  expect(next).toHaveBeenCalledOnce()
  return req.url
}

describe('rewriteHealth', () => {
  it.each(['/health', '/health?probe=1', '/health/'])(
    'maps %s to the health file',
    (url) => {
      expect(rewrite(url)).toBe('/health.json')
    },
  )

  it.each(['/', '/healthz', '/health.json', '/api/health'])(
    'leaves %s unchanged',
    (url) => {
      expect(rewrite(url)).toBe(url)
    },
  )

  it.each(['POST', 'PUT', 'DELETE'])(
    'rejects %s /health with 405',
    (method) => {
      const req = { url: '/health?probe=1', method } as IncomingMessage
      const res = {
        setHeader: vi.fn(),
        end: vi.fn(),
      } as unknown as ServerResponse
      const next = vi.fn()

      rewriteHealth(req, res, next)

      expect(res.statusCode).toBe(405)
      expect(res.setHeader).toHaveBeenCalledWith('Allow', 'GET, HEAD')
      expect(res.end).toHaveBeenCalledOnce()
      expect(next).not.toHaveBeenCalled()
    },
  )

  it('allows HEAD /health', () => {
    expect(rewrite('/health', 'HEAD')).toBe('/health.json')
  })
})

describe('healthPayload', () => {
  it('reports the service status and build identity', () => {
    const builtAt = new Date('2026-09-22T12:00:00Z')

    expect(JSON.parse(healthPayload(builtAt))).toEqual({
      service: 'frontend',
      status: 'ok',
      version,
      builtAt: '2026-09-22T12:00:00.000Z',
    })
  })
})
