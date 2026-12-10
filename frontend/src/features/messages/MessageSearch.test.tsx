import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { MessageSearch } from './MessageSearch'

const message = {
  id: 'old',
  channel_id: 'c',
  author_id: 'a',
  author_name: 'Alice',
  author_role: 'owner',
  content: 'Launch plan',
  created_at: '2026-10-20T00:00:00Z',
  parent_message_id: null,
  reply_count: 0,
}
afterEach(() => vi.unstubAllGlobals())

it('searches only on submit and opens a result, with pagination and reset', async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(
      new Response(JSON.stringify({ items: [message], next_before: 'old' })),
    )
    .mockResolvedValueOnce(
      new Response(JSON.stringify({ items: [], next_before: null })),
    )
  vi.stubGlobal('fetch', fetcher)
  const open = vi.fn()
  render(
    <MessageSearch
      workspaceId="w"
      channelId="c"
      onOpen={open}
      onRevoke={vi.fn()}
    />,
  )
  fireEvent.change(screen.getByRole('searchbox'), {
    target: { value: ' Launch ' },
  })
  expect(fetcher).not.toHaveBeenCalled()
  fireEvent.click(screen.getByRole('button', { name: 'Search messages' }))
  expect(await screen.findByText('Launch plan')).toBeVisible()
  expect(fetcher.mock.calls[0][0]).toContain('/messages/search?q=Launch')
  fireEvent.click(screen.getByRole('button', { name: 'Open message' }))
  await waitFor(() =>
    expect(open).toHaveBeenCalledWith(expect.objectContaining({ id: 'old' })),
  )
  fireEvent.click(screen.getByRole('button', { name: 'More matches' }))
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2))
  expect(fetcher.mock.calls[1][0]).toContain('before=old')
  fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))
  expect(screen.queryByText('Launch plan')).not.toBeInTheDocument()
})

it('shows retry then empty results, and discards a stale response after clear', async () => {
  let resolve: (value: Response) => void = () => {}
  const fetcher = vi
    .fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(
      new Response(JSON.stringify({ items: [], next_before: null })),
    )
    .mockImplementationOnce(
      () =>
        new Promise<Response>((r) => {
          resolve = r
        }),
    )
  vi.stubGlobal('fetch', fetcher)
  render(
    <MessageSearch
      workspaceId="w"
      channelId="c"
      onOpen={vi.fn()}
      onRevoke={vi.fn()}
    />,
  )
  fireEvent.change(screen.getByRole('searchbox'), {
    target: { value: 'Launch' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Search messages' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('search')
  fireEvent.click(screen.getByRole('button', { name: 'Retry search' }))
  expect(await screen.findByText('No matching messages.')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'Search messages' }))
  fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))
  await act(async () => {
    resolve(
      new Response(JSON.stringify({ items: [message], next_before: null })),
    )
  })
  await waitFor(() =>
    expect(screen.queryByText('Launch plan')).not.toBeInTheDocument(),
  )
})

it('clears results and revokes the conversation after access loss', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(new Response('', { status: 404 })),
  )
  const revoke = vi.fn()
  render(
    <MessageSearch
      workspaceId="w"
      channelId="c"
      onOpen={vi.fn()}
      onRevoke={revoke}
    />,
  )
  fireEvent.change(screen.getByRole('searchbox'), {
    target: { value: 'Launch' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Search messages' }))
  await waitFor(() => expect(revoke).toHaveBeenCalledOnce())
})

it('searches again from the top when a deleted cursor is no longer found', async () => {
  const fetcher = vi
    .fn()
    .mockResolvedValueOnce(
      new Response(JSON.stringify({ items: [message], next_before: 'old' })),
    )
    .mockResolvedValueOnce(new Response('', { status: 404 }))
    .mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          items: [{ ...message, id: 'new', content: 'Launch again' }],
          next_before: null,
        }),
      ),
    )
  vi.stubGlobal('fetch', fetcher)
  const revoke = vi.fn()
  render(
    <MessageSearch
      workspaceId="w"
      channelId="c"
      onOpen={vi.fn()}
      onRevoke={revoke}
    />,
  )
  fireEvent.change(screen.getByRole('searchbox'), {
    target: { value: 'Launch' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Search messages' }))
  expect(await screen.findByText('Launch plan')).toBeVisible()
  fireEvent.click(screen.getByRole('button', { name: 'More matches' }))
  expect(await screen.findByText('Launch again')).toBeVisible()
  expect(fetcher.mock.calls[1][0]).toContain('before=old')
  expect(fetcher.mock.calls[2][0]).not.toContain('before=')
  expect(screen.queryByText('Launch plan')).not.toBeInTheDocument()
  expect(revoke).not.toHaveBeenCalled()
})

it('includes author and date filters and renders highlight marks', async () => {
  const match = { ...message, content: 'Launch plan', highlights: [[0, 6]] }
  const fetcher = vi
    .fn()
    .mockResolvedValue(
      new Response(JSON.stringify({ items: [match], next_before: null })),
    )
  vi.stubGlobal('fetch', fetcher)
  render(
    <MessageSearch
      workspaceId="w"
      channelId="c"
      onOpen={vi.fn()}
      onRevoke={vi.fn()}
      members={[{ user_id: 'a', display_name: 'Alice' }]}
    />,
  )
  fireEvent.change(screen.getByRole('searchbox'), {
    target: { value: 'Launch' },
  })
  const filters = within(screen.getByRole('group', { name: 'Search filters' }))
  fireEvent.change(filters.getByRole('combobox', { name: 'From' }), {
    target: { value: 'a' },
  })
  fireEvent.change(filters.getByLabelText('After'), {
    target: { value: '2026-10-01T00:00' },
  })
  fireEvent.change(filters.getByLabelText('Before'), {
    target: { value: '2026-10-31T00:00' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Search messages' }))
  const mark = await screen.findByText('Launch')
  expect(mark.tagName).toBe('MARK')
  const url = String(fetcher.mock.calls[0][0])
  expect(url).toContain('author_id=a')
  expect(url).toContain('since=')
  expect(url).toContain('until=')
})

it('rejects a start date after the end date before fetching', async () => {
  const fetcher = vi.fn()
  vi.stubGlobal('fetch', fetcher)
  render(
    <MessageSearch
      workspaceId="w"
      channelId="c"
      onOpen={vi.fn()}
      onRevoke={vi.fn()}
    />,
  )
  fireEvent.change(screen.getByRole('searchbox'), {
    target: { value: 'Launch' },
  })
  fireEvent.change(screen.getByLabelText('After'), {
    target: { value: '2026-10-10T00:00' },
  })
  fireEvent.change(screen.getByLabelText('Before'), {
    target: { value: '2026-10-01T00:00' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Search messages' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('start date')
  expect(fetcher).not.toHaveBeenCalled()
})
