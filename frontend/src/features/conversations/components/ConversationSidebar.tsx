import { Link } from 'react-router'
import { cn } from '@/lib/cn'
import {
  conversationsPath,
  conversationTitle,
  type Conversation,
} from '../conversationsApi'

export type ConversationSidebarProps = {
  workspaceId: string
  conversationId?: string
  currentUserId: string
  conversations: readonly Conversation[]
}

export function ConversationSidebar({
  workspaceId,
  conversationId,
  currentUserId,
  conversations,
}: ConversationSidebarProps) {
  return (
    <nav aria-label="Direct messages" className="mt-5">
      {conversations.length === 0 ? (
        <p className="py-4 text-sm text-muted">No conversations yet.</p>
      ) : (
        <ul className="space-y-1">
          {conversations.map((conversation) => {
            const title = conversationTitle(conversation, currentUserId)
            const size =
              conversation.type === 'group'
                ? `${conversation.members.length} people`
                : ''
            const current = conversation.id === conversationId
            return (
              <li key={conversation.id}>
                <Link
                  to={conversationsPath(workspaceId, conversation.id)}
                  aria-label={[title, size].filter(Boolean).join(' ')}
                  aria-current={current ? 'page' : undefined}
                  className={cn(
                    'flex min-h-12 flex-col justify-center rounded-lg px-3 py-2 text-sm hover:bg-periwinkle/20',
                    current && 'bg-periwinkle/30 font-semibold',
                  )}
                >
                  <span className="min-w-0 wrap-anywhere">{title}</span>
                  {size && (
                    <span className="mt-1 text-xs font-normal text-muted">
                      {size}
                    </span>
                  )}
                </Link>
              </li>
            )
          })}
        </ul>
      )}
    </nav>
  )
}
