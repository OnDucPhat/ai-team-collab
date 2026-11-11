import { useParams } from 'react-router'
import { ConversationsPage } from '@/features/conversations/ConversationsPage'
import { MessageThread } from '@/features/messages/MessageThread'

export function WorkspaceConversationsRoute() {
  const { workspaceId = '', conversationId } = useParams()
  return (
    <ConversationsPage
      key={workspaceId}
      workspaceId={workspaceId}
      conversationId={conversationId}
      Thread={MessageThread}
    />
  )
}
