export type TaskSuggestion = {
  suggestion: { title: string; description: string | null } | null
  reason?: 'no_actionable' | null
}

export class SuggestionRequestError extends Error {
  constructor(
    public status: number,
    public sourceUnavailable = false,
  ) {
    super(
      status === 429
        ? 'AI is busy. Wait a minute or enter task details manually.'
        : status === 504
          ? 'AI timed out. Enter task details manually or try again later.'
          : 'AI could not suggest a task. Enter task details manually.',
    )
  }
}

export async function suggestTask(
  workspaceId: string,
  channelId: string,
  messageId: string,
  signal: AbortSignal,
): Promise<TaskSuggestion> {
  const response = await fetch(
    `/workspaces/${encodeURIComponent(workspaceId)}/channels/${encodeURIComponent(channelId)}/messages/${encodeURIComponent(messageId)}/suggest-task`,
    { method: 'POST', credentials: 'same-origin', cache: 'no-store', signal },
  )
  if (!response.ok) {
    const detail =
      response.status === 404 || response.status === 422
        ? (
            (await response.json().catch(() => null)) as {
              detail?: string | { code?: string }
            } | null
          )?.detail
        : undefined
    throw new SuggestionRequestError(
      response.status,
      (response.status === 404 && detail === 'Message not found.') ||
        (response.status === 422 &&
          typeof detail === 'object' &&
          detail?.code === 'message_text_required'),
    )
  }
  const body = (await response.json()) as TaskSuggestion
  const draft = body.suggestion
  if (draft === null && body.reason === 'no_actionable') return body
  if (
    !draft ||
    typeof draft.title !== 'string' ||
    !draft.title.trim() ||
    [...draft.title].length > 200 ||
    (draft.description !== null &&
      (typeof draft.description !== 'string' ||
        [...draft.description].length > 5000))
  )
    throw new SuggestionRequestError(502)
  return body
}
