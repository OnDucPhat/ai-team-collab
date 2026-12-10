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
import { RegistrationPage } from './RegistrationPage'

const initialValues = { email: '', password: '' } satisfies LoginValues
type AuthMode = 'login' | 'register'

export type LoginPageProps = {
  initialMode?: AuthMode
  onSignedIn?: (user: AuthenticatedUser) => Promise<void> | void
}

export function LoginPage({
  initialMode = 'login',
  onSignedIn,
}: LoginPageProps) {
  const [mode, setMode] = useState<AuthMode>(initialMode)
  const [values, setValues] = useState<LoginValues>(initialValues)
  const [errors, setErrors] = useState<LoginErrors>({})
  const [message, setMessage] = useState<string>()
  const [user, setUser] = useState<AuthenticatedUser>()
  const [registeredEmail, setRegisteredEmail] = useState<string>()
  const [isCheckingSession, setIsCheckingSession] = useState(true)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [isOpeningWorkspace, setIsOpeningWorkspace] = useState(false)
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
    if (user || registeredEmail) accountHeadingRef.current?.focus()
  }, [registeredEmail, user])

  function switchMode(nextMode: AuthMode) {
    setMode(nextMode)
    setRegisteredEmail(undefined)
    setErrors({})
    setMessage(undefined)
  }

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
    try {
      const result = await loginAccount(payload)
      if (result.ok) {
        setValues(initialValues)
        setUser(result.user)
        if (onSignedIn) setIsOpeningWorkspace(true)
        await onSignedIn?.(result.user)
        return
      }
      setValues((current) => ({ ...current, password: '' }))
      setMessage(result.message)
    } finally {
      inFlight.current = false
      setIsSubmitting(false)
      setIsOpeningWorkspace(false)
    }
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
      setMode('login')
      setMessage(undefined)
      return
    }
    setMessage("We couldn't sign you out. Please try again.")
  }

  return (
    <main className="min-h-screen animate-auth-page-in bg-paper motion-reduce:animate-none">
      <section className="relative min-h-screen w-full overflow-hidden bg-paper md:grid md:grid-cols-[0.9fr_1.1fr]">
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

        <div className="relative z-1 hidden min-h-screen pt-32 pr-3 pb-12 pl-[clamp(56px,7vw,112px)] md:grid md:grid-cols-[minmax(0,1fr)_minmax(150px,0.42fr)] md:items-center">
          <div className="relative z-2 max-w-lg">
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

        <div className="relative z-2 flex min-h-screen min-w-0 items-center justify-center px-5 pt-24 pb-10 sm:px-8 md:px-4 md:pt-16">
          <div className="flex h-[720px] w-full max-w-[580px] min-w-0 animate-auth-card-in flex-col overflow-y-auto rounded-3xl border border-line bg-paper p-6 shadow-xl motion-reduce:animate-none sm:p-12">
            {isCheckingSession ? (
              <p
                className="m-auto py-20 text-center text-sm text-muted"
                role="status"
              >
                Checking your session…
              </p>
            ) : user ? (
              <div className="m-auto w-full animate-auth-panel-in py-4 text-center motion-reduce:animate-none">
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
                {isOpeningWorkspace && (
                  <p role="status" className="mt-4 text-sm text-muted">
                    Opening your workspace…
                  </p>
                )}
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
                <Link
                  to="/profile"
                  className="mt-3 inline-flex min-h-11 items-center text-sm font-semibold text-accent-text underline underline-offset-4"
                >
                  My profile
                </Link>
                <Button
                  variant="dark"
                  type="button"
                  className="mt-3 w-full rounded-xl"
                  disabled={isSubmitting}
                  onClick={signOut}
                >
                  {isSubmitting && !isOpeningWorkspace
                    ? 'Signing out…'
                    : 'Sign out'}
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
                {registeredEmail ? (
                  <div className="m-auto w-full animate-auth-panel-in py-4 text-center motion-reduce:animate-none">
                    <span className="mx-auto grid size-16 place-items-center rounded-full bg-periwinkle text-cobalt">
                      <Icon name="check" />
                    </span>
                    <h1
                      ref={accountHeadingRef}
                      tabIndex={-1}
                      className="mt-6 font-display text-3xl font-bold tracking-tight text-ink"
                    >
                      Your account is ready
                    </h1>
                    <p className="mt-3 text-sm leading-relaxed text-muted">
                      You’re registered with
                      <strong className="mt-1 block font-semibold wrap-anywhere text-ink">
                        {registeredEmail}
                      </strong>
                    </p>
                    <Button
                      variant="primary"
                      type="button"
                      className="mt-7 w-full rounded-xl"
                      onClick={() => switchMode('login')}
                    >
                      Sign in
                    </Button>
                  </div>
                ) : (
                  <div className="flex h-full w-full flex-col">
                    <div className="min-h-[76px] flex-none" aria-live="polite">
                      <h1 className="font-display text-3xl font-bold tracking-tight text-ink sm:text-4xl">
                        {mode === 'login'
                          ? 'Welcome back'
                          : 'Create your account'}
                      </h1>
                      <p className="mt-2 text-sm leading-relaxed text-muted">
                        {mode === 'login'
                          ? 'Sign in to continue to your workspace.'
                          : 'Bring your team’s conversations and next steps together.'}
                      </p>
                    </div>

                    <div className="mt-6 grid flex-none grid-cols-2 rounded-xl bg-periwinkle/45 p-1 text-center text-xs font-semibold whitespace-nowrap xs:text-sm">
                      {(['login', 'register'] as const).map((tab) => {
                        const active = mode === tab
                        return (
                          <button
                            key={tab}
                            type="button"
                            aria-pressed={active}
                            className={
                              active
                                ? 'rounded-lg bg-cobalt px-3 py-2.5 text-white'
                                : 'rounded-lg px-3 py-2.5 text-muted hover:text-ink'
                            }
                            onClick={() => switchMode(tab)}
                          >
                            {tab === 'login' ? 'Sign in' : 'Create account'}
                          </button>
                        )
                      })}
                    </div>

                    <div
                      key={mode}
                      className="mt-6 min-h-0 flex-1 animate-auth-panel-in motion-reduce:animate-none"
                    >
                      {mode === 'login' ? (
                        <>
                          <form
                            ref={formRef}
                            noValidate
                            onSubmit={submit}
                            aria-label="Sign in"
                            aria-busy={isSubmitting}
                            className="space-y-5"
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
                              <Link
                                to="/forgot-password"
                                className="mt-2 ml-auto flex min-h-11 w-fit items-center text-xs font-semibold text-accent-text"
                              >
                                Forgot password?
                              </Link>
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
                            <button
                              type="button"
                              className="font-semibold text-accent-text underline underline-offset-4"
                              onClick={() => switchMode('register')}
                            >
                              Create an account
                            </button>
                          </p>
                        </>
                      ) : (
                        <RegistrationPage
                          embedded
                          onRegistered={setRegisteredEmail}
                        />
                      )}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </section>
    </main>
  )
}
