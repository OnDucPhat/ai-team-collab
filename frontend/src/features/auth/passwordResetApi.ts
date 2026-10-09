export type PasswordResetResult =
  { ok: true } | { ok: false; status?: number; message: string }

export async function submitPasswordReset(
  mode: 'request' | 'reset',
  body: { email: string } | { token: string; new_password: string },
  signal: AbortSignal,
): Promise<PasswordResetResult> {
  try {
    const path =
      mode === 'request' ? '/auth/forgot-password' : '/auth/reset-password'
    const response = await fetch(
      `${import.meta.env.VITE_API_BASE_URL ?? ''}${path}`,
      {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal,
      },
    )
    if (response.status === (mode === 'request' ? 202 : 204))
      return { ok: true }
    return {
      ok: false,
      status: response.status,
      message:
        response.status === 429
          ? 'Too many attempts. Please wait up to 15 minutes before trying again.'
          : response.status === 503
            ? 'Password reset is temporarily unavailable. Please try again later.'
            : response.status === 422
              ? 'Check your email or password and try again.'
              : 'We could not complete your request. Please try again.',
    }
  } catch {
    return {
      ok: false,
      message:
        'We could not reach the server. Check your connection and try again.',
    }
  }
}
