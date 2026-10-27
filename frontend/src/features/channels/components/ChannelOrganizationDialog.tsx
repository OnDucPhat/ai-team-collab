import { useEffect, useId, useRef, useState } from 'react'
import { Button } from '@/components/Button'
import type { Channel } from '../channelsApi'

export type ChannelOrganizationDialogProps = {
  channel: Channel
  pending: boolean
  error: string
  returnFocus: HTMLElement
  onCancel: () => void
  onSubmit: (category: string | null, sort: number) => void
}

export function ChannelOrganizationDialog({
  channel,
  pending,
  error,
  returnFocus,
  onCancel,
  onSubmit,
}: ChannelOrganizationDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const sortInput = useRef<HTMLInputElement>(null)
  const id = useId()
  const [category, setCategory] = useState(channel.category ?? '')
  const [sort, setSort] = useState(String(channel.sort))
  const [validation, setValidation] = useState('')
  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    input.current?.focus()
    return () => {
      element?.close()
      if (returnFocus.isConnected) returnFocus.focus()
    }
  }, [returnFocus])
  const feedback = validation || error
  function submit(event: React.FormEvent) {
    event.preventDefault()
    if (pending) return
    const trimmed = category.trim()
    if ([...trimmed].length > 100 || /\p{Cc}/u.test(category)) {
      setValidation(
        'Use up to 100 characters without tabs, newlines or control characters.',
      )
      input.current?.focus()
      return
    }
    if (
      !/^\d+$/.test(sort) ||
      !Number.isSafeInteger(Number(sort)) ||
      Number(sort) > 2147483647
    ) {
      setValidation('Use a whole number from 0 to 2147483647 for sort order.')
      sortInput.current?.focus()
      return
    }
    setValidation('')
    onSubmit(trimmed || null, Number(sort))
  }
  return (
    <dialog
      ref={dialog}
      aria-modal="true"
      aria-labelledby={`${id}-title`}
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
          Organize channel
        </h2>
        <p className="mt-3 text-sm wrap-anywhere text-muted">
          Organize {channel.name} for everyone who can see this channel.
        </p>
        <label className="mt-6 block text-sm font-semibold">
          Category
          <input
            ref={input}
            value={category}
            disabled={pending}
            aria-invalid={!!feedback}
            aria-describedby={feedback ? `${id}-error` : `${id}-category-hint`}
            onChange={(event) => {
              setCategory(event.target.value)
              setValidation('')
            }}
            className="mt-2 min-h-12 w-full rounded-lg border border-muted bg-paper px-3 text-base text-ink"
          />
        </label>
        <p id={`${id}-category-hint`} className="mt-2 text-sm text-muted">
          Up to 100 characters. Leave empty for Uncategorized.
        </p>
        <label className="mt-6 block text-sm font-semibold">
          Sort order
          <input
            ref={sortInput}
            type="number"
            min="0"
            max="2147483647"
            step="1"
            value={sort}
            disabled={pending}
            aria-invalid={!!feedback}
            aria-describedby={feedback ? `${id}-error` : `${id}-sort-hint`}
            onChange={(event) => {
              setSort(event.target.value)
              setValidation('')
            }}
            className="mt-2 min-h-12 w-full rounded-lg border border-muted bg-paper px-3 text-base text-ink"
          />
        </label>
        <p id={`${id}-sort-hint`} className="mt-2 text-sm text-muted">
          Lower numbers appear first within the category. Equal numbers keep the
          newest channels first.
        </p>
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
            type="button"
            disabled={pending}
            onClick={onCancel}
            className="min-h-12 rounded-full border border-muted px-6 font-semibold disabled:opacity-70"
          >
            Cancel
          </button>
          <Button type="submit" variant="primary" disabled={pending}>
            {pending ? 'Saving…' : 'Save organization'}
          </Button>
        </div>
      </form>
    </dialog>
  )
}
