import { useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router'
import { Button } from '@/components/Button'
import { acceptInvitation, InvitationRequestError } from './invitationsApi'

export function AcceptInvitationPage() {
  const { hash } = useLocation()
  return (
    <Acceptance
      key={hash}
      token={new URLSearchParams(hash.slice(1)).get('token') ?? ''}
    />
  )
}

function Acceptance({ token }: { token: string }) {
  const valid = /^[A-Za-z0-9_-]{43}$/.test(token)
  const [error, setError] = useState(
    valid
      ? ''
      : 'This invitation link is invalid. Ask your workspace administrator for a new invitation.',
  )
  const [pending, setPending] = useState(false)
  const [workspace, setWorkspace] = useState<{
    id: string
    name: string
  } | null>(null)
  const [unavailable, setUnavailable] = useState(false)
  const submitting = useRef(false)
  const lifecycle = useRef<AbortController | null>(null)
  const success = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    const controller = new AbortController()
    lifecycle.current = controller
    return () => controller.abort()
  }, [])
  useEffect(() => {
    if (workspace) success.current?.focus()
  }, [workspace])

  async function accept() {
    const signal = lifecycle.current?.signal
    if (submitting.current || !signal || signal.aborted) return
    submitting.current = true
    setPending(true)
    setError('')
    try {
      const result = await acceptInvitation(token, signal)
      if (!signal.aborted) setWorkspace(result)
    } catch (reason) {
      if (signal.aborted) return
      const status =
        reason instanceof InvitationRequestError ? reason.status : 0
      if (status === 400) setUnavailable(true)
      setError(
        status === 401
          ? 'Sign in or create an account with the invited email address, then return here and accept.'
          : status === 403
            ? 'Sign in with the email address that received this invitation, then try again.'
            : status === 400
              ? 'This invitation has expired, was already used, or is no longer available. Check your workspaces or ask for a new invitation.'
              : status === 429
                ? 'Too many attempts. Please wait 15 minutes before trying again.'
                : "We couldn't confirm acceptance. Check your workspaces before trying again.",
      )
    } finally {
      if (!signal.aborted) {
        submitting.current = false
        setPending(false)
      }
    }
  }

  return (
    <main className="min-h-screen bg-paper px-6 py-16 text-ink">
      <section className="mx-auto max-w-xl rounded-2xl border border-line p-6 sm:p-10">
        <p className="text-sm font-semibold text-accent-text">
          6AGENTS · WORKSPACE INVITATION
        </p>
        <h1
          ref={success}
          tabIndex={-1}
          className="mt-4 font-display text-3xl font-bold wrap-anywhere"
        >
          {workspace ? `You joined ${workspace.name}` : 'Join your team'}
        </h1>
        {workspace ? (
          <Link
            to={`/app/workspaces/${encodeURIComponent(workspace.id)}/members`}
            className="mt-6 inline-flex min-h-11 items-center font-semibold text-accent-text"
          >
            View workspace members
          </Link>
        ) : (
          <>
            <p className="mt-4 leading-relaxed text-muted">
              Accept to join as a member. Use the account with the email address
              that received this invitation.
            </p>
            {error && (
              <p role="alert" className="mt-4 leading-relaxed text-danger">
                {error}
              </p>
            )}
            {valid && !unavailable && (
              <Button
                type="button"
                variant="primary"
                disabled={pending}
                className="mt-6"
                onClick={() => void accept()}
              >
                {pending ? 'Joining…' : 'Accept invitation'}
              </Button>
            )}
            <p className="mt-6 text-sm leading-relaxed text-muted">
              Need to sign in or register? These links open a new tab. Return
              here afterward to accept your invitation.
            </p>
            <div className="mt-3 flex flex-wrap gap-6">
              <Link
                to="/login"
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-11 content-center font-semibold text-accent-text"
              >
                Sign in
              </Link>
              <Link
                to="/register"
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-11 content-center font-semibold text-accent-text"
              >
                Create account
              </Link>
            </div>
          </>
        )}
        <Link
          to="/app/workspaces"
          className="mt-6 inline-flex min-h-11 items-center font-semibold text-accent-text"
        >
          Your workspaces
        </Link>
      </section>
    </main>
  )
}
