import { afterEach, expect, test, vi } from 'vitest'
import { deleteTask, updateTask } from './tasksApi'

afterEach(() => vi.unstubAllGlobals())

test.each([
  [401, 'Your session ended. Sign in again.'],
  [404, 'This task or channel is no longer available.'],
  [422, 'Check the task details and try again.'],
  [500, 'Task request failed. Please try again.'],
])('explains a %s response', async (status, message) => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('{}', { status })),
  )
  await expect(
    updateTask('workspace-1', 'channel-1', 'task-1', { status: 'done' }),
  ).rejects.toThrow(message)
})

test('sends only the changed fields and same-origin credentials', async () => {
  const fetch = vi.fn(async () => new Response('{}', { status: 200 }))
  vi.stubGlobal('fetch', fetch)
  await updateTask('workspace 1', 'channel-1', 'task-1', { status: 'done' })
  expect(fetch).toHaveBeenCalledWith(
    '/workspaces/workspace%201/channels/channel-1/tasks/task-1',
    expect.objectContaining({
      method: 'PATCH',
      body: JSON.stringify({ status: 'done' }),
      credentials: 'same-origin',
    }),
  )
})

test('resolves a 204 delete without parsing a body', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(null, { status: 204 })),
  )
  await expect(
    deleteTask('workspace-1', 'channel-1', 'task-1'),
  ).resolves.toBeUndefined()
})
