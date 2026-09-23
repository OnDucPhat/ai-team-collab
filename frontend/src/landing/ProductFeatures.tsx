import { features } from './features'

export function ProductFeatures() {
  return (
    <section className="product" id="product" aria-labelledby="product-title">
      <div className="section-intro">
        <p className="eyebrow">One connected workflow</p>
        <h2 id="product-title">From conversation to completion.</h2>
      </div>
      <div className="feature-list">
        {features.map((feature, index) => (
          <article className={`feature feature--${index + 1}`} key={feature.title}>
            <div className="feature-copy">
              <p className="eyebrow">{feature.eyebrow}</p>
              <h3>{feature.title}</h3>
              <p>{feature.body}</p>
            </div>
            <figure className="product-shot feature-shot">
              <img src={feature.image} alt={feature.alt} width="1536" height="1024" />
            </figure>
          </article>
        ))}
      </div>
    </section>
  )
}
