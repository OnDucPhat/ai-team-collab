import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { BrandMark } from '@/components/BrandMark'
import { Button } from '@/components/Button'
import { ButtonLink } from '@/components/ButtonLink'
import { Icon } from '@/components/Icon'
import {
  loginAccount,
  logoutAccount,
  restoreSession,
  type AuthenticatedUser,
} from './authSession'
import { AuthConstellation } from './components/AuthConstellation'
import { AuthField } from './components/AuthField'
import {
  normalizeLogin,
  validateLogin,
  type LoginErrors,
  type LoginValues,
} from './login'
import { loginBenefits } from './loginContent'

const initialValues = { email: '', password: '' } satisfies LoginValues

export function LoginPage() {
  const [values, setValues] = useState<LoginValues>(initialValues)
  const [errors, setErrors] = useState<LoginErrors>({})
  const [message, setMessage] = useState<string>()
  const [user, setUser] = useState<AuthenticatedUser>()
  const [isCheckingSession, setIsCheckingSession] = useState(true)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const formRef = useRef<HTMLFormElement>(null)
  const alertRef = useRef<HTMLParagraphElement>(null)
  const accountHeadingRef = useRef<HTMLHeadingElement>(null)
  const inFlight = useRef(false)

  useEffect(() => {
    let active = true
    void restoreSession().then((sessionUser) => {
      if (!active) return
      setUser(sessionUser ?? undefined)
      setIsCheckingSession(false)
    })
    return () => {
      active = false
    }
  }, [])

  useEffect(() => {
    if (message) alertRef.current?.focus()
  }, [message])

  useEffect(() => {
    if (user) accountHeadingRef.current?.focus()
  }, [user])

  function updateField(field: keyof LoginValues, value: string) {
    setValues((current) => ({ ...current, [field]: value }))
    setErrors((current) => ({ ...current, [field]: undefined }))
    setMessage(undefined)
  }

  function showErrors(nextErrors: LoginErrors) {
    setErrors(nextErrors)
    const field = nextErrors.email
      ? 'email'
      : nextErrors.password
        ? 'password'
        : undefined
    const input = field && formRef.current?.elements.namedItem(field)
    if (input instanceof HTMLElement) input.focus()
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (inFlight.current) return

    const payload = normalizeLogin(values)
    const validationErrors = validateLogin(payload)
    setMessage(undefined)
    showErrors(validationErrors)
    if (Object.keys(validationErrors).length > 0) return

    inFlight.current = true
    setIsSubmitting(true)
    const result = await loginAccount(payload)
    inFlight.current = false
    setIsSubmitting(false)

    if (result.ok) {
      setValues(initialValues)
      setUser(result.user)
      return
    }
    setValues((current) => ({ ...current, password: '' }))
    setMessage(result.message)
  }

  async function signOut() {
    if (inFlight.current) return
    inFlight.current = true
    setIsSubmitting(true)
    const succeeded = await logoutAccount()
    inFlight.current = false
    setIsSubmitting(false)
    if (succeeded) {
      setUser(undefined)
      setMessage(undefined)
      return
    }
    setMessage("We couldn't sign you out. Please try again.")
  }

  return (
    <main className="min-h-screen bg-periwinkle/35 p-0 sm:p-6">
      <section className="relative mx-auto min-h-screen max-w-[1440px] overflow-hidden bg-paper sm:min-h-[calc(100vh_-_48px)] sm:rounded-3xl sm:shadow-xl md:grid md:grid-cols-[1.05fr_0.95fr]">
        <span
          className="absolute -top-32 -left-24 size-80 rounded-full bg-periwinkle/60"
          aria-hidden="true"
        />
        <span
          className="absolute -bottom-52 left-1/4 size-96 rounded-full bg-[#f7cdd3] dark:bg-[#4b2934]"
          aria-hidden="true"
        />

        <Link
          to="/"
          aria-label="6Agents home"
          className="absolute top-7 left-6 z-10 inline-flex items-center gap-3 text-lg font-bold tracking-tight text-ink sm:top-10 sm:left-10"
        >
          <BrandMark />
          <span>6Agents</span>
        </Link>

        <div className="relative z-1 hidden min-h-[680px] px-10 pt-32 pb-12 md:grid md:grid-cols-[minmax(0,1fr)_minmax(170px,0.42fr)] md:items-center">
          <div className="relative z-2 max-w-md">
            <h1 className="font-display text-[clamp(3rem,5vw,4.9rem)] leading-[0.98] font-bold tracking-tight text-ink">
              Better teams build brighter futures.
            </h1>
            <p className="mt-5 max-w-[42ch] text-base leading-relaxed text-muted">
              Bring your people, projects and ideas together in one workspace —
              powered by real-time collaboration and AI.
            </p>
            <ul className="mt-9 space-y-4">
              {loginBenefits.map((benefit) => (
                <li
                  key={benefit}
                  className="flex items-center gap-3 font-medium text-ink"
                >
                  <span className="grid size-5 place-items-center rounded-full bg-cobalt text-xs text-white">
                    <Icon name="check" />
                  </span>
                  {benefit}
                </li>
              ))}
            </ul>
            <blockquote className="mt-16 max-w-sm text-sm font-semibold text-ink">
              “Great work happens when people, context and AI stay connected.”
              <footer className="mt-2 text-xs font-normal text-muted">
                6Agents product principle
              </footer>
            </blockquote>
          </div>
          <AuthConstellation />
        </div>

        <div className="relative z-2 flex min-h-screen min-w-0 items-center justify-center px-5 pt-24 pb-10 sm:min-h-[calc(100vh_-_48px)] sm:px-10 md:min-h-[680px] md:pt-16">
          <div className="w-full max-w-md min-w-0 rounded-3xl border border-line bg-paper p-6 shadow-xl sm:p-10">
            {isCheckingSession ? (
              <p className="py-20 text-center text-sm text-muted" role="status">
                Checking your session…
              </p>
            ) : user ? (
              <div className="py-4 text-center">
                <span className="mx-auto grid size-16 place-items-center rounded-full bg-periwinkle text-2xl font-bold text-cobalt">
                  {user.display_name.slice(0, 1).toUpperCase()}
                </span>
                <h1
                  ref={accountHeadingRef}
                  tabIndex={-1}
                  className="mt-6 font-display text-3xl font-bold tracking-tight text-ink"
                >
                  Welcome, {user.display_name}
                </h1>
                <p className="mt-2 text-sm wrap-anywhere text-muted">
                  {user.email}
                </p>
                <p className="mt-6 text-sm leading-relaxed text-muted">
                  Your session is active on this device.
                </p>
                {message && (
                  <p
                    ref={alertRef}
                    role="alert"
                    tabIndex={-1}
                    className="mt-5 text-sm text-danger"
                  >
                    {message}
                  </p>
                )}
                <ButtonLink
                  variant="primary"
                  to="/app/workspaces"
                  className="mt-7 w-full rounded-xl"
                >
                  Continue to workspaces
                </ButtonLink>
                <Button
                  variant="dark"
                  type="button"
                  className="mt-3 w-full rounded-xl"
                  disabled={isSubmitting}
                  onClick={signOut}
                >
                  {isSubmitting ? 'Signing out…' : 'Sign out'}
                </Button>
                <Link
                  to="/"
                  className="mt-5 inline-flex min-h-11 items-center text-sm font-semibold text-accent-text underline underline-offset-4"
                >
                  Back to home
                </Link>
              </div>
            ) : (
              <>
                <h1 className="font-display text-3xl font-bold tracking-tight text-ink sm:text-4xl">
                  Welcome back
                </h1>
                <p className="mt-2 text-sm text-muted">
                  Sign in to continue to your workspace.
                </p>

                <div className="mt-7 grid grid-cols-2 rounded-xl bg-periwinkle/45 p-1 text-center text-xs font-semibold whitespace-nowrap xs:text-sm">
                  <span
                    className="rounded-lg bg-cobalt px-3 py-2.5 text-white"
                    aria-current="page"
                  >
                    Sign in
                  </span>
                  <Link
                    to="/register"
                    className="rounded-lg px-3 py-2.5 text-muted hover:text-ink"
                  >
                    Create account
                  </Link>
                </div>

                <form
                  ref={formRef}
                  noValidate
                  onSubmit={submit}
                  aria-label="Sign in"
                  aria-busy={isSubmitting}
                  className="mt-7 space-y-5"
                >
                  <AuthField
                    name="email"
                    label="Email address"
                    type="email"
                    autoComplete="email"
                    placeholder="you@company.com"
                    value={values.email}
                    readOnly={isSubmitting}
                    error={errors.email}
                    onChange={(event) =>
                      updateField('email', event.target.value)
                    }
                  />
                  <div>
                    <AuthField
                      name="password"
                      label="Password"
                      type="password"
                      autoComplete="current-password"
                      value={values.password}
                      readOnly={isSubmitting}
                      error={errors.password}
                      onChange={(event) =>
                        updateField('password', event.target.value)
                      }
                    />
                    <button
                      type="button"
                      disabled
                      title="Password recovery is not available yet"
                      className="mt-2 ml-auto block text-xs font-semibold text-accent-text disabled:cursor-not-allowed disabled:opacity-70"
                    >
                      Forgot password?
                    </button>
                  </div>
                  {message && (
                    <p
                      ref={alertRef}
                      role="alert"
                      tabIndex={-1}
                      className="text-sm leading-relaxed text-danger"
                    >
                      {message}
                    </p>
                  )}
                  <Button
                    variant="primary"
                    type="submit"
                    disabled={isSubmitting}
                    className="w-full rounded-xl"
                  >
                    {isSubmitting ? 'Signing in…' : 'Sign in'}
                  </Button>
                </form>

                <div className="my-6 flex items-center gap-3 text-xs text-muted">
                  <span className="h-px flex-1 bg-line" />
                  or continue with
                  <span className="h-px flex-1 bg-line" />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  {['Google', 'Microsoft'].map((provider) => (
                    <button
                      key={provider}
                      type="button"
                      disabled
                      title={`${provider} sign-in is not available yet`}
                      className="min-h-11 rounded-xl border border-line text-sm font-semibold text-ink disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      {provider}
                    </button>
                  ))}
                </div>
                <p className="mt-6 text-center text-xs text-muted">
                  New to 6Agents?{' '}
                  <Link
                    to="/register"
                    className="font-semibold text-accent-text underline underline-offset-4"
                  >
                    Create an account
                  </Link>
                </p>
              </>
            )}
          </div>
        </div>
      </section>
    </main>
  )
}
