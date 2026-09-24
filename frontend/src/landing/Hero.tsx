import { BrowserPreview } from './BrowserPreview'
import { PageRibbons } from './PageRibbons'

export function Hero() {
  return (
    <section className="hero" aria-labelledby="page-title">
      <div className="hero-intro">
        <div className="hero-copy">
          <span className="brand-mark brand-mark--solo" aria-hidden="true">
            <span />
          </span>
          <h1 id="page-title">Your team, moving as one.</h1>
          <p>Chat, decide, and turn the next step into action with AI.</p>
          <button className="button button--primary" type="button">
            Create workspace
          </button>
        </div>
      </div>
      <div className="hero-stage">
        <figure className="product-shot product-shot--hero">
          <BrowserPreview
            view="overview"
            label="6Agents workspace in a browser with team chat and AI suggested tasks"
          />
          <PageRibbons piece="hero" />
          <PageRibbons piece="card" />
        </figure>
      </div>
    </section>
  )
}
