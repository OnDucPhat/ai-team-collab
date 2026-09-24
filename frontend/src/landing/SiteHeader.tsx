import { useEffect, useRef, useState } from 'react'
import { Brand } from './Brand'

export function SiteHeader() {
  const sentinelRef = useRef<HTMLSpanElement>(null)
  const menuToggleRef = useRef<HTMLButtonElement>(null)
  const [isScrolled, setIsScrolled] = useState(false)
  const [isMenuOpen, setIsMenuOpen] = useState(false)

  useEffect(() => {
    if (!sentinelRef.current || !('IntersectionObserver' in window)) return
    const observer = new IntersectionObserver(([entry]) => setIsScrolled(!entry.isIntersecting))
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
      <span className="scroll-sentinel" ref={sentinelRef} aria-hidden="true" />
      <header className={`site-header${isScrolled ? ' site-header--scrolled' : ''}`}>
        <div className="site-header__inner">
          <Brand />
          <nav className="primary-nav" aria-label="Primary navigation">
            <a href="#product">Product</a>
            <a href="#teams">For teams</a>
            <button className="nav-link" type="button">
              Sign in
            </button>
            <button className="button button--dark button--small" type="button">
              Create workspace
            </button>
            <button
              className="menu-toggle"
              type="button"
              aria-label="Menu"
              aria-expanded={isMenuOpen}
              aria-controls="site-menu"
              onClick={() => setIsMenuOpen((open) => !open)}
              ref={menuToggleRef}
            >
              <svg
                viewBox="0 0 20 20"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d={isMenuOpen ? 'M5.5 5.5l9 9M14.5 5.5l-9 9' : 'M4 7.5h12M4 12.5h12'} />
              </svg>
            </button>
          </nav>
        </div>
        <nav className="site-menu" id="site-menu" aria-label="Site menu" hidden={!isMenuOpen}>
          <a href="#product" onClick={closeMenu}>
            Product
          </a>
          <a href="#teams" onClick={closeMenu}>
            For teams
          </a>
          <button type="button">Sign in</button>
        </nav>
      </header>
    </>
  )
}
