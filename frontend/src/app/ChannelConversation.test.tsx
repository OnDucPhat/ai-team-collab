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
) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (path: string, init?: RequestInit) => {
      if (path.endsWith('/suggest-task') && suggestion) return suggestion(init)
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

it('aborts an open suggestion when its source is deleted and ignores a late draft', async () => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '')
  }
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open')
  }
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
