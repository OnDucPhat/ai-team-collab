import { isAttachment, type Attachment } from './attachmentsApi'

export type MessageMention = { user_id: string; start: number; end: number }
export type MentionMember = { id: string; display_name: string }

export type Message = {
  attachments?: Attachment[]
  id: string
  channel_id: string
  author_id: string
  author_name: string
  author_role?: 'owner' | 'admin' | 'member' | null
  content: string
  mentions?: MessageMention[]
  parent_message_id?: string | null
  reply_count?: number
  created_at: string
  edited_at?: string | null
  deleted_at?: string | null
  highlights?: [number, number][]
}
export type MessagePage = {
  items: Message[]
  next_before: string | null
  parent?: Message
}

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
    Number.isFinite(Date.parse(String(item.created_at))) &&
    (item.attachments === undefined ||
      (Array.isArray(item.attachments) &&
        item.attachments.length <= 5 &&
        item.attachments.every(isAttachment))) &&
    [item.edited_at, item.deleted_at].every(
      (value) =>
        value === undefined ||
        value === null ||
        (typeof value === 'string' && Number.isFinite(Date.parse(value))),
    ) &&
    (item.author_role === undefined ||
      item.author_role === null ||
      ['owner', 'admin', 'member'].includes(String(item.author_role))) &&
    (item.parent_message_id === undefined ||
      item.parent_message_id === null ||
      typeof item.parent_message_id === 'string') &&
    (item.reply_count === undefined ||
      (Number.isInteger(item.reply_count) && Number(item.reply_count) >= 0)) &&
    (item.mentions === undefined ||
      (Array.isArray(item.mentions) &&
        (item.mentions.length === 0 ||
          item.mentions.every(
            (mention) =>
              mention &&
              typeof mention.user_id === 'string' &&
              Number.isInteger(mention.start) &&
              Number.isInteger(mention.end) &&
              mention.start >= 0 &&
              mention.end > mention.start &&
              (item.deleted_at ||
                mention.end <= [...String(item.content)].length),
          )))) &&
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
  attachmentIds: string[] = [],
  mentions: MessageMention[] = [],
): Promise<Message> {
  const value = await request(
    workspaceId,
    channelId,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content,
        client_request_id: requestId,
        ...(attachmentIds.length ? { attachment_ids: attachmentIds } : {}),
        ...(mentions.length ? { mentions } : {}),
      }),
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

export async function listMentionMembers(
  workspaceId: string,
  channelId: string,
  q: string,
  signal: AbortSignal,
): Promise<MentionMember[]> {
  const result = await fetch(
    `/workspaces/${encodeURIComponent(workspaceId)}/channels/${encodeURIComponent(channelId)}/messages/mention-members?q=${encodeURIComponent(q)}`,
    {
      signal,
      credentials: 'same-origin',
      cache: 'no-store',
    },
  )
  if (!result.ok) throw new MessageRequestError(result.status)
  const value: unknown = await result.json()
  if (
    !Array.isArray(value) ||
    !value.every(
      (item) =>
        item &&
        typeof item.id === 'string' &&
        typeof item.display_name === 'string',
    )
  )
    throw new Error('Invalid mention members')
  return value
}

function messagePath(workspaceId: string, channelId: string, id: string) {
  return `/workspaces/${encodeURIComponent(workspaceId)}/channels/${encodeURIComponent(channelId)}/messages/${encodeURIComponent(id)}`
}

export async function editMessage(
  workspaceId: string,
  channelId: string,
  message: Message,
  content: string,
  signal: AbortSignal,
): Promise<Message> {
  const response = await fetch(
    messagePath(workspaceId, channelId, message.id),
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content }),
      signal,
      credentials: 'same-origin',
      cache: 'no-store',
    },
  )
  if (!response.ok) throw new MessageRequestError(response.status)
  const value: unknown = await response.json()
  if (
    !isMessage(value) ||
    value.id !== message.id ||
    value.channel_id !== channelId
  )
    throw new Error('Invalid message response')
  return value
}

export async function deleteMessage(
  workspaceId: string,
  channelId: string,
  messageId: string,
  signal: AbortSignal,
): Promise<void> {
  const response = await fetch(messagePath(workspaceId, channelId, messageId), {
    method: 'DELETE',
    signal,
    credentials: 'same-origin',
    cache: 'no-store',
  })
  if (!response.ok) throw new MessageRequestError(response.status)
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
