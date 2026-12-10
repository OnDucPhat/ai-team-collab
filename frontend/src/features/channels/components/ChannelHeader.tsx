import { useEffect, useId, useRef, useState } from 'react'
import { channelActions, type ChannelAction } from '../channelActions'
import type { Channel } from '../channelsApi'

export type ChannelHeaderProps = {
  channel: Channel
  pending: boolean
  onAction: (action: ChannelAction, trigger: HTMLButtonElement) => void
}

export function ChannelHeader({
  channel,
  pending,
  onAction,
}: ChannelHeaderProps) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const initialFocus = useRef<'first' | 'last'>('first')
  const id = useId()
  const actions = channelActions.filter(
    (action) => !action.management || channel.can_manage,
  )

  useEffect(() => {
    if (!open) return
    const items =
      menu.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')
    items?.[initialFocus.current === 'last' ? items.length - 1 : 0]?.focus()
    const outside = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])

  function close() {
    setOpen(false)
    trigger.current?.focus()
  }

  return (
    <header className="flex min-w-0 flex-wrap items-start justify-between gap-4">
      <div className="min-w-0 flex-1 basis-48">
        <p className="text-xs font-semibold tracking-widest text-muted">
          {channel.visibility === 'private'
            ? 'PRIVATE CHANNEL'
            : 'PUBLIC CHANNEL'}
        </p>
        {channel.type === 'announcement' && (
          <p className="mt-2 text-sm font-semibold text-accent-text">
            Announcement
          </p>
        )}
        <h2 className="mt-3 font-display text-3xl font-bold wrap-anywhere">
          {channel.name}
        </h2>
        <p
          aria-label="Channel topic"
          className="mt-4 text-sm leading-relaxed wrap-anywhere text-muted"
        >
          {channel.topic ?? 'No topic yet.'}
        </p>
      </div>
      <div ref={root} className="relative ml-auto shrink-0">
        <button
          ref={trigger}
          type="button"
          aria-haspopup="menu"
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          disabled={pending}
          className="min-h-11 rounded-lg border border-muted px-3 text-sm font-semibold disabled:opacity-60"
          onClick={() => {
            initialFocus.current = 'first'
            setOpen(!open)
          }}
          onKeyDown={(event) => {
            if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
              event.preventDefault()
              initialFocus.current = event.key === 'ArrowUp' ? 'last' : 'first'
              setOpen(true)
            }
          }}
        >
          Channel actions
        </button>
        {open && (
          <div
            ref={menu}
            id={id}
            role="menu"
            tabIndex={-1}
            aria-label="Channel actions"
            className="absolute right-0 z-20 mt-2 w-52 rounded-xl border border-line bg-paper p-2 text-ink shadow-lg"
            onKeyDown={(event) => {
              const items = Array.from(
                menu.current?.querySelectorAll<HTMLButtonElement>(
                  '[role="menuitem"]',
                ) ?? [],
              )
              const current = items.indexOf(
                document.activeElement as HTMLButtonElement,
              )
              let next: number | undefined
              if (event.key === 'ArrowDown') next = (current + 1) % items.length
              if (event.key === 'ArrowUp')
                next = (current - 1 + items.length) % items.length
              if (event.key === 'Home') next = 0
              if (event.key === 'End') next = items.length - 1
              if (next !== undefined) {
                event.preventDefault()
                items[next]?.focus()
              }
              if (event.key === 'Escape') {
                event.preventDefault()
                close()
              }
              if (event.key === 'Tab') {
                // Restore the anchor before the browser performs its normal Tab move.
                close()
              }
            }}
          >
            {actions.map(({ action, label }) => (
              <button
                key={action}
                type="button"
                role="menuitem"
                tabIndex={-1}
                className="block min-h-11 w-full rounded-lg px-3 text-left text-sm hover:bg-periwinkle/20"
                onClick={() => {
                  setOpen(false)
                  if (trigger.current) onAction(action, trigger.current)
                }}
              >
                {label}
              </button>
            ))}
          </div>
        )}
      </div>
    </header>
  )
}
