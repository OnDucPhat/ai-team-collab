import type { ReactNode } from 'react'
import { Icon, type IconName } from '@/components/Icon'
import { cn } from '@/lib/cn'
import { keyDecisions } from './previewData'
import type { PreviewView } from './types'

type PanelCardProps = {
  icon: IconName
  title: string
  className?: string
  children: ReactNode
}

function PanelCard({ icon, title, className, children }: PanelCardProps) {
  return (
    <div
      className={cn(
        'm-[0.65em] rounded-[0.55em] border border-[#e0e6ee] bg-white p-[0.75em] sm:m-[1.1em] sm:p-[1.2em]',
        className,
      )}
    >
      <h4 className="mb-[1em] flex items-center gap-[0.6em] text-[1em] font-bold">
        <span className="text-[1.1em] text-cobalt">
          <Icon name={icon} />
        </span>{' '}
        {title}
      </h4>
      {children}
    </div>
  )
}

type TaskOptionProps = {
  title: string
  detail?: string
  selected?: boolean
}

function TaskOption({ title, detail, selected = false }: TaskOptionProps) {
  return (
    <div className="my-[1em] flex items-start gap-[0.7em]">
      <span
        className={cn(
          'grid aspect-square w-[1.4em] flex-none place-items-center rounded-[0.2em] border-[1.5px] text-[0.85em] text-white [&_svg]:size-[1em] [&_svg]:[stroke-width:2.4]',
          selected ? 'border-cobalt bg-cobalt' : 'border-[#7e98d1]',
        )}
      >
        {selected && <Icon name="check" />}
      </span>
      <div className="flex-1">
        {title}
        {detail && (
          <small className="mt-[0.2em] block text-[smaller] text-[#8792a4]">
            {detail}
          </small>
        )}
      </div>
    </div>
  )
}

function PanelActions({ dismiss, add }: { dismiss: string; add: string }) {
  return (
    <div className="mt-[1.3em] flex justify-end gap-[0.6em] whitespace-nowrap">
      <span className="rounded-[0.4em] border border-[#d9e1ed] px-[0.8em] py-[0.6em] text-[0.85em]">
        {dismiss}
      </span>
      <strong className="rounded-[0.4em] border border-cobalt bg-cobalt px-[0.8em] py-[0.6em] text-[0.85em] font-normal text-white">
        {add}
      </strong>
    </div>
  )
}

function ReviewCard() {
  return (
    <PanelCard
      icon="spark"
      title="Review suggested tasks"
      className="sm:mt-[1.5em]"
    >
      <p className="mb-[1.6em] leading-[1.5] text-[#647188]">
        AI found these next steps in your conversation. Select the ones to add
        to your board.
      </p>
      <TaskOption
        title="Update onboarding documentation"
        detail="Jordan Kim · To do"
        selected
      />
      <TaskOption
        title="Draft product announcement"
        detail="Maya Patel · To do"
        selected
      />
      <TaskOption
        title="Ship onboarding flow next sprint"
        detail="Unassigned · To do"
      />
      <PanelActions dismiss="Dismiss" add="Add 2 to board" />
    </PanelCard>
  )
}

function SummaryCards({ view }: { view: 'overview' | 'context' }) {
  const context = view === 'context'

  return (
    <>
      <PanelCard icon="document" title="Conversation summary">
        <p className="mb-[0.8em] leading-[1.5]">
          {context
            ? 'The team reviewed the onboarding flow and agreed to update the documentation before handoff.'
            : 'The team decided to ship the new onboarding flow next sprint. Jordan will update the docs and Maya will draft the announcement.'}
        </p>
        <small className="text-[smaller] text-[#8993a6]">
          Last updated {context ? '9:52 AM' : '10:19 AM'}
        </small>
      </PanelCard>
      <PanelCard
        icon="spark"
        title={context ? 'Key decisions' : 'Suggested tasks'}
      >
        {context ? (
          keyDecisions.map((decision) => (
            <div
              className="my-[1.1em] flex items-center gap-[0.75em] leading-[1.4] [&_svg]:size-[1em] [&_svg]:[stroke-width:2]"
              key={decision}
            >
              <Icon name="check" />
              {decision}
            </div>
          ))
        ) : (
          <>
            <TaskOption
              title="Update documentation for onboarding flow"
              detail="Assignee: Jordan Kim"
            />
            <TaskOption
              title="Draft product announcement"
              detail="Assignee: Maya Patel"
            />
            <TaskOption title="Ship onboarding flow next sprint" />
            <PanelActions dismiss="Dismiss all" add="Add to board" />
          </>
        )}
      </PanelCard>
    </>
  )
}

type AiPanelProps = {
  view: Exclude<PreviewView, 'board'>
}

export function AiPanel({ view }: AiPanelProps) {
  return (
    <aside className="min-w-0 overflow-hidden bg-[#fbfcfe]">
      <div className="flex h-[13%] items-stretch gap-[2em] border-b border-[#e0e6ee] px-[1.45em]">
        <strong className="grid place-items-center border-b-[0.25em] border-cobalt font-bold text-[#1d273b]">
          AI
        </strong>
        <span className="grid place-items-center text-[#59667e]">Tasks</span>
        <span className="grid place-items-center text-[#59667e]">Details</span>
      </div>
      {view === 'review' ? <ReviewCard /> : <SummaryCards view={view} />}
    </aside>
  )
}
