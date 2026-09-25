import { Hero } from './components/Hero'
import { PageRibbons } from './components/PageRibbons'
import { ProductFeatures } from './components/ProductFeatures'
import { SiteFooter } from './components/SiteFooter'
import { SiteHeader } from './components/SiteHeader'
import { TeamCta } from './components/TeamCta'

export function LandingPage() {
  return (
    <div className="min-h-screen overflow-x-clip" id="top">
      <SiteHeader />
      <main className="relative isolate">
        <PageRibbons piece="close" />
        <Hero />
        <ProductFeatures />
        <TeamCta />
      </main>
      <SiteFooter />
    </div>
  )
}
