import type { IncomingMessage, ServerResponse } from 'node:http'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { version } from '../package.json'
import { healthPayload, rewriteHealth } from '../vite.config'

function rewrite(url: string) {
  const req = { url } as IncomingMessage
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
})

describe('healthPayload', () => {
  afterEach(() => {
    vi.unstubAllEnvs()
  })

  it('reports the build identity', () => {
    const builtAt = new Date('2026-09-22T12:00:00Z')

    expect(healthPayload(builtAt)).toEqual({
      service: 'frontend',
      status: 'ok',
      version,
      commit: expect.any(String),
      builtAt: '2026-09-22T12:00:00.000Z',
    })
  })

  it('prefers the commit passed in by the build environment', () => {
    vi.stubEnv('GIT_COMMIT', 'abc1234')

    expect(healthPayload().commit).toBe('abc1234')
  })
})
