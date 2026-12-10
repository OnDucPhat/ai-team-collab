import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router'
import { BrandMark } from '@/components/BrandMark'
import { Button } from '@/components/Button'
import { AuthField } from './components/AuthField'
import { validateLogin } from './login'
import { validatePassword } from './registration'
import { submitPasswordReset } from './passwordResetApi'

const RESET_TOKEN_KEY = 'password-reset-token'
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/u

function readResetToken(hash: string): string {
  const fromHash = new URLSearchParams(hash.slice(1)).get('token')
  if (fromHash !== null) {
    if (TOKEN_PATTERN.test(fromHash)) {
      sessionStorage.setItem(RESET_TOKEN_KEY, fromHash)
      return fromHash
    }
    sessionStorage.removeItem(RESET_TOKEN_KEY)
    return ''
  }
  const stored = sessionStorage.getItem(RESET_TOKEN_KEY) ?? ''
  return TOKEN_PATTERN.test(stored) ? stored : ''
}

type PasswordResetPageProps = { mode: 'request' | 'reset' }
type FormErrors = { email?: string; password?: string; confirmation?: string }

export function PasswordResetPage({ mode }: PasswordResetPageProps) {
  const location = useLocation()
  const navigate = useNavigate()
  const [token] = useState(() =>
    mode === 'reset' ? readResetToken(location.hash) : '',
  )
  const [invalid, setInvalid] = useState(
    mode === 'reset' && !TOKEN_PATTERN.test(token),
  )
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [errors, setErrors] = useState<FormErrors>({})
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [complete, setComplete] = useState(false)
  const request = useRef<AbortController | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    // Keep the bearer token out of the address bar and later history entries.
    if (mode === 'reset' && location.hash) {
      void navigate(
        { pathname: location.pathname, hash: '', search: '' },
        { replace: true },
      )
    }
  }, [location.hash, location.pathname, mode, navigate])

  useEffect(() => () => request.current?.abort(), [])
  useEffect(() => {
    if (complete || invalid) heading.current?.focus()
  }, [complete, invalid])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (request.current) return
    const nextErrors: FormErrors =
      mode === 'request'
        ? { email: validateLogin({ email, password: 'unused' }).email }
        : {
            password: validatePassword(password),
            confirmation:
              confirmation !== password ? 'Passwords must match.' : undefined,
          }
    setErrors(nextErrors)
    setMessage('')
    const first = Object.entries(nextErrors).find(([, error]) => error)?.[0]
    if (first) {
      const field = event.currentTarget.elements.namedItem(first)
      if (field instanceof HTMLElement) field.focus()
      return
    }
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    const result = await submitPasswordReset(
      mode,
      mode === 'request'
        ? { email: email.trim() }
        : { token, new_password: password },
      controller.signal,
    )
    if (controller.signal.aborted) return
    request.current = null
    setBusy(false)
    if (result.ok) {
      if (mode === 'reset') sessionStorage.removeItem(RESET_TOKEN_KEY)
      setPassword('')
      setConfirmation('')
      setComplete(true)
    } else if (mode === 'reset' && result.status === 400) {
      sessionStorage.removeItem(RESET_TOKEN_KEY)
      setPassword('')
      setConfirmation('')
      setInvalid(true)
    } else setMessage(result.message)
  }

  const title = invalid
    ? 'This reset link is invalid'
    : complete
      ? mode === 'request'
        ? 'Check your email'
        : 'Password reset complete'
      : mode === 'request'
        ? 'Forgot your password?'
        : 'Choose a new password'

  return (
    <main className="flex min-h-screen flex-col bg-paper px-5 py-8 text-ink sm:px-8">
      <Link
        to="/"
        aria-label="6Agents home"
        className="inline-flex min-h-11 w-fit items-center gap-3 text-lg font-bold tracking-tight"
      >
        <BrandMark />
        6Agents
      </Link>
      <section
        aria-labelledby="reset-heading"
        className="mx-auto my-auto w-full max-w-lg rounded-3xl border border-line bg-paper p-6 shadow-xl sm:p-10"
      >
        <p className="mb-3 text-xs font-semibold tracking-widest text-muted uppercase">
          Account recovery
        </p>
        <h1
          id="reset-heading"
          ref={heading}
          tabIndex={-1}
          className="font-display text-3xl font-bold tracking-tight"
        >
          {title}
        </h1>
        {invalid ? (
          <>
            <p className="mt-4 text-sm leading-relaxed text-muted">
              This link may have expired or already been used. Request a new
              email to reset your password.
            </p>
            <Link
              to="/forgot-password"
              className="mt-6 inline-flex min-h-11 items-center font-semibold text-accent-text underline underline-offset-4"
            >
              Request a new link
            </Link>
          </>
        ) : complete ? (
          <>
            <p
              role="status"
              className="mt-4 text-sm leading-relaxed text-muted"
            >
              {mode === 'request'
                ? 'If an account exists for that email, we will send a reset link. Check your inbox and spam folder. The link expires in 30 minutes; only the latest link works.'
                : 'Your password has been changed and your previous sessions have been signed out. Sign in with your new password.'}
            </p>
            {mode === 'request' && (
              <Link
                to="/forgot-password"
                onClick={() => {
                  setComplete(false)
                  setMessage('')
                }}
                className="mt-4 inline-flex min-h-11 items-center text-sm font-semibold text-accent-text underline underline-offset-4"
              >
                Send another link
              </Link>
            )}
          </>
        ) : (
          <>
            <p className="mt-3 text-sm leading-relaxed text-muted">
              {mode === 'request'
                ? 'Enter your account email and we will send you a link to reset your password.'
                : 'Choose a strong password you do not use for another account.'}
            </p>
            <form
              onSubmit={submit}
              noValidate
              aria-label={
                mode === 'request' ? 'Request password reset' : 'Reset password'
              }
              aria-busy={busy}
              className="mt-7 space-y-5"
            >
              {mode === 'request' ? (
                <AuthField
                  name="email"
                  label="Email address"
                  type="email"
                  autoComplete="email"
                  value={email}
                  readOnly={busy}
                  error={errors.email}
                  onChange={(event) => setEmail(event.target.value)}
                />
              ) : (
                <>
                  <AuthField
                    name="password"
                    label="New password"
                    type="password"
                    autoComplete="new-password"
                    value={password}
                    readOnly={busy}
                    error={errors.password}
                    hint="Use at least 8 characters with a letter and a digit, up to 72 bytes."
                    onChange={(event) => setPassword(event.target.value)}
                  />
                  <AuthField
                    name="confirmation"
                    label="Confirm new password"
                    type="password"
                    autoComplete="new-password"
                    value={confirmation}
                    readOnly={busy}
                    error={errors.confirmation}
                    onChange={(event) => setConfirmation(event.target.value)}
                  />
                </>
              )}
              {message && (
                <p role="alert" className="text-sm leading-relaxed text-danger">
                  {message}
                </p>
              )}
              <Button
                variant="primary"
                type="submit"
                disabled={busy}
                className="w-full rounded-xl"
              >
                {busy
                  ? 'Please wait…'
                  : mode === 'request'
                    ? 'Send reset link'
                    : 'Reset password'}
              </Button>
            </form>
          </>
        )}
        <Link
          to="/login"
          className="mt-6 flex min-h-11 w-fit items-center text-sm font-semibold text-accent-text underline underline-offset-4"
        >
          {complete && mode === 'reset' ? 'Sign in' : 'Back to sign in'}
        </Link>
      </section>
    </main>
  )
}
