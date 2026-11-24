import { useEffect, useId, useRef } from 'react'

export type ChannelMemberConfirmationProps = {
  name?: string
  isChannelCreator: boolean
  lastPrivateMember: boolean
  pending: boolean
  onCancel: () => void
  onConfirm: () => void
}

export function ChannelMemberConfirmation({
  name,
  isChannelCreator,
  lastPrivateMember,
  pending,
  onCancel,
  onConfirm,
}: ChannelMemberConfirmationProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const id = useId()
  useEffect(() => {
    const element = dialog.current
    const previous = document.activeElement as HTMLElement | null
    element?.showModal()
    cancel.current?.focus()
    return () => {
      element?.close()
      if (previous?.isConnected) previous.focus()
    }
  }, [])
  return (
    <dialog
      ref={dialog}
      role="alertdialog"
      aria-modal="true"
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-description`}
      className="m-auto max-h-channel-dialog-height w-channel-dialog-width overflow-y-auto rounded-2xl border border-line bg-paper p-6 text-ink shadow-xl backdrop:bg-black/60 sm:p-8"
      onCancel={(event) => {
        event.preventDefault()
        if (!pending) onCancel()
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          if (!pending) onCancel()
        }
      }}
    >
      <h2
        id={`${id}-title`}
        className="font-display text-2xl font-bold wrap-anywhere"
      >
        {name
          ? `Remove ${name}?`
          : isChannelCreator
            ? 'Delete this channel?'
            : lastPrivateMember
              ? 'You cannot leave'
              : 'Leave channel?'}
      </h2>
      <p
        id={`${id}-description`}
        className="mt-4 text-sm leading-relaxed text-muted"
      >
        {name
          ? 'This member will lose access to the conversation. A manager can add them again.'
          : isChannelCreator
            ? 'You created this private channel. Leaving will delete it for everyone — all messages and members will be removed. This cannot be undone.'
            : lastPrivateMember
              ? 'You are the last member of this private channel, so you cannot leave it — that would leave it with no members and no way to rejoin. A manager can archive it instead.'
              : 'You will leave this conversation. You can rejoin a public channel; a private channel requires a manager to add you again.'}
      </p>
      <div className="mt-6 flex flex-wrap gap-3">
        <button
          ref={cancel}
          type="button"
          disabled={pending}
          onClick={onCancel}
          className="min-h-11 rounded-full border border-muted px-5 font-semibold disabled:opacity-60"
        >
          {!name && lastPrivateMember ? 'Close' : 'Cancel'}
        </button>
        {!(!name && lastPrivateMember) && (
          <button
            type="button"
            disabled={pending}
            onClick={onConfirm}
            className="min-h-11 rounded-full border border-danger px-5 font-semibold text-danger disabled:opacity-60"
          >
            {pending
              ? 'Saving…'
              : name
                ? 'Remove member'
                : isChannelCreator
                  ? 'Delete channel'
                  : 'Leave channel'}
          </button>
        )}
      </div>
    </dialog>
  )
}
