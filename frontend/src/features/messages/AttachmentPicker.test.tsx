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
