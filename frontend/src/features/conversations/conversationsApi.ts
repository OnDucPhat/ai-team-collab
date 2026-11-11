export type ConversationMember = {
  user_id: string
  display_name: string
}

export type Conversation = {
  id: string
  workspace_id: string
  type: 'direct' | 'group'
  members: ConversationMember[]
  created_at: string
  last_message_at: string | null
}

export type WorkspacePeople = {
  workspaceName: string
  currentUserId: string
  members: ConversationMember[]
}

// The API allows nine people per conversation, including the viewer.
export const maxRecipients = 8

export class ConversationRequestError extends Error {
  constructor(public status: number) {
    super('Conversation request failed')
  }
}

export function conversationsPath(
  workspaceId: string,
  conversationId?: string,
) {
  const base = `/app/workspaces/${encodeURIComponent(workspaceId)}/messages`
  return conversationId ? `${base}/${encodeURIComponent(conversationId)}` : base
}

export function conversationTitle(
  conversation: Conversation,
  currentUserId: string,
) {
  const others = conversation.members.filter(
    (member) => member.user_id !== currentUserId,
  )
  return others.length
    ? others.map((member) => member.display_name).join(', ')
    : 'Only you'
}

function isMember(value: unknown): value is ConversationMember {
  if (!value || typeof value !== 'object') return false
  const item = value as Record<string, unknown>
  return (
    typeof item.user_id === 'string' && typeof item.display_name === 'string'
  )
}

function isConversation(value: unknown): value is Conversation {
  if (!value || typeof value !== 'object') return false
  const item = value as Record<string, unknown>
  return (
    ['id', 'workspace_id', 'created_at'].every(
      (key) => typeof item[key] === 'string',
    ) &&
    (item.type === 'direct' || item.type === 'group') &&
    Array.isArray(item.members) &&
    item.members.every(isMember) &&
    (item.last_message_at === null || typeof item.last_message_at === 'string')
  )
}

async function request(path: string, init: RequestInit): Promise<unknown> {
  const response = await fetch(path, {
    ...init,
    credentials: 'same-origin',
    cache: 'no-store',
  })
  if (!response.ok) throw new ConversationRequestError(response.status)
  return response.json()
}

function conversationsUrl(workspaceId: string) {
  return `/workspaces/${encodeURIComponent(workspaceId)}/conversations`
}

export async function listConversations(
  workspaceId: string,
  signal: AbortSignal,
): Promise<Conversation[]> {
  const result = await request(conversationsUrl(workspaceId), { signal })
  if (!Array.isArray(result) || !result.every(isConversation))
    throw new Error('Unexpected conversations response')
  return result
}

export async function startConversation(
  workspaceId: string,
  userIds: readonly string[],
  signal: AbortSignal,
): Promise<Conversation> {
  const result = await request(conversationsUrl(workspaceId), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ user_ids: userIds }),
    signal,
  })
  if (!isConversation(result))
    throw new Error('Unexpected conversation response')
  return result
}

export async function listWorkspacePeople(
  workspaceId: string,
  signal: AbortSignal,
): Promise<WorkspacePeople> {
  const result = await request(
    `/workspaces/${encodeURIComponent(workspaceId)}/members`,
    { signal },
  )
  if (result && typeof result === 'object') {
    const data = result as Record<string, unknown>
    const workspace = data.workspace as Record<string, unknown> | undefined
    if (
      workspace?.id === workspaceId &&
      typeof workspace.name === 'string' &&
      typeof data.current_user_id === 'string' &&
      Array.isArray(data.members) &&
      data.members.every(isMember)
    )
      return {
        workspaceName: workspace.name,
        currentUserId: data.current_user_id,
        members: data.members.map(({ user_id, display_name }) => ({
          user_id,
          display_name,
        })),
      }
  }
  throw new Error('Unexpected members response')
}
