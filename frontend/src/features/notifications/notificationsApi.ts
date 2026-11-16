export type MentionNotification = {
  id: string
  message_id: string
  channel_id: string
  channel_name: string
  conversation_type?: 'direct' | 'group' | null
  parent_message_id: string | null
  author_name: string
  content: string
  created_at: string
  read_at: string | null
}
export type NotificationPage = {
  items: MentionNotification[]
  next_before: string | null
  unread_count: number
}

export class NotificationRequestError extends Error {
  constructor(public status: number) {
    super('Notification request failed')
  }
}
function isNotification(value: unknown): value is MentionNotification {
  if (!value || typeof value !== 'object') return false
  const item = value as Record<string, unknown>
  return (
    [
      'id',
      'message_id',
      'channel_id',
      'channel_name',
      'author_name',
      'content',
      'created_at',
    ].every((key) => typeof item[key] === 'string') &&
    Number.isFinite(Date.parse(String(item.created_at))) &&
    (item.parent_message_id === null ||
      typeof item.parent_message_id === 'string') &&
    (item.conversation_type === undefined ||
      item.conversation_type === null ||
      item.conversation_type === 'direct' ||
      item.conversation_type === 'group') &&
    (item.read_at === null ||
      (typeof item.read_at === 'string' &&
        Number.isFinite(Date.parse(item.read_at))))
  )
}
async function request(
  workspaceId: string,
  suffix: string,
  signal: AbortSignal,
  method = 'GET',
): Promise<unknown> {
  const result = await fetch(
    `/workspaces/${encodeURIComponent(workspaceId)}/notifications${suffix}`,
    {
      method,
      signal,
      credentials: 'same-origin',
      cache: 'no-store',
    },
  )
  if (!result.ok) throw new NotificationRequestError(result.status)
  return result.json()
}
export async function listNotifications(
  workspaceId: string,
  signal: AbortSignal,
  before?: string,
): Promise<NotificationPage> {
  const value = (await request(
    workspaceId,
    before ? `?before=${encodeURIComponent(before)}` : '',
    signal,
  )) as NotificationPage
  if (
    !value ||
    !Array.isArray(value.items) ||
    !value.items.every(isNotification) ||
    !(value.next_before === null || typeof value.next_before === 'string') ||
    !Number.isInteger(value.unread_count) ||
    value.unread_count < 0
  )
    throw new Error('Invalid notifications')
  return value
}
export async function markNotificationRead(
  workspaceId: string,
  id: string,
  signal: AbortSignal,
): Promise<MentionNotification> {
  const value = await request(
    workspaceId,
    `/${encodeURIComponent(id)}/read`,
    signal,
    'PUT',
  )
  if (!isNotification(value) || value.id !== id)
    throw new Error('Invalid notification')
  return value
}
