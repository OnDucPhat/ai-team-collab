import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link } from 'react-router'
import { BrandMark } from '@/components/BrandMark'
import { Button } from '@/components/Button'
import { AuthField } from './components/AuthField'
import { registerAccount } from './registerAccount'
import {
  normalizeRegistration,
  validateRegistration,
  type RegistrationErrors,
  type RegistrationValues,
} from './registration'

export function RegistrationPage() {
  const [values, setValues] = useState<RegistrationValues>({
    email: '',
    password: '',
    display_name: '',
  })
  const [errors, setErrors] = useState<RegistrationErrors>({})
  const [message, setMessage] = useState<string>()
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [registeredEmail, setRegisteredEmail] = useState<string>()
  const formRef = useRef<HTMLFormElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const messageRef = useRef<HTMLParagraphElement>(null)
  const inFlight = useRef(false)

  useEffect(() => {
    headingRef.current?.focus()
  }, [registeredEmail])

  useEffect(() => {
    // Disabling the focused submit button drops focus to the page. Without a
    // field error to focus, move it to the message so keyboard users stay here.
    if (message && !Object.values(errors).some(Boolean)) {
      messageRef.current?.focus()
    }
  }, [message, errors])

  function updateField(field: keyof RegistrationValues, value: string) {
    setValues((current) => ({ ...current, [field]: value }))
    setErrors((current) => ({ ...current, [field]: undefined }))
    setMessage(undefined)
  }

  function showErrors(nextErrors: RegistrationErrors) {
    setErrors(nextErrors)
    const field = nextErrors.display_name
      ? 'display_name'
      : nextErrors.email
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
    const payload = normalizeRegistration(values)
    const validationErrors = validateRegistration(payload)
    setMessage(undefined)
    showErrors(validationErrors)
    if (Object.keys(validationErrors).length > 0) return

    inFlight.current = true
    setIsSubmitting(true)
    const result = await registerAccount(payload)
    inFlight.current = false
    setIsSubmitting(false)
    if (result.ok) {
      setValues({ email: '', password: '', display_name: '' })
      setRegisteredEmail(result.email)
    } else {
      showErrors(result.errors ?? {})
      setMessage(result.message)
    }
  }

  return (
    <div className="min-h-screen bg-paper">
      <header className="border-b border-line">
        <div className="mx-auto flex min-h-(--header-height) max-w-6xl items-center px-6">
          <Link
            to="/"
            aria-label="6Agents home"
            className="inline-flex items-center gap-3 font-bold tracking-tight text-ink"
          >
            <BrandMark />
            <span>6Agents</span>
          </Link>
        </div>
      </header>
      <main className="mx-auto w-full max-w-lg px-6 py-12 sm:py-16">
        <p className="mb-4 text-sm font-semibold text-accent-text">
          Your next chapter, together.
        </p>
        <h1
          ref={headingRef}
          tabIndex={-1}
          className="font-display text-4xl leading-tight font-bold tracking-tight text-ink sm:text-5xl"
        >
          {registeredEmail ? 'Your account is ready' : 'Create your account'}
        </h1>
        {registeredEmail ? (
          <p className="mt-5 text-base leading-relaxed text-muted">
            You’re registered with
            <strong className="mt-1 block font-semibold wrap-anywhere text-ink">
              {registeredEmail}
            </strong>
          </p>
        ) : (
          <>
            <p className="mt-4 mb-8 text-base leading-relaxed text-muted">
              Start bringing your team’s conversations and next steps together.
            </p>
            <form
              ref={formRef}
              noValidate
              onSubmit={submit}
              aria-label="Create account"
              aria-busy={isSubmitting}
              className="space-y-5"
            >
              <AuthField
                name="display_name"
                label="Display name"
                type="text"
                autoComplete="nickname"
                value={values.display_name}
                readOnly={isSubmitting}
                error={errors.display_name}
                onChange={(event) =>
                  updateField('display_name', event.target.value)
                }
              />
              <AuthField
                name="email"
                label="Email address"
                type="email"
                autoComplete="email"
                value={values.email}
                readOnly={isSubmitting}
                error={errors.email}
                onChange={(event) => updateField('email', event.target.value)}
              />
              <AuthField
                name="password"
                label="Password"
                type="password"
                autoComplete="new-password"
                value={values.password}
                readOnly={isSubmitting}
                error={errors.password}
                hint="At least 8 characters, with a letter and a number. Maximum 72 UTF-8 bytes; some characters use more than one byte."
                onChange={(event) =>
                  updateField('password', event.target.value)
                }
              />
              {message && (
                <p
                  ref={messageRef}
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
                className="w-full"
              >
                {isSubmitting ? 'Creating account…' : 'Create account'}
              </Button>
            </form>
          </>
        )}
        <div className="mt-8 flex flex-wrap gap-x-6">
          <Link
            to="/login"
            className="inline-flex min-h-11 items-center text-sm font-semibold text-accent-text underline underline-offset-4"
          >
            Sign in
          </Link>
          <Link
            to="/"
            className="inline-flex min-h-11 items-center text-sm font-semibold text-accent-text underline underline-offset-4"
          >
            Back to home
          </Link>
        </div>
      </main>
    </div>
  )
}
