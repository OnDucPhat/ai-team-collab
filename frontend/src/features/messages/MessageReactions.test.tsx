import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { RealtimeOptions } from '@/lib/realtime'
import { MessageThread } from './MessageThread'

let realtime: RealtimeOptions
vi.mock('./ReactionPicker', () => ({
  ReactionPicker: ({ onSelect }: { onSelect: (emoji: string) => void }) => (
    <button type="button" onClick={() => onSelect('👍')}>
      Choose thumbs up
    </button>
  ),
}))
vi.mock('@/lib/realtime', () => ({
  RealtimeClient: class {
    constructor(options: RealtimeOptions) {
      realtime = options
    }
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
  content: 'React here',
  created_at: '2026-10-19T01:00:00Z',
}
const snapshot = (count = 0, mine = false) => ({
  message_id: 'm1',
  reactions: count ? [{ emoji: '👍', count, reacted_by_me: mine }] : [],
})
const fetchMock = vi.fn()
let count: number
let mine: boolean
beforeEach(() => {
  count = 1
  mine = false
  vi.stubGlobal('fetch', fetchMock)
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (init?.method === 'PUT') {
      const body = JSON.parse(String(init.body))
      if (mine !== body.active) count += body.active ? 1 : -1
      mine = body.active
      return Response.json(snapshot(count, mine))
    }
    if (url.includes('/reactions/users'))
      return Response.json({
        items: [{ user_id: 'u1', display_name: 'Ada', reacted_at: null }],
        next_cursor: null,
      })
    if (url.includes('/reactions?'))
      return Response.json({
        items: new URL(url, 'http://localhost').searchParams
          .getAll('message_ids')
          .map((id) =>
            id === 'm1'
              ? snapshot(count, mine)
              : { message_id: id, reactions: [] },
          ),
      })
    if (url.endsWith('/replies'))
      return Response.json({
        items: [
          { ...message, id: 'm2', parent_message_id: 'm1', content: 'A reply' },
        ],
        parent: message,
        next_before: null,
      })
    return Response.json({ items: [message], next_before: null })
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
  fetchMock.mockReset()
})

it('announces the cap and keeps the canonical selection after rejection', async () => {
  const user = userEvent.setup()
  const standard = fetchMock.getMockImplementation()!
  fetchMock.mockImplementation((url: string, init?: RequestInit) =>
    init?.method === 'PUT'
      ? Response.json(
          { detail: { code: 'reaction_limit_reached', limit: 20 } },
          { status: 409 },
        )
      : standard(url, init),
  )
  render(<MessageThread workspaceId="w1" channelId="c1" canPost />)
  await user.click(
    await screen.findByRole('button', { name: '👍: 1 reaction' }),
  )
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'Remove a reaction before adding another.',
  )
  expect(
    screen.getByRole('button', { name: '👍: 1 reaction' }),
  ).toHaveAttribute('aria-pressed', 'false')
  expect(
    screen.queryByRole('button', { name: 'Retry reaction' }),
  ).not.toBeInTheDocument()
})

it('disables additions during cooldown while allowing an existing reaction to be removed', async () => {
  mine = true
  const user = userEvent.setup()
  const standard = fetchMock.getMockImplementation()!
  fetchMock.mockImplementation((url: string, init?: RequestInit) =>
    init?.method === 'PUT' && JSON.parse(String(init.body)).active
      ? Response.json(
          { detail: { code: 'reaction_rate_limited' } },
          { status: 429, headers: { 'Retry-After': '10' } },
        )
      : standard(url, init),
  )
  render(
    <MessageThread
      workspaceId="w1"
      channelId="c1"
      canPost={false}
      announcement
    />,
  )
  const own = await screen.findByRole('button', { name: '👍: 1 reaction' })
  await user.click(own)
  await user.click(await screen.findByRole('button', { name: 'Add reaction' }))
  await user.click(
    await screen.findByRole('button', { name: 'Choose thumbs up' }),
  )
  expect(await screen.findByRole('alert')).toHaveTextContent('10 seconds')
  expect(screen.getByRole('button', { name: 'Add reaction' })).toBeDisabled()
  expect(screen.getByRole('textbox', { name: 'Message' })).toBeDisabled()
})

it('uses time cursors and explains unknown historical reaction times', async () => {
  const user = userEvent.setup()
  const standard = fetchMock.getMockImplementation()!
  fetchMock.mockImplementation((url: string, init?: RequestInit) => {
    if (url.includes('/reactions/users')) {
      const params = new URL(url, 'http://localhost').searchParams
      expect(params.get('order')).toBe('time')
      expect(params.has('after')).toBe(false)
      return Response.json({
        items: params.has('cursor')
          ? [
              {
                user_id: 'u2',
                display_name: 'Grace',
                reacted_at: '2026-11-05T00:00:00Z',
              },
            ]
          : [{ user_id: 'u1', display_name: 'Ada', reacted_at: null }],
        next_cursor: params.has('cursor') ? null : 'opaque-time-cursor',
      })
    }
    return standard(url, init)
  })
  render(<MessageThread workspaceId="w1" channelId="c1" canPost />)
  await user.click(
    await screen.findByRole('button', { name: 'View reactions' }),
  )
  const dialog = screen.getByRole('dialog', { name: 'Message reactions' })
  expect(
    await within(dialog).findByText(
      'Reaction time unavailable for historical reactions.',
    ),
  ).toBeVisible()
  await user.click(
    within(dialog).getByRole('button', { name: 'Load more people' }),
  )
  expect(await within(dialog).findByText('Grace')).toBeVisible()
  expect(within(dialog).getByText('Ada')).toBeVisible()
})

it('allows an announcement reader to toggle and inspect reactions', async () => {
  const user = userEvent.setup()
  render(
    <MessageThread
      workspaceId="w1"
      channelId="c1"
      canPost={false}
      announcement
    />,
  )
  const pill = await screen.findByRole('button', { name: '👍: 1 reaction' })
  expect(screen.getByRole('textbox', { name: 'Message' })).toBeDisabled()
  expect(pill).toHaveAttribute('aria-pressed', 'false')
  await user.click(pill)
  expect(
    await screen.findByRole('button', { name: '👍: 2 reactions' }),
  ).toHaveAttribute('aria-pressed', 'true')
  await user.click(screen.getByRole('button', { name: 'View reactions' }))
  const dialog = await screen.findByRole('dialog', {
    name: 'Message reactions',
  })
  expect(await within(dialog).findByText('Ada')).toBeVisible()
  await user.keyboard('{Escape}')
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'View reactions' })).toHaveFocus()
})

it('refetches authoritative counts for duplicate and reversed realtime invalidations', async () => {
  render(<MessageThread workspaceId="w1" channelId="c1" canPost />)
  await screen.findByRole('button', { name: '👍: 1 reaction' })
  count = 3
  act(() => {
    for (let i = 0; i < 3; i++)
      realtime.onEvent?.({
        type: 'message.reactions_updated',
        payload: { channel_id: 'c1', message_id: 'm1' },
      })
  })
  expect(
    await screen.findByRole('button', { name: '👍: 3 reactions' }),
  ).toBeVisible()
  count = 0
  act(() =>
    realtime.onEvent?.({
      type: 'channel.joined',
      payload: { channel_id: 'c1' },
    }),
  )
  await waitFor(() =>
    expect(
      screen.queryByRole('button', { name: /👍:/ }),
    ).not.toBeInTheDocument(),
  )
})

it('opens the lazy picker with the keyboard and returns focus after selection', async () => {
  const user = userEvent.setup()
  render(<MessageThread workspaceId="w1" channelId="c1" canPost />)
  const add = await screen.findByRole('button', { name: 'Add reaction' })
  await waitFor(() => expect(add).toBeEnabled())
  add.focus()
  await user.keyboard('{Enter}')
  expect(
    await screen.findByRole('dialog', { name: 'Choose a reaction' }),
  ).toBeVisible()
  await user.click(
    await screen.findByRole('button', { name: 'Choose thumbs up' }),
  )
  expect(
    await screen.findByRole('button', { name: '👍: 2 reactions' }),
  ).toHaveAttribute('aria-pressed', 'true')
  expect(add).toHaveFocus()
})

it('shares a parent snapshot across timeline and replies and keeps the thread on picker Escape', async () => {
  const user = userEvent.setup()
  render(
    <MessageThread
      workspaceId="w1"
      channelId="c1"
      canPost={false}
      announcement
    />,
  )
  await screen.findByRole('button', { name: '👍: 1 reaction' })
  await user.click(screen.getByRole('button', { name: 'Reply' }))
  const thread = await screen.findByRole('dialog', { name: 'Thread replies' })
  await waitFor(() =>
    expect(
      screen.getAllByRole('button', { name: '👍: 1 reaction' }),
    ).toHaveLength(2),
  )
  await user.click(
    within(thread).getByRole('button', { name: '👍: 1 reaction' }),
  )
  await waitFor(() =>
    expect(
      screen.getAllByRole('button', { name: '👍: 2 reactions' }),
    ).toHaveLength(2),
  )
  const add = within(thread).getAllByRole('button', { name: 'Add reaction' })[1]
  await waitFor(() => expect(add).toBeEnabled())
  await user.click(add)
  await screen.findByRole('button', { name: 'Choose thumbs up' })
  await user.keyboard('{Escape}')
  expect(screen.getByRole('dialog', { name: 'Thread replies' })).toBeVisible()
  expect(add).toHaveFocus()
  expect(within(thread).getByRole('textbox', { name: 'Reply' })).toBeDisabled()
})

it('retries the same desired state after a committed write loses its response', async () => {
  const user = userEvent.setup()
  const standard = fetchMock.getMockImplementation()!
  let loseResponse = true
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    const result = await standard(url, init)
    if (init?.method === 'PUT' && loseResponse) {
      loseResponse = false
      throw new TypeError('Network lost')
    }
    return result
  })
  render(<MessageThread workspaceId="w1" channelId="c1" canPost />)
  await user.click(
    await screen.findByRole('button', { name: '👍: 1 reaction' }),
  )
  await user.click(
    await screen.findByRole('button', { name: 'Retry reaction' }),
  )
  await waitFor(() =>
    expect(
      screen.queryByRole('button', { name: 'Retry reaction' }),
    ).not.toBeInTheDocument(),
  )
  expect(
    screen.getByRole('button', { name: '👍: 2 reactions' }),
  ).toHaveAttribute('aria-pressed', 'true')
  const writes = fetchMock.mock.calls.filter(
    ([, init]) => init?.method === 'PUT',
  )
  expect(writes).toHaveLength(2)
  expect(writes.map(([, init]) => JSON.parse(String(init.body)))).toEqual([
    { emoji: '👍', active: true },
    { emoji: '👍', active: true },
  ])
})

it('discards an older reaction response after a newer invalidation has loaded', async () => {
  const standard = fetchMock.getMockImplementation()!
  let resolveOld: (value: Response) => void = () => {}
  let held = false
  fetchMock.mockImplementation((url: string, init?: RequestInit) => {
    if (url.includes('/reactions?') && !held) {
      held = true
      return new Promise<Response>((resolve) => {
        resolveOld = resolve
      })
    }
    return standard(url, init)
  })
  render(<MessageThread workspaceId="w1" channelId="c1" canPost />)
  await waitFor(() => expect(held).toBe(true))
  count = 4
  act(() =>
    realtime.onEvent?.({
      type: 'message.reactions_updated',
      payload: { channel_id: 'c1', message_id: 'm1' },
    }),
  )
  await screen.findByRole('button', { name: '👍: 4 reactions' })
  await act(async () => resolveOld(Response.json({ items: [snapshot(1)] })))
  expect(screen.getByRole('button', { name: '👍: 4 reactions' })).toBeVisible()
})

it('clears protected content when reaction reads discover revoked membership', async () => {
  const standard = fetchMock.getMockImplementation()!
  let revoked = false
  fetchMock.mockImplementation((url: string, init?: RequestInit) =>
    revoked && url.includes('/reactions?')
      ? Response.json({}, { status: 404 })
      : standard(url, init),
  )
  render(<MessageThread workspaceId="w1" channelId="c1" canPost />)
  await screen.findByRole('button', { name: '👍: 1 reaction' })
  revoked = true
  act(() =>
    realtime.onEvent?.({
      type: 'message.reactions_updated',
      payload: { channel_id: 'c1', message_id: 'm1' },
    }),
  )
  await waitFor(() =>
    expect(screen.queryByText('React here')).not.toBeInTheDocument(),
  )
  expect(
    screen.queryByRole('button', { name: 'Add reaction' }),
  ).not.toBeInTheDocument()
})

it('keeps a rejected write visible after canonical refresh until the user retries', async () => {
  const user = userEvent.setup()
  const standard = fetchMock.getMockImplementation()!
  fetchMock.mockImplementation((url: string, init?: RequestInit) =>
    init?.method === 'PUT'
      ? Response.json({}, { status: 422 })
      : standard(url, init),
  )
  render(<MessageThread workspaceId="w1" channelId="c1" canPost />)
  await user.click(
    await screen.findByRole('button', { name: '👍: 1 reaction' }),
  )
  await waitFor(() =>
    expect(
      fetchMock.mock.calls.filter(([url]) =>
        String(url).includes('/reactions?'),
      ).length,
    ).toBeGreaterThan(1),
  )
  expect(screen.getByRole('alert')).toHaveTextContent(
    'We could not update the reaction.',
  )
  expect(
    screen.getByRole('button', { name: '👍: 1 reaction' }),
  ).toHaveAttribute('aria-pressed', 'false')
  await user.click(screen.getByRole('button', { name: 'Refresh reactions' }))
  await waitFor(() =>
    expect(screen.queryByRole('alert')).not.toBeInTheDocument(),
  )
})
