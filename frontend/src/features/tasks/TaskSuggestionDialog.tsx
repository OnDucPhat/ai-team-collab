import { useEffect, useId, useRef, useState } from 'react'
import { Button } from '@/components/Button'
import { createTask, TaskRequestError } from './tasksApi'
import { suggestTask, SuggestionRequestError } from './suggestionsApi'

export type TaskSuggestionDialogProps = {
  workspaceId: string
  channelId: string
  messageId: string
  returnFocus: HTMLElement | null
  onClose: () => void
  onCreated: () => void
  onRevoke: () => void
}

export function TaskSuggestionDialog({
  workspaceId,
  channelId,
  messageId,
  returnFocus,
  onClose,
  onCreated,
  onRevoke,
}: TaskSuggestionDialogProps) {
  const id = useId()
  const dialog = useRef<HTMLDialogElement>(null)
  const titleInput = useRef<HTMLInputElement>(null)
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const lifecycle = useRef<AbortController | null>(null)
  const pending = useRef(false)
  const actions = useRef({ onClose, onRevoke })
  useEffect(() => {
    actions.current = { onClose, onRevoke }
  }, [onClose, onRevoke])
  useEffect(() => {
    if (!loading) titleInput.current?.focus()
  }, [loading])
  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    const controller = new AbortController()
    lifecycle.current = controller
    void suggestTask(workspaceId, channelId, messageId, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return
        setTitle(result.suggestion?.title ?? '')
        setDescription(result.suggestion?.description ?? '')
        if (!result.suggestion)
          setNotice('No actionable task found. Enter task details manually.')
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return
        if (
          reason instanceof SuggestionRequestError &&
          reason.sourceUnavailable
        ) {
          actions.current.onClose()
          return
        }
        if (
          reason instanceof SuggestionRequestError &&
          [401, 403, 404].includes(reason.status)
        ) {
          actions.current.onRevoke()
          return
        }
        setError(
          reason instanceof SuggestionRequestError
            ? reason.message
            : 'AI could not suggest a task. Enter task details manually.',
        )
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false)
        }
      })
    return () => {
      controller.abort()
      element?.close()
      if (returnFocus?.isConnected) returnFocus.focus()
    }
  }, [workspaceId, channelId, messageId, returnFocus])

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    const signal = lifecycle.current?.signal
    if (
      !signal ||
      signal.aborted ||
      pending.current ||
      loading ||
      !title.trim()
    )
      return
    pending.current = true
    setSaving(true)
    setError('')
    try {
      await createTask(
        workspaceId,
        channelId,
        {
          title: title.trim(),
          description: description.trim() || null,
          status: 'todo',
          assignee_id: null,
        },
        signal,
      )
      if (!signal.aborted) onCreated()
    } catch (reason) {
      if (signal.aborted) return
      if (
        reason instanceof TaskRequestError &&
        [401, 403, 404].includes(reason.status)
      )
        actions.current.onRevoke()
      else
        setError(
          'Could not confirm task creation. Check the task board before submitting again. Your draft is kept here.',
        )
    } finally {
      pending.current = false
      if (!signal.aborted) setSaving(false)
    }
  }

  return (
    <dialog
      ref={dialog}
      aria-modal="true"
      aria-labelledby={`${id}-title`}
      onCancel={(event) => {
        event.preventDefault()
        if (!saving) onClose()
      }}
      className="m-auto max-h-channel-dialog-height w-channel-dialog-width overflow-y-auto rounded-2xl border border-line bg-paper p-6 text-ink shadow-xl backdrop:bg-black/60 sm:p-8"
    >
      <form onSubmit={(event) => void submit(event)}>
        <h2 id={`${id}-title`} className="font-display text-2xl font-bold">
          Suggest task
        </h2>
        <p className="mt-3 text-sm text-muted">
          The selected message is sent to DeepSeek to draft a task. Review and
          edit the details before creating it.
        </p>
        {loading && (
          <p role="status" className="mt-4">
            Suggesting a task…
          </p>
        )}
        <label className="mt-5 block text-sm font-semibold">
          Task title
          <input
            ref={titleInput}
            value={title}
            onChange={(event) => setTitle(event.target.value)}
            disabled={loading || saving}
            maxLength={200}
            required
            className="mt-2 min-h-12 w-full rounded-lg border border-muted bg-paper px-3"
          />
        </label>
        <label className="mt-4 block text-sm font-semibold">
          Task description
          <textarea
            value={description}
            onChange={(event) => setDescription(event.target.value)}
            disabled={loading || saving}
            maxLength={5000}
            rows={5}
            className="mt-2 w-full rounded-lg border border-muted bg-paper p-3"
          />
        </label>
        {notice && (
          <p role="status" className="mt-3 text-sm">
            {notice}
          </p>
        )}
        {error && (
          <p role="alert" className="mt-3 text-sm">
            {error}
          </p>
        )}
        <div className="mt-6 flex flex-wrap justify-end gap-3">
          <Button
            type="button"
            variant="dark"
            disabled={saving}
            onClick={onClose}
          >
            Cancel
          </Button>
          <Button
            type="submit"
            variant="primary"
            disabled={loading || saving || !title.trim()}
          >
            {saving ? 'Creating…' : 'Create task'}
          </Button>
        </div>
      </form>
    </dialog>
  )
}
