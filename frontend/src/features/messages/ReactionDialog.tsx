import { useEffect, useRef, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

export type ReactionDialogProps = {
  title: string
  onClose: () => void
  children: ReactNode
}

export function ReactionDialog({
  title,
  onClose,
  children,
}: ReactionDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const close = useRef(onClose)
  useEffect(() => {
    close.current = onClose
  }, [onClose])
  useEffect(() => {
    const trigger = document.activeElement as HTMLElement | null
    const element = dialog.current
    if (element?.showModal) element.showModal()
    else if (element) element.open = true
    element?.querySelector('button')?.focus()
    return () => {
      element?.close?.()
      if (trigger?.isConnected) trigger.focus()
    }
  }, [])
  return createPortal(
    <dialog
      ref={dialog}
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault()
        close.current()
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.defaultPrevented) {
          event.preventDefault()
          event.stopPropagation()
          close.current()
        }
      }}
      className="fixed inset-0 m-auto max-h-[90dvh] w-[min(26rem,calc(100vw-2rem))] overflow-y-auto rounded-2xl border border-line bg-paper p-4 text-ink shadow-xl backdrop:bg-ink/40"
    >
      <div className="mb-3 flex items-center justify-between gap-3">
        <h4 className="font-semibold">{title}</h4>
        <button
          type="button"
          onClick={onClose}
          className="min-h-11 px-2 text-sm font-semibold text-accent-text"
        >
          Close
        </button>
      </div>
      {children}
    </dialog>,
    document.body,
  )
}
