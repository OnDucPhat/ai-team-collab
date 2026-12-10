import { restoreSession } from '@/features/auth/authSession'
import { getAiEnabled } from '@/features/channels/channelAiApi'
import { ChannelSummaryDialog } from '@/features/channels/components/ChannelSummaryDialog'
import { useCallback, useContext, useEffect, useState } from 'react'
import {
  MessageThread,
  type MessageThreadProps,
} from '@/features/messages/MessageThread'
import { TaskSuggestionDialog } from '@/features/tasks/TaskSuggestionDialog'
import { ChannelTasksContext } from './channelTasksContext'

export type ChannelConversationProps = Omit<MessageThreadProps, 'currentUserId'>

export function ChannelConversation(props: ChannelConversationProps) {
  return (
    <SelectedChannelConversation
      key={`${props.workspaceId}:${props.channelId}`}
      {...props}
    />
  )
}

function SelectedChannelConversation(props: ChannelConversationProps) {
  const { workspaceId, channelId, permissionRevision } = props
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
  const [aiEnabled, setAiEnabled] = useState(false)
  const [summaryTrigger, setSummaryTrigger] =
    useState<HTMLButtonElement | null>(null)
  useEffect(() => {
    if (unavailable) return
    const controller = new AbortController()
    void getAiEnabled(workspaceId, channelId, controller.signal)
      .catch(() => false)
      .then((enabled) => {
        if (controller.signal.aborted) return
        setAiEnabled(enabled)
        if (!enabled) {
          setSelection(null)
          setSummaryTrigger(null)
        }
      })
    return () => controller.abort()
  }, [workspaceId, channelId, permissionRevision, unavailable])
  const { created } = useContext(ChannelTasksContext)
  const revoke = useCallback(() => {
    setSelection(null)
    setSummaryTrigger(null)
    setAiEnabled(false)
    setUnavailable(true)
  }, [])
  return (
    <>
      {aiEnabled && !unavailable && (
        <button
          type="button"
          className="mt-3 min-h-11 rounded-lg border border-muted px-3 text-sm font-semibold text-accent-text"
          onClick={(event) => setSummaryTrigger(event.currentTarget)}
        >
          Summarize channel
        </button>
      )}
      {!unavailable && (
        <MessageThread
          {...props}
          currentUserId={currentUserId}
          onMessageDeleted={(id) =>
            setSelection((current) => (current?.id === id ? null : current))
          }
          onAccessLost={revoke}
          onSuggestTask={
            aiEnabled
              ? (id, trigger) => setSelection({ id, trigger })
              : undefined
          }
        />
      )}
      {summaryTrigger && (
        <ChannelSummaryDialog
          workspaceId={workspaceId}
          channelId={channelId}
          returnFocus={summaryTrigger}
          onClose={() => setSummaryTrigger(null)}
          onRevoke={revoke}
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
