import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { AttachmentsContext } from './attachmentsContext'
import { MessageAttachments } from './MessageAttachments'

afterEach(() => vi.unstubAllGlobals())
it('offers preview retry after a failed request', async () => {
  let offline = true
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      offline
        ? new Response('', { status: 503 })
        : new Response('image', { headers: { 'Content-Type': 'image/webp' } }),
    ),
  )
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL() {
        return 'blob:preview'
      }
      static revokeObjectURL() {}
    },
  )
  render(
    <AttachmentsContext.Provider value={{ workspaceId: 'w', channelId: 'c' }}>
      <MessageAttachments
        attachments={[
          {
            id: 'image',
            filename: 'photo.png',
            size: 100,
            content_type: 'image/png',
            has_preview: true,
          },
        ]}
      />
    </AttachmentsContext.Provider>,
  )
  const image = screen.queryByAltText('Preview of photo.png')
  if (image) fireEvent.error(image)
  const button = await screen.findByRole('button', {
    name: 'Retry preview of photo.png',
  })
  offline = false
  fireEvent.click(button)
  await waitFor(() =>
    expect(screen.getByAltText('Preview of photo.png')).toHaveAttribute(
      'src',
      'blob:preview',
    ),
  )
})

it('queues concurrent image downloads instead of racing the backend', async () => {
  const { queuedPreview } = await import('./attachmentPreviews')
  let active = 0
  let maximum = 0
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      active++
      maximum = Math.max(active, maximum)
      await Promise.resolve()
      active--
      return new Response('image', {
        headers: { 'Content-Type': 'image/webp' },
      })
    }),
  )
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL() {
        return 'blob:preview'
      }
      static revokeObjectURL() {}
    },
  )
  await Promise.all(
    [1, 2, 3, 4, 5].map((n) =>
      queuedPreview(`/preview/${n}`, new AbortController().signal),
    ),
  )
  expect(maximum).toBe(1)
})

function renderImage() {
  vi.stubGlobal(
    'URL',
    class extends URL {
      static createObjectURL() {
        return 'blob:preview'
      }
      static revokeObjectURL() {}
    },
  )
  render(
    <AttachmentsContext.Provider value={{ workspaceId: 'w', channelId: 'c' }}>
      <MessageAttachments
        attachments={[
          {
            id: 'image',
            filename: 'photo.png',
            size: 100,
            content_type: 'image/png',
            has_preview: true,
          },
        ]}
      />
    </AttachmentsContext.Provider>,
  )
}

it('downloads without leaving the app', () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('', { status: 503 })),
  )
  renderImage()
  expect(
    screen.getByRole('link', { name: 'Download photo.png' }),
  ).toHaveAttribute('download')
})

it('retries a busy preview without user action', async () => {
  let busy = true
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      if (busy) {
        busy = false
        return new Response('', { status: 429 })
      }
      return new Response('image', {
        headers: { 'Content-Type': 'image/webp' },
      })
    }),
  )
  renderImage()
  await waitFor(
    () =>
      expect(screen.getByAltText('Preview of photo.png')).toHaveAttribute(
        'src',
        'blob:preview',
      ),
    { timeout: 3000 },
  )
  expect(
    screen.queryByRole('button', { name: 'Retry preview of photo.png' }),
  ).not.toBeInTheDocument()
})
