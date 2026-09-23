import workspaceOverview from '../assets/landing/workspace-overview.webp'

export function Hero() {
  return (
    <section className="hero" aria-labelledby="page-title">
      <div className="hero-copy">
        <span className="brand-mark brand-mark--solo" aria-hidden="true"><span /></span>
        <h1 id="page-title">Your team, moving as one.</h1>
        <p>Chat, decide, and turn the next step into action with AI.</p>
        <button className="button button--primary" type="button">Create workspace</button>
      </div>
      <div className="hero-stage">
        <div className="hero-art" aria-hidden="true">
          <span className="ribbon ribbon--left" />
          <span className="ribbon ribbon--right" />
        </div>
        <figure className="product-shot product-shot--hero">
          <img
            src={workspaceOverview}
            alt="6Agents workspace in a browser with team chat and AI suggested tasks"
            width="1586"
            height="992"
            fetchPriority="high"
          />
        </figure>
      </div>
    </section>
  )
}
