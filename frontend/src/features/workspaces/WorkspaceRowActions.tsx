import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { Icon } from '@/components/Icon'
import type { Workspace } from './workspacesApi'

export type WorkspaceRowActionsProps = {
  workspace: Workspace
  isDefault: boolean
  defaultDisabled: boolean
  onDefault: () => void
  children: (onBusyChange: (busy: boolean) => void) => ReactNode
}

export function WorkspaceRowActions({
  workspace,
  isDefault,
  defaultDisabled,
  onDefault,
  children,
}: WorkspaceRowActionsProps) {
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const firstAction = useRef<HTMLAnchorElement>(null)
  const id = useId()
  function close() {
    if (busy) return
    setOpen(false)
    trigger.current?.focus()
  }
  useEffect(() => {
    if (!open) return
    firstAction.current?.focus()
  }, [open])
  useEffect(() => {
    if (!open || busy) return
    function outside(event: PointerEvent) {
      if (
        event.target instanceof Node &&
        !root.current?.contains(event.target)
      ) {
        setOpen(false)
        if (
          event.target instanceof Element &&
          !event.target.closest(
            'a[href],button,input,select,textarea,[tabindex]',
          )
        )
          trigger.current?.focus()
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
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [open, busy])
  const formatDate = (value: string) =>
    new Date(value).toLocaleDateString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    })
  return (
    <div
      ref={root}
      className="relative"
      onBlur={(event) => {
        if (
          !busy &&
          event.relatedTarget instanceof Node &&
          !event.currentTarget.contains(event.relatedTarget)
        )
          setOpen(false)
      }}
    >
      <button
        ref={trigger}
        type="button"
        aria-label={`Manage ${workspace.name}`}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        aria-haspopup="dialog"
        onClick={() => (open ? close() : setOpen(true))}
        className="flex size-11 cursor-pointer items-center justify-center rounded-lg border border-line hover:bg-periwinkle/20"
      >
        <Icon name="more" />
      </button>
      {open && (
        <div
          id={id}
          role="dialog"
          aria-label={`Actions for ${workspace.name}`}
          className="absolute top-full right-0 z-20 mt-2 w-[min(20rem,calc(100vw-3rem))] rounded-xl border border-line bg-paper p-4 text-left text-sm shadow-lg"
        >
          <div className="mb-2 flex items-start justify-between gap-3">
            <p className="min-w-0 content-center font-semibold wrap-anywhere">
              {workspace.name}
            </p>
            <button
              type="button"
              disabled={busy}
              aria-label="Close workspace actions"
              onClick={close}
              className="flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-lg hover:bg-periwinkle/20"
            >
              <Icon name="close" />
            </button>
          </div>
          <dl className="mb-3 grid grid-cols-[4rem_1fr] gap-x-3 gap-y-1 text-xs">
            <dt className="text-muted">Created</dt>
            <dd>
              <time dateTime={workspace.created_at}>
                {formatDate(workspace.created_at)}
              </time>
            </dd>
            <dt className="text-muted">Updated</dt>
            <dd>
              <time dateTime={workspace.updated_at}>
                {formatDate(workspace.updated_at)}
              </time>
            </dd>
          </dl>
          <a
            ref={firstAction}
            href={`/app/workspaces/${encodeURIComponent(workspace.id)}/members`}
            className="flex min-h-11 items-center font-semibold text-accent-text"
          >
            View members
          </a>
          <button
            type="button"
            disabled={defaultDisabled}
            onClick={onDefault}
            aria-label={`${isDefault ? 'Clear default' : 'Set default'} for ${workspace.name}`}
            className="flex min-h-11 w-full cursor-pointer items-center text-left font-semibold text-accent-text disabled:opacity-50"
          >
            {isDefault ? 'Clear default' : 'Set as default'}
          </button>
          <p className="mb-3 text-xs text-muted">
            {isDefault
              ? 'Clearing this default shows all your workspaces after sign-in.'
              : 'Open this workspace automatically after you sign in.'}
          </p>
          {children(setBusy)}
        </div>
      )}
    </div>
  )
}
