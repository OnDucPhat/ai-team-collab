import { cn } from '@/lib/cn'
import { AiPanel } from './AiPanel'
import { Board } from './Board'
import { BrowserChrome } from './BrowserChrome'
import { Conversation } from './Conversation'
import type { PreviewView } from './types'
import { WorkspaceSidebar } from './WorkspaceSidebar'

type BrowserPreviewProps = {
  view: PreviewView
  label: string
}

export function BrowserPreview({ view, label }: BrowserPreviewProps) {
  return (
    <div
      className="@container aspect-[1.66] w-full overflow-hidden rounded-[8px] border border-[#d9e0ea] bg-white text-left font-[Arial,Helvetica,sans-serif] text-base leading-[1.35] font-normal tracking-[-0.02em] text-[#202839] shadow-[0_22px_44px_rgb(42_61_94/12%)] sm:rounded-[12px]"
      role="img"
      aria-label={label}
    >
      <BrowserChrome />
      <div
        className={cn(
          'grid h-[88.5%] text-[1.45cqw] sm:text-[1.3cqw]',
          view === 'board'
            ? 'grid-cols-[21%_minmax(0,79%)]'
            : 'grid-cols-[21%_minmax(0,47%)_minmax(0,32%)]',
        )}
      >
        <WorkspaceSidebar view={view} />
        {view === 'board' ? (
          <Board />
        ) : (
          <>
            <Conversation view={view} />
            <AiPanel view={view} />
          </>
        )}
      </div>
    </div>
  )
}
