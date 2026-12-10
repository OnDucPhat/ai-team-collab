import { waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ReactionsStore } from './reactionsStore'

const fetchMock = vi.fn()
let store: ReactionsStore
beforeEach(() => {
  store = new ReactionsStore('w1', 'c1')
  store.start(vi.fn())
  vi.stubGlobal('fetch', fetchMock)
  fetchMock.mockImplementation(async (url: string) =>
    Response.json({
      items: new URL(url, 'http://localhost').searchParams
        .getAll('message_ids')
        .map((message_id) => ({ message_id, reactions: [] })),
    }),
  )
})
afterEach(() => {
  store.dispose()
  vi.unstubAllGlobals()
  fetchMock.mockReset()
})

it('explains a cap without treating a rejected write as uncertain', async () => {
  store.watch('m1')
  await waitFor(() => expect(store.get('m1').loading).toBe(false))
  fetchMock.mockResolvedValueOnce(
    Response.json(
      { detail: { code: 'reaction_limit_reached', limit: 20 } },
      { status: 409 },
    ),
  )
  await store.set('m1', '👍', true)
  expect(store.get('m1').error).toContain('20')
  expect(store.get('m1').error).toContain('Remove')
  expect(store.get('m1').retry).toBeUndefined()
  expect(store.get('m1').reactions).toEqual([])
})

it('blocks additions during Retry-After but permits removals and later recovery', async () => {
  store.watch('m1')
  await waitFor(() => expect(store.get('m1').loading).toBe(false))
  fetchMock.mockResolvedValueOnce(
    Response.json(
      { detail: { code: 'reaction_rate_limited' } },
      { status: 429, headers: { 'Retry-After': '10' } },
    ),
  )
  await store.set('m1', '👍', true)
  expect(store.get('m1').error).toContain('10 seconds')
  const until = store.get('m1').addBlockedUntil
  expect(until).toBeGreaterThan(Date.now())
  fetchMock.mockClear()
  await store.set('m1', '🎉', true)
  expect(
    fetchMock.mock.calls.filter(([, init]) => init.method === 'PUT'),
  ).toHaveLength(0)
  fetchMock.mockImplementation(async (_url, init) =>
    init.method === 'PUT'
      ? Response.json({ message_id: 'm1', reactions: [] })
      : Response.json({ items: [{ message_id: 'm1', reactions: [] }] }),
  )
  await store.set('m1', '👍', false)
  expect(
    fetchMock.mock.calls.filter(([, init]) => init.method === 'PUT'),
  ).toHaveLength(1)
  const now = vi.spyOn(Date, 'now').mockReturnValue(until + 1)
  await store.set('m1', '🎉', true)
  expect(
    fetchMock.mock.calls.filter(([, init]) => init.method === 'PUT'),
  ).toHaveLength(2)
  now.mockRestore()
})

it('batches mounted messages into requests of at most 100 IDs', async () => {
  const remove = Array.from({ length: 205 }, (_, i) => store.watch(`m${i}`))
  await waitFor(() => expect(store.get('m204').loading).toBe(false))
  expect(fetchMock).toHaveBeenCalledTimes(3)
  expect(
    fetchMock.mock.calls.map(
      ([url]) =>
        new URL(url, 'http://localhost').searchParams.getAll('message_ids')
          .length,
    ),
  ).toEqual([100, 100, 5])
  remove.forEach((stop) => stop())
})

it('does not start another batch or accept data after disposal', async () => {
  let resolveFirst: (value: Response) => void = () => {}
  fetchMock.mockImplementationOnce(
    () =>
      new Promise<Response>((resolve) => {
        resolveFirst = resolve
      }),
  )
  Array.from({ length: 101 }, (_, i) => store.watch(`m${i}`))
  await waitFor(() => expect(fetchMock).toHaveBeenCalledOnce())
  const signal = fetchMock.mock.calls[0][1].signal as AbortSignal
  store.dispose()
  expect(signal.aborted).toBe(true)
  resolveFirst(
    Response.json({
      items: Array.from({ length: 100 }, (_, i) => ({
        message_id: `m${i}`,
        reactions: [],
      })),
    }),
  )
  await new Promise((resolve) => setTimeout(resolve, 10))
  expect(fetchMock).toHaveBeenCalledOnce()
  expect(store.get('m0').loading).toBe(true)
})

it('refreshes a message when it is mounted again after missing events', async () => {
  const stop = store.watch('m1')
  await waitFor(() => expect(store.get('m1').loading).toBe(false))
  stop()
  store.invalidate('m1')
  fetchMock.mockResolvedValueOnce(
    Response.json({
      items: [
        {
          message_id: 'm1',
          reactions: [{ emoji: '👍', count: 3, reacted_by_me: false }],
        },
      ],
    }),
  )
  store.watch('m1')
  await waitFor(() => expect(store.get('m1').reactions[0]?.count).toBe(3))
})

it('serializes writes on one message while showing an optimistic count', async () => {
  store.watch('m1')
  await waitFor(() => expect(store.get('m1').loading).toBe(false))
  let complete: (value: Response) => void = () => {}
  fetchMock.mockImplementationOnce(
    () =>
      new Promise<Response>((resolve) => {
        complete = resolve
      }),
  )
  const pending = store.set('m1', '👍', true)
  expect(store.get('m1').reactions).toEqual([
    { emoji: '👍', count: 1, reacted_by_me: true },
  ])
  await store.set('m1', '🎉', true)
  expect(
    fetchMock.mock.calls.filter(([, init]) => init.method === 'PUT'),
  ).toHaveLength(1)
  complete(
    Response.json({
      message_id: 'm1',
      reactions: [{ emoji: '👍', count: 1, reacted_by_me: true }],
    }),
  )
  await pending
  expect(store.get('m1').pending).toBe(false)
})
