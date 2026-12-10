import { useEffect, useRef, type FormEvent, type RefObject } from 'react'
import { Icon } from '@/components/Icon'

export type WorkspaceCreateDialogProps = {
  name: string
  error: string
  saving: boolean
  inputRef: RefObject<HTMLInputElement>
  returnFocus: RefObject<HTMLButtonElement>
  onNameChange: (name: string) => void
  onSubmit: (event: FormEvent<HTMLFormElement>) => void
  onClose: () => void
}

export function WorkspaceCreateDialog({
  name,
  error,
  saving,
  inputRef,
  returnFocus,
  onNameChange,
  onSubmit,
  onClose,
}: WorkspaceCreateDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = dialogRef.current
    const trigger = returnFocus.current
    dialog?.showModal()
    inputRef.current?.focus()
    return () => {
      dialog?.close()
      if (trigger?.isConnected) trigger.focus()
    }
  }, [inputRef, returnFocus])

  return (
    <dialog
      ref={dialogRef}
      aria-modal="true"
      aria-labelledby="workspace-create-title"
      onCancel={(event) => {
        event.preventDefault()
        if (!saving) onClose()
      }}
      className="m-auto max-h-[calc(100dvh-3rem)] w-[min(26rem,calc(100%-3rem))] overflow-y-auto rounded-xl border border-line bg-paper p-6 text-ink shadow-xl backdrop:bg-ink/20"
    >
      <div className="flex items-center justify-between gap-4">
        <h2 id="workspace-create-title" className="text-xl font-semibold">
          Create workspace
        </h2>
        <button
          type="button"
          disabled={saving}
          onClick={onClose}
          aria-label="Close create workspace"
          className="flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-lg border border-line hover:bg-periwinkle/20 disabled:opacity-50"
        >
          <Icon name="close" />
        </button>
      </div>
      <p className="mt-3 text-sm text-muted">
        You'll be its owner. Choose a name your team will recognize.
      </p>
      <form onSubmit={onSubmit} noValidate aria-busy={saving} className="mt-6">
        <label htmlFor="workspace-name" className="block text-sm font-semibold">
          Workspace name
        </label>
        <input
          id="workspace-name"
          ref={inputRef}
          value={name}
          readOnly={saving}
          onChange={(event) => onNameChange(event.target.value)}
          aria-invalid={Boolean(error)}
          aria-describedby={
            error
              ? 'workspace-name-help workspace-error'
              : 'workspace-name-help'
          }
          className="mt-2 min-h-11 w-full rounded-lg border border-line bg-paper px-3 text-base text-ink"
        />
        <p id="workspace-name-help" className="mt-2 text-sm text-muted">
          1–100 characters. For example, Design team.
        </p>
        {error && (
          <p
            id="workspace-error"
            role="alert"
            className="mt-4 text-sm leading-relaxed text-danger"
          >
            {error}
          </p>
        )}
        <div className="mt-6 flex flex-wrap justify-end gap-3">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="min-h-11 cursor-pointer rounded-lg border border-line px-4 text-sm font-semibold hover:bg-periwinkle/20 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="min-h-11 cursor-pointer rounded-lg bg-cobalt px-4 text-sm font-semibold text-white hover:bg-cobalt-deep disabled:cursor-wait disabled:opacity-60"
          >
            {saving ? 'Creating…' : 'Create workspace'}
          </button>
        </div>
      </form>
    </dialog>
  )
}
