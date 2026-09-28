import type { InputHTMLAttributes } from 'react'
import { cn } from '@/lib/cn'
import type { RegistrationValues } from '../registration'

type RegistrationFieldProps = Pick<
  InputHTMLAttributes<HTMLInputElement>,
  'type' | 'autoComplete' | 'value' | 'onChange' | 'readOnly'
> & {
  name: keyof RegistrationValues
  label: string
  hint?: string
  error?: string
}

export function RegistrationField({
  name,
  label,
  hint,
  error,
  ...props
}: RegistrationFieldProps) {
  const id = `registration-${name}`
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
          'min-h-12 w-full rounded-xl border border-muted bg-paper px-3.5 py-3 text-base text-ink read-only:opacity-70',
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
          role="alert"
          className="mt-2 text-sm leading-relaxed text-danger"
        >
          {error}
        </p>
      )}
    </div>
  )
}
