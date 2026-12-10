import { act, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { RealtimeOptions } from '@/lib/realtime'
import { afterEach, expect, it, vi } from 'vitest'
import { ChannelConversation } from './ChannelConversation'

let realtime: RealtimeOptions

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
  content: 'Hello team',
  created_at: '2026-10-19T01:00:00Z',
}

function api(
  sessionUser: object | null,
  suggestion?: (init?: RequestInit) => Promise<Response>,
  options: {
    enabled?: boolean
    content?: string
    summary?: (init?: RequestInit) => Promise<Response>
  } = {},
) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, init?: RequestInit) => {
      if (path.endsWith('/suggest-task') && suggestion) return suggestion(init)
      if (path.endsWith('/ai-capabilities'))
        return Response.json({ enabled: options.enabled ?? true })
      if (path.endsWith('/summarize') && options.summary)
        return options.summary(init)
      if (path === '/auth/session')
        return sessionUser
          ? Response.json(sessionUser)
          : Response.json({}, { status: 401 })
      if (path.includes('/reactions'))
        return Response.json({
          items: [{ message_id: 'm1', reactions: [] }],
        })
      return Response.json({
        items: [{ ...message, content: options.content ?? message.content }],
        next_before: null,
      })
    }),
  )
}

afterEach(() => vi.unstubAllGlobals())

function mockDialog() {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open')
  }
}

function conversation(channelId = 'c1') {
  return (
    <ChannelConversation
      workspaceId="w1"
      channelId={channelId}
      canPost
      checkingPermissions={false}
      announcement={false}
      permissionRevision={0}
      onPostingDenied={() => {}}
    />
  )
}

function show() {
  return render(conversation())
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

it('aborts an open suggestion when its source is deleted and ignores a late draft', async () => {
  mockDialog()
  let signal: AbortSignal | undefined
  let complete!: (response: Response) => void
  api(null, (init) => {
    signal = init?.signal ?? undefined
    return new Promise((resolve) => {
      complete = resolve
    })
  })
  const user = userEvent.setup()
  show()
  await user.click(await screen.findByRole('button', { name: 'Suggest task' }))
  await waitFor(() => expect(signal).toBeDefined())
  expect(screen.getByRole('dialog', { name: 'Suggest task' })).toBeVisible()
  act(() =>
    realtime.onEvent?.({
      type: 'message.deleted',
      payload: { channel_id: 'c1', id: 'm1', parent_message_id: null },
    }),
  )
  expect(
    screen.queryByRole('dialog', { name: 'Suggest task' }),
  ).not.toBeInTheDocument()
  expect(signal?.aborted).toBe(true)
  await act(async () =>
    complete(
      Response.json({
        suggestion: { title: 'Obsolete draft', description: null },
      }),
    ),
  )
  expect(screen.queryByDisplayValue('Obsolete draft')).not.toBeInTheDocument()
})

it('keeps conversation visible when the suggested message is missing', async () => {
  mockDialog()
  api(null, async () =>
    Response.json({ detail: 'Message not found.' }, { status: 404 }),
  )
  const user = userEvent.setup()
  show()
  await user.click(await screen.findByRole('button', { name: 'Suggest task' }))
  await waitFor(() =>
    expect(
      screen.queryByRole('dialog', { name: 'Suggest task' }),
    ).not.toBeInTheDocument(),
  )
  expect(screen.getByText('Hello team')).toBeVisible()
})

it('keeps AI actions hidden when disabled', async () => {
  api(null, undefined, { enabled: false })
  show()
  await screen.findByText('Hello team')
  expect(
    screen.queryByRole('button', { name: 'Suggest task' }),
  ).not.toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: 'Summarize channel' }),
  ).not.toBeInTheDocument()
})

it('shows summary but not suggestion for a message containing only whitespace', async () => {
  api(null, undefined, { content: ' \t\n' })
  show()
  await screen.findByRole('button', { name: 'Summarize channel' })
  expect(
    screen.queryByRole('button', { name: 'Suggest task' }),
  ).not.toBeInTheDocument()
})

it('sends the selected summary range only on request and renders a partial result after retry', async () => {
  mockDialog()
  const summary = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({ detail: { code: 'timeout' } }, { status: 504 }),
    )
    .mockResolvedValueOnce(
      Response.json({
        summary: {
          decisions: ['Đã chốt kế hoạch.'],
          open_tasks: [],
          unanswered_questions: ['Ai viết báo cáo?'],
        },
        partial: true,
        reason: null,
      }),
    )
  api(null, undefined, { summary })
  const user = userEvent.setup()
  show()
  const trigger = await screen.findByRole('button', {
    name: 'Summarize channel',
  })
  await user.click(trigger)
  const range = screen.getByRole('combobox', { name: 'Time range' })
  expect(range).toHaveValue('24h')
  expect(summary).not.toHaveBeenCalled()
  await user.selectOptions(range, '7d')
  await user.click(screen.getByRole('button', { name: 'Generate summary' }))
  expect(summary.mock.calls[0][0].body).toBe('{"range":"7d"}')
  expect(await screen.findByRole('alert')).toHaveTextContent(/timed out/i)
  await user.click(screen.getByRole('button', { name: 'Retry' }))
  expect(await screen.findByText('Đã chốt kế hoạch.')).toBeVisible()
  expect(screen.getByRole('heading', { name: 'Open tasks' })).toBeVisible()
  expect(
    screen.getByRole('heading', { name: 'Unanswered questions' }),
  ).toBeVisible()
  expect(screen.getByText(/part of the selected range/i)).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Close' }))
  expect(trigger).toHaveFocus()
})

it('reports the empty range and clears the result when reopened', async () => {
  mockDialog()
  const summary = vi.fn(async () =>
    Response.json({ summary: null, partial: false, reason: 'no_messages' }),
  )
  api(null, undefined, { summary })
  const user = userEvent.setup()
  show()
  const trigger = await screen.findByRole('button', {
    name: 'Summarize channel',
  })
  await user.click(trigger)
  await user.click(screen.getByRole('button', { name: 'Generate summary' }))
  expect(
    await screen.findByText('There are no messages with text in this range.'),
  ).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Close' }))
  await user.click(trigger)
  expect(
    screen.queryByText('There are no messages with text in this range.'),
  ).not.toBeInTheDocument()
  expect(summary).toHaveBeenCalledOnce()
})

it.each(['close', 'navigate', 'revoke'] as const)(
  'cancels a pending summary on %s',
  async (action) => {
    mockDialog()
    const summary = vi.fn<(init?: RequestInit) => Promise<Response>>(
      () => new Promise(() => {}),
    )
    api(null, undefined, { summary })
    const user = userEvent.setup()
    const view = show()
    await user.click(
      await screen.findByRole('button', { name: 'Summarize channel' }),
    )
    await user.click(screen.getByRole('button', { name: 'Generate summary' }))
    expect(await screen.findByText('Generating a summary…')).toBeVisible()
    const signal = summary.mock.calls[0][0]?.signal
    expect(signal?.aborted).toBe(false)
    if (action === 'close')
      await user.click(screen.getByRole('button', { name: 'Close' }))
    if (action === 'navigate') view.rerender(conversation('c2'))
    if (action === 'revoke')
      act(() =>
        realtime.onEvent?.({
          type: 'channel.left',
          payload: { channel_id: 'c1' },
        }),
      )
    expect(
      screen.queryByRole('dialog', { name: 'Summarize channel' }),
    ).not.toBeInTheDocument()
    expect(signal?.aborted).toBe(true)
  },
)
