import { cn } from '@/lib/cn'
import type { Member } from './types'

const colorClasses: Record<Member['color'], string> = {
  coral: 'bg-[#f4c4b3] text-[#4a2522]',
  blue: 'bg-[#b4d7ee] text-[#163b56]',
  mint: 'bg-[#b8d9c7] text-[#234739]',
  lilac: 'bg-[#d5c9e6] text-[#46345a]',
}

type AvatarProps = {
  member: Member
  className?: string
}

export function Avatar({ member, className }: AvatarProps) {
  return (
    <span
      className={cn(
        'inline-grid aspect-square w-[2.1em] flex-none place-items-center rounded-[50%] text-[0.8em] font-[750] tracking-[-0.04em]',
        colorClasses[member.color],
        className,
      )}
    >
      {member.initials}
    </span>
  )
}
