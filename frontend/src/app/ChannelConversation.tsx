import { useEffect, useState } from 'react'
import { restoreSession } from '@/features/auth/authSession'
import {
  MessageThread,
  type MessageThreadProps,
} from '@/features/messages/MessageThread'

export type ChannelConversationProps = Omit<MessageThreadProps, 'currentUserId'>

export function ChannelConversation(props: ChannelConversationProps) {
  const [currentUserId, setCurrentUserId] = useState<string | null>(null)
  useEffect(() => {
    let active = true
    void restoreSession().then((user) => {
      if (active) setCurrentUserId(user?.id ?? null)
    })
    return () => {
      active = false
    }
  }, [])
  return <MessageThread {...props} currentUserId={currentUserId} />
}
