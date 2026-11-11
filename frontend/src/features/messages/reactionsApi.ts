import { MessageRequestError } from './messagesApi'

export type ReactionSummary = {
  emoji: string
  count: number
  reacted_by_me: boolean
}
export type ReactionSnapshot = {
  message_id: string
  reactions: ReactionSummary[]
}
export type ReactorPage = {
  items: { user_id: string; display_name: string; reacted_at: string | null }[]
  next_cursor: string | null
}

export class ReactionRequestError extends MessageRequestError {
  constructor(
    status: number,
    public code?: string,
    public retryAfter = 0,
  ) {
    super(status)
  }
}

function base(workspaceId: string, channelId: string) {
  return `/workspaces/${encodeURIComponent(workspaceId)}/channels/${encodeURIComponent(channelId)}/messages`
}

async function request(
  url: string,
  signal: AbortSignal,
  init?: RequestInit,
): Promise<unknown> {
  const response = await fetch(url, {
    ...init,
    signal,
    credentials: 'same-origin',
    cache: 'no-store',
  })
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    const seconds = Number(response.headers.get('Retry-After'))
    throw new ReactionRequestError(
      response.status,
      typeof body?.detail?.code === 'string' ? body.detail.code : undefined,
      Number.isFinite(seconds) && seconds > 0 ? Math.ceil(seconds) : 10,
    )
  }
  return response.json()
}

function isSnapshot(value: unknown): value is ReactionSnapshot {
  if (!value || typeof value !== 'object') return false
  const item = value as ReactionSnapshot
  return (
    typeof item.message_id === 'string' &&
    Array.isArray(item.reactions) &&
    item.reactions.every(
      (r) =>
        r &&
        typeof r.emoji === 'string' &&
        r.emoji.length > 0 &&
        Number.isSafeInteger(r.count) &&
        r.count > 0 &&
        typeof r.reacted_by_me === 'boolean',
    ) &&
    new Set(item.reactions.map((r) => r.emoji)).size === item.reactions.length
  )
}

export async function listReactions(
  workspaceId: string,
  channelId: string,
  ids: string[],
  signal: AbortSignal,
): Promise<ReactionSnapshot[]> {
  const params = new URLSearchParams(ids.map((id) => ['message_ids', id]))
  const value = (await request(
    `${base(workspaceId, channelId)}/reactions?${params}`,
    signal,
  )) as { items: unknown[] }
  if (
    !value ||
    !Array.isArray(value.items) ||
    value.items.length !== ids.length ||
    !value.items.every(isSnapshot) ||
    new Set(value.items.map((i) => i.message_id)).size !== ids.length ||
    !value.items.every((i) => ids.includes(i.message_id))
  )
    throw new Error('Invalid reaction history')
  return value.items
}

export async function setReaction(
  workspaceId: string,
  channelId: string,
  id: string,
  emoji: string,
  active: boolean,
  signal: AbortSignal,
): Promise<ReactionSnapshot> {
  const value = await request(
    `${base(workspaceId, channelId)}/${encodeURIComponent(id)}/reactions`,
    signal,
    {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ emoji, active }),
    },
  )
  if (!isSnapshot(value) || value.message_id !== id)
    throw new Error('Invalid reaction response')
  return value
}

export async function listReactors(
  workspaceId: string,
  channelId: string,
  id: string,
  emoji: string,
  signal: AbortSignal,
  after?: string,
): Promise<ReactorPage> {
  const params = new URLSearchParams({ emoji, order: 'time' })
  if (after) params.set('cursor', after)
  const value = (await request(
    `${base(workspaceId, channelId)}/${encodeURIComponent(id)}/reactions/users?${params}`,
    signal,
  )) as ReactorPage
  if (
    !value ||
    !Array.isArray(value.items) ||
    value.items.length > 50 ||
    !value.items.every(
      (i) =>
        i &&
        typeof i.user_id === 'string' &&
        typeof i.display_name === 'string' &&
        (i.reacted_at === null ||
          (typeof i.reacted_at === 'string' &&
            Number.isFinite(Date.parse(i.reacted_at)))),
    ) ||
    !(value.next_cursor === null || typeof value.next_cursor === 'string')
  )
    throw new Error('Invalid reaction members')
  return value
}
