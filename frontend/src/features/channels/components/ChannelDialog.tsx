import { useEffect, useId, useRef, useState } from 'react'
import { Button } from '@/components/Button'
import type { Channel } from '../channelsApi'

export type ChannelDialogProps = {
  mode: 'create' | 'rename' | 'archive' | 'topic'
  channel?: Channel
  canCreatePrivate: boolean
  canCreateAnnouncement: boolean
  pending: boolean
  error: string
  returnFocus: HTMLElement | null
  onCancel: () => void
  onSubmit: (
    name: string,
    visibility: Channel['visibility'],
    type: Channel['type'],
  ) => void
}

export function ChannelDialog({
  mode,
  channel,
  canCreatePrivate,
  canCreateAnnouncement,
  pending,
  error,
  returnFocus,
  onCancel,
  onSubmit,
}: ChannelDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const id = useId()
  const [name, setName] = useState(
    mode === 'topic' ? (channel?.topic ?? '') : (channel?.name ?? ''),
  )
  const [visibility, setVisibility] = useState<Channel['visibility']>('public')
  const [type, setType] = useState<Channel['type']>('text')
  const [validation, setValidation] = useState('')
  const title =
    mode === 'create'
      ? 'Create channel'
      : mode === 'rename'
        ? 'Rename channel'
        : mode === 'topic'
          ? 'Edit topic'
          : `Archive ${channel?.name}?`
  useEffect(() => {
    if (error && !pending) input.current?.focus()
  }, [error, pending])
  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    if (mode === 'archive') cancel.current?.focus()
    else {
      input.current?.focus()
      input.current?.select()
    }
    return () => {
      element?.close()
      if (returnFocus?.isConnected) returnFocus.focus()
    }
  }, [mode, returnFocus])
  function submit(event: React.FormEvent) {
    event.preventDefault()
    if (pending) return
    if (
      mode === 'create' &&
      type === 'announcement' &&
      !canCreateAnnouncement
    ) {
      setValidation(
        'Only workspace admins and owners can create announcement channels.',
      )
      return
    }
    if (mode === 'create' && visibility === 'private' && !canCreatePrivate) {
      setValidation(
        'Only workspace admins and owners can create private channels.',
      )
      return
    }
    const trimmed = name.trim()
    if (
      mode === 'topic' &&
      ([...trimmed].length > 250 || /[\p{Cc}\p{Zl}\p{Zp}]/u.test(name))
    ) {
      setValidation(
        'Use up to 250 characters without line breaks or control characters.',
      )
      input.current?.focus()
      return
    }
    if (
      mode !== 'archive' &&
      mode !== 'topic' &&
      (!trimmed || [...trimmed].length > 100 || /\p{Cc}/u.test(name))
    ) {
      setValidation(
        'Use 1–100 characters without tabs, newlines or control characters.',
      )
      input.current?.focus()
      return
    }
    setValidation('')
    onSubmit(trimmed, visibility, type)
  }
  const feedback = validation || error
  return (
    <dialog
      ref={dialog}
      role={mode === 'archive' ? 'alertdialog' : 'dialog'}
      aria-modal="true"
      aria-labelledby={`${id}-title`}
      aria-describedby={mode === 'archive' ? `${id}-description` : undefined}
      onCancel={(event) => {
        event.preventDefault()
        if (!pending) onCancel()
      }}
      className="m-auto max-h-channel-dialog-height w-channel-dialog-width overflow-y-auto rounded-2xl border border-line bg-paper p-6 text-ink shadow-xl backdrop:bg-black/60 sm:p-8"
    >
      <form onSubmit={submit} noValidate>
        <h2
          id={`${id}-title`}
          className="font-display text-2xl font-bold wrap-anywhere"
        >
          {title}
        </h2>
        {mode === 'archive' ? (
          <p
            id={`${id}-description`}
            className="mt-4 leading-relaxed text-muted"
          >
            This channel will disappear from the sidebar. Its history and
            membership will be kept. Restoring archived channels is not
            available yet.
          </p>
        ) : (
          <label className="mt-6 block text-sm font-semibold">
            {mode === 'topic' ? 'Channel topic' : 'Channel name'}
            <input
              ref={input}
              value={name}
              disabled={pending}
              onChange={(event) => {
                setName(event.target.value)
                setValidation('')
              }}
              aria-invalid={!!feedback}
              aria-describedby={feedback ? `${id}-error` : `${id}-hint`}
              className="mt-2 min-h-12 w-full rounded-lg border border-muted bg-paper px-3 text-base text-ink"
            />
          </label>
        )}
        {mode !== 'archive' && (
          <p id={`${id}-hint`} className="mt-2 text-sm text-muted">
            {mode === 'topic'
              ? 'Up to 250 characters. Leave blank to remove the topic.'
              : '1–100 characters. Names must be unique in this workspace.'}
          </p>
        )}
        {mode === 'create' && (
          <fieldset disabled={pending} className="mt-6 space-y-3">
            <legend className="mb-2 text-sm font-semibold">Channel type</legend>
            <label
              htmlFor={`${id}-text`}
              className="flex min-h-11 items-start gap-3 rounded-xl border border-line p-3"
            >
              <input
                type="radio"
                id={`${id}-text`}
                name={`${id}-type`}
                checked={type === 'text'}
                onChange={() => setType('text')}
                className="mt-1 accent-cobalt"
              />
              Text
            </label>
            <p className="text-sm text-muted">
              Channel members can post messages and replies.
            </p>
            <label
              htmlFor={`${id}-announcement`}
              className="flex min-h-11 items-start gap-3 rounded-xl border border-line p-3"
            >
              <input
                type="radio"
                id={`${id}-announcement`}
                name={`${id}-type`}
                checked={type === 'announcement'}
                disabled={!canCreateAnnouncement}
                aria-describedby={`${id}-announcement-hint`}
                onChange={() => setType('announcement')}
                className="mt-1 accent-cobalt"
              />
              Announcement
            </label>
            <p id={`${id}-announcement-hint`} className="text-sm text-muted">
              {canCreateAnnouncement
                ? 'Only workspace admins and owners can post messages and replies.'
                : 'Only workspace admins and owners can create announcement channels.'}
            </p>
          </fieldset>
        )}
        {mode === 'create' && (
          <fieldset disabled={pending} className="mt-6 space-y-3">
            <legend className="mb-2 text-sm font-semibold">Visibility</legend>
            <label
              htmlFor={`${id}-public`}
              className="flex min-h-11 items-start gap-3 rounded-xl border border-line p-3"
            >
              <input
                type="radio"
                id={`${id}-public`}
                name={`${id}-visibility`}
                checked={visibility === 'public'}
                onChange={() => setVisibility('public')}
                className="mt-1 accent-cobalt"
              />
              Public
            </label>
            <p className="text-sm text-muted">
              Visible to everyone in this workspace.
            </p>
            <label
              htmlFor={`${id}-private`}
              className="flex min-h-11 items-start gap-3 rounded-xl border border-line p-3"
            >
              <input
                type="radio"
                id={`${id}-private`}
                name={`${id}-visibility`}
                checked={visibility === 'private'}
                disabled={!canCreatePrivate}
                aria-describedby={`${id}-private-hint`}
                onChange={() => setVisibility('private')}
                className="mt-1 accent-cobalt"
              />
              Private
            </label>
            <p id={`${id}-private-hint`} className="text-sm text-muted">
              {canCreatePrivate
                ? 'Visible only to channel members.'
                : 'Only workspace admins and owners can create private channels.'}
            </p>
          </fieldset>
        )}
        {feedback && (
          <p
            id={`${id}-error`}
            role="alert"
            className="mt-4 text-sm leading-relaxed"
          >
            {feedback}
          </p>
        )}
        <div className="mt-6 flex flex-wrap justify-end gap-3">
          <button
            ref={cancel}
            type="button"
            disabled={pending}
            onClick={onCancel}
            className="min-h-12 rounded-full border border-muted px-6 font-semibold disabled:opacity-70"
          >
            Cancel
          </button>
          <Button type="submit" variant="primary" disabled={pending}>
            {pending
              ? 'Saving…'
              : mode === 'create'
                ? 'Create'
                : mode === 'rename'
                  ? 'Save name'
                  : mode === 'topic'
                    ? 'Save topic'
                    : 'Archive'}
          </Button>
        </div>
      </form>
    </dialog>
  )
}
