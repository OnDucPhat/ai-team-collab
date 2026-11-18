import { createRef, useState } from 'react'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, expect, it, vi } from 'vitest'
import { MessageComposer } from './MessageComposer'
import { MessageItem } from './MessageItem'
import { isMessage } from './messagesApi'

afterEach(() => vi.unstubAllGlobals())

it('selects a member with the keyboard and sends Unicode character ranges', async () => {
  const user = userEvent.setup()
  const send = vi.fn()
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({
      ok: true,
      json: async () => [{ id: 'carol', display_name: 'Carol' }],
    }),
  )
  function Composer() {
    const [draft, setDraft] = useState('👋 ')
    return (
      <MessageComposer
        kind="Message"
        workspaceId="workspace"
        channelId="channel"
        draft={draft}
        onDraft={setDraft}
        sending={false}
        canPost
        inputRef={createRef<HTMLTextAreaElement>()}
        onSend={send}
      />
    )
  }
  render(<Composer />)
  const input = screen.getByRole('textbox', { name: 'Message' })
  await user.click(input)
  await user.keyboard('{End}@Car')
  expect(await screen.findByRole('option', { name: '@Carol' })).toBeVisible()
  await user.keyboard('{Enter}')
  expect(input).toHaveValue('👋 @Carol ')
  expect(send).not.toHaveBeenCalled()
  await user.keyboard('hello{Enter}')
  expect(send).toHaveBeenCalledWith([{ user_id: 'carol', start: 2, end: 8 }])
})

it('removes mention identity when its text is edited and keeps plain @ text as text', async () => {
  const user = userEvent.setup()
  const send = vi.fn()
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue({
      ok: true,
      json: async () => [{ id: 'carol', display_name: 'Carol' }],
    }),
  )
  function Composer() {
    const [draft, setDraft] = useState('')
    return (
      <MessageComposer
        kind="Reply"
        workspaceId="w"
        channelId="c"
        draft={draft}
        onDraft={setDraft}
        sending={false}
        canPost
        inputRef={createRef<HTMLTextAreaElement>()}
        onSend={send}
      />
    )
  }
  render(<Composer />)
  const input = screen.getByRole('textbox', { name: 'Reply' })
  await user.type(input, '@Car')
  await user.click(await screen.findByRole('option', { name: '@Carol' }))
  await user.keyboard('{ArrowLeft}{Backspace}')
  await user.click(screen.getByRole('button', { name: 'Send reply' }))
  expect(send).toHaveBeenCalledWith([])
})

function renderComposer(kind: 'Message' | 'Reply') {
  const send = vi.fn()
  function Composer() {
    const [draft, setDraft] = useState('')
    return (
      <MessageComposer
        kind={kind}
        workspaceId="w"
        channelId="c"
        draft={draft}
        onDraft={setDraft}
        sending={false}
        canPost
        inputRef={createRef<HTMLTextAreaElement>()}
        onSend={send}
      />
    )
  }
  render(<Composer />)
  return send
}

it.each(['Message', 'Reply'] as const)(
  'sends a %s on Enter when @ matches nobody',
  async (kind) => {
    const user = userEvent.setup()
    const send = renderComposer(kind)
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => [],
      }),
    )
    const input = screen.getByRole('textbox', { name: kind })
    await user.click(input)
    await user.keyboard('QA62 hello @qa47-tester2')
    expect(
      await screen.findByText('No matching channel members.'),
    ).toBeVisible()
    await user.keyboard('{Enter}')
    expect(send).toHaveBeenCalledWith([])
    await waitFor(() =>
      expect(screen.queryByRole('listbox')).not.toBeInTheDocument(),
    )
  },
)

it.each(['Message', 'Reply'] as const)(
  'sends a %s on Enter while mention suggestions are loading',
  async (kind) => {
    const user = userEvent.setup()
    const send = renderComposer(kind)
    vi.stubGlobal('fetch', vi.fn().mockReturnValue(new Promise(() => {})))
    const input = screen.getByRole('textbox', { name: kind })
    await user.click(input)
    await user.keyboard('@')
    expect(await screen.findByText('Loading members…')).toBeVisible()
    await user.keyboard('{Enter}')
    expect(send).toHaveBeenCalledWith([])
  },
)

it.each([
  ['Message', false],
  ['Message', true],
  ['Reply', false],
  ['Reply', true],
] as const)(
  'inserts a newline in %s with no active mention (loading=%s)',
  async (kind, loading) => {
    const user = userEvent.setup()
    const send = renderComposer(kind)
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockReturnValue(
          loading ? new Promise(() => {}) : Promise.resolve(Response.json([])),
        ),
    )
    const input = screen.getByRole('textbox', { name: kind })
    await user.type(input, '@nobody')
    await screen.findByText(
      loading ? 'Loading members…' : 'No matching channel members.',
    )

    await user.keyboard('{Shift>}{Enter}{/Shift}next line')

    expect(input).toHaveValue('@nobody\nnext line')
    expect(send).not.toHaveBeenCalled()
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument()
  },
)

it.each(['Message', 'Reply'] as const)(
  'inserts a highlighted %s mention on Enter without sending',
  async (kind) => {
    const user = userEvent.setup()
    const send = renderComposer(kind)
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => [{ id: 'carol', display_name: 'Carol' }],
      }),
    )
    const input = screen.getByRole('textbox', { name: kind })
    await user.click(input)
    await user.keyboard('@Car')
    expect(await screen.findByRole('option', { name: '@Carol' })).toBeVisible()
    await user.keyboard('{Enter}')
    expect(input).toHaveValue('@Carol ')
    expect(send).not.toHaveBeenCalled()
  },
)

it('supports escape, empty results and candidate errors without submitting', async () => {
  const user = userEvent.setup()
  const send = vi.fn()
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
  function Composer() {
    const [draft, setDraft] = useState('')
    return (
      <MessageComposer
        kind="Message"
        workspaceId="w"
        channelId="c"
        draft={draft}
        onDraft={setDraft}
        sending={false}
        canPost
        inputRef={createRef<HTMLTextAreaElement>()}
        onSend={send}
      />
    )
  }
  render(<Composer />)
  await user.type(screen.getByRole('textbox', { name: 'Message' }), '@')
  expect(
    await screen.findByText('Could not load members. Type @ again to retry.'),
  ).toBeVisible()
  await user.keyboard('{Escape}')
  await waitFor(() =>
    expect(screen.queryByRole('listbox')).not.toBeInTheDocument(),
  )
  expect(send).not.toHaveBeenCalled()
})

it('does not highlight @text after mention ranges are dropped on edit', () => {
  render(
    <MessageItem
      message={{
        id: 'm',
        channel_id: 'c',
        author_id: 'a',
        author_name: 'Alice',
        content: 'Hey @Carol',
        created_at: '2026-11-05T00:00:00Z',
        mentions: [],
      }}
    />,
  )
  expect(screen.getByText('Hey @Carol')).toBeVisible()
  expect(
    screen.queryByText('@Carol', { exact: false }),
  ).not.toHaveAccessibleDescription('Mentioned member')
})

it('accepts a deleted message even when leftover mention ranges outrun empty content', () => {
  expect(
    isMessage({
      id: 'm',
      channel_id: 'c',
      author_id: 'a',
      author_name: 'Alice',
      content: '',
      created_at: '2026-11-05T00:00:00Z',
      deleted_at: '2026-11-15T00:00:00Z',
      mentions: [{ user_id: 'carol', start: 0, end: 6 }],
    }),
  ).toBe(true)
  expect(
    isMessage({
      id: 'm',
      channel_id: 'c',
      author_id: 'a',
      author_name: 'Alice',
      content: '',
      created_at: '2026-11-05T00:00:00Z',
      deleted_at: '2026-11-15T00:00:00Z',
      mentions: [],
    }),
  ).toBe(true)
  expect(
    isMessage({
      id: 'm',
      channel_id: 'c',
      author_id: 'a',
      author_name: 'Alice',
      content: 'Hi',
      created_at: '2026-11-05T00:00:00Z',
      mentions: [{ user_id: 'carol', start: 0, end: 6 }],
    }),
  ).toBe(false)
})

it('renders a mention as readable text after a non-BMP character', () => {
  render(
    <MessageItem
      message={{
        id: 'm',
        channel_id: 'c',
        author_id: 'a',
        author_name: 'Alice',
        content: '👋 @Carol hello',
        created_at: '2026-11-05T00:00:00Z',
        mentions: [{ user_id: 'carol', start: 2, end: 8 }],
      }}
    />,
  )
  expect(screen.getByText('@Carol')).toBeVisible()
  expect(screen.getByText('@Carol')).toHaveAccessibleDescription(
    'Mentioned member',
  )
})
