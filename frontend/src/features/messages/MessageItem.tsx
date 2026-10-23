import { cn } from '@/lib/cn'
import { MessageAuthor } from './MessageAuthor'
import type { Message } from './messagesApi'

export type MessageItemProps = {
  message: Message
  selected?: boolean
  onReply?: (trigger: HTMLButtonElement) => void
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
        {message.content}
      </p>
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
