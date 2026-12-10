import { useCallback, useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import {
  listNotifications,
  markNotificationRead,
  NotificationRequestError,
  type MentionNotification,
} from './notificationsApi'

export type NotificationsButtonProps = {
  workspaceId: string
  onUnauthorized: () => void
  revision?: number
}

export function NotificationsButton({
  workspaceId,
  onUnauthorized,
  revision = 0,
}: NotificationsButtonProps) {
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState<MentionNotification[]>([])
  const [unread, setUnread] = useState<number | null>(null)
  const [before, setBefore] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [pending, setPending] = useState(false)
  const [error, setError] = useState('')
  const [unavailable, setUnavailable] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const request = useRef<AbortController | null>(null)
  const lifecycle = useRef<AbortController | null>(null)
  const reading = useRef(false)
  const accessError = useCallback(
    (reason: unknown) => {
      if (
        !(reason instanceof NotificationRequestError) ||
        ![401, 403, 404].includes(reason.status)
      )
        return false
      setItems([])
      request.current?.abort()
      setLoading(false)
      setUnread(null)
      setBefore(null)
      if (reason.status === 401) {
        setUnavailable(true)
        onUnauthorized()
      }
      setError(
        'These notifications are no longer available. Refresh to check your access.',
      )
      return true
    },
    [onUnauthorized],
  )
  const load = useCallback(
    async (older?: string) => {
      if (lifecycle.current?.signal.aborted) return
      request.current?.abort()
      const controller = new AbortController()
      request.current = controller
      setLoading(true)
      try {
        const page = await listNotifications(
          workspaceId,
          controller.signal,
          older,
        )
        if (controller.signal.aborted || lifecycle.current?.signal.aborted)
          return
        setItems((previous) => [
          ...new Map(
            [...(older ? previous : []), ...page.items].map((item) => [
              item.id,
              item,
            ]),
          ).values(),
        ])
        setUnread(page.unread_count)
        setBefore(page.next_before)
        setError('')
      } catch (reason) {
        if (
          !controller.signal.aborted &&
          !lifecycle.current?.signal.aborted &&
          !accessError(reason)
        )
          setError('Could not load notifications. Refresh to retry.')
      } finally {
        if (!controller.signal.aborted && !lifecycle.current?.signal.aborted)
          setLoading(false)
      }
    },
    [workspaceId, accessError],
  )
  useEffect(() => {
    const controller = new AbortController()
    lifecycle.current = controller
    const refresh = () => {
      if (document.visibilityState === 'visible') void load()
    }
    const timer = setInterval(refresh, 30000)
    window.addEventListener('focus', refresh)
    return () => {
      controller.abort()
      request.current?.abort()
      clearInterval(timer)
      window.removeEventListener('focus', refresh)
    }
  }, [load])
  useEffect(() => {
    void Promise.resolve().then(() => load())
  }, [load, revision])
  useEffect(() => {
    if (!open) return
    const close = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false)
        trigger.current?.focus()
      }
    }
    window.addEventListener('keydown', close)
    return () => window.removeEventListener('keydown', close)
  }, [open])
  async function read(item: MentionNotification) {
    const signal = lifecycle.current?.signal
    if (!signal || signal.aborted || reading.current) return
    reading.current = true
    setPending(true)
    try {
      await markNotificationRead(workspaceId, item.id, signal)
      if (!signal.aborted) await load()
    } catch (reason) {
      if (!signal.aborted && !accessError(reason))
        setError('Could not mark this notification as read. Try again.')
    } finally {
      reading.current = false
      if (!signal.aborted) setPending(false)
    }
  }
  return (
    <div className="relative">
      <button
        ref={trigger}
        type="button"
        aria-expanded={open}
        aria-controls="workspace-notifications"
        aria-label={
          unread === null ? 'Notifications' : `Notifications (${unread} unread)`
        }
        onClick={() => setOpen((value) => !value)}
        className="min-h-11 text-sm font-semibold text-accent-text"
      >
        Notifications{unread !== null && unread > 0 ? ` (${unread})` : ''}
      </button>
      {open && (
        <section
          id="workspace-notifications"
          aria-label="Notifications"
          className="absolute left-0 z-20 mt-2 max-h-[70vh] w-[min(24rem,calc(100vw-3rem))] overflow-y-auto rounded-xl border border-muted bg-paper p-4 text-ink shadow-xl sm:right-0 sm:left-auto"
        >
          <h2 className="font-display text-xl font-semibold">Mentions</h2>
          <button
            type="button"
            disabled={loading || unavailable}
            onClick={() => void load()}
            className="min-h-11 text-sm font-semibold text-accent-text"
          >
            Refresh notifications
          </button>
          {loading && (
            <p role="status" className="text-sm text-muted">
              Loading notifications…
            </p>
          )}
          {error && (
            <p role="alert" className="my-2 text-sm">
              {error}
            </p>
          )}
          {!loading && !error && !items.length && (
            <p className="py-3 text-sm text-muted">No mentions yet.</p>
          )}
          <ul className="space-y-3">
            {items.map((item) => (
              <li
                key={item.id}
                className="rounded-lg border border-line p-3 text-sm wrap-anywhere"
              >
                <p className="font-semibold">
                  {item.author_name} mentioned you in{' '}
                  {item.conversation_type === 'direct'
                    ? 'a direct message'
                    : item.conversation_type === 'group'
                      ? 'a group message'
                      : `#${item.channel_name}`}
                </p>
                {!item.read_at && (
                  <p className="mt-1 font-semibold text-accent-text">Unread</p>
                )}
                <p className="mt-2 whitespace-pre-wrap">{item.content}</p>
                <time
                  dateTime={item.created_at}
                  className="mt-2 block text-xs text-muted"
                >
                  {new Date(item.created_at).toLocaleString()}
                </time>
                <div className="mt-2 flex flex-wrap items-center gap-x-4">
                  <Link
                    to={`/app/workspaces/${encodeURIComponent(workspaceId)}/${item.conversation_type ? 'messages' : 'channels'}/${encodeURIComponent(item.channel_id)}?message=${encodeURIComponent(item.message_id)}${item.parent_message_id ? `&thread=${encodeURIComponent(item.parent_message_id)}` : ''}`}
                    onClick={() => setOpen(false)}
                    className="min-h-11 content-center font-semibold text-accent-text"
                  >
                    Open message
                  </Link>
                  {!item.read_at && (
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => void read(item)}
                      className="min-h-11 font-semibold text-accent-text"
                    >
                      Mark as read
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
          {before && (
            <button
              type="button"
              disabled={loading || unavailable}
              onClick={() => void load(before)}
              className="mt-2 min-h-11 text-sm font-semibold text-accent-text"
            >
              Load older notifications
            </button>
          )}
        </section>
      )}
    </div>
  )
}
