import type { RefObject } from 'react'
import type { AttachmentsDraft } from './useAttachments'
import { Button } from '@/components/Button'

export type MessageComposerProps = {
  attachments?: AttachmentsDraft
  kind: 'Message' | 'Reply'
  draft: string
  sending: boolean
  unavailable?: boolean
  canPost: boolean
  postingReason?: string
  inputRef: RefObject<HTMLTextAreaElement>
  onDraft: (value: string) => void
  onSend: () => void
}

export function MessageComposer({
  attachments,
  kind,
  draft,
  sending,
  unavailable = false,
  canPost,
  postingReason,
  inputRef,
  onDraft,
  onSend,
}: MessageComposerProps) {
  const id = `${kind.toLowerCase()}-composer`
  const help = `${kind.toLowerCase()}-help`
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        if (canPost && !unavailable && !sending && !attachments?.busy) onSend()
      }}
      className="mt-4"
    >
      <label htmlFor={id} className="text-sm font-semibold">
        {kind}
      </label>
      <textarea
        ref={inputRef}
        id={id}
        value={draft}
        disabled={unavailable || !canPost}
        readOnly={sending}
        rows={3}
        aria-describedby={help}
        onChange={(event) => onDraft(event.target.value)}
        onKeyDown={(event) => {
          if (
            event.key === 'Enter' &&
            !event.shiftKey &&
            !event.nativeEvent.isComposing
          ) {
            event.preventDefault()
            if (canPost && !unavailable && !sending && !attachments?.busy)
              onSend()
          }
        }}
        className="mt-2 block w-full resize-y rounded-xl border border-muted bg-paper p-3 text-sm text-ink disabled:opacity-60"
      />
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <p id={help} className="text-xs text-muted">
          {!canPost && !unavailable ? (
            postingReason
          ) : (
            <>
              Enter to send · Shift+Enter for a new line · {[...draft].length}
              /5,000
            </>
          )}
        </p>
        <Button
          type="submit"
          variant="primary"
          disabled={
            sending ||
            unavailable ||
            !canPost ||
            attachments?.busy ||
            (!draft.trim() && !attachments?.ids.length) ||
            [...draft].length > 5000
          }
        >
          {sending
            ? kind === 'Reply'
              ? 'Sending reply…'
              : 'Sending…'
            : `Send ${kind.toLowerCase()}`}
        </Button>
      </div>
    </form>
  )
}
