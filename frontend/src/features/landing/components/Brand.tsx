import { BrandMark } from '@/components/BrandMark'

export function Brand() {
  return (
    <a
      className="inline-flex items-center gap-[9px] text-[0.94rem] font-bold tracking-[-0.03em] sm:gap-3 sm:text-[1rem]"
      href="#top"
      aria-label="6Agents home"
    >
      <BrandMark />
      <span>6Agents</span>
    </a>
  )
}
