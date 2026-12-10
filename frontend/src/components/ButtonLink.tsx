import { Link, type LinkProps } from 'react-router'
import { buttonStyles, type ButtonAppearance } from './buttonStyles'

type ButtonLinkProps = LinkProps & ButtonAppearance

export function ButtonLink({
  variant,
  size,
  className,
  ...props
}: ButtonLinkProps) {
  return (
    <Link className={buttonStyles({ variant, size, className })} {...props} />
  )
}
