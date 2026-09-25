import type { HTMLAttributes } from 'react'
import { cn } from '@/lib/cn'

export function SectionTitle({
  className,
  children,
  ...props
}: HTMLAttributes<HTMLHeadingElement>) {
  return (
    <h2
      className={cn(
        'font-display text-[clamp(2.75rem,13vw,4rem)] leading-none font-bold tracking-[-0.045em] sm:text-[clamp(2.5rem,5.6vw,5.4rem)]',
        className,
      )}
      {...props}
    >
      {children}
    </h2>
  )
}
