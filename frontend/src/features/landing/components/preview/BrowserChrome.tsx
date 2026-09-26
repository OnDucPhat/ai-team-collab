import { BrandMark } from '@/components/BrandMark'
import { Icon } from '@/components/Icon'

export function BrowserChrome() {
  return (
    <div className="h-[11.5%] border-b border-[#dbe2eb] text-[1.45cqw] sm:text-[1.3cqw]">
      <div className="flex h-[52%] items-end gap-[0.9em] bg-[#e8eef6] px-[1.25em]">
        <span className="flex gap-[0.45em] self-center">
          <i className="aspect-square w-[0.7em] rounded-[50%] bg-[#ed6564]" />
          <i className="aspect-square w-[0.7em] rounded-[50%] bg-[#f7c24b]" />
          <i className="aspect-square w-[0.7em] rounded-[50%] bg-[#36bf78]" />
        </span>
        <span className="flex h-[78%] min-w-[15%] items-center gap-[0.6em] rounded-t-[0.65em] bg-white px-[0.85em] text-[0.84em] font-bold">
          <BrandMark size="inline" />
          6Agents{' '}
          <span className="ml-auto grid aspect-square w-[1.2em] place-items-center text-[#667287]">
            <Icon name="close" />
          </span>
        </span>
        <span className="grid w-[1.25em] place-items-center self-center text-[#53617a]">
          <Icon name="plus" />
        </span>
      </div>
      <div className="flex h-[48%] items-center gap-[1.15em] bg-white px-[1.25em]">
        <span className="flex items-center gap-[0.75em] text-[#4b5870]">
          <Icon name="back" />
          <Icon name="forward" />
          <Icon name="reload" />
        </span>
        <span className="flex h-[72%] min-w-0 flex-1 items-center gap-[0.7em] rounded-[9em] bg-[#f2f5fa] px-[1em] text-[0.88em] text-[#3d4658] [&_svg]:size-[1.05em]">
          <Icon name="lock" />{' '}
          <span className="truncate">6agents.local/workspace/acme</span>
        </span>
        <span className="text-[#4b5870]">
          <Icon name="menu" />
        </span>
      </div>
    </div>
  )
}
