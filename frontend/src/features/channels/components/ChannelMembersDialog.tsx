import { useEffect, useId, useRef, useState } from 'react'
import {
  ChannelRequestError,
  getChannelMembers,
  type Channel,
  type ChannelMembers,
} from '../channelsApi'

export type ChannelMembersDialogProps = {
  workspaceId: string
  channel: Channel
  returnFocus: HTMLElement
  onClose: () => void
  onAccessError: (error: ChannelRequestError) => void
}

export function ChannelMembersDialog({
  workspaceId,
  channel,
  returnFocus,
  onClose,
  onAccessError,
}: ChannelMembersDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const close = useRef<HTMLButtonElement>(null)
  const id = useId()
  const [members, setMembers] = useState<ChannelMembers['members'] | null>(null)
  const [error, setError] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    close.current?.focus()
    return () => {
      element?.close()
      if (returnFocus.isConnected) returnFocus.focus()
    }
  }, [returnFocus])

  useEffect(() => {
    const controller = new AbortController()
    void Promise.resolve().then(async () => {
      if (controller.signal.aborted) return
      setMembers(null)
      setError(false)
      try {
        const result = await getChannelMembers(
          workspaceId,
          channel.id,
          controller.signal,
        )
        if (!controller.signal.aborted) setMembers(result.members)
      } catch (reason) {
        if (controller.signal.aborted) return
        if (
          reason instanceof ChannelRequestError &&
          [401, 403, 404].includes(reason.status)
        )
          onAccessError(reason)
        else setError(true)
      }
    })
    return () => controller.abort()
  }, [workspaceId, channel, attempt, onAccessError])

  return (
    <dialog
      ref={dialog}
      aria-modal="true"
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-channel`}
      onCancel={(event) => {
        event.preventDefault()
        onClose()
      }}
      className="m-auto max-h-channel-dialog-height w-channel-dialog-width overflow-y-auto rounded-2xl border border-line bg-paper p-6 text-ink shadow-xl backdrop:bg-black/60 sm:p-8"
    >
      <h2 id={`${id}-title`} className="font-display text-2xl font-bold">
        Channel members
      </h2>
      <p id={`${id}-channel`} className="mt-2 text-sm wrap-anywhere text-muted">
        {channel.name}
      </p>
      {error ? (
        <div className="mt-5">
          <p role="alert">We could not load channel members.</p>
          <button
            type="button"
            className="mt-2 min-h-11 font-semibold text-accent-text"
            onClick={() => setAttempt((value) => value + 1)}
          >
            Try again
          </button>
        </div>
      ) : members === null ? (
        <p role="status" className="mt-5 text-sm text-muted">
          Loading members…
        </p>
      ) : members.length === 0 ? (
        <p className="mt-5 text-sm text-muted">No members yet.</p>
      ) : (
        <ul aria-label="Channel members" className="mt-5 divide-y divide-line">
          {members.map((member) => (
            <li key={member.user_id} className="py-3">
              <p className="font-semibold wrap-anywhere">
                {member.display_name}
              </p>
              <p className="mt-1 text-sm text-muted">
                Joined{' '}
                <time dateTime={member.joined_at}>
                  {new Date(member.joined_at).toLocaleDateString('en-GB', {
                    timeZone: 'UTC',
                  })}
                </time>
              </p>
            </li>
          ))}
        </ul>
      )}
      <button
        ref={close}
        type="button"
        onClick={onClose}
        className="mt-6 min-h-11 rounded-full border border-muted px-6 font-semibold"
      >
        Close
      </button>
    </dialog>
  )
}
