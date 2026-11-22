import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { RealtimeOptions } from '@/lib/realtime'
import { MessageThread } from './MessageThread'

let realtime: RealtimeOptions
vi.mock('./reactionsApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./reactionsApi')>()),
  listReactions: async (_workspace: string, _channel: string, ids: string[]) =>
    ids.map((message_id) => ({ message_id, reactions: [] })),
}))
const stop = vi.fn()
vi.mock('@/lib/realtime', () => ({
  RealtimeClient: class {
    constructor(options: RealtimeOptions) {
      realtime = options
    }
    start() {}
    stop = stop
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
const page = (items = [message]) => Response.json({ items, next_before: null })
const fetchMock = vi.fn()

it('keeps the draft and asks to reselect a mention rejected by the server', async () => {
  const user = userEvent.setup()
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url.includes('/mention-members'))
      return Response.json([{ id: 'carol', display_name: 'Carol' }])
    if (init?.method === 'POST') return new Response(null, { status: 422 })
    return page()
  })
  render(<MessageThread workspaceId="w1" channelId="c1" canPost />)
  await screen.findByText('Hello team')
  const input = screen.getByRole('textbox', { name: 'Message' })
  await user.type(input, '@Car')
  await user.click(await screen.findByRole('option', { name: '@Carol' }))
  await user.click(screen.getByRole('button', { name: 'Send message' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'select mentions again with @',
  )
  expect(input).toHaveValue('@Carol ')
})

it('retries a selected mention with the same identity, ranges and request ID', async () => {
  const user = userEvent.setup()
  const bodies: Record<string, unknown>[] = []
  fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
    if (url.includes('/mention-members'))
      return Response.json([{ id: 'carol', display_name: 'Carol' }])
    if (init?.method === 'POST') {
      const body = JSON.parse(String(init.body))
      bodies.push(body)
      if (bodies.length === 1) throw new TypeError('offline')
      return Response.json({
        ...message,
        id: 'sent',
        content: body.content,
        mentions: body.mentions,
      })
    }
    return page()
  })
  render(<MessageThread workspaceId="w1" channelId="c1" canPost />)
  await screen.findByText('Hello team')
  const input = screen.getByRole('textbox', { name: 'Message' })
  await user.type(input, '@Car')
  await user.click(await screen.findByRole('option', { name: '@Carol' }))
  await user.click(screen.getByRole('button', { name: 'Send message' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'could not confirm delivery',
  )
  expect(input).toHaveValue('@Carol ')
  await user.click(screen.getByRole('button', { name: 'Send message' }))
  await waitFor(() => expect(input).toHaveValue(''))
  expect(bodies).toHaveLength(2)
  expect(bodies[0]).toEqual(bodies[1])
  expect(bodies[0].mentions).toEqual([{ user_id: 'carol', start: 0, end: 6 }])
})

it.each([false, true])(
  'opens a notification target in history (reply=%s)',
  async (reply) => {
    const root = { ...message, id: 'old-root', content: 'An older root' }
    const child = {
      ...message,
      id: 'old-reply',
      parent_message_id: root.id,
      content: 'An older mention',
    }
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes('/replies/context'))
        return Response.json({
          items: [child],
          parent: root,
          next_before: null,
        })
      if (url.endsWith('/context')) return page([root])
      return page([])
    })
    render(
      <MessageThread
        workspaceId="w1"
        channelId="c1"
        canPost
        targetId={reply ? child.id : root.id}
        targetParentId={reply ? root.id : undefined}
      />,
    )
    expect(
      await screen.findByRole('article', { name: 'Selected message' }),
    ).toHaveTextContent(reply ? child.content : root.content)
    const context = fetchMock.mock.calls
      .map(([url]) => String(url))
      .find((url) => url.includes('/context'))
    if (reply) {
      expect(context).toContain(`/messages/${root.id}/replies/context`)
      expect(context).toContain(`target=${child.id}`)
      expect(
        screen.getByRole('dialog', { name: 'Thread replies' }),
      ).toBeVisible()
    } else expect(context).toContain(`/messages/${root.id}/context`)
  },
)
beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock)
  fetchMock.mockResolvedValue(page())
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  fetchMock.mockReset()
})

it('keeps the reply panel open when Escape belongs to a modal task dialog', async () => {
  const user = userEvent.setup()
  render(<MessageThread workspaceId="w1" channelId="c1" canPost />)
  await screen.findByText('Hello team')
  fetchMock.mockResolvedValueOnce(page([]))
  await user.click(screen.getByRole('button', { name: 'Reply' }))
  await screen.findByRole('textbox', { name: 'Reply' })
  const modal = document.createElement('dialog')
  modal.setAttribute('open', '')
  const input = document.createElement('input')
  modal.append(input)
  document.body.append(modal)
  try {
    fireEvent.keyDown(input, { key: 'Escape' })
    expect(screen.getByRole('dialog', { name: 'Thread replies' })).toBeVisible()
  } finally {
    modal.remove()
  }
})

it('keeps announcement history and both composers read-only for a member', async () => {
  const user = userEvent.setup()
  render(
    <MessageThread
      workspaceId="w1"
      channelId="c1"
      canPost={false}
      announcement
    />,
  )
  await screen.findByText('Hello team')
  const composer = screen.getByRole('textbox', { name: 'Message' })
  expect(composer).toBeDisabled()
  expect(
    screen.getByText(/Only workspace admins and owners can post/),
  ).toBeVisible()
  fireEvent.keyDown(composer, { key: 'Enter' })
  fetchMock.mockResolvedValueOnce(page([]))
  await user.click(screen.getByRole('button', { name: 'Reply' }))
  expect(await screen.findByRole('textbox', { name: 'Reply' })).toBeDisabled()
  expect(fetchMock.mock.calls.some(([, init]) => init.method === 'POST')).toBe(
    false,
  )
})

it('preserves history and draft on posting denial and refreshes the capability', async () => {
  const user = userEvent.setup()
  const onPostingDenied = vi.fn()
  render(
    <MessageThread
      workspaceId="w1"
      channelId="c1"
      canPost
      announcement
      onPostingDenied={onPostingDenied}
    />,
  )
  await screen.findByText('Hello team')
  const composer = screen.getByRole('textbox', { name: 'Message' })
  await user.type(composer, 'Keep my draft')
  fetchMock.mockResolvedValueOnce(
    Response.json(
      { detail: 'Insufficient workspace permissions.' },
      { status: 403 },
    ),
  )
  await user.click(screen.getByRole('button', { name: 'Send message' }))
  await waitFor(() => expect(onPostingDenied).toHaveBeenCalledOnce())
  expect(screen.getByText('Hello team')).toBeVisible()
  expect(composer).toHaveValue('Keep my draft')
  expect(composer).toBeDisabled()
  fireEvent.keyDown(composer, { key: 'Enter' })
  expect(
    fetchMock.mock.calls.filter(([, init]) => init.method === 'POST'),
  ).toHaveLength(1)
})

it('loads text history and sends plain multiline text once', async () => {
  const user = userEvent.setup()
  render(<MessageThread canPost workspaceId="w1" channelId="c1" />)
  expect(await screen.findByText('Hello team')).toBeVisible()
  const composer = screen.getByRole('textbox', { name: 'Message' })
  await user.type(composer, 'Hi{Shift>}{Enter}{/Shift}team')
  fetchMock.mockResolvedValueOnce(
    Response.json({ ...message, id: 'm2', content: 'Hi\nteam' }),
  )
  await user.click(screen.getByRole('button', { name: 'Send message' }))
  expect(await screen.findByText('Hi team')).toBeVisible()
  expect(composer).toHaveValue('')
  const [, request] = fetchMock.mock.calls.find(
    ([, init]) => init.method === 'POST',
  )!
  expect(JSON.parse(request.body)).toEqual({
    content: 'Hi\nteam',
    client_request_id: expect.any(String),
  })
})

it('retains both drafts across demotion and restores posting after canonical promotion', async () => {
  const user = userEvent.setup()
  const view = render(
    <MessageThread
      canPost
      announcement
      workspaceId="w1"
      channelId="c1"
      permissionRevision={1}
    />,
  )
  await screen.findByText('Hello team')
  await user.type(
    screen.getByRole('textbox', { name: 'Message' }),
    'Root draft',
  )
  fetchMock.mockResolvedValueOnce(page([]))
  await user.click(screen.getByRole('button', { name: 'Reply' }))
  await user.type(screen.getByRole('textbox', { name: 'Reply' }), 'Reply draft')
  view.rerender(
    <MessageThread
      canPost={false}
      announcement
      workspaceId="w1"
      channelId="c1"
      permissionRevision={2}
    />,
  )
  for (const name of ['Message', 'Reply']) {
    const input = screen.getByRole('textbox', { name })
    expect(input).toBeDisabled()
    fireEvent.keyDown(input, { key: 'Enter' })
  }
  expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue(
    'Root draft',
  )
  expect(screen.getByRole('textbox', { name: 'Reply' })).toHaveValue(
    'Reply draft',
  )
  expect(fetchMock.mock.calls.some(([, init]) => init.method === 'POST')).toBe(
    false,
  )
  view.rerender(
    <MessageThread
      canPost
      announcement
      workspaceId="w1"
      channelId="c1"
      permissionRevision={3}
    />,
  )
  expect(screen.getByRole('textbox', { name: 'Message' })).toBeEnabled()
  expect(screen.getByRole('textbox', { name: 'Reply' })).toBeEnabled()
})

it('a denied reply keeps the open thread and disables root and reply retry', async () => {
  const user = userEvent.setup()
  const onPostingDenied = vi.fn()
  render(
    <MessageThread
      canPost
      announcement
      workspaceId="w1"
      channelId="c1"
      onPostingDenied={onPostingDenied}
    />,
  )
  await screen.findByText('Hello team')
  fetchMock.mockResolvedValueOnce(page([]))
  await user.click(screen.getByRole('button', { name: 'Reply' }))
  const input = screen.getByRole('textbox', { name: 'Reply' })
  await user.type(input, 'Preserved reply')
  fetchMock.mockResolvedValueOnce(Response.json({}, { status: 403 }))
  await user.keyboard('{Enter}')
  await waitFor(() => expect(onPostingDenied).toHaveBeenCalledOnce())
  expect(screen.getByRole('dialog', { name: 'Thread replies' })).toBeVisible()
  expect(input).toHaveValue('Preserved reply')
  expect(input).toBeDisabled()
  expect(screen.getByRole('textbox', { name: 'Message' })).toBeDisabled()
  fireEvent.keyDown(input, { key: 'Enter' })
  expect(
    fetchMock.mock.calls.filter(([, init]) => init.method === 'POST'),
  ).toHaveLength(1)
})

it('keeps failed text and retries with the same request identity', async () => {
  const user = userEvent.setup()
  render(<MessageThread canPost workspaceId="w1" channelId="c1" />)
  await screen.findByText('Hello team')
  await user.type(screen.getByRole('textbox', { name: 'Message' }), 'Retry me')
  fetchMock.mockRejectedValueOnce(new Error('offline'))
  await user.click(screen.getByRole('button', { name: 'Send message' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'could not confirm',
  )
  expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue(
    'Retry me',
  )
  fetchMock.mockResolvedValueOnce(
    Response.json({ ...message, id: 'm2', content: 'Retry me' }),
  )
  await user.click(screen.getByRole('button', { name: 'Send message' }))
  await waitFor(() =>
    expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue(''),
  )
  const posts = fetchMock.mock.calls.filter(
    ([, init]) => init.method === 'POST',
  )
  expect(posts[0][1].body).toBe(posts[1][1].body)
})

it('reconciles duplicate live messages and reloads on room join', async () => {
  render(<MessageThread canPost workspaceId="w1" channelId="c1" />)
  await screen.findByText('Hello team')
  act(() => {
    realtime.onEvent?.({ type: 'message.created', payload: message })
    realtime.onEvent?.({
      type: 'message.created',
      payload: { ...message, id: 'm2', content: 'Live message' },
    })
  })
  expect(screen.getAllByText('Hello team')).toHaveLength(1)
  expect(screen.getByText('Live message')).toBeVisible()
  fetchMock.mockResolvedValueOnce(page())
  act(() =>
    realtime.onEvent?.({
      type: 'channel.joined',
      payload: { channel_id: 'c1' },
    }),
  )
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
})

it('clears protected content when access is revoked', async () => {
  render(<MessageThread canPost workspaceId="w1" channelId="c1" />)
  await screen.findByText('Hello team')
  act(() =>
    realtime.onEvent?.({ type: 'channel.left', payload: { channel_id: 'c1' } }),
  )
  expect(screen.queryByText('Hello team')).not.toBeInTheDocument()
  expect(screen.getByRole('textbox', { name: 'Message' })).toBeDisabled()
})

it('keeps live messages that arrive during a history refresh', async () => {
  let finish!: (response: Response) => void
  fetchMock.mockImplementationOnce(
    () =>
      new Promise<Response>((resolve) => {
        finish = resolve
      }),
  )
  render(<MessageThread canPost workspaceId="w1" channelId="c1" />)
  act(() =>
    realtime.onEvent?.({
      type: 'message.created',
      payload: { ...message, id: 'm2', content: 'During load' },
    }),
  )
  await act(async () => finish(page()))
  expect(screen.getByText('Hello team')).toBeVisible()
  expect(screen.getByText('During load')).toBeVisible()
})

it('ignores a delayed history response after switching conversations', async () => {
  let finish!: (response: Response) => void
  fetchMock.mockImplementationOnce(
    () =>
      new Promise<Response>((resolve) => {
        finish = resolve
      }),
  )
  const view = render(
    <MessageThread canPost key="c1" workspaceId="w1" channelId="c1" />,
  )
  fetchMock.mockResolvedValueOnce(page([]))
  view.rerender(
    <MessageThread canPost key="c2" workspaceId="w1" channelId="c2" />,
  )
  await screen.findByText('No messages yet. Start the conversation.')
  await act(async () => finish(page()))
  expect(screen.queryByText('Hello team')).not.toBeInTheDocument()
  expect(stop).toHaveBeenCalled()
})

it('blocks blank and oversized messages and sends with Enter', async () => {
  const user = userEvent.setup()
  render(<MessageThread canPost workspaceId="w1" channelId="c1" />)
  await screen.findByText('Hello team')
  const input = screen.getByRole('textbox', { name: 'Message' })
  expect(screen.getByRole('button', { name: 'Send message' })).toBeDisabled()
  await user.click(input)
  await user.paste('x'.repeat(5001))
  expect(screen.getByRole('button', { name: 'Send message' })).toBeDisabled()
  await user.clear(input)
  fetchMock.mockResolvedValueOnce(
    Response.json({ ...message, id: 'm2', content: 'Enter sends' }),
  )
  await user.type(input, 'Enter sends{Enter}')
  expect(await screen.findByText('Enter sends')).toBeVisible()
  expect(input).toHaveValue('')
})

it('loads older history without duplicating messages', async () => {
  fetchMock.mockResolvedValueOnce(
    Response.json({ items: [message], next_before: message.id }),
  )
  const user = userEvent.setup()
  render(<MessageThread canPost workspaceId="w1" channelId="c1" />)
  await screen.findByText('Hello team')
  fetchMock.mockResolvedValueOnce(
    page([
      {
        ...message,
        id: 'old',
        content: 'Earlier',
        created_at: '2026-10-18T01:00:00Z',
      },
    ]),
  )
  await user.click(screen.getByRole('button', { name: 'Load older messages' }))
  expect(await screen.findByText('Earlier')).toBeVisible()
  expect(screen.getAllByText('Hello team')).toHaveLength(1)
  expect(fetchMock.mock.calls.at(-1)?.[0]).toContain('?before=m1')
})

it.each(['x', '👋'])(
  'sends exactly 5,000 code points (%s)',
  async (character) => {
    const user = userEvent.setup()
    render(<MessageThread canPost workspaceId="w1" channelId="c1" />)
    await screen.findByText('Hello team')
    const input = screen.getByRole('textbox', { name: 'Message' })
    await user.click(input)
    const content = character.repeat(5000)
    await user.paste(content)
    expect(screen.getByText(/5000\/5,000/)).toBeVisible()
    expect(screen.getByRole('button', { name: 'Send message' })).toBeEnabled()
    fetchMock.mockResolvedValueOnce(
      Response.json({ ...message, id: 'boundary', content }),
    )
    await user.click(screen.getByRole('button', { name: 'Send message' }))
    await waitFor(() => expect(input).toHaveValue(''))
    const posts = fetchMock.mock.calls.filter(
      ([, init]) => init.method === 'POST',
    )
    expect(JSON.parse(posts[0][1].body).content).toBe(content)
  },
)

it('loads near the top once, retains the visible anchor across live appends, and stops at the end', async () => {
  fetchMock.mockResolvedValueOnce(
    Response.json({ items: [message], next_before: message.id }),
  )
  let finish!: (response: Response) => void
  fetchMock.mockImplementationOnce(
    () =>
      new Promise<Response>((resolve) => {
        finish = resolve
      }),
  )
  render(<MessageThread canPost workspaceId="w1" channelId="c1" />)
  await screen.findByText('Hello team')
  const log = screen.getByRole('log', { name: 'Messages' })
  Object.defineProperties(log, {
    clientHeight: { configurable: true, value: 300 },
    scrollHeight: { configurable: true, get: () => log.children.length * 400 },
  })
  vi.spyOn(log, 'getBoundingClientRect').mockImplementation(
    () =>
      ({
        top:
          100 +
          (screen.queryByText('Loading messages…') ? 48 : 0) +
          (screen.queryByRole('button', { name: 'Load older messages' })
            ? 44
            : 0),
      }) as DOMRect,
  )
  const original = screen.getByText('Hello team').closest('article')!
  vi.spyOn(original, 'getBoundingClientRect').mockImplementation(
    () =>
      ({
        top:
          log.getBoundingClientRect().top +
          Array.from(log.children).indexOf(original) * 400 -
          log.scrollTop,
        bottom:
          log.getBoundingClientRect().top +
          (Array.from(log.children).indexOf(original) + 1) * 400 -
          log.scrollTop,
      }) as DOMRect,
  )
  log.scrollTop = 25
  const readingOffset =
    original.getBoundingClientRect().top - log.getBoundingClientRect().top
  act(() => {
    fireEvent.scroll(log)
    fireEvent.scroll(log)
  })
  expect(fetchMock).toHaveBeenCalledTimes(2)
  expect(fetchMock.mock.calls[1][0]).toContain('?before=m1')
  act(() =>
    realtime.onEvent?.({
      type: 'message.created',
      payload: {
        ...message,
        id: 'm2',
        content: 'Live at bottom',
        created_at: '2026-10-20T01:00:00Z',
      },
    }),
  )
  expect(log.scrollTop).toBe(25)
  await act(async () =>
    finish(
      page([
        {
          ...message,
          id: 'old',
          content: 'Earlier',
          created_at: '2026-10-18T01:00:00Z',
        },
      ]),
    ),
  )
  expect(
    original.getBoundingClientRect().top - log.getBoundingClientRect().top,
  ).toBe(readingOffset)
  expect(log.scrollTop).toBe(425)
  expect(screen.getByText('Live at bottom')).toBeVisible()
  log.scrollTop = 0
  fireEvent.scroll(log)
  expect(fetchMock).toHaveBeenCalledTimes(2)
  expect(
    screen.queryByRole('button', { name: 'Load older messages' }),
  ).not.toBeInTheDocument()
})

it('retries the same older cursor after failure using the keyboard fallback', async () => {
  fetchMock.mockResolvedValueOnce(
    Response.json({ items: [message], next_before: message.id }),
  )
  const user = userEvent.setup()
  render(<MessageThread canPost workspaceId="w1" channelId="c1" />)
  await screen.findByText('Hello team')
  fetchMock.mockRejectedValueOnce(new Error('offline'))
  fireEvent.scroll(screen.getByRole('log', { name: 'Messages' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('could not load')
  fetchMock.mockResolvedValueOnce(page([]))
  const fallback = screen.getByRole('button', { name: 'Load older messages' })
  fallback.focus()
  await user.keyboard('{Enter}')
  await waitFor(() =>
    expect(screen.queryByRole('alert')).not.toBeInTheDocument(),
  )
  expect(fetchMock.mock.calls[1][0]).toContain('?before=m1')
  expect(fetchMock.mock.calls[2][0]).toBe(fetchMock.mock.calls[1][0])
  expect(screen.getByText('Hello team')).toBeVisible()
})

it('opens replies and closes with focus returned', async () => {
  const user = userEvent.setup()
  render(<MessageThread canPost workspaceId="w1" channelId="c1" />)
  await screen.findByText('Hello team')
  fetchMock.mockResolvedValueOnce(page([]))
  const trigger = screen.getByRole('button', { name: 'Reply' })
  await user.click(trigger)
  expect(
    await screen.findByRole('dialog', { name: 'Thread replies' }),
  ).toBeVisible()
  await user.type(
    screen.getByRole('textbox', { name: 'Reply' }),
    'Thread draft',
  )
  fetchMock.mockRejectedValueOnce(new Error('offline'))
  await user.click(screen.getByRole('button', { name: 'Send reply' }))
  expect(await screen.findByText(/could not confirm reply/)).toBeVisible()
  expect(screen.getByRole('textbox', { name: 'Reply' })).toHaveValue(
    'Thread draft',
  )
  await user.keyboard('{Escape}')
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(trigger).toHaveFocus()
})

it('never renders live replies as root messages and keeps newest thread count', async () => {
  render(<MessageThread canPost workspaceId="w1" channelId="c1" />)
  await screen.findByText('Hello team')
  act(() => {
    realtime.onEvent?.({
      type: 'message.created',
      payload: {
        ...message,
        id: 'r1',
        parent_message_id: 'm1',
        content: 'Only in thread',
      },
    })
    realtime.onEvent?.({
      type: 'message.thread_updated',
      payload: { ...message, reply_count: 3 },
    })
    realtime.onEvent?.({
      type: 'message.thread_updated',
      payload: { ...message, reply_count: 1 },
    })
  })
  expect(screen.queryByText('Only in thread')).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: '3 replies' })).toBeVisible()
})

it('retries a reply with the same identity and clears the thread on channel change', async () => {
  const user = userEvent.setup()
  const view = render(<MessageThread canPost workspaceId="w1" channelId="c1" />)
  await screen.findByText('Hello team')
  fetchMock.mockResolvedValueOnce(page([]))
  await user.click(screen.getByRole('button', { name: 'Reply' }))
  await screen.findByText('No replies yet.')
  await user.type(screen.getByRole('textbox', { name: 'Reply' }), 'Exact text')
  fetchMock.mockRejectedValueOnce(new Error('offline'))
  await user.click(screen.getByRole('button', { name: 'Send reply' }))
  await screen.findByText(/could not confirm reply/)
  fetchMock.mockResolvedValueOnce(
    Response.json({
      ...message,
      id: 'r1',
      content: 'Exact text',
      parent_message_id: 'm1',
    }),
  )
  fetchMock.mockResolvedValueOnce(page([]))
  fetchMock.mockResolvedValueOnce(page())
  await user.click(screen.getByRole('button', { name: 'Send reply' }))
  await waitFor(() =>
    expect(screen.getByRole('textbox', { name: 'Reply' })).toHaveValue(''),
  )
  const posts = fetchMock.mock.calls.filter(
    ([, init]) => init.method === 'POST',
  )
  expect(posts[0][0]).toMatch(/\/messages\/m1\/replies$/)
  expect(posts[0][1].body).toBe(posts[1][1].body)
  fetchMock.mockResolvedValueOnce(
    Response.json({ items: [], next_before: null }),
  )
  view.rerender(<MessageThread canPost workspaceId="w1" channelId="c2" />)
  await waitFor(() =>
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
  )
})

it('aborts reply history and removes private thread data on revocation', async () => {
  const user = userEvent.setup()
  render(<MessageThread canPost workspaceId="w1" channelId="c1" />)
  await screen.findByText('Hello team')
  fetchMock.mockImplementationOnce(() => new Promise(() => {}))
  await user.click(screen.getByRole('button', { name: 'Reply' }))
  const replySignal = fetchMock.mock.calls.at(-1)![1].signal as AbortSignal
  act(() =>
    realtime.onEvent?.({ type: 'channel.left', payload: { channel_id: 'c1' } }),
  )
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(replySignal.aborted).toBe(true)
})

it('reconciles older parent count from reply history without discarding loaded roots', async () => {
  const user = userEvent.setup()
  fetchMock.mockResolvedValueOnce(
    Response.json({ items: [message], next_before: 'm1' }),
  )
  render(<MessageThread canPost workspaceId="w1" channelId="c1" />)
  await screen.findByText('Hello team')
  const old = {
    ...message,
    id: 'old',
    content: 'Older parent',
    created_at: '2026-10-18T01:00:00Z',
  }
  fetchMock.mockResolvedValueOnce(
    Response.json({ items: [old], next_before: null }),
  )
  await user.click(screen.getByRole('button', { name: 'Load older messages' }))
  await screen.findByText('Older parent')
  fetchMock.mockResolvedValueOnce(
    Response.json({
      items: [],
      next_before: null,
      parent: { ...old, reply_count: 5 },
    }),
  )
  await user.click(screen.getAllByRole('button', { name: 'Reply' })[0])
  await screen.findByText('No replies yet.')
  expect(screen.getByRole('button', { name: '5 replies' })).toBeVisible()
  expect(screen.getByText('Hello team')).toBeVisible()
})

it('keeps a live parent count that arrives during a stale root refresh', async () => {
  render(<MessageThread canPost workspaceId="w1" channelId="c1" />)
  await screen.findByText('Hello team')
  let resolve!: (value: Response) => void
  fetchMock.mockImplementationOnce(
    () =>
      new Promise<Response>((done) => {
        resolve = done
      }),
  )
  fireEvent.click(screen.getByRole('button', { name: 'Refresh messages' }))
  act(() =>
    realtime.onEvent?.({
      type: 'message.thread_updated',
      payload: { ...message, reply_count: 3 },
    }),
  )
  await act(async () =>
    resolve(
      Response.json({
        items: [{ ...message, reply_count: 1 }],
        next_before: null,
      }),
    ),
  )
  expect(screen.getByRole('button', { name: '3 replies' })).toBeVisible()
})

it.each([false, true])(
  'opens an older search result in bounded context (reply=%s) and retains it on focus',
  async (reply) => {
    const oldRoot = { ...message, id: 'old-root', content: 'Old launch root' }
    const oldReply = {
      ...message,
      id: 'old-reply',
      content: 'Old launch reply',
      parent_message_id: 'old-root',
    }
    const result = reply ? oldReply : oldRoot
    fetchMock.mockImplementation(async (url: string) => {
      if (url.includes('/search?')) return page([result])
      if (url.includes('/replies/context'))
        return Response.json({
          items: [oldReply],
          next_before: null,
          parent: oldRoot,
        })
      if (url.endsWith('/context')) return page([oldRoot])
      return page()
    })
    render(<MessageThread canPost workspaceId="w1" channelId="c1" />)
    await screen.findByText('Hello team')
    fireEvent.change(screen.getByRole('searchbox'), {
      target: { value: 'launch' },
    })
    fireEvent.click(screen.getByRole('button', { name: 'Search messages' }))
    fireEvent.click(
      await screen.findByRole('button', {
        name: reply ? 'Open message reply' : 'Open message',
      }),
    )
    const log = await screen.findByRole('log', {
      name: reply ? 'Replies' : 'Messages',
    })
    await waitFor(() => expect(log).toHaveTextContent(result.content))
    await waitFor(() =>
      expect(document.activeElement).toHaveAttribute(
        'data-message-id',
        result.id,
      ),
    )
    fireEvent(window, new Event('focus'))
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.filter(([url]) => String(url).includes('/context'))
          .length,
      ).toBeGreaterThan(1),
    )
    expect(log).toHaveTextContent(result.content)
    act(() =>
      realtime.onEvent?.({
        type: 'message.created',
        payload: { ...message, id: 'new', content: 'Newest live' },
      }),
    )
    expect(screen.getByRole('log', { name: 'Messages' })).not.toHaveTextContent(
      'Newest live',
    )
    fireEvent.click(
      screen.getByRole('button', { name: 'Back to latest messages' }),
    )
    await waitFor(() =>
      expect(screen.getByRole('log', { name: 'Messages' })).toHaveTextContent(
        'Hello team',
      ),
    )
  },
)

it('retries an unavailable conversation from the refresh button', async () => {
  const user = userEvent.setup()
  render(<MessageThread canPost workspaceId="w1" channelId="c1" />)
  await screen.findByText('Hello team')
  act(() =>
    realtime.onEvent?.({ type: 'channel.left', payload: { channel_id: 'c1' } }),
  )
  expect(screen.getByRole('alert')).toHaveTextContent(
    'Refresh messages to try again',
  )
  const calls = fetchMock.mock.calls.length
  fetchMock.mockResolvedValueOnce(page())
  await user.click(screen.getByRole('button', { name: 'Refresh messages' }))
  expect(await screen.findByText('Hello team')).toBeVisible()
  expect(fetchMock.mock.calls.length).toBeGreaterThan(calls)
  expect(screen.getByRole('textbox', { name: 'Message' })).toBeEnabled()
  expect(screen.queryByRole('alert')).toBeNull()
})

it('sends a file-only message and reuses its request ID after a lost acknowledgement', async () => {
  const file = {
    id: 'file1',
    filename: 'report.pdf',
    size: 100,
    content_type: 'application/pdf',
    has_preview: false,
  }
  let loseAcknowledgement = true
  const sends: Record<string, unknown>[] = []
  fetchMock.mockImplementation(async (url: string, init: RequestInit = {}) => {
    if (url.endsWith('/attachments'))
      return Response.json(file, { status: 201 })
    if (init.method === 'POST') {
      const body = JSON.parse(String(init.body))
      sends.push(body)
      if (loseAcknowledgement) throw new Error('lost acknowledgement')
      return Response.json(
        { ...message, id: 'm2', content: '', attachments: [file] },
        { status: 201 },
      )
    }
    return page()
  })
  render(<MessageThread canPost workspaceId="w1" channelId="c1" />)
  await screen.findByText('Hello team')
  fireEvent.change(screen.getByLabelText('Message files'), {
    target: { files: [new File(['test'], 'report.pdf')] },
  })
  const button = screen.getByRole('button', { name: 'Send message' })
  await waitFor(() => expect(button).toBeEnabled())
  fireEvent.click(button)
  await screen.findByText(/could not confirm delivery/)
  expect(screen.getByText('report.pdf')).toBeVisible()
  loseAcknowledgement = false
  fireEvent.click(button)
  expect(
    await screen.findByRole('link', { name: 'Download report.pdf' }),
  ).toHaveAttribute(
    'href',
    '/workspaces/w1/channels/c1/messages/attachments/file1/download',
  )
  expect(sends).toHaveLength(2)
  expect(sends[0]).toEqual(sends[1])
  expect(sends[0].attachment_ids).toEqual(['file1'])
  expect(
    screen.queryByRole('button', { name: 'Remove report.pdf' }),
  ).not.toBeInTheDocument()
})

it('discards an upload result when switching channels', async () => {
  let finish: (value: Response) => void = () => {}
  fetchMock.mockImplementation((url: string) =>
    url.endsWith('/attachments')
      ? new Promise<Response>((resolve) => {
          finish = resolve
        })
      : Promise.resolve(page()),
  )
  const view = render(<MessageThread canPost workspaceId="w1" channelId="c1" />)
  await screen.findByText('Hello team')
  fireEvent.change(screen.getByLabelText('Message files'), {
    target: { files: [new File(['test'], 'stale.pdf')] },
  })
  await screen.findByText('stale.pdf')
  view.rerender(<MessageThread canPost workspaceId="w1" channelId="c2" />)
  await act(async () =>
    finish(
      Response.json({
        id: 'stale',
        filename: 'stale.pdf',
        size: 4,
        content_type: 'application/pdf',
        has_preview: false,
      }),
    ),
  )
  expect(screen.queryByText('stale.pdf')).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Send message' })).toBeDisabled()
})

const draftFile = {
  id: 'file1',
  filename: 'report.pdf',
  size: 100,
  content_type: 'application/pdf',
  has_preview: false,
}

it('keeps the draft and history when a draft file is no longer available', async () => {
  const user = userEvent.setup()
  fetchMock.mockImplementation(async (url: string, init: RequestInit = {}) => {
    if (url.endsWith('/attachments'))
      return Response.json(draftFile, { status: 201 })
    if (init.method === 'POST') return Response.json({}, { status: 409 })
    return page()
  })
  render(<MessageThread canPost workspaceId="w1" channelId="c1" />)
  await screen.findByText('Hello team')
  await user.type(screen.getByRole('textbox', { name: 'Message' }), 'See file')
  fireEvent.change(screen.getByLabelText('Message files'), {
    target: { files: [new File(['test'], 'report.pdf')] },
  })
  const button = screen.getByRole('button', { name: 'Send message' })
  await waitFor(() => expect(button).toBeEnabled())
  await user.click(button)
  expect(
    await screen.findByText(
      'A file in this draft is no longer available. Remove it and attach it again.',
    ),
  ).toBeVisible()
  expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue(
    'See file',
  )
  expect(screen.getByText('Hello team')).toBeVisible()
  expect(
    screen.getByRole('button', { name: 'Remove report.pdf' }),
  ).toBeVisible()
})

it('sends reply files with the reply and keeps the main composer empty', async () => {
  const user = userEvent.setup()
  const posts: { url: string; body: Record<string, unknown> }[] = []
  fetchMock.mockImplementation(async (url: string, init: RequestInit = {}) => {
    if (url.endsWith('/attachments'))
      return Response.json(draftFile, { status: 201 })
    if (init.method === 'POST') {
      const body = JSON.parse(String(init.body))
      posts.push({ url, body })
      return Response.json(
        {
          ...message,
          id: 'r1',
          content: '',
          parent_message_id: 'm1',
          attachments: [draftFile],
        },
        { status: 201 },
      )
    }
    return page(url.includes('/replies') ? [] : [message])
  })
  render(<MessageThread canPost workspaceId="w1" channelId="c1" />)
  await screen.findByText('Hello team')
  await user.click(screen.getByRole('button', { name: 'Reply' }))
  fireEvent.change(await screen.findByLabelText('Reply files'), {
    target: { files: [new File(['test'], 'report.pdf')] },
  })
  const send = screen.getByRole('button', { name: 'Send reply' })
  await waitFor(() => expect(send).toBeEnabled())
  expect(
    screen.getByRole('list', { name: 'Reply files selected' }),
  ).toBeVisible()
  expect(
    screen.queryByRole('list', { name: 'Message files selected' }),
  ).not.toBeInTheDocument()
  await user.click(send)
  await waitFor(() => expect(posts).toHaveLength(1))
  expect(posts[0].url).toContain('/messages/m1/replies')
  expect(posts[0].body.attachment_ids).toEqual(['file1'])
})
