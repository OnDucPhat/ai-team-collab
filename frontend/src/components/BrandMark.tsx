import { cn } from '@/lib/cn'

type BrandMarkProps = {
  size?: 'default' | 'large' | 'inline'
}

export function BrandMark({ size = 'default' }: BrandMarkProps) {
  return (
    <span
      className={cn(
        'relative grid aspect-[0.88] place-items-center bg-cobalt [clip-path:polygon(34%_0,78%_0,53%_32%,83%_32%,100%_60%,81%_100%,24%_100%,0_61%)]',
        size === 'default' && 'w-[23px] sm:w-[27px]',
        size === 'large' && 'mx-auto w-[23px] sm:w-[29px]',
        size === 'inline' && 'w-[1.35em] flex-none',
      )}
      aria-hidden="true"
    >
      <span
        className={cn(
          'aspect-square',
          size === 'inline'
            ? 'mt-[0.35em] w-[0.42em] rounded-[1px] bg-white'
            : 'mt-2 w-[9px] rounded-xs bg-paper',
        )}
      />
    </span>
  )
}
