import type { ReactNode } from 'react'
import { cn } from '@/lib/cn'
import { MessageAttachments } from './MessageAttachments'
import { MessageAuthor } from './MessageAuthor'
import { MessageReactions } from './MessageReactions'
import type { Message } from './messagesApi'

export type MessageItemProps = {
  message: Message
  selected?: boolean
  onReply?: (trigger: HTMLButtonElement) => void
}

function renderContent(
  content: string,
  highlights?: [number, number][],
): ReactNode {
  const spans = (highlights ?? [])
    .filter(
      ([start, end]) => end > start && start >= 0 && end <= content.length,
    )
    .sort((a, b) => a[0] - b[0])
  if (spans.length === 0) return content
  const nodes: ReactNode[] = []
  let cursor = 0
  spans.forEach(([start, end], index) => {
    if (start < cursor) return
    if (start > cursor) nodes.push(content.slice(cursor, start))
    nodes.push(
      <mark
        key={index}
        className="rounded bg-message-highlight px-0.5 text-ink"
      >
        {content.slice(start, end)}
      </mark>,
    )
    cursor = end
  })
  nodes.push(content.slice(cursor))
  return nodes
}

export function MessageItem({ message, onReply, selected }: MessageItemProps) {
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
        <time dateTime={message.created_at} className="text-xs text-muted">
          {new Date(message.created_at).toLocaleString()}
        </time>
      </div>
      <p className="mt-2 text-sm leading-relaxed wrap-anywhere whitespace-pre-wrap">
        {renderContent(message.content, message.highlights)}
      </p>
      <MessageAttachments attachments={message.attachments ?? []} />
      <MessageReactions messageId={message.id} />
      {onReply && (
        <button
          type="button"
          className="mt-2 min-h-11 text-sm font-semibold text-accent-text"
          onClick={(event) => onReply(event.currentTarget)}
        >
          {message.reply_count
            ? `${message.reply_count} ${message.reply_count === 1 ? 'reply' : 'replies'}`
            : 'Reply'}
        </button>
      )}
    </article>
  )
}
