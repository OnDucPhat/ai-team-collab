import { createRef } from 'react'
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { MessageComposer } from './MessageComposer'
import { AttachmentPicker } from './AttachmentPicker'
import { useAttachments } from './useAttachments'

function Composer() {
  const attachments = useAttachments('workspace', 'channel')
  return (
    <>
      <AttachmentPicker
        attachments={attachments}
        disabled={false}
        label="Message files"
      />
      <MessageComposer
        kind="Message"
        draft=""
        sending={false}
        canPost
        inputRef={createRef()}
        onDraft={() => {}}
        onSend={() => {}}
        attachments={attachments}
      />
    </>
  )
}
afterEach(() => vi.unstubAllGlobals())

it('uploads a file and enables a message without text', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            id: 'file',
            filename: 'report.pdf',
            size: 20,
            content_type: 'application/pdf',
            has_preview: false,
          }),
          { status: 201 },
        ),
    ),
  )
  render(<Composer />)
  expect(screen.getByRole('button', { name: 'Send message' })).toBeDisabled()
  fireEvent.change(screen.getByLabelText('Message files'), {
    target: {
      files: [
        new File(['%PDF-1.7\n%%EOF'], 'report.pdf', {
          type: 'application/pdf',
        }),
      ],
    },
  })
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Send message' })).toBeEnabled(),
  )
  expect(screen.getByText('report.pdf')).toBeInTheDocument()
  expect(
    screen.getByRole('button', { name: 'Remove report.pdf' }),
  ).toBeEnabled()
})

it('rejects oversized files before sending any request', async () => {
  const fetcher = vi.fn()
  vi.stubGlobal('fetch', fetcher)
  render(<Composer />)
  fireEvent.change(screen.getByLabelText('Message files'), {
    target: { files: [new File([new Uint8Array(10_000_001)], 'large.pdf')] },
  })
  expect(await screen.findByRole('alert')).toHaveTextContent('10 MB')
  expect(fetcher).not.toHaveBeenCalled()
})

it('keeps failed upload selected and supports retry', async () => {
  let offline = true
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      if (offline) throw new Error('offline')
      return new Response(
        JSON.stringify({
          id: 'file',
          filename: 'report.pdf',
          size: 20,
          content_type: 'application/pdf',
          has_preview: false,
        }),
        { status: 201 },
      )
    }),
  )
  render(<Composer />)
  fireEvent.change(screen.getByLabelText('Message files'), {
    target: { files: [new File(['test'], 'report.pdf')] },
  })
  const retry = await screen.findByRole('button', { name: 'Retry report.pdf' })
  expect(screen.getByRole('button', { name: 'Send message' })).toBeDisabled()
  offline = false
  fireEvent.click(retry)
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Send message' })).toBeEnabled(),
  )
})

const uploaded = {
  id: 'file',
  filename: 'report.pdf',
  size: 20,
  content_type: 'application/pdf',
  has_preview: false,
}

function choose(name = 'report.pdf') {
  fireEvent.change(screen.getByLabelText('Message files'), {
    target: { files: [new File(['%PDF-1.7\n%%EOF'], name)] },
  })
}

it.each([413, 422])(
  'does not offer a retry that cannot succeed after a %s rejection',
  async (status) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{}', { status })),
    )
    render(<Composer />)
    choose()
    expect(
      await screen.findByText(
        'The server cannot accept this file. Remove it and choose a supported file.',
      ),
    ).toBeVisible()
    expect(
      screen.queryByRole('button', { name: 'Retry report.pdf' }),
    ).not.toBeInTheDocument()
  },
)

it('retries a busy upload without user action', async () => {
  let busy = true
  const fetcher = vi.fn(async () => {
    if (busy) {
      busy = false
      return new Response('{}', { status: 429 })
    }
    return Response.json(uploaded, { status: 201 })
  })
  vi.stubGlobal('fetch', fetcher)
  render(<Composer />)
  choose()
  await waitFor(
    () =>
      expect(
        screen.getByRole('button', { name: 'Send message' }),
      ).toBeEnabled(),
    { timeout: 3000 },
  )
  expect(fetcher).toHaveBeenCalledTimes(2)
})

it('deletes a removed file on the server and keeps keyboard focus in the picker', async () => {
  const fetcher = vi.fn(async (_path: string, init?: RequestInit) =>
    init?.method === 'DELETE'
      ? new Response(null, { status: 204 })
      : Response.json(uploaded, { status: 201 }),
  )
  vi.stubGlobal('fetch', fetcher)
  render(<Composer />)
  choose()
  const remove = await screen.findByRole('button', {
    name: 'Remove report.pdf',
  })
  await waitFor(() => expect(remove).toBeEnabled())
  fireEvent.click(remove)
  await waitFor(() =>
    expect(fetcher).toHaveBeenCalledWith(
      '/workspaces/workspace/channels/channel/messages/attachments/file',
      expect.objectContaining({ method: 'DELETE' }),
    ),
  )
  expect(screen.getByLabelText('Message files')).toHaveFocus()
})

it('moves focus to the file row after a retry', async () => {
  let offline = true
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      if (offline) throw new Error('offline')
      return Response.json(uploaded, { status: 201 })
    }),
  )
  render(<Composer />)
  choose()
  const retry = await screen.findByRole('button', { name: 'Retry report.pdf' })
  offline = false
  fireEvent.click(retry)
  expect(screen.getByRole('listitem')).toHaveFocus()
})

it('deletes ready drafts when the composer closes', async () => {
  const fetcher = vi.fn(async (_path: string, init?: RequestInit) =>
    init?.method === 'DELETE'
      ? new Response(null, { status: 204 })
      : Response.json(uploaded, { status: 201 }),
  )
  vi.stubGlobal('fetch', fetcher)
  const view = render(<Composer />)
  choose()
  await waitFor(() =>
    expect(screen.getByRole('button', { name: 'Send message' })).toBeEnabled(),
  )
  view.unmount()
  expect(fetcher).toHaveBeenCalledWith(
    '/workspaces/workspace/channels/channel/messages/attachments/file',
    expect.objectContaining({ method: 'DELETE', keepalive: true }),
  )
})

it.each([409, 502])(
  'asks for a new selection after an unconfirmed provider upload (%s)',
  async (status) => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{}', { status })),
    )
    render(<Composer />)
    choose()
    expect(
      await screen.findByText(
        'Upload outcome is pending. Remove this file and choose it again.',
      ),
    ).toBeVisible()
    expect(
      screen.queryByRole('button', { name: 'Retry report.pdf' }),
    ).not.toBeInTheDocument()
  },
)
