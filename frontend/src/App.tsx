import { Hero } from './landing/Hero'
import { PageRibbons } from './landing/PageRibbons'
import { ProductFeatures } from './landing/ProductFeatures'
import { SiteFooter } from './landing/SiteFooter'
import { SiteHeader } from './landing/SiteHeader'
import { TeamCta } from './landing/TeamCta'

function App() {
  return (
    <div className="site-shell" id="top">
      <SiteHeader />
      <main className="landing-main">
        <PageRibbons />
        <Hero />
        <ProductFeatures />
        <TeamCta />
      </main>
      <SiteFooter />
    </div>
  )
}

export default App
