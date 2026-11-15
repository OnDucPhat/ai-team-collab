import { act, render, screen, waitFor, within } from '@testing-library/react'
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

const mine = {
  id: 'm1',
  channel_id: 'c1',
  author_id: 'me',
  author_name: 'Ada',
  content: 'Hello team',
  created_at: '2026-10-19T01:00:00Z',
  edited_at: null,
  deleted_at: null,
  reply_count: 0,
}
const theirs = {
  ...mine,
  id: 'm2',
  author_id: 'other',
  author_name: 'Grace',
  content: 'Their note',
  created_at: '2026-10-19T02:00:00Z',
}
const page = (items: object[]) => Response.json({ items, next_before: null })
const fetchMock = vi.fn()
const base = '/workspaces/w1/channels/c1/messages'

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock)
  fetchMock.mockResolvedValue(page([mine, theirs]))
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  fetchMock.mockReset()
})

function show(props: Partial<Parameters<typeof MessageThread>[0]> = {}) {
  return render(
    <MessageThread
      workspaceId="w1"
      channelId="c1"
      canPost
      currentUserId="me"
      {...props}
    />,
  )
}

function article(text: string) {
  return screen.getByText(text).closest('article') as HTMLElement
}

function requests(method: string) {
  return fetchMock.mock.calls.filter(([, init]) => init?.method === method)
}

it('offers edit and delete only on your own messages', async () => {
  show()
  await screen.findByText('Hello team')
  expect(
    within(article('Hello team')).getByRole('button', { name: 'Edit message' }),
  ).toBeVisible()
  expect(
    within(article('Hello team')).getByRole('button', {
      name: 'Delete message',
    }),
  ).toBeVisible()
  expect(
    within(article('Their note')).queryByRole('button', {
      name: /Edit|Delete/,
    }),
  ).not.toBeInTheDocument()
})

it('shows no message controls before the signed-in user is known', async () => {
  show({ currentUserId: null })
  await screen.findByText('Hello team')
  expect(
    screen.queryByRole('button', { name: 'Edit message' }),
  ).not.toBeInTheDocument()
  expect(
    screen.queryByRole('button', { name: 'Delete message' }),
  ).not.toBeInTheDocument()
})

it('edits your message and marks it as edited', async () => {
  const user = userEvent.setup()
  show()
  await screen.findByText('Hello team')
  await user.click(screen.getByRole('button', { name: 'Edit message' }))
  const editor = screen.getByRole('textbox', { name: 'Edit message' })
  expect(editor).toHaveValue('Hello team')
  expect(editor).toHaveFocus()
  await user.clear(editor)
  await user.type(editor, 'Hello{Shift>}{Enter}{/Shift}everyone')
  fetchMock.mockResolvedValueOnce(
    Response.json({
      ...mine,
      content: 'Hello\neveryone',
      edited_at: '2026-10-19T03:00:00Z',
    }),
  )
  await user.click(screen.getByRole('button', { name: 'Save changes' }))
  expect(await screen.findByText(/Hello\s+everyone/)).toBeVisible()
  expect(screen.getByText('(edited)')).toBeVisible()
  expect(
    screen.queryByRole('textbox', { name: 'Edit message' }),
  ).not.toBeInTheDocument()
  const [[path, init]] = requests('PATCH')
  expect(path).toBe(`${base}/m1`)
  expect(JSON.parse(init.body)).toEqual({ content: 'Hello\neveryone' })
})

it('cancels an edit with Escape without saving', async () => {
  const user = userEvent.setup()
  show()
  await screen.findByText('Hello team')
  await user.click(screen.getByRole('button', { name: 'Edit message' }))
  await user.type(
    screen.getByRole('textbox', { name: 'Edit message' }),
    ' changed',
  )
  await user.keyboard('{Escape}')
  expect(screen.getByText('Hello team')).toBeVisible()
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Edit message' })).toHaveFocus(),
  )
  expect(requests('PATCH')).toHaveLength(0)
})

it('keeps the editor open with a reason when an edit is refused', async () => {
  const user = userEvent.setup()
  show()
  await screen.findByText('Hello team')
  await user.click(screen.getByRole('button', { name: 'Edit message' }))
  await user.type(screen.getByRole('textbox', { name: 'Edit message' }), '!')
  fetchMock.mockResolvedValueOnce(Response.json({}, { status: 403 }))
  await user.click(screen.getByRole('button', { name: 'Save changes' }))
  expect(await screen.findByRole('alert')).toHaveTextContent(
    'You can no longer edit this message.',
  )
  expect(screen.getByRole('textbox', { name: 'Edit message' })).toHaveValue(
    'Hello team!',
  )
})

it('deletes your message after you confirm', async () => {
  const user = userEvent.setup()
  show()
  await screen.findByText('Hello team')
  await user.click(screen.getByRole('button', { name: 'Delete message' }))
  const confirm = screen.getByRole('group', { name: 'Confirm deletion' })
  expect(requests('DELETE')).toHaveLength(0)
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }))
  await user.click(within(confirm).getByRole('button', { name: 'Delete' }))
  await waitFor(() =>
    expect(screen.queryByText('Hello team')).not.toBeInTheDocument(),
  )
  expect(screen.getByText('Their note')).toBeVisible()
  const [[path]] = requests('DELETE')
  expect(path).toBe(`${base}/m1`)
})

it('keeps a placeholder when the deleted message has replies', async () => {
  const user = userEvent.setup()
  fetchMock.mockResolvedValue(page([{ ...mine, reply_count: 2 }]))
  show()
  await screen.findByText('Hello team')
  await user.click(screen.getByRole('button', { name: 'Delete message' }))
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }))
  await user.click(screen.getByRole('button', { name: 'Delete' }))
  expect(await screen.findByText('This message was deleted.')).toBeVisible()
  expect(screen.queryByText('Hello team')).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: '2 replies' })).toBeVisible()
  expect(
    screen.queryByRole('button', { name: 'Edit message' }),
  ).not.toBeInTheDocument()
})

it('applies edits and deletions from other sessions live', async () => {
  show()
  await screen.findByText('Their note')
  act(() =>
    realtime.onEvent?.({
      type: 'message.updated',
      payload: {
        ...theirs,
        content: 'Their fixed note',
        edited_at: '2026-10-19T03:00:00Z',
      },
    }),
  )
  expect(screen.getByText('Their fixed note')).toBeVisible()
  expect(screen.getByText('(edited)')).toBeVisible()
  act(() =>
    realtime.onEvent?.({
      type: 'message.deleted',
      payload: { id: 'm2', parent_message_id: null, channel_id: 'c1' },
    }),
  )
  expect(screen.queryByText('Their fixed note')).not.toBeInTheDocument()
  expect(screen.getByText('Hello team')).toBeVisible()
})

it('lowers the reply count after a reply is deleted', async () => {
  fetchMock.mockResolvedValue(page([{ ...theirs, reply_count: 2 }]))
  show()
  await screen.findByRole('button', { name: '2 replies' })
  act(() => {
    realtime.onEvent?.({
      type: 'message.deleted',
      payload: { id: 'r1', parent_message_id: 'm2', channel_id: 'c1' },
    })
    realtime.onEvent?.({
      type: 'message.thread_updated',
      payload: { ...theirs, reply_count: 1 },
    })
  })
  expect(screen.getByRole('button', { name: '1 reply' })).toBeVisible()
})

it('edits and deletes your own reply in the thread panel', async () => {
  const user = userEvent.setup()
  fetchMock.mockResolvedValue(page([{ ...theirs, reply_count: 1 }]))
  show()
  const reply = {
    ...mine,
    id: 'r1',
    parent_message_id: 'm2',
    content: 'My reply',
  }
  fetchMock.mockResolvedValueOnce(
    Response.json({
      items: [reply],
      next_before: null,
      parent: { ...theirs, reply_count: 1 },
    }),
  )
  await user.click(await screen.findByRole('button', { name: '1 reply' }))
  const panel = screen.getByRole('dialog', { name: 'Thread replies' })
  await within(panel).findByText('My reply')
  await user.click(within(panel).getByRole('button', { name: 'Edit message' }))
  await user.type(
    within(panel).getByRole('textbox', { name: 'Edit message' }),
    ' again',
  )
  fetchMock.mockResolvedValueOnce(
    Response.json({
      ...reply,
      content: 'My reply again',
      edited_at: '2026-10-19T03:00:00Z',
    }),
  )
  await user.keyboard('{Enter}')
  expect(await within(panel).findByText('My reply again')).toBeVisible()
  expect(screen.getByRole('dialog', { name: 'Thread replies' })).toBeVisible()
  await user.click(
    within(panel).getByRole('button', { name: 'Delete message' }),
  )
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }))
  fetchMock.mockResolvedValueOnce(
    Response.json({
      items: [],
      next_before: null,
      parent: { ...theirs, reply_count: 0 },
    }),
  )
  await user.click(within(panel).getByRole('button', { name: 'Delete' }))
  expect(await within(panel).findByText('No replies yet.')).toBeVisible()
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Reply' })).toBeVisible(),
  )
  expect(requests('DELETE')[0][0]).toBe(`${base}/r1`)
})

it('blocks new replies under a deleted message', async () => {
  const user = userEvent.setup()
  const placeholder = {
    ...theirs,
    content: '',
    deleted_at: '2026-10-19T03:00:00Z',
    reply_count: 1,
  }
  fetchMock.mockResolvedValue(page([placeholder]))
  show()
  await screen.findByText('This message was deleted.')
  fetchMock.mockResolvedValueOnce(
    Response.json({ items: [], next_before: null, parent: placeholder }),
  )
  await user.click(screen.getByRole('button', { name: '1 reply' }))
  expect(await screen.findByRole('textbox', { name: 'Reply' })).toBeDisabled()
  expect(
    screen.getByText('This message was deleted, so it cannot get new replies.'),
  ).toBeVisible()
})

const report = {
  id: 'f1',
  filename: 'report.pdf',
  size: 100,
  content_type: 'application/pdf',
  has_preview: false,
}

it('lets you clear the text of a message only when it has files', async () => {
  const user = userEvent.setup()
  const withFile = {
    ...mine,
    id: 'm3',
    content: 'Report attached',
    attachments: [report],
  }
  fetchMock.mockResolvedValue(page([mine, withFile]))
  show()
  await screen.findByText('Report attached')
  await user.click(
    within(article('Hello team')).getByRole('button', { name: 'Edit message' }),
  )
  await user.clear(screen.getByRole('textbox', { name: 'Edit message' }))
  expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled()
  await user.keyboard('{Escape}')

  await user.click(
    within(article('Report attached')).getByRole('button', {
      name: 'Edit message',
    }),
  )
  await user.clear(screen.getByRole('textbox', { name: 'Edit message' }))
  fetchMock.mockResolvedValueOnce(
    Response.json({
      ...withFile,
      content: '',
      edited_at: '2026-10-19T03:00:00Z',
    }),
  )
  await user.click(screen.getByRole('button', { name: 'Save changes' }))
  await waitFor(() =>
    expect(
      screen.queryByRole('textbox', { name: 'Edit message' }),
    ).not.toBeInTheDocument(),
  )
  const [[path, init]] = requests('PATCH')
  expect(path).toBe(`${base}/m3`)
  expect(JSON.parse(init.body)).toEqual({ content: '' })
  expect(
    screen.getByRole('link', { name: 'Download report.pdf' }),
  ).toBeVisible()
})

it('hides the files of a deleted message', async () => {
  const user = userEvent.setup()
  fetchMock.mockResolvedValue(
    page([{ ...mine, reply_count: 1, attachments: [report] }]),
  )
  show()
  expect(
    await screen.findByRole('link', { name: 'Download report.pdf' }),
  ).toBeVisible()
  await user.click(screen.getByRole('button', { name: 'Delete message' }))
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }))
  await user.click(screen.getByRole('button', { name: 'Delete' }))
  expect(await screen.findByText('This message was deleted.')).toBeVisible()
  expect(
    screen.queryByRole('link', { name: 'Download report.pdf' }),
  ).not.toBeInTheDocument()
})
