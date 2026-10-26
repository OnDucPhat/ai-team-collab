import { useEffect, useRef, useState } from 'react'
import { cn } from '@/lib/cn'
import {
  fetchUnreadCount,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  type Notification,
} from './notificationsApi'

export type NotificationBellProps = {
  pollMs?: number
}

export function NotificationBell({ pollMs = 30000 }: NotificationBellProps) {
  const [open, setOpen] = useState(false)
  const [unread, setUnread] = useState(0)
  const [items, setItems] = useState<Notification[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const mounted = useRef(true)

  useEffect(() => {
    mounted.current = true
    const controller = new AbortController()
    const poll = () =>
      fetchUnreadCount(controller.signal)
        .then((count) => mounted.current && setUnread(count))
        .catch(() => {})
    void poll()
    const timer = setInterval(poll, pollMs)
    return () => {
      mounted.current = false
      controller.abort()
      clearInterval(timer)
    }
  }, [pollMs])

  async function load() {
    setLoading(true)
    setError('')
    try {
      const feed = await listNotifications(new AbortController().signal)
      if (!mounted.current) return
      setItems(feed.items)
      setUnread(feed.unread_count)
    } catch {
      if (mounted.current) setError('We could not load notifications.')
    } finally {
      if (mounted.current) setLoading(false)
    }
  }

  function toggle() {
    setOpen((previous) => {
      if (!previous) void load()
      return !previous
    })
  }

  async function readOne(notification: Notification) {
    if (notification.read_at) return
    try {
      await markNotificationRead(notification.id)
      setItems((list) =>
        list.map((item) =>
          item.id === notification.id
            ? { ...item, read_at: new Date().toISOString() }
            : item,
        ),
      )
      setUnread((count) => Math.max(0, count - 1))
    } catch {
      /* The feed reloads on next open; a failed mark is not fatal. */
    }
  }

  async function readAll() {
    try {
      await markAllNotificationsRead()
      setItems((list) =>
        list.map((item) => ({
          ...item,
          read_at: item.read_at ?? new Date().toISOString(),
        })),
      )
      setUnread(0)
    } catch {
      if (mounted.current) setError('We could not update notifications.')
    }
  }

  return (
    <div className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={
          unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'
        }
        onClick={toggle}
        className="relative min-h-11 min-w-11 rounded-lg text-ink"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true" className="mx-auto size-6">
          <path
            fill="currentColor"
            d="M12 2a6 6 0 0 0-6 6v3.6l-1.7 3.1A1 1 0 0 0 5.2 16h13.6a1 1 0 0 0 .9-1.3L18 11.6V8a6 6 0 0 0-6-6Zm0 20a3 3 0 0 0 2.8-2H9.2A3 3 0 0 0 12 22Z"
          />
        </svg>
        {unread > 0 && (
          <span
            aria-hidden="true"
            className="absolute -top-0.5 -right-0.5 min-w-5 rounded-full bg-cobalt px-1 text-center text-xs font-semibold text-paper"
          >
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>
      {open && (
        <div
          role="menu"
          aria-label="Notifications"
          className="absolute right-0 z-10 mt-2 max-h-96 w-80 overflow-y-auto rounded-xl border border-line bg-paper p-3 shadow-lg"
        >
          <div className="mb-2 flex items-center justify-between">
            <h2 className="text-sm font-semibold">Notifications</h2>
            <button
              type="button"
              disabled={unread === 0}
              onClick={() => void readAll()}
              className="min-h-11 text-sm font-semibold text-accent-text disabled:opacity-60"
            >
              Mark all read
            </button>
          </div>
          {loading && (
            <p role="status" className="py-2 text-sm text-muted">
              Loading…
            </p>
          )}
          {error && (
            <p role="alert" className="py-2 text-sm">
              {error}
            </p>
          )}
          {!loading && !error && items.length === 0 && (
            <p className="py-2 text-sm text-muted">No notifications yet.</p>
          )}
          <ul className="space-y-1">
            {items.map((notification) => (
              <li key={notification.id}>
                <a
                  href={`/app/workspaces/${notification.workspace_id}/channels/${notification.channel_id}`}
                  onClick={() => void readOne(notification)}
                  className={cn(
                    'block rounded-lg p-2 text-sm hover:bg-message-highlight',
                    !notification.read_at && 'font-semibold',
                  )}
                >
                  <span className="block">
                    {notification.actor_name} mentioned you in{' '}
                    {notification.channel_name}
                  </span>
                  <span className="block truncate font-normal text-muted">
                    {notification.preview}
                  </span>
                  <time
                    dateTime={notification.created_at}
                    className="block text-xs font-normal text-muted"
                  >
                    {new Date(notification.created_at).toLocaleString()}
                  </time>
                </a>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}
