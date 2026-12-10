import { useRef, useState, type ReactNode, type RefObject } from 'react'
import { cn } from '@/lib/cn'
import { MessageAttachments } from './MessageAttachments'
import { MessageAuthor } from './MessageAuthor'
import { MessageEditor } from './MessageEditor'
import { MessageReactions } from './MessageReactions'
import type { Message, MessageMention } from './messagesApi'

export type MessageItemProps = {
  message: Message
  selected?: boolean
  onReply?: (trigger: HTMLButtonElement) => void
  // Only passed for the signed-in author's own messages. A rejection carries
  // the text to show next to the message.
  onEdit?: (content: string) => Promise<void>
  onDelete?: () => Promise<void>
  onSuggestTask?: (messageId: string, trigger: HTMLButtonElement) => void
}

function renderContent(
  content: string,
  highlights?: [number, number][],
  mentions: MessageMention[] = [],
): ReactNode {
  const chars = [...content]
  if (mentions.length) {
    const nodes: ReactNode[] = []
    const segment = (start: number, end: number) =>
      renderContent(
        chars.slice(start, end).join(''),
        (highlights ?? []).flatMap(([from, to]) =>
          to > start && from < end
            ? [
                [Math.max(from, start) - start, Math.min(to, end) - start] as [
                  number,
                  number,
                ],
              ]
            : [],
        ),
      )
    let cursor = 0
    for (const mention of mentions) {
      if (mention.start < cursor || mention.end > chars.length) continue
      nodes.push(
        <span key={`text-${cursor}`}>{segment(cursor, mention.start)}</span>,
      )
      nodes.push(
        <span
          key={mention.start}
          aria-description="Mentioned member"
          className="rounded bg-message-highlight font-semibold text-accent-text"
        >
          {segment(mention.start, mention.end)}
        </span>,
      )
      cursor = mention.end
    }
    nodes.push(
      <span key={`text-${cursor}`}>{segment(cursor, chars.length)}</span>,
    )
    return nodes
  }
  const spans = (highlights ?? [])
    .filter(([start, end]) => end > start && start >= 0 && end <= chars.length)
    .sort((a, b) => a[0] - b[0])
  if (spans.length === 0) return content
  const nodes: ReactNode[] = []
  let cursor = 0
  spans.forEach(([start, end], index) => {
    if (start < cursor) return
    if (start > cursor) nodes.push(chars.slice(cursor, start).join(''))
    nodes.push(
      <mark
        key={index}
        className="rounded bg-message-highlight px-0.5 text-ink"
      >
        {chars.slice(start, end).join('')}
      </mark>,
    )
    cursor = end
  })
  nodes.push(chars.slice(cursor).join(''))
  return nodes
}

const action = 'min-h-11 text-sm font-semibold text-accent-text'

export function MessageItem({
  message,
  onReply,
  selected,
  onEdit,
  onDelete,
  onSuggestTask,
}: MessageItemProps) {
  const [mode, setMode] = useState<'view' | 'edit' | 'confirm'>('view')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const editButton = useRef<HTMLButtonElement>(null)
  const deleteButton = useRef<HTMLButtonElement>(null)
  const deleted = Boolean(message.deleted_at)

  function close(control: RefObject<HTMLButtonElement>) {
    setMode('view')
    // Wait for the view controls to render before returning focus to them.
    requestAnimationFrame(() => control.current?.focus())
  }

  async function run(task: () => Promise<void>, onDone: () => void) {
    setBusy(true)
    setError('')
    try {
      await task()
      onDone()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setBusy(false)
    }
  }

  return (
    <article
      data-message-id={message.id}
      tabIndex={selected ? -1 : undefined}
      aria-label={selected ? 'Selected message' : undefined}
      className={cn(
        'rounded-xl border border-line p-4',
        selected && 'border-accent-text bg-message-highlight',
      )}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <MessageAuthor name={message.author_name} role={message.author_role} />
        <span className="flex flex-wrap items-baseline gap-x-2 text-xs text-muted">
          <time dateTime={message.created_at}>
            {new Date(message.created_at).toLocaleString()}
          </time>
          {message.edited_at && !deleted && (
            <span
              title={`Edited ${new Date(message.edited_at).toLocaleString()}`}
            >
              (edited)
            </span>
          )}
        </span>
      </div>
      {deleted ? (
        <p className="mt-2 text-sm text-muted italic">
          This message was deleted.
        </p>
      ) : mode === 'edit' && onEdit ? (
        <MessageEditor
          initial={message.content}
          allowEmpty={Boolean(message.attachments?.length)}
          saving={busy}
          onCancel={() => {
            setError('')
            close(editButton)
          }}
          onSave={(content) =>
            void run(
              () => onEdit(content),
              () => close(editButton),
            )
          }
        />
      ) : (
        <p className="mt-2 text-sm leading-relaxed wrap-anywhere whitespace-pre-wrap">
          {renderContent(message.content, message.highlights, message.mentions)}
        </p>
      )}
      {!deleted && (
        <MessageAttachments attachments={message.attachments ?? []} />
      )}
      {mode === 'confirm' && onDelete && !deleted && (
        <div
          role="group"
          aria-label="Confirm deletion"
          className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 rounded-lg border border-line p-3"
        >
          <p className="text-sm">Delete this message? This cannot be undone.</p>
          <button
            type="button"
            disabled={busy}
            className={cn(action, 'disabled:opacity-60')}
            onClick={() =>
              void run(onDelete, () => {
                setMode('view')
              })
            }
          >
            {busy ? 'Deleting…' : 'Delete'}
          </button>
          <button
            type="button"
            disabled={busy}
            className={cn(action, 'disabled:opacity-60')}
            onClick={() => {
              setError('')
              close(deleteButton)
            }}
          >
            Cancel
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-ink">
          {error}
        </p>
      )}
      {!deleted && <MessageReactions messageId={message.id} />}
      <div className="mt-2 flex flex-wrap gap-x-4">
        {!deleted && message.content.trim() && onSuggestTask && (
          <button
            type="button"
            className={action}
            onClick={(event) => onSuggestTask(message.id, event.currentTarget)}
          >
            Suggest task
          </button>
        )}
        {onReply && (
          <button
            type="button"
            className={action}
            onClick={(event) => onReply(event.currentTarget)}
          >
            {message.reply_count
              ? `${message.reply_count} ${message.reply_count === 1 ? 'reply' : 'replies'}`
              : 'Reply'}
          </button>
        )}
        {!deleted && mode === 'view' && onEdit && (
          <button
            ref={editButton}
            type="button"
            aria-label="Edit message"
            className={action}
            onClick={() => {
              setError('')
              setMode('edit')
            }}
          >
            Edit
          </button>
        )}
        {!deleted && mode === 'view' && onDelete && (
          <button
            ref={deleteButton}
            type="button"
            aria-label="Delete message"
            className={action}
            onClick={() => {
              setError('')
              setMode('confirm')
            }}
          >
            Delete
          </button>
        )}
      </div>
    </article>
  )
}
