import type { InputHTMLAttributes } from 'react'
import { cn } from '@/lib/cn'

type AuthFieldProps = Pick<
  InputHTMLAttributes<HTMLInputElement>,
  'type' | 'autoComplete' | 'value' | 'onChange' | 'readOnly' | 'placeholder'
> & {
  name: string
  label: string
  hint?: string
  error?: string
}

export function AuthField({
  name,
  label,
  hint,
  error,
  ...props
}: AuthFieldProps) {
  const id = `auth-${name}`
  const description =
    [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ') ||
    undefined

  return (
    <div>
      <label htmlFor={id} className="mb-2 block text-sm font-semibold text-ink">
        {label}
      </label>
      <input
        {...props}
        id={id}
        name={name}
        required
        aria-invalid={error ? true : undefined}
        aria-describedby={description}
        className={cn(
          'min-h-12 w-full rounded-xl border border-line bg-paper px-3.5 py-3 text-base text-ink placeholder:text-muted/75 read-only:opacity-70',
          error && 'border-danger',
        )}
      />
      {hint && (
        <p
          id={`${id}-hint`}
          className="mt-2 text-sm leading-relaxed text-muted"
        >
          {hint}
        </p>
      )}
      {error && (
        <p
          id={`${id}-error`}
          className="mt-2 text-sm leading-relaxed text-danger"
        >
          {error}
        </p>
      )}
    </div>
  )
}
