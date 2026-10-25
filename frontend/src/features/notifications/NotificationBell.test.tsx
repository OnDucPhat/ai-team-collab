import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { NotificationBell } from './NotificationBell'

const notification = {
  id: 'n1',
  type: 'mention',
  workspace_id: 'w',
  channel_id: 'c',
  message_id: 'm',
  actor_id: 'a',
  actor_name: 'Alice',
  channel_name: 'general',
  preview: 'hey @you',
  created_at: '2026-10-25T00:00:00Z',
  read_at: null,
}

afterEach(() => vi.unstubAllGlobals())

function stubFetch(unreadCount: number) {
  const fetcher = vi.fn((url: string | URL, _init?: RequestInit) => {
    const target = String(url)
    if (target.endsWith('/unread_count'))
      return new Response(JSON.stringify({ unread_count: unreadCount }))
    if (target.endsWith('/notifications'))
      return new Response(
        JSON.stringify({
          items: [notification],
          next_before: null,
          unread_count: unreadCount,
        }),
      )
    return new Response(null, { status: 204 })
  })
  vi.stubGlobal('fetch', fetcher)
  return fetcher
}

it('shows the unread badge and lists notifications when opened', async () => {
  stubFetch(1)
  render(<NotificationBell pollMs={100000} />)
  const bell = await screen.findByRole('button', {
    name: 'Notifications, 1 unread',
  })
  fireEvent.click(bell)
  expect(await screen.findByText(/mentioned you in general/)).toBeVisible()
  expect(screen.getByText('hey @you')).toBeVisible()
})

it('marks a single notification read when a result is opened', async () => {
  const fetcher = stubFetch(1)
  render(<NotificationBell pollMs={100000} />)
  fireEvent.click(await screen.findByRole('button', { name: /Notifications/ }))
  const link = await screen.findByRole('link', { name: /mentioned you/ })
  fireEvent.click(link)
  await waitFor(() =>
    expect(
      fetcher.mock.calls.some(
        (call) =>
          String(call[0]).endsWith('/notifications/n1/read') &&
          call[1]?.method === 'POST',
      ),
    ).toBe(true),
  )
})

it('marks all read and clears the badge', async () => {
  stubFetch(2)
  render(<NotificationBell pollMs={100000} />)
  fireEvent.click(await screen.findByRole('button', { name: /Notifications/ }))
  await screen.findByText(/mentioned you/)
  fireEvent.click(screen.getByRole('button', { name: 'Mark all read' }))
  await waitFor(() =>
    expect(
      screen.getByRole('button', { name: 'Notifications' }),
    ).toBeInTheDocument(),
  )
})
