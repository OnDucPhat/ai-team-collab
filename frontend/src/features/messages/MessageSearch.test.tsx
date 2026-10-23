import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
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
