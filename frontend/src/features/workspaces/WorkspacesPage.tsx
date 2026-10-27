import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Button } from '@/components/Button'
import { buttonStyles } from '@/components/buttonStyles'
import { useWorkspaceDefault } from './useWorkspaceDefault'
import { WorkspaceSwitcher } from './WorkspaceSwitcher'
import { WorkspaceDefaultSummary } from './WorkspaceDefaultSummary'
import { WorkspaceDirectory } from './WorkspaceDirectory'
import { WorkspaceActions } from './WorkspaceActions'
import { WorkspaceRowActions } from './WorkspaceRowActions'
import { WorkspaceCreateDialog } from './WorkspaceCreateDialog'
import { Icon } from '@/components/Icon'
import {
  createWorkspace,
  listWorkspaces,
  WorkspaceRequestError,
  type Workspace,
} from './workspacesApi'

type LoadState = 'loading' | 'ready' | 'unauthorized' | 'error'

export function WorkspacesPage() {
  const [workspaces, setWorkspaces] = useState<Workspace[]>([])
  const [state, setState] = useState<LoadState>('loading')
  const [attempt, setAttempt] = useState(0)
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [saving, setSaving] = useState(false)
  const [creating, setCreating] = useState(false)
  const createButtonRef = useRef<HTMLButtonElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const listTitleRef = useRef<HTMLHeadingElement>(null)
  const signInRef = useRef<HTMLAnchorElement>(null)
  const submitting = useRef(false)
  const loadController = useRef<AbortController | null>(null)

  const onUnauthorized = useCallback(() => {
    loadController.current?.abort()
    setWorkspaces([])
    setState('unauthorized')
    setCreating(false)
  }, [])

  const {
    defaultId,
    loaded: defaultLoaded,
    pending: defaultPending,
    disabled,
    error: defaultError,
    retry: retryDefault,
    select,
  } = useWorkspaceDefault(onUnauthorized)

  useEffect(() => {
    const controller = new AbortController()
    loadController.current = controller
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

  useEffect(() => {
    if (state === 'unauthorized') signInRef.current?.focus()
  }, [state])

  function retry() {
    retryDefault()
    setState('loading')
    setAttempt((value) => value + 1)
  }

  async function changeDefault(id: string | null) {
    setNotice('')
    const saved = await select(id)
    if (!saved) return
    const selected = workspaces.find((workspace) => workspace.id === id)
    setNotice(
      selected
        ? `${selected.name} is now your default. It will open automatically after you sign in.`
        : 'Default cleared. After you sign in, you’ll see all your workspaces.',
    )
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
      setCreating(false)
    } catch (reason) {
      if (reason instanceof WorkspaceRequestError && reason.status === 401) {
        setWorkspaces([])
        setState('unauthorized')
        setCreating(false)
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
          className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4"
        >
          <a href="/" className="text-xl font-bold tracking-tight">
            6Agents
          </a>
          {state === 'ready' && (
            <WorkspaceSwitcher onUnauthorized={onUnauthorized} />
          )}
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
      <main className="mx-auto max-w-7xl px-6 py-8">
        <div className="mb-7 flex flex-wrap items-center justify-between gap-5">
          <div>
            <h1
              ref={listTitleRef}
              tabIndex={-1}
              className="font-display text-3xl font-bold tracking-tight"
            >
              Your workspaces
            </h1>
            <p className="mt-2 text-sm text-muted">
              A shared home for your team's conversations and work.
            </p>
          </div>
          {state === 'ready' && (
            <button
              ref={createButtonRef}
              type="button"
              onClick={() => setCreating(true)}
              className="flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-lg bg-cobalt px-5 text-sm font-semibold text-white hover:bg-cobalt-deep sm:w-auto"
            >
              <Icon name="plus" />
              Create workspace
            </button>
          )}
        </div>
        {state === 'loading' && (
          <p role="status" className="py-8 text-muted">
            Loading your workspaces…
          </p>
        )}
        {state === 'unauthorized' && (
          <section
            className="rounded-xl border border-line p-6"
            aria-label="Sign in required"
          >
            <h2 className="text-xl font-semibold">
              Sign in to view your workspaces.
            </h2>
            <p className="mt-3 text-muted">
              Your session is missing or has expired. Once signed in, try again.
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <a
                ref={signInRef}
                href="/login"
                className={buttonStyles({ variant: 'primary' })}
              >
                Sign in
              </a>
              <Button variant="dark" onClick={retry}>
                Try again
              </Button>
            </div>
          </section>
        )}
        {state === 'error' && (
          <section className="rounded-xl border border-line p-6">
            <p role="alert">
              We couldn't load your workspaces. Please try again.
            </p>
            <Button variant="primary" className="mt-6" onClick={retry}>
              Try again
            </Button>
          </section>
        )}
        {state === 'ready' && (
          <section aria-label="Your workspace directory" className="min-w-0">
            <WorkspaceDefaultSummary
              workspace={workspaces.find(
                (workspace) => workspace.id === defaultId,
              )}
              state={
                defaultError ? 'error' : defaultLoaded ? 'ready' : 'loading'
              }
              pending={defaultPending}
              onClear={() => void changeDefault(null)}
            />
            {defaultError && (
              <div className="mb-4 rounded-lg border border-line p-4">
                <p role="alert">{defaultError}</p>
                <button
                  type="button"
                  onClick={retryDefault}
                  className="mt-2 min-h-11 font-semibold text-accent-text"
                >
                  Reload default workspace
                </button>
              </div>
            )}
            <WorkspaceDirectory
              workspaces={workspaces}
              defaultId={defaultLoaded ? defaultId : null}
              renderActions={(workspace) => (
                <WorkspaceRowActions
                  workspace={workspace}
                  isDefault={defaultLoaded && defaultId === workspace.id}
                  defaultDisabled={disabled}
                  onDefault={() =>
                    void changeDefault(
                      defaultId === workspace.id ? null : workspace.id,
                    )
                  }
                >
                  {(onBusyChange) => (
                    <WorkspaceActions
                      workspace={workspace}
                      onBusyChange={onBusyChange}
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
                      onUnauthorized={onUnauthorized}
                    />
                  )}
                </WorkspaceRowActions>
              )}
            />
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3 text-xs text-muted">
              <p>Manage a workspace from its ··· menu.</p>
              <button
                type="button"
                onClick={retry}
                className="min-h-11 cursor-pointer font-semibold text-accent-text"
              >
                Refresh list
              </button>
            </div>
            <p
              role="status"
              className="mt-2 text-sm wrap-anywhere text-accent-text"
            >
              {notice}
            </p>
          </section>
        )}
        {state === 'ready' && creating && (
          <WorkspaceCreateDialog
            name={name}
            error={error}
            saving={saving}
            inputRef={inputRef}
            returnFocus={createButtonRef}
            onNameChange={setName}
            onSubmit={submit}
            onClose={() => {
              setCreating(false)
              setName('')
              setError('')
            }}
          />
        )}
      </main>
    </div>
  )
}
