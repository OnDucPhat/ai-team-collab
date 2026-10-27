import { cn } from '@/lib/cn'
import type { Message } from './messagesApi'

export type MessageAuthorProps = { name: string; role: Message['author_role'] }

export function MessageAuthor({ name, role }: MessageAuthorProps) {
  return (
    <span className="inline-flex flex-wrap items-baseline gap-x-2">
      <span
        className={cn(
          'font-semibold wrap-anywhere',
          role === 'owner'
            ? 'text-role-owner'
            : role === 'admin'
              ? 'text-accent-text'
              : role === null
                ? 'text-muted'
                : 'text-ink',
        )}
      >
        {name}
      </span>
      {role !== undefined && (
        <span className="text-xs text-muted">
          {role === null
            ? 'Former member'
            : role[0].toUpperCase() + role.slice(1)}
        </span>
      )}
    </span>
  )
}
