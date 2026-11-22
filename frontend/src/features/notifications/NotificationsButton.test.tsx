import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter } from 'react-router'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { NotificationsButton } from './NotificationsButton'

const item = {
  id: 'n1',
  message_id: 'm1',
  channel_id: 'c1',
  channel_name: 'general',
  parent_message_id: 'root',
  author_name: 'Alice',
  content: 'Hello @Carol',
  created_at: '2026-11-05T00:00:00Z',
  read_at: null,
}
const fetchMock = vi.fn()
beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock)
  fetchMock.mockResolvedValue(
    Response.json({ items: [item], next_before: null, unread_count: 1 }),
  )
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.clearAllMocks()
})

it('shows unread mentions, links to the exact message, and marks them read explicitly', async () => {
  const user = userEvent.setup()
  render(
    <MemoryRouter>
      <NotificationsButton workspaceId="w1" onUnauthorized={vi.fn()} />
    </MemoryRouter>,
  )
  await user.click(
    await screen.findByRole('button', { name: 'Notifications (1 unread)' }),
  )
  expect(screen.getByText('Alice mentioned you in #general')).toBeVisible()
  expect(screen.getByRole('link', { name: 'Open message' })).toHaveAttribute(
    'href',
    '/app/workspaces/w1/channels/c1?message=m1&thread=root',
  )
  fetchMock.mockResolvedValueOnce(
    Response.json({ ...item, read_at: '2026-11-05T01:00:00Z' }),
  )
  fetchMock.mockResolvedValueOnce(
    Response.json({
      items: [{ ...item, read_at: '2026-11-05T01:00:00Z' }],
      next_before: null,
      unread_count: 0,
    }),
  )
  await user.click(screen.getByRole('button', { name: 'Mark as read' }))
  expect(
    await screen.findByRole('button', { name: 'Notifications (0 unread)' }),
  ).toBeVisible()
  expect(
    fetchMock.mock.calls.some(
      ([url, init]) =>
        String(url).endsWith('/n1/read') && init.method === 'PUT',
    ),
  ).toBe(true)
})

it('opens a direct-message mention on the conversations route', async () => {
  const user = userEvent.setup()
  fetchMock.mockResolvedValue(
    Response.json({
      items: [
        { ...item, conversation_type: 'direct', parent_message_id: null },
      ],
      next_before: null,
      unread_count: 1,
    }),
  )
  render(
    <MemoryRouter>
      <NotificationsButton workspaceId="w1" onUnauthorized={vi.fn()} />
    </MemoryRouter>,
  )
  await user.click(
    await screen.findByRole('button', { name: 'Notifications (1 unread)' }),
  )
  expect(
    screen.getByText('Alice mentioned you in a direct message'),
  ).toBeVisible()
  expect(screen.getByRole('link', { name: 'Open message' })).toHaveAttribute(
    'href',
    '/app/workspaces/w1/messages/c1?message=m1',
  )
})

it('refreshes on reconnect and live invalidation and clears private content on access loss', async () => {
  const unauthorized = vi.fn()
  const user = userEvent.setup()
  const view = render(
    <MemoryRouter>
      <NotificationsButton workspaceId="w1" onUnauthorized={unauthorized} />
    </MemoryRouter>,
  )
  await user.click(
    await screen.findByRole('button', { name: 'Notifications (1 unread)' }),
  )
  const calls = fetchMock.mock.calls.length
  act(() =>
    view.rerender(
      <MemoryRouter>
        <NotificationsButton
          workspaceId="w1"
          onUnauthorized={unauthorized}
          revision={1}
        />
      </MemoryRouter>,
    ),
  )
  await waitFor(() =>
    expect(fetchMock.mock.calls.length).toBeGreaterThan(calls),
  )
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 401 }))
  act(() =>
    view.rerender(
      <MemoryRouter>
        <NotificationsButton
          workspaceId="w1"
          onUnauthorized={unauthorized}
          revision={2}
        />
      </MemoryRouter>,
    ),
  )
  await waitFor(() => expect(unauthorized).toHaveBeenCalled())
  expect(screen.queryByText('Hello @Carol')).not.toBeInTheDocument()
  view.unmount()
})

it('offers retry after load failure and preserves unread feedback after a failed read', async () => {
  const user = userEvent.setup()
  fetchMock.mockRejectedValueOnce(new Error('offline'))
  render(
    <MemoryRouter>
      <NotificationsButton workspaceId="w1" onUnauthorized={vi.fn()} />
    </MemoryRouter>,
  )
  await user.click(screen.getByRole('button', { name: /Notifications/ }))
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Could not load notifications',
  )
  await user.click(
    screen.getByRole('button', { name: 'Refresh notifications' }),
  )
  expect(await screen.findByText('Hello @Carol')).toBeVisible()
  fetchMock.mockRejectedValueOnce(new Error('offline'))
  await user.click(screen.getByRole('button', { name: 'Mark as read' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Could not mark this notification as read',
  )
  expect(
    screen.getByRole('button', { name: 'Notifications (1 unread)' }),
  ).toBeVisible()
})
