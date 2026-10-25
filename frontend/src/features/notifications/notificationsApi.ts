export type Notification = {
  id: string
  type: 'mention'
  workspace_id: string
  channel_id: string
  message_id: string
  actor_id: string
  actor_name: string
  channel_name: string
  preview: string
  created_at: string
  read_at: string | null
}

export type NotificationFeed = {
  items: Notification[]
  next_before: string | null
  unread_count: number
}

export class NotificationError extends Error {
  constructor(public status: number) {
    super('Notification request failed')
  }
}

function isNotification(value: unknown): value is Notification {
  if (!value || typeof value !== 'object') return false
  const item = value as Record<string, unknown>
  return (
    item.type === 'mention' &&
    [
      'id',
      'workspace_id',
      'channel_id',
      'message_id',
      'actor_id',
      'actor_name',
      'channel_name',
      'preview',
      'created_at',
    ].every((key) => typeof item[key] === 'string') &&
    Number.isFinite(Date.parse(String(item.created_at))) &&
    (item.read_at === null || typeof item.read_at === 'string')
  )
}

export async function listNotifications(
  signal: AbortSignal,
  before?: string,
): Promise<NotificationFeed> {
  const params = new URLSearchParams()
  if (before) params.set('before', before)
  const query = params.toString()
  const response = await fetch(`/notifications${query ? `?${query}` : ''}`, {
    signal,
    credentials: 'same-origin',
    cache: 'no-store',
  })
  if (!response.ok) throw new NotificationError(response.status)
  const body = (await response.json()) as NotificationFeed
  if (
    !body ||
    !Array.isArray(body.items) ||
    !body.items.every(isNotification) ||
    !(body.next_before === null || typeof body.next_before === 'string') ||
    !Number.isInteger(body.unread_count)
  )
    throw new Error('Invalid notification feed')
  return body
}

export async function fetchUnreadCount(signal: AbortSignal): Promise<number> {
  const response = await fetch('/notifications/unread_count', {
    signal,
    credentials: 'same-origin',
    cache: 'no-store',
  })
  if (!response.ok) throw new NotificationError(response.status)
  const body = (await response.json()) as { unread_count: unknown }
  if (!Number.isInteger(body.unread_count))
    throw new Error('Invalid unread count')
  return body.unread_count as number
}

export async function markNotificationRead(id: string): Promise<void> {
  const response = await fetch(
    `/notifications/${encodeURIComponent(id)}/read`,
    { method: 'POST', credentials: 'same-origin' },
  )
  if (!response.ok) throw new NotificationError(response.status)
}

export async function markAllNotificationsRead(): Promise<void> {
  const response = await fetch('/notifications/read_all', {
    method: 'POST',
    credentials: 'same-origin',
  })
  if (!response.ok) throw new NotificationError(response.status)
}
