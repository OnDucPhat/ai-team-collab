export class InvitationRequestError extends Error {
  constructor(public status: number) {
    super('Invitation request failed')
  }
}

async function post(path: string, body: object, signal: AbortSignal) {
  const response = await fetch(path, {
    method: 'POST',
    credentials: 'same-origin',
    signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!response.ok) throw new InvitationRequestError(response.status)
  return response
}

export async function inviteMember(
  workspaceId: string,
  email: string,
  signal: AbortSignal,
  resend = false,
) {
  const response = await post(
    `/workspaces/${encodeURIComponent(workspaceId)}/invitations`,
    resend ? { email, resend: true } : { email },
    signal,
  )
  if (response.status !== 202) throw new Error('Invalid invitation response')
}

export async function acceptInvitation(
  token: string,
  signal: AbortSignal,
): Promise<{ id: string; name: string }> {
  const response = await post(
    '/workspaces/invitations/accept',
    { token },
    signal,
  )
  const result: unknown = await response.json()
  if (
    result &&
    typeof result === 'object' &&
    'id' in result &&
    typeof result.id === 'string' &&
    'name' in result &&
    typeof result.name === 'string'
  )
    return { id: result.id, name: result.name }
  throw new Error('Invalid invitation response')
}
