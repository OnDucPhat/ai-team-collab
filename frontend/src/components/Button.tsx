import type { ButtonHTMLAttributes } from 'react'
import { cn } from '@/lib/cn'

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant: 'primary' | 'dark'
  size?: 'default' | 'small'
}

export function Button({
  variant,
  size = 'default',
  className,
  ...props
}: ButtonProps) {
  return (
    <button
      type="button"
      className={cn(
        'inline-flex cursor-pointer items-center justify-center rounded-full bg-(--button-base) bg-[linear-gradient(90deg,var(--button-hover)_0_50%,var(--button-base)_50%_100%)] bg-size-[200%_100%] bg-position-[100%_0] font-[650] tracking-[-0.01em] text-white transition-[background-position] duration-420 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-position-[0_0]',
        variant === 'primary' &&
          'min-w-48 [--button-base:var(--color-cobalt)] [--button-hover:var(--color-cobalt-deep)]',
        variant === 'dark' &&
          '[--button-base:var(--color-ink)] [--button-hover:var(--color-cobalt)] dark:text-paper dark:[--button-hover:#dce5fa]',
        size === 'small'
          ? 'min-h-10 px-5.5 text-[0.82rem]'
          : 'min-h-12 px-7 text-[0.9rem]',
        className,
      )}
      {...props}
    />
  )
}
