export type TaskItem = {
  id: string
  workspace_id: string
  channel_id: string
  title: string
  description: string | null
  status: 'todo' | 'in_progress' | 'done'
  assignee_id: string | null
  assignee_name: string | null
  created_by: string
  created_at: string
  updated_at: string
}

export type TaskInput = Pick<
  TaskItem,
  'title' | 'description' | 'status' | 'assignee_id'
>

export type TaskChanges = Partial<TaskInput>

const failureMessages: Record<number, string> = {
  401: 'Your session ended. Sign in again.',
  404: 'This task or channel is no longer available.',
  422: 'Check the task details and try again.',
}

export class TaskRequestError extends Error {
  constructor(public status: number) {
    super(failureMessages[status] ?? 'Task request failed. Please try again.')
  }
}

async function request<T>(
  workspaceId: string,
  channelId: string,
  suffix: string,
  init?: RequestInit,
): Promise<T> {
  const response = await fetch(
    `/workspaces/${encodeURIComponent(workspaceId)}/channels/${encodeURIComponent(channelId)}/tasks${suffix}`,
    {
      ...init,
      credentials: 'same-origin',
      cache: 'no-store',
      headers: init?.body
        ? { 'Content-Type': 'application/json', ...init.headers }
        : init?.headers,
    },
  )
  if (!response.ok) throw new TaskRequestError(response.status)
  if (response.status === 204) return undefined as T
  return response.json() as Promise<T>
}

export function listTasks(
  workspaceId: string,
  channelId: string,
  signal: AbortSignal,
) {
  return request<TaskItem[]>(workspaceId, channelId, '', { signal })
}

export function createTask(
  workspaceId: string,
  channelId: string,
  input: TaskInput,
  signal?: AbortSignal,
) {
  return request<TaskItem>(workspaceId, channelId, '', {
    method: 'POST',
    signal,
    body: JSON.stringify(input),
  })
}

export function updateTask(
  workspaceId: string,
  channelId: string,
  taskId: string,
  changes: TaskChanges,
) {
  return request<TaskItem>(
    workspaceId,
    channelId,
    `/${encodeURIComponent(taskId)}`,
    { method: 'PATCH', body: JSON.stringify(changes) },
  )
}

export function deleteTask(
  workspaceId: string,
  channelId: string,
  taskId: string,
) {
  return request<void>(
    workspaceId,
    channelId,
    `/${encodeURIComponent(taskId)}`,
    { method: 'DELETE' },
  )
}
