import { useParams, useSearchParams } from 'react-router'
import { ConversationsPage } from '@/features/conversations/ConversationsPage'
import { MessageThread } from '@/features/messages/MessageThread'

function ConversationThread(props: {
  workspaceId: string
  channelId: string
  canPost: boolean
}) {
  const [params, setParams] = useSearchParams()
  const targetId = params.get('message') ?? undefined
  const targetParentId = params.get('thread') ?? undefined
  return (
    <MessageThread
      {...props}
      targetId={targetId}
      targetParentId={targetParentId}
      onClearTarget={() => {
        setParams(
          (current) => {
            const next = new URLSearchParams(current)
            next.delete('message')
            next.delete('thread')
            return next
          },
          { replace: true },
        )
      }}
    />
  )
}

export function WorkspaceConversationsRoute() {
  const { workspaceId = '', conversationId } = useParams()
  return (
    <ConversationsPage
      key={workspaceId}
      workspaceId={workspaceId}
      conversationId={conversationId}
      Thread={ConversationThread}
    />
  )
}
