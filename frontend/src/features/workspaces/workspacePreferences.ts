import { WorkspaceRequestError } from './workspacesApi'

export function workspacePath(id: string) {
  return `/app/workspaces/${encodeURIComponent(id)}/channels`
}

async function preference(init: RequestInit): Promise<string | null> {
  const response = await fetch('/workspaces/default', {
    ...init,
    credentials: 'same-origin',
    cache: 'no-store',
  })
  if (!response.ok) throw new WorkspaceRequestError(response.status)
  const body: unknown = await response.json()
  if (
    !body ||
    typeof body !== 'object' ||
    !('workspace_id' in body) ||
    !(
      body.workspace_id === null ||
      (typeof body.workspace_id === 'string' && body.workspace_id.length > 0)
    )
  )
    throw new Error('Invalid default workspace response')
  return body.workspace_id
}
export function getDefaultWorkspace(signal?: AbortSignal) {
  return preference({ signal })
}
export function setDefaultWorkspace(
  workspaceId: string | null,
  signal?: AbortSignal,
) {
  return preference({
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ workspace_id: workspaceId }),
    signal,
  })
}
