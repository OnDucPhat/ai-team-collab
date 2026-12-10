export type SummaryRange = '24h' | '3d' | '7d'

export type SummarySections = {
  decisions: string[]
  open_tasks: string[]
  unanswered_questions: string[]
}

export type SummaryResult =
  | { summary: SummarySections; partial: boolean; reason: null }
  | { summary: null; partial: false; reason: 'no_messages' }

const summaryErrors: Record<number, string> = {
  409: 'The conversation changed while summarizing. Try again for the latest messages.',
  429: 'AI is busy. Wait a minute before trying again.',
  504: 'AI timed out. Try again.',
}

export class SummaryRequestError extends Error {
  constructor(public status: number) {
    super(
      summaryErrors[status] ?? 'Could not summarize the channel. Try again.',
    )
  }
}

async function request(
  workspaceId: string,
  channelId: string,
  path: 'summarize' | 'ai-capabilities',
  init: RequestInit,
) {
  return fetch(
    `/workspaces/${encodeURIComponent(workspaceId)}/channels/${encodeURIComponent(channelId)}/${path}`,
    { ...init, credentials: 'same-origin', cache: 'no-store' },
  )
}

export async function getAiEnabled(
  workspaceId: string,
  channelId: string,
  signal: AbortSignal,
) {
  const response = await request(workspaceId, channelId, 'ai-capabilities', {
    signal,
  })
  if (!response.ok) return false
  const result = (await response.json()) as { enabled?: unknown } | null
  return result?.enabled === true
}

function isSection(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length <= 8 &&
    value.every(
      (item) =>
        typeof item === 'string' && item.trim() && [...item].length <= 300,
    )
  )
}

export async function summarizeChannel(
  workspaceId: string,
  channelId: string,
  range: SummaryRange,
  signal: AbortSignal,
): Promise<SummaryResult> {
  const response = await request(workspaceId, channelId, 'summarize', {
    signal,
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ range }),
  })
  if (!response.ok) throw new SummaryRequestError(response.status)
  const result = (await response.json()) as SummaryResult | null
  if (
    result?.summary === null &&
    result.reason === 'no_messages' &&
    result.partial === false
  )
    return result
  if (
    result?.summary &&
    result.reason === null &&
    typeof result.partial === 'boolean' &&
    isSection(result.summary.decisions) &&
    isSection(result.summary.open_tasks) &&
    isSection(result.summary.unanswered_questions)
  )
    return result
  throw new SummaryRequestError(502)
}
