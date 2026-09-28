import type { RegistrationErrors, RegistrationValues } from './registration'

type RegistrationResult =
  | { ok: true; email: string }
  | { ok: false; errors?: RegistrationErrors; message?: string }

const failure = {
  ok: false,
  message: "We couldn't create your account. Please try again.",
} as const satisfies RegistrationResult

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

export async function registerAccount(
  values: RegistrationValues,
): Promise<RegistrationResult> {
  let response: Response
  try {
    response = await fetch(
      `${import.meta.env.VITE_API_BASE_URL ?? ''}/auth/register`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(values),
      },
    )
  } catch {
    return {
      ok: false,
      message:
        "We couldn't reach the server. Check your connection and try again.",
    }
  }

  let body: unknown
  try {
    body = await response.json()
  } catch {
    return failure
  }
  if (!isRecord(body)) return failure

  if (response.status === 201 && typeof body.email === 'string' && body.email) {
    return { ok: true, email: body.email }
  }
  if (response.status === 409) {
    return {
      ok: false,
      errors: { email: 'An account with this email already exists.' },
    }
  }
  if (response.status === 422 && Array.isArray(body.detail)) {
    const errors: RegistrationErrors = {}
    let hasUnknownError = false
    for (const item of body.detail) {
      if (
        !isRecord(item) ||
        !Array.isArray(item.loc) ||
        typeof item.msg !== 'string' ||
        !item.msg
      ) {
        hasUnknownError = true
        continue
      }
      const field: unknown = item.loc[1]
      if (
        field === 'email' ||
        field === 'password' ||
        field === 'display_name'
      ) {
        errors[field] ??= item.msg
      } else {
        hasUnknownError = true
      }
    }
    return {
      ok: false,
      errors,
      message:
        hasUnknownError || Object.keys(errors).length === 0
          ? failure.message
          : undefined,
    }
  }
  return failure
}
