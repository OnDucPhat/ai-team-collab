import { BrandMark } from '@/components/BrandMark'
import { ButtonLink } from '@/components/ButtonLink'
import { PageRibbons } from './PageRibbons'
import { BrowserPreview } from './preview/BrowserPreview'

export function Hero() {
  return (
    <section className="relative z-1" aria-labelledby="page-title">
      <div className="relative grid min-h-[calc(100vh_-_var(--header-height))] place-items-center px-4 pb-(--header-height) supports-[min-height:100dvh]:min-h-[calc(100dvh_-_var(--header-height))] sm:px-6">
        <div className="relative z-2 mx-auto flex max-w-[920px] flex-col items-center text-center">
          <BrandMark size="large" />
          <h1
            className="mt-5.5 mb-3 max-w-[680px] font-display text-[clamp(3rem,14vw,4.6rem)] leading-[0.97] font-bold tracking-tighter sm:mt-6.5 sm:text-[clamp(3.25rem,7.2vw,6.8rem)] md:max-w-[900px]"
            id="page-title"
          >
            Your team, moving as one.
          </h1>
          <p className="mb-7 max-w-[25ch] text-base tracking-tight text-muted sm:max-w-none sm:text-[clamp(1.05rem,1.6vw,1.38rem)] sm:leading-[normal]">
            Chat, decide, and turn the next step into action with AI.
          </p>
          <ButtonLink variant="primary" to="/register">
            Create workspace
          </ButtonLink>
        </div>
      </div>
      <div className="relative pt-12.5 sm:px-6 sm:pt-17.5">
        <figure className="relative z-3 mx-auto w-[calc(100%_-_32px)] sm:w-[min(1120px,91vw)]">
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
