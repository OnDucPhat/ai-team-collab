import { Icon } from '@/components/Icon'
import { cn } from '@/lib/cn'
import { Avatar } from './Avatar'
import { channels, members } from './previewData'
import type { PreviewView } from './types'

type WorkspaceSidebarProps = {
  view: PreviewView
}

export function WorkspaceSidebar({ view }: WorkspaceSidebarProps) {
  const activeChannel = view === 'overview' ? 'general' : 'sprint-planning'

  return (
    <aside className="overflow-hidden border-r border-[#e0e6ee] bg-[#f8fafc] px-[0.5em] py-[1.4em] whitespace-nowrap sm:px-[0.9em]">
      <div className="mb-[1.35em] flex items-center gap-[0.9em] px-[0.25em] text-[1.03em]">
        <span className="grid aspect-square w-[2.1em] flex-none place-items-center rounded-[0.45em] bg-[#202839] font-bold text-white">
          A
        </span>
        <strong className="overflow-hidden text-ellipsis">Acme Project</strong>
        <span className="ml-auto">
          <Icon name="chevron" />
        </span>
      </div>
      <div className="flex min-h-[2.2em] items-center gap-[0.75em] px-[0.7em]">
        <Icon name="search" /> Search
      </div>
      <div className="flex min-h-[2.2em] items-center gap-[0.75em] px-[0.7em]">
        <Icon name="inbox" /> Inbox{' '}
        <small className="ml-auto grid aspect-square w-[1.4em] place-items-center rounded-[50%] bg-[#e2e9f4] text-[0.85em]">
          3
        </small>
      </div>
      <p className="mx-[0.6em] mt-[1.05em] mb-[0.45em] text-[0.82em] text-[#647188]">
        Channels
      </p>
      {channels.map((channel) => (
        <div
          className={cn(
            'flex min-h-[2.2em] items-center gap-[0.75em] rounded-[0.4em] px-[0.7em]',
            channel === activeChannel &&
              'bg-[#dce6fb] font-bold text-[#141e38]',
          )}
          key={channel}
        >
          <span className="w-[1em] text-[1.15em] font-bold">#</span> {channel}
        </div>
      ))}
      <p className="mx-[0.6em] mt-[1.25em] mb-[0.45em] text-[0.82em] text-[#647188]">
        Team
      </p>
      {members.map((member) => (
        <div
          className="flex min-h-[2.2em] items-center gap-[0.65em] px-[0.7em]"
          key={member.name}
        >
          <Avatar member={member} />
          {member.name}
        </div>
      ))}
      <div className="mt-[0.8em] flex min-h-[2.2em] items-center gap-[0.75em] px-[0.7em]">
        <Icon name="plus" /> Invite members
      </div>
    </aside>
  )
}
