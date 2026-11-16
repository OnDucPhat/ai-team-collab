import { act, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { RealtimeEvent, RealtimeOptions } from '@/lib/realtime'
import { MessageThread } from './MessageThread'

let realtime: RealtimeOptions
vi.mock('./reactionsApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./reactionsApi')>()),
  listReactions: async (_workspace: string, _channel: string, ids: string[]) =>
    ids.map((message_id) => ({ message_id, reactions: [] })),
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

const hello = {
  id: 'm1',
  channel_id: 'c1',
  author_id: 'other',
  author_name: 'Grace',
  content: 'Hello team',
  created_at: '2026-10-19T01:00:00Z',
  edited_at: null,
  deleted_at: null,
  reply_count: 0,
}
const launch = {
  ...hello,
  id: 'm2',
  content: 'Launch secret',
  created_at: '2026-10-19T02:00:00Z',
}
const live = {
  ...hello,
  id: 'm3',
  content: 'Live secret',
  created_at: '2026-10-19T03:00:00Z',
}
const older = {
  ...hello,
  id: 'm0',
  content: 'Earlier note',
  created_at: '2026-10-18T23:00:00Z',
}
const reply = {
  ...hello,
  id: 'r1',
  content: 'Reply secret',
  parent_message_id: 'm2',
  created_at: '2026-10-19T04:00:00Z',
}

const page = (items: object[], next_before: string | null = null) =>
  Response.json({ items, next_before })
const fetchMock = vi.fn()

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock)
  fetchMock.mockImplementation(async () => page([hello]))
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  fetchMock.mockReset()
})

function show() {
  return render(<MessageThread workspaceId="w1" channelId="c1" canPost />)
}

function emit(event: RealtimeEvent) {
  act(() => realtime.onEvent?.(event))
}

function deleted(id: string, parent_message_id: string | null = null) {
  return {
    type: 'message.deleted',
    payload: { id, parent_message_id, channel_id: 'c1' },
  }
}

function deferred() {
  let finish!: (response: Response) => void
  const response = new Promise<Response>((resolve) => {
    finish = resolve
  })
  return { response, finish: (value: Response) => finish(value) }
}

async function searchFor(
  user: ReturnType<typeof userEvent.setup>,
  text: string,
) {
  await user.type(
    screen.getByRole('searchbox', { name: 'Search this channel' }),
    text,
  )
  await user.click(screen.getByRole('button', { name: 'Search messages' }))
  return screen.findByLabelText('Search results')
}

it('removes a deleted message from open search results', async () => {
  const user = userEvent.setup()
  fetchMock.mockResolvedValueOnce(page([hello, launch]))
  fetchMock.mockResolvedValueOnce(page([launch]))
  show()
  await screen.findByText('Launch secret')
  const results = await searchFor(user, 'Launch')
  expect(within(results).getByText('Launch secret')).toBeVisible()
  emit(deleted('m2'))
  expect(screen.queryByText('Launch secret')).not.toBeInTheDocument()
  expect(await screen.findByText('No matching messages.')).toBeVisible()
})

it('shows an edited search result with the new text and no stale highlight', async () => {
  const user = userEvent.setup()
  fetchMock.mockResolvedValueOnce(page([hello]))
  fetchMock.mockResolvedValueOnce(page([{ ...launch, highlights: [[0, 6]] }]))
  show()
  await screen.findByText('Hello team')
  const results = await searchFor(user, 'Launch')
  expect(
    within(results).getByText('Launch', { selector: 'mark' }),
  ).toBeVisible()
  emit({
    type: 'message.updated',
    payload: {
      ...launch,
      content: 'Release secret',
      edited_at: '2026-10-19T03:00:00Z',
    },
  })
  expect(within(results).getByText('Release secret')).toBeVisible()
  expect(
    within(results).queryByText('Launch', { selector: 'mark' }),
  ).not.toBeInTheDocument()
  expect(within(results).queryByText('Launch secret')).not.toBeInTheDocument()
})

it('does not restore a message deleted while older history loads', async () => {
  fetchMock.mockResolvedValueOnce(page([hello], 'm1'))
  show()
  await screen.findByText('Hello team')
  const pending = deferred()
  fetchMock.mockImplementationOnce(() => pending.response)
  act(() => {
    screen.getByRole('button', { name: 'Load older messages' }).click()
  })
  emit({ type: 'message.created', payload: live })
  emit(deleted('m3'))
  await act(async () => pending.finish(page([older])))
  expect(screen.getByText('Earlier note')).toBeVisible()
  expect(screen.queryByText('Live secret')).not.toBeInTheDocument()
})

it('keeps a message deleted during a refresh out of the page that refresh read', async () => {
  const user = userEvent.setup()
  fetchMock.mockResolvedValueOnce(page([hello, launch]))
  show()
  await screen.findByText('Launch secret')
  const pending = deferred()
  fetchMock.mockImplementationOnce(() => pending.response)
  await user.click(screen.getByRole('button', { name: 'Refresh messages' }))
  emit(deleted('m2'))
  await act(async () => pending.finish(page([hello, launch])))
  expect(screen.getByText('Hello team')).toBeVisible()
  expect(screen.queryByText('Launch secret')).not.toBeInTheDocument()
})

it('does not restore a message created and deleted while a refresh is in flight', async () => {
  const user = userEvent.setup()
  fetchMock.mockResolvedValueOnce(page([hello]))
  show()
  await screen.findByText('Hello team')
  const pending = deferred()
  fetchMock.mockImplementationOnce(() => pending.response)
  await user.click(screen.getByRole('button', { name: 'Refresh messages' }))
  emit({ type: 'message.created', payload: live })
  emit(deleted('m3'))
  await act(async () => pending.finish(page([hello])))
  expect(screen.getByText('Hello team')).toBeVisible()
  expect(screen.queryByText('Live secret')).not.toBeInTheDocument()
})

it('does not show a deleted search hit that a later results page still carries', async () => {
  const user = userEvent.setup()
  fetchMock.mockResolvedValueOnce(page([hello]))
  show()
  await screen.findByText('Hello team')
  fetchMock.mockResolvedValueOnce(page([launch], 'm2'))
  await searchFor(user, 'Launch')
  emit(deleted('m2'))
  fetchMock.mockResolvedValueOnce(page([launch]))
  await user.click(screen.getByRole('button', { name: 'More matches' }))
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3))
  expect(screen.queryByText('Launch secret')).not.toBeInTheDocument()
  expect(await screen.findByText('No matching messages.')).toBeVisible()
})

it('keeps a deleted root placeholder while replies remain, even from a stale page', async () => {
  const user = userEvent.setup()
  const parent = { ...launch, reply_count: 2 }
  fetchMock.mockResolvedValueOnce(page([hello, parent]))
  show()
  await screen.findByRole('button', { name: '2 replies' })
  const pending = deferred()
  fetchMock.mockImplementationOnce(() => pending.response)
  await user.click(screen.getByRole('button', { name: 'Refresh messages' }))
  emit(deleted('m2'))
  await act(async () => pending.finish(page([hello, parent])))
  expect(screen.queryByText('Launch secret')).not.toBeInTheDocument()
  expect(screen.getByText('This message was deleted.')).toBeVisible()
  expect(screen.getByRole('button', { name: '2 replies' })).toBeVisible()
})

it('keeps an edit that lands while older history loads', async () => {
  fetchMock.mockResolvedValueOnce(page([hello], 'm1'))
  show()
  await screen.findByText('Hello team')
  const pending = deferred()
  fetchMock.mockImplementationOnce(() => pending.response)
  act(() => {
    screen.getByRole('button', { name: 'Load older messages' }).click()
  })
  emit({
    type: 'message.updated',
    payload: {
      ...hello,
      content: 'Hello edited',
      edited_at: '2026-10-19T03:00:00Z',
    },
  })
  await act(async () => pending.finish(page([older, hello])))
  expect(screen.getByText('Hello edited')).toBeVisible()
  expect(screen.queryByText('Hello team')).not.toBeInTheDocument()
})

it('does not show a message whose create event arrives after its deletion', async () => {
  fetchMock.mockResolvedValueOnce(page([hello]))
  show()
  await screen.findByText('Hello team')
  emit(deleted('m2'))
  emit({ type: 'message.created', payload: launch })
  expect(screen.queryByText('Launch secret')).not.toBeInTheDocument()
  expect(screen.getByText('Hello team')).toBeVisible()
})

it('keeps a deleted parent placeholder in an open thread while its replies remain', async () => {
  const user = userEvent.setup()
  const parent = { ...launch, reply_count: 1 }
  fetchMock.mockResolvedValueOnce(page([parent]))
  show()
  const opened = await screen.findByRole('button', { name: '1 reply' })
  fetchMock.mockResolvedValueOnce(
    Response.json({ items: [reply], next_before: null, parent }),
  )
  await user.click(opened)
  const panel = await screen.findByRole('dialog', { name: 'Thread replies' })
  await within(panel).findByText('Reply secret')
  emit(deleted('m2'))
  expect(within(panel).queryByText('Launch secret')).not.toBeInTheDocument()
  expect(within(panel).getByText('This message was deleted.')).toBeVisible()
  expect(within(panel).getByText('Reply secret')).toBeVisible()
  expect(within(panel).getByRole('textbox', { name: 'Reply' })).toBeDisabled()
})

it('returns to latest messages with a notice when the opened result was deleted', async () => {
  const user = userEvent.setup()
  fetchMock.mockResolvedValueOnce(page([hello]))
  show()
  await screen.findByText('Hello team')
  fetchMock.mockResolvedValueOnce(page([launch]))
  const results = await searchFor(user, 'Launch')
  fetchMock.mockResolvedValueOnce(new Response('', { status: 404 }))
  fetchMock.mockResolvedValueOnce(page([hello]))
  await user.click(
    within(results).getByRole('button', { name: 'Open message' }),
  )
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'That message is no longer available.',
  )
  expect(screen.getByText('Hello team')).toBeVisible()
  expect(
    screen.queryByText(/no longer available\. Refresh messages/),
  ).not.toBeInTheDocument()
  expect(screen.getByRole('textbox', { name: 'Message' })).toBeEnabled()
})

it('keeps the conversation open when the reply being viewed in context is deleted', async () => {
  const user = userEvent.setup()
  const parent = { ...launch, reply_count: 1 }
  fetchMock.mockResolvedValueOnce(page([hello, parent]))
  show()
  await screen.findByText('Hello team')
  fetchMock.mockResolvedValueOnce(page([reply]))
  const results = await searchFor(user, 'Reply')
  fetchMock.mockResolvedValueOnce(
    Response.json({ items: [reply], next_before: null, parent }),
  )
  fetchMock.mockResolvedValueOnce(
    Response.json({ items: [reply], next_before: null, parent }),
  )
  await user.click(
    within(results).getByRole('button', { name: 'Open message reply' }),
  )
  const panel = await screen.findByRole('dialog', { name: 'Thread replies' })
  await within(panel).findByText('Reply secret')
  fetchMock.mockResolvedValueOnce(new Response('', { status: 404 }))
  fetchMock.mockResolvedValueOnce(
    Response.json({ items: [], next_before: null, parent }),
  )
  emit(deleted('r1', 'm2'))
  expect(await within(panel).findByText('No replies yet.')).toBeVisible()
  expect(within(panel).queryByText('Reply secret')).not.toBeInTheDocument()
  expect(
    screen.queryByText(/no longer available\. Refresh messages/),
  ).not.toBeInTheDocument()
  expect(screen.getByRole('textbox', { name: 'Message' })).toBeEnabled()
})
