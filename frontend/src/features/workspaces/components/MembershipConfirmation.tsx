import { useEffect, useRef } from 'react'
import { Button } from '@/components/Button'

export type MembershipConfirmationProps = {
  title: string
  leaving: boolean
  pending: boolean
  returnFocus: HTMLElement | null
  onCancel: () => void
  onConfirm: () => void
}

export function MembershipConfirmation({
  title,
  leaving,
  pending,
  returnFocus,
  onCancel,
  onConfirm,
}: MembershipConfirmationProps) {
  const dialogRef = useRef<HTMLDialogElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    const dialog = dialogRef.current
    dialog?.showModal()
    cancelRef.current?.focus()
    return () => {
      dialog?.close()
      if (returnFocus?.isConnected) returnFocus.focus()
    }
  }, [returnFocus])

  return (
    <dialog
      ref={dialogRef}
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="membership-confirm-title"
      aria-describedby="membership-confirm-description"
      onCancel={(event) => {
        event.preventDefault()
        if (!pending) onCancel()
      }}
      className="m-auto w-[min(32rem,calc(100%-3rem))] rounded-2xl border border-line bg-paper p-6 text-ink shadow-xl backdrop:bg-black/60 sm:p-8"
    >
      <h2
        id="membership-confirm-title"
        className="font-display text-2xl font-bold wrap-anywhere"
      >
        {title}
      </h2>
      <p
        id="membership-confirm-description"
        className="mt-4 leading-relaxed text-muted"
      >
        {leaving
          ? "You'll lose access to this workspace. Your account and other workspaces will stay available."
          : 'This person will lose access to this workspace. Their account and other workspaces will stay available.'}
      </p>
      <div className="mt-6 flex flex-wrap gap-3">
        <button
          ref={cancelRef}
          type="button"
          disabled={pending}
          onClick={onCancel}
          className="min-h-12 rounded-full border border-muted px-6 font-semibold disabled:opacity-70"
        >
          Cancel
        </button>
        <Button
          type="button"
          variant="primary"
          disabled={pending}
          onClick={onConfirm}
        >
          {pending ? 'Saving…' : leaving ? 'Leave workspace' : 'Remove member'}
        </Button>
      </div>
    </dialog>
  )
}
