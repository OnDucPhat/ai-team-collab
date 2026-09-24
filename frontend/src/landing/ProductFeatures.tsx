import { BrowserPreview } from './BrowserPreview'
import { features } from './features'
import { PageRibbons } from './PageRibbons'

export function ProductFeatures() {
  return (
    <section className="product" id="product" aria-labelledby="product-title">
      <PageRibbons piece="product" />
      <div className="section-intro">
        <p className="eyebrow">One connected workflow</p>
        <h2 id="product-title">From conversation to completion.</h2>
      </div>
      <div className="feature-list">
        {features.map((feature) => (
          <article className="feature" key={feature.title}>
            <div className="feature-copy">
              <p className="eyebrow">{feature.eyebrow}</p>
              <h3>{feature.title}</h3>
              <p>{feature.body}</p>
            </div>
            <figure className="product-shot feature-shot">
              <BrowserPreview view={feature.view} label={feature.alt} />
              <PageRibbons piece="card" />
            </figure>
          </article>
        ))}
      </div>
    </section>
  )
}
