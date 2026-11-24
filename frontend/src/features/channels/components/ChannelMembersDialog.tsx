import { useEffect, useId, useRef, useState } from 'react'
import {
  addChannelMember,
  ChannelRequestError,
  getChannelMembers,
  removeChannelMember,
  type Channel,
  type ChannelMembers,
  type LoadMemberCandidates,
  type MemberCandidate,
} from '../channelsApi'
import { ChannelMemberPicker } from './ChannelMemberPicker'
import { ChannelMemberConfirmation } from './ChannelMemberConfirmation'

export type ChannelMembersDialogProps = {
  workspaceId: string
  channel: Channel
  returnFocus: HTMLElement
  onClose: () => void
  onAccessError: (error: ChannelRequestError) => void
  loadCandidates: LoadMemberCandidates
  onChanged: () => Promise<unknown>
  onLeft: () => void
}

export function ChannelMembersDialog({
  workspaceId,
  channel,
  returnFocus,
  onClose,
  onAccessError,
  loadCandidates,
  onChanged,
  onLeft,
}: ChannelMembersDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const close = useRef<HTMLButtonElement>(null)
  const id = useId()
  const [data, setData] = useState<ChannelMembers | null>(null)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [candidates, setCandidates] = useState<MemberCandidate[] | null>(null)
  const [candidateError, setCandidateError] = useState(false)
  const [candidateAttempt, setCandidateAttempt] = useState(0)
  const [pending, setPending] = useState(false)
  const [confirmation, setConfirmation] = useState<
    { userId: string; name: string } | 'leave' | null
  >(null)
  const submitting = useRef(false)
  const lifecycle = useRef<AbortController | null>(null)
  const read = useRef<AbortController | null>(null)
  const [previousCanManage, setPreviousCanManage] = useState(channel.can_manage)
  if (previousCanManage !== channel.can_manage) {
    setPreviousCanManage(channel.can_manage)
    if (!channel.can_manage && confirmation !== 'leave') setConfirmation(null)
  }

  useEffect(() => {
    const controller = new AbortController()
    lifecycle.current = controller
    const element = dialog.current
    element?.showModal()
    close.current?.focus()
    return () => {
      controller.abort()
      read.current?.abort()
      element?.close()
      if (returnFocus.isConnected) returnFocus.focus()
    }
  }, [workspaceId, channel.id, returnFocus])

  useEffect(() => {
    if (submitting.current) return
    const controller = new AbortController()
    read.current = controller
    void Promise.resolve().then(async () => {
      if (controller.signal.aborted) return
      setData(null)
      setError('')
      try {
        const result = await getChannelMembers(
          workspaceId,
          channel.id,
          controller.signal,
        )
        if (!controller.signal.aborted) setData(result)
      } catch (reason) {
        if (controller.signal.aborted) return
        if (
          reason instanceof ChannelRequestError &&
          [401, 403, 404].includes(reason.status)
        )
          onAccessError(reason)
        else setError('We could not load channel members.')
      }
    })
    return () => controller.abort()
  }, [workspaceId, channel, attempt, onAccessError])

  useEffect(() => {
    if (!channel.can_manage) return
    const controller = new AbortController()
    void Promise.resolve().then(async () => {
      if (controller.signal.aborted) return
      setCandidates(null)
      setCandidateError(false)
      try {
        const result = await loadCandidates(workspaceId, controller.signal)
        if (!controller.signal.aborted) setCandidates(result)
      } catch (reason) {
        if (controller.signal.aborted) return
        if (reason instanceof ChannelRequestError && reason.status === 401)
          onAccessError(reason)
        else setCandidateError(true)
      }
    })
    return () => controller.abort()
  }, [
    workspaceId,
    channel.can_manage,
    loadCandidates,
    candidateAttempt,
    onAccessError,
  ])

  async function mutate(action: 'add' | 'remove' | 'leave', userId: string) {
    const signal = lifecycle.current?.signal
    if (!signal || signal.aborted || submitting.current) return
    submitting.current = true
    read.current?.abort()
    setPending(true)
    setError('')
    setNotice('')
    try {
      if (action === 'add')
        await addChannelMember(workspaceId, channel.id, userId, signal)
      else
        await removeChannelMember(
          workspaceId,
          channel.id,
          action === 'leave' ? 'me' : userId,
          signal,
        )
      if (signal.aborted) return
      setConfirmation(null)
      if (action === 'leave') {
        onLeft()
        return
      }
      setNotice(action === 'add' ? 'Member added.' : 'Member removed.')
      try {
        const result = await getChannelMembers(workspaceId, channel.id, signal)
        if (!signal.aborted) setData(result)
      } catch (reason) {
        if (signal.aborted) return
        if (
          reason instanceof ChannelRequestError &&
          [401, 403, 404].includes(reason.status)
        ) {
          onAccessError(reason)
          return
        }
        setData(null)
        setError(
          'Your change was saved, but we could not refresh channel members. Try again to see the current list.',
        )
      }
      if (!signal.aborted) await onChanged()
    } catch (reason) {
      if (signal.aborted) return
      setConfirmation(null)
      if (
        reason instanceof ChannelRequestError &&
        [401, 403, 404].includes(reason.status)
      ) {
        onAccessError(reason)
        return
      }
      if (
        reason instanceof ChannelRequestError &&
        reason.status === 409 &&
        action === 'leave'
      ) {
        setError(
          'You are the last member of this private channel, so you cannot leave it. A manager can archive it instead.',
        )
        return
      }
      setError(
        'We could not confirm the change. Review the refreshed member list before trying again.',
      )
      try {
        const result = await getChannelMembers(workspaceId, channel.id, signal)
        if (!signal.aborted) {
          setData(result)
          if (
            action === 'leave' &&
            !result.members.some(
              (member) => member.user_id === result.current_user_id,
            )
          ) {
            onLeft()
            return
          }
        }
      } catch (refreshError) {
        if (signal.aborted) return
        if (
          refreshError instanceof ChannelRequestError &&
          [401, 403, 404].includes(refreshError.status)
        ) {
          onAccessError(refreshError)
          return
        }
        setData(null)
      }
      if (!signal.aborted) await onChanged()
    } finally {
      submitting.current = false
      if (!signal.aborted) {
        setPending(false)
        close.current?.focus()
      }
    }
  }

  const members = data?.members
  const isMember = members?.some(
    (member) => member.user_id === data?.current_user_id,
  )
  const isChannelCreator =
    data !== null &&
    data.current_user_id === channel.created_by &&
    channel.visibility === 'private'
  return (
    <dialog
      ref={dialog}
      aria-modal="true"
      aria-labelledby={`${id}-title`}
      aria-describedby={`${id}-channel`}
      onCancel={(event) => {
        event.preventDefault()
        if (!pending) onClose()
      }}
      className="m-auto max-h-channel-dialog-height w-channel-dialog-width overflow-y-auto rounded-2xl border border-line bg-paper p-6 text-ink shadow-xl backdrop:bg-black/60 sm:p-8"
    >
      <h2 id={`${id}-title`} className="font-display text-2xl font-bold">
        Channel members
      </h2>
      <p id={`${id}-channel`} className="mt-2 text-sm wrap-anywhere text-muted">
        {channel.name}
      </p>
      {notice && (
        <p role="status" className="mt-4 text-sm text-accent-text">
          {notice}
        </p>
      )}
      {error && (
        <div className="mt-5">
          <p role="alert">{error}</p>
          {!data && (
            <button
              type="button"
              disabled={pending}
              className="mt-2 min-h-11 font-semibold text-accent-text"
              onClick={() => setAttempt((value) => value + 1)}
            >
              Try again
            </button>
          )}
        </div>
      )}
      {channel.can_manage && data && (
        <>
          {candidateError ? (
            <div className="mt-4">
              <p className="text-sm text-muted">
                We could not load workspace members for the picker.
              </p>
              <button
                type="button"
                onClick={() => setCandidateAttempt((value) => value + 1)}
                className="min-h-11 text-sm font-semibold text-accent-text"
              >
                Retry workspace members
              </button>
            </div>
          ) : candidates === null ? (
            <p role="status" className="mt-4 text-sm text-muted">
              Loading workspace members…
            </p>
          ) : (
            <ChannelMemberPicker
              candidates={candidates.filter(
                (candidate) =>
                  !members?.some(
                    (member) => member.user_id === candidate.user_id,
                  ),
              )}
              disabled={pending}
              onSelect={(candidate) => void mutate('add', candidate.user_id)}
            />
          )}
        </>
      )}
      {!data ? (
        !error && (
          <p role="status" className="mt-5 text-sm text-muted">
            Loading members…
          </p>
        )
      ) : members?.length === 0 ? (
        <p className="mt-5 text-sm text-muted">No members yet.</p>
      ) : (
        <ul aria-label="Channel members" className="mt-5 divide-y divide-line">
          {members?.map((member) => (
            <li
              key={member.user_id}
              className="flex min-w-0 flex-wrap items-center gap-3 py-3"
            >
              {member.avatar_url ? (
                <img
                  src={member.avatar_url}
                  alt={member.display_name}
                  className="h-10 w-10 shrink-0 rounded-full object-cover"
                />
              ) : (
                <span
                  aria-hidden="true"
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-periwinkle/30 font-semibold text-accent-text"
                >
                  {member.display_name.slice(0, 1)}
                </span>
              )}
              <div className="min-w-0 flex-1 basis-32">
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
              </div>
              <span className="rounded-full border border-muted px-2 py-1 text-xs font-semibold">
                {member.role === 'owner'
                  ? 'Owner'
                  : member.role === 'admin'
                    ? 'Admin'
                    : 'Member'}
              </span>
              {channel.can_manage &&
                member.user_id !== data.current_user_id && (
                  <button
                    type="button"
                    aria-label={`Remove ${member.display_name}`}
                    disabled={pending}
                    onClick={() =>
                      setConfirmation({
                        userId: member.user_id,
                        name: member.display_name,
                      })
                    }
                    className="min-h-11 rounded-lg px-2 text-sm font-semibold text-danger disabled:opacity-60"
                  >
                    Remove
                  </button>
                )}
            </li>
          ))}
        </ul>
      )}
      <div className="mt-6 flex flex-wrap gap-3">
        <button
          ref={close}
          type="button"
          onClick={onClose}
          disabled={pending}
          className="min-h-11 rounded-full border border-muted px-6 font-semibold disabled:opacity-60"
        >
          Close
        </button>
        {isMember && (
          <button
            type="button"
            disabled={pending}
            onClick={() => setConfirmation('leave')}
            className="min-h-11 rounded-full border border-danger px-5 font-semibold text-danger disabled:opacity-60"
          >
            Leave channel
          </button>
        )}
      </div>
      {confirmation && (
        <ChannelMemberConfirmation
          name={confirmation === 'leave' ? undefined : confirmation.name}
          isChannelCreator={confirmation === 'leave' && isChannelCreator}
          lastPrivateMember={
            !isChannelCreator &&
            channel.visibility === 'private' &&
            members?.length === 1
          }
          pending={pending}
          onCancel={() => setConfirmation(null)}
          onConfirm={() =>
            void mutate(
              confirmation === 'leave' ? 'leave' : 'remove',
              confirmation === 'leave' ? 'me' : confirmation.userId,
            )
          }
        />
      )}
    </dialog>
  )
}
