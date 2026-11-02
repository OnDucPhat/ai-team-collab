import { useId } from 'react'
import { Link } from 'react-router'
import { Icon } from '@/components/Icon'
import { cn } from '@/lib/cn'
import { channelsPath, type Channel } from '../channelsApi'

export type ChannelSidebarProps = {
  workspaceId: string
  channelId?: string
  channels: readonly Channel[]
  collapsed: ReadonlySet<string | null>
  onToggle: (category: string | null) => void
}

export function ChannelSidebar({
  workspaceId,
  channelId,
  channels,
  collapsed,
  onToggle,
}: ChannelSidebarProps) {
  const id = useId()
  const groups = new Map<string | null, Channel[]>()
  for (const channel of channels) {
    const group = groups.get(channel.category) ?? []
    group.push(channel)
    groups.set(channel.category, group)
  }
  const showChannel = (channel: Channel) =>
    !collapsed.has(channel.category) || channel.id === channelId

  return (
    <nav aria-label="Channels" className="mt-5 space-y-3">
      {channels.length === 0 && (
        <p className="py-4 text-sm text-muted">No channels yet.</p>
      )}
      {[...groups].map(([category, items], index) => (
        <div key={category === null ? 'uncategorized' : `category:${category}`}>
          <button
            type="button"
            aria-expanded={!collapsed.has(category)}
            aria-controls={`${id}-${index}`}
            onClick={() => onToggle(category)}
            className="flex min-h-11 w-full min-w-0 items-center gap-2 rounded-lg px-2 text-left text-sm font-semibold text-ink hover:bg-periwinkle/20"
          >
            <span
              aria-hidden="true"
              className={cn(
                'shrink-0',
                collapsed.has(category) && '-rotate-90',
              )}
            >
              <Icon name="chevron" />
            </span>
            <span className="min-w-0 wrap-anywhere">
              {category ?? 'Uncategorized'}
            </span>
          </button>
          <ul
            id={`${id}-${index}`}
            hidden={
              collapsed.has(category) &&
              !items.some((channel) => channel.id === channelId)
            }
            className="space-y-1"
          >
            {items.filter(showChannel).map((channel) => (
              <li key={channel.id}>
                <Link
                  to={channelsPath(workspaceId, channel.id)}
                  aria-label={[
                    channel.name,
                    channel.type === 'announcement' ? 'Announcement' : '',
                    channel.visibility === 'private' ? 'Private' : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                  aria-current={channelId === channel.id ? 'page' : undefined}
                  className={cn(
                    'flex min-h-12 items-center gap-3 rounded-lg px-3 py-2 text-sm hover:bg-periwinkle/20',
                    channelId === channel.id &&
                      'bg-periwinkle/30 font-semibold',
                  )}
                >
                  <span
                    aria-hidden="true"
                    className="flex w-6 shrink-0 items-center justify-center text-lg text-accent-text"
                  >
                    {channel.visibility === 'private' ? (
                      <Icon name="lock" />
                    ) : (
                      '#'
                    )}
                  </span>
                  <span className="min-w-0 wrap-anywhere">
                    {channel.name}
                    {channel.type === 'announcement' && (
                      <span className="mt-1 flex flex-wrap gap-x-2 text-xs">
                        <span className="font-semibold text-accent-text">
                          Announcement
                        </span>
                        {channel.visibility === 'private' && (
                          <span className="font-normal text-muted">
                            Private
                          </span>
                        )}
                      </span>
                    )}
                  </span>
                  {channel.visibility === 'private' &&
                    channel.type !== 'announcement' && (
                      <span className="ml-auto shrink-0 text-xs text-muted">
                        Private
                      </span>
                    )}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </nav>
  )
}
