import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Button } from '@/components/Button'
import { buttonStyles } from '@/components/buttonStyles'
import { WorkspaceActions } from './WorkspaceActions'
import {
  createWorkspace,
  listWorkspaces,
  WorkspaceRequestError,
  type Workspace,
} from './workspacesApi'

type LoadState = 'loading' | 'ready' | 'unauthorized' | 'error'
const roleLabels = { owner: 'Owner', admin: 'Admin', member: 'Member' } as const

export function WorkspacesPage() {
  const [workspaces, setWorkspaces] = useState<Workspace[]>([])
  const [state, setState] = useState<LoadState>('loading')
  const [attempt, setAttempt] = useState(0)
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [saving, setSaving] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const listTitleRef = useRef<HTMLHeadingElement>(null)
  const submitting = useRef(false)

  useEffect(() => {
    const controller = new AbortController()
    listWorkspaces(controller.signal).then(
      (items) => {
        if (controller.signal.aborted) return
        setWorkspaces(items)
        setState('ready')
      },
      (reason: unknown) => {
        if (controller.signal.aborted) return
        setState(
          reason instanceof WorkspaceRequestError && reason.status === 401
            ? 'unauthorized'
            : 'error',
        )
      },
    )
    return () => controller.abort()
  }, [attempt])

  function retry() {
    setState('loading')
    setAttempt((value) => value + 1)
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (submitting.current) return
    setError('')
    setNotice('')
    const trimmedName = name.trim()
    if ([...trimmedName].length < 1 || [...trimmedName].length > 100) {
      setError('Use 1 to 100 characters for your workspace name.')
      inputRef.current?.focus()
      return
    }
    submitting.current = true
    setSaving(true)
    try {
      const workspace = await createWorkspace(trimmedName)
      setWorkspaces((items) => [workspace, ...items])
      setName('')
      setNotice(`${workspace.name} created. You are the owner.`)
      inputRef.current?.focus()
    } catch (reason) {
      if (reason instanceof WorkspaceRequestError && reason.status === 401) {
        setWorkspaces([])
        setState('unauthorized')
      } else {
        setError(
          reason instanceof WorkspaceRequestError && reason.status === 422
            ? 'Use 1 to 100 characters for your workspace name.'
            : "We couldn't confirm your workspace was created. Refresh the list before trying again.",
        )
      }
    } finally {
      submitting.current = false
      setSaving(false)
    }
  }

  return (
    <div className="min-h-screen bg-paper text-ink">
      <header className="border-b border-line px-6 py-5">
        <nav
          aria-label="Workspace navigation"
          className="mx-auto flex max-w-5xl items-center justify-between gap-4"
        >
          <a href="/" className="text-xl font-bold tracking-tight">
            6Agents
          </a>
          <span className="hidden text-sm text-muted sm:inline">
            Your team, in one place
          </span>
          <a
            href="/profile"
            className="min-h-11 content-center text-sm font-semibold text-accent-text"
          >
            My profile
          </a>
        </nav>
      </header>
      <main className="mx-auto max-w-5xl px-6 py-12 sm:py-16">
        <p className="mb-3 text-sm font-semibold text-accent-text">
          TEAM COLLABORATION
        </p>
        <h1 className="font-display text-4xl font-bold tracking-tight sm:text-5xl">
          Your workspaces
        </h1>
        <p className="mt-4 max-w-xl leading-relaxed text-muted">
          A shared home for your team's conversations and work.
        </p>
        {state === 'loading' && (
          <p role="status" className="mt-10 text-muted">
            Loading your workspaces…
          </p>
        )}
        {state === 'unauthorized' && (
          <section
            className="mt-10 rounded-2xl border border-line p-6"
            aria-label="Sign in required"
          >
            <h2 className="text-xl font-semibold">
              Sign in to view your workspaces.
            </h2>
            <p className="mt-3 text-muted">
              Your session is missing or has expired. Once signed in, try again.
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <a href="/login" className={buttonStyles({ variant: 'primary' })}>
                Sign in
              </a>
              <Button variant="dark" onClick={retry}>
                Try again
              </Button>
            </div>
          </section>
        )}
        {state === 'error' && (
          <section className="mt-10 rounded-2xl border border-line p-6">
            <p role="alert">
              We couldn't load your workspaces. Please try again.
            </p>
            <Button variant="primary" className="mt-6" onClick={retry}>
              Try again
            </Button>
          </section>
        )}
        {state === 'ready' && (
          <div className="mt-10 grid gap-10 md:grid-cols-[1fr_340px]">
            <section aria-labelledby="workspace-list-title" className="min-w-0">
              <div className="mb-5 flex flex-wrap items-center justify-between gap-4">
                <h2
                  id="workspace-list-title"
                  ref={listTitleRef}
                  tabIndex={-1}
                  className="text-xl font-semibold"
                >
                  Your teams
                </h2>
                <button
                  type="button"
                  className="cursor-pointer text-sm font-semibold text-accent-text"
                  onClick={retry}
                >
                  Refresh list
                </button>
              </div>
              {workspaces.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-line p-8">
                  <h3 className="text-lg font-semibold">No workspaces yet.</h3>
                  <p className="mt-3 leading-relaxed text-muted">
                    Create your first workspace to give your team a place to get
                    started.
                  </p>
                </div>
              ) : (
                <ul className="space-y-4">
                  {workspaces.map((workspace) => (
                    <li
                      key={workspace.id}
                      className="rounded-2xl border border-line p-6"
                    >
                      <h3 className="text-xl font-semibold wrap-anywhere">
                        {workspace.name}
                      </h3>
                      <p className="mt-3 text-sm text-muted">
                        {roleLabels[workspace.role]}
                      </p>
                      <a
                        href={`/app/workspaces/${encodeURIComponent(workspace.id)}/members`}
                        className="mt-4 inline-flex min-h-11 items-center font-semibold text-accent-text"
                      >
                        View members
                        <span className="sr-only"> of {workspace.name}</span>
                      </a>
                      <WorkspaceActions
                        workspace={workspace}
                        onUpdated={(updated) => {
                          setWorkspaces((items) =>
                            items.map((item) =>
                              item.id === updated.id ? updated : item,
                            ),
                          )
                          setNotice(`Workspace renamed to ${updated.name}.`)
                        }}
                        onDeleted={(id) => {
                          setWorkspaces((items) =>
                            items.filter((item) => item.id !== id),
                          )
                          setNotice(`${workspace.name} deleted.`)
                          listTitleRef.current?.focus()
                        }}
                        onUnauthorized={() => {
                          setWorkspaces([])
                          setState('unauthorized')
                        }}
                      />
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section
              className="self-start rounded-2xl border border-line p-6"
              aria-labelledby="workspace-create-title"
            >
              <h2 id="workspace-create-title" className="text-xl font-semibold">
                Start a workspace
              </h2>
              <p className="mt-3 text-sm leading-relaxed text-muted">
                You'll be its owner. Choose a name your team will recognize.
              </p>
              <form onSubmit={submit} noValidate className="mt-6">
                <label
                  htmlFor="workspace-name"
                  className="block text-sm font-semibold"
                >
                  Workspace name
                </label>
                <input
                  id="workspace-name"
                  ref={inputRef}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  aria-invalid={Boolean(error)}
                  aria-describedby={
                    error
                      ? 'workspace-name-help workspace-error'
                      : 'workspace-name-help'
                  }
                  className="mt-2 min-h-12 w-full rounded-lg border border-muted bg-paper px-3 text-ink focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-accent-text"
                />
                <p id="workspace-name-help" className="mt-2 text-sm text-muted">
                  1–100 characters. For example, Design team.
                </p>
                {error && (
                  <p
                    id="workspace-error"
                    role="alert"
                    className="mt-4 text-sm leading-relaxed"
                  >
                    {error}
                  </p>
                )}
                <Button
                  type="submit"
                  variant="primary"
                  disabled={saving}
                  className="mt-6 w-full disabled:cursor-wait disabled:opacity-60"
                >
                  {saving ? 'Creating…' : 'Create workspace'}
                </Button>
              </form>
              <p
                role="status"
                className="mt-4 text-sm leading-relaxed wrap-anywhere text-accent-text"
              >
                {notice}
              </p>
            </section>
          </div>
        )}
      </main>
    </div>
  )
}
