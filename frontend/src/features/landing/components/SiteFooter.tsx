const footerLink = 'transition-[color] duration-180 ease-[ease] hover:text-ink'

export function SiteFooter() {
  return (
    <footer className="relative z-1 text-[0.875rem] text-muted">
      <div className="mx-auto grid w-[min(100%_-_32px,720px)] grid-cols-[1fr] items-center justify-items-start gap-x-6 gap-y-1.5 py-3 sm:min-h-16 sm:w-[min(100%_-_48px,1440px)] sm:grid-cols-[1fr_auto] sm:justify-items-normal sm:gap-y-6">
        <p className="font-semibold text-ink">© 2026 6Agents</p>
        <nav
          className="flex items-center gap-[clamp(16px,5vw,28px)] sm:gap-[clamp(20px,3vw,44px)]"
          aria-label="Footer navigation"
        >
          <a className={footerLink} href="#product">
            Product
          </a>
          <a className={footerLink} href="#teams">
            For teams
          </a>
          <a className={footerLink} href="#top">
            Back to top
          </a>
          <a className={footerLink} href="/app/workspaces">
            My workspaces
          </a>
        </nav>
      </div>
    </footer>
  )
}
