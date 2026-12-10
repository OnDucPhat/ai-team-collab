import type { ButtonHTMLAttributes } from 'react'
import { buttonStyles, type ButtonAppearance } from './buttonStyles'

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & ButtonAppearance

export function Button({
  variant,
  size = 'default',
  className,
  ...props
}: ButtonProps) {
  return (
    <button
      type="button"
      className={buttonStyles({ variant, size, className })}
      {...props}
    />
  )
}
