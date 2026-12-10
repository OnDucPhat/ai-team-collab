import { ButtonLink } from '@/components/ButtonLink'
import { Eyebrow } from './Eyebrow'
import { SectionTitle } from './SectionTitle'

export function TeamCta() {
  return (
    <section
      className="relative z-1 grid min-h-[660px] scroll-mt-18 items-start justify-items-center sm:min-h-[710px]"
      id="teams"
      aria-labelledby="team-title"
    >
      <div className="relative z-2 flex flex-col items-start px-6 pt-21 text-left sm:items-center sm:text-center">
        <Eyebrow>Make the next step clear</Eyebrow>
        <SectionTitle className="mb-4.5 max-w-[860px]" id="team-title">
          Bring your team into one workspace.
        </SectionTitle>
        <p className="mb-7.5 max-w-[520px] text-[clamp(1rem,1.45vw,1.2rem)] leading-normal text-muted">
          Keep decisions and tasks next to the conversation.
        </p>
        <ButtonLink variant="primary" to="/register">
          Create workspace
        </ButtonLink>
      </div>
    </section>
  )
}
