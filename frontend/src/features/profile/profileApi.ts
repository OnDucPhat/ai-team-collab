export type UserProfile = {
  id: string
  email: string
  display_name: string
  avatar_url: string | null
  created_at: string
  updated_at: string
}

export class ProfileRequestError extends Error {
  constructor(public readonly status: number) {
    super('Profile request failed.')
  }
}

function isProfile(value: unknown): value is UserProfile {
  if (typeof value !== 'object' || value === null) return false
  const profile = value as Record<string, unknown>
  return (
    ['id', 'email', 'display_name', 'created_at', 'updated_at'].every(
      (field) => typeof profile[field] === 'string',
    ) &&
    (profile.avatar_url === null ||
      (typeof profile.avatar_url === 'string' &&
        profile.avatar_url.startsWith('https://')))
  )
}

async function requestProfile(
  path: string,
  options: RequestInit,
): Promise<UserProfile> {
  const response = await fetch(path, { ...options, credentials: 'same-origin' })
  if (!response.ok) throw new ProfileRequestError(response.status)
  const body: unknown = await response.json()
  if (!isProfile(body)) throw new Error('Invalid profile response.')
  return body
}

export function loadProfile(signal: AbortSignal) {
  return requestProfile('/users/me', { signal })
}

export function updateProfile(displayName: string, signal?: AbortSignal) {
  return requestProfile('/users/me', {
    method: 'PATCH',
    signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ display_name: displayName }),
  })
}

export function uploadAvatar(file: File, signal?: AbortSignal) {
  const body = new FormData()
  body.set('file', file)
  return requestProfile('/users/me/avatar', { method: 'POST', body, signal })
}

export function removeAvatar(signal?: AbortSignal) {
  return requestProfile('/users/me/avatar', { method: 'DELETE', signal })
}
