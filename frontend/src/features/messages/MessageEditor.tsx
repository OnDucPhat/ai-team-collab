import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/Button'

export type MessageEditorProps = {
  initial: string
  allowEmpty?: boolean
  saving: boolean
  onSave: (content: string) => void
  onCancel: () => void
}

export function MessageEditor({
  initial,
  allowEmpty = false,
  saving,
  onSave,
  onCancel,
}: MessageEditorProps) {
  const [draft, setDraft] = useState(initial)
  const input = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    const element = input.current
    element?.focus()
    element?.setSelectionRange(element.value.length, element.value.length)
  }, [])
  const valid = (allowEmpty || draft.trim() !== '') && [...draft].length <= 5000
  function save() {
    if (saving || !valid) return
    if (draft === initial) onCancel()
    else onSave(draft)
  }
  return (
    <form
      className="mt-2"
      onSubmit={(event) => {
        event.preventDefault()
        save()
      }}
    >
      <textarea
        ref={input}
        aria-label="Edit message"
        value={draft}
        readOnly={saving}
        rows={3}
        onChange={(event) => setDraft(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            // Keep Escape from also closing the surrounding thread panel.
            event.preventDefault()
            onCancel()
          } else if (
            event.key === 'Enter' &&
            !event.shiftKey &&
            !event.nativeEvent.isComposing
          ) {
            event.preventDefault()
            save()
          }
        }}
        className="block w-full resize-y rounded-xl border border-muted bg-paper p-3 text-sm text-ink"
      />
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <Button type="submit" variant="primary" disabled={saving || !valid}>
          {saving ? 'Saving…' : 'Save changes'}
        </Button>
        <button
          type="button"
          onClick={onCancel}
          disabled={saving}
          className="min-h-11 text-sm font-semibold text-accent-text disabled:opacity-60"
        >
          Cancel
        </button>
        <p className="text-xs text-muted">
          Enter to save · Escape to cancel · {[...draft].length}/5,000
        </p>
      </div>
    </form>
  )
}
