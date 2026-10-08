import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useParams } from 'react-router'
import { Button } from '@/components/Button'
import { WorkspaceMemberRow } from './components/WorkspaceMemberRow'
import {
  changeMemberRole,
  listMembers,
  MemberRequestError,
  type WorkspaceMember,
  type WorkspaceMembers,
  type WorkspaceRole,
} from './membersApi'

type LoadState = 'loading' | 'ready' | 'error' | 'unauthorized' | 'unavailable'

export function WorkspaceMembersPage() {
  const { workspaceId = '' } = useParams()
  return <MembersContent key={workspaceId} workspaceId={workspaceId} />
}

function MembersContent({ workspaceId }: { workspaceId: string }) {
  const [data, setData] = useState<WorkspaceMembers | null>(null)
  const [state, setState] = useState<LoadState>('loading')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [pending, setPending] = useState(false)
  const controller = useRef<AbortController | null>(null)
  const submitting = useRef(false)

  const showAccessError = useCallback((reason: unknown) => {
    if (
      reason instanceof MemberRequestError &&
      [401, 404].includes(reason.status)
    ) {
      setData(null)
      setNotice('')
      setState(reason.status === 401 ? 'unauthorized' : 'unavailable')
      setError(
        reason.status === 401
          ? 'Sign in to view workspace members.'
          : 'This workspace is no longer available to you.',
      )
      return true
    }
    return false
  }, [])

  const refresh = useCallback(
    async (success = '', feedback = '') => {
      const signal = controller.current?.signal
      if (!signal || signal.aborted) return
      setData(null)
      setState('loading')
      setError('')
      setNotice('')
      try {
        const result = await listMembers(workspaceId, signal)
        if (signal.aborted) return
        setData(result)
        setState('ready')
        setNotice(success)
        setError(feedback)
      } catch (reason) {
        if (signal.aborted || showAccessError(reason)) return
        setState('error')
        setError(
          success
            ? "Your change was saved, but we couldn't refresh the member list. Try again to see the latest members."
            : "We couldn't load the member list. Please try again.",
        )
      }
    },
    [workspaceId, showAccessError],
  )

  useEffect(() => {
    const lifecycle = new AbortController()
    controller.current = lifecycle
    submitting.current = false
    void refresh()
    return () => lifecycle.abort()
  }, [refresh])

  async function saveRole(member: WorkspaceMember, role: WorkspaceRole) {
    const signal = controller.current?.signal
    if (submitting.current || !signal || signal.aborted) return
    submitting.current = true
    setPending(true)
    setError('')
    setNotice('')
    try {
      await changeMemberRole(workspaceId, member.user_id, role, signal)
      if (!signal.aborted) await refresh('Role updated.')
    } catch (reason) {
      if (signal.aborted || showAccessError(reason)) return
      const message =
        reason instanceof MemberRequestError && reason.status === 403
          ? 'Your permissions may have changed. Review the updated member list.'
          : reason instanceof MemberRequestError && reason.status === 409
            ? 'A workspace must keep at least one owner. Make another member an owner first.'
            : "We couldn't confirm the change. Check the refreshed list before trying again."
      await refresh('', message)
    } finally {
      if (!signal.aborted) {
        submitting.current = false
        setPending(false)
      }
    }
  }

  const currentRole = data?.members.find(
    (member) => member.user_id === data.current_user_id,
  )?.role

  return (
    <div className="min-h-screen bg-paper text-ink">
      <header className="border-b border-line px-6 py-5">
        <nav
          aria-label="Member navigation"
          className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-4"
        >
          <Link
            to="/app/workspaces"
            className="min-h-11 content-center font-semibold text-accent-text"
          >
            Back to workspaces
          </Link>
          <Link
            to="/profile"
            className="min-h-11 content-center text-sm font-semibold text-accent-text"
          >
            My profile
          </Link>
        </nav>
      </header>
      <main className="mx-auto max-w-5xl px-6 py-12 sm:py-16">
        <p className="mb-3 text-sm font-semibold text-accent-text">
          PEOPLE & PERMISSIONS
        </p>
        <h1 className="font-display text-3xl font-bold wrap-anywhere sm:text-4xl">
          {data ? `${data.workspace.name} members` : 'Workspace members'}
        </h1>
        <p role="status" className="mt-4 text-sm text-muted">
          {state === 'loading' ? 'Loading members…' : notice}
        </p>
        {error && (
          <p
            role="alert"
            className="mt-4 rounded-lg border border-line p-4 leading-relaxed"
          >
            {error}
          </p>
        )}
        {state === 'unauthorized' && (
          <Link
            to="/login"
            className="mt-6 inline-block font-semibold text-accent-text"
          >
            Sign in
          </Link>
        )}
        {state === 'error' && (
          <Button
            type="button"
            variant="primary"
            className="mt-6"
            onClick={() => void refresh()}
          >
            Try again
          </Button>
        )}
        {state === 'ready' && data && (
          <>
            <div className="mt-8 flex flex-wrap items-center justify-between gap-4">
              <p className="text-sm text-muted">
                {data.members.length} members · Your role: {currentRole}
              </p>
              <Button
                type="button"
                variant="dark"
                disabled={pending}
                onClick={() => void refresh()}
              >
                Refresh members
              </Button>
            </div>
            <ul aria-label="Workspace members" className="mt-6 space-y-4">
              {data.members.map((member) => (
                <WorkspaceMemberRow
                  key={member.user_id}
                  member={member}
                  isSelf={member.user_id === data.current_user_id}
                  canManage={currentRole === 'owner'}
                  pending={pending}
                  onRoleChange={(target, role) => void saveRole(target, role)}
                />
              ))}
            </ul>
          </>
        )}
      </main>
    </div>
  )
}
