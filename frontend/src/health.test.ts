import type { IncomingMessage, ServerResponse } from 'node:http'
import { describe, expect, it, vi } from 'vitest'
import { healthCheck, healthResponse } from '../vite.config'

describe('GET /health', () => {
  it('returns a successful JSON response', () => {
    const req = { url: '/health' } as IncomingMessage
    const res = {
      setHeader: vi.fn(),
      end: vi.fn(),
    } as unknown as ServerResponse
    const next = vi.fn()

    healthCheck(req, res, next)

    expect(res.statusCode).toBe(200)
    expect(res.setHeader).toHaveBeenCalledWith(
      'Content-Type',
      'application/json; charset=utf-8',
    )
    expect(res.end).toHaveBeenCalledWith(JSON.stringify(healthResponse))
    expect(next).not.toHaveBeenCalled()
  })

  it('passes non-health requests to Vite', () => {
    const req = { url: '/' } as IncomingMessage
    const next = vi.fn()

    healthCheck(req, {} as ServerResponse, next)

    expect(next).toHaveBeenCalledOnce()
  })
})
