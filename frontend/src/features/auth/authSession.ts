import type { LoginValues } from './login'

export type AuthenticatedUser = {
  id: string
  email: string
  display_name: string
  created_at: string
}

export type LoginResult =
  { ok: true; user: AuthenticatedUser } | { ok: false; message: string }

const apiUrl = (path: string) =>
  `${import.meta.env.VITE_API_BASE_URL ?? ''}${path}`

const genericFailure = "We couldn't sign you in. Please try again."
const networkFailure =
  "We couldn't reach the server. Check your connection and try again."

function isUser(value: unknown): value is AuthenticatedUser {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as Record<string, unknown>
  return (
    typeof candidate.id === 'string' &&
    typeof candidate.email === 'string' &&
    typeof candidate.display_name === 'string' &&
    typeof candidate.created_at === 'string'
  )
}

export async function restoreSession(): Promise<AuthenticatedUser | null> {
  try {
    const response = await fetch(apiUrl('/auth/session'), {
      credentials: 'include',
    })
    if (!response.ok) return null
    const body: unknown = await response.json()
    return isUser(body) ? body : null
  } catch {
    return null
  }
}

export async function loginAccount(values: LoginValues): Promise<LoginResult> {
  let response: Response
  try {
    response = await fetch(apiUrl('/auth/login'), {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(values),
    })
  } catch {
    return { ok: false, message: networkFailure }
  }

  if (response.status === 401) {
    return {
      ok: false,
      message: 'The email or password you entered is incorrect.',
    }
  }
  if (!response.ok) return { ok: false, message: genericFailure }

  try {
    const body: unknown = await response.json()
    return isUser(body)
      ? { ok: true, user: body }
      : { ok: false, message: genericFailure }
  } catch {
    return { ok: false, message: genericFailure }
  }
}

export async function logoutAccount(): Promise<boolean> {
  try {
    const response = await fetch(apiUrl('/auth/logout'), {
      method: 'POST',
      credentials: 'include',
    })
    return response.status === 204
  } catch {
    return false
  }
}
