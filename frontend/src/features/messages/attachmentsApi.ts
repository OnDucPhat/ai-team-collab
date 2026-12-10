import { MessageRequestError } from './messagesApi'

export type Attachment = {
  id: string
  filename: string
  content_type: string
  size: number
  has_preview: boolean
}
export const maxFileSize = 10_000_000
export const maxAttachments = 5
export const unavailableFile =
  'A file in this draft is no longer available. Remove it and attach it again.'
export const acceptedFiles =
  '.jpg,.jpeg,.png,.webp,.pdf,.doc,.docx,.xls,.xlsx,.zip'

export function isAttachment(value: unknown): value is Attachment {
  if (!value || typeof value !== 'object') return false
  const item = value as Record<string, unknown>
  return (
    typeof item.id === 'string' &&
    typeof item.filename === 'string' &&
    typeof item.content_type === 'string' &&
    typeof item.has_preview === 'boolean' &&
    Number.isInteger(item.size) &&
    Number(item.size) > 0 &&
    Number(item.size) <= maxFileSize
  )
}

export function attachmentPath(
  workspaceId: string,
  channelId: string,
  id?: string,
) {
  const base = `/workspaces/${encodeURIComponent(workspaceId)}/channels/${encodeURIComponent(channelId)}/messages/attachments`
  return id ? `${base}/${encodeURIComponent(id)}` : base
}

export async function uploadAttachment(
  workspaceId: string,
  channelId: string,
  file: File,
  requestId: string,
  signal: AbortSignal,
): Promise<Attachment> {
  const form = new FormData()
  form.append('file', file)
  form.append('upload_request_id', requestId)
  const response = await fetch(attachmentPath(workspaceId, channelId), {
    method: 'POST',
    body: form,
    signal,
    credentials: 'same-origin',
    cache: 'no-store',
  })
  if (!response.ok) throw new MessageRequestError(response.status)
  const value: unknown = await response.json()
  if (!isAttachment(value)) throw new Error('Invalid file upload response')
  return value
}

export async function removeAttachment(
  workspaceId: string,
  channelId: string,
  id: string,
  signal?: AbortSignal,
) {
  const response = await fetch(attachmentPath(workspaceId, channelId, id), {
    method: 'DELETE',
    signal,
    keepalive: !signal,
    credentials: 'same-origin',
    cache: 'no-store',
  })
  if (!response.ok && response.status !== 404)
    throw new MessageRequestError(response.status)
}
