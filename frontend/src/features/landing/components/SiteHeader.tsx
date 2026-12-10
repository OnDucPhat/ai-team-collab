import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router'
import { ButtonLink } from '@/components/ButtonLink'
import { cn } from '@/lib/cn'
import { Brand } from './Brand'

const navLink =
  "relative hidden after:absolute after:right-0 after:-bottom-1.5 after:left-0 after:h-px after:origin-right after:scale-x-0 after:bg-current after:transition-transform after:duration-180 after:ease-[ease] after:content-[''] hover:after:origin-left hover:after:scale-x-100 md:block"

const menuItem =
  'flex min-h-13 w-full cursor-pointer items-center border-b border-b-line font-semibold tracking-[-0.01em] last:border-b-0'

export function SiteHeader() {
  const sentinelRef = useRef<HTMLSpanElement>(null)
  const menuToggleRef = useRef<HTMLButtonElement>(null)
  const [isScrolled, setIsScrolled] = useState(false)
  const [isMenuOpen, setIsMenuOpen] = useState(false)

  useEffect(() => {
    if (!sentinelRef.current || !('IntersectionObserver' in window)) return
    const observer = new IntersectionObserver(([entry]) =>
      setIsScrolled(!entry.isIntersecting),
    )
    observer.observe(sentinelRef.current)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!isMenuOpen) return
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      setIsMenuOpen(false)
      menuToggleRef.current?.focus()
    }
    document.addEventListener('keydown', closeOnEscape)
    return () => document.removeEventListener('keydown', closeOnEscape)
  }, [isMenuOpen])

  const closeMenu = () => setIsMenuOpen(false)

  return (
    <>
      <span
        className="pointer-events-none absolute top-0 left-0 size-px"
        ref={sentinelRef}
        aria-hidden="true"
      />
      <header
        className={cn(
          'sticky top-0 z-20 border-b border-b-transparent bg-paper transition-[border-color] duration-180 ease-[ease]',
          isScrolled && 'border-b-line',
        )}
      >
        <div className="mx-auto flex min-h-(--header-height) w-[min(100%_-_32px,720px)] items-center justify-between md:w-[min(100%_-_48px,1440px)]">
          <Brand />
          <nav
            className="flex items-center gap-2 text-[0.875rem] text-nav xs:gap-3 md:gap-[clamp(24px,3vw,52px)]"
            aria-label="Primary navigation"
          >
            <a className={navLink} href="#product">
              Product
            </a>
            <a className={navLink} href="#teams">
              For teams
            </a>
            <Link className={navLink} to="/login">
              Sign in
            </Link>
            <ButtonLink
              to="/register"
              variant="dark"
              size="small"
              className="min-h-9.5 px-3 xs:px-4 sm:min-h-10 sm:px-5.5"
            >
              Create workspace
            </ButtonLink>
            <button
              className="grid aspect-square w-9.5 cursor-pointer place-items-center rounded-full border border-line text-ink transition-[border-color] duration-180 ease-[ease] hover:border-current sm:w-10 md:hidden"
              type="button"
              aria-label="Menu"
              aria-expanded={isMenuOpen}
              aria-controls="site-menu"
              onClick={() => setIsMenuOpen((open) => !open)}
              ref={menuToggleRef}
            >
              <svg
                className="size-5"
                viewBox="0 0 20 20"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path
                  d={
                    isMenuOpen
                      ? 'M5.5 5.5l9 9M14.5 5.5l-9 9'
                      : 'M4 7.5h12M4 12.5h12'
                  }
                />
              </svg>
            </button>
          </nav>
        </div>
        <nav
          className="absolute inset-x-0 top-full grid border-y border-y-line bg-paper px-[max(16px,(100%_-_720px)_/_2)] pt-2 pb-4 text-nav md:hidden"
          id="site-menu"
          aria-label="Site menu"
          hidden={!isMenuOpen}
        >
          <a className={menuItem} href="#product" onClick={closeMenu}>
            Product
          </a>
          <a className={menuItem} href="#teams" onClick={closeMenu}>
            For teams
          </a>
          <Link className={menuItem} to="/login" onClick={closeMenu}>
            Sign in
          </Link>
        </nav>
      </header>
    </>
  )
}
