import type { IncomingMessage, ServerResponse } from 'node:http'
import { describe, expect, it, vi } from 'vitest'
import { healthCheck, healthResponse } from '../vite.config'

function createResponse() {
  return {
    setHeader: vi.fn(),
    end: vi.fn(),
  } as unknown as ServerResponse
}

function createRequest(url: string, method = 'GET') {
  return { method, url } as IncomingMessage
}

describe('health check', () => {
  it.each(['/health', '/health?probe=1', '/health/', '/health.json'])(
    'returns JSON for GET %s',
    (url) => {
      const res = createResponse()
      const next = vi.fn()

      healthCheck(createRequest(url), res, next)

      expect(res.statusCode).toBe(200)
      expect(res.setHeader).toHaveBeenCalledWith(
        'Content-Type',
        'application/json; charset=utf-8',
      )
      expect(res.end).toHaveBeenCalledWith(JSON.stringify(healthResponse))
      expect(next).not.toHaveBeenCalled()
    },
  )

  it('supports HEAD without returning a body', () => {
    const res = createResponse()

    healthCheck(createRequest('/health', 'HEAD'), res, vi.fn())

    expect(res.statusCode).toBe(200)
    expect(res.end).toHaveBeenCalledWith(undefined)
  })

  it('rejects unsupported methods', () => {
    const res = createResponse()

    healthCheck(createRequest('/health', 'POST'), res, vi.fn())

    expect(res.statusCode).toBe(405)
    expect(res.setHeader).toHaveBeenCalledWith('Allow', 'GET, HEAD')
    expect(res.end).toHaveBeenCalledOnce()
  })

  it('passes non-health requests to Vite', () => {
    const next = vi.fn()

    healthCheck(createRequest('/'), createResponse(), next)

    expect(next).toHaveBeenCalledOnce()
  })
})
