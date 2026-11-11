import { useEffect, useId, useRef, useState } from 'react'
import { Link } from 'react-router'
import { Icon } from '@/components/Icon'
import { getDefaultWorkspace, workspacePath } from './workspacePreferences'
import {
  listWorkspaces,
  WorkspaceRequestError,
  type Workspace,
} from './workspacesApi'

export type WorkspaceSwitcherProps = {
  currentWorkspace?: { id: string; name: string }
  onUnauthorized?: () => void
}
export function WorkspaceSwitcher({
  currentWorkspace,
  onUnauthorized,
}: WorkspaceSwitcherProps) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [items, setItems] = useState<Workspace[]>([])
  const [defaultId, setDefaultId] = useState<string | null>(null)
  const [state, setState] = useState<
    'loading' | 'ready' | 'error' | 'unauthorized'
  >('loading')
  const [attempt, setAttempt] = useState(0)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const id = useId()
  function start() {
    setItems([])
    setDefaultId(null)
    setQuery('')
    setState('loading')
    setOpen(true)
  }
  function close() {
    setOpen(false)
    trigger.current?.focus()
  }
  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    search.current?.focus()
    Promise.all([
      listWorkspaces(controller.signal),
      getDefaultWorkspace(controller.signal),
    ]).then(
      ([workspaces, selected]) => {
        if (controller.signal.aborted) return
        setItems(workspaces)
        setDefaultId(selected)
        setState('ready')
      },
      (reason: unknown) => {
        if (controller.signal.aborted) return
        setItems([])
        setDefaultId(null)
        if (reason instanceof WorkspaceRequestError && reason.status === 401) {
          setState('unauthorized')
          onUnauthorized?.()
        } else setState('error')
      },
    )
    function outside(event: PointerEvent) {
      if (
        event.target instanceof Node &&
        !root.current?.contains(event.target)
      ) {
        setOpen(false)
        if (
          event.target instanceof Element &&
          !event.target.closest(
            'a[href],button,input,select,textarea,[tabindex],[contenteditable="true"]',
          )
        ) {
          event.preventDefault()
          trigger.current?.focus()
        }
      }
    }
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault()
        setOpen(false)
        trigger.current?.focus()
      }
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('keydown', escape)
    return () => {
      controller.abort()
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [open, attempt, onUnauthorized])
  const visible = items
    .filter((workspace) =>
      workspace.name
        .toLocaleLowerCase()
        .includes(query.trim().toLocaleLowerCase()),
    )
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
  return (
    <div ref={root} className="relative min-w-0">
      <button
        ref={trigger}
        type="button"
        aria-expanded={open}
        aria-controls={id}
        aria-haspopup="dialog"
        aria-label={
          currentWorkspace
            ? `Switch workspace: ${currentWorkspace.name}`
            : 'Switch workspace'
        }
        onClick={() => (open ? close() : start())}
        className="flex min-h-11 max-w-64 min-w-0 items-center gap-1 rounded-lg border border-line px-2.5 text-sm font-semibold sm:gap-2 sm:px-3"
      >
        <span className="truncate">
          {currentWorkspace?.name ?? 'Switch workspace'}
        </span>
        <Icon name="chevron" />
      </button>
      {open && (
        <div
          id={id}
          role="dialog"
          aria-label="Switch workspace"
          className="fixed top-24 right-6 left-6 z-30 mt-2 rounded-xl border border-line bg-paper p-4 shadow-lg sm:absolute sm:top-full sm:right-0 sm:left-auto sm:w-80"
        >
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 className="font-semibold">Switch workspace</h2>
            <button
              type="button"
              aria-label="Close workspace switcher"
              onClick={close}
              className="min-h-11 px-2 text-sm text-accent-text"
            >
              Close
            </button>
          </div>
          <label className="block text-sm font-semibold">
            Find a workspace
            <input
              ref={search}
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              className="mt-2 min-h-11 w-full rounded-lg border border-muted bg-paper px-3 text-ink"
            />
          </label>
          {state === 'loading' && (
            <p role="status" className="mt-4 text-sm text-muted">
              Loading workspaces…
            </p>
          )}
          {state === 'error' && (
            <div className="mt-4">
              <p role="alert" className="text-sm">
                We couldn't load your workspaces.
              </p>
              <button
                type="button"
                onClick={() => {
                  setState('loading')
                  setItems([])
                  setAttempt((value) => value + 1)
                }}
                className="mt-2 min-h-11 text-sm font-semibold text-accent-text"
              >
                Try again
              </button>
            </div>
          )}
          {state === 'unauthorized' && (
            <p role="alert" className="mt-4 text-sm">
              Sign in to switch workspaces.
            </p>
          )}
          {state === 'ready' &&
            (items.length === 0 ? (
              <p className="mt-4 text-sm text-muted">No workspaces yet.</p>
            ) : visible.length === 0 ? (
              <p className="mt-4 text-sm text-muted">No matching workspaces.</p>
            ) : (
              <ul className="mt-3 max-h-64 overflow-y-auto">
                {visible.map((workspace) => (
                  <li key={workspace.id}>
                    <Link
                      to={workspacePath(workspace.id)}
                      aria-current={
                        workspace.id === currentWorkspace?.id
                          ? 'page'
                          : undefined
                      }
                      onClick={close}
                      className="flex min-h-12 items-center justify-between gap-3 rounded-lg px-2 py-3 text-sm hover:bg-periwinkle/20"
                    >
                      <span className="min-w-0 wrap-anywhere">
                        {workspace.name}
                      </span>
                      <span className="shrink-0 text-xs text-muted">
                        {workspace.id === currentWorkspace?.id ? 'Current' : ''}
                        {workspace.id === defaultId ? ' · Default' : ''}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            ))}
          <Link
            to="/app/workspaces"
            onClick={close}
            className="mt-3 flex min-h-11 items-center border-t border-line pt-3 text-sm font-semibold text-accent-text"
          >
            Workspace directory
          </Link>
        </div>
      )}
    </div>
  )
}
