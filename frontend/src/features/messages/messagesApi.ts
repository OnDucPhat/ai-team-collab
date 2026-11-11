export type Message = {
  id: string
  channel_id: string
  author_id: string
  author_name: string
  author_role?: 'owner' | 'admin' | 'member' | null
  content: string
  parent_message_id?: string | null
  reply_count?: number
  created_at: string
  highlights?: [number, number][]
}
export type MessagePage = {
  items: Message[]
  next_before: string | null
  parent?: Message
}

export type MentionCandidate = { user_id: string; display_name: string }

export class MessageRequestError extends Error {
  constructor(public status: number) {
    super('Message request failed')
  }
}

const MENTION_BOUNDARY = /[\s.,!?;:()[\]{}"'`]/

export function resolveMentions(
  content: string,
  candidates: readonly MentionCandidate[],
): string[] {
  const ids = new Set<string>()
  for (const candidate of candidates) {
    const needle = `@${candidate.display_name}`
    for (let from = 0; ;) {
      const at = content.indexOf(needle, from)
      if (at === -1) break
      const before = at === 0 || MENTION_BOUNDARY.test(content[at - 1])
      const next = content[at + needle.length]
      if (before && (next === undefined || MENTION_BOUNDARY.test(next))) {
        ids.add(candidate.user_id)
        break
      }
      from = at + 1
    }
  }
  return [...ids].slice(0, 50)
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
    Number.isFinite(Date.parse(String(item.created_at))) &&
    (item.author_role === undefined ||
      item.author_role === null ||
      ['owner', 'admin', 'member'].includes(String(item.author_role))) &&
    (item.parent_message_id === undefined ||
      item.parent_message_id === null ||
      typeof item.parent_message_id === 'string') &&
    (item.reply_count === undefined ||
      (Number.isInteger(item.reply_count) && Number(item.reply_count) >= 0)) &&
    (item.highlights === undefined ||
      (Array.isArray(item.highlights) &&
        item.highlights.every(
          (span) =>
            Array.isArray(span) &&
            span.length === 2 &&
            span.every((offset) => Number.isInteger(offset) && offset >= 0),
        )))
  )
}

async function request(
  workspaceId: string,
  channelId: string,
  init: RequestInit,
  before?: string,
  parentId?: string,
): Promise<unknown> {
  const base = `/workspaces/${encodeURIComponent(workspaceId)}/channels/${encodeURIComponent(channelId)}/messages`
  const path = parentId
    ? `${base}/${encodeURIComponent(parentId)}/replies`
    : base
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
  parentId?: string,
): Promise<MessagePage> {
  const value = (await request(
    workspaceId,
    channelId,
    { signal },
    before,
    parentId,
  )) as MessagePage
  if (
    !value ||
    !Array.isArray(value.items) ||
    !value.items.every(
      (item) =>
        isMessage(item) &&
        item.channel_id === channelId &&
        (item.parent_message_id ?? null) === (parentId ?? null),
    ) ||
    !(value.next_before === null || typeof value.next_before === 'string')
  )
    throw new Error('Invalid message history')
  if (
    value.parent !== undefined &&
    (!isMessage(value.parent) ||
      value.parent.id !== parentId ||
      value.parent.channel_id !== channelId ||
      value.parent.parent_message_id)
  )
    throw new Error('Invalid thread parent')
  return value
}

export async function sendMessage(
  workspaceId: string,
  channelId: string,
  content: string,
  requestId: string,
  signal: AbortSignal,
  parentId?: string,
  mentions: readonly string[] = [],
): Promise<Message> {
  const value = await request(
    workspaceId,
    channelId,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content, client_request_id: requestId, mentions }),
      signal,
    },
    undefined,
    parentId,
  )
  if (
    !isMessage(value) ||
    value.channel_id !== channelId ||
    (value.parent_message_id ?? null) !== (parentId ?? null)
  )
    throw new Error('Invalid message response')
  return value
}

export async function listMentionCandidates(
  workspaceId: string,
  channelId: string,
  signal: AbortSignal,
): Promise<MentionCandidate[]> {
  const response = await fetch(
    `/workspaces/${encodeURIComponent(workspaceId)}/channels/${encodeURIComponent(channelId)}/members`,
    { signal, credentials: 'same-origin', cache: 'no-store' },
  )
  if (!response.ok) throw new MessageRequestError(response.status)
  const value = (await response.json()) as {
    current_user_id?: unknown
    members?: unknown
  }
  if (!value || !Array.isArray(value.members))
    throw new Error('Invalid members')
  const candidates: MentionCandidate[] = []
  for (const member of value.members) {
    if (!member || typeof member !== 'object') continue
    const item = member as Record<string, unknown>
    if (
      typeof item.user_id === 'string' &&
      typeof item.display_name === 'string' &&
      item.user_id !== value.current_user_id
    )
      candidates.push({
        user_id: item.user_id,
        display_name: item.display_name,
      })
  }
  return candidates
}

export async function findMessages(
  workspaceId: string,
  channelId: string,
  signal: AbortSignal,
  query:
    | {
        q: string
        before?: string
        authorId?: string
        since?: string
        until?: string
      }
    | { target: string; parent?: string },
): Promise<MessagePage> {
  const base = `/workspaces/${encodeURIComponent(workspaceId)}/channels/${encodeURIComponent(channelId)}/messages`
  let path: string
  if ('q' in query) {
    const params = new URLSearchParams({ q: query.q })
    if (query.before) params.set('before', query.before)
    if (query.authorId) params.set('author_id', query.authorId)
    if (query.since) params.set('since', query.since)
    if (query.until) params.set('until', query.until)
    path = `${base}/search?${params}`
  } else {
    path = query.parent
      ? `${base}/${encodeURIComponent(query.parent)}/replies/context?target=${encodeURIComponent(query.target)}`
      : `${base}/${encodeURIComponent(query.target)}/context`
  }
  const result = await fetch(path, {
    signal,
    credentials: 'same-origin',
    cache: 'no-store',
  })
  if (!result.ok) throw new MessageRequestError(result.status)
  const value = (await result.json()) as MessagePage
  if (
    !value ||
    !Array.isArray(value.items) ||
    !value.items.every(
      (item) => isMessage(item) && item.channel_id === channelId,
    ) ||
    !(value.next_before === null || typeof value.next_before === 'string')
  )
    throw new Error('Invalid message results')
  if (!('q' in query)) {
    const parentId = query.parent ?? null
    if (
      !value.items.every(
        (item) => (item.parent_message_id ?? null) === parentId,
      )
    )
      throw new Error('Invalid context')
    if (
      query.parent &&
      (!isMessage(value.parent) ||
        value.parent.id !== query.parent ||
        value.parent.channel_id !== channelId ||
        value.parent.parent_message_id)
    )
      throw new Error('Invalid context parent')
    if (query.parent && !value.items.some((item) => item.id === query.target))
      throw new Error('Missing context target')
  }
  return value
}
