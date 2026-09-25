import { Icon } from '@/components/Icon'
import { Avatar } from './Avatar'
import { boardColumns } from './previewData'

export function Board() {
  return (
    <section className="min-w-0 overflow-hidden bg-white">
      <div className="flex min-h-[13%] items-center justify-between px-[1.4em] [&_svg]:size-[1.1em]">
        <div>
          <strong className="block text-[1.25em]">
            # &nbsp;sprint-planning
          </strong>
          <small className="mt-[0.18em] block text-[0.83em] text-[#738098]">
            Plan, discuss and track this sprint
          </small>
        </div>
        <span className="flex items-center gap-[1.2em] rounded-[0.4em] bg-cobalt px-[0.8em] py-[0.6em] text-[0.8em] whitespace-nowrap text-white">
          <span className="flex items-center gap-[0.3em]">
            <Icon name="plus" />
            New task
          </span>
          <span className="flex items-center gap-[0.3em]">
            View: Sprint 1<Icon name="chevron" />
          </span>
        </span>
      </div>
      <div className="flex h-[8%] items-stretch gap-[1.6em] border-b border-[#e0e6ee] pl-[1.4em]">
        <span className="grid place-items-center text-[0.85em] text-[#7a8598]">
          Chat
        </span>
        <span className="grid place-items-center text-[0.85em] text-[#7a8598]">
          Tasks
        </span>
        <strong className="grid place-items-center border-b-[0.25em] border-cobalt text-[0.85em] text-[#1d273b]">
          Kanban
        </strong>
      </div>
      <div className="grid h-[79%] grid-cols-3 gap-[0.75em] px-[1.1em] pt-[0.8em] pb-[1.1em]">
        {boardColumns.map((column) => (
          <div
            className="overflow-hidden rounded-[0.45em] bg-[#f2f5f9] p-[0.7em]"
            key={column.title}
          >
            <h4 className="mb-[0.75em] text-[0.9em] font-bold">
              {column.title}{' '}
              <small className="ml-[0.5em] text-[smaller] font-normal text-[#8993a6]">
                {column.tasks.length}
              </small>
            </h4>
            {column.tasks.map(([title, member]) => (
              <div
                className="mb-[0.7em] rounded-[0.4em] border border-[#e0e6ee] bg-white p-[0.75em]"
                key={title}
              >
                <strong className="mb-[0.8em] block font-medium">
                  {title}
                </strong>
                <span className="flex items-center gap-[0.6em] text-[0.8em] text-[#7e899b]">
                  <Avatar member={member} />
                  {member.name}
                </span>
              </div>
            ))}
          </div>
        ))}
      </div>
    </section>
  )
}
