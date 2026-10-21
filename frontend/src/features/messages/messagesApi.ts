export type Message = {
  id: string
  channel_id: string
  author_id: string
  author_name: string
  content: string
  created_at: string
}
export type MessagePage = { items: Message[]; next_before: string | null }

export class MessageRequestError extends Error {
  constructor(public status: number) {
    super('Message request failed')
  }
}

export function isMessage(value: unknown): value is Message {
  if (!value || typeof value !== 'object') return false
  const item = value as Record<string, unknown>
  return (
    [
      'id',
      'channel_id',
      'author_id',
      'author_name',
      'content',
      'created_at',
    ].every((key) => typeof item[key] === 'string') &&
    Number.isFinite(Date.parse(String(item.created_at)))
  )
}

async function request(
  workspaceId: string,
  channelId: string,
  init: RequestInit,
  before?: string,
): Promise<unknown> {
  const path = `/workspaces/${encodeURIComponent(workspaceId)}/channels/${encodeURIComponent(channelId)}/messages`
  const response = await fetch(
    before ? `${path}?before=${encodeURIComponent(before)}` : path,
    { ...init, credentials: 'same-origin', cache: 'no-store' },
  )
  if (!response.ok) throw new MessageRequestError(response.status)
  return response.json()
}

export async function listMessages(
  workspaceId: string,
  channelId: string,
  signal: AbortSignal,
  before?: string,
): Promise<MessagePage> {
  const value = (await request(
    workspaceId,
    channelId,
    { signal },
    before,
  )) as MessagePage
  if (
    !value ||
    !Array.isArray(value.items) ||
    !value.items.every(
      (item) => isMessage(item) && item.channel_id === channelId,
    ) ||
    !(value.next_before === null || typeof value.next_before === 'string')
  )
    throw new Error('Invalid message history')
  return value
}

export async function sendMessage(
  workspaceId: string,
  channelId: string,
  content: string,
  requestId: string,
  signal: AbortSignal,
): Promise<Message> {
  const value = await request(workspaceId, channelId, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ content, client_request_id: requestId }),
    signal,
  })
  if (!isMessage(value) || value.channel_id !== channelId)
    throw new Error('Invalid message response')
  return value
}
