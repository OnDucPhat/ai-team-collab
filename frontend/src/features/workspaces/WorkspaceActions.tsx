import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { Button } from '@/components/Button'
import {
  deleteWorkspace,
  updateWorkspace,
  WorkspaceRequestError,
  type Workspace,
} from './workspacesApi'

type WorkspaceActionsProps = {
  workspace: Workspace
  onUpdated: (workspace: Workspace) => void
  onDeleted: (id: string) => void
  onUnauthorized: () => void
  onBusyChange?: (busy: boolean) => void
}

export function WorkspaceActions({
  workspace,
  onUpdated,
  onDeleted,
  onUnauthorized,
  onBusyChange,
}: WorkspaceActionsProps) {
  const [mode, setMode] = useState<'idle' | 'edit' | 'delete'>('idle')
  const [name, setName] = useState(workspace.name)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const request = useRef<AbortController | null>(null)
  const input = useRef<HTMLInputElement>(null)
  const cancelDelete = useRef<HTMLButtonElement>(null)
  const editButton = useRef<HTMLButtonElement>(null)
  const deleteButton = useRef<HTMLButtonElement>(null)
  const lastAction = useRef<'edit' | 'delete' | null>(null)
  const id = useId()

  useEffect(() => () => request.current?.abort(), [])
  useEffect(() => {
    if (mode === 'edit') input.current?.focus()
    else if (mode === 'delete') cancelDelete.current?.focus()
    else if (lastAction.current === 'edit') editButton.current?.focus()
    else if (lastAction.current === 'delete') deleteButton.current?.focus()
  }, [mode])

  function start(action: 'edit' | 'delete') {
    lastAction.current = action
    setName(workspace.name)
    setError('')
    setMode(action)
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (request.current) return
    setError('')
    const trimmed = name.trim()
    if (
      mode === 'edit' &&
      ([...trimmed].length < 1 ||
        [...trimmed].length > 100 ||
        /\p{Cc}/u.test(name))
    ) {
      setError(
        'Use 1 to 100 characters without control characters for your workspace name.',
      )
      input.current?.focus()
      return
    }
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    onBusyChange?.(true)
    try {
      if (mode === 'edit') {
        const updated = await updateWorkspace(
          workspace.id,
          trimmed,
          controller.signal,
        )
        if (controller.signal.aborted) return
        onUpdated(updated)
        setMode('idle')
      } else {
        await deleteWorkspace(workspace.id, controller.signal)
        if (controller.signal.aborted) return
        onDeleted(workspace.id)
      }
    } catch (reason) {
      if (controller.signal.aborted) return
      const status =
        reason instanceof WorkspaceRequestError ? reason.status : undefined
      if (status === 401) onUnauthorized()
      else
        setError(
          status === 403
            ? 'Your permission or browser origin does not allow this change. Refresh the list before trying again.'
            : status === 404
              ? 'This workspace is no longer available. Refresh the list.'
              : status === 422
                ? 'Use 1 to 100 characters without control characters for your workspace name.'
                : "We couldn't confirm the change. Refresh the list before trying again.",
        )
    } finally {
      if (!controller.signal.aborted) {
        request.current = null
        setBusy(false)
        onBusyChange?.(false)
      }
    }
  }

  if (workspace.role === 'member') return null
  return (
    <section
      aria-label={`Manage ${workspace.name}`}
      className="mt-3 border-t border-line pt-2"
    >
      {mode === 'idle' ? (
        <div className="flex flex-col">
          <button
            type="button"
            ref={editButton}
            onClick={() => start('edit')}
            className="min-h-11 cursor-pointer text-left text-sm font-semibold text-accent-text"
          >
            Edit workspace
          </button>
          {workspace.role === 'owner' && (
            <button
              type="button"
              ref={deleteButton}
              onClick={() => start('delete')}
              className="min-h-11 cursor-pointer text-left text-sm font-semibold text-danger"
            >
              Delete workspace
            </button>
          )}
        </div>
      ) : (
        <form
          onSubmit={submit}
          noValidate
          aria-label={
            mode === 'edit'
              ? `Rename ${workspace.name}`
              : `Delete ${workspace.name}`
          }
          aria-busy={busy}
        >
          {mode === 'edit' ? (
            <>
              <label
                htmlFor={`${id}-name`}
                className="block text-sm font-semibold"
              >
                New workspace name
              </label>
              <input
                id={`${id}-name`}
                ref={input}
                value={name}
                readOnly={busy}
                onChange={(event) => setName(event.target.value)}
                aria-invalid={Boolean(error)}
                aria-describedby={error ? `${id}-error` : undefined}
                className="mt-2 min-h-12 w-full rounded-lg border border-muted bg-paper px-3 text-ink"
              />
            </>
          ) : (
            <p className="text-sm leading-relaxed wrap-anywhere">
              Delete “{workspace.name}” and all its memberships? This cannot be
              undone. User accounts will not be deleted.
            </p>
          )}
          {error && (
            <p
              id={`${id}-error`}
              role="alert"
              className="mt-3 text-sm leading-relaxed text-danger"
            >
              {error}
            </p>
          )}
          <div className="mt-4 flex flex-wrap gap-3">
            <Button
              type="submit"
              variant="primary"
              disabled={busy}
              className="min-h-11 min-w-0 rounded-lg px-4"
            >
              {busy
                ? mode === 'edit'
                  ? 'Saving…'
                  : 'Deleting…'
                : mode === 'edit'
                  ? 'Save name'
                  : 'Confirm deletion'}
            </Button>
            <button
              type="button"
              ref={cancelDelete}
              disabled={busy}
              onClick={() => {
                setMode('idle')
                setError('')
              }}
              className="min-h-11 cursor-pointer rounded-lg border border-line px-3 text-sm font-semibold text-accent-text hover:bg-periwinkle/20 disabled:cursor-wait disabled:opacity-60"
            >
              Cancel
            </button>
          </div>
        </form>
      )}
    </section>
  )
}
