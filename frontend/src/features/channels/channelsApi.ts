export type Channel = {
  id: string
  workspace_id: string
  name: string
  topic: string | null
  category: string | null
  sort: number
  visibility: 'public' | 'private'
  created_by: string
  created_at: string
  archived_at: string | null
  can_manage: boolean
  type: 'text' | 'announcement'
  can_post: boolean
  is_member: boolean
}

export class ChannelRequestError extends Error {
  constructor(
    public status: number,
    public detail = '',
  ) {
    super('Channel request failed')
  }
}

export function channelsPath(workspaceId: string, channelId?: string) {
  const base = `/app/workspaces/${encodeURIComponent(workspaceId)}/channels`
  return channelId ? `${base}/${encodeURIComponent(channelId)}` : base
}

function isChannel(value: unknown): value is Channel {
  if (!value || typeof value !== 'object') return false
  const item = value as Record<string, unknown>
  return (
    ['id', 'workspace_id', 'name', 'created_by', 'created_at'].every(
      (key) => typeof item[key] === 'string',
    ) &&
    (item.visibility === 'public' || item.visibility === 'private') &&
    (item.archived_at === null || typeof item.archived_at === 'string') &&
    typeof item.can_manage === 'boolean' &&
    (item.type === 'text' || item.type === 'announcement') &&
    typeof item.can_post === 'boolean' &&
    typeof item.is_member === 'boolean' &&
    (item.category === null || typeof item.category === 'string') &&
    typeof item.sort === 'number' &&
    Number.isInteger(item.sort) &&
    item.sort >= 0 &&
    item.sort <= 2147483647 &&
    (item.topic === null || typeof item.topic === 'string')
  )
}

async function request(
  workspaceId: string,
  suffix: string,
  init: RequestInit,
): Promise<unknown> {
  const response = await fetch(
    `/workspaces/${encodeURIComponent(workspaceId)}/channels${suffix}`,
    {
      ...init,
      credentials: 'same-origin',
      cache: 'no-store',
    },
  )
  if (!response.ok) {
    const body: unknown = await response.json().catch(() => null)
    const detail =
      body &&
      typeof body === 'object' &&
      'detail' in body &&
      typeof body.detail === 'string'
        ? body.detail
        : ''
    throw new ChannelRequestError(response.status, detail)
  }
  return response.status === 204 ? null : response.json()
}

export async function listChannels(
  workspaceId: string,
  signal: AbortSignal,
): Promise<Channel[]> {
  const body = await request(workspaceId, '', { signal })
  if (
    !Array.isArray(body) ||
    !body.every(
      (item) =>
        isChannel(item) &&
        item.workspace_id === workspaceId &&
        item.archived_at === null,
    )
  )
    throw new Error('Invalid channel list response')
  return body
}

async function channelRequest(
  workspaceId: string,
  suffix: string,
  init: RequestInit,
  channelId?: string,
): Promise<Channel> {
  const body = await request(workspaceId, suffix, init)
  if (
    !isChannel(body) ||
    body.workspace_id !== workspaceId ||
    (channelId && body.id !== channelId)
  )
    throw new Error('Invalid channel response')
  return body
}

export function getChannel(
  workspaceId: string,
  channelId: string,
  signal: AbortSignal,
) {
  return channelRequest(
    workspaceId,
    `/${encodeURIComponent(channelId)}`,
    { signal },
    channelId,
  )
}
export function createChannel(
  workspaceId: string,
  name: string,
  visibility: Channel['visibility'],
  type: Channel['type'],
  signal: AbortSignal,
) {
  return channelRequest(workspaceId, '', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, visibility, type }),
    signal,
  })
}
export function renameChannel(
  workspaceId: string,
  channelId: string,
  name: string,
  signal: AbortSignal,
) {
  return channelRequest(
    workspaceId,
    `/${encodeURIComponent(channelId)}`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
      signal,
    },
    channelId,
  )
}
export function archiveChannel(
  workspaceId: string,
  channelId: string,
  signal: AbortSignal,
) {
  return channelRequest(
    workspaceId,
    `/${encodeURIComponent(channelId)}/archive`,
    { method: 'POST', signal },
    channelId,
  )
}

export async function joinChannel(
  workspaceId: string,
  channelId: string,
  signal: AbortSignal,
) {
  await request(workspaceId, `/${encodeURIComponent(channelId)}/join`, {
    method: 'POST',
    signal,
  })
}

export function organizeChannel(
  workspaceId: string,
  channelId: string,
  category: string | null,
  sort: number,
  signal: AbortSignal,
) {
  return channelRequest(
    workspaceId,
    `/${encodeURIComponent(channelId)}/organization`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ category, sort }),
      signal,
    },
    channelId,
  )
}

export function updateChannelTopic(
  workspaceId: string,
  channelId: string,
  topic: string | null,
  signal: AbortSignal,
) {
  return channelRequest(
    workspaceId,
    `/${encodeURIComponent(channelId)}/topic`,
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ topic }),
      signal,
    },
    channelId,
  )
}

export type ChannelMembers = {
  channel: Pick<Channel, 'id' | 'name' | 'visibility'>
  current_user_id: string
  members: {
    user_id: string
    display_name: string
    joined_at: string
    role: 'owner' | 'admin' | 'member'
    avatar_url: string | null
  }[]
}

export type MemberCandidate = Pick<
  ChannelMembers['members'][number],
  'user_id' | 'display_name'
>
export type LoadMemberCandidates = (
  workspaceId: string,
  signal: AbortSignal,
) => Promise<MemberCandidate[]>

export async function addChannelMember(
  workspaceId: string,
  channelId: string,
  userId: string,
  signal: AbortSignal,
) {
  await request(workspaceId, `/${encodeURIComponent(channelId)}/members`, {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ user_id: userId }),
  })
}

export async function removeChannelMember(
  workspaceId: string,
  channelId: string,
  userId: string,
  signal: AbortSignal,
) {
  await request(
    workspaceId,
    `/${encodeURIComponent(channelId)}/members/${encodeURIComponent(userId)}`,
    { method: 'DELETE', signal },
  )
}

export async function getChannelMembers(
  workspaceId: string,
  channelId: string,
  signal: AbortSignal,
): Promise<ChannelMembers> {
  const body = await request(
    workspaceId,
    `/${encodeURIComponent(channelId)}/members`,
    { signal },
  )
  if (!body || typeof body !== 'object')
    throw new Error('Invalid members response')
  const result = body as Partial<ChannelMembers>
  if (
    result.channel?.id !== channelId ||
    typeof result.channel.name !== 'string' ||
    !['public', 'private'].includes(result.channel.visibility) ||
    typeof result.current_user_id !== 'string' ||
    !Array.isArray(result.members) ||
    !result.members.every(
      (member) =>
        member &&
        typeof member === 'object' &&
        typeof member.user_id === 'string' &&
        typeof member.display_name === 'string' &&
        ['owner', 'admin', 'member'].includes(member.role) &&
        (member.avatar_url === null || typeof member.avatar_url === 'string') &&
        typeof member.joined_at === 'string' &&
        Number.isFinite(Date.parse(member.joined_at)),
    )
  )
    throw new Error('Invalid members response')
  return result as ChannelMembers
}
