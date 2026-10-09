export type Workspace = {
  id: string
  name: string
  role: 'owner' | 'admin' | 'member'
  created_by: string
  created_at: string
  updated_at: string
}

export class WorkspaceRequestError extends Error {
  constructor(public status: number) {
    super('Workspace request failed')
  }
}

async function request(
  init: RequestInit,
  path = '/workspaces',
): Promise<unknown> {
  const response = await fetch(path, {
    ...init,
    credentials: 'same-origin',
  })
  if (!response.ok) throw new WorkspaceRequestError(response.status)
  if (init.method === 'DELETE') {
    if (response.status !== 204) throw new Error('Invalid deletion response')
    return undefined
  }
  return response.json()
}

function isWorkspace(value: unknown): value is Workspace {
  if (!value || typeof value !== 'object') return false
  const item = value as Record<string, unknown>
  return (
    ['id', 'name', 'created_by', 'created_at', 'updated_at'].every(
      (key) => typeof item[key] === 'string',
    ) && ['owner', 'admin', 'member'].includes(String(item.role))
  )
}

export async function listWorkspaces(
  signal?: AbortSignal,
): Promise<Workspace[]> {
  const result = await request({ signal })
  if (!Array.isArray(result) || !result.every(isWorkspace))
    throw new Error('Invalid workspace response')
  return result
}

export async function createWorkspace(name: string): Promise<Workspace> {
  const result = await request({
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  })
  if (!isWorkspace(result)) throw new Error('Invalid workspace response')
  return result
}

export async function updateWorkspace(
  id: string,
  name: string,
  signal?: AbortSignal,
): Promise<Workspace> {
  const result = await request(
    {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }),
      signal,
    },
    `/workspaces/${encodeURIComponent(id)}`,
  )
  if (!isWorkspace(result) || result.id !== id)
    throw new Error('Invalid workspace response')
  return result
}

export async function deleteWorkspace(
  id: string,
  signal?: AbortSignal,
): Promise<void> {
  await request(
    { method: 'DELETE', signal },
    `/workspaces/${encodeURIComponent(id)}`,
  )
}
