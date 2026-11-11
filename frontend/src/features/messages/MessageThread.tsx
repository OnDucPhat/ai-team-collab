import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { MessageSearch } from './MessageSearch'
import { ReplyPanel } from './ReplyPanel'
import { MessageItem } from './MessageItem'
import { MessageComposer } from './MessageComposer'
import { RealtimeClient } from '@/lib/realtime'
import {
  findMessages,
  isMessage,
  listMentionCandidates,
  listMessages,
  MessageRequestError,
  resolveMentions,
  sendMessage,
  type MentionCandidate,
  type Message,
} from './messagesApi'

export type MessageThreadProps = { workspaceId: string; channelId: string }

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
  return (
    <MessageConversation
      key={`${props.workspaceId}:${props.channelId}`}
      {...props}
    />
  )
}

function MessageConversation({ workspaceId, channelId }: MessageThreadProps) {
  const [selected, setSelected] = useState<Message | null>(null)
  const selection = useRef<Message | null>(null)
  const focusSelection = useRef(false)
  const navigate = useRef<(message: Message) => Promise<void>>(async () => {})
  const [parent, setParent] = useState<Message | null>(null)
  const [threadRevision, setThreadRevision] = useState(0)
  const replyTrigger = useRef<HTMLButtonElement | null>(null)
  const [messages, setMessages] = useState<Message[]>([])
  const [candidates, setCandidates] = useState<MentionCandidate[]>([])
  const candidatesLoaded = useRef(false)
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
  const incoming = useRef<Message[]>([])
  const pending = useRef(false)
  const retry = useRef<{ content: string; id: string } | null>(null)
  const composer = useRef<HTMLTextAreaElement>(null)
  const timeline = useRef<HTMLDivElement>(null)
  const followLatest = useRef(true)
  const historyAnchor = useRef<{ element: Element; top: number } | null>(null)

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
          event.type === 'message.thread_updated' &&
          isMessage(event.payload) &&
          !event.payload.parent_message_id
        ) {
          const update = event.payload
          incoming.current.push(update)
          setMessages((current) =>
            current.map((item) =>
              item.id === update.id
                ? {
                    ...update,
                    reply_count: Math.max(
                      item.reply_count ?? 0,
                      update.reply_count ?? 0,
                    ),
                  }
                : item,
            ),
          )
          setParent((current) =>
            current?.id === update.id
              ? {
                  ...update,
                  reply_count: Math.max(
                    current.reply_count ?? 0,
                    update.reply_count ?? 0,
                  ),
                }
              : current,
          )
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
    revoke.current = () => {
      revoked = true
      request?.abort()
      controller.abort()
      client.stop()
      setParent(null)
      setSelected(null)
      selection.current = null
      retry.current = null
      setMessages([])
      setDraft('')
      setUnavailable(true)
      setSending(false)
      setLoading(false)
      setError(
        'This conversation is no longer available. Refresh channels or sign in again.',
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
        const target = selection.current
        const page =
          target && !older
            ? await findMessages(workspaceId, channelId, current.signal, {
                target: target.id,
              })
            : await listMessages(workspaceId, channelId, current.signal, older)
        if (
          target &&
          !older &&
          !current.signal.aborted &&
          !controller.signal.aborted
        ) {
          const rootId = target.parent_message_id ?? target.id
          const root = page.items.find((item) => item.id === rootId)
          if (!root) throw new Error('Missing selected message')
          if (target.parent_message_id) setParent(root)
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
        setError('')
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
      if (document.visibilityState === 'visible') void refresh.current()
    }
    window.addEventListener('focus', focus)
    return () => {
      controller.abort()
      request?.abort()
      client.stop()
      window.removeEventListener('focus', focus)
    }
  }, [workspaceId, channelId])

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

  function ensureCandidates(value: string) {
    if (!candidatesLoaded.current && value.includes('@')) {
      candidatesLoaded.current = true
      const signal = lifecycle.current?.signal
      if (signal && !signal.aborted)
        void listMentionCandidates(workspaceId, channelId, signal)
          .then((list) => {
            if (!signal.aborted) setCandidates(list)
          })
          .catch(() => {})
    }
  }

  function handleDraft(value: string) {
    setDraft(value)
    ensureCandidates(value)
  }

  async function send() {
    const signal = lifecycle.current?.signal
    if (
      !signal ||
      signal.aborted ||
      pending.current ||
      !draft.trim() ||
      [...draft].length > 5000
    )
      return
    const attempt =
      retry.current?.content === draft
        ? retry.current
        : { content: draft, id: crypto.randomUUID() }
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
        resolveMentions(attempt.content, candidates),
      )
      if (signal.aborted) return
      incoming.current.push(message)
      followLatest.current = !selection.current
      setMessages((current) => mergeMessages(current, [message]))
      setDraft('')
      retry.current = null
      composer.current?.focus()
    } catch (reason) {
      if (signal.aborted) return
      if (
        reason instanceof MessageRequestError &&
        [401, 403, 404].includes(reason.status)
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

  return (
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
          disabled={loading || unavailable}
          onClick={() => void refresh.current()}
          className="min-h-11 text-sm font-semibold text-accent-text disabled:opacity-60"
        >
          Refresh messages
        </button>
      </div>
      {!unavailable && (
        <MessageSearch
          workspaceId={workspaceId}
          channelId={channelId}
          onOpen={(message) => navigate.current(message)}
          onRevoke={() => revoke.current()}
        />
      )}
      {selected && (
        <div className="my-3 flex flex-wrap items-center gap-3 text-sm">
          <p>Viewing a search result in context.</p>
          <button
            type="button"
            className="min-h-11 font-semibold text-accent-text"
            onClick={() => {
              selection.current = null
              setSelected(null)
              setParent(null)
              focusSelection.current = false
              followLatest.current = true
              void refresh.current()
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
        {messages.map((message) => (
          <MessageItem
            key={message.id}
            message={message}
            selected={selected?.id === message.id}
            onReply={(trigger) => {
              replyTrigger.current = trigger
              setParent(message)
            }}
          />
        ))}
      </div>
      {parent && !unavailable && (
        <ReplyPanel
          key={`${workspaceId}:${channelId}:${parent.id}`}
          workspaceId={workspaceId}
          channelId={channelId}
          parent={parent}
          revision={threadRevision}
          mentionCandidates={candidates.length > 0 ? candidates : undefined}
          onMentionIntent={ensureCandidates}
          targetId={
            selected?.parent_message_id === parent.id ? selected.id : undefined
          }
          onRevoke={() => revoke.current()}
          onClose={() => {
            setParent(null)
            replyTrigger.current?.focus()
          }}
          onParent={(update) => {
            setMessages((current) =>
              current.map((item) => (item.id === update.id ? update : item)),
            )
            setParent((current) =>
              current?.id === update.id ? update : current,
            )
          }}
        />
      )}
      {!loading && !unavailable && messages.length === 0 && (
        <p className="py-5 text-sm text-muted">
          No messages yet. Start the conversation.
        </p>
      )}
      <MessageComposer
        kind="Message"
        draft={draft}
        sending={sending}
        unavailable={unavailable}
        inputRef={composer}
        mentionCandidates={candidates.length > 0 ? candidates : undefined}
        onDraft={handleDraft}
        onSend={() => void send()}
      />
    </section>
  )
}
