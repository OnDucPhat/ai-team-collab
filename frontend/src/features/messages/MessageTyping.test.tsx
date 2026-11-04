import { act, render, screen, waitFor } from '@testing-library/react'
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
const setTyping = vi.fn()
vi.mock('@/lib/realtime', () => ({
  RealtimeClient: class {
    constructor(options: RealtimeOptions) {
      realtime = options
    }
    start() {}
    stop() {}
    setChannel() {}
    setTyping = setTyping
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
const fetchMock = vi.fn()
const typing = (
  type: 'typing.started' | 'typing.stopped',
  user_id: string,
  display_name?: string,
  channel_id = 'c1',
) =>
  act(() =>
    realtime.onEvent?.({
      type,
      payload: { channel_id, user_id, display_name },
    }),
  )
const indicator = () => screen.getByRole('status', { name: 'Typing activity' })

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock)
  fetchMock.mockResolvedValue(
    Response.json({ items: [message], next_before: null }),
  )
})
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  fetchMock.mockReset()
  setTyping.mockReset()
})

it('names members typing in this channel and clears them on stop or their message', async () => {
  render(<MessageThread canPost workspaceId="w1" channelId="c1" />)
  await screen.findByText('Hello team')
  expect(indicator()).toHaveTextContent('')
  typing('typing.started', 'u2', 'Grace')
  typing('typing.started', 'u3', 'Linus', 'other-channel')
  expect(indicator()).toHaveTextContent('Grace is typing…')
  typing('typing.started', 'u3', 'Linus')
  expect(indicator()).toHaveTextContent('Grace and Linus are typing…')
  typing('typing.started', 'u4', 'Ada')
  expect(indicator()).toHaveTextContent('Several people are typing…')
  typing('typing.stopped', 'u4')
  act(() =>
    realtime.onEvent?.({
      type: 'message.created',
      payload: { ...message, id: 'm2', author_id: 'u3', content: 'Done' },
    }),
  )
  expect(indicator()).toHaveTextContent('Grace is typing…')
  typing('typing.stopped', 'u2')
  expect(indicator()).toHaveTextContent('')
})

it('stops typing on loss of posting permission while preserving the draft', async () => {
  const user = userEvent.setup()
  const view = render(<MessageThread canPost workspaceId="w1" channelId="c1" />)
  await screen.findByText('Hello team')
  await user.type(screen.getByRole('textbox', { name: 'Message' }), 'Draft')
  expect(setTyping).toHaveBeenLastCalledWith(true)
  view.rerender(
    <MessageThread
      canPost={false}
      announcement
      workspaceId="w1"
      channelId="c1"
    />,
  )
  expect(setTyping).toHaveBeenLastCalledWith(false)
  expect(screen.getByRole('textbox', { name: 'Message' })).toHaveValue('Draft')
})

it('expires a typing member who stops signalling', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  render(<MessageThread canPost workspaceId="w1" channelId="c1" />)
  await screen.findByText('Hello team')
  typing('typing.started', 'u2', 'Grace')
  act(() => vi.advanceTimersByTime(5000))
  typing('typing.started', 'u2', 'Grace')
  act(() => vi.advanceTimersByTime(5000))
  expect(indicator()).toHaveTextContent('Grace is typing…')
  act(() => vi.advanceTimersByTime(1500))
  expect(indicator()).toHaveTextContent('')
})

it('ignores typing payloads without a display name', async () => {
  render(<MessageThread canPost workspaceId="w1" channelId="c1" />)
  await screen.findByText('Hello team')
  typing('typing.started', 'u2')
  expect(indicator()).toHaveTextContent('')
})

it('signals typing while drafting, throttled, and stops when cleared or sent', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
  render(<MessageThread canPost workspaceId="w1" channelId="c1" />)
  await screen.findByText('Hello team')
  const composer = screen.getByRole('textbox', { name: 'Message' })
  await user.type(composer, 'Hi')
  expect(setTyping.mock.calls).toEqual([[true]])
  await user.clear(composer)
  expect(setTyping.mock.calls).toEqual([[true], [false]])
  await user.type(composer, 'Hello')
  act(() => vi.advanceTimersByTime(3000))
  await user.type(composer, '!')
  expect(setTyping.mock.calls).toEqual([[true], [false], [true], [true]])
  fetchMock.mockResolvedValueOnce(
    Response.json({ ...message, id: 'm2', content: 'Hello!' }),
  )
  await user.click(screen.getByRole('button', { name: 'Send message' }))
  await waitFor(() => expect(composer).toHaveValue(''))
  expect(setTyping).toHaveBeenLastCalledWith(false)
})
