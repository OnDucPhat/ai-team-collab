import type { HTMLAttributes } from 'react'
import { cn } from '@/lib/cn'

export function Eyebrow({
  className,
  ...props
}: HTMLAttributes<HTMLParagraphElement>) {
  return (
    <p
      className={cn(
        'mb-4.5 text-[0.72rem] font-[750] tracking-[0.14em] text-accent-text uppercase',
        className,
      )}
      {...props}
    />
  )
}
