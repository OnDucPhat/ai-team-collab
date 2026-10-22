import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Button } from '@/components/Button'
import { RealtimeClient } from '@/lib/realtime'
import {
  isMessage,
  listMessages,
  MessageRequestError,
  sendMessage,
  type Message,
} from './messagesApi'

export type MessageThreadProps = { workspaceId: string; channelId: string }

function mergeMessages(...groups: Message[][]) {
  return [
    ...new Map(groups.flat().map((item) => [item.id, item])).values(),
  ].sort(
    (a, b) =>
      a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id),
  )
}

export function MessageThread({ workspaceId, channelId }: MessageThreadProps) {
  const [messages, setMessages] = useState<Message[]>([])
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
        if (event.type === 'message.created' && isMessage(event.payload)) {
          incoming.current.push(event.payload)
          setMessages((current) =>
            mergeMessages(current, [event.payload as Message]),
          )
        } else if (event.type === 'channel.joined') {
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
        const page = await listMessages(
          workspaceId,
          channelId,
          current.signal,
          older,
        )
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
          mergeMessages(older ? previous : [], page.items, incoming.current),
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
      )
      if (signal.aborted) return
      incoming.current.push(message)
      followLatest.current = true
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
              !(before && box.scrollTop < 80) &&
              box.scrollHeight - box.scrollTop - box.clientHeight < 80
            if (box.scrollTop < 80 && before && !loading && !unavailable)
              void refresh.current(before)
          }
        }}
        className="max-h-96 space-y-5 overflow-y-auto py-4 [overflow-anchor:none]"
      >
        {messages.map((message) => (
          <article
            key={message.id}
            className="rounded-xl border border-line p-4"
          >
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="font-semibold wrap-anywhere">
                {message.author_name}
              </span>
              <time
                dateTime={message.created_at}
                className="text-xs text-muted"
              >
                {new Date(message.created_at).toLocaleString()}
              </time>
            </div>
            <p className="mt-2 text-sm leading-relaxed wrap-anywhere whitespace-pre-wrap">
              {message.content}
            </p>
          </article>
        ))}
      </div>
      {!loading && !unavailable && messages.length === 0 && (
        <p className="py-5 text-sm text-muted">
          No messages yet. Start the conversation.
        </p>
      )}
      <form
        onSubmit={(event) => {
          event.preventDefault()
          void send()
        }}
        className="mt-4"
      >
        <label htmlFor="message-composer" className="text-sm font-semibold">
          Message
        </label>
        <textarea
          ref={composer}
          id="message-composer"
          value={draft}
          disabled={unavailable}
          readOnly={sending}
          rows={3}
          aria-describedby="message-help"
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (
              event.key === 'Enter' &&
              !event.shiftKey &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault()
              void send()
            }
          }}
          className="mt-2 block w-full resize-y rounded-xl border border-muted bg-paper p-3 text-sm text-ink disabled:opacity-60"
        />
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
          <p id="message-help" className="text-xs text-muted">
            Enter to send · Shift+Enter for a new line · {[...draft].length}
            /5,000
          </p>
          <Button
            type="submit"
            variant="primary"
            disabled={
              sending ||
              unavailable ||
              !draft.trim() ||
              [...draft].length > 5000
            }
          >
            {sending ? 'Sending…' : 'Send message'}
          </Button>
        </div>
      </form>
    </section>
  )
}
