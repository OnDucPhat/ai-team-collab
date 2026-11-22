import { AttachmentsContext } from './attachmentsContext'
import { AttachmentPicker } from './AttachmentPicker'
import { unavailableFile } from './attachmentsApi'
import { useAttachments } from './useAttachments'
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { MessageSearch } from './MessageSearch'
import { ReplyPanel } from './ReplyPanel'
import { MessageItem } from './MessageItem'
import { MessageComposer } from './MessageComposer'
import { TypingIndicator } from './TypingIndicator'
import { useTypingMembers, useTypingSignal } from './typing'
import { RealtimeClient } from '@/lib/realtime'
import { ReactionsContext } from './reactionsContext'
import { ReactionsStore } from './reactionsStore'
import { changeFailure, isShown, withDeleted } from './messageChanges'
import {
  deleteMessage,
  editMessage,
  findMessages,
  isMessage,
  listMessages,
  MessageRequestError,
  sendMessage,
  type Message,
  type MessageMention,
  type MessagePage,
} from './messagesApi'
import {
  applyVersion,
  recordVersion,
  versionOf,
  type MessageVersion,
  type MessageVersions,
} from './messageVersions'

export type MessageThreadProps = {
  workspaceId: string
  channelId: string
  canPost: boolean
  checkingPermissions?: boolean
  announcement?: boolean
  permissionRevision?: number
  onPostingDenied?: () => void
  onSuggestTask?: (messageId: string, trigger: HTMLButtonElement) => void
  onAccessLost?: () => void
  onMessageDeleted?: (messageId: string) => void
  currentUserId?: string | null
  targetId?: string
  targetParentId?: string
  onClearTarget?: () => void
}

function mergeMessages(...groups: Message[][]) {
  const merged = new Map<string, Message>()
  for (const item of groups.flat()) {
    const previous = merged.get(item.id)
    merged.set(item.id, {
      ...item,
      reply_count: Math.max(previous?.reply_count ?? 0, item.reply_count ?? 0),
    })
  }
  return [...merged.values()].sort(
    (a, b) =>
      a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id),
  )
}

export function MessageThread(props: MessageThreadProps) {
  const [attempt, setAttempt] = useState(0)
  return (
    <MessageConversation
      key={`${props.workspaceId}:${props.channelId}:${attempt}`}
      {...props}
      onRetry={() => setAttempt((current) => current + 1)}
    />
  )
}

function MessageConversation({
  workspaceId,
  channelId,
  canPost,
  checkingPermissions = false,
  announcement = false,
  permissionRevision = 0,
  onPostingDenied,
  onSuggestTask,
  onAccessLost,
  onMessageDeleted,
  currentUserId,
  targetId,
  targetParentId,
  onClearTarget,
  onRetry,
}: MessageThreadProps & { onRetry: () => void }) {
  const [deniedRevision, setDeniedRevision] = useState<number | null>(null)
  const permission = useRef(permissionRevision)
  useLayoutEffect(() => {
    permission.current = permissionRevision
  }, [permissionRevision])
  const canSend =
    canPost && !checkingPermissions && deniedRevision !== permissionRevision
  const postingReason = checkingPermissions
    ? 'Checking posting permissions…'
    : announcement
      ? 'Only workspace admins and owners can post in announcement channels.'
      : 'Posting is unavailable. Refresh channels to check your permissions.'
  function postingDenied() {
    setDeniedRevision(permission.current)
    onPostingDenied?.()
  }
  const initialSelection = targetId
    ? { id: targetId, parent_message_id: targetParentId }
    : null
  const [selected, setSelected] = useState<Pick<
    Message,
    'id' | 'parent_message_id'
  > | null>(initialSelection)
  const selection = useRef<Pick<Message, 'id' | 'parent_message_id'> | null>(
    initialSelection,
  )
  const focusSelection = useRef(!!targetId)
  const previousTarget = useRef(`${targetId ?? ''}:${targetParentId ?? ''}`)
  const navigate = useRef<
    (message: Pick<Message, 'id' | 'parent_message_id'>) => Promise<void>
  >(async () => {})
  const [parent, setParent] = useState<Message | null>(null)
  const [threadRevision, setThreadRevision] = useState(0)
  const replyTrigger = useRef<HTMLButtonElement | null>(null)
  const [messages, setMessages] = useState<Message[]>([])
  const attachments = useAttachments(workspaceId, channelId)
  const clearAttachments = attachments.clear
  // Newest known state per message id. Stale copies in buffers, pages, and
  // open panels are reconciled against it at render, so deletions stay final.
  const [versions, setVersions] = useState<MessageVersions>(() => new Map())
  const versionsRef = useRef(versions)
  const deletedCallback = useRef(onMessageDeleted)
  useEffect(() => {
    deletedCallback.current = onMessageDeleted
  }, [onMessageDeleted])
  useEffect(() => {
    const deleted = new Set([
      ...[...versions]
        .filter(([, version]) => version.deleted_at)
        .map(([id]) => id),
      ...messages
        .filter((message) => message.deleted_at)
        .map((message) => message.id),
      ...(parent?.deleted_at ? [parent.id] : []),
    ])
    for (const id of deleted) deletedCallback.current?.(id)
  }, [versions, messages, parent])
  const [draft, setDraft] = useState('')
  const [error, setError] = useState('')
  const [status, setStatus] = useState('Connecting')
  const [loading, setLoading] = useState(true)
  const [sending, setSending] = useState(false)
  const [unavailable, setUnavailable] = useState(false)
  const [before, setBefore] = useState<string | null>(null)
  const lifecycle = useRef<AbortController | null>(null)
  const refresh = useRef<(older?: string) => Promise<void>>(async () => {})
  const revoke = useRef<() => void>(() => {})
  const [reactions] = useState(() => new ReactionsStore(workspaceId, channelId))
  useEffect(() => {
    reactions.start(() => revoke.current())
    return () => reactions.dispose()
  }, [reactions])
  const incoming = useRef<Message[]>([])
  // Thread counts only grow, except right after a reply is deleted.
  const shrinkingThreads = useRef(new Set<string>())
  const pending = useRef(false)
  const retry = useRef<{
    content: string
    id: string
    files: string
    mentions: MessageMention[]
  } | null>(null)
  const composer = useRef<HTMLTextAreaElement>(null)
  const timeline = useRef<HTMLDivElement>(null)
  const followLatest = useRef(true)
  const showLatest = useCallback(() => {
    selection.current = null
    setSelected(null)
    setParent(null)
    focusSelection.current = false
    followLatest.current = true
    void refresh.current()
  }, [])
  const historyAnchor = useRef<{ element: Element; top: number } | null>(null)
  const realtimeClient = useRef<RealtimeClient | null>(null)
  const typing = useTypingMembers()
  const {
    started: typingStarted,
    stopped: typingStopped,
    clear: typingClear,
  } = typing
  const signalTyping = useCallback(
    (active: boolean) => realtimeClient.current?.setTyping(active),
    [],
  )
  useTypingSignal(signalTyping, canSend ? draft : '')

  const record = useCallback((id: string, version: MessageVersion) => {
    const next = recordVersion(versionsRef.current, id, version)
    if (next === versionsRef.current) return
    versionsRef.current = next
    setVersions(next)
  }, [])
  const recordDeletion = useCallback(
    (id: string) => {
      const known = versionsRef.current.get(id)
      record(id, {
        content: '',
        edited_at: known?.edited_at ?? null,
        deleted_at: known?.deleted_at ?? new Date().toISOString(),
      })
    },
    [record],
  )
  const applyUpdate = useCallback(
    (update: Message) => {
      record(update.id, versionOf(update))
      const merge = (item: Message) =>
        item.id === update.id ? { ...item, ...update } : item
      setMessages((current) => current.map(merge))
      setParent((current) => current && merge(current))
    },
    [record],
  )
  const applyDeletion = useCallback(
    (id: string) => {
      recordDeletion(id)
      setMessages((current) => withDeleted(current, id))
      setParent((current) => {
        if (current?.id !== id) return current
        const [next] = withDeleted([current], id)
        return isShown(next) ? next : null
      })
    },
    [recordDeletion],
  )

  useEffect(() => {
    const controller = new AbortController()
    lifecycle.current = controller
    let request: AbortController | undefined
    let revoked = false
    const client = new RealtimeClient({
      onState: (state) => {
        if (controller.signal.aborted || revoked) return
        setStatus(
          state === 'connected'
            ? 'Live'
            : state === 'closed'
              ? 'Offline — refresh for new messages'
              : 'Reconnecting',
        )
        if (state === 'closed') void refresh.current()
      },
      onEvent: (event) => {
        if (
          controller.signal.aborted ||
          revoked ||
          event.payload.channel_id !== channelId
        )
          return
        if (
          event.type === 'message.reactions_updated' &&
          typeof event.payload.message_id === 'string'
        ) {
          reactions.invalidate(event.payload.message_id)
          return
        }
        if (
          event.type === 'typing.started' &&
          typeof event.payload.user_id === 'string' &&
          typeof event.payload.display_name === 'string'
        ) {
          typingStarted(event.payload.user_id, event.payload.display_name)
          return
        }
        if (
          event.type === 'typing.stopped' &&
          typeof event.payload.user_id === 'string'
        ) {
          typingStopped(event.payload.user_id)
          return
        }
        if (event.type === 'message.created' && isMessage(event.payload))
          typingStopped(event.payload.author_id)
        if (
          event.type === 'message.thread_updated' &&
          isMessage(event.payload) &&
          !event.payload.parent_message_id
        ) {
          const update = event.payload
          record(update.id, versionOf(update))
          const exact = shrinkingThreads.current.delete(update.id)
          if (!exact) incoming.current.push(update)
          const count = (item: Message) =>
            exact
              ? (update.reply_count ?? 0)
              : Math.max(item.reply_count ?? 0, update.reply_count ?? 0)
          setMessages((current) =>
            current.map((item) =>
              item.id === update.id
                ? { ...update, reply_count: count(item) }
                : item,
            ),
          )
          setParent((current) => {
            if (current?.id !== update.id) return current
            const next = { ...update, reply_count: count(current) }
            return isShown(next) ? next : null
          })
        } else if (
          event.type === 'message.updated' &&
          isMessage(event.payload)
        ) {
          if (event.payload.parent_message_id) {
            record(event.payload.id, versionOf(event.payload))
            setThreadRevision((current) => current + 1)
          } else applyUpdate(event.payload)
        } else if (
          event.type === 'message.deleted' &&
          typeof event.payload.id === 'string'
        ) {
          const parentId = event.payload.parent_message_id
          if (typeof parentId === 'string') {
            recordDeletion(event.payload.id)
            shrinkingThreads.current.add(parentId)
            setThreadRevision((current) => current + 1)
          } else applyDeletion(event.payload.id)
        } else if (
          event.type === 'message.created' &&
          isMessage(event.payload) &&
          event.payload.parent_message_id
        ) {
          setThreadRevision((current) => current + 1)
        } else if (
          event.type === 'message.created' &&
          isMessage(event.payload)
        ) {
          if (selection.current) return
          incoming.current.push(event.payload)
          setMessages((current) =>
            mergeMessages(current, [event.payload as Message]),
          )
        } else if (event.type === 'channel.joined') {
          reactions.invalidate()
          setThreadRevision((current) => current + 1)
          // Fetch after the join acknowledgement so messages cannot fall into a
          // gap between the initial HTTP snapshot and room subscription.
          void refresh.current()
        } else if (
          event.type === 'channel.left' ||
          (event.type === 'error' &&
            event.payload.code === 'channel_unavailable')
        ) {
          revoke.current()
        }
      },
    })
    realtimeClient.current = client
    revoke.current = () => {
      onAccessLost?.()
      reactions.dispose()
      revoked = true
      typingClear()
      request?.abort()
      controller.abort()
      client.stop()
      setParent(null)
      setSelected(null)
      selection.current = null
      retry.current = null
      incoming.current = []
      setMessages([])
      versionsRef.current = new Map()
      setVersions(versionsRef.current)
      setDraft('')
      clearAttachments()
      setUnavailable(true)
      setSending(false)
      setLoading(false)
      setError(
        'This conversation is no longer available. Refresh messages to try again, or sign in again.',
      )
    }
    refresh.current = async (older) => {
      if (controller.signal.aborted || revoked) return
      if (older && request && !request.signal.aborted) return
      request?.abort()
      historyAnchor.current = null
      if (older) followLatest.current = false
      const current = new AbortController()
      request = current
      incoming.current = []
      setLoading(true)
      try {
        let target = selection.current
        let notice = ''
        let page: MessagePage
        try {
          page =
            target && !older
              ? await findMessages(workspaceId, channelId, current.signal, {
                  target: target.id,
                  parent: target.parent_message_id ?? undefined,
                })
              : await listMessages(
                  workspaceId,
                  channelId,
                  current.signal,
                  older,
                )
        } catch (reason) {
          if (
            !target ||
            older ||
            current.signal.aborted ||
            controller.signal.aborted ||
            !(reason instanceof MessageRequestError) ||
            reason.status !== 404
          )
            throw reason
          target = null
          notice = 'That message is no longer available.'
          selection.current = null
          focusSelection.current = false
          followLatest.current = true
          setSelected(null)
          setParent(null)
          page = await listMessages(workspaceId, channelId, current.signal)
        }
        if (
          target &&
          !older &&
          !current.signal.aborted &&
          !controller.signal.aborted
        ) {
          if (target.parent_message_id) {
            if (!page.parent || page.parent.id !== target.parent_message_id)
              throw new Error('Missing selected message')
            setParent(page.parent)
            page = {
              items: [page.parent],
              next_before: null,
              parent: page.parent,
            }
          } else if (!page.items.some((item) => item.id === target.id)) {
            throw new Error('Missing selected message')
          }
        }
        if (current.signal.aborted || controller.signal.aborted) return
        if (older && timeline.current) {
          const box = timeline.current
          const top = box.getBoundingClientRect().top
          const element =
            Array.from(box.children).find(
              (child) => child.getBoundingClientRect().bottom > top,
            ) ?? box.firstElementChild
          if (element)
            historyAnchor.current = {
              element,
              top: element.getBoundingClientRect().top - top,
            }
        }
        setMessages((previous) =>
          mergeMessages(
            older ? previous : [],
            page.items,
            selection.current ? [] : incoming.current,
          ),
        )
        setBefore(page.next_before)
        setError(notice)
      } catch (reason) {
        if (current.signal.aborted || controller.signal.aborted) return
        if (
          reason instanceof MessageRequestError &&
          [401, 403, 404].includes(reason.status)
        )
          revoke.current()
        else
          setError('We could not load messages. Please refresh to try again.')
      } finally {
        if (request === current) request = undefined
        if (!current.signal.aborted && !controller.signal.aborted)
          setLoading(false)
      }
    }
    navigate.current = async (message) => {
      selection.current = message
      setSelected(message)
      setParent(null)
      followLatest.current = false
      focusSelection.current = true
      await refresh.current()
    }
    void refresh.current()
    client.setChannel(channelId)
    client.start()
    const focus = () => {
      reactions.invalidate()
      if (document.visibilityState === 'visible') void refresh.current()
    }
    window.addEventListener('focus', focus)
    return () => {
      controller.abort()
      request?.abort()
      client.stop()
      realtimeClient.current = null
      window.removeEventListener('focus', focus)
    }
  }, [
    workspaceId,
    channelId,
    typingStarted,
    typingStopped,
    typingClear,
    clearAttachments,
    reactions,
    onAccessLost,
    record,
    recordDeletion,
    applyUpdate,
    applyDeletion,
  ])

  async function change(message: Message, content?: string) {
    const signal = lifecycle.current?.signal
    if (!signal || signal.aborted)
      throw new Error(changeFailure(null, content ? 'edit' : 'delete'))
    let failure: unknown
    try {
      if (content === undefined) {
        await deleteMessage(workspaceId, channelId, message.id, signal)
        applyDeletion(message.id)
      } else
        applyUpdate(
          await editMessage(workspaceId, channelId, message, content, signal),
        )
      return
    } catch (reason) {
      failure = reason
    }
    if (failure instanceof MessageRequestError && failure.status === 401)
      revoke.current()
    throw new Error(
      changeFailure(failure, content === undefined ? 'delete' : 'edit'),
    )
  }

  const own = (message: Message) =>
    Boolean(currentUserId) &&
    message.author_id === currentUserId &&
    !message.deleted_at &&
    !unavailable

  useEffect(() => {
    const key = `${targetId ?? ''}:${targetParentId ?? ''}`
    if (previousTarget.current === key) return
    previousTarget.current = key
    let cancelled = false
    void Promise.resolve().then(() => {
      if (cancelled) return
      if (targetId)
        void navigate.current({
          id: targetId,
          parent_message_id: targetParentId,
        })
      else showLatest()
    })
    return () => {
      cancelled = true
    }
  }, [targetId, targetParentId, showLatest])

  useLayoutEffect(() => {
    if (focusSelection.current && selection.current && timeline.current) {
      const rootId = selection.current.parent_message_id ?? selection.current.id
      const element = Array.from(timeline.current.children).find(
        (child) => child.getAttribute('data-message-id') === rootId,
      ) as HTMLElement | undefined
      if (element) {
        focusSelection.current = false
        if (!selection.current.parent_message_id) {
          element.focus({ preventScroll: true })
          element.scrollIntoView?.({ block: 'nearest' })
        }
        timeline.current.scrollTop =
          element.offsetTop - timeline.current.offsetTop
      }
    }
    const anchor = historyAnchor.current
    historyAnchor.current = null
    if (
      anchor &&
      timeline.current &&
      timeline.current.contains(anchor.element)
    ) {
      timeline.current.scrollTop +=
        anchor.element.getBoundingClientRect().top -
        timeline.current.getBoundingClientRect().top -
        anchor.top
      return
    }
    if (followLatest.current && timeline.current)
      timeline.current.scrollTop = timeline.current.scrollHeight
  }, [messages])

  async function send(mentions: MessageMention[] = []) {
    const signal = lifecycle.current?.signal
    if (
      !signal ||
      signal.aborted ||
      pending.current ||
      !canSend ||
      attachments.busy ||
      (!draft.trim() && !attachments.ids.length) ||
      [...draft].length > 5000
    )
      return
    const attempt =
      retry.current?.content === draft &&
      retry.current.files === JSON.stringify(attachments.ids) &&
      JSON.stringify(retry.current.mentions) === JSON.stringify(mentions)
        ? retry.current
        : {
            content: draft,
            id: crypto.randomUUID(),
            files: JSON.stringify(attachments.ids),
            mentions,
          }
    retry.current = attempt
    pending.current = true
    setSending(true)
    setError('')
    try {
      const message = await sendMessage(
        workspaceId,
        channelId,
        attempt.content,
        attempt.id,
        signal,
        undefined,
        attachments.ids,
        attempt.mentions,
      )
      if (signal.aborted) return
      incoming.current.push(message)
      followLatest.current = !selection.current
      setMessages((current) => mergeMessages(current, [message]))
      setDraft('')
      clearAttachments()
      retry.current = null
      composer.current?.focus()
    } catch (reason) {
      if (signal.aborted) return
      if (reason instanceof MessageRequestError && reason.status === 403) {
        postingDenied()
      } else if (
        reason instanceof MessageRequestError &&
        reason.status === 409 &&
        attempt.files !== '[]'
      ) {
        setError(unavailableFile)
      } else if (
        reason instanceof MessageRequestError &&
        reason.status === 422
      ) {
        setError(
          'Check your text and select mentions again with @. A mentioned member may have changed.',
        )
      } else if (
        reason instanceof MessageRequestError &&
        [401, 404].includes(reason.status)
      )
        revoke.current()
      else
        setError(
          'We could not confirm delivery. Your text is saved here; send it again to retry safely.',
        )
    } finally {
      pending.current = false
      if (!signal.aborted) setSending(false)
    }
  }

  const view = (message: Message) =>
    applyVersion(message, versions.get(message.id))
  const shown = messages.map(view).filter(isShown)
  const parentView = parent ? view(parent) : null

  function dropReplyTarget() {
    selection.current = null
    focusSelection.current = false
    setSelected(null)
    setError('That message is no longer available.')
  }

  return (
    <AttachmentsContext.Provider value={{ workspaceId, channelId }}>
      <ReactionsContext.Provider value={unavailable ? null : reactions}>
        <section
          aria-label="Conversation"
          className="mt-8 border-t border-line pt-6"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h3 className="font-semibold">Messages</h3>
            <p
              role="status"
              aria-label="Message connection"
              className="text-xs text-muted"
            >
              {unavailable ? 'Unavailable' : status}
            </p>
            <button
              type="button"
              disabled={loading}
              onClick={() => (unavailable ? onRetry() : void refresh.current())}
              className="min-h-11 text-sm font-semibold text-accent-text disabled:opacity-60"
            >
              Refresh messages
            </button>
          </div>
          {!unavailable && (
            <MessageSearch
              onSuggestTask={onSuggestTask}
              workspaceId={workspaceId}
              channelId={channelId}
              onOpen={(message) => navigate.current(message)}
              onRevoke={() => revoke.current()}
              versions={versions}
              members={[
                ...new Map(
                  messages.map((message) => [
                    message.author_id,
                    message.author_name,
                  ]),
                ),
              ].map(([user_id, display_name]) => ({ user_id, display_name }))}
            />
          )}
          {selected && (
            <div className="my-3 flex flex-wrap items-center gap-3 text-sm">
              <p>Viewing a message in context.</p>
              <button
                type="button"
                className="min-h-11 font-semibold text-accent-text"
                onClick={() => {
                  if (targetId && onClearTarget) {
                    onClearTarget()
                    return
                  }
                  showLatest()
                }}
              >
                Back to latest messages
              </button>
            </div>
          )}
          {error && (
            <p role="alert" className="my-3 text-sm text-ink">
              {error}
            </p>
          )}
          {before && (
            <button
              type="button"
              disabled={loading || unavailable}
              onClick={() => {
                followLatest.current = false
                void refresh.current(before)
              }}
              className="min-h-11 text-sm font-semibold text-accent-text disabled:opacity-60"
            >
              Load older messages
            </button>
          )}
          {loading && (
            <p role="status" className="py-3 text-sm text-muted">
              Loading messages…
            </p>
          )}
          <div
            ref={timeline}
            role="log"
            aria-label="Messages"
            aria-live="polite"
            onScroll={() => {
              const box = timeline.current
              if (box) {
                followLatest.current =
                  !selection.current &&
                  !(before && box.scrollTop < 80) &&
                  box.scrollHeight - box.scrollTop - box.clientHeight < 80
                if (box.scrollTop < 80 && before && !loading && !unavailable)
                  void refresh.current(before)
              }
            }}
            className="max-h-96 space-y-5 overflow-y-auto py-4 [overflow-anchor:none]"
          >
            {shown.map((message) => (
              <MessageItem
                onSuggestTask={onSuggestTask}
                key={message.id}
                message={message}
                selected={selected?.id === message.id}
                onReply={(trigger) => {
                  replyTrigger.current = trigger
                  setParent(message)
                }}
                onEdit={
                  own(message) && canSend
                    ? (content) => change(message, content)
                    : undefined
                }
                onDelete={own(message) ? () => change(message) : undefined}
              />
            ))}
          </div>
          {parentView && isShown(parentView) && !unavailable && (
            <ReplyPanel
              onSuggestTask={onSuggestTask}
              currentUserId={currentUserId}
              canPost={canSend}
              postingReason={postingReason}
              onPostingDenied={postingDenied}
              key={`${workspaceId}:${channelId}:${parentView.id}`}
              workspaceId={workspaceId}
              channelId={channelId}
              parent={parentView}
              versions={versions}
              revision={threadRevision}
              targetId={
                selected?.parent_message_id === parentView.id
                  ? selected.id
                  : undefined
              }
              onRevoke={() => revoke.current()}
              onTargetUnavailable={dropReplyTarget}
              onMessageUpdated={applyUpdate}
              onMessageDeleted={recordDeletion}
              onClose={() => {
                setParent(null)
                replyTrigger.current?.focus()
              }}
              onParent={(update) => {
                record(update.id, versionOf(update))
                setMessages((current) =>
                  current.map((item) =>
                    item.id === update.id ? update : item,
                  ),
                )
                setParent((current) =>
                  current?.id === update.id ? update : current,
                )
              }}
            />
          )}
          {!loading && !unavailable && shown.length === 0 && (
            <p className="py-5 text-sm text-muted">
              No messages yet. Start the conversation.
            </p>
          )}
          {!unavailable && <TypingIndicator names={typing.names} />}
          <AttachmentPicker
            attachments={attachments}
            disabled={sending || unavailable || !canSend}
            label="Message files"
          />
          <MessageComposer
            attachments={attachments}
            workspaceId={workspaceId}
            channelId={channelId}
            kind="Message"
            draft={draft}
            sending={sending}
            unavailable={unavailable}
            canPost={canSend}
            postingReason={postingReason}
            inputRef={composer}
            onDraft={setDraft}
            onSend={(mentions) => void send(mentions)}
          />
        </section>
      </ReactionsContext.Provider>
    </AttachmentsContext.Provider>
  )
}
