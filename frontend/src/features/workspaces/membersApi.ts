export type WorkspaceRole = 'owner' | 'admin' | 'member'

export type WorkspaceMember = {
  user_id: string
  display_name: string
  role: WorkspaceRole
  joined_at: string
}

export type WorkspaceMembers = {
  workspace: { id: string; name: string }
  current_user_id: string
  members: WorkspaceMember[]
}

export class MemberRequestError extends Error {
  constructor(public status: number) {
    super('Member request failed')
  }
}

function isMember(value: unknown): value is WorkspaceMember {
  if (!value || typeof value !== 'object') return false
  const member = value as Record<string, unknown>
  return (
    ['user_id', 'display_name', 'joined_at'].every(
      (key) => typeof member[key] === 'string',
    ) && ['owner', 'admin', 'member'].includes(String(member.role))
  )
}

async function request(
  workspaceId: string,
  suffix: string,
  init: RequestInit,
): Promise<Response> {
  const response = await fetch(
    `/workspaces/${encodeURIComponent(workspaceId)}/members${suffix}`,
    {
      ...init,
      credentials: 'same-origin',
    },
  )
  if (!response.ok) throw new MemberRequestError(response.status)
  return response
}

export async function listMembers(
  workspaceId: string,
  signal: AbortSignal,
): Promise<WorkspaceMembers> {
  const response = await request(workspaceId, '', { signal })
  const result: unknown = await response.json()
  if (result && typeof result === 'object') {
    const data = result as Partial<WorkspaceMembers>
    if (
      data.workspace?.id === workspaceId &&
      typeof data.workspace.name === 'string' &&
      typeof data.current_user_id === 'string' &&
      Array.isArray(data.members) &&
      data.members.every(isMember) &&
      data.members.some((member) => member.user_id === data.current_user_id) &&
      new Set(data.members.map((member) => member.user_id)).size ===
        data.members.length
    ) {
      return data as WorkspaceMembers
    }
  }
  throw new Error('Invalid member list response')
}

export async function changeMemberRole(
  workspaceId: string,
  userId: string,
  role: WorkspaceRole,
  signal: AbortSignal,
): Promise<WorkspaceMember> {
  const response = await request(
    workspaceId,
    `/${encodeURIComponent(userId)}`,
    {
      method: 'PATCH',
      signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ role }),
    },
  )
  const result: unknown = await response.json()
  if (!isMember(result) || result.user_id !== userId || result.role !== role)
    throw new Error('Invalid member response')
  return result
}

export async function removeMember(
  workspaceId: string,
  userId: string,
  signal: AbortSignal,
): Promise<void> {
  const response = await request(
    workspaceId,
    `/${encodeURIComponent(userId)}`,
    { method: 'DELETE', signal },
  )
  if (response.status !== 204) throw new Error('Invalid removal response')
}

export async function leaveWorkspace(
  workspaceId: string,
  signal: AbortSignal,
): Promise<void> {
  await removeMember(workspaceId, 'me', signal)
}
