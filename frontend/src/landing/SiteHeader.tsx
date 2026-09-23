import { Brand } from './Brand'

export function SiteHeader() {
  return (
    <header className="site-header">
      <div className="site-header__inner">
        <Brand />
        <nav className="primary-nav" aria-label="Primary navigation">
          <a href="#product">Product</a>
          <a href="#teams">For teams</a>
          <button className="nav-link" type="button">Sign in</button>
          <button className="button button--dark button--small" type="button">Create workspace</button>
        </nav>
      </div>
    </header>
  )
}
