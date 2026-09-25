import type { PreviewView } from './components/preview/types'

export type ProductFeature = {
  eyebrow: string
  title: string
  body: string
  view: PreviewView
  previewLabel: string
}

export const productFeatures = [
  {
    eyebrow: 'Shared context',
    title: 'Keep every decision in context.',
    body: 'Chat in organized channels, share files, and keep your team aligned. AI captures the key points so nothing important gets lost.',
    view: 'context',
    previewLabel:
      '6Agents sprint planning channel with a conversation summary, key decisions, and shared files',
  },
  {
    eyebrow: 'Human in the loop',
    title: 'Turn messages into reviewed tasks.',
    body: 'AI finds action items. You review and confirm them before they are added to your board, so your team stays in control.',
    view: 'review',
    previewLabel:
      '6Agents task review flow with AI suggestions and human confirmation',
  },
  {
    eyebrow: 'Visible momentum',
    title: 'See the work move forward.',
    body: 'Every confirmed task goes into a channel-linked Kanban board, so progress stays connected to the conversation that started it.',
    view: 'board',
    previewLabel:
      '6Agents sprint planning Kanban board with to do, in progress, and done columns',
  },
] as const satisfies readonly ProductFeature[]
