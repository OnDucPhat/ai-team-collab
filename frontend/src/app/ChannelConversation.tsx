import { restoreSession } from '@/features/auth/authSession'
import { useCallback, useContext, useEffect, useState } from 'react'
import {
  MessageThread,
  type MessageThreadProps,
} from '@/features/messages/MessageThread'
import { TaskSuggestionDialog } from '@/features/tasks/TaskSuggestionDialog'
import { ChannelTasksContext } from './channelTasksContext'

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
  const [selection, setSelection] = useState<{
    id: string
    trigger: HTMLElement
  } | null>(null)
  const [unavailable, setUnavailable] = useState(false)
  const { created } = useContext(ChannelTasksContext)
  const revoke = useCallback(() => {
    setSelection(null)
    setUnavailable(true)
  }, [])
  return (
    <>
      {!unavailable && (
        <MessageThread
          {...props}
          currentUserId={currentUserId}
          onMessageDeleted={(id) =>
            setSelection((current) => (current?.id === id ? null : current))
          }
          onAccessLost={revoke}
          onSuggestTask={(id, trigger) => setSelection({ id, trigger })}
        />
      )}
      {selection && (
        <TaskSuggestionDialog
          key={selection.id}
          workspaceId={props.workspaceId}
          channelId={props.channelId}
          messageId={selection.id}
          returnFocus={selection.trigger}
          onClose={() => setSelection(null)}
          onRevoke={revoke}
          onCreated={() => {
            created()
            setSelection(null)
          }}
        />
      )}
      {unavailable && (
        <div className="mt-3 text-sm">
          <p role="alert">
            This conversation is unavailable. Refresh messages to check access,
            or sign in again.
          </p>
          <button
            type="button"
            className="min-h-11 font-semibold text-accent-text"
            onClick={() => setUnavailable(false)}
          >
            Refresh messages
          </button>
        </div>
      )}
    </>
  )
}
