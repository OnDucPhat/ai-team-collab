import { render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ChannelConversation } from './ChannelConversation'

vi.mock('@/lib/realtime', () => ({
  RealtimeClient: class {
    start() {}
    stop() {}
    setChannel() {}
    setTyping() {}
  },
}))

const message = {
  id: 'm1',
  channel_id: 'c1',
  author_id: 'u1',
  author_name: 'Ada',
  content: 'Hello team',
  created_at: '2026-10-19T01:00:00Z',
}

function api(sessionUser: object | null) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string) => {
      if (path === '/auth/session')
        return sessionUser
          ? Response.json(sessionUser)
          : Response.json({}, { status: 401 })
      if (path.includes('/reactions'))
        return Response.json({
          items: [{ message_id: 'm1', reactions: [] }],
        })
      return Response.json({ items: [message], next_before: null })
    }),
  )
}

afterEach(() => vi.unstubAllGlobals())

function show() {
  render(
    <ChannelConversation
      workspaceId="w1"
      channelId="c1"
      canPost
      checkingPermissions={false}
      announcement={false}
      permissionRevision={0}
      onPostingDenied={() => {}}
    />,
  )
}

it('lets the signed-in author change their own messages', async () => {
  api({
    id: 'u1',
    email: 'ada@example.com',
    display_name: 'Ada',
    created_at: '2026-10-01T00:00:00Z',
  })
  show()
  expect(
    await screen.findByRole('button', { name: 'Edit message' }),
  ).toBeVisible()
  expect(screen.getByRole('button', { name: 'Delete message' })).toBeVisible()
})

it('hides message changes when the session cannot be confirmed', async () => {
  api(null)
  show()
  await screen.findByText('Hello team')
  expect(
    screen.queryByRole('button', { name: 'Edit message' }),
  ).not.toBeInTheDocument()
})
