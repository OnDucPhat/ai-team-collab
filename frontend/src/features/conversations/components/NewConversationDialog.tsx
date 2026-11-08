import { useEffect, useId, useRef, useState } from 'react'
import { Button } from '@/components/Button'
import { maxRecipients, type ConversationMember } from '../conversationsApi'

export type NewConversationDialogProps = {
  people: readonly ConversationMember[]
  pending: boolean
  error: string
  returnFocus: HTMLElement | null
  onCancel: () => void
  onSubmit: (userIds: string[]) => void
}

export function NewConversationDialog({
  people,
  pending,
  error,
  returnFocus,
  onCancel,
  onSubmit,
}: NewConversationDialogProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const search = useRef<HTMLInputElement>(null)
  const id = useId()
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<string[]>([])
  const [validation, setValidation] = useState('')
  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    search.current?.focus()
    return () => {
      element?.close()
      if (returnFocus?.isConnected) returnFocus.focus()
    }
  }, [returnFocus])
  const term = query.trim().toLocaleLowerCase()
  const visible = people.filter((person) =>
    person.display_name.toLocaleLowerCase().includes(term),
  )
  const full = selected.length >= maxRecipients
  function toggle(userId: string) {
    setValidation('')
    setSelected((current) =>
      current.includes(userId)
        ? current.filter((item) => item !== userId)
        : [...current, userId],
    )
  }
  function submit(event: React.FormEvent) {
    event.preventDefault()
    if (pending) return
    if (!selected.length) {
      setValidation('Choose at least one person.')
      return
    }
    onSubmit(selected)
  }
  const feedback = validation || error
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
        <h2 id={`${id}-title`} className="font-display text-2xl font-bold">
          New message
        </h2>
        <p className="mt-3 text-sm leading-relaxed text-muted">
          Choose one person for a direct message, or up to {maxRecipients} for a
          group conversation.
        </p>
        <label className="mt-6 block text-sm font-semibold">
          Find people
          <input
            ref={search}
            type="search"
            value={query}
            disabled={pending}
            onChange={(event) => setQuery(event.target.value)}
            className="mt-2 min-h-12 w-full rounded-lg border border-muted bg-paper px-3 text-base text-ink"
          />
        </label>
        <fieldset disabled={pending} className="mt-4">
          <legend className="text-sm font-semibold">People</legend>
          <p className="mt-1 text-sm text-muted" aria-live="polite">
            {selected.length} selected
            {full && ` (the maximum is ${maxRecipients})`}
          </p>
          <ul className="mt-2 max-h-64 space-y-1 overflow-y-auto">
            {visible.map((person) => {
              const checked = selected.includes(person.user_id)
              return (
                <li key={person.user_id}>
                  <label className="flex min-h-11 items-center gap-3 rounded-lg px-2 text-sm hover:bg-periwinkle/20">
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={!checked && full}
                      onChange={() => toggle(person.user_id)}
                      className="size-4 shrink-0 accent-cobalt"
                    />
                    <span className="min-w-0 wrap-anywhere">
                      {person.display_name}
                    </span>
                  </label>
                </li>
              )
            })}
          </ul>
          {visible.length === 0 && (
            <p className="py-3 text-sm text-muted">
              {people.length
                ? 'No one matches that name.'
                : 'There is no one else in this workspace yet.'}
            </p>
          )}
        </fieldset>
        {feedback && (
          <p role="alert" className="mt-4 text-sm leading-relaxed">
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
            {pending ? 'Starting…' : 'Start'}
          </Button>
        </div>
      </form>
    </dialog>
  )
}
