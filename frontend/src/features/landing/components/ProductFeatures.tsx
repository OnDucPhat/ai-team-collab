import { productFeatures } from '../productFeatures'
import { Eyebrow } from './Eyebrow'
import { PageRibbons } from './PageRibbons'
import { BrowserPreview } from './preview/BrowserPreview'
import { SectionTitle } from './SectionTitle'

export function ProductFeatures() {
  return (
    <section
      className="relative z-1 mx-auto w-[min(100%_-_32px,720px)] scroll-mt-22 pt-24 pb-[clamp(100px,13vw,190px)] sm:pt-[clamp(84px,11vw,168px)] md:w-[min(100%_-_48px,1440px)]"
      id="product"
      aria-labelledby="product-title"
    >
      <PageRibbons piece="product" />
      <div className="grid items-center justify-items-start text-left sm:justify-items-center sm:text-center">
        <Eyebrow>One connected workflow</Eyebrow>
        <SectionTitle id="product-title">
          From conversation to completion.
        </SectionTitle>
      </div>
      <div className="mt-18 sm:mt-[clamp(84px,10vw,152px)]">
        {productFeatures.map((feature) => (
          <article
            className="group grid grid-cols-1 items-center gap-10 not-first:mt-24 sm:not-first:mt-[clamp(92px,13vw,188px)] md:grid-cols-[minmax(250px,0.72fr)_minmax(0,1.7fr)] md:gap-[clamp(24px,3.5vw,56px)] md:even:grid-cols-[minmax(0,1.7fr)_minmax(250px,0.72fr)]"
            key={feature.title}
          >
            <div className="max-w-[620px] md:max-w-[420px] md:group-even:col-2">
              <Eyebrow>{feature.eyebrow}</Eyebrow>
              <h3 className="mb-6 font-display text-[clamp(2.5rem,12vw,3.7rem)] leading-none font-bold tracking-[-0.045em] sm:text-[clamp(2.25rem,4.2vw,4.6rem)]">
                {feature.title}
              </h3>
              <p className="max-w-[39ch] text-[clamp(1rem,1.4vw,1.22rem)] leading-[1.55] text-muted">
                {feature.body}
              </p>
            </div>
            <figure className="relative w-full min-w-0 sm:w-auto md:group-even:col-1 md:group-even:row-1">
              <BrowserPreview
                view={feature.view}
                label={feature.previewLabel}
              />
              <PageRibbons piece="card" className="group-odd:-scale-x-100" />
            </figure>
          </article>
        ))}
      </div>
    </section>
  )
}
