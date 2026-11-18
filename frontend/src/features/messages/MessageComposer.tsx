import type { RefObject } from 'react'
import type { AttachmentsDraft } from './useAttachments'
import { Button } from '@/components/Button'
import { useMentions } from './mentions'
import type { MentionMember, MessageMention } from './messagesApi'

export type MessageComposerProps = {
  attachments?: AttachmentsDraft
  kind: 'Message' | 'Reply'
  workspaceId?: string
  channelId?: string
  draft: string
  sending: boolean
  unavailable?: boolean
  canPost: boolean
  postingReason?: string
  inputRef: RefObject<HTMLTextAreaElement>
  onDraft: (value: string) => void
  onSend: (mentions: MessageMention[]) => void
}

export function MessageComposer({
  attachments,
  kind,
  workspaceId,
  channelId,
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
  const suggestions = `${id}-mentions`
  const mentions = useMentions(
    workspaceId,
    channelId,
    draft,
    onDraft,
    canPost && !unavailable && !sending && !!workspaceId && !!channelId,
  )
  function selectMember(member: MentionMember) {
    const caret = mentions.select(member)
    inputRef.current?.focus()
    requestAnimationFrame(() => {
      if (caret !== undefined) inputRef.current?.setSelectionRange(caret, caret)
    })
  }
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault()
        if (canPost && !unavailable && !sending && !attachments?.busy)
          onSend(mentions.serialize())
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
        aria-controls={mentions.visible ? suggestions : undefined}
        aria-haspopup="listbox"
        aria-activedescendant={
          mentions.visible && mentions.items.length
            ? `${suggestions}-${mentions.active}`
            : undefined
        }
        onChange={(event) =>
          mentions.change(event.target.value, event.target.selectionStart)
        }
        onClick={(event) =>
          mentions.locate(
            event.currentTarget.value,
            event.currentTarget.selectionStart,
          )
        }
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return
          if (mentions.visible) {
            if (event.key === 'Escape') {
              event.preventDefault()
              event.stopPropagation()
              mentions.close()
              return
            }
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault()
              mentions.setActive((current) =>
                mentions.items.length
                  ? (current +
                      (event.key === 'ArrowDown' ? 1 : -1) +
                      mentions.items.length) %
                    mentions.items.length
                  : 0,
              )
              return
            }
            if (
              (event.key === 'Enter' || event.key === 'Tab') &&
              mentions.items[mentions.active]
            ) {
              event.preventDefault()
              selectMember(mentions.items[mentions.active])
              return
            }
            if (event.key === 'Enter') {
              mentions.close()
              if (event.shiftKey) {
                event.preventDefault()
                return
              }
            }
          }
          if (
            event.key === 'Enter' &&
            !event.shiftKey &&
            !event.nativeEvent.isComposing
          ) {
            event.preventDefault()
            if (canPost && !unavailable && !sending && !attachments?.busy)
              onSend(mentions.serialize())
          }
        }}
        className="mt-2 block w-full resize-y rounded-xl border border-muted bg-paper p-3 text-sm text-ink disabled:opacity-60"
      />
      {mentions.visible && (
        <div className="mt-2 rounded-xl border border-muted bg-paper p-2">
          <ul
            id={suggestions}
            role="listbox"
            aria-label="Mention a channel member"
            className="max-h-48 overflow-y-auto"
          >
            {mentions.items.map((member, index) => (
              <li key={member.id} role="presentation">
                <button
                  type="button"
                  role="option"
                  id={`${suggestions}-${index}`}
                  aria-selected={index === mentions.active}
                  onClick={() => selectMember(member)}
                  className="min-h-11 w-full rounded-lg px-3 text-left text-sm wrap-anywhere text-accent-text aria-selected:bg-message-highlight"
                >
                  @{member.display_name}
                </button>
              </li>
            ))}
          </ul>
          <p role="status" className="p-2 text-xs text-muted">
            {mentions.loading
              ? 'Loading members…'
              : mentions.failed
                ? 'Could not load members. Type @ again to retry.'
                : mentions.items.length
                  ? '↑↓ to choose · Enter to mention · Esc to close'
                  : 'No matching channel members.'}
          </p>
        </div>
      )}
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <p id={help} className="text-xs text-muted">
          {!canPost && !unavailable ? (
            postingReason
          ) : (
            <>
              Type @ to mention · Enter to send · Shift+Enter for a new line ·{' '}
              {[...draft].length}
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
