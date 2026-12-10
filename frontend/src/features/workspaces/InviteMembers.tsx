import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { Button } from '@/components/Button'
import { inviteMember, InvitationRequestError } from './invitationsApi'

type InviteMembersProps = {
  workspaceId: string
  onAccessError: (status: number) => void
}

export function InviteMembers({
  workspaceId,
  onAccessError,
}: InviteMembersProps) {
  const id = useId()
  const [email, setEmail] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [canResend, setCanResend] = useState(false)
  const [pending, setPending] = useState(false)
  const submitting = useRef(false)
  const input = useRef<HTMLInputElement>(null)
  const lifecycle = useRef<AbortController | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    lifecycle.current = controller
    return () => controller.abort()
  }, [])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    await send(false)
  }

  async function send(resend: boolean) {
    const signal = lifecycle.current?.signal
    if (submitting.current || !signal || signal.aborted) return
    submitting.current = true
    setPending(true)
    setError('')
    setNotice('')
    try {
      await inviteMember(workspaceId, email.trim(), signal, resend)
      if (signal.aborted) return
      setEmail('')
      setCanResend(false)
      setNotice(
        'Invitation queued for email delivery. The link expires in 7 days.',
      )
      input.current?.focus()
    } catch (reason) {
      if (signal.aborted) return
      const status =
        reason instanceof InvitationRequestError ? reason.status : 0
      setCanResend(status === 409)
      if ([401, 403, 404].includes(status)) {
        onAccessError(status)
        return
      }
      setError(
        status === 409
          ? 'This person is already a member or has a pending invitation.'
          : status === 422
            ? 'Enter a valid email address.'
            : status === 429
              ? 'Too many invitations. Please wait 15 minutes before trying again.'
              : status === 503
                ? 'Email delivery is not configured. Please contact your administrator.'
                : "We couldn't confirm the invitation. Please try again; an existing pending invite will not be duplicated.",
      )
    } finally {
      if (!signal.aborted) {
        submitting.current = false
        setPending(false)
      }
    }
  }

  return (
    <section
      aria-labelledby={`${id}-title`}
      className="mt-8 rounded-2xl border border-line p-6"
    >
      <h2 id={`${id}-title`} className="text-xl font-semibold">
        Invite a teammate
      </h2>
      <p className="mt-3 text-sm leading-relaxed text-muted">
        Send an email invitation. They will join as a member after accepting
        with the same email address.
      </p>
      <form className="mt-5" onSubmit={submit}>
        <label htmlFor={`${id}-email`} className="block text-sm font-semibold">
          Email address
        </label>
        <input
          id={`${id}-email`}
          ref={input}
          type="email"
          required
          maxLength={254}
          autoComplete="email"
          value={email}
          onChange={(event) => {
            setEmail(event.target.value)
            setCanResend(false)
          }}
          readOnly={pending}
          aria-describedby={error ? `${id}-error` : undefined}
          className="mt-2 min-h-12 w-full rounded-lg border border-muted bg-paper px-3 text-ink"
        />
        {error && (
          <p
            id={`${id}-error`}
            role="alert"
            className="mt-3 text-sm leading-relaxed text-danger"
          >
            {error}
          </p>
        )}
        <Button
          type="submit"
          variant="primary"
          disabled={pending}
          className="mt-4"
        >
          {pending ? 'Sending…' : 'Send invitation'}
        </Button>
      </form>
      {canResend && (
        <div className="mt-4">
          <p className="text-sm leading-relaxed text-muted">
            If the invitation email was lost, resend it. The previous link will
            stop working. Existing members cannot be invited again.
          </p>
          <Button
            type="button"
            variant="dark"
            disabled={pending}
            className="mt-3"
            onClick={() => void send(true)}
          >
            Resend invitation
          </Button>
        </div>
      )}
      <p
        role="status"
        className="mt-3 text-sm leading-relaxed text-accent-text"
      >
        {notice}
      </p>
    </section>
  )
}
